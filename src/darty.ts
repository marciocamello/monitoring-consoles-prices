import { load, type CheerioAPI } from "cheerio";
import type { Branch, PhysicalResult } from "./physical.js";

const source = "Darty · Consultar disponibilidade nas lojas";
const locationId = /^gid:\/\/shopify\/Location\/(\d+)$/;

export function dartyPickup($: CheerioAPI): PhysicalResult {
  const modalIds = new Set($("h1").first().closest("section[id^='ProductInfo-']")
    .find(".scx-store-pickup-info--wrapper scx-modal-opener[data-modal-id]").toArray()
    .map(opener => opener.attribs["data-modal-id"]).filter(id => /^store-modal-\d+$/.test(id ?? "")));
  const modal = modalIds.size === 1 ? $("scx-modal").filter((_, element) => modalIds.has(element.attribs.id)) : $();
  const renderer = modal.find("darty-store-renderer").filter((_, element) =>
    element.attribs["data-target-id"] === modal.attr("id"));
  const raw = renderer.length === 1 ? renderer.attr("data-stock") : undefined;
  let stock: unknown;
  try { stock = raw ? JSON.parse(raw) : null; } catch { stock = null; }
  if (typeof stock !== "object" || !stock || Array.isArray(stock)) {
    return { status: "UNKNOWN", branches: [], evidence: [source + " · sem lista da oferta"] };
  }
  const locations = new Map<string, Pick<Branch, "name" | "address">>();
  for (const script of $("script:not([src])").toArray()) {
    const data = $(script).text();
    if (!data.includes("store_metafields")) continue;
    for (const [, id, fields] of data.matchAll(/^[ \t]*stores\["(\d+)"\]\s*=\s*\{([\s\S]*?)^[ \t]*\}/gm)) {
      const name = /^[ \t]*name:\s*("(?:[^"\\]|\\.)+"),/m.exec(fields ?? "")?.[1];
      const address = /^[ \t]*address:\s*`([^`]+)`,/m.exec(fields ?? "")?.[1];
      if (!id || !name) continue;
      try {
        const label: unknown = JSON.parse(name);
        if (typeof label !== "string" || !label.trim()) continue;
        locations.set(id, { name: "Darty " + label.trim(),
          address: address ? load(address.replace(/<br\s*\/?>/gi, ", "), null, false).text().replace(/\s+/g, " ").trim() : undefined });
      } catch { /* Skip an unexpected location entry. */ }
    }
  }
  const warehouse = renderer.attr("data-online-wh");
  const branches: Branch[] = [];
  let partial = false;
  for (const [key, available] of Object.entries(stock)) {
    const id = locationId.exec(key)?.[1];
    if (id && id === warehouse) continue;
    const location = id ? locations.get(id) : undefined;
    if (!id || !location) { partial = true; continue; }
    if (typeof available !== "boolean") partial = true;
    branches.push({ id, ...location, status: available === true ? "AVAILABLE" : available === false ? "NONE" : "UNKNOWN" });
  }
  return { status: branches.length ? partial ? "PARTIAL" : "OK" : "UNKNOWN", branches,
    evidence: [source + " · " + branches.length + " lojas consultadas, " +
      branches.filter(branch => branch.status === "AVAILABLE").length + " com stock imediato"] };
}
