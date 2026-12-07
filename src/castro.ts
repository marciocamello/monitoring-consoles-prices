import type { Cheerio, CheerioAPI } from "cheerio";
import type { AnyNode } from "domhandler";
import { fold } from "./extract.js";
import type { Branch, BranchStatus, PhysicalResult } from "./physical.js";

export function castroAvailability($: CheerioAPI, scope: Cheerio<AnyNode>): {
  online?: boolean; physical: PhysicalResult;
} {
  let online: boolean | undefined;
  const locations = new Map<string, Branch>();
  let incomplete = false;
  for (const node of scope.find(".product-availability-location").toArray()) {
    const row = $(node);
    const location = row.find(".product-stock-store").text().trim().replace(/:$/, "");
    const value = row.find(".product-availability-right").first().clone();
    value.find("[data-toggle='tooltip']").remove();
    const label = fold(value.text().trim());
    const status: BranchStatus = row.hasClass("product-stock-on") && label === "disponivel" ? "AVAILABLE" :
      label === "disponivel por encomenda" || ["indisponivel", "esgotado", "sem stock"].includes(label) ? "NONE" : "UNKNOWN";
    const id = fold(location);
    if (id === "online") {
      online = status === "AVAILABLE" ? true : status === "NONE" ? false : undefined;
    } else if (id === "mozelos" || id === "porto") {
      const previous = locations.get(id);
      const confirmed = previous && previous.status !== status ? "UNKNOWN" : status;
      if (confirmed === "UNKNOWN") incomplete = true;
      locations.set(id, { id, name: "Castro Electrónica " + location, city: location, status: confirmed });
    }
  }
  const branches = [...locations.values()];
  return { online, physical: { status: branches.length === 0 ? "UNKNOWN" : incomplete || branches.length < 2 ? "PARTIAL" : "OK",
    branches, evidence: ["Castro Electrónica · disponibilidade imediata por loja · " + branches.length + " lojas reportadas"] } };
}
