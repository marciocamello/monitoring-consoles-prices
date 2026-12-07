import { load } from "cheerio";
import type { Store } from "./catalog.js";

export interface SearchPage {
  url: string;
  selector: string;
  suggestUrl?: string;
  renderFallback?: boolean;
}

const sources: Record<string, {
  path: string;
  param: string;
  selector?: string;
  params?: Record<string, string>;
  shopifySuggest?: boolean;
  renderFallback?: boolean;
}> = {
  worten: { path: "/search", param: "query", renderFallback: true },
  continente: { path: "/pesquisa/", param: "q", selector: ".ct-pdp-link a[href]" },
  tek4life: { path: "/search", param: "q", params: { type: "product" }, selector: "a.product-card__link[href]" },
  gamingreplay: { path: "/pt/module/ambjolisearch/jolisearch", param: "search_query", selector: "h2 a[href], h3 a[href], h4 a[href], h5 a[href]" },
  auchan: { path: "/pt/pesquisa", param: "q", params: { lang: "pt_PT" }, renderFallback: true },
  darty: { path: "/search", param: "q", shopifySuggest: true, renderFallback: true },
  youget: { path: "/pt/pesquisa", param: "s", selector: "article a[href], .product-title a[href], h2 a[href], h3 a[href], h4 a[href], main a[href]" },
  fnac: { path: "/SearchResult/ResultList.aspx", param: "Search" },
};

export function searchPage(store: Store, query: string): SearchPage | undefined {
  if (store.id === "meo" && /\b(?:lenovo|yoga|thinkpad|ideapad|macbook|port[aá]te(?:l|is)|laptop|desktop|computador(?:es)?|pc)\b/i.test(query)) {
    return { url: "https://loja.meo.pt/informatica/pcs", selector: "a[href*='/comprar/pcs/']", renderFallback: true };
  }
  if (store.id === "radio") return {
    url: new URL("/pesquisa/" + encodeURIComponent(query), "https://" + store.host).href,
    selector: "main a[href], article a[href], a[href^='/produto/']",
    renderFallback: true,
  };
  const source = sources[store.id];
  if (!source) return;
  const origin = "https://" + store.host;
  const url = new URL(source.path, origin);
  url.search = new URLSearchParams({ [source.param]: query, ...source.params }).toString();
  const suggestUrl = source.shopifySuggest
    ? origin + "/search/suggest.json?" + new URLSearchParams({ q: query, "resources[type]": "product", "resources[limit]": "10" }).toString()
    : undefined;
  return {
    url: url.href,
    selector: source.selector ?? "main a[href], article a[href], .product-card a[href], a.product-card[href]",
    suggestUrl,
    renderFallback: source.renderFallback,
  };
}

export function resultsOnPage(html: string, url: string, selector: string) {
  const $ = load(html);
  return $(selector).slice(0, 1500).toArray().flatMap(entry => {
    const anchor = $(entry);
    const href = anchor.attr("href");
    const parsed = href && URL.parse(href.trim(), url);
    const title = (anchor.attr("title") || anchor.attr("aria-label") || anchor.find("h2, h3, h4").first().text() ||
      anchor.text() || anchor.find("img[alt]").first().attr("alt") || "").replace(/\s+/g, " ").trim().slice(0, 180);
    return parsed && title.length >= 6 ? [{ url: parsed.href, title }] : [];
  });
}

export function resultsFromShopifySuggest(payload: string, baseUrl: string) {
  let data: unknown;
  try { data = JSON.parse(payload); } catch { return []; }
  const products = (data as { resources?: { results?: { products?: unknown } } })?.resources?.results?.products;
  if (!Array.isArray(products)) return [];
  return products.slice(0, 20).flatMap(entry => {
    const item = entry as { url?: unknown; title?: unknown };
    if (typeof item?.url !== "string" || typeof item?.title !== "string") return [];
    const parsed = URL.parse(item.url.trim(), baseUrl);
    const title = item.title.replace(/\s+/g, " ").trim().slice(0, 180);
    return parsed && title.length >= 6 ? [{ url: parsed.href, title }] : [];
  });
}
