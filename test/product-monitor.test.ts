import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { serverFor } from "../src/api.js";
import { campaignState } from "../src/campaign.js";
import { stores, type Product } from "../src/catalog.js";
import { Repository } from "../src/db.js";
import { Discovery, listingUrl } from "../src/discovery.js";
import { LocalAi, repairRule } from "../src/local-ai.js";
import { Monitor } from "../src/monitor.js";
import { Notifications } from "../src/notify.js";
import { Repairs } from "../src/repairs.js";
import { fromHtml, matchesExpectedPage } from "../src/retail.js";
import { failure, type Result, type Snapshot } from "../src/extract.js";

const store = stores.find(shop => shop.id === "pcc")!;
const url = "https://www.pccomponentes.pt/ssd-teste-nvme-1tb";
const identity = { category: "Armazenamento", family: "SSD X1", brand: "Fabricante", reference: "SSD-X1-1000",
  title: "SSD Fabricante X1 NVMe 1 TB" };
const product: Product = { id: "preview", model: "general", url, storage: 0, identity };
function structured(status = "OutOfStock", seller = "PcComponentes", reference = identity.reference) {
  return JSON.stringify({ "@type": "Product", url, name: identity.title, mpn: reference, offers: {
    "@type": "Offer", url, price: 129.99, priceCurrency: "EUR", seller: { name: seller },
    itemCondition: "https://schema.org/NewCondition", availability: "https://schema.org/" + status,
  } });
}
function offer(cents: number): Result {
  return { status: "IN_STOCK", cents, previousCents: null, seller: "PcComponentes", title: identity.title, evidence: [] };
}

test("a campaign respects Lisbon dates, inclusive manual override and disabled state", () => {
  const settings = { enabled: true, from: null, through: null };
  assert.equal(campaignState(settings, Date.parse("2026-11-26T23:59:59Z")).active, false);
  assert.equal(campaignState(settings, Date.parse("2026-11-27T00:00:00Z")).active, true);
  assert.equal(campaignState(settings, Date.parse("2026-11-30T23:59:59Z")).active, true);
  assert.equal(campaignState(settings, Date.parse("2026-12-01T00:00:00Z")).active, false);
  assert.equal(campaignState({ ...settings, enabled: false }, Date.parse("2026-11-27T12:00:00Z")).active, false);
  assert.equal(campaignState({ enabled: true, from: "2026-06-17", through: "2026-06-17" }, Date.parse("2026-06-16T23:05:00Z")).active, true);
});

test("an old SQLite database preserves checks and preferences while backfilling product families", () => {
  const directory = mkdtempSync(join(tmpdir(), "catalog-migration-"));
  const path = join(directory, "monitor.sqlite");
  try {
    const original = new Repository(path);
    const legacy = store.products[0]!;
    original.record(legacy, offer(59999), 100, []);
    original.savePreferences({ ...original.preferences(), notifications: false });
    original.close();
    const sqlite = new DatabaseSync(path);
    sqlite.exec("DROP TABLE catalog_listings; DROP TABLE catalog_variants; DROP TABLE catalog_families; PRAGMA user_version=0");
    sqlite.close();
    const migrated = new Repository(path);
    assert.equal(migrated.history(legacy.id, 1000).length, 1);
    assert.equal(migrated.preferences().notifications, false);
    assert.equal(migrated.listings().find(item => item.id === legacy.id)?.category, "Consolas");
    assert.equal(migrated.productsFor(store).length, store.products.length);
    migrated.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test("a reviewed listing enters the scheduler, keeps history and limits alerts to the active listing", () => {
  const db = new Repository(":memory:");
  try {
    const id = db.addListing(store, url, identity, 12500);
    const tracked = db.productsFor(store).find(item => item.id === id)!;
    const now = Date.parse("2026-11-27T10:00:00Z");
    db.record(tracked, offer(12999), now - 86400000, ["windows"]);
    db.record(tracked, offer(11999), now, ["windows"]);
    assert.equal(db.pending().length, 1);
    assert.match(db.pending()[0]!.reasons, /Dentro do preço máximo/);
    assert.equal(db.summary(true, now).products.find(item => item.id === id)?.campaignMinimum, 12999);
    assert.equal(db.listingSettings(id, false, 12500), true);
    db.record(tracked, offer(10999), now + 1000, ["windows"]);
    assert.equal(db.pending().length, 1);
    assert.equal(db.productsFor(store).some(item => item.id === id), false);
    assert.equal(db.history(id, 1000).length, 3);
  } finally { db.close(); }
});

test("discovery rejects foreign paths, third-party sellers and a mismatched manufacturer reference", async () => {
  assert.equal(listingUrl("https://www.pccomponentes.pt.example.com/ssd"), undefined);
  assert.equal(listingUrl("https://www.pccomponentes.pt:1234/ssd"), undefined);
  const html = (json: string) => `<link rel="canonical" href="${url}"><h1>${identity.title}</h1><script type="application/ld+json">${json}</script>`;
  assert.equal(fromHtml(store, product, html(structured("InStock", "Marketplace")), 200).status, "UNKNOWN");
  assert.equal(fromHtml(store, product, html(structured("InStock", "PcComponentes", "SSD-X1-2000")), 200).status, "UNKNOWN");
  const db = new Repository(":memory:");
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const ai = new LocalAi(() => null);
  try {
    const discovery = new Discovery(db, monitor, ai, async () => new Response(html(structured()), { headers: { "content-type": "text/html" } }));
    const preview = await discovery.preview({ ...identity, url });
    assert.equal(preview.observation.status, "OUT_OF_STOCK");
    const id = discovery.add(preview.token, null);
    assert.throws(() => discovery.add(preview.token, null));
    assert.equal(db.productInfo(id)?.identity?.reference, identity.reference);
    const saved = db.productInfo(id)!;
    db.record(saved, offer(12999), 100, []);
    await discovery.edit({ id, ...identity, family: "SSD para portátil", category: "Componentes" });
    assert.equal(db.productInfo(id)?.identity?.family, "SSD para portátil");
    assert.equal(db.productInfo(id)?.url, url);
    assert.equal(db.history(id, 1000).length, 1);
    await assert.rejects(discovery.edit({ id, ...identity, reference: "SSD-X1-2000" }), /referência.*difere/i);
    assert.equal(db.productInfo(id)?.identity?.reference, identity.reference);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("preview renders a successful page shell and reports an explicit access denial", async () => {
  const db = new Repository(":memory:");
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000, async () => {});
  const ai = new LocalAi(() => null);
  let status = 200;
  let renders = 0;
  const discovery = new Discovery(db, monitor, ai, async () => new Response("<main></main>", {
    status, headers: { "content-type": "text/html" },
  }), undefined, async () => {
    renders += 1;
    return { status: 200, retryAfter: null, html: `<h1>${identity.title}</h1><script type="application/ld+json">${structured()}</script>` };
  });
  try {
    const preview = await discovery.preview({ ...identity, url });
    assert.equal(preview.observation.status, "OUT_OF_STOCK");
    assert.equal(preview.observation.evidence[0], "Playwright · ficha oficial");
    status = 403;
    await assert.rejects(discovery.preview({ ...identity, url }), /HTTP 403/);
    assert.equal(renders, 1);
    assert.equal(db.shops().find(shop => shop.id === store.id)?.retryAt, null);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("known SSD results survive a Retry-After and an unavailable retailer", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, ["worten", "continente", "tek4life", "pcc", "radio"].includes(shop.id), 60);
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const ai = new LocalAi(() => null);
  const requests: string[] = [];
  try {
    db.retryAfter("pcc", Date.now() + 5000);
    const discovery = new Discovery(db, monitor, ai, async (requested, options) => {
      requests.push(requested);
      assert.equal(options.redirect, "manual");
      if (!requested.includes("radiopopular.pt")) return new Response("<main></main>", { headers: { "content-type": "text/html" } });
      return Response.redirect("https://www.radiopopular.pt/indisponivel/index.html", 307);
    });
    const result = await discovery.search("NV1 1tb", true);
    assert.deepEqual(result.candidates.map(item => [item.store, item.tracked]), [["worten", false], ["pcc", false]]);
    assert.match(result.notice ?? "", /PcComponentes.*Retry-After.*Rádio Popular.*indisponibilidade/i);
    assert.deepEqual(requests.filter(requested => !requested.includes("radiopopular.pt/pesquisa/")), ["https://www.worten.pt/search?query=NV1+1tb", "https://www.continente.pt/pesquisa/?q=NV1+1tb",
      "https://www.tek4life.pt/search?q=NV1+1tb&type=product",
      "https://www.radiopopular.pt/categoria/discos-ssd/"]);
    const worten = stores.find(item => item.id === "worten")!;
    db.addListing(worten, result.candidates[0]!.url, { ...identity, title: "SSD Kingston NV1 (1 TB)", reference: "SNVS/1000G" }, null);
    const byReference = await discovery.search("SNVS/1000G", false);
    assert.deepEqual(byReference.candidates.map(item => [item.store, item.tracked]), [["worten", true], ["pcc", false]]);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("general discovery merges store and opt-in Google candidates without trusting search metadata", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, ["worten", "continente", "tek4life"].includes(shop.id), 60);
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const ai = new LocalAi(() => null);
  const requests: string[] = [];
  try {
    const discovery = new Discovery(db, monitor, ai, async requested => {
      requests.push(requested);
      if (requested.startsWith("https://www.googleapis.com/")) {
        return Response.json({ items: [
          { title: "HDD Test 4 TB", link: "https://www.tek4life.pt/products/disco-test-4tb?tracking=123", stock: "IN_STOCK" },
          { title: "HDD Test 4 TB", link: "https://www.tek4life.pt/products/disco-test-4tb" },
          { title: "HDD Test 4 TB", link: "https://unknown.example/products/disco-test-4tb" },
          { title: "HDD Test 4 TB", link: "https://www.tek4life.pt/collections/disco-test-4tb" },
        ] });
      }
      if (requested.includes("tek4life.pt")) return new Response(
        '<main><a class="product-card__link" href="/products/outro-hdd-4tb?utm_source=search">Outro HDD 4 TB</a></main>',
        { headers: { "content-type": "text/html" } });
      return new Response(requested.includes("worten.pt") ?
        '<main><a href="/produtos/disco-hdd-14tb-10">Disco HDD 14 TB</a></main>' :
        '<div class="ct-pdp-link"><a href="/produto/disco-hdd-4tb-20.html">Disco HDD 4 TB</a></div>' +
        '<div class="ct-pdp-link"><a href="https://invalid.example/produto/disco-hdd-4tb-21.html">Disco HDD 4 TB</a></div>',
        { headers: { "content-type": "text/html" } });
    }, { key: "test", engine: "test" });
    const result = await discovery.search("HDD 4tb", true);
    assert.deepEqual(result.candidates.map(item => item.store), ["worten", "continente", "tek4life", "worten"]);
    assert.equal(result.candidates.some(item => item.title.includes("14 TB")), false);
    assert.match(requests[0]!, /worten\.pt\/informatica-e-acessorios\/.*\/hdd$/);
    assert.equal(requests[1], "https://www.continente.pt/pesquisa/?q=HDD+4tb");
    const localResult = await discovery.search("HDD 4 TB", false, true);
    const google = new URL(localResult.searchLinks[0]!.url);
    assert.equal(google.origin, "https://www.google.pt");
    assert.match(google.searchParams.get("q") ?? "", /^HDD 4 TB .*site:www\.worten\.pt/);
    assert.equal(requests.length, 3);
    const withGoogle = await discovery.search("HDD 4TB", true, true);
    assert.deepEqual(withGoogle.candidates.filter(item => item.source === "google"), [
      { title: "HDD Test 4 TB", url: "https://www.tek4life.pt/products/disco-test-4tb", store: "tek4life", tracked: false, source: "google" },
    ]);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("a store scan finds a saved product elsewhere by exact reference and tracks the verified offer", async () => {
  const db = new Repository(":memory:");
  const ai = new LocalAi(() => null);
  const target = stores.find(shop => shop.id === "tek4life")!;
  const good = "https://www.tek4life.pt/products/ssd-fabricante-x1-1tb";
  const wrong = "https://www.tek4life.pt/products/ssd-fabricante-x1-2tb";
  const checked: string[] = [];
  const monitor = new Monitor(db, { async check(shop, product) {
    assert.ok(shop.products.some(item => item.url === product.url));
    checked.push(product.url);
    return { ...offer(12999), status: "OUT_OF_STOCK" };
  } }, () => [], async () => {}, 1, 10000, async () => {}, undefined, undefined,
  (shop, signal) => discovery.discoverForStore(shop, signal));
  const discovery: Discovery = new Discovery(db, monitor, ai, async requested => {
    const headers = { "content-type": "text/html" };
    if (new URL(requested).pathname === "/search") return new Response([wrong, good].map(link =>
      `<a class="product-card__link" href="${link}">${identity.title}</a>`).join(""), { headers });
    const data = JSON.stringify({ "@type": "Product", url: requested, name: identity.title,
      mpn: requested === good ? identity.reference : "SSD-X1-2000", offers: {
        "@type": "Offer", price: 129.99, priceCurrency: "EUR", availability: "https://schema.org/OutOfStock",
      } });
    return new Response(`<h1>${identity.title}</h1><script type="application/ld+json">${data}</script>`, { headers });
  });
  try {
    const seed = db.addListing(store, url, identity, 12000, true);
    assert.equal(monitor.manual(target.id), 1);
    await monitor.idle();
    const offers = db.listings().filter(row => row.model === "general");
    const other = offers.find(row => row.storeId === target.id)!;
    assert.equal(offers.length, 2);
    assert.equal(other.url, good);
    assert.ok(!checked.includes(wrong));
    assert.ok(checked.includes(good));
    assert.equal(other.variantId, offers.find(row => row.id === seed)?.variantId);
    assert.equal(other.threshold, 12000);
    db.listingSettings(seed, false, 11000);
    assert.equal(db.listings().find(row => row.id === other.id)?.active, 0);
    assert.equal(db.listings().find(row => row.id === other.id)?.threshold, 11000);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("a watch without a URL or reference searches stores and keeps similar products as candidates", async () => {
  const db = new Repository(":memory:");
  const ai = new LocalAi(() => null);
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const requested: string[] = [];
  const discovery = new Discovery(db, monitor, ai, async url => {
    requested.push(url);
    const host = new URL(url).hostname;
    const productUrl = host === "www.tek4life.pt" ? "/products/lenovo-yoga-slim-7-1tb" : "/products/lenovo-yoga-slim-7-512gb";
    return new Response(`<main><a class="product-card__link" href="${productUrl}">Lenovo Yoga Slim 7 16 GB</a></main>`,
      { headers: { "content-type": "text/html" } });
  });
  try {
    const id = db.addWatch({ category: "Portáteis", family: "Lenovo Yoga Slim 7", brand: "Lenovo", reference: "" }, 100000);
    for (const storeId of ["tek4life", "darty"]) {
      const shop = stores.find(row => row.id === storeId)!;
      assert.deepEqual(await discovery.discoverForStore(shop, new AbortController().signal), []);
    }
    assert.deepEqual(requested.map(value => new URL(value).searchParams.get("q")), ["Lenovo Yoga Slim 7", "Lenovo Yoga Slim 7"]);
    assert.equal(db.watchSearches().filter(row => row.watchId === id && row.state === "FOUND").length, 2);
    assert.equal(db.listings().filter(row => row.watchId === id).length, 0);
    assert.equal(db.watches().find(row => row.id === id)?.family, "Lenovo Yoga Slim 7");
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("a saved alternative survives failed retailer searches and cannot add an arbitrary destination", async () => {
  const db = new Repository(":memory:");
  const ai = new LocalAi(() => null);
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const discovery = new Discovery(db, monitor, ai);
  try {
    const watchId = db.addWatch({ category: "Portáteis", family: "Lenovo Yoga", brand: "Lenovo", reference: "" }, null);
    const url = "https://loja.meo.pt/comprar/pcs/lenovo/yoga-slim-7";
    assert.throws(() => discovery.saveCandidate({ watchId, url: "https://example.com/produto" }), /URL oficial/);
    discovery.saveCandidate({ watchId, url: url + "?tracking=value", title: "Lenovo Yoga Slim 7" });
    discovery.saveCandidate({ watchId, url, title: "Lenovo Yoga Slim 7" });
    db.recordWatchSearch(watchId, "meo", "ERROR", "HTTP 403", []);
    assert.deepEqual(db.summary().watchCandidates.map(row => ({ ...row })), [{ watchId, storeId: "meo", url, title: "Lenovo Yoga Slim 7" }]);
    assert.equal(db.listings().some(row => row.watchId === watchId), false);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("local providers share a schema, restrict calls to loopback and reject arbitrary selectors", async () => {
  const requested: string[] = [];
  let provider: "ollama" | "lmstudio" = "ollama";
  const good = JSON.stringify({ field: "price", selector: ".price-2026" });
  const ai = new LocalAi(() => ({ provider, model: "local", autoApply: false }), async (url, init) => {
    requested.push(String(url));
    assert.equal(init?.redirect, "error");
    return Response.json(provider === "ollama" ? { message: { content: good } } :
      { choices: [{ message: { content: JSON.stringify({ field: "price", selector: "body *" }) } }] });
  });
  assert.deepEqual(await ai.suggest(repairRule, "Find price", {}), { field: "price", selector: ".price-2026" });
  provider = "lmstudio";
  assert.equal(await ai.suggest(repairRule, "Find price", {}), null);
  assert.deepEqual(requested, ["http://127.0.0.1:11434/api/chat", "http://127.0.0.1:1234/v1/chat/completions"]);
  await ai.close();
});

test("a changed layout promotes after two ordinary observations and retires on divergence", async () => {
  const db = new Repository(":memory:");
  const id = db.addListing(store, url, identity, null);
  const tracked = { ...product, id };
  const ai = new LocalAi(() => ({ provider: "ollama", model: "local", autoApply: true }), async () =>
    Response.json({ message: { content: JSON.stringify({ field: "price", selector: ".price-2026" }) } }));
  const repairs = new Repairs(db, ai);
  try {
    const snap: Snapshot = { title: "Ficha", heading: "Nova estrutura", canonical: url, jsonLd: [structured()],
      purchase: null, soldOut: false, seller: null, current: null, previous: null, delivery: null, scope: null };
    const html = '<main><span class="price-2026">129,99</span></main>';
    const first = 1000000;
    const prior = failure("UNKNOWN");
    assert.equal(repairs.inspect(store, tracked, snap, html, prior, first).status, "UNKNOWN");
    await delay(1);
    assert.equal(db.rules(id)[0]?.status, "candidate");
    assert.equal(repairs.inspect(store, tracked, snap, html, prior, first + 600000).status, "UNKNOWN");
    assert.equal(db.rules(id)[0]?.status, "active");
    assert.equal(repairs.inspect(store, tracked, snap, html, prior, first + 1200000).status, "OUT_OF_STOCK");
    assert.equal(repairs.inspect(store, tracked, snap, html.replace("129,99", "12,99"), prior, first + 1800000).status, "UNKNOWN");
    assert.equal(db.rules(id)[0]?.status, "retired");
  } finally { await ai.close(); await repairs.close(); db.close(); }
});

test("matchesExpectedPage tolerates query encoding and extra SPA params while rejecting different queries or hosts", () => {
  const expected = "https://www.worten.pt/search?query=LENOVO+Yoga+Slim+7";
  assert.equal(matchesExpectedPage("https://www.worten.pt/search?query=LENOVO%20Yoga%20Slim%207", expected), true);
  assert.equal(matchesExpectedPage("https://www.worten.pt/search?page=1&query=LENOVO%20Yoga%20Slim%207", expected), true);
  assert.equal(matchesExpectedPage("https://www.worten.pt/search?query=other", expected), false);
  assert.equal(matchesExpectedPage("https://www.worten.pt/", expected), false);
  assert.equal(matchesExpectedPage("https://evil.example/search?query=LENOVO+Yoga+Slim+7", expected), false);
  assert.equal(listingUrl("https://www.auchan.pt/pt/tecnologia/portatil-lenovo-%2813.3-i5%29/4029390.html")?.store.id, "auchan");
});

test("external search combines Shopify suggest fallback and Playwright rendering across multiple stores", async () => {
  const db = new Repository(":memory:");
  for (const shop of stores) db.shopSettings(shop.id, ["worten", "darty", "auchan"].includes(shop.id), 60);
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const ai = new LocalAi(() => null);
  const renderedStores: string[] = [];
  try {
    const discovery = new Discovery(db, monitor, ai, async requested => {
      if (requested.includes("darty.pt/search/suggest.json")) {
        return Response.json({ resources: { results: { products: [
          { title: "Portátil Lenovo Yoga Slim 7 OLED", url: "/products/portatil-lenovo-yoga-slim-7-oled?_pos=1" },
        ] } } });
      }
      return new Response("<main></main>", { headers: { "content-type": "text/html" } });
    }, { key: undefined, engine: undefined }, async (shop, target) => {
      renderedStores.push(shop.id);
      if (shop.id === "worten") return {
        status: 200, retryAfter: null,
        html: '<main><a href="/produtos/portatil-lenovo-yoga-slim-7-8931760">Portátil Lenovo Yoga Slim 7</a></main>',
      };
      if (shop.id === "auchan") return {
        status: 200, retryAfter: null,
        html: '<main><a href="/pt/tecnologia/portatil-lenovo-yoga-slim-7-14.0/4029391.html">Portátil Lenovo Yoga Slim 7 14</a></main>',
      };
      return { status: 200, retryAfter: null, html: `<main data-url="${target}"></main>` };
    });
    const result = await discovery.search("LENOVO Yoga Slim 7", true);
    assert.deepEqual(result.candidates.map(item => item.store).sort(), ["auchan", "darty", "worten"]);
    assert.deepEqual(renderedStores.sort(), ["auchan", "worten"]);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("default consoles are seeded as catalog watches with synced thresholds and active state", () => {
  const db = new Repository(":memory:");
  try {
    const watchIds = db.watches().map(row => row.id);
    for (const model of ["digital", "disc", "pro", "xboxSeriesS", "xboxSeriesX", "xboxSeriesXDigital"]) {
      assert.ok(watchIds.includes(model), "missing default watch for " + model);
    }
    assert.equal(db.watchSettings("pro", false, 79900), true);
    assert.equal(db.preferences().thresholds.pro, 79900);
    assert.equal(db.watches().find(row => row.id === "pro")?.threshold, 79900);
    assert.equal(db.watches().find(row => row.id === "pro")?.active, 0);
    const worten = stores.find(shop => shop.id === "worten")!;
    assert.equal(db.productsFor(worten).some(item => item.model === "pro"), false);
    assert.equal(db.watchSettings("pro", true, 75000), true);
    assert.equal(db.productsFor(worten).some(item => item.model === "pro"), true);
    assert.equal(db.preferences().thresholds.pro, 75000);
  } finally { db.close(); }
});

test("extension API enforces token and extension origin, previews/adds listings, observes tracked pages and rotates tokens", async () => {
  const db = new Repository(":memory:");
  const ai = new LocalAi(() => null);
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const notify = new Notifications(db, null);
  const discovery = new Discovery(db, monitor, ai);
  const prevPort = process.env.PS5_PORT;
  const server = serverFor(db, monitor, notify, () => {}, discovery, ai);
  const base = "http://127.0.0.1:" + (process.env.PS5_PORT || "4177");
  const extOrigin = "chrome-extension://abcdefghijklmnop";
  const extToken = db.extensionToken();
  const sampleHtml = `<html><head><link rel="canonical" href="${url}"></head><body><div id="product-main"><h1>${identity.title}</h1><span id="pdp-price-current-integer">129,99 €</span><span data-testid="seller-name">PcComponentes</span><button id="add-cart">Adicionar ao carrinho</button></div><script type="application/ld+json">${structured("InStock", "PcComponentes")}</script></body></html>`;
  const thirdPartyHtml = `<html><head><link rel="canonical" href="${url}"></head><body><h1>${identity.title}</h1><script type="application/ld+json">${structured("InStock", "Outro Vendedor")}</script></body></html>`;
  try {
    // Reject web origin & missing/invalid token
    const badOrigin = await fetch(base + "/api/extension/state", {
      headers: { origin: "https://evil.example", "x-extension-token": extToken },
    });
    assert.equal(badOrigin.status, 403);
    const badToken = await fetch(base + "/api/extension/state", {
      headers: { origin: extOrigin, "x-extension-token": "0".repeat(64) },
    });
    assert.equal(badToken.status, 403);

    // Valid GET /api/extension/state works with extension origin and without Origin (Chrome host_permissions GET)
    const noOriginRes = await fetch(base + "/api/extension/state", {
      headers: { "x-extension-token": extToken },
    });
    assert.equal(noOriginRes.status, 200);
    const stateRes = await fetch(base + "/api/extension/state", {
      headers: { origin: extOrigin, "x-extension-token": extToken },
    });
    assert.equal(stateRes.status, 200);
    assert.equal(stateRes.headers.get("access-control-allow-origin"), extOrigin);
    const stateJson = await stateRes.json() as Record<string, unknown>;
    assert.equal("csrf" in stateJson, false);
    assert.equal("extensionToken" in stateJson, false);

    // Reject third-party seller on preview
    const badPreview = await fetch(base + "/api/extension/preview", {
      method: "POST",
      headers: { origin: extOrigin, "x-extension-token": extToken, "content-type": "application/json" },
      body: JSON.stringify({ url, html: thirdPartyHtml, category: "Armazenamento" }),
    });
    assert.equal(badPreview.status, 400);

    // Preview + add direct listing
    const previewRes = await fetch(base + "/api/extension/preview", {
      method: "POST",
      headers: { origin: extOrigin, "x-extension-token": extToken, "content-type": "application/json" },
      body: JSON.stringify({ url, html: sampleHtml, category: "Armazenamento" }),
    });
    assert.equal(previewRes.status, 200);
    const preview = await previewRes.json() as { token: string; title: string };
    assert.equal(preview.title, identity.title);

    const addRes = await fetch(base + "/api/extension/add", {
      method: "POST",
      headers: { origin: extOrigin, "x-extension-token": extToken, "content-type": "application/json" },
      body: JSON.stringify({ token: preview.token, threshold: 15000 }),
    });
    assert.equal(addRes.status, 201);
    const added = await addRes.json() as { id: string };

    // Observe tracked listing from active tab HTML
    const obsRes = await fetch(base + "/api/extension/observe", {
      method: "POST",
      headers: { origin: extOrigin, "x-extension-token": extToken, "content-type": "application/json" },
      body: JSON.stringify({ url, html: sampleHtml }),
    });
    assert.equal(obsRes.status, 200);
    const obs = await obsRes.json() as { matched: boolean; results: { productId: string; status: string; cents: number; evidence: string[] }[] };
    assert.equal(obs.matched, true);
    assert.equal(obs.results[0]?.productId, added.id);
    assert.equal(obs.results[0]?.status, "IN_STOCK");
    assert.equal(obs.results[0]?.cents, 12999);
    assert.equal(obs.results[0]?.evidence[0], "Extensão · página no navegador");

    // Rotate token invalidates old token
    const nextToken = db.rotateExtensionToken();
    assert.notEqual(nextToken, extToken);
    const afterRotate = await fetch(base + "/api/extension/state", {
      headers: { origin: extOrigin, "x-extension-token": extToken },
    });
    assert.equal(afterRotate.status, 403);
    const withNew = await fetch(base + "/api/extension/state", {
      headers: { origin: extOrigin, "x-extension-token": nextToken },
    });
    assert.equal(withNew.status, 200);
  } finally {
    if (prevPort === undefined) delete process.env.PS5_PORT;
    else process.env.PS5_PORT = prevPort;
    await server.close();
    await monitor.stop();
    await ai.close();
    db.close();
  }
});
