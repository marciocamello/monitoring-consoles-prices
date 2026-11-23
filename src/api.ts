import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { allProducts, bundles, models, priceCurrency, stores, supportsPickup, type Model } from "./catalog.js";
import { config, errorText, log, root } from "./config.js";
import type { Repository } from "./db.js";
import type { Monitor } from "./monitor.js";
import type { Notifications } from "./notify.js";
import { radioCatalogUrl } from "./radio.js";

const host = "127.0.0.1:" + config.port;
const origin = "http://" + host;
const modelIds = Object.keys(models) as Model[];
const asset = (file: string, type: string) => ({ type, path: join(root, file) });

class BadRequest extends Error {}
async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") throw new BadRequest("Expected application/json");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 8192) {
      request.resume();
      throw new BadRequest("Request too large");
    }
    chunks.push(chunk);
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data as Record<string, unknown>;
  } catch { throw new BadRequest("Invalid JSON object"); }
}
function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(value));
}
function whole(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}
export function serverFor(db: Repository, monitor: Monitor, notify: Notifications, stop: () => void) {
  const token = randomBytes(32).toString("hex");
  const assets = new Map([
    ["/", asset("public/index.html", "text/html; charset=utf-8")],
    ["/app.js", asset("public/app.js", "text/javascript; charset=utf-8")],
    ["/app.css", asset("public/app.css", "text/css; charset=utf-8")],
    ["/stock-map.js", asset("public/stock-map.js", "text/javascript; charset=utf-8")],
    ["/vendor/leaflet.js", asset("node_modules/leaflet/dist/leaflet.js", "text/javascript; charset=utf-8")],
    ["/vendor/leaflet.css", asset("node_modules/leaflet/dist/leaflet.css", "text/css; charset=utf-8")],
  ]);
  const dashboardFiles = [...assets].filter(([route]) => !route.startsWith("/vendor/")).map(([, file]) => file.path);
  function dashboardRevision(): string | null {
    try {
      return dashboardFiles.map(path => {
        const info = statSync(path, { bigint: true });
        return [info.mtimeNs, info.size].join(":");
      }).join("/");
    } catch {
      return null;
    }
  }
  const server = createServer({ requestTimeout: 10000, headersTimeout: 7000, maxHeaderSize: 8192 }, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https://tile.openstreetmap.org; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    void handle(req, res).catch(error => {
      if (error instanceof BadRequest) json(res, 400, { error: error.message });
      else {
        log("error", "api.error", { error: errorText(error) });
        if (!res.headersSent) json(res, 500, { error: "Erro interno" });
        else res.end();
      }
    });
  });
  server.setTimeout(10000, socket => socket.destroy());

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.socket.remoteAddress !== "127.0.0.1" || req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== origin) || req.headers["sec-fetch-site"] === "cross-site") {
      return json(res, 403, { error: "Loopback origin required" });
    }
    const url = new URL(req.url ?? "/", origin);
    if (url.origin !== origin) return json(res, 400, { error: "Invalid request URL" });
    const path = url.pathname;
    if (req.method === "GET") {
      const file = assets.get(path);
      if (file) {
        if (path === "/") res.setHeader("Referrer-Policy", "strict-origin");
        const content = readFileSync(file.path);
        res.writeHead(200, { "Content-Type": file.type }).end(content);
        return;
      }
      if (path === "/api/state") return json(res, 200, { ...db.summary(), dashboardRevision: dashboardRevision(),
        monitor: monitor.state(), telegramConfigured: notify.telegramConfigured,
        models, pickupRetailers: stores.filter(store => supportsPickup(store.id)).map(store => store.id),
        productBundles: Object.fromEntries(allProducts.flatMap(product =>
          product.bundle ? [[product.id, bundles[product.bundle]]] : [])),
        productNames: Object.fromEntries(allProducts.flatMap(product => product.name ? [[product.id, product.name]] : [])),
        markets: Object.fromEntries(stores.map(store => [store.id, { code: store.market, currency: priceCurrency(store.market) }])),
        catalogLinks: { radio: radioCatalogUrl }, csrf: token });
      if (path === "/api/history") {
        const productId = url.searchParams.get("product");
        const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
        if (!productId || !allProducts.some(product => product.id === productId) || !whole(before, 1, Number.MAX_SAFE_INTEGER)) {
          throw new BadRequest("Invalid history query");
        }
        return json(res, 200, { rows: db.history(productId, before) });
      }
      return json(res, 404, { error: "Rota desconhecida" });
    }
    if (req.method !== "POST") return json(res, 405, { error: "Método não permitido" });
    const candidate = req.headers["x-monitor-token"];
    if (req.headers.origin !== origin || typeof candidate !== "string" || !/^[0-9a-f]{64}$/.test(candidate) ||
        !timingSafeEqual(Buffer.from(candidate), Buffer.from(token))) return json(res, 403, { error: "Invalid request token" });
    const input = await body(req);
    if (path === "/api/check") {
      if (input.store !== undefined && !stores.some(store => store.id === input.store)) throw new BadRequest("Invalid store");
      return json(res, 202, { accepted: monitor.manual(typeof input.store === "string" ? input.store : undefined) });
    }
    if (path === "/api/store") {
      const store = stores.find(entry => entry.id === input.id);
      if (!store || typeof input.enabled !== "boolean" || !whole(input.minutes, 10, 1440)) throw new BadRequest("Use a valid store and interval from 10 to 1440 minutes");
      db.shopSettings(store.id, input.enabled, input.minutes);
      monitor.tick();
      return json(res, 200, { updated: true });
    }
    if (path === "/api/preferences") {
      const thresholds = input.thresholds as Record<string, unknown> | undefined;
      if (typeof input.notifications !== "boolean" || typeof input.windows !== "boolean" || typeof input.telegram !== "boolean" ||
          !thresholds || !modelIds.every(model => thresholds[model] === null || whole(thresholds[model], 1, 1000000))) {
        throw new BadRequest("Invalid notification preferences");
      }
      db.savePreferences({ notifications: input.notifications, windows: input.windows, telegram: input.telegram,
        thresholds: Object.fromEntries(modelIds.map(model => [model, thresholds[model]])) as Record<Model, number | null> });
      return json(res, 200, { updated: true });
    }
    if (path === "/api/stop") {
      json(res, 202, { stopping: true });
      setImmediate(stop);
      return;
    }
    return json(res, 404, { error: "Rota desconhecida" });
  }
  return server;
}
export const localOrigin = origin;
