import { DatabaseSync } from "node:sqlite";
import { allProducts, international, models, priceCurrency, stores, type Model, type Product } from "./catalog.js";
import type { Result, Status } from "./extract.js";
import { isBuyable, type Branch, type PhysicalResult } from "./physical.js";

export type Channel = "windows" | "telegram";
export interface StoreSettings {
  id: string;
  name: string;
  enabled: number;
  minutes: number;
  lastFinished: number | null;
  retryAt: number | null;
  blockStreak: number;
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
      const storeColumns = this.db.prepare("PRAGMA table_info(stores)").all();
      if (!storeColumns.some(column => column.name === "retryAt")) this.db.exec("ALTER TABLE stores ADD COLUMN retryAt INTEGER");
      if (!storeColumns.some(column => column.name === "blockStreak")) {
        this.db.exec("ALTER TABLE stores ADD COLUMN blockStreak INTEGER NOT NULL DEFAULT 0");
      }
      if (!this.db.prepare("PRAGMA table_info(checks)").all().some(column => column.name === "deliveryPortugal")) {
        this.db.exec("ALTER TABLE checks ADD COLUMN deliveryPortugal INTEGER");
      }
      if (!this.db.prepare("PRAGMA table_info(alerts)").all().some(column => column.name === "cents")) {
        this.db.exec("ALTER TABLE alerts ADD COLUMN cents INTEGER");
        this.db.exec("UPDATE alerts SET cents=(SELECT cents FROM checks WHERE checks.id=alerts.checkId)");
      }
      for (const store of stores) {
        insertStore.run(store.id, store.name);
        for (const product of store.products) {
          const entry = insertProduct.run(product.id, store.id, product.model, product.storage, product.url);
          if (entry.changes) this.db.prepare("UPDATE stores SET lastFinished=NULL WHERE id=?").run(store.id);
        }
      }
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
    else this.db.prepare("UPDATE stores SET lastFinished=?, retryAt=NULL, blockStreak=0 WHERE id=?").run(at, id);
  }
  pause(id: string, at: number, requestedAt?: number): number {
    const previous = this.db.prepare("SELECT blockStreak FROM stores WHERE id=?").get(id)?.blockStreak;
    const streak = Math.min(Number(previous ?? 0) + 1, 6);
    const backoff = Math.min(24, 2 ** (streak - 1)) * 3600000;
    const retryAt = Math.max(at + backoff, requestedAt ?? 0);
    this.db.prepare("UPDATE stores SET retryAt=?, blockStreak=? WHERE id=?").run(retryAt, streak, id);
    return retryAt;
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
      for (const model of modelIds) save.run(model, String(prefs.thresholds[model]));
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
        const threshold = priceCurrency(product.market) === "EUR" ? this.preferences().thresholds[product.model] : null;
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
  summary() {
    const products = this.db.prepare(`
      SELECT p.*, s.name AS store, s.enabled, c.at, c.status, c.cents, c.previousCents, c.seller, c.title, c.evidence, c.deliveryPortugal,
        confirmed.status AS lastConfirmed, confirmed.at AS confirmedAt, priced.cents AS lastPrice,
        pc.status AS physicalStatus, pc.branches AS physicalBranches, pc.evidence AS physicalEvidence, c.at AS physicalAt
      FROM products p JOIN stores s ON p.storeId=s.id
      LEFT JOIN checks c ON c.id=(SELECT id FROM checks WHERE productId=p.id ORDER BY id DESC LIMIT 1)
      LEFT JOIN checks confirmed ON confirmed.id=(SELECT id FROM checks WHERE productId=p.id AND status IN ('IN_STOCK','OUT_OF_STOCK') ORDER BY id DESC LIMIT 1)
      LEFT JOIN checks priced ON priced.id=(SELECT id FROM checks WHERE productId=p.id AND cents IS NOT NULL AND status IN ('IN_STOCK','OUT_OF_STOCK') ORDER BY id DESC LIMIT 1)
      LEFT JOIN physical_checks pc ON pc.checkId=c.id
      ORDER BY s.rowid,p.rowid
    `).all().filter(product => allProducts.some(active => active.id === product.id));
    const alerts = this.db.prepare("SELECT a.id,a.reasons,c.at,a.cents,c.productId,d.channel,d.state,d.error FROM alerts a JOIN checks c ON a.checkId=c.id JOIN deliveries d ON a.id=d.alertId ORDER BY a.id DESC LIMIT 100").all();
    return { products, alerts, stores: this.shops(), preferences: this.preferences() };
  }
  history(productId: string, before: number) {
    return this.db.prepare("SELECT c.*, x.previousStatus,x.previousPrice, pc.status AS physicalStatus, pc.branches AS physicalBranches, pc.evidence AS physicalEvidence FROM checks c LEFT JOIN changes x ON x.checkId=c.id LEFT JOIN physical_checks pc ON pc.checkId=c.id WHERE c.productId=? AND c.id<? ORDER BY c.id DESC LIMIT 100").all(productId, before);
  }
}

