import { international, isAmazon, priceCurrency, sameProductUrl, type Bundle, type Model, type Product, type Store } from "./catalog.js";
import type { PhysicalResult } from "./physical.js";

export type Status = "IN_STOCK" | "OUT_OF_STOCK" | "UNKNOWN" | "BLOCKED" | "LISTING_UNAVAILABLE" | "ERROR";
export interface Result {
  retryAt?: number;
  retryable?: boolean;
  deliveryPortugal?: boolean | null;
  pickupKey?: string;
  storePickup?: PhysicalResult;
  referenceVerified?: boolean;
  status: Status;
  cents: number | null;
  previousCents: number | null;
  seller: string | null;
  title: string | null;
  evidence: string[];
}
export interface Snapshot {
  title: string;
  heading: string | null;
  canonical: string | null;
  jsonLd: string[];
  purchase: "enabled" | "disabled" | null;
  soldOut: boolean;
  seller: string | null;
  current: string | null;
  previous: string | null;
  delivery: boolean | null;
  scope: string | null;
  storeOffer?: { source: string; seller: string; stock: boolean; current: string; previous: string | null; delivery: boolean | null; offerId?: string };
}
type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;
const string = (value: unknown): string | null => typeof value === "string" ? value : null;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];
export const fold = (value: string): string => value.normalize("NFKD").replace(/\p{M}|[®™]/gu, "").toLowerCase().trim();

export function priceCents(input: unknown): number | null {
  if (typeof input === "number") {
    const cents = Math.round(input * 100);
    return Number.isSafeInteger(cents) && cents > 0 && Math.abs(input * 100 - cents) < 1e-7 ? cents : null;
  }
  if (typeof input !== "string") return null;
  const raw = input.trim().replace(/^(€|EUR)\s*|\s*(€|EUR)$/gi, "").trim();
  const match = /^(?<whole>\d+|\d{1,3}(?:[ .,\u00a0\u202f]\d{3})+)(?:[.,](?<fraction>\d{1,2}))?$/.exec(raw);
  if (!match?.groups?.whole) return null;
  const whole = match.groups.whole;
  const separators: string[] = whole.match(/[^\d]/g) ?? [];
  if (new Set(separators.map(x => /\s/.test(x) ? " " : x)).size > 1 ||
      (match.groups.fraction && separators.includes(raw.at(-match.groups.fraction.length - 1) ?? ""))) return null;
  return priceCents(Number(whole.replace(/\D/g, "") + "." + (match.groups.fraction ?? "0")));
}

function term(value: unknown): string | null {
  const text = string(value) ?? string(object(value)?.["@id"]);
  return text?.split(/[\/#]/).filter(Boolean).at(-1)?.replace(/^schema:/, "") ?? null;
}
const hasType = (node: RecordValue, type: string) => list(node["@type"]).some(value => term(value) === type);
const nonNew = /\b(?:recondicionad\w*|reconditionne\w*|usad[oa]s?|refurbished|used|renewed|gebraucht|outlet|caixa aberta)\b/;
const extras = /\b(?:bundle|conjunto|pack|wolverine|fortnite|edicao limitada|limited edition|30 aniversario|2 comandos|game pass)\b|\s\+\s/;
const bundleTitles: Record<Bundle, RegExp> = {
  "two-controllers": /^(?:consola ps5 standard \+ 2 comandos dualsense(?: \(branco\))?|(?:consola )?playstation\s?5 - slim digital - 825\s?gb - 2025 - 2 comandos dualsense)$/,
};

export function variant(title: string, expected?: Product): { model: Model; storage: number } | null {
  const value = fold(title).replace(/\s+/g, " ");
  if (nonNew.test(value) || (expected?.bundle ? !bundleTitles[expected.bundle].test(value) : extras.test(value)) ||
      /^(?:comando|jogo|suporte|ssd|leitor|tampa|capa|unidade|acessorio)\b/.test(value)) return null;
  const capacity = /\b(\d+(?:[.,]\d+)?)\s*(gb|tb|go|to)\b/.exec(value);
  const storage = capacity ? Number(capacity[1]?.replace(",", ".")) * (capacity[2]?.startsWith("t") ? 1000 : 1) : expected?.storage;
  if (!storage) return null;
  if (/\bxbox (?:consol[ae] )?series [xs]\b/.test(value)) {
    if ((!capacity && !expected) || /series [xs]\s*[/&]|\b(?:expansao|headset|capa|suporte|volante|videojogo|replacement|accessories|accessory|storage expansion|protective case)\b/.test(value) ||
        (/\bcontroller\b/.test(value) && !/\bconsole\b/.test(value))) return null;
    if (/\bseries s\b/.test(value)) return [512, 1000].includes(storage) ? { model: "xboxSeriesS", storage } : null;
    if (storage !== 1000) return null;
    return { model: /\bdigital\b|sem leitor/.test(value) ? "xboxSeriesXDigital" : "xboxSeriesX", storage };
  }
  if (!/\b(?:ps\s?5|playstation\s?5)\b/.test(value)) return null;
  if (!expected?.bundle && /\bpro\b/.test(value)) return storage === 2000 ? { model: "pro", storage } : null;
  if (!/\bslim\b/.test(value) && !expected) return null;
  if (/\bdigital\b|sem leitor/.test(value)) return [825, 1000].includes(storage) ? { model: "digital", storage } : null;
  if (expected?.model === "digital") return null;
  return storage === 1000 ? { model: "disc", storage } : null;
}

function documents(scripts: string[]): RecordValue[] {
  const nodes: RecordValue[] = [];
  function visit(value: unknown, depth = 0): void {
    if (depth > 8) return;
    for (const entry of list(value)) {
      const node = object(entry);
      if (!node) continue;
      nodes.push(node);
      for (const key of ["@graph", "mainEntity", "offers", "seller"]) visit(node[key], depth + 1);
    }
  }
  for (const script of scripts) {
    try { visit(JSON.parse(script) as unknown); } catch { /* Broken JSON-LD is common. */ }
  }
  return nodes;
}
function availability(value: unknown): Status | null {
  switch (term(value)) {
    case "InStock": case "OnlineOnly": case "LimitedAvailability": return "IN_STOCK";
    case "OutOfStock": case "SoldOut": case "BackOrder": case "PreOrder":
    case "PreSale": case "Discontinued": case "InStoreOnly": return "OUT_OF_STOCK";
    default: return null;
  }
}
function country(value: unknown): string | null {
  return string(value) ?? string(object(value)?.name);
}
const local = (value: string) => /^(pt|prt|portugal)$/i.test(value.trim());
function productReferences(item: RecordValue): string[] {
  const mpn = string(item.mpn);
  const identifiers = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14"].flatMap(key => {
    const value = item[key];
    const code = string(value) ?? (typeof value === "number" && Number.isSafeInteger(value) ? String(value) : "");
    return /^(?:\d{8}|\d{12,14})$/.test(code) ? [code] : [];
  });
  return mpn ? [mpn, ...identifiers] : identifiers;
}

export function primaryCatalogReference(scripts: string[], url: string, canonical: string | undefined, heading: string): string | undefined {
  if (canonical && !sameProductUrl(canonical, url)) return;
  const products = documents(scripts).filter(item => hasType(item, "Product") &&
    fold(string(item.name) ?? "") === fold(heading) && (!item.itemCondition || term(item.itemCondition) === "NewCondition"));
  const tied = products.filter(item => [item.url, item["@id"]].some(value => typeof value === "string" && sameProductUrl(value, url)));
  const matches = tied.length ? tied : canonical ? products.filter(item => !item.url && !item["@id"]) : [];
  const references = [...new Set(matches.flatMap(item => productReferences(item).slice(0, 1)))];
  return references.length === 1 ? references[0] : undefined;
}

const directSeller = (value: string, store: Store) => {
  const seller = fold(value).replace(/[.]/g, "");
  if (isAmazon(store)) return ["amazon", store.host.replace(/^www\.|\./g, ""), "amazoneusarl",
    "amazoncomservicesllc", "amazonexportsalesllc"].includes(seller.replace(/\s/g, ""));
  if (store.id === "techinn") return ["techinn", "tradeinn", "tradeinn retail services sl",
    "tradeinn retail services, sl"].includes(seller);
  if (store.id === "pcc") return seller === "pccomponentes" || seller === "pccomponentes portugal";
  if (store.id === "fnac") return ["fnac", "fnacpt", "fnac portugal"].includes(seller);
  if (store.id === "darty") return ["darty", "darty portugal"].includes(seller);
  return seller === fold(store.name);
};

export function failure(status: "UNKNOWN" | "ERROR" | "BLOCKED" | "LISTING_UNAVAILABLE", ...evidence: string[]): Result {
  return { status, cents: null, previousCents: null, seller: null, title: null, evidence };
}
export function repairReference(store: Store, product: Product, snap: Snapshot): Result | undefined {
  if (!snap.canonical || !sameProductUrl(new URL(snap.canonical, product.url).href, product.url)) return;
  const matches = documents(snap.jsonLd).filter(item => hasType(item, "Product") &&
    [item.url, item["@id"]].some(value => typeof value === "string" && sameProductUrl(new URL(value, product.url).href, product.url)));
  if (matches.length !== 1) return;
  const item = matches[0]!;
  const offer = object(item.offers);
  const heading = string(item.name);
  if (!heading || !offer || !hasType(offer, "Offer") || !availability(offer.availability) ||
      term(offer.itemCondition ?? item.itemCondition) !== "NewCondition") return;
  const seller = string(object(offer.seller)?.name) ?? string(offer.seller);
  if (!seller || !directSeller(seller, store) || snap.seller && !directSeller(snap.seller, store)) return;
  const result = interpret(store, product, { ...snap, canonical: product.url, heading, scope: null, purchase: null,
    current: null, previous: null, soldOut: false, delivery: null, seller: null, storeOffer: undefined });
  const shownPrice = priceCents(snap.current);
  if (result.cents && result.title && result.seller && ["IN_STOCK", "OUT_OF_STOCK"].includes(result.status) &&
      (!shownPrice || shownPrice === result.cents) &&
      (!snap.soldOut || result.status === "OUT_OF_STOCK") && (snap.delivery !== false || result.status === "OUT_OF_STOCK") &&
      (snap.purchase !== "enabled" || result.status === "IN_STOCK") && (snap.purchase !== "disabled" || result.status === "OUT_OF_STOCK") &&
      (!snap.storeOffer || directSeller(snap.storeOffer.seller, store) &&
        priceCents(snap.storeOffer.current) === result.cents && snap.storeOffer.stock === (result.status === "IN_STOCK"))) return result;
}

export function interpret(store: Store, product: Product, snap: Snapshot): Result {
  if (snap.canonical && !sameProductUrl(snap.canonical, product.url)) return failure("UNKNOWN", "Canonical URL does not match catalog product", snap.canonical);
  const nodes = documents(snap.jsonLd);
  const byId = new Map(nodes.filter(x => typeof x["@id"] === "string" && Object.keys(x).length > 1).map(x => [x["@id"], x]));
  const resolve = (value: unknown) => {
    const node = object(value);
    return node && Object.keys(node).length === 1 ? byId.get(node["@id"]) ?? node : node;
  };
  const belongs = (value: unknown) => typeof value === "string" && sameProductUrl(value.startsWith("/") && !value.startsWith("//") ? new URL(value, product.url).href : value, product.url);
  const products = nodes.filter(x => hasType(x, "Product"));
  const tied = products.filter(x => belongs(x.url) || belongs(x["@id"]));
  // An unlinked Product needs exact agreement with the page heading, never a similar recommendation.
  const heading = snap.heading;
  const matches = tied.length ? tied : products.filter(x => !x.url && !x["@id"] && heading &&
    fold(string(x.name) ?? "") === fold(heading));
  const title = heading ?? string(matches[0]?.name);
  const matchesIdentity = (name: string | null) => {
    if (!name) return false;
    if (product.identity) return fold(name).replace(/\s+/g, " ") === fold(product.identity.title).replace(/\s+/g, " ")
      && !nonNew.test(fold(name));
    const identified = variant(name, product);
    return identified?.model === product.model && identified.storage === product.storage;
  };
  if (!matchesIdentity(title)) {
    return failure("UNKNOWN", "Primary title does not match catalog variant", title ?? "(missing heading)");
  }
  const evidence = ["Catalog identity matched: " + title];
  const foreign = international(store.market);
  const currency = priceCurrency(store.market);
  if (matches.length && matches.every(item => item.itemCondition && term(item.itemCondition) !== "NewCondition")) {
    return failure("UNKNOWN", ...evidence, "Primary Product condition excluded");
  }
  const native = snap.storeOffer;
  if (native) evidence.push(native.source + ": seller=" + native.seller + "; online stock=" + native.stock +
    "; delivery=" + native.delivery + "; current=" + native.current);
  if (snap.seller && native && fold(snap.seller) !== fold(native.seller)) {
    return failure("UNKNOWN", ...evidence, "Primary offer seller signals disagree");
  }
  const seller = snap.seller ?? native?.seller ?? null;
  if (seller && !directSeller(seller, store)) return failure("UNKNOWN", ...evidence, "Primary seller excluded: " + seller);
  const expectedReference = product.identity?.reference;
  const retailSku = store.id === "worten" && native?.offerId && directSeller(native.seller, store)
    ? /-(\d+)\/?$/.exec(new URL(product.url).pathname)?.[1] : undefined;
  const usingRetailSku = Boolean(retailSku && expectedReference === retailSku);
  if (usingRetailSku) evidence.push("Catalog reference is the Worten SKU for this listing");
  const accepted = [];
  let listed = 0;
  let referenceVerified = false;
  for (const item of matches) {
    const itemTitle = string(item.name);
    if (item.itemCondition && term(item.itemCondition) !== "NewCondition") continue;
    if (!matchesIdentity(itemTitle)) continue;
    const references = productReferences(item);
    if (usingRetailSku) continue;
    if (references.length && expectedReference && !references.some(value => fold(value) === fold(expectedReference))) {
      return failure("UNKNOWN", ...evidence, "Manufacturer reference conflicts with the tracked variant");
    }
    if (references.length && expectedReference && (tied.includes(item) || snap.canonical && matches.length === 1 &&
      sameProductUrl(snap.canonical, product.url))) referenceVerified = true;
    const offers = list(item.offers).flatMap(value => {
      const offer = resolve(value);
      if (!offer) return [];
      if (!hasType(offer, "AggregateOffer")) return [offer];
      return list(offer.offers).map(resolve).filter((child): child is RecordValue => child !== null);
    });
    for (const offer of offers) {
      if (offer.url && !belongs(offer.url)) continue;
      listed += 1;
      const offered = resolve(offer.itemOffered);
      if (offered) {
        const offeredUrl = offered.url ?? offered["@id"];
        const offeredTitle = string(offered.name);
        const offeredMpn = string(offered.mpn);
        if (offeredUrl && !belongs(offeredUrl) ||
            offeredMpn && expectedReference && fold(offeredMpn) !== fold(expectedReference) ||
            offeredTitle && !matchesIdentity(offeredTitle)) continue;
      }
      if (offer.itemCondition && term(offer.itemCondition) !== "NewCondition") continue;
      const offerSeller = string(resolve(offer.seller)?.name) ?? string(offer.seller);
      if (offerSeller && !directSeller(offerSeller, store)) continue;
      if (store.marketplace && !offerSeller && (!seller || matches.length !== 1 || offers.length !== 1)) continue;
      const shipping = list(offer.shippingDetails).map(resolve).filter((value): value is RecordValue => value !== null);
      const countries = shipping.flatMap(details => list(details.shippingDestination))
        .flatMap(destination => list(object(destination)?.addressCountry).map(country)).filter((x): x is string => x !== null);
      if (countries.length && !countries.some(local)) continue;
      const allowsPortugal = shipping.some(details => details.doesNotShip !== true && details.doesNotShip !== "true" &&
        list(details.shippingDestination).some(value => {
          const destination = object(value);
          return destination && !destination.addressRegion && !destination.postalCode &&
            !destination.postalCodeRange && !destination.postalCodePrefix &&
            list(destination.addressCountry).map(country).some(code => code && local(code));
        }));
      const excludesPortugal = shipping.some(details => (details.doesNotShip === true || details.doesNotShip === "true") &&
        list(details.shippingDestination).some(value => list(object(value)?.addressCountry).map(country).some(code => code && local(code))));
      const cents = string(offer.priceCurrency)?.toUpperCase() === currency ? priceCents(offer.price) : null;
      accepted.push({ status: availability(offer.availability), cents, seller: offerSeller,
        delivery: excludesPortugal ? false : allowsPortugal ? true : null });
    }
  }
  const distinct = [...new Map(accepted.map(x => [JSON.stringify(x), x])).values()];
  const offer = distinct.length === 1 ? distinct[0] : undefined;
  if (products.length) evidence.push("JSON-LD Product matches: " + matches.length + "; eligible offers: " + distinct.length);
  if (offer) evidence.push("JSON-LD direct Offer: " + (offer.status ?? "no availability") + "; " + currency + " minor units " + (offer.cents ?? "unknown"));
  if (snap.scope) evidence.push("Primary DOM " + snap.scope + ": purchase=" + snap.purchase + "; soldOut=" + snap.soldOut + "; delivery=" + snap.delivery);
  const chosenSeller = seller ?? offer?.seller ?? (store.marketplace ? null : store.name);
  if (!chosenSeller) return failure("UNKNOWN", ...evidence, "Direct seller unverified");
  if (!accepted.length && listed) return failure("UNKNOWN", ...evidence, "No eligible new direct offer for Portugal");
  const domPrice = priceCents(snap.current);
  if (domPrice) evidence.push("Primary DOM current " + currency + " minor units: " + domPrice);
  const nativePrice = priceCents(native?.current);
  const cents = domPrice ?? nativePrice ?? offer?.cents ?? null;
  const previous = priceCents(snap.previous ?? native?.previous);
  let status: Status = "UNKNOWN";
  const negative = snap.soldOut || snap.purchase === "disabled" || snap.delivery === false || offer?.delivery === false;
  if (native && !native.stock && snap.purchase !== "enabled") {
    status = "OUT_OF_STOCK";
    if (offer?.status === "IN_STOCK") evidence.push("SKU-linked online stock overrides conflicting JSON-LD");
  } else if (native && (!native.stock || negative || (domPrice && nativePrice && domPrice !== nativePrice))) {
    evidence.push("Primary store data conflicts with purchase controls or displayed price");
  } else if (native?.stock && cents && (native.delivery || snap.purchase === "enabled")) {
    status = "IN_STOCK";
  } else if (distinct.length > 1) evidence.push("Conflicting eligible offers");
  else if (negative && (offer?.status === "IN_STOCK" || snap.purchase === "enabled" && snap.soldOut)) evidence.push("Conflicting online availability signals");
  else if (negative || offer?.status === "OUT_OF_STOCK") {
    if (snap.purchase !== "enabled" || snap.delivery === false) status = "OUT_OF_STOCK";
    else evidence.push("Purchase button conflicts with structured availability");
  } else if (cents && (snap.purchase === "enabled" || offer?.status === "IN_STOCK")) {
    // A product-local cart action on a Portuguese storefront establishes online ordering.
    // Where the site publishes destination restrictions, they take precedence.
    if (snap.purchase === "enabled" || snap.delivery === true || offer?.delivery) status = "IN_STOCK";
    else evidence.push("Online order or Portugal delivery not established");
  } else evidence.push("No decisive primary offer stock evidence");
  if (domPrice && offer?.cents && domPrice !== offer.cents) {
    evidence.push("Displayed price overrides different structured price");
  }
  const deliveryPortugal = snap.delivery === false || offer?.delivery === false ? false :
    snap.delivery === true || offer?.delivery === true ? true : null;
  if (foreign) {
    evidence.push("Delivery to Portugal: " + (deliveryPortugal === true ? "confirmed for this offer" :
      deliveryPortugal === false ? "unavailable" : "unconfirmed"));
    if (status === "IN_STOCK" && deliveryPortugal !== true) status = "UNKNOWN";
  }
  return { status, cents, previousCents: previous && cents && previous > cents ? previous : null, seller: chosenSeller, title, evidence,
    deliveryPortugal: foreign ? deliveryPortugal : undefined, referenceVerified: referenceVerified || undefined };
}
