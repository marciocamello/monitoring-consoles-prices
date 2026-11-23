import type { Snapshot } from "./extract.js";
type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}

// Nuxt serializes data as a table of references. Follow only the references required for this PDP.
export function wortenOffer(payload: string, productUrl: string): Snapshot["storeOffer"] {
  let table: unknown;
  try { table = JSON.parse(payload) as unknown; } catch { return; }
  const sku = /-(\d+)\/?$/.exec(new URL(productUrl).pathname)?.[1];
  if (!sku || !Array.isArray(table)) return;
  const values: unknown[] = table;
  const lookup = (value: unknown): unknown => typeof value === "number" && Number.isInteger(value) ? values[value] : undefined;
  const child = (value: unknown, key: string) => lookup(record(value)?.[key]);
  const members = (value: unknown) => Array.isArray(value) ? value.map(lookup) : [];
  const found: NonNullable<Snapshot["storeOffer"]>[] = [];
  for (const entry of values) {
    const products = members(child(child(entry, "productsData"), "products"));
    const product = products.find(item => String(child(child(child(item, "meta"), "refs"), "sku")) === sku);
    if (!product) continue;
    const chosen = child(child(product, "woffer"), "offer_id");
    if (typeof chosen !== "string") continue;
    const offer = members(child(child(entry, "offersData"), "offers")).find(item =>
      child(item, "offer_id") === chosen && String(child(item, "source_offer_code")) === sku);
    if (!offer) continue;
    const sellerId = child(offer, "seller_id");
    const sellerData = members(child(entry, "sellersData")).find(item => child(item, "seller_id") === sellerId);
    const seller = child(sellerData, "name");
    const stock = child(child(offer, "stock"), "is_in_stock");
    const price = child(child(offer, "price"), "final");
    const previous = child(child(offer, "price"), "original");
    const shipping = child(offer, "shipping");
    const deliveryDays = child(shipping, "max_time");
    if (typeof seller !== "string" || typeof price !== "string" || typeof stock !== "boolean") continue;
    found.push({ source: "Worten Nuxt buy-box SKU " + sku, seller, stock, current: price, offerId: chosen,
      previous: typeof previous === "string" ? previous : null, delivery: Number(deliveryDays) > 0 ? true : null });
  }
  return found.length && new Set(found.map(value => JSON.stringify(value))).size === 1 ? found[0] : undefined;
}
