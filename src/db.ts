import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { allProducts, international, models, priceCurrency, stores, type CatalogIdentity, type Model, type Product, type Store } from "./catalog.js";
import { campaignInput, defaultCampaign } from "./campaign.js";
import type { Result, Status } from "./extract.js";
import { isBuyable, type Branch, type PhysicalResult } from "./physical.js";

export type Channel = "windows" | "telegram";
export type WatchDetails = Pick<CatalogIdentity, "category" | "family" | "brand" | "reference">;
export type WatchCandidate = { url: string; title: string };
export interface StoreSettings {
  id: string;
  name: string;
  enabled: number;
  minutes: number;
  lastFinished: number | null;
  retryAt: number | null;
}
interface Baseline { status: Status; cents: number | null }
export interface Alert {
  id: number; productId: string; reasons: string; cents: number | null; channel: Channel;
}
export interface Preferences { notifications: boolean; windows: boolean; telegram: boolean; thresholds: Record<Model, number | null> }
const modelIds = Object.keys(models) as Model[];

export class Repository {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS stores (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
        minutes INTEGER NOT NULL DEFAULT 60, lastFinished INTEGER, retryAt INTEGER, blockStreak INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY, storeId TEXT NOT NULL REFERENCES stores(id), model TEXT NOT NULL,
        storage INTEGER NOT NULL, url TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS checks (
        id INTEGER PRIMARY KEY, productId TEXT NOT NULL REFERENCES products(id), at INTEGER NOT NULL,
        status TEXT NOT NULL, cents INTEGER, previousCents INTEGER, seller TEXT, title TEXT, evidence TEXT NOT NULL,
        deliveryPortugal INTEGER
      );
      CREATE INDEX IF NOT EXISTS checks_product ON checks(productId, id DESC);
      CREATE INDEX IF NOT EXISTS checks_price ON checks(productId, id DESC) WHERE cents IS NOT NULL AND status IN ('IN_STOCK','OUT_OF_STOCK');
      CREATE TABLE IF NOT EXISTS changes (
        checkId INTEGER PRIMARY KEY REFERENCES checks(id), previousStatus TEXT, previousPrice INTEGER
      );
      CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS alerts (
        id INTEGER PRIMARY KEY, checkId INTEGER NOT NULL UNIQUE REFERENCES checks(id), reasons TEXT NOT NULL, cents INTEGER
      );
      CREATE TABLE IF NOT EXISTS physical_checks (
        checkId INTEGER PRIMARY KEY REFERENCES checks(id), productId TEXT NOT NULL REFERENCES products(id),
        status TEXT NOT NULL, branches TEXT NOT NULL, evidence TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS physical_checks_product ON physical_checks(productId, checkId DESC);
      CREATE TABLE IF NOT EXISTS deliveries (
        alertId INTEGER NOT NULL REFERENCES alerts(id), channel TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
        finished INTEGER, error TEXT, PRIMARY KEY(alertId, channel)
      );
    `);
    const insertStore = this.db.prepare("INSERT OR IGNORE INTO stores (id,name) VALUES (?,?)");
    const insertProduct = this.db.prepare("INSERT OR IGNORE INTO products VALUES (?,?,?,?,?)");
    this.transaction(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS catalog_families (id INTEGER PRIMARY KEY, category TEXT NOT NULL, brand TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(category,brand,name));
        CREATE TABLE IF NOT EXISTS catalog_variants (id INTEGER PRIMARY KEY, familyId INTEGER NOT NULL REFERENCES catalog_families(id), reference TEXT NOT NULL, UNIQUE(familyId,reference));
        CREATE TABLE IF NOT EXISTS catalog_listings (productId TEXT PRIMARY KEY REFERENCES products(id), variantId INTEGER NOT NULL REFERENCES catalog_variants(id), title TEXT NOT NULL, threshold INTEGER, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS catalog_watches (id TEXT PRIMARY KEY, category TEXT NOT NULL, family TEXT NOT NULL,
          brand TEXT NOT NULL, reference TEXT NOT NULL, threshold INTEGER, active INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS catalog_watch_searches (watchId TEXT NOT NULL REFERENCES catalog_watches(id),
          storeId TEXT NOT NULL REFERENCES stores(id), checkedAt INTEGER NOT NULL, state TEXT NOT NULL,
          detail TEXT, candidates TEXT NOT NULL, PRIMARY KEY(watchId,storeId));
        CREATE TABLE IF NOT EXISTS catalog_watch_candidates (watchId TEXT NOT NULL REFERENCES catalog_watches(id),
          storeId TEXT NOT NULL REFERENCES stores(id), url TEXT NOT NULL, title TEXT NOT NULL,
          PRIMARY KEY(watchId,url));
        CREATE TABLE IF NOT EXISTS extraction_rules (
          id INTEGER PRIMARY KEY, productId TEXT NOT NULL REFERENCES products(id), rule TEXT NOT NULL, status TEXT NOT NULL,
          seenAt INTEGER NOT NULL, priorId INTEGER REFERENCES extraction_rules(id), note TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS extraction_by_product ON extraction_rules(productId,status,id DESC);
      `);
      if (!this.db.prepare("PRAGMA table_info(catalog_listings)").all().some(column => column.name === "referenceVerified")) {
        this.db.exec("ALTER TABLE catalog_listings ADD COLUMN referenceVerified INTEGER NOT NULL DEFAULT 0");
      }
      if (!this.db.prepare("PRAGMA table_info(catalog_listings)").all().some(column => column.name === "watchId")) {
        this.db.exec("ALTER TABLE catalog_listings ADD COLUMN watchId TEXT REFERENCES catalog_watches(id)");
        for (const item of this.listings().filter(row => row.model === "general")) {
          const id = "watch-" + (item.referenceVerified ? item.variantId : item.id);
          this.insertWatch(id, { ...item, reference: item.referenceVerified ? item.reference : "" }, item.threshold, Boolean(item.active));
          this.db.prepare("UPDATE catalog_listings SET watchId=? WHERE productId=?").run(id, item.id);
        }
      }
      const storeColumns = this.db.prepare("PRAGMA table_info(stores)").all();
      if (!storeColumns.some(column => column.name === "retryAt")) this.db.exec("ALTER TABLE stores ADD COLUMN retryAt INTEGER");
      if (storeColumns.some(column => column.name === "blockStreak")) {
        this.db.exec("UPDATE stores SET retryAt=NULL, blockStreak=0 WHERE blockStreak>0");
      }
      if (!this.db.prepare("PRAGMA table_info(checks)").all().some(column => column.name === "deliveryPortugal")) {
        this.db.exec("ALTER TABLE checks ADD COLUMN deliveryPortugal INTEGER");
      }
      if (!this.db.prepare("PRAGMA table_info(alerts)").all().some(column => column.name === "cents")) {
        this.db.exec("ALTER TABLE alerts ADD COLUMN cents INTEGER");
        this.db.exec("UPDATE alerts SET cents=(SELECT cents FROM checks WHERE checks.id=alerts.checkId)");
      }
      const existingPrefs = this.preferences();
      for (const model of modelIds) {
        this.insertWatch(model, {
          category: "Consolas",
          family: models[model],
          brand: model.startsWith("xbox") ? "Microsoft" : "Sony",
          reference: "",
        }, existingPrefs.thresholds[model], true);
      }
      for (const store of stores) {
        insertStore.run(store.id, store.name);
        for (const product of store.products) {
          const entry = insertProduct.run(product.id, store.id, product.model, product.storage, product.url);
          if (entry.changes) this.db.prepare("UPDATE stores SET lastFinished=NULL WHERE id=?").run(store.id);
          const family = product.name ?? models[product.model as Model];
          this.linkListing(product.id, {
            category: "Consolas", brand: product.model.startsWith("xbox") ? "Microsoft" : "Sony", family,
            reference: [product.model, product.storage, product.bundle].filter(Boolean).join("-"), title: family,
          }, priceCurrency(store.market) === "EUR" ? existingPrefs.thresholds[product.model as Model] : null);
          this.db.prepare(`UPDATE catalog_listings SET watchId=?, active=(SELECT active FROM catalog_watches WHERE id=?),
            threshold=CASE WHEN ?='EUR' THEN COALESCE(threshold, (SELECT threshold FROM catalog_watches WHERE id=?)) ELSE threshold END
            WHERE productId=? AND watchId IS NULL`).run(product.model, product.model, priceCurrency(store.market), product.model, product.id);
        }
      }
      const version = this.db.prepare("PRAGMA user_version").get()?.user_version;
      if (Number(version) < 1) this.db.exec("PRAGMA user_version = 1");
    });
  }

  private transaction<T>(run: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = run();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void { this.db.close(); }
  setting(key: string): unknown {
    const row = this.db.prepare("SELECT value FROM preferences WHERE key=?").get(key);
    try { return typeof row?.value === "string" ? JSON.parse(row.value) : null; } catch { return null; }
  }
  saveSetting(key: string, value: unknown): void {
    this.db.prepare("INSERT INTO preferences VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));
  }
  extensionToken(): string {
    const existing = this.setting("extension-token");
    if (typeof existing === "string" && /^[0-9a-f]{64}$/.test(existing)) return existing;
    return this.rotateExtensionToken();
  }
  rotateExtensionToken(): string {
    const token = randomBytes(32).toString("hex");
    this.saveSetting("extension-token", token);
    return token;
  }
  campaign() {
    const result = campaignInput.safeParse(this.setting("campaign"));
    return result.success ? result.data : defaultCampaign;
  }
  listings(storeId?: string) {
    return this.db.prepare(`
      SELECT p.id, p.storeId, p.url, p.model, f.category, f.name AS family, f.brand, v.reference, l.title,
        l.threshold, l.active, l.referenceVerified, l.watchId, f.id AS familyId, v.id AS variantId
      FROM catalog_listings l JOIN products p ON p.id=l.productId JOIN catalog_variants v ON v.id=l.variantId
      JOIN catalog_families f ON f.id=v.familyId WHERE (? IS NULL OR p.storeId=?) ORDER BY p.rowid
    `).all(storeId ?? null, storeId ?? null) as unknown as (CatalogIdentity & {
      id: string; storeId: string; url: string; model: string; threshold: number | null; active: number;
      referenceVerified: number; watchId: string | null; familyId: number; variantId: number;
    })[];
  }
  addListing(store: Store, url: string, identity: CatalogIdentity, threshold: number | null, referenceVerified = false, watchId?: string): string {
    return this.transaction(() => {
      const existing = this.db.prepare("SELECT id FROM products WHERE storeId=? AND url=?").get(store.id, url);
      if (existing) throw new Error("Este anúncio já está no catálogo.");
      const id = "listing-" + crypto.randomUUID();
      this.db.prepare("INSERT INTO products (id,storeId,model,storage,url) VALUES (?,?,'general',0,?)").run(id, store.id, url);
      this.linkListing(id, identity, threshold);
      if (referenceVerified) this.db.prepare("UPDATE catalog_listings SET referenceVerified=1 WHERE productId=?").run(id);
      const variantId = this.variantFor(identity);
      const parent = watchId ?? "watch-" + (referenceVerified ? variantId : id);
      if (!watchId) this.insertWatch(parent, { ...identity, reference: referenceVerified ? identity.reference : "" }, threshold);
      this.db.prepare("UPDATE catalog_listings SET watchId=?, active=(SELECT active FROM catalog_watches WHERE id=?) WHERE productId=?")
        .run(parent, parent, id);
      this.db.prepare("UPDATE stores SET lastFinished=NULL WHERE id=?").run(store.id);
      return id;
    });
  }

  private insertWatch(id: string, item: WatchDetails, threshold: number | null, active = true): void {
    this.db.prepare("INSERT OR IGNORE INTO catalog_watches (id,category,family,brand,reference,threshold,active) VALUES (?,?,?,?,?,?,?)")
      .run(id, item.category, item.family, item.brand, item.reference, threshold, Number(active));
  }
  addWatch(item: WatchDetails, threshold: number | null): string {
    const id = "watch-" + crypto.randomUUID();
    this.insertWatch(id, item, threshold);
    return id;
  }
  watches() {
    return this.db.prepare("SELECT * FROM catalog_watches ORDER BY rowid").all() as unknown as
      (WatchDetails & { id: string; active: number; threshold: number | null })[];
  }
  updateWatch(id: string, item: WatchDetails): boolean {
    return this.transaction(() => {
      const existing = this.watches().find(row => row.id === id);
      if (!existing) return false;
      this.db.prepare("UPDATE catalog_watches SET category=?,family=?,brand=?,reference=? WHERE id=?")
        .run(item.category, item.family, item.brand, item.reference, id);
      if (existing.family !== item.family || existing.brand !== item.brand || existing.reference !== item.reference) {
        this.db.prepare("DELETE FROM catalog_watch_searches WHERE watchId=?").run(id);
      }
      return true;
    });
  }
  watchSettings(id: string, active: boolean, threshold: number | null): boolean {
    return this.transaction(() => {
      const result = this.db.prepare("UPDATE catalog_watches SET active=?,threshold=? WHERE id=?").run(Number(active), threshold, id);
      if (!result.changes) return false;
      this.db.prepare(`UPDATE catalog_listings SET active=?, threshold=CASE WHEN productId IN
        (SELECT id FROM products WHERE storeId='amazon-us') THEN threshold ELSE ? END WHERE watchId=?`)
        .run(Number(active), threshold, id);
      if (modelIds.includes(id as Model)) {
        this.db.prepare("INSERT INTO preferences VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .run(id, String(threshold));
      }
      return true;
    });
  }
  recordWatchSearch(watchId: string, storeId: string, state: string, detail: string | null, candidates: WatchCandidate[]): void {
    this.db.prepare(`INSERT INTO catalog_watch_searches VALUES (?,?,?,?,?,?) ON CONFLICT(watchId,storeId) DO UPDATE SET
      checkedAt=excluded.checkedAt,state=excluded.state,detail=excluded.detail,candidates=excluded.candidates`)
      .run(watchId, storeId, Date.now(), state, detail, JSON.stringify(candidates));
  }
  watchSearches() {
    return this.db.prepare("SELECT * FROM catalog_watch_searches ORDER BY checkedAt DESC").all() as unknown as
      { watchId: string; storeId: string; checkedAt: number; state: string; detail: string | null; candidates: string }[];
  }
  saveWatchCandidate(watchId: string, storeId: string, candidate: WatchCandidate): void {
    this.db.prepare(`INSERT INTO catalog_watch_candidates VALUES (?,?,?,?) ON CONFLICT(watchId,url) DO UPDATE SET
      title=excluded.title`).run(watchId, storeId, candidate.url, candidate.title);
  }
  watchCandidates() {
    return this.db.prepare("SELECT * FROM catalog_watch_candidates ORDER BY rowid").all() as unknown as
      (WatchCandidate & { watchId: string; storeId: string })[];
  }
  private variantFor(identity: CatalogIdentity): number {
    this.db.prepare("INSERT OR IGNORE INTO catalog_families (category,brand,name) VALUES (?,?,?)").run(identity.category, identity.brand, identity.family);
    const family = this.db.prepare("SELECT id FROM catalog_families WHERE category=? AND brand=? AND name=?").get(identity.category, identity.brand, identity.family)!;
    this.db.prepare("INSERT OR IGNORE INTO catalog_variants (familyId,reference) VALUES (?,?)").run(Number(family.id), identity.reference);
    const variant = this.db.prepare("SELECT id FROM catalog_variants WHERE familyId=? AND reference=?").get(Number(family.id), identity.reference)!;
    return Number(variant.id);
  }
  private linkListing(id: string, identity: CatalogIdentity, threshold: number | null) {
    this.db.prepare("INSERT OR IGNORE INTO catalog_listings (productId,variantId,title,threshold) VALUES (?,?,?,?)")
      .run(id, this.variantFor(identity), identity.title, threshold);
  }
  editListing(id: string, identity: CatalogIdentity, referenceVerified: boolean): void {
    this.transaction(() => {
      const anchor = this.listings().find(row => row.id === id && row.model === "general");
      if (!anchor) throw new Error("Produto desconhecido.");
      const variantId = this.variantFor(identity);
      if (anchor.referenceVerified && referenceVerified && anchor.reference === identity.reference && anchor.brand === identity.brand) {
        this.db.prepare("UPDATE catalog_listings SET variantId=? WHERE variantId=? AND referenceVerified=1").run(variantId, anchor.variantId);
      }
      this.db.prepare("UPDATE catalog_listings SET variantId=?, title=?, referenceVerified=? WHERE productId=?")
        .run(variantId, identity.title, Number(referenceVerified), id);
    });
  }
  listingSettings(id: string, active: boolean, threshold: number | null): boolean {
    const saved = this.listings().filter(row => row.model === "general");
    const anchor = saved.find(row => row.id === id);
    if (!anchor) return false;
    this.transaction(() => {
      const update = this.db.prepare("UPDATE catalog_listings SET active=?, threshold=? WHERE productId=?");
      const currencies = new Map(stores.map(store => [store.id, priceCurrency(store.market)]));
      for (const row of saved) {
        if (row.id !== id && (!anchor.referenceVerified || !row.referenceVerified || row.variantId !== anchor.variantId)) continue;
        const sameCurrency = currencies.get(row.storeId) === currencies.get(anchor.storeId);
        update.run(Number(active), sameCurrency ? threshold : row.threshold, row.id);
      }
    });
    return true;
  }
  productsFor(store: Store): Product[] {
    const inactive = new Set(this.listings(store.id).filter(row => !row.active && row.model !== "general").map(row => row.id));
    return [...store.products.filter(product => !inactive.has(product.id)),
      ...this.listings(store.id).filter(row => row.active && row.model === "general").map(row => ({
      id: row.id, url: row.url, model: "general" as const, storage: 0, market: store.market,
      identity: row, name: row.title, threshold: row.threshold,
    }))];
  }
  productInfo(id: string) {
    return stores.flatMap(store => this.productsFor(store).map(product => ({ ...product, storeId: store.id })))
      .find(product => product.id === id);
  }
  rules(id?: string) {
    return this.db.prepare(`SELECT id, productId, rule, status, seenAt, priorId, note FROM extraction_rules
      WHERE (? IS NULL OR productId=?) ORDER BY id DESC LIMIT 100`).all(id ?? null, id ?? null) as unknown as {
      id: number; productId: string; rule: string; status: string; seenAt: number; priorId: number | null; note: string;
    }[];
  }
  addRule(productId: string, rule: unknown, seenAt: number, note: string): void {
    this.db.prepare("INSERT INTO extraction_rules (productId,rule,status,seenAt,note) VALUES (?,?,'candidate',?,?)")
      .run(productId, JSON.stringify(rule), seenAt, note);
  }
  ruleStatus(id: number, status: "active" | "rejected" | "retired", note: string): void {
    this.transaction(() => {
      if (status === "active") {
        const scope = this.db.prepare("SELECT productId FROM extraction_rules WHERE id=?").get(id);
        const prior = this.db.prepare(`SELECT id FROM extraction_rules WHERE productId=? AND status IN ('active','retired')
          AND id<? ORDER BY id DESC LIMIT 1`).get(scope?.productId ?? null, id);
        this.db.prepare("UPDATE extraction_rules SET status='retired' WHERE productId=? AND status='active' AND id<>?")
          .run(scope?.productId ?? null, id);
        this.db.prepare("UPDATE extraction_rules SET status=?, note=?, priorId=COALESCE(?,priorId) WHERE id=?").run(status, note, prior?.id ?? null, id);
      } else this.db.prepare("UPDATE extraction_rules SET status=?, note=? WHERE id=?").run(status, note, id);
    });
  }
  recoverDeliveries(): void {
    this.db.exec("UPDATE deliveries SET state='uncertain', error='Process stopped during delivery' WHERE state='sending'");
  }
  shops(): StoreSettings[] {
    return this.db.prepare("SELECT * FROM stores ORDER BY rowid").all() as unknown as StoreSettings[];
  }
  shopSettings(id: string, enabled: boolean, minutes: number): void {
    this.db.prepare("UPDATE stores SET enabled=?, minutes=? WHERE id=?").run(Number(enabled), minutes, id);
  }
  finished(id: string, at: number, restricted = false): void {
    if (restricted) this.db.prepare("UPDATE stores SET lastFinished=? WHERE id=?").run(at, id);
    else this.db.prepare("UPDATE stores SET lastFinished=?, retryAt=NULL WHERE id=?").run(at, id);
  }
  retryAfter(id: string, at: number): void {
    this.db.prepare("UPDATE stores SET retryAt=MAX(COALESCE(retryAt, 0), ?) WHERE id=?").run(at, id);
  }
  preferences(): Preferences {
    const values = new Map(this.db.prepare("SELECT key,value FROM preferences").all().map(x => [String(x.key), String(x.value)]));
    const thresholds = Object.fromEntries(modelIds.map(model => {
      const value = values.get(model);
      return [model, value && value !== "null" ? Number(value) : null];
    })) as Preferences["thresholds"];
    return { notifications: values.get("notifications") !== "false", windows: values.get("windows") !== "false",
      telegram: values.get("telegram") !== "false", thresholds };
  }
  savePreferences(prefs: Preferences): void {
    const save = this.db.prepare("INSERT INTO preferences VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
    this.transaction(() => {
      for (const key of ["notifications", "windows", "telegram"] as const) save.run(key, String(prefs[key]));
      for (const model of modelIds) {
        save.run(model, String(prefs.thresholds[model]));
        this.db.prepare("UPDATE catalog_watches SET threshold=? WHERE id=?").run(prefs.thresholds[model], model);
        this.db.prepare(`UPDATE catalog_listings SET threshold=CASE WHEN productId IN
          (SELECT id FROM products WHERE storeId='amazon-us') THEN threshold ELSE ? END WHERE watchId=?`)
          .run(prefs.thresholds[model], model);
      }
    });
  }
  confirmed(productId: string): Baseline | undefined {
    return this.db.prepare("SELECT status,cents FROM checks WHERE productId=? AND status IN ('IN_STOCK','OUT_OF_STOCK') ORDER BY id DESC LIMIT 1").get(productId) as unknown as Baseline | undefined;
  }
  record(product: Product, result: Result, at: number, channels: Channel[], physical?: PhysicalResult): void {
    this.transaction(() => {
      const foreign = international(product.market);
      const previous = this.confirmed(product.id);
      const oldPrice = this.db.prepare("SELECT cents FROM checks WHERE productId=? AND cents IS NOT NULL AND status IN ('IN_STOCK','OUT_OF_STOCK') AND (?=0 OR deliveryPortugal=1) ORDER BY id DESC LIMIT 1")
        .get(product.id, Number(foreign))?.cents;
      const delivery = typeof result.deliveryPortugal === "boolean" ? Number(result.deliveryPortugal) : null;
      const checkId = this.db.prepare("INSERT INTO checks (productId,at,status,cents,previousCents,seller,title,evidence,deliveryPortugal) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(product.id, at, result.status, result.cents, result.previousCents, result.seller, result.title, JSON.stringify(result.evidence), delivery).lastInsertRowid;
      const last = this.db.prepare("SELECT status,cents FROM checks WHERE productId=? AND id<? ORDER BY id DESC LIMIT 1").get(product.id, checkId);
      if (!last || last.status !== result.status || last.cents !== result.cents) {
        this.db.prepare("INSERT INTO changes VALUES (?,?,?)").run(checkId, last?.status ?? null, last?.cents ?? null);
      }
      const arrivals = physical ? this.recordPhysical(checkId, product.id, physical) : [];
      if (!channels.length) return;
      const reasons = [];
      if (result.cents && ["IN_STOCK", "OUT_OF_STOCK"].includes(result.status) && (!foreign || delivery === 1)) {
        const listing = this.db.prepare("SELECT active,threshold FROM catalog_listings WHERE productId=?").get(product.id);
        if (listing?.active === 0) return;
        const threshold = product.model === "general" ? typeof listing?.threshold === "number" ? listing.threshold : null :
          priceCurrency(product.market) === "EUR" ? (typeof listing?.threshold === "number" ? listing.threshold : this.preferences().thresholds[product.model]) : null;
        if (result.status === "IN_STOCK" && previous?.status === "OUT_OF_STOCK") reasons.push("Disponível novamente online");
        if (typeof oldPrice === "number" && result.cents < oldPrice) reasons.push("Preço baixou");
        if (result.status === "IN_STOCK" && threshold !== null && result.cents <= threshold &&
            (previous?.status !== "IN_STOCK" || previous.cents === null || previous.cents > threshold)) reasons.push("Dentro do preço máximo");
        if (foreign && result.status === "IN_STOCK" && previous?.status !== "IN_STOCK" && !reasons.length) {
          reasons.push("Disponível online");
        }
        if (foreign && reasons.length) reasons.push("Entrega confirmada para Portugal");
      }
      const alertPrice = reasons.length ? result.cents : null;
      if (arrivals.length) {
        const first = arrivals.slice(0, 3).map(branch => branch.name + (branch.status === "LOW" ? " (últimas unidades)" : ""));
        const more = arrivals.length > first.length ? " e mais " + (arrivals.length - first.length) : "";
        reasons.push("Stock em loja física: " + first.join(", ") + more);
      }
      if (!reasons.length) return;
      const alertId = this.db.prepare("INSERT INTO alerts (checkId,reasons,cents) VALUES (?,?,?)").run(checkId, reasons.join(" · "), alertPrice).lastInsertRowid;
      for (const channel of channels) this.db.prepare("INSERT INTO deliveries (alertId,channel) VALUES (?,?)").run(alertId, channel);
    });
  }
  private recordPhysical(checkId: number | bigint, productId: string, snapshot: PhysicalResult): Branch[] {
    const prior = this.db.prepare("SELECT branches FROM physical_checks WHERE productId=? AND status='OK' ORDER BY checkId DESC LIMIT 1").get(productId);
    this.db.prepare("INSERT INTO physical_checks VALUES (?,?,?,?,?)").run(
      checkId, productId, snapshot.status, JSON.stringify(snapshot.branches), JSON.stringify(snapshot.evidence));
    if (snapshot.status !== "OK" || typeof prior?.branches !== "string") return [];
    const previous = new Map((JSON.parse(prior.branches) as Branch[]).map(branch => [branch.id, branch.status]));
    return snapshot.branches.filter(branch => isBuyable(branch.status) && previous.get(branch.id) === "NONE");
  }
  pending(): Alert[] {
    return this.db.prepare("SELECT a.id, c.productId, a.reasons, a.cents, d.channel FROM deliveries d JOIN alerts a ON a.id=d.alertId JOIN checks c ON c.id=a.checkId WHERE d.state='pending' ORDER BY a.id").all() as unknown as Alert[];
  }
  delivery(alert: Alert, state: "sending" | "sent" | "failed" | "disabled", error: string | null = null): void {
    this.db.prepare("UPDATE deliveries SET state=?,finished=?,error=? WHERE alertId=? AND channel=?")
      .run(state, state === "sending" ? null : Date.now(), error, alert.id, alert.channel);
  }
  summary(campaignActive = false, now = Date.now()) {
    const products = this.db.prepare(`
      SELECT p.*, s.name AS store, s.enabled * COALESCE(l.active,1) AS enabled, c.at, c.status, c.cents, c.previousCents, c.seller, c.title, c.evidence, c.deliveryPortugal,
        confirmed.status AS lastConfirmed, confirmed.at AS confirmedAt, priced.cents AS lastPrice,
        pc.status AS physicalStatus, pc.branches AS physicalBranches, pc.evidence AS physicalEvidence, c.at AS physicalAt,
        CASE WHEN ? AND c.status='IN_STOCK' AND c.seller IS NOT NULL THEN (
          SELECT MIN(h.cents) FROM checks h WHERE h.productId=p.id AND h.seller=c.seller AND h.status='IN_STOCK'
          AND h.at>=? AND h.id<c.id AND (c.deliveryPortugal IS NULL OR h.deliveryPortugal=1)
        ) ELSE NULL END AS campaignMinimum
      FROM products p JOIN stores s ON p.storeId=s.id
      LEFT JOIN catalog_listings l ON l.productId=p.id
      LEFT JOIN checks c ON c.id=(SELECT id FROM checks WHERE productId=p.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN checks confirmed ON confirmed.id=(SELECT id FROM checks WHERE productId=p.id AND status IN ('IN_STOCK','OUT_OF_STOCK') ORDER BY id DESC LIMIT 1)
      LEFT JOIN checks priced ON priced.id=(SELECT id FROM checks WHERE productId=p.id AND cents IS NOT NULL AND status IN ('IN_STOCK','OUT_OF_STOCK') ORDER BY id DESC LIMIT 1)
      LEFT JOIN physical_checks pc ON pc.checkId=c.id
      ORDER BY s.rowid,p.rowid
    `).all(Number(campaignActive), now - 30 * 86400000).filter(product => product.model === "general" || allProducts.some(active => active.id === product.id));
    const alerts = this.db.prepare("SELECT a.id,a.reasons,c.at,a.cents,c.productId,d.channel,d.state,d.error FROM alerts a JOIN checks c ON a.checkId=c.id JOIN deliveries d ON a.id=d.alertId ORDER BY a.id DESC LIMIT 100").all();
    return { products, alerts, stores: this.shops(), preferences: this.preferences(), listings: this.listings(),
      watches: this.watches(), watchSearches: this.watchSearches(), watchCandidates: this.watchCandidates() };
  }
  history(productId: string, before: number) {
    return this.db.prepare("SELECT c.*, x.previousStatus,x.previousPrice, pc.status AS physicalStatus, pc.branches AS physicalBranches, pc.evidence AS physicalEvidence FROM checks c LEFT JOIN changes x ON x.checkId=c.id LEFT JOIN physical_checks pc ON pc.checkId=c.id WHERE c.productId=? AND c.id<? ORDER BY c.id DESC LIMIT 100").all(productId, before);
  }
}

