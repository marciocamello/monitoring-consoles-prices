import { load, type CheerioAPI } from "cheerio";
import type { Product, Store } from "./catalog.js";
import type { Repository } from "./db.js";
import { fold, priceCents, repairReference, type Result, type Snapshot } from "./extract.js";
import { repairRule, type LocalAi, type RepairRule } from "./local-ai.js";

const excluded = "aside,nav,footer,template,[hidden],[aria-hidden=true],[data-monitor-hidden],[class*=recommend],[class*=carousel]";
function merchantValue(rule: RepairRule, $: CheerioAPI): string | null {
  const nodes = $(rule.selector).filter((_, node) => !$(node).closest(excluded).length);
  if (nodes.length !== 1) return null;
  const node = nodes.first();
  return (node.attr("content") ?? node.text()).replace(/\s+/g, " ").trim().slice(0, 250) || null;
}
export function corroborates(rule: RepairRule, $: CheerioAPI, reference: Result): boolean {
  const value = merchantValue(rule, $);
  if (!value) return false;
  if (rule.field === "title") return !!reference.title && fold(value) === fold(reference.title);
  if (rule.field === "price") return !!reference.cents && priceCents(value) === reference.cents;
  const stock = fold(value);
  if (/^(?:esgotado|indisponivel|sem stock|out of stock|https:\/\/schema\.org\/OutOfStock)$/i.test(stock)) return reference.status === "OUT_OF_STOCK";
  return /^(?:em stock|disponivel|in stock|https:\/\/schema\.org\/InStock)$/i.test(stock) && reference.status === "IN_STOCK";
}

function regressions(rule: RepairRule, reference: Result): boolean {
  const marker = rule.selector.match(/[.#][\w-]+/g) ?? [];
  const classes = marker.filter(value => value.startsWith(".")).map(value => value.slice(1)).join(" ");
  const id = marker.find(value => value.startsWith("#"))?.slice(1) ?? "";
  const tag = rule.selector.match(/^[a-z][\w-]*/i)?.[0] ?? "span";
  if (["script", "style", "iframe", "template", "input"].includes(tag)) return false;
  const node = `<${tag} id="${id}" class="${classes}">valor divergente</${tag}>`;
  return !corroborates(rule, load(node), reference) && !corroborates(rule, load("<aside>" + node + "</aside>"), reference)
    && !corroborates(rule, load(node + node), reference);
}

export class Repairs {
  private pending: Promise<void> | undefined;
  private readonly attempts = new Map<string, number>();
  constructor(private readonly db: Repository, private readonly ai: LocalAi) {}
  async close() { await this.pending; }
  inspect(store: Store, product: Product, snap: Snapshot, html: string, original: Result, now = Date.now()): Result {
    const settings = this.ai.settings;
    if (settings.provider === "off" || !["UNKNOWN", "IN_STOCK", "OUT_OF_STOCK"].includes(original.status)) return original;
    const rules = this.db.rules(product.id);
    const active = rules.find(row => row.status === "active");
    if (original.status !== "UNKNOWN" && !active) return original;
    let reference: Result | undefined;
    try { reference = repairReference(store, product, snap); } catch { /* Invalid page identifiers are inconclusive. */ }
    const $ = load(html);
    const valid = (raw: string) => {
      const parsed = repairRule.safeParse(JSON.parse(raw));
      return parsed.success && reference && corroborates(parsed.data, $, reference);
    };
    if (active) {
      if (valid(active.rule) && reference) {
        if (settings.autoApply && original.status === "UNKNOWN") return { ...reference,
          evidence: [...reference.evidence, "Regra " + active.id + " corroborada pela oferta estruturada direta"] };
        return original;
      }
      this.db.ruleStatus(active.id, "retired", "Divergência ou ausência de evidência independente");
      const prior = rules.find(row => row.id === active.priorId && row.status === "retired");
      if (prior && valid(prior.rule)) this.db.ruleStatus(prior.id, "active", "Reversão validada após divergência da regra posterior");
      return original;
    }
    if (!reference) return original;
    const candidate = rules.find(row => row.status === "candidate");
    if (candidate) {
      if (now - candidate.seenAt < 10 * 60000) return original;
      if (!valid(candidate.rule)) this.db.ruleStatus(candidate.id, "rejected", "Candidato divergiu na segunda consulta");
      else if (settings.autoApply) this.db.ruleStatus(candidate.id, "active", "Duas consultas independentes corroboradas");
      return original;
    }
    if (this.pending || this.ai.state().status === "working" || now - (this.attempts.get(product.id) ?? -Infinity) < 86400000) return original;
    const fragment = $("main [id], main [class], h1[id], h1[class], [itemprop=price][class]")
      .filter((_, node) => !$(node).closest(excluded).length).slice(0, 250).toArray().flatMap(node => {
        const element = $(node);
        const value = (element.attr("content") ?? element.text()).replace(/\s+/g, " ").trim();
        if (!value || value.length > 160 || element.find("input,textarea,form").length) return [];
        return [{ tag: node.tagName, id: element.attr("id"), classes: element.attr("class")?.slice(0, 100), value }];
      }).slice(0, 28);
    if (!fragment.length) return original;
    this.attempts.set(product.id, now);
    const evidence = reference;
    this.pending = this.ai.suggest(repairRule, "Propose one simple CSS selector with an ID or class whose visible value matches the evidence. Never use scripts or selectors outside the sample.",
      { title: evidence.title, cents: evidence.cents, availability: evidence.status, fragment }).then(rule => {
      if (rule && corroborates(rule, $, evidence) && regressions(rule, evidence)) {
        this.db.addRule(product.id, rule, now, "Primeira evidência independente · " + settings.provider + " · " + settings.model);
      }
    }).catch(() => {}).finally(() => { this.pending = undefined; });
    return original;
  }
}
