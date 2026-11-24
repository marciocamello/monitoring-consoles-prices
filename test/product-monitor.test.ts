import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { campaignState } from "../src/campaign.js";
import { stores, type Product } from "../src/catalog.js";
import { Repository } from "../src/db.js";
import { Discovery, listingUrl } from "../src/discovery.js";
import { LocalAi, repairRule } from "../src/local-ai.js";
import { Monitor } from "../src/monitor.js";
import { Repairs } from "../src/repairs.js";
import { fromHtml } from "../src/retail.js";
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
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("known SSD results survive a paused catalog and an unavailable retailer", async () => {
  const db = new Repository(":memory:");
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const ai = new LocalAi(() => null);
  const requests: string[] = [];
  try {
    db.pause("pcc", Date.now());
    const discovery = new Discovery(db, monitor, ai, async (requested, options) => {
      requests.push(requested);
      assert.equal(options.redirect, "manual");
      if (!requested.includes("radiopopular.pt")) return new Response("<main></main>", { headers: { "content-type": "text/html" } });
      return Response.redirect("https://www.radiopopular.pt/indisponivel/index.html", 307);
    });
    const result = await discovery.search("NV1 1tb", true);
    assert.deepEqual(result.candidates.map(item => [item.store, item.tracked]), [["worten", false], ["pcc", false]]);
    assert.match(result.notice ?? "", /PcComponentes.*pausa.*Rádio Popular.*indisponibilidade/i);
    assert.deepEqual(requests, ["https://www.worten.pt/search?query=NV1+1tb", "https://www.continente.pt/pesquisa/?q=NV1+1tb",
      "https://www.radiopopular.pt/categoria/discos-ssd/"]);
    const worten = stores.find(item => item.id === "worten")!;
    db.addListing(worten, result.candidates[0]!.url, { ...identity, title: "SSD Kingston NV1 (1 TB)", reference: "SNVS/1000G" }, null);
    const byReference = await discovery.search("SNVS/1000G", false);
    assert.deepEqual(byReference.candidates.map(item => [item.store, item.tracked]), [["worten", true], ["pcc", false]]);
  } finally { await monitor.stop(); await ai.close(); db.close(); }
});

test("general discovery reads store results, filters capacity and offers a Google link", async () => {
  const db = new Repository(":memory:");
  const monitor = new Monitor(db, { check: async () => failure("UNKNOWN") }, () => [], async () => {}, 1, 5000);
  const ai = new LocalAi(() => null);
  const requests: string[] = [];
  try {
    const discovery = new Discovery(db, monitor, ai, async requested => {
      requests.push(requested);
      return new Response(requested.includes("worten.pt") ?
        '<main><a href="/produtos/disco-hdd-14tb-10">Disco HDD 14 TB</a></main>' :
        '<div class="ct-pdp-link"><a href="/produto/disco-hdd-4tb-20.html">Disco HDD 4 TB</a></div>' +
        '<div class="ct-pdp-link"><a href="https://invalid.example/produto/disco-hdd-4tb-21.html">Disco HDD 4 TB</a></div>',
        { headers: { "content-type": "text/html" } });
    });
    const result = await discovery.search("HDD 4tb", true);
    assert.deepEqual(result.candidates.map(item => item.store), ["worten", "worten", "continente"]);
    assert.equal(result.candidates.some(item => item.title.includes("14 TB")), false);
    assert.match(requests[0]!, /worten\.pt\/informatica-e-acessorios\/.*\/hdd$/);
    assert.equal(requests[1], "https://www.continente.pt/pesquisa/?q=HDD+4tb");
    const localResult = await discovery.search("HDD 4 TB", false);
    const google = new URL(localResult.searchLinks[0]!.url);
    assert.equal(google.origin, "https://www.google.pt");
    assert.match(google.searchParams.get("q") ?? "", /^HDD 4 TB .*site:www\.worten\.pt/);
    assert.equal(requests.length, 2);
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
