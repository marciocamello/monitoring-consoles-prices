import { load } from "cheerio";
import { z } from "zod";
import { allProducts, models, sameProductUrl, stores, type CatalogIdentity, type Product, type Store } from "./catalog.js";
import { fold } from "./extract.js";
import { retryAfterAt } from "./access.js";
import { radioCatalogLinks } from "./radio.js";
import type { Repository } from "./db.js";
import type { Monitor } from "./monitor.js";
import type { LocalAi } from "./local-ai.js";

const label = z.string().trim().min(1).max(100);
const id = z.string().min(1).max(100);
const threshold = z.number().int().positive().max(100000000).nullable();
export const searchInput = z.object({ query: label, external: z.boolean() }).strict();
export const previewInput = z.object({
  url: z.url().max(350), category: label, family: label, brand: label, reference: label,
}).strict();
export const listingInput = z.object({ token: z.uuid(), threshold }).strict();
export const listingSettingsInput = z.object({ id, active: z.boolean(), threshold }).strict();
const catalogSource = "https://www.pccomponentes.pt/categorias/discos-rigidos/ssds-internos";
const radioStorage = "https://www.radiopopular.pt/categoria/discos-ssd/";
const wortenHdd = "https://www.worten.pt/informatica-e-acessorios/armazenamento-de-dados/discos-externos/hdd";
const productPaths: Record<string, RegExp> = {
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

type Candidate = { url: string; title: string; store: string; tracked: boolean };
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
export class Discovery {
  private readonly previews = new Map<string, Preview>();
  constructor(private readonly db: Repository, private readonly monitor: Monitor, private readonly ai: LocalAi,
    private readonly transport: (url: string, init: RequestInit) => Promise<Response> = fetch) {}
  private async read(store: Store, url: string): Promise<string> {
    return this.monitor.lookup(store, async signal => {
      const options = { redirect: "manual" as const, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        headers: { accept: "text/html", "accept-language": "pt-PT,pt;q=0.9" } };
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
      const retryAt = retryAfterAt(response.headers.get("retry-after"));
      if (retryAt || [401, 403, 429].includes(response.status)) {
        this.db.pause(store.id, Date.now(), retryAt);
        await response.body?.cancel();
        throw new Error("O retalhista limitou o acesso. A loja ficou em pausa.");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("A página oficial devolveu HTTP " + response.status + ".");
      }
      const { accessChallenge, htmlResponse } = await import("./retail.js");
      const html = await htmlResponse(response);
      if (accessChallenge(load(html))) {
        this.db.pause(store.id, Date.now());
        throw new Error("O retalhista apresentou um desafio de acesso. A loja ficou em pausa.");
      }
      return html;
    });
  }
  async search(query: string, external: boolean) {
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
    if (external) {
      const generalSources = [
        { storeId: "worten", searchUrl: "https://www.worten.pt/search?" + new URLSearchParams({ query }),
          category: /\bhdd\b/.test(term) && !/\bintern[oa]s?\b/.test(term) ? wortenHdd : undefined },
        { storeId: "continente", searchUrl: "https://www.continente.pt/pesquisa/?" + new URLSearchParams({ q: query }) },
      ];
      const outcomes = await Promise.all(generalSources.map(async source => {
        const store = stores.find(item => item.id === source.storeId)!;
        const searchLink = { name: store.name, url: source.searchUrl };
        const url = source.category ?? source.searchUrl;
        const offers: SearchCandidate[] = [];
        try {
          const $ = load(await this.read(store, url));
          const selector = store.id === "continente" ? ".ct-pdp-link a[href]" :
            "main a[href], .product-card a[href], a.product-card[href]";
          for (const link of $(selector).slice(0, 300).toArray()) {
            const anchor = $(link);
            const href = URL.parse(anchor.attr("href") ?? "", url);
            const allowed = href && listingUrl(href.href);
            if (allowed?.store.id !== store.id) continue;
            const title = (anchor.attr("title") || anchor.find("h2, h3, img[alt]").first().attr("alt") ||
              anchor.find("h2, h3").first().text() || anchor.text()).replace(/\s+/g, " ").trim().slice(0, 180);
            if (title.length < 6) continue;
            offers.push({ url: allowed.url, title, store: store.id, tracked: false, keywords: source.category ? "hdd externo" : undefined });
          }
        } catch (error) {
          const warning = store.name + " — " + (error instanceof Error ? error.message : "Erro a ler a pesquisa pública.");
          return { searchLink, offers, warning };
        }
        const warning = store.id === "worten" && !offers.length ? store.name + " — A página não expôs os resultados da pesquisa." : undefined;
        return { searchLink, offers, warning };
      }));
      for (const { searchLink, offers, warning } of outcomes) {
        searchLinks.push(searchLink);
        local.push(...offers);
        if (warning) warnings.push(warning);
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
    const searchText = (value: string) => fold(value).replace(/(\d)\s+(gb|tb)\b/g, "$1$2");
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
    const candidates = [...matches.values()].slice(0, 20);
    const order = candidates.length > 1 ? await this.ai.suggest(z.object({ order: z.array(z.number().int().min(0).max(19)).max(20) }),
      "Rank the numbered product names by match to the query, prioritizing exact reference, capacity and variant. Return only indices.",
      { query, candidates: candidates.map((item, index) => ({ index, title: item.title })) }) : null;
    const indices = [...new Set([...(order?.order ?? []), ...candidates.keys()])];
    return { candidates: indices.flatMap(index => candidates[index] ? [candidates[index]] : []),
      notice: warnings.length ? warnings.join(" · ") : undefined, searchLinks };
  }
  async preview(input: z.infer<typeof previewInput>) {
    const link = listingUrl(input.url);
    if (!link) throw new Error("Usa a página HTTPS de um produto numa loja suportada.");
    const html = await this.read(link.store, link.url);
    const $ = load(html);
    const title = $("h1").first().text().replace(/\s+/g, " ").trim();
    if (!title || title.length > 240) throw new Error("Título principal indisponível.");
    const { category, family, brand, reference } = input;
    const identity = { category, family, brand, reference, title };
    const candidate: Product = { id: "preview", url: link.url, model: "general", storage: 0, market: link.store.market, identity };
    if (!fold(title).includes(fold(brand))) throw new Error("A marca difere da ficha oficial.");
    const { fromHtml } = await import("./retail.js");
    const observation = fromHtml(link.store, candidate, html, 200);
    if (!observation.title || !observation.seller || !observation.cents) throw new Error(observation.evidence.at(-1) ?? "Oferta direta por confirmar.");
    const token = crypto.randomUUID();
    for (const [key, entry] of this.previews) if (entry.expires <= Date.now()) this.previews.delete(key);
    if (this.previews.size >= 64) this.previews.delete(this.previews.keys().next().value!);
    const referenceVerified = observation.referenceVerified === true && !/\b(bundle|pack|kit|conjunto)\b|\s\+\s/i.test(title);
    this.previews.set(token, { ...link, identity, referenceVerified, expires: Date.now() + 5 * 60000 });
    return { token, title, url: link.url, store: link.store.name, currency: link.store.market === "US" ? "USD" : "EUR", observation };
  }
  add(token: string, threshold: number | null) {
    const entry = this.previews.get(token);
    if (!entry || entry.expires <= Date.now()) throw new Error("A pré-visualização expirou.");
    const id = this.db.addListing(entry.store, entry.url, entry.identity, threshold, entry.referenceVerified);
    this.previews.delete(token);
    return id;
  }
}
