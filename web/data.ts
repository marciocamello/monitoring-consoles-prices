import { useEffect, useState } from "react";
import { z } from "zod";

const optionalNumber = z.number().nullable();
const optionalText = z.string().nullable();
const prices = z.record(z.string(), optionalNumber);
const observation = z.object({
  at: optionalNumber, status: optionalText, cents: optionalNumber, evidence: optionalText,
  physicalStatus: optionalText, physicalEvidence: optionalText, physicalBranches: optionalText,
});
const product = observation.extend({
  id: z.string(), storeId: z.string(), store: z.string(), model: z.string(), storage: z.number(),
  url: z.url(), enabled: z.number(), physicalAt: optionalNumber, previousCents: optionalNumber,
  deliveryPortugal: optionalNumber, lastConfirmed: optionalText, lastPrice: optionalNumber,
  campaignMinimum: optionalNumber,
});
const alert = z.object({
  id: z.number(), productId: z.string(), at: z.number(), reasons: z.string(),
  state: z.string(), channel: z.string(), error: optionalText, cents: optionalNumber,
});
const snapshot = z.object({
  dashboardRevision: z.string(), csrf: z.string(), extensionToken: z.string().optional(), telegramConfigured: z.boolean(), googleSearchConfigured: z.boolean().default(false),
  monitor: z.object({ busy: z.array(z.string()), queued: z.array(z.string()), stopping: z.boolean() }),
  products: z.array(product), alerts: z.array(alert),
  stores: z.array(z.object({ id: z.string(), name: z.string(), enabled: z.number(), minutes: z.number(),
    lastFinished: optionalNumber, retryAt: optionalNumber })),
  preferences: z.object({ notifications: z.boolean(), windows: z.boolean(), telegram: z.boolean(), thresholds: prices }),
  models: z.record(z.string(), z.string()), pickupRetailers: z.array(z.string()),
  productNames: z.record(z.string(), z.string()), productBundles: z.record(z.string(), z.string()),
  markets: z.record(z.string(), z.object({ code: z.string(), currency: z.string() })),
  catalogLinks: z.record(z.string(), z.url()),
  campaign: z.object({ enabled: z.boolean(), from: optionalText, through: optionalText, active: z.boolean(),
    windowFrom: z.string(), windowThrough: z.string() }),
  ai: z.object({ provider: z.enum(["off", "ollama", "lmstudio"]), model: z.string(), autoApply: z.boolean(), status: z.string() }),
  listings: z.array(z.object({ id: z.string(), storeId: z.string(), category: z.string(), family: z.string(),
    model: z.string(), reference: z.string(), title: z.string(), threshold: optionalNumber, active: z.number(),
    url: z.string(), brand: z.string().default(""), referenceVerified: z.number(), familyId: z.number(), variantId: z.number(),
    watchId: z.string().nullable().optional() })),
  watches: z.array(z.object({ id: z.string(), category: z.string(), family: z.string(), brand: z.string(), reference: z.string(),
    active: z.number(), threshold: z.number().nullable() })).default([]),
  watchSearches: z.array(z.object({ watchId: z.string(), storeId: z.string(), checkedAt: z.number(), state: z.string(),
    detail: z.string().nullable(), candidates: z.string() })).default([]),
  watchCandidates: z.array(z.object({ watchId: z.string(), storeId: z.string(), url: z.string(), title: z.string() })).default([]),
  rules: z.array(z.object({ id: z.number(), productId: z.string(), status: z.string(), note: z.string() })),
});
const historyResult = z.object({ rows: z.array(observation.extend({ id: z.number() })) });
const branches = z.array(z.object({
  id: z.string(), name: z.string(), status: z.enum(["AVAILABLE", "LOW", "DISPLAY", "NONE", "UNKNOWN"]),
  coordinates: z.tuple([z.number().min(-90).max(90), z.number().min(-180).max(180)]).optional(),
  city: z.string().optional(), address: z.string().optional(), telephone: z.string().optional(),
}));
export type Snapshot = z.infer<typeof snapshot>;
export type Product = z.infer<typeof product>;
export type Store = Snapshot["stores"][number];
export type Branch = z.infer<typeof branches>[number];
export type HistoryRow = z.infer<typeof historyResult>["rows"][number];
export type Coordinates = NonNullable<Branch["coordinates"]>;

export const branchLabels = { AVAILABLE: "Disponível", LOW: "Últimas unidades", DISPLAY: "Exposição", NONE: "Indisponível", UNKNOWN: "Por confirmar" };
export const stateLabels: Record<string, string> = {
  IN_STOCK: "Disponível", OUT_OF_STOCK: "Indisponível", UNKNOWN: "Por confirmar",
  BLOCKED: "Acesso limitado", LISTING_UNAVAILABLE: "Ficha indisponível", ERROR: "Falha de consulta",
};
export const visibleBranch = (branch: Branch) => ["AVAILABLE", "LOW", "DISPLAY"].includes(branch.status);
export function branchesOf(value: string | null): Branch[] {
  const result = branches.safeParse(parseJson(value));
  return result.success ? result.data : [];
}
export function parseJson(value: string | null): unknown {
  try { return value === null ? null : JSON.parse(value); } catch { return null; }
}
export const time = (at: number | null) => at == null ? "—" : dateFormat.format(at);
const dateFormat = new Intl.DateTimeFormat("pt-PT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Lisbon" });
const currencies = new Map(["EUR", "USD"].map(currency => [currency, new Intl.NumberFormat("pt-PT", { style: "currency", currency })]));
export const money = (cents: number | null, currency = "EUR") => cents === null ? "—" : currencies.get(currency)?.format(cents / 100) ?? "—";
export const distanceText = new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 1 });
export function distanceKm(a: Coordinates, b: Coordinates): number {
  const radians = Math.PI / 180;
  const h = Math.sin((a[0] - b[0]) * radians / 2) ** 2 + Math.cos(a[0] * radians) *
    Math.cos(b[0] * radians) * Math.sin((a[1] - b[1]) * radians / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export const productName = (state: Snapshot, item: Product) => [
  state.listings.find(listing => listing.id === item.id && listing.model === "general")?.title ?? state.productNames[item.id] ?? state.models[item.model],
  item.storage ? item.storage < 1000 ? item.storage + " GB" : item.storage / 1000 + " TB" : null,
  state.productBundles[item.id],
].filter(Boolean).join(" · ");
export const mapProduct = (state: Snapshot, item: Product) =>
  [item.model, item.storage, state.productNames[item.id], state.productBundles[item.id]].filter(Boolean).join(":");

export function useMonitor() {
  const [state, setState] = useState<Snapshot>();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    let active = true;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket;
    let revision: string | undefined;
    let attempts = 0;
    function connect() {
      socket = new WebSocket(new URL("/api/live", location.href).href.replace(/^http/, "ws"));
      socket.onmessage = event => {
        const parsed = snapshot.safeParse(parseJson(typeof event.data === "string" ? event.data : null));
        if (!active || !parsed.success) return;
        if (revision && parsed.data.dashboardRevision !== revision) {
          location.reload();
          return;
        }
        revision = parsed.data.dashboardRevision;
        attempts = 0;
        setState(parsed.data);
        setConnected(true);
      };
      socket.onclose = () => {
        if (!active) return;
        setConnected(false);
        reconnect = setTimeout(connect, Math.min(8000, 750 * 2 ** attempts++));
      };
      socket.onerror = () => socket.close();
    }
    connect();
    return () => { active = false; clearTimeout(reconnect); socket.close(); };
  }, []);
  return { state, connected };
}

export async function request<T>(path: string, token?: string, payload?: unknown): Promise<T> {
  const response = await fetch(path, payload === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json", "X-Monitor-Token": token ?? "" },
    body: JSON.stringify(payload),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? "Pedido falhou");
  return value as T;
}
export async function getHistory(productId: string, before?: number): Promise<HistoryRow[]> {
  const query = new URLSearchParams({ product: productId });
  if (before != null) query.set("before", String(before));
  return historyResult.parse(await request("/api/history?" + query)).rows;
}

const storageKey = (key: string) => "console-monitor:v1:" + key;
export function readLocal<T>(key: string, fallback: T): T {
  try { return (parseJson(localStorage.getItem(storageKey(key))) ?? fallback) as T; }
  catch { return fallback; }
}
export function writeLocal(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(storageKey(key));
    else localStorage.setItem(storageKey(key), JSON.stringify(value));
  } catch { /* The current selection still works when storage is disabled. */ }
}
export function useLocal<T>(key: string, fallback: T) {
  const [value, set] = useState(() => readLocal(key, fallback));
  return [value, (next: T) => { set(next); writeLocal(key, next); }] as const;
}
