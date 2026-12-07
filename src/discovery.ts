import { load } from "cheerio";
import { z } from "zod";
import { allProducts, international, models, priceCurrency, sameProductUrl, stores, type CatalogIdentity, type Product, type Store } from "./catalog.js";
import { fold, primaryCatalogReference } from "./extract.js";
import { retryAfterAt } from "./access.js";
import { radioCatalogLinks } from "./radio.js";
import type { Repository } from "./db.js";
import type { Monitor } from "./monitor.js";
import type { LocalAi } from "./local-ai.js";
import { accessChallenge, browserHeaders, fromHtml, htmlResponse, type RetailReader } from "./retail.js";
import { resultsFromShopifySuggest, resultsOnPage, searchPage, type SearchPage } from "./shop-search.js";

const label = z.string().trim().min(1).max(100);
const id = z.string().min(1).max(100);
const threshold = z.number().int().positive().max(100000000).nullable();
export const searchInput = z.object({ query: label, external: z.boolean(), google: z.boolean().optional() }).strict();
export const previewInput = z.object({
  url: z.url().max(350), category: label, family: z.string().trim().max(100).default(""),
  brand: z.string().trim().max(100).default(""), reference: z.string().trim().max(100).default(""),
}).strict();
export const extensionPreviewInput = previewInput.extend({
  category: z.string().trim().max(100).default("Geral"),
  html: z.string().min(1).max(2_500_000),
}).strict();
export const extensionObserveInput = z.object({
  url: z.url().max(350),
  html: z.string().min(1).max(2_500_000),
}).strict();
export const listingInput = z.object({ token: z.uuid(), threshold, watchId: id.optional() }).strict();
export const listingEditInput = previewInput.omit({ url: true }).extend({ id, family: label }).strict();
export const listingSettingsInput = z.object({ id, active: z.boolean(), threshold }).strict();
const watchDetails = z.object({ category: label, family: label, brand: z.string().trim().max(100), reference: z.string().trim().max(100) });
export const watchInput = watchDetails.extend({ id: id.optional(), threshold }).strict();
export const watchCandidateInput = z.object({ watchId: id, url: z.url().max(350), title: z.string().trim().max(180).optional() }).strict();
const catalogSource = "https://www.pccomponentes.pt/categorias/discos-rigidos/ssds-internos";
const radioStorage = "https://www.radiopopular.pt/categoria/discos-ssd/";
const wortenHdd = "https://www.worten.pt/informatica-e-acessorios/armazenamento-de-dados/discos-externos/hdd";
const productPaths: Record<string, RegExp> = {
  meo: /^\/comprar\/[\w-]+\/[\w-]+\/[\w-]+\/?$/,
  auchan: /^\/pt\/(?:[\w%.-]+\/)+\d+\.html$/,
  castro: /^\/pt\/product\/[\w-]+$/,
  darty: /^\/products\/(?:[\w-]|%[a-f\d]{2})+$/i,
  gamingreplay: /^\/pt\/[\w-]+\/\d+-[\w-]+\.html$/,
  tek4life: /^\/products\/[\w-]+$/,
  youget: /^\/pt\/(?!index$|pesquisa$|contacte-nos$)[\w]+(?:-[\w]+){2,}$/,
  worten: /^\/produtos\/[\w-]+-\d+$/, fnac: /^\/[\w-]+\/a\d+$/,
  pcc: /^\/[\w-]+$/, radio: /^\/produto\/[\w-]+\/?$/,
  eci: /^\/[\w-]+\/A\d+-[\w-]+\/?$/, continente: /^\/produto\/[\w-]+\.html$/,
};
export function listingUrl(value: string): { store: Store; url: string } | undefined {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
  const store = stores.find(entry => entry.host === url.hostname && productPaths[entry.id]?.test(url.pathname));
  if (!store) return undefined;
  url.search = "";
  url.hash = "";
  return { store, url: url.href };
}

type Candidate = { url: string; title: string; store: string; tracked: boolean; source?: "store" | "google" };
type SearchCandidate = Candidate & { keywords?: string };
type SearchLink = { name: string; url: string };
const knownListings: Omit<SearchCandidate, "tracked">[] = [
  { url: "https://www.worten.pt/produtos/disco-ssd-interno-kingston-nv1-1-tb-m-2-2100-mb-s-7410048",
    title: "Disco SSD Interno Kingston NV1 (1 TB)", store: "worten", keywords: "SNVS/1000G" },
  { url: "https://www.pccomponentes.pt/kingston-nv1-disco-ssd-1tb-pcie-nvme",
    title: "Kingston NV1 SSD 1 TB PCIe NVMe", store: "pcc", keywords: "SNVS/1000G" },
  { url: "https://www.worten.pt/produtos/disco-hdd-externo-verbatim-3-5-4tb-usb-3-0-preto-4-tb-usb-3-0-6811570",
    title: "Disco HDD Externo Verbatim USB 3.0 (4 TB)", store: "worten" },
  { url: "https://www.worten.pt/produtos/disco-hdd-externo-seagate-expansion-desktop-4tb-preto-4-tb-usb-3-0-6259050",
    title: "Disco HDD Externo Seagate Expansion Desktop (4 TB)", store: "worten" },
];
type Preview = { store: Store; url: string; identity: CatalogIdentity; expires: number; referenceVerified: boolean };
const googleResponse = z.object({ items: z.array(z.object({ link: z.string(), title: z.string() })).max(10).optional() });
const bundleTitle = /\b(bundle|pack|kit|conjunto)\b|\s\+\s/i;
export class Discovery {
  private readonly previews = new Map<string, Preview>();
  constructor(private readonly db: Repository, private readonly monitor: Monitor, private readonly ai: LocalAi,
    private readonly transport: (url: string, init: RequestInit) => Promise<Response> = fetch,
    private readonly googleConfig = { key: process.env.PS5_GOOGLE_SEARCH_KEY, engine: process.env.PS5_GOOGLE_SEARCH_ENGINE },
    private readonly renderListing?: RetailReader["renderedListing"]) {}
  get googleConfigured() { return Boolean(this.googleConfig.key && this.googleConfig.engine); }

  saveCandidate(input: z.infer<typeof watchCandidateInput>): void {
    if (!this.db.watches().some(watch => watch.id === input.watchId)) throw new Error("Produto guardado desconhecido.");
    const listing = listingUrl(input.url);
    if (!listing) throw new Error("Cola o URL oficial de uma ficha de produto numa loja suportada.");
    const slug = new URL(listing.url).pathname.split("/").filter(part => /[a-z]+-[a-z]+/i.test(part)).at(-1);
    this.db.saveWatchCandidate(input.watchId, listing.store.id, { url: listing.url,
      title: input.title || slug?.replace(/-/g, " ").slice(0, 180) || listing.store.name + " · ficha do produto" });
  }

  private async googleListings(query: string): Promise<SearchCandidate[]> {
    const { key, engine } = this.googleConfig;
    if (!key || !engine) return [];
    const params = new URLSearchParams({ key, cx: engine, q: query, gl: "pt", hl: "pt", num: "10" });
    const response = await this.transport("https://www.googleapis.com/customsearch/v1?" + params, {
      redirect: "error", signal: AbortSignal.timeout(7000), headers: { accept: "application/json" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error("Google search unavailable");
    }
    const data = googleResponse.parse(await response.json());
    return (data.items ?? []).flatMap(item => {
      const link = listingUrl(item.link);
      const title = item.title.trim().slice(0, 180);
      return link && title ? [{ url: link.url, title, store: link.store.id, tracked: false, source: "google" }] : [];
    });
  }
  private async read(store: Store, url: string): Promise<string> {
    return this.monitor.lookup(store, signal => this.readHtml(store, url, signal));
  }

  private async shopResults(store: Store, page: SearchPage, signal: AbortSignal): Promise<SearchCandidate[]> {
    const collect = (items: { url: string; title: string }[]): SearchCandidate[] => {
      const seen = new Set<string>();
      return items.flatMap(item => {
        const listing = listingUrl(item.url);
        if (listing?.store.id !== store.id || seen.has(listing.url)) return [];
        seen.add(listing.url);
        return [{ url: listing.url, title: item.title, store: store.id, tracked: false, source: "store" }];
      });
    };
    const parse = (html: string): SearchCandidate[] => collect(resultsOnPage(html, page.url, page.selector));
    const offers = parse(await this.readHtml(store, page.url, signal));
    if (offers.length) return offers;
    if (page.suggestUrl) {
      const suggested = await this.readSuggest(store, page.suggestUrl, signal);
      if (suggested.length) return collect(suggested);
    }
    if (!page.renderFallback || !this.renderListing) return offers;
    const rendered = await this.renderListing(store, page.url, signal);
    const denial = this.readAccessError(store, rendered.status, rendered.retryAfter, accessChallenge(load(rendered.html)));
    if (denial) throw new Error(denial);
    return rendered.status === 200 ? parse(rendered.html) : [];
  }

  private async readSuggest(store: Store, url: string, signal: AbortSignal): Promise<{ url: string; title: string }[]> {
    const response = await this.transport(url, {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
      headers: { ...browserHeaders, accept: "application/json, text/plain, */*" },
    });
    const rejection = this.readAccessError(store, response.status, response.headers.get("retry-after"));
    if (rejection) {
      await response.body?.cancel();
      throw new Error(rejection);
    }
    if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes("json")) {
      await response.body?.cancel();
      return [];
    }
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024) return [];
    return resultsFromShopifySuggest(text, url);
  }

  private async readRendered(store: Store, url: string, signal: AbortSignal): Promise<string> {
    const rendered = await this.renderListing!(store, url, signal);
    const denial = this.readAccessError(store, rendered.status, rendered.retryAfter, accessChallenge(load(rendered.html)));
    if (denial) throw new Error(denial);
    if (rendered.status !== 200) throw new Error("O navegador recebeu HTTP " + rendered.status + " na página oficial.");
    return rendered.html;
  }

  private readListing(store: Store, url: string, signal: AbortSignal): Promise<string> {
    return store.id === "meo" && this.renderListing ? this.readRendered(store, url, signal) : this.readHtml(store, url, signal);
  }

  async discoverForStore(store: Store, signal: AbortSignal): Promise<Product[]> {
    const pending = this.db.watches().filter(watch => watch.active && !(watch.id in models));
    if (!pending.length) return [];
    const key = "discovery-cursor:" + store.id;
    const last = this.db.setting(key);
    const watch = pending[(pending.findIndex(row => row.id === last) + 1) % pending.length];
    if (!watch) return [];
    this.db.saveSetting(key, watch.id);
    const brand = fold(watch.brand);
    const query = (!brand || fold(watch.family).includes(brand) ? watch.family : watch.brand + " " + watch.family).slice(0, 100);
    const page = searchPage(store, query);
    if (!page) {
      this.db.recordWatchSearch(watch.id, store.id, "UNSUPPORTED", "A loja ainda não tem pesquisa automática para produtos gerais.", []);
      return [];
    }
    const normal = (value: string) => fold(value).replace(/[^a-z0-9]+/g, " ").trim();
    const tokens = [...new Set(normal(query).split(" ").filter(Boolean))];
    const reference = fold(watch.reference);
    const current = () => this.db.watches().some(row => row.id === watch.id && row.active && row.family === watch.family &&
      row.brand === watch.brand && row.reference === watch.reference);
    const saved = this.db.listings();
    const linked = saved.filter(row => row.watchId === watch.id);
    // A store SKU is local to its retailer. A model printed in the title can broaden discovery without merging offers.
    const modelHint = [watch.family, ...linked.map(row => row.title)].join(" ").match(/\b\d{2}[a-z]{2,}\d{2,}\b/i)?.[0];
    const modelTerm = modelHint ? normal(modelHint) : undefined;
    const occupied = new Set(saved.filter(row => row.storeId === store.id).map(row => row.url.replace(/\/$/, "")));
    let ranked: SearchCandidate[];
    try {
      const candidates = await this.shopResults(store, page, signal);
      const matchesName = (item: SearchCandidate) => {
        const words = normal(item.title + " " + new URL(item.url).pathname);
        return tokens.length > 0 && tokens.every(token => words.split(" ").includes(token));
      };
      if ((reference || modelHint) && !candidates.some(item => matchesName(item))) {
        const fallback = searchPage(store, watch.reference || modelHint!);
        if (fallback && fallback.url !== page.url) candidates.push(...await this.shopResults(store, fallback, signal));
      }
      ranked = [...new Map(candidates.filter(item => matchesName(item) || reference && fold(item.title + " " + item.url).includes(reference) ||
        modelTerm && normal(item.title + " " + new URL(item.url).pathname).split(" ").includes(modelTerm))
        .map(item => [item.url, item])).values()].slice(0, 8);
      if (!current()) return [];
      this.db.recordWatchSearch(watch.id, store.id, ranked.length ? "FOUND" : "EMPTY", null,
        ranked.map(({ url, title }) => ({ url, title })));
    } catch (error) {
      if (current() && (!signal.aborted || signal.reason?.name === "TimeoutError")) {
        this.db.recordWatchSearch(watch.id, store.id, "ERROR", signal.aborted ? "A consulta excedeu o tempo disponível." :
          error instanceof Error ? error.message : "Falha de consulta ao catálogo.", []);
      }
      throw error;
    }
    if (linked.some(row => row.storeId === store.id)) return [];
    const knownPack = linked.some(row => bundleTitle.test(row.title));
    const namedExactly = (title: string) => /\b(?=[a-z0-9]{5,}\b)(?=[a-z0-9]*[a-z])(?=[a-z0-9]*\d)[a-z0-9]+\b|\b\d+\s*(?:gb|tb)\b/i.test(watch.family) &&
      normal(title) === normal(query);
    const matchesTitle = (title: string) => linked.some(row => normal(row.title) === normal(title)) || namedExactly(title);
    const shortlist = ranked.filter(item => !occupied.has(item.url.replace(/\/$/, "")) &&
      (reference && !knownPack && !bundleTitle.test(item.title) || matchesTitle(item.title)));
    for (const item of shortlist.slice(0, 3)) {
      const html = await this.readListing(store, item.url, signal);
      const title = load(html)("h1").first().text().replace(/\s+/g, " ").trim();
      if (!title || title.length > 240 || brand && !fold(title).includes(brand)) continue;
      const sameTitle = matchesTitle(title);
      if ((knownPack || bundleTitle.test(title) || !reference) && !sameTitle) continue;
      const identity = { category: watch.category, family: watch.family, brand: watch.brand,
        reference: knownPack || bundleTitle.test(title) ? "" : watch.reference, title };
      const candidate: Product = { id: "discovered", url: item.url, identity, model: "general", storage: 0, market: store.market };
      const result = fromHtml(store, candidate, html, 200);
      if ((!result.referenceVerified && !sameTitle) || !result.seller || !result.cents ||
        (international(store.market) && result.deliveryPortugal !== true)) continue;
      if (!current()) return [];
      const threshold = priceCurrency(store.market) === "EUR" ? watch.threshold : null;
      const id = this.db.addListing(store, item.url, identity, threshold, result.referenceVerified === true, watch.id);
      return [{ ...candidate, id, threshold }];
    }
    return [];
  }

  private readAccessError(store: Store, status: number, retryAfter: string | null, challenged = false): string | undefined {
    const retryAt = retryAfterAt(retryAfter);
    if (retryAt) this.db.retryAfter(store.id, retryAt);
    if (challenged) return "A loja apresentou um desafio de acesso na página oficial.";
    if (status === 429 || retryAt) return "A loja limitou as consultas à página oficial (HTTP " + status + ").";
    if ([401, 403].includes(status)) return "A loja recusou o acesso à página oficial (HTTP " + status + ").";
  }

  private async readHtml(store: Store, url: string, signal: AbortSignal): Promise<string> {
      const options = { redirect: "manual" as const, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        headers: browserHeaders };
      let response = await this.transport(url, options);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location && !response.headers.has("retry-after")) {
        const target = URL.parse(location, url);
        if (target && target.href !== url && !target.search && !target.hash && sameProductUrl(target.href, url)) {
          await response.body?.cancel();
          response = await this.transport(target.href, options);
        } else if (url === radioStorage && target?.origin === new URL(radioStorage).origin &&
          target.pathname === "/indisponivel/index.html") {
          await response.body?.cancel();
          throw new Error("O site redirecionou para a página de indisponibilidade.");
        }
      }
      const rejection = this.readAccessError(store, response.status, response.headers.get("retry-after"));
      if (rejection) {
        await response.body?.cancel();
        throw new Error(rejection);
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("A página oficial devolveu HTTP " + response.status + ".");
      }
      const html = await htmlResponse(response);
      if (accessChallenge(load(html))) throw new Error("A loja apresentou um desafio de acesso na página oficial.");
      return html;
  }
  async search(query: string, external: boolean, google = false) {
    const local: SearchCandidate[] = [
      ...allProducts.map(item => ({ url: item.url, title: item.name ?? models[item.model as keyof typeof models],
        store: item.storeId, tracked: true })),
      ...this.db.listings().filter(item => item.model === "general").map(item => ({ url: item.url, title: item.title, store: item.storeId, tracked: true })),
      ...knownListings.map(item => ({ ...item, tracked: false })),
    ];
    const warnings: string[] = [];
    const sites = Object.keys(productPaths).map(id => stores.find(store => store.id === id)!.host);
    const googleQuery = query + " (" + sites.map(site => "site:" + site).join(" OR ") + ")";
    const searchLinks: SearchLink[] = [{ name: "Pesquisar no Google", url: "https://www.google.pt/search?" +
      new URLSearchParams({ q: googleQuery }) }];
    const term = fold(query);
    const googleResults = external && google && this.googleConfigured ? this.googleListings(query).catch(() => {
      warnings.push("Google — A pesquisa não respondeu. Confirma o acesso e a quota da API.");
      return [];
    }) : [];
    if (external) {
      const enabled = new Set(this.db.shops().filter(shop => shop.enabled).map(shop => shop.id));
      const queries = stores.flatMap(store => {
        const page = enabled.has(store.id) && searchPage(store, query);
        return page ? [{ store, page }] : [];
      });
      for (let index = 0; index < queries.length; index += 3) {
        await Promise.all(queries.slice(index, index + 3).map(async ({ store, page }) => {
          searchLinks.push({ name: store.name, url: page.url });
          const category = store.id === "worten" && /\bhdd\b/.test(term) && !/\bintern[oa]s?\b/.test(term);
          try {
            const offers = await this.monitor.lookup(store, signal => this.shopResults(store,
              category ? { ...page, url: wortenHdd, renderFallback: false } : page, signal));
            local.push(...offers.map(item => category ? { ...item, keywords: "hdd externo" } : item));
            if (store.id === "worten" && !offers.length) warnings.push(store.name + " — A página não expôs os resultados da pesquisa.");
          } catch (error) {
            warnings.push(store.name + " — " + (error instanceof Error ? error.message : "Erro a ler a pesquisa pública."));
          }
        }));
      }
    }
    if (external && /\b(?:ssd|nvme|nv[1-3]|snvs)\b/.test(term)) {
      const store = stores.find(item => item.id === "pcc")!;
      try {
        const $ = load(await this.read(store, catalogSource));
        for (const link of $("article a[href], main a[href]").slice(0, 1200).toArray()) {
          const anchor = $(link);
          const href = URL.parse(anchor.attr("href") ?? "", catalogSource);
          const allowed = href && listingUrl(href.href);
          const title = (anchor.attr("title") ?? anchor.text()).replace(/\s+/g, " ").trim().slice(0, 180);
          if (allowed?.store.id === store.id && title.length >= 10 && /\b(ssd|nvme)\b/i.test(title)) {
            local.push({ url: allowed.url, title, store: store.id, tracked: false });
          }
        }
      } catch (error) {
        warnings.push(store.name + " — " + (error instanceof Error ? error.message : "Erro a ler o catálogo público."));
      }
      const radio = stores.find(item => item.id === "radio")!;
      try {
        for (const item of radioCatalogLinks(await this.read(radio, radioStorage))) {
          local.push({ ...item, store: radio.id, tracked: false });
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Erro a ler o catálogo público.";
        warnings.push(radio.name + " — " + reason);
      }
    }
    local.push(...await googleResults);
    const searchText = (value: string) => fold(value).replace(/\bplaystation[\s®-]*5\b|\bps\s+5\b/g, "ps5")
      .replace(/(\d)\s+(gb|tb)\b/g, "$1$2");
    const terms = searchText(query).split(/\W+/).filter(Boolean);
    const urlKey = (url: string) => url.replace(/\/$/, "");
    const trackedUrls = new Set(local.filter(item => item.tracked).map(item => urlKey(item.url)));
    const matches = new Map<string, Candidate>();
    for (const { keywords, ...item } of local) {
      const key = urlKey(item.url);
      const searchable = searchText([item.title, item.url, keywords].join(" "));
      if (!matches.has(key) && terms.length && terms.every(term => /^\d+(?:gb|tb)$/.test(term)
        ? new RegExp("\\b" + term + "\\b").test(searchable) : searchable.includes(term))) {
        matches.set(key, { ...item, tracked: trackedUrls.has(key) });
      }
    }
    const unique = [...matches.values()];
    const indexed = unique.filter(item => item.source === "google");
    const byStore = new Map<string, Candidate[]>();
    for (const item of unique) {
      if (item.source === "google") continue;
      const list = byStore.get(item.store) ?? [];
      list.push(item);
      byStore.set(item.store, list);
    }
    const balanced: Candidate[] = [];
    const limit = Math.max(0, 40 - indexed.length);
    for (let depth = 0; balanced.length < limit; depth++) {
      let added = false;
      for (const list of byStore.values()) {
        const entry = list[depth];
        if (!entry) continue;
        balanced.push(entry);
        added = true;
        if (balanced.length >= limit) break;
      }
      if (!added) break;
    }
    const candidates = [...balanced, ...indexed];
    const order = candidates.length > 1 ? await this.ai.suggest(z.object({ order: z.array(z.number().int().min(0).max(19)).max(20) }),
      "Rank the numbered product names by match to the query, prioritizing exact reference, capacity and variant. Return only indices.",
      { query, candidates: candidates.slice(0, 20).map((item, index) => ({ index, title: item.title })) }) : null;
    const indices = [...new Set([...(order?.order ?? []), ...candidates.keys()])];
    return { candidates: indices.flatMap(index => candidates[index] ? [candidates[index]] : []),
      notice: warnings.length ? warnings.join(" · ") : undefined, searchLinks };
  }
  private inspectHtml(link: { store: Store; url: string }, input: Pick<z.infer<typeof previewInput>, "category" | "family" | "brand" | "reference">, html: string, method: string) {
    const $ = load(html);
    const title = $("h1").not("[data-monitor-hidden]").first().text().replace(/\s+/g, " ").trim();
    if (!title || title.length > 240) return undefined;
    if (input.brand && !fold(title).includes(fold(input.brand))) throw new Error("A marca difere da ficha oficial.");
    const retailerCode = link.store.id === "worten" ? /-(\d+)$/.exec(new URL(link.url).pathname)?.[1] : undefined;
    const published = primaryCatalogReference($("script[type='application/ld+json']").map((_, el) => $(el).text()).get(),
      link.url, $("link[rel='canonical']").attr("href"), title);
    const reference = input.reference && input.reference !== retailerCode ? input.reference : published ?? input.reference;
    if (reference.length > 100) throw new Error("Referência inválida na ficha oficial.");
    const family = input.family || title.split(/\s+\(/)[0]!.replace(/^(?:(?:bundle|pack|kit|conjunto|port[aá]til|consola|computador)\s+)+/i, "").slice(0, 100).trim() || title.slice(0, 100);
    const identity = { category: input.category || "Geral", family, brand: input.brand, reference, title };
    const product: Product = { id: "preview", url: link.url, model: "general", storage: 0, market: link.store.market, identity };
    const observation = fromHtml(link.store, product, html, 200);
    observation.evidence.unshift(method);
    return { identity, observation };
  }

  private storePreview(link: { store: Store; url: string }, identity: CatalogIdentity, observation: ReturnType<typeof fromHtml>) {
    const { title } = identity;
    const token = crypto.randomUUID();
    for (const [key, entry] of this.previews) if (entry.expires <= Date.now()) this.previews.delete(key);
    if (this.previews.size >= 64) this.previews.delete(this.previews.keys().next().value!);
    const referenceVerified = observation.referenceVerified === true && !bundleTitle.test(title);
    this.previews.set(token, { ...link, identity, referenceVerified, expires: Date.now() + 5 * 60000 });
    return { token, title, url: link.url, store: link.store.name, currency: priceCurrency(link.store.market),
      family: identity.family, reference: identity.reference, referenceVerified, observation };
  }

  previewHtml(input: z.infer<typeof extensionPreviewInput>) {
    const link = listingUrl(input.url);
    if (!link) throw new Error("Usa a página HTTPS de um produto numa loja suportada.");
    if (accessChallenge(load(input.html))) throw new Error("A página atual apresenta um desafio de acesso.");
    const candidate = this.inspectHtml(link, {
      category: input.category || "Geral", family: input.family, brand: input.brand, reference: input.reference,
    }, input.html, "Extensão · página no navegador");
    if (!candidate) throw new Error("Título principal indisponível na página.");
    const rejectedIdentity = candidate.observation.evidence.find(line =>
      /^(?:Primary seller excluded|Primary Product condition excluded|Manufacturer reference conflicts|Primary offer seller signals disagree|Canonical URL does not match)/.test(line));
    if (rejectedIdentity?.startsWith("Manufacturer reference conflicts")) {
      throw new Error("A referência introduzida difere da referência do fabricante indicada na ficha.");
    }
    if (!candidate.observation.title || !candidate.observation.seller || !candidate.observation.cents) {
      throw new Error(candidate.observation.evidence.at(-1) ?? "Oferta direta por confirmar.");
    }
    return this.storePreview(link, candidate.identity, candidate.observation);
  }

  observeHtml(input: z.infer<typeof extensionObserveInput>, channels: () => ReturnType<Repository["pending"]>[number]["channel"][]) {
    const target = URL.parse(input.url);
    if (!target || target.protocol !== "https:" || target.port || target.username || target.password) {
      throw new Error("URL inválido.");
    }
    const store = stores.find(entry => entry.host === target.hostname);
    if (!store) return { matched: false as const };
    const matched = this.db.productsFor(store).filter(product => sameProductUrl(product.url, target.href));
    if (!matched.length) return { matched: false as const };
    const at = Date.now();
    const results = matched.map(product => {
      const result = fromHtml(store, product, input.html, 200);
      result.evidence.unshift("Extensão · página no navegador");
      this.db.record(product, result, at, channels());
      return {
        productId: product.id,
        store: store.name,
        status: result.status,
        cents: result.cents,
        currency: priceCurrency(product.market),
        seller: result.seller,
        title: result.title,
        evidence: result.evidence,
      };
    });
    return { matched: true as const, results };
  }

  async preview(input: z.infer<typeof previewInput>) {
    const link = listingUrl(input.url);
    if (!link) throw new Error("Usa a página HTTPS de um produto numa loja suportada.");
    const inspect = (html: string, method: string) => this.inspectHtml(link, input, html, method);
    const { identity, observation } = await this.monitor.lookup(link.store, async signal => {
      const browserFirst = link.store.id === "meo" && this.renderListing;
      const html = await this.readListing(link.store, link.url, signal);
      let candidate = inspect(html, browserFirst ? "Playwright · ficha oficial" : "HTML da ficha oficial");
      const hasOffer = () => candidate?.observation.title && candidate.observation.seller && candidate.observation.cents;
      const rejectedIdentity = candidate?.observation.evidence.find(line =>
        /^(?:Primary seller excluded|Primary Product condition excluded|Manufacturer reference conflicts|Primary offer seller signals disagree|Canonical URL does not match)/.test(line));
      if (rejectedIdentity?.startsWith("Manufacturer reference conflicts")) {
        throw new Error("A referência introduzida difere da referência do fabricante indicada na ficha. Confirma se usaste a referência do fabricante em vez do código da loja.");
      }
      if (!hasOffer() && this.renderListing && !browserFirst && !rejectedIdentity) {
        const rendered = await this.renderListing(link.store, link.url, signal);
        const denial = this.readAccessError(link.store, rendered.status, rendered.retryAfter, accessChallenge(load(rendered.html)));
        if (denial) throw new Error(denial);
        if (rendered.status !== 200) throw new Error("O navegador recebeu HTTP " + rendered.status + " na ficha oficial.");
        candidate = inspect(rendered.html, "Playwright · ficha oficial");
      }
      if (!candidate) throw new Error("Título principal indisponível.");
      if (!hasOffer()) throw new Error(candidate.observation.evidence.at(-1) ?? "Oferta direta por confirmar.");
      return candidate;
    });
    return this.storePreview(link, identity, observation);
  }
  add(token: string, threshold: number | null, watchId?: string) {
    const entry = this.previews.get(token);
    if (!entry || entry.expires <= Date.now()) throw new Error("A pré-visualização expirou.");
    const watch = watchId && this.db.watches().find(row => row.id === watchId);
    if (watchId && !watch) throw new Error("Produto guardado desconhecido.");
    const limit = watch ? priceCurrency(entry.store.market) === "EUR" ? watch.threshold : null : threshold;
    const id = this.db.addListing(entry.store, entry.url, entry.identity, limit, entry.referenceVerified, watchId);
    this.previews.delete(token);
    return id;
  }

  async edit(input: z.infer<typeof listingEditInput>): Promise<void> {
    const existing = this.db.listings().find(row => row.id === input.id && row.model === "general");
    if (!existing) throw new Error("Produto desconhecido.");
    if (input.brand === existing.brand && input.reference === existing.reference) {
      this.db.editListing(input.id, { ...existing, category: input.category, family: input.family }, Boolean(existing.referenceVerified));
      return;
    }
    const { id: _id, ...fields } = input;
    const checked = await this.preview({ ...fields, url: existing.url });
    const entry = this.previews.get(checked.token);
    this.previews.delete(checked.token);
    if (!entry) throw new Error("A validação expirou. Tenta guardar novamente.");
    this.db.editListing(input.id, entry.identity, entry.referenceVerified);
  }
}
