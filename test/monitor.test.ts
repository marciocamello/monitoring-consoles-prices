import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stores, type Product, type Store } from "../src/catalog.js";
import { Repository } from "../src/db.js";
import { failure, interpret, priceCents, variant, type Result, type Snapshot } from "../src/extract.js";
import { Monitor } from "../src/monitor.js";
import { fromHtml, RetailReader } from "../src/retail.js";
import { wortenOffer } from "../src/worten.js";
import { checkPhysical, isWortenPickup, parseFnacBranches, parseWortenBranches, type BranchStatus } from "../src/physical.js";
import { retryAfterAt } from "../src/access.js";
import { radioCatalogEvidence, radioCatalogLinks } from "../src/radio.js";

const worten = stores.find(store => store.id === "worten")!;
const digital = worten.products[0]!;
const sony = stores.find(store => store.id === "sony")!;
const disc = sony.products.find(product => product.model === "disc")!;
const baseTitle = "Consola PS5 Slim Digital (1 TB)";
const newOffer = { "@type": "Offer", price: "519.99", priceCurrency: "EUR", availability: "https://schema.org/InStock",
  seller: { name: "Worten" }, itemCondition: "https://schema.org/NewCondition" };
const snapshot = (extra: Partial<Snapshot> = {}): Snapshot => ({
  title: baseTitle, heading: baseTitle, canonical: digital.url, jsonLd: [], purchase: null, soldOut: false,
  seller: null, current: null, previous: null, delivery: null, scope: null, ...extra,
});
function productLd(offers: unknown, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ "@type": "Product", name: baseTitle, url: digital.url, offers, ...extra });
}

test("prices in Portuguese and international formats use integer cents", () => {
  for (const [value, cents] of [["€1.099,99", 109999], ["EUR 1,099.99", 109999], ["1 099,99 €", 109999],
    ["399,9", 39990], ["399.99", 39999], [599.99, 59999], ["1.099", 109900], ["349", 34900]] as const) {
    assert.equal(priceCents(value), cents);
  }
  for (const bad of ["399,99 € - 29%", "$399.99", "399.99 USD", "1.099.99", "€ 5/mês", "1,00,99", 0, NaN, 1.999]) {
    assert.equal(priceCents(bad), null, String(bad));
  }
});

test("variant classification rejects used consoles, bundles, accessories and different capacity", () => {
  assert.deepEqual(variant("Consola Sony PlayStation®5 Slim Digital 825 GB"), { model: "digital", storage: 825 });
  assert.deepEqual(variant("PS5 Slim 1 TB"), { model: "disc", storage: 1000 });
  assert.deepEqual(variant("Consola PS5 Pro 2TB"), { model: "pro", storage: 2000 });
  for (const name of ["Consola PS5 Slim 1 TB + DualSense", "Bundle PS5 Slim 1 TB", "PS5 Pro 2TB recondicionada",
    "Comando PS5 Slim 1TB", "PS5 Slim Digital 500GB", "PS5 Pro 1TB", "PlayStation 5 825GB"]) assert.equal(variant(name), null);
});

test("catalogued bundles match their own titles and reject base, used and different packs", () => {
  const titles = {
    "worten-disc-1000-two-controllers": "Consola PS5 Standard + 2 Comandos Dualsense (Branco)",
    "fnac-digital-825-two-controllers": "Consola PlayStation®5 - Slim Digital - 825GB - 2025 - 2 Comandos DualSense®",
  };
  for (const [id, title] of Object.entries(titles)) {
    const product = stores.flatMap(store => store.products).find(product => product.id === id);
    assert.ok(product);
    assert.deepEqual(variant(title, product), { model: product.model, storage: product.storage });
    assert.equal(variant(title + " (Outlet Caixa Aberta)", product), null);
    assert.equal(variant(product.model === "disc" ? "Consola PS5 Standard 1 TB" : "Consola PS5 Slim Digital 825GB", product), null);
    const base = { ...product, bundle: undefined };
    assert.equal(variant(title, base), null);
  }
});

test("matching JSON-LD resolves graph references and ignores malformed documents", () => {
  const ld = JSON.stringify({ "@graph": [
    { "@type": ["Thing", "Product"], url: digital.url, name: baseTitle, offers: { "@id": "#o" } },
    { ...newOffer, "@id": "#o", seller: { "@id": "#s" }, shippingDetails: { shippingDestination: { addressCountry: { name: "PT" } } } },
    { "@id": "#s", "@type": "Organization", name: "Worten" },
  ] });
  const inspected = interpret(worten, digital, snapshot({ jsonLd: ["{broken", ld] }));
  assert.equal(inspected.status, "IN_STOCK");
  assert.equal(inspected.cents, 51999);
  assert.equal(inspected.seller, "Worten");
});

test("AggregateOffer uses the eligible child and excludes marketplace and used prices", () => {
  const offers = { "@type": "AggregateOffer", lowPrice: 199.99, priceCurrency: "EUR", offers: [
    { ...newOffer, price: 199.99, seller: { name: "Other seller" } },
    { ...newOffer, price: 299.99, itemCondition: "https://schema.org/UsedCondition" },
    { ...newOffer, availability: "OutOfStock" },
  ] };
  const inspected = interpret(worten, digital, snapshot({ jsonLd: [productLd(offers)] }));
  assert.equal(inspected.status, "OUT_OF_STOCK");
  assert.equal(inspected.cents, 51999);
  const unscoped = interpret(worten, digital, snapshot({ jsonLd: [productLd({ ...offers, offers: [] })] }));
  assert.equal(unscoped.status, "UNKNOWN");
  assert.equal(unscoped.cents, null);
});

test("a recommendation, wrong region, secondary variant and generic cart cannot establish stock", () => {
  const otherUrl = worten.products[1]!.url;
  assert.equal(interpret(worten, digital, snapshot({ jsonLd: [productLd(newOffer, { url: otherUrl })] })).status, "UNKNOWN");
  assert.equal(interpret(worten, digital, snapshot({ jsonLd: [productLd({ ...newOffer, url: otherUrl })] })).status, "UNKNOWN");
  assert.equal(interpret(worten, digital, snapshot({ purchase: "enabled", current: "419,99", seller: "Worten",
    jsonLd: [productLd({ ...newOffer, shippingDetails: { shippingDestination: { addressCountry: "ES" } } })] })).status, "UNKNOWN");
  const html = '<h1>' + baseTitle + '</h1><div class="recommendations"><button>Comprar</button><span>Esgotado</span></div>';
  assert.equal(fromHtml(worten, digital, html, 200).status, "UNKNOWN");
});

test("missing, disabled, conflicting, explicit online controls and block statuses stay distinct", () => {
  assert.equal(interpret(worten, digital, snapshot()).status, "UNKNOWN");
  assert.equal(interpret(worten, digital, snapshot({ seller: "Worten", soldOut: true })).status, "OUT_OF_STOCK");
  assert.equal(interpret(worten, digital, snapshot({ seller: "Worten", soldOut: true, jsonLd: [productLd(newOffer)] })).status, "UNKNOWN");
  assert.equal(interpret(worten, digital, snapshot({ seller: "Marketplace seller", purchase: "enabled", current: "399,99" })).status, "UNKNOWN");
  assert.equal(fromHtml(worten, digital, "<title>Just a moment...</title>", 200).status, "BLOCKED");
  assert.equal(fromHtml(worten, digital, "<title>Forbidden</title>", 403).status, "BLOCKED");
  assert.equal(fromHtml(worten, digital, "<title>Unavailable</title>", 503).status, "ERROR");
  const html = '<section data-testid="pdp"><h1>Consola PlayStation®5 - 1 TB</h1>' +
    '<div data-qa="mfeCtaMain"><button>Adicionar ao carrinho</button></div>' +
    '<span data-qa="mfeCtaMain#offer0#finalPrice">€649,99</span><aside class="recommendations">Esgotado</aside></section>';
  assert.equal(fromHtml(sony, disc, html, 200).status, "IN_STOCK");
  assert.equal(fromHtml(sony, disc, html.replace("<button>", "<button disabled>"), 200).status, "UNKNOWN");
});

test("Worten native availability follows the exact product, selected offer and seller", () => {
  const table: unknown[] = [];
  const ref = (value: unknown) => table.push(value) - 1;
  const sku = ref("7918505");
  const offerId = ref("selected-offer");
  const sellerId = ref("retailer");
  const selected = ref({ offer_id: offerId, source_offer_code: sku, seller_id: sellerId,
    stock: ref({ is_in_stock: ref(false) }), price: ref({ final: ref("499.99"), original: ref("549.99") }) });
  const other = ref({ offer_id: ref("recommendation"), source_offer_code: ref("7918498"), seller_id: sellerId,
    stock: ref({ is_in_stock: ref(true) }), price: ref({ final: ref("199.99") }) });
  const item = ref({ meta: ref({ refs: ref({ sku }) }), woffer: ref({ offer_id: offerId }) });
  ref({
    productsData: ref({ products: ref([item]) }), offersData: ref({ offers: ref([other, selected]) }),
    sellersData: ref([ref({ seller_id: sellerId, name: ref("Worten") })]),
  });
  const storeOffer = wortenOffer(JSON.stringify(table), digital.url);
  assert.ok(storeOffer);
  assert.equal(wortenOffer(JSON.stringify(table), worten.products[1]!.url), undefined);
  const result = interpret(worten, digital, snapshot({ storeOffer, jsonLd: [productLd(newOffer)] }));
  assert.equal(result.status, "OUT_OF_STOCK");
  assert.equal(result.cents, 49999);
  assert.equal(result.previousCents, 54999);
  assert.ok(result.evidence.includes("SKU-linked online stock overrides conflicting JSON-LD"));

  const title = "Bundle Portátil Lenovo 512 GB + Rato";
  const legacy: Product = { ...digital, model: "general", identity: {
    title, family: title, brand: "Lenovo", category: "Portáteis", reference: "7918505",
  } };
  const document = snapshot({ heading: title, storeOffer: { ...storeOffer, stock: true, delivery: true },
    jsonLd: [JSON.stringify({ "@type": "Product", url: legacy.url, name: title, mpn: "83QS0001PT" })] });
  const recovered = interpret(worten, legacy, document);
  assert.equal(recovered.status, "IN_STOCK");
  assert.equal(recovered.cents, 49999);
  assert.equal(recovered.referenceVerified, undefined);
  assert.equal(interpret(worten, { ...legacy, identity: { ...legacy.identity!, reference: "83QS0002PT" } }, document).status, "UNKNOWN");
  assert.equal(interpret(worten, legacy, { ...document, storeOffer: undefined }).status, "UNKNOWN");
});

const observation = (status: Result["status"], cents: number | null): Result => ({
  status, cents, previousCents: null, title: "Test observation", seller: "Test", evidence: [],
});

test("location failures stay distinct from stock and the official catalog ignores navigation links", () => {
  const store = stores.find(shop => shop.id === "radio")!;
  const product = store.products[0]!;
  const catalog = '<footer><a href="' + product.url + '">PS5 Slim Digital 825 GB</a></footer>' +
    '<div class="product-grid-module"><div class="designation">' +
    '<a href="/produto/consola-ps5-slim-digital-nova">Consola PS5 Slim Digital 825 GB</a>' +
    '<a href="https://other.example/produto/consola">Consola PS5 Slim Digital 825 GB</a>' +
    '<a href="/produto/consola-pack">Consola PS5 Slim Digital 825 GB + Fortnite</a></div></div>';
  const listings = radioCatalogLinks(catalog);
  assert.equal(listings.length, 2);
  assert.deepEqual(radioCatalogEvidence(listings, product).slice(1),
    ["https://www.radiopopular.pt/produto/consola-ps5-slim-digital-nova"]);
  assert.equal(fromHtml(store, product, "", 404).status, "LISTING_UNAVAILABLE");
  assert.equal(fromHtml(store, product, "", 410).status, "LISTING_UNAVAILABLE");
  assert.equal(fromHtml(store, product, "", 503).status, "ERROR");
});

test("Retry-After accepts seconds and HTTP dates and rejects stale or out-of-range values", () => {
  const now = Date.parse("Mon, 23 Nov 2026 12:00:00 GMT");
  assert.equal(retryAfterAt("7200", now), now + 7200000);
  assert.equal(retryAfterAt("Mon, 23 Nov 2026 16:00:00 GMT", now), now + 14400000);
  assert.equal(retryAfterAt("Sun, 22 Nov 2026 12:00:00 GMT", now), undefined);
  assert.equal(retryAfterAt("999999999999999999999", now), undefined);
});

test("HTTP and transport failures report whether a retry can be useful", async context => {
  const reader = new RetailReader();
  const signal = new AbortController().signal;
  const mocked = context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 502 }));
  try {
    assert.equal((await reader.check(worten, digital, signal)).retryable, true);
    mocked.mock.mockImplementation(async () => new Response(null, { status: 418 }));
    assert.equal((await reader.check(worten, digital, signal)).retryable, false);
    mocked.mock.mockImplementation(async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); });
    const reset = await reader.check(worten, digital, signal);
    assert.equal(reset.retryable, true);
    assert.ok(reset.evidence.includes("Transport: ECONNRESET"));
  } finally { await reader.close(); }
});

test("a scan uses one retry across the entire store, not one for every failed product", async () => {
  const db = new Repository(":memory:");
  const store = stores.find(shop => shop.id === "radio")!;
  for (const shop of stores) db.shopSettings(shop.id, shop.id === store.id, 60);
  let attempts = 0;
  const reader = { async check() {
    attempts += 1;
    return { ...failure("ERROR", "HTTP 502"), retryable: true };
  } };
  const monitor = new Monitor(db, reader, () => [], async () => {}, 1, 1000, async () => {});
  try {
    assert.equal(monitor.manual(), 1);
    await monitor.idle();
    assert.equal(attempts, store.products.length + 1);
  } finally { await monitor.stop(); db.close(); }
});

test("Amazon markets are visited sequentially even with concurrent store scans enabled", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, ["amazon-es", "amazon-de"].includes(shop.id), 60);
  let release = () => {};
  const first = new Promise<void>(resolve => { release = resolve; });
  const seen: string[] = [];
  const reader = { async check(store: Store) {
    seen.push(store.id);
    if (seen.length === 1) await first;
    return observation("OUT_OF_STOCK", null);
  } };
  const monitor = new Monitor(db, reader, () => [], async () => {}, 2, 5000, async () => {});
  try {
    assert.equal(monitor.manual(), 2);
    assert.deepEqual(monitor.state().busy, ["amazon-es"]);
    assert.deepEqual(monitor.state().queued, ["amazon-de"]);
    release();
    await monitor.idle();
    assert.equal(seen.at(-1), "amazon-de");
    assert.equal(seen.filter(id => id === "amazon-de").length, 1);
  } finally { release(); await monitor.stop(); db.close(); }
});

test("manual and automatic checks both respect the retailer's explicit Retry-After", async () => {
  const db = new Repository(":memory:");
  const store = stores.find(shop => shop.id === "radio")!;
  for (const shop of stores) db.shopSettings(shop.id, shop.id === store.id, 60);
  const now = Date.now();
  const requestedAt = now + 7200000;
  let attempts = 0;
  const reader = { async check() {
    attempts += 1;
    return { ...failure("ERROR", "HTTP 503"), retryAt: requestedAt };
  } };
  const monitor = new Monitor(db, reader, () => [], async () => {}, 1, 1000, async () => {});
  try {
    assert.equal(monitor.manual(), 1);
    await monitor.idle();
    assert.equal(attempts, 1);
    assert.equal(db.shops().find(shop => shop.id === store.id)?.retryAt, requestedAt);
    assert.equal(monitor.manual(), 0);
    monitor.tick(requestedAt - 1);
    await monitor.idle();
    assert.equal(attempts, 1);
  } finally { await monitor.stop(); db.close(); }
});

test("a Worten regional 502 pauses only that region and preserves stock in the rest of the round", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, shop.id === worten.id, 60);
  const checks: string[] = [];
  const requests: string[] = [];
  const transport = async (url: string) => {
    const latitude = new URL(url).searchParams.get("latitude")!;
    requests.push(latitude);
    if (latitude === "32.7") return new Response(null, { status: 502, headers: { "Retry-After": "3600" } });
    return Response.json({ code: "FOUND", entries: [{ status: "AVAILABLE", store: { id: latitude, name: latitude } }] });
  };
  const monitor = new Monitor(db, { async check(_store, product) {
    checks.push(product.id);
    return { ...observation("OUT_OF_STOCK", null), pickupKey: "11111111-1111-1111-1111-111111111111" };
  } }, () => [], async () => {}, 1, 5000, async () => {}, undefined,
  (store, online, signal, options) => checkPhysical(store, online, signal, { ...options, transport }));
  try {
    assert.equal(monitor.manual(worten.id), 1);
    await monitor.idle();
    assert.deepEqual(checks, worten.products.map(product => product.id));
    assert.deepEqual(requests.slice(0, 3), ["39.4", "32.7", "37.8"]);
    assert.deepEqual(requests.slice(3), checks.slice(1).flatMap(() => ["39.4", "37.8"]));
    assert.ok(Number(db.setting("pickup-retry:worten:madeira")) > Date.now());
    assert.equal(db.shops().find(shop => shop.id === worten.id)?.retryAt, null);
    const products = db.summary().products.filter(product => product.storeId === worten.id);
    assert.equal(products.length, checks.length);
    for (const product of products) {
      assert.equal(product.physicalStatus, "PARTIAL");
      assert.match(String(product.physicalBranches), /37\.8/);
      assert.match(String(product.physicalBranches), /39\.4/);
      assert.doesNotMatch(String(product.physicalBranches), /32\.7/);
    }
  } finally { await monitor.stop(); db.close(); }
});

test("Portuguese retailer sources separate cash prices, order-only locations and unavailable listings", async () => {
  const meo = stores.find(shop => shop.id === "meo")!;
  const digital = meo.products[0]!;
  const option = (name: string, amount: string) => `<div class="product-buy-option">
    <div class="buy-option-description"><h3 class="description-title">${name}</h3></div>
    <div class="buy-option-price"><span class="price">${amount}</span></div></div>`;
  const meoPage = (cash: string) => `<article class="pp-main"><section class="pp-main-top">
    <h1>Sony PS5 Slim Edição Digital 825GB</h1>${option("Prestações", "€11,67")}
    ${cash}<button>Adicionar ao Carrinho</button></section></article>`;
  const cash = fromHtml(meo, digital, meoPage(option("Pronto pagamento", "€599,99")), 200);
  assert.equal(cash.status, "IN_STOCK");
  assert.equal(cash.cents, 59999);
  assert.equal(fromHtml(meo, digital, meoPage(""), 200).status, "UNKNOWN");
  assert.equal(fromHtml(meo, digital, "Access Denied!", 410).status, "BLOCKED");

  const castro = stores.find(shop => shop.id === "castro")!;
  const location = (name: string, status: string, text: string) => `<div class="product-availability-location ${status}">
    <span class="product-stock-store">${name}:</span><div class="product-availability-right">${text}</div></div>`;
  const result = fromHtml(castro, castro.products[0]!, `<div class="detail-info">
    <h1>Consola PLAYSTATION PS5 Slim 1TB (Edição Standard) - SONY</h1>
    <span class="product-opportunity-new-price">649,90 €</span>
    ${location("Online", "product-stock-on", "Disponivel")}
    ${location("Mozelos", "product-stock-enc", "Disponível por Encomenda")}
    ${location("Porto", "product-stock-on", "Disponível")}</div>`, 200);
  assert.equal(result.status, "IN_STOCK");
  const pickup = await checkPhysical(castro.id, result, new AbortController().signal);
  assert.deepEqual(pickup.branches.map(branch => branch.status), ["NONE", "AVAILABLE"]);
  const auchan = stores.find(shop => shop.id === "auchan")!;
  assert.equal(fromHtml(auchan, auchan.products[0]!,
    '<main id="maincontent"><div class="auc-404error"><h1>Vamos tentar de novo?</h1></div></main>', 200).status,
  "LISTING_UNAVAILABLE");
});

test("Darty reads stock per branch from the exact product modal and excludes the online warehouse", async () => {
  const store = stores.find(shop => shop.id === "darty")!;
  const product = store.products.find(item => item.model === "digital")!;
  const title = "Consola PlayStation®5 - Slim Digital - 825GB - 2025";
  const canonical = product.url.replace(/%[\da-f]{2}/g, part => part.toUpperCase());
  const productData = {
    "@type": "Product", name: title, url: canonical,
    offers: { "@type": "Offer", price: "599.99", priceCurrency: "EUR",
      availability: "https://schema.org/OutOfStock", url: canonical + "?variant=12" },
  };
  const html = `<link rel="canonical" href="${canonical}">
    <section id="ProductInfo-main"><h1>${title}</h1>
    <button name="add" class="product-form__submit" disabled>Esgotado</button>
    <div class="scx-store-pickup-info--wrapper"><scx-modal-opener data-modal-id="store-modal-12"></scx-modal-opener></div></section>
    <scx-modal id="store-modal-12"><darty-store-renderer data-target-id="store-modal-12" data-online-wh="33"
    data-stock='{"gid://shopify/Location/11":true,"gid://shopify/Location/22":false,"gid://shopify/Location/33":true}'></darty-store-renderer></scx-modal>
    <scx-modal id="store-modal-22"><darty-store-renderer data-target-id="store-modal-22"
    data-stock='{"gid://shopify/Location/11":false}'></darty-store-renderer></scx-modal>
    <script type="application/ld+json">${JSON.stringify(productData)}</script>
    <script>
      const store_metafields = {};
      stores["11"] = {
        address: \`Rua Casal do Canas 5<br>2790-204 Carnaxide\`,
        name: "Alfragide",
      }
      stores["22"] = {
        name: "Aveiro",
      }
    </script>`;
  const online = fromHtml(store, product, html, 200);
  assert.equal(online.status, "OUT_OF_STOCK");
  assert.equal(online.cents, 59999);
  const physical = await checkPhysical(store.id, online, new AbortController().signal);
  assert.equal(physical.status, "OK");
  assert.deepEqual(physical.branches.map(branch => [branch.name, branch.status]), [
    ["Darty Alfragide", "AVAILABLE"], ["Darty Aveiro", "NONE"],
  ]);
  assert.equal(physical.branches[0]?.address, "Rua Casal do Canas 5, 2790-204 Carnaxide");
  const wrongVariant = fromHtml(store, product, html.replace("825GB", "1TB"), 200);
  assert.equal(wrongVariant.storePickup, undefined);
});

test("Worten uses browser evidence for the exact offer and keeps regional checks independent", async () => {
  const offer = "11111111-1111-1111-1111-111111111111";
  const endpoint = "https://www.worten.pt/worten-api/offers/get-offer-stock";
  assert.equal(isWortenPickup(new URL(endpoint + "?offerId=" + offer), offer), true);
  assert.equal(isWortenPickup(new URL(endpoint + "?offerId=" + offer + "&offerId=other"), offer), false);
  assert.equal(isWortenPickup(new URL(endpoint.replace("worten.pt", "worten.pt.example.com") + "?offerId=" + offer), offer), false);
  assert.equal(isWortenPickup(new URL(endpoint + "?offerId=other"), offer), false);
  const online = { ...observation("OUT_OF_STOCK", null), pickupKey: offer };
  const signal = new AbortController().signal;
  const withoutOffer = { ...online, pickupKey: undefined };
  const blocked = await checkPhysical("worten", withoutOffer, signal, {
    browser: async () => ({ status: "BLOCKED", branches: [], evidence: ["Playwright · desafio de acesso"] }),
    transport: async () => { throw new Error("Regional transport should not run after a browser block"); },
  });
  assert.equal(blocked.status, "BLOCKED");
  const merged = await checkPhysical("worten", withoutOffer, signal, {
    browser: async () => ({ status: "PARTIAL", offer, branches: [{ id: "39.4", name: "Loja A", status: "LOW" }],
      evidence: ["Playwright · Ver stock em loja"] }),
    transport: async url => {
      const query = new URL(url);
      assert.equal(query.searchParams.get("offerId"), offer);
      const id = query.searchParams.get("latitude");
      return Response.json({ code: "FOUND", entries: [{ status: id === "39.4" ? "NONE" : "AVAILABLE", store: { id, name: id } }] });
    },
  });
  assert.equal(merged.status, "PARTIAL");
  assert.equal(merged.branches.find(branch => branch.id === "39.4")?.status, "UNKNOWN");
  assert.equal(merged.branches.filter(branch => branch.status === "AVAILABLE").length, 2);
  assert.ok(merged.evidence.some(line => line.includes("estado divergente")));
  const cancelled = new AbortController();
  const pending = await checkPhysical("worten", withoutOffer, cancelled.signal, {
    browser: () => {
      queueMicrotask(() => cancelled.abort(new Error("browser deadline test")));
      return new Promise(() => {});
    },
  });
  assert.equal(pending.status, "UNKNOWN");
  assert.match(pending.evidence[0] ?? "", /browser deadline test/);
  let browserOpened = false;
  const direct = await checkPhysical("worten", online, signal, {
    browser: async () => {
      browserOpened = true;
      return { status: "BLOCKED", branches: [], evidence: ["HTTP 403"] };
    },
    transport: async url => {
      const id = new URL(url).searchParams.get("latitude");
      return Response.json({ code: "FOUND", entries: [{ status: "AVAILABLE", store: { id, name: id } }] });
    },
  });
  assert.equal(browserOpened, false);
  assert.equal(direct.status, "OK");
  assert.equal(direct.branches.length, 3);
});

test("SQLite restores last attempt, prices and alerts without sending the same event twice", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps5-monitor-test-"));
  const path = join(dir, "monitor.sqlite");
  let db = new Repository(path);
  try {
    db.savePreferences({ ...db.preferences(), thresholds: { ...db.preferences().thresholds, digital: 50000 } });
    db.record(digital, observation("OUT_OF_STOCK", 52000), 1, ["windows"]);
    db.record(digital, observation("UNKNOWN", null), 2, ["windows"]);
    db.record(digital, observation("IN_STOCK", 49999), 3, ["windows"]);
    db.record(digital, observation("IN_STOCK", 49999), 4, ["windows"]);
    const alert = db.pending()[0]!;
    assert.match(alert.reasons, /Disponível novamente.*Preço baixou.*Dentro do preço máximo/);
    assert.equal(db.pending().length, 1);
    db.delivery(alert, "sending");
    const pauseUntil = Date.now() + 7200000;
    db.retryAfter(worten.id, pauseUntil);
    db.close();
    db = new Repository(path);
    db.recoverDeliveries();
    assert.equal(db.pending().length, 0);
    assert.equal(db.summary().alerts[0]?.state, "uncertain");
    assert.equal(db.history(digital.id, 9999).length, 4);
    assert.equal(db.confirmed(digital.id)?.cents, 49999);
    assert.equal(db.preferences().thresholds.digital, 50000);
    assert.equal(db.shops().find(shop => shop.id === worten.id)?.retryAt, pauseUntil);
  } finally { db.close(); rmSync(dir, { force: true, recursive: true }); }
});

test("Xbox family and storage identify the exact console and exclude accessories or bundles", () => {
  assert.deepEqual(variant("Consola Xbox Series S (512 GB)"), { model: "xboxSeriesS", storage: 512 });
  assert.deepEqual(variant("Xbox Series S Carbon Black 1 TB"), { model: "xboxSeriesS", storage: 1000 });
  assert.deepEqual(variant("Microsoft Xbox Series X 1TB Preta"), { model: "xboxSeriesX", storage: 1000 });
  assert.deepEqual(variant("Xbox Series X Digital Edition 1TB Branca"), { model: "xboxSeriesXDigital", storage: 1000 });
  for (const name of ["Disco rígido de expansão Xbox Series X/S 1TB", "Consola Xbox Series X + Game Pass 1TB",
    "Xbox Series X 1TB Outlet", "Microsoft Xbox Series S 256GB"]) assert.equal(variant(name), null);
});

test("physical parsers distinguish units, display stock, no stock and unexpected markup", () => {
  const statuses = ["AVAILABLE", "LOW", "DISPLAY", "NONE", "UNKNOWN_FORMAT"];
  const entries = statuses.map((status, index) => ({
    status, store: { id: String(index), name: "Store " + index, phoneNumber: "123 456 789 (label)",
      ...(index === 0 ? { latitude: "41.098", longitude: "-7.81",
        address: { address: "Rua da Loja", postalCode: "5100-100", city: "Lamego" } } : {}),
      ...(index === 1 ? { latitude: "", longitude: "-7.81" } : {}),
    },
  }));
  const branches = parseWortenBranches(JSON.stringify({ code: "FOUND", entries }));
  assert.deepEqual(branches.map(branch => branch.status), ["AVAILABLE", "LOW", "DISPLAY", "NONE", "UNKNOWN"]);
  assert.equal(branches[0]?.telephone, "123 456 789");
  assert.equal(branches[0]?.address, "Rua da Loja, 5100-100 Lamego");
  assert.deepEqual(branches[0]?.coordinates, [41.098, -7.81]);
  assert.equal(branches[1]?.coordinates, undefined);
  assert.throws(() => parseWortenBranches(JSON.stringify({ entries: [] })));
  const labels = ["Disponível", "Última unidade", "Exposição", "Não disponível", "Ver horários"];
  const html = labels.map((label, index) => '<li class="liStore" data-latitude="38.75" data-longitude="-9.15"><span class="storeName">FNAC ' + index + '</span> ' + label +
    ' Morada: <span class="storeAddress">Rua do Centro</span></li>').join("");
  const fnac = parseFnacBranches(html);
  assert.deepEqual(fnac.map(branch => branch.status), ["AVAILABLE", "LOW", "DISPLAY", "NONE", "UNKNOWN"]);
  assert.equal(fnac[0]?.address, "Rua do Centro");
  assert.deepEqual(fnac[0]?.coordinates, [38.75, -9.15]);
});

test("Worten marketplace buy-box excludes its seller even with an active purchase button", () => {
  const html = '<div><div class="product-heading__main-container"><h1>' + baseTitle + '</h1></div>' +
    '<div class="product-heading__buy-boxes"><div class="buy-box"><div class="product-price-info__seller">' +
    '<span>Vendido e enviado por:</span><span>Outra loja</span></div><div class="add-to-cart--buy-box">' +
    '<button>Adicionar ao carrinho</button></div></div></div></div>';
  const result = fromHtml(worten, digital, html, 200);
  assert.equal(result.status, "UNKNOWN");
  assert.match(result.evidence.join(" "), /Primary seller excluded: Outra loja/);
  assert.equal(result.pickupKey, undefined);
});

test("physical restock alerts are deduplicated and exclude display-only and initial observations", () => {
  const db = new Repository(":memory:");
  const store = (status: BranchStatus) => ({
    status: "OK" as const, branches: [{ id: "1", name: "Loja A", status }], evidence: ["Official store endpoint"],
  });
  try {
    const online = observation("OUT_OF_STOCK", 59999);
    for (const [time, status] of [[1, "AVAILABLE"], [2, "NONE"], [3, "DISPLAY"], [4, "NONE"],
      [5, "LOW"], [6, "LOW"]] as const) db.record(digital, online, time, ["windows"], store(status));
    assert.equal(db.pending().length, 1);
    assert.equal(db.pending()[0]?.cents, null);
    assert.match(db.pending()[0]?.reasons ?? "", /Loja A \(últimas unidades\)/);
    assert.equal(db.history(digital.id, 9999)[0]?.physicalStatus, "OK");
    assert.equal(db.confirmed(digital.id)?.status, "OUT_OF_STOCK");
  } finally { db.close(); }
});

test("Amazon only confirms the new direct offer when Portugal has a delivery quote", () => {
  const amazon = stores.find(store => store.id === "amazon-us")!;
  const product = amazon.products.find(item => item.model === "pro")!;
  const html = '<link rel="canonical" href="https://www.amazon.com/PlayStation-Console/dp/B0FTMY4YZ2">' +
    '<h1><span id="productTitle">PlayStation 5 Pro Console - 2TB</span></h1>' +
    '<span id="glow-ingress-line2">Portugal</span><div id="desktop_buybox">' +
    '<span id="sellerProfileTrigger">Amazon.com</span><span class="a-price"><span class="a-offscreen">$849.99</span></span>' +
    '<div id="deliveryBlockMessage">Delivery Friday, November 27</div><input id="add-to-cart-button"></div>';
  const approved = fromHtml(amazon, product, html, 200);
  assert.equal(approved.status, "IN_STOCK");
  assert.equal(approved.cents, 84999);
  assert.equal(approved.deliveryPortugal, true);
  for (const changed of [
    html.replace("Portugal", "United States"),
    html.replace("Delivery Friday, November 27", "Shipping calculated at checkout"),
    html.replace("Amazon.com</span>", "Third-party seller</span>"),
    html.replace('id="add-to-cart-button"', 'id="add-to-cart-button" disabled'),
    html.replace("$849.99", "€849,99"),
    html.replace("B0FTMY4YZ2", "B0FRGMYJMG"),
  ]) assert.equal(fromHtml(amazon, product, changed, 200).status, "UNKNOWN");
  const denied = fromHtml(amazon, product, html.replace("Delivery Friday, November 27", "This item cannot ship to your selected delivery location"), 200);
  assert.equal(denied.deliveryPortugal, false);
  assert.notEqual(denied.status, "IN_STOCK");
  assert.equal(fromHtml(amazon, product, '<title>Amazon.com</title><form action="/errors_page/validateCaptcha"></form>', 200).status, "BLOCKED");
});

test("international cart stock requires a PT shipping destination on the same offer", () => {
  const retailer = stores.find(store => store.id === "techinn")!;
  const product = retailer.products.find(item => item.model === "xboxSeriesS")!;
  const name = "XBOX Console Xbox Series S 512GB";
  const fixture = (shippingDestination: object, doesNotShip = false) => snapshot({
    title: name, heading: name, purchase: "enabled", canonical: product.url,
    jsonLd: [JSON.stringify({ "@type": "Product", name, url: product.url, offers: {
      "@type": "Offer", availability: "InStock", price: 399, priceCurrency: "EUR", seller: { name: "Tradeinn" },
      shippingDetails: { "@type": "OfferShippingDetails", shippingDestination, doesNotShip },
    } })],
  });
  assert.equal(interpret(retailer, product, fixture({ addressCountry: "PT" })).status, "IN_STOCK");
  assert.equal(interpret(retailer, product, fixture({ addressCountry: "ES" })).status, "UNKNOWN");
  assert.equal(interpret(retailer, product, fixture({ addressCountry: "PT", addressRegion: "Porto" })).status, "UNKNOWN");
  assert.equal(interpret(retailer, product, fixture({ addressCountry: "PT" }, true)).deliveryPortugal, false);
});

test("international alerts require PT delivery and apply EUR limits only to EUR offers", () => {
  const db = new Repository(":memory:");
  const product = stores.find(store => store.id === "amazon-us")!.products[0]!;
  try {
    db.savePreferences({ ...db.preferences(), thresholds: { ...db.preferences().thresholds, [product.model]: 100000 } });
    db.record(product, { ...observation("UNKNOWN", 84999), deliveryPortugal: null }, 1, ["windows"]);
    assert.equal(db.pending().length, 0);
    db.record(product, { ...observation("IN_STOCK", 84999), deliveryPortugal: true }, 2, ["windows"]);
    db.record(product, { ...observation("IN_STOCK", 84999), deliveryPortugal: true }, 3, ["windows"]);
    assert.equal(db.pending().length, 1);
    assert.equal(db.pending()[0]?.reasons, "Disponível online · Entrega confirmada para Portugal");
    assert.equal(db.history(product.id, 100)[0]?.deliveryPortugal, 1);
  } finally { db.close(); }
});

test("scheduler honors persisted due time, deduplicates manual runs and recovers a transient failure", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, shop.id === worten.id, 60);
  db.finished(worten.id, 1000);
  let count = 0;
  const backoffs: number[] = [];
  const reader = { async check(_store: Store, product: Product) {
    count++;
    if (count === 1) throw new Error("Temporary connection failure");
    return observation(product.id === digital.id ? "IN_STOCK" : "OUT_OF_STOCK", 49999);
  } };
  const monitor = new Monitor(db, reader, () => [], async () => {}, 1, 1000, async ms => { backoffs.push(ms); });
  try {
    monitor.tick(60_000);
    assert.equal(count, 0);
    monitor.tick(3_601_000);
    assert.equal(monitor.manual(worten.id), 0);
    await monitor.idle();
    assert.equal(count, worten.products.length + 2);
    assert.equal(db.confirmed(digital.id)?.status, "IN_STOCK");
    assert.ok(backoffs.includes(1300));
    assert.ok(backoffs.includes(1700));
    assert.match(String(db.history(digital.id, 9999)[0]?.evidence), /independent request/);
  } finally { await monitor.stop(); db.close(); }
});

test("a block stops further requests to that retailer and a failed confirmation never alerts", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, shop.id === worten.id, 60);
  db.record(digital, observation("OUT_OF_STOCK", 52000), 1, ["windows"]);
  let count = 0;
  const reader = { async check() {
    return ++count === 1 ? observation("IN_STOCK", 49999) : failure("BLOCKED", "HTTP 403");
  } };
  const monitor = new Monitor(db, reader, () => ["windows"], async () => {}, 1, 1000, async () => {});
  try {
    monitor.manual();
    await monitor.idle();
    assert.equal(count, 2);
    assert.equal(db.history(digital.id, 9999)[0]?.status, "BLOCKED");
    assert.equal(db.shops().find(shop => shop.id === worten.id)?.retryAt, null);
    assert.equal(monitor.manual(worten.id), 1);
    await monitor.idle();
    assert.equal(count, 3);
    assert.equal(db.confirmed(digital.id)?.status, "OUT_OF_STOCK");
    assert.equal(db.pending().length, 0);
  } finally { await monitor.stop(); db.close(); }
});
