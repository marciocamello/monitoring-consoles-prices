import { setTimeout as delay } from "node:timers/promises";
import { isAmazon, stores, supportsPickup, type Product, type Store } from "./catalog.js";
import { errorText, log } from "./config.js";
import type { Channel, Repository } from "./db.js";
import { failure, type Result } from "./extract.js";
import type { ShopReader } from "./retail.js";
import { checkPhysical, type PhysicalResult } from "./physical.js";

const requestGroup = (store: Store) => isAmazon(store) ? "amazon" : store.host;

export class Monitor {
  private readonly running = new Map<string, Promise<void>>();
  private readonly queued = new Map<string, Store>();
  private readonly shutdown = new AbortController();
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly lookups = new Map<string, Promise<unknown>>();
  private readonly lastLookup = new Map<string, number>();

  constructor(private readonly db: Repository, private readonly reader: ShopReader,
    private readonly channels: () => Channel[], private readonly afterStore: () => Promise<void>,
    private readonly concurrency: number, private readonly timeout: number,
    private readonly wait: (ms: number, signal?: AbortSignal) => Promise<unknown> =
      (ms, signal) => delay(ms, undefined, { signal }),
    private readonly shopTimeout: (storeId: string) => number = () => 120000,
    private readonly pickup: typeof checkPhysical = checkPhysical,
    private readonly discover?: (store: Store, signal: AbortSignal) => Promise<Product[]>) {}

  state() {
    return { busy: [...this.running.keys()], queued: [...this.queued.keys()], stopping: this.shutdown.signal.aborted };
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private changed(): void {
    for (const listener of this.listeners) listener();
  }
  start(): void {
    this.tick();
    this.timer ??= setInterval(() => this.tick(), 1000);
  }
  tick(now = Date.now()): void {
    for (const shop of this.db.shops()) {
      if (shop.enabled && (shop.retryAt === null || now >= shop.retryAt) &&
          (shop.lastFinished === null || now >= shop.lastFinished + shop.minutes * 60000)) this.enqueue(shop.id);
    }
    this.drain();
  }
  manual(storeId?: string): number {
    let accepted = 0;
    const now = Date.now();
    for (const shop of this.db.shops()) {
      if (shop.enabled && (!storeId || shop.id === storeId) && (shop.retryAt === null || now >= shop.retryAt) &&
          this.enqueue(shop.id)) accepted += 1;
    }
    this.drain();
    return accepted;
  }
  async lookup<T>(store: Store, action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const group = requestGroup(store);
    if (this.shutdown.signal.aborted || this.lookups.has(group) ||
        stores.some(entry => requestGroup(entry) === group && this.running.has(entry.id))) {
      throw new Error("Já está a decorrer uma consulta à loja. Tenta novamente quando terminar.");
    }
    const settings = this.db.shops().find(row => row.id === store.id);
    const now = Date.now();
    if (settings?.retryAt && settings.retryAt > now) {
      throw new Error("A loja pediu para aguardar até " + new Date(settings.retryAt).toLocaleString("pt-PT") + " (Retry-After).");
    }
    const task = Promise.resolve().then(async () => {
      const signal = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(this.timeout)]);
      const spacing = (this.lastLookup.get(group) ?? 0) + 2000 - Date.now();
      if (spacing > 0) await this.wait(spacing, signal);
      this.lastLookup.set(group, Date.now());
      return action(signal);
    });
    this.lookups.set(group, task);
    try { return await task; }
    finally { this.lookups.delete(group); this.drain(); }
  }
  private enqueue(id: string): boolean {
    if (this.shutdown.signal.aborted || this.running.has(id) || this.queued.has(id)) return false;
    const store = stores.find(entry => entry.id === id);
    if (!store) return false;
    this.queued.set(id, store);
    this.changed();
    return true;
  }
  private drain(): void {
    if (this.shutdown.signal.aborted) return;
    const activeGroups = new Set(stores.filter(store => this.running.has(store.id)).map(requestGroup));
    for (const [id, shop] of this.queued) {
      if (this.running.size >= this.concurrency) break;
      const group = requestGroup(shop);
      if (activeGroups.has(group) || this.lookups.has(group)) continue;
      this.queued.delete(id);
      if (!this.db.shops().find(row => row.id === id)?.enabled) continue;
      const run = this.run({ ...shop, products: this.db.productsFor(shop) }).catch(error => {
        if (!this.shutdown.signal.aborted) log("error", "store.failed", { store: id, error: errorText(error) });
      }).finally(() => { this.running.delete(id); this.changed(); this.drain(); });
      this.running.set(id, run);
      this.changed();
      activeGroups.add(group);
    }
  }
  private async run(store: Store): Promise<void> {
    const signal = this.shutdown.signal;
    const deadline = Date.now() + this.shopTimeout(store.id);
    let restriction: string | undefined;
    let pickupRestricted = false;
    const retries = { remaining: 1 };
    const pickupViaPage = this.reader.pickupViaPage?.bind(this.reader);
    if (this.discover) {
      try {
        const discoveryBudget = Math.min(this.timeout, store.id === "meo" || store.id === "worten" ? 25000 : 15000);
        const discovered = await this.discover(store, AbortSignal.any([signal, AbortSignal.timeout(discoveryBudget)]));
        if (discovered.length) store = { ...store, products: [...store.products, ...discovered] };
      } catch (error) {
        if (!signal.aborted) log("warn", "store.discovery_incomplete", { store: store.id, error: errorText(error) });
        const retryAt = this.db.shops().find(row => row.id === store.id)?.retryAt;
        if (retryAt && retryAt > Date.now()) restriction = "pesquisa no catálogo";
      }
    }
    for (const product of store.products) {
      if (signal.aborted || !this.db.shops().find(row => row.id === store.id)?.enabled) return;
      const result = restriction
        ? failure("UNKNOWN", "Ficha não consultada nesta ronda após restrição de acesso em " + restriction)
        : Date.now() >= deadline ? failure("ERROR", "Store scan time budget exhausted") : await this.verify(store, product, deadline, retries);
      if (signal.aborted) return;
      const pickupSignal = AbortSignal.any([signal, AbortSignal.timeout(Math.max(0, Math.min(this.timeout, deadline - Date.now())))]);
      const pickupRetryAt = Number(this.db.setting("pickup-source-retry:" + store.id));
      const physical: PhysicalResult | undefined = !supportsPickup(store.id) ? undefined :
        restriction || result.retryAt || pickupRestricted || pickupRetryAt > Date.now()
          ? { status: "UNKNOWN" as const, branches: [], evidence: [pickupRetryAt > Date.now()
              ? "A fonte de stock físico pediu nova tentativa após " + new Date(pickupRetryAt).toISOString()
              : "Stock físico não consultado após restrição de acesso nesta ronda"] } :
        await this.pickup(store.id, result, pickupSignal, {
          regionalPause: {
            read: region => this.db.setting("pickup-retry:" + store.id + ":" + region),
            save: (region, at) => this.db.saveSetting("pickup-retry:" + store.id + ":" + region, at),
          },
          browser: pickupViaPage && (signal => pickupViaPage(store, product, result, signal)),
        });
      if (signal.aborted) return;
      const at = Date.now();
      if (!restriction && (result.status === "BLOCKED" || result.retryAt)) {
        restriction = product.id;
        if (result.retryAt) this.db.retryAfter(store.id, result.retryAt);
        log("warn", "store.access_restricted", { store: store.id, product: product.id, retryAt: result.retryAt });
      }
      if (physical?.retryAt) this.db.saveSetting("pickup-source-retry:" + store.id, physical.retryAt);
      if (physical?.status === "BLOCKED" || physical?.retryAt ||
          physical?.evidence.some(line => /acesso restringido|desafio de acesso/.test(line))) {
        pickupRestricted = true;
      }
      this.db.record(product, result, at, this.channels(), physical);
      this.changed();
      const { pickupKey: _pickupKey, storePickup: _storePickup, ...online } = result;
      log("info", "product.checked", { store: store.id, product: product.id, url: product.url, ...online,
        physical: physical && {
          status: physical.status, total: physical.branches.length,
          reported: physical.branches.filter(branch => branch.status !== "NONE"), evidence: physical.evidence,
        } });
      if (!restriction && product !== store.products.at(-1) && Date.now() + 850 < deadline) await this.wait(850, signal);
    }
    this.db.finished(store.id, Date.now(), !!restriction);
    await this.afterStore();
  }
  private async attempt(store: Store, product: Product, deadline: number): Promise<Result> {
    const remaining = Math.min(this.timeout, deadline - Date.now());
    if (remaining <= 0) return failure("ERROR", "Store scan time budget exhausted");
    const signal = AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(remaining)]);
    try {
      return await this.reader.check(store, product, signal);
    } catch (error) { return failure("ERROR", errorText(error)); }
  }
  private async verify(store: Store, product: Product, deadline: number, retries: { remaining: number }): Promise<Result> {
    const signal = this.shutdown.signal;
    let result = await this.attempt(store, product, deadline);
    const retryable = result.retryable ?? !result.evidence.some(line => /^HTTP 4|Product redirected|Invalid catalog/.test(line));
    if (result.status === "ERROR" && retryable && !result.retryAt && retries.remaining > 0 &&
        !signal.aborted && Date.now() + 1300 < deadline) {
      retries.remaining -= 1;
      await this.wait(1300, signal);
      const retry = await this.attempt(store, product, deadline);
      retry.evidence.unshift(...result.evidence.map(line => "First attempt: " + line));
      result = retry;
    }
    const baseline = this.db.confirmed(product.id);
    if (result.status !== "IN_STOCK" || (baseline?.status === "IN_STOCK" && baseline.cents === result.cents) || signal.aborted) return result;
    if (Date.now() + 1700 >= deadline) {
      return { ...failure("UNKNOWN", "Store scan time budget exhausted before confirmation", ...result.evidence),
        storePickup: result.storePickup };
    }
    await this.wait(1700, signal);
    const confirmation = await this.attempt(store, product, deadline);
    if (confirmation.status === "IN_STOCK" && confirmation.cents === result.cents && confirmation.seller === result.seller) {
      confirmation.evidence.unshift("Availability and price repeated on an independent request");
      return confirmation;
    }
    if (confirmation.status === "BLOCKED" || confirmation.status === "ERROR") {
      confirmation.evidence.unshift("Positive observation could not be confirmed", ...result.evidence);
      return confirmation;
    }
    const unknown = failure("UNKNOWN", "Positive observation changed during confirmation",
      ...result.evidence, "Second observation: " + confirmation.status, ...confirmation.evidence);
    if (result.pickupKey === confirmation.pickupKey) unknown.pickupKey = confirmation.pickupKey;
    unknown.storePickup = confirmation.storePickup;
    return unknown;
  }
  async idle(): Promise<void> {
    while (this.running.size) await Promise.all([...this.running.values()]);
  }
  async stop(): Promise<void> {
    this.shutdown.abort();
    clearInterval(this.timer);
    this.queued.clear();
    this.changed();
    await this.idle();
    await Promise.allSettled(this.lookups.values());
  }
}
