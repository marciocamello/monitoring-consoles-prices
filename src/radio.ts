import { load } from "cheerio";
import { sameProductUrl, type Product } from "./catalog.js";
import { variant } from "./extract.js";

export const radioCatalogUrl = "https://www.radiopopular.pt/categoria/consola-ps5-1";

export function radioCatalogLinks(html: string): { url: string; title: string }[] {
  const $ = load(html);
  return $(".product-grid-module .designation a[href]").toArray().flatMap(element => {
    const link = $(element);
    const title = link.text().replace(/\s+/g, " ").trim();
    try {
      const url = new URL(link.attr("href") ?? "", radioCatalogUrl);
      if (!title || url.origin !== new URL(radioCatalogUrl).origin || url.username || url.password ||
          !url.pathname.startsWith("/produto/")) return [];
      return [{ title, url: url.origin + url.pathname }];
    } catch { return []; }
  });
}

export function radioCatalogEvidence(links: ReturnType<typeof radioCatalogLinks>, product: Product): string[] {
  const exact = links.find(link => sameProductUrl(link.url, product.url));
  if (exact) return ["O catálogo ainda aponta para esta ficha; a página do produto não confirmou disponibilidade."];
  const alternatives = links.filter(link => {
    const item = variant(link.title);
    return item?.model === product.model && item.storage === product.storage;
  });
  if (alternatives.length) return ["O catálogo tem uma ficha candidata para a mesma variante.",
    ...alternatives.map(link => link.url)];
  return ["O catálogo consultado não mostrou outra ficha para esta variante."];
}
