import { randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { join } from "node:path";
import { statSync } from "node:fs";
import { allProducts, bundles, models, priceCurrency, stores, supportsPickup } from "./catalog.js";
import { config, errorText, log, root } from "./config.js";
import type { Repository } from "./db.js";
import type { Monitor } from "./monitor.js";
import type { Notifications } from "./notify.js";
import { radioCatalogUrl } from "./radio.js";
import { checkInput, historyInput, preferencesInput, storeInput } from "./api-schemas.js";
import { campaignInput, campaignState } from "./campaign.js";
import { extensionObserveInput, extensionPreviewInput, listingEditInput, listingInput, listingSettingsInput, previewInput, searchInput, watchCandidateInput, watchInput, type Discovery } from "./discovery.js";
import { aiSettings, type LocalAi } from "./local-ai.js";

export const localOrigin = "http://127.0.0.1:" + config.port;
const ui = join(root, "dist", "ui");
const stateTopic = "monitor";
const securityHeaders = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https://tile.openstreetmap.org; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Referrer-Policy": "strict-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Frame-Options": "DENY",
};
const json = (status: number, value: unknown, extraHeaders?: Record<string, string>) =>
  Response.json(value, { status, headers: { ...securityHeaders, ...extraHeaders } });

function extensionOrigin(from: string | null): string | null {
  return from && /^(?:chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(from) ? from : null;
}

function extensionCors(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, x-extension-token",
    Vary: "Origin",
  };
}

function validSecret(candidate: string | null, expected: string): boolean {
  return Boolean(candidate && /^[0-9a-f]{64}$/.test(candidate) &&
    timingSafeEqual(Buffer.from(candidate), Buffer.from(expected)));
}

function privateAddress(ip: string): boolean {
  return isIP(ip) === 4 && /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip);
}
function ownOrigin(request: Request, ip: string): string | null {
  const loopback = ip === "127.0.0.1";
  if (!loopback && (!config.lan || !privateAddress(ip))) return null;
  const host = request.headers.get("host")?.toLowerCase();
  if (loopback && (host === "127.0.0.1:" + config.port || host === "localhost:" + config.port)) return "http://" + host;
  const address = host?.slice(0, -(String(config.port).length + 1));
  return config.lan && host?.endsWith(":" + config.port) && address && privateAddress(address) ? "http://" + host : null;
}

export function serverFor(db: Repository, monitor: Monitor, notify: Notifications, stop: () => void, discovery: Discovery, ai: LocalAi) {
  const token = randomBytes(32).toString("hex");
  let timer: ReturnType<typeof setTimeout> | undefined;
  function snapshot(includeSecrets = true) {
    const campaign = campaignState(db.campaign());
    return { ...db.summary(campaign.active), campaign, ai: ai.state(), rules: db.rules().slice(0, 30),
      dashboardRevision: statSync(join(ui, "index.html")).mtimeMs.toString(),
      monitor: monitor.state(), telegramConfigured: notify.telegramConfigured,
      models, pickupRetailers: stores.filter(store => supportsPickup(store.id)).map(store => store.id),
      productBundles: Object.fromEntries(allProducts.flatMap(product => product.bundle ? [[product.id, bundles[product.bundle]]] : [])),
      productNames: Object.fromEntries(allProducts.flatMap(product => product.name ? [[product.id, product.name]] : [])),
      markets: Object.fromEntries(stores.map(store => [store.id, { code: store.market, currency: priceCurrency(store.market) }])),
      catalogLinks: { radio: radioCatalogUrl }, googleSearchConfigured: discovery.googleConfigured,
      ...(includeSecrets ? { csrf: token, extensionToken: db.extensionToken() } : {}) };
  }

  const server = Bun.serve({
    hostname: config.lan ? "0.0.0.0" : "127.0.0.1",
    port: config.port,
    maxRequestBodySize: 3 * 1024 * 1024,
    development: false,
    websocket: {
      idleTimeout: 60,
      sendPings: true,
      maxPayloadLength: 1024,
      open(socket) {
        socket.subscribe(stateTopic);
        socket.send(JSON.stringify(snapshot()));
      },
      message(socket) { socket.close(1008, "Read-only stream"); },
    },
    async fetch(request, runtime) {
      try {
        const ip = runtime.requestIP(request)?.address ?? "";
        const origin = ownOrigin(request, ip);
        const from = request.headers.get("origin");
        const url = new URL(request.url);
        const path = url.pathname;
        const loopback = ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
        const extOrigin = extensionOrigin(from);
        if (path.startsWith("/api/extension/") && path !== "/api/extension/token/rotate") {
          if (!loopback || (from !== null && !extOrigin)) return json(403, { error: "Origem de extensão não permitida" });
          const cors = extOrigin ? extensionCors(extOrigin) : undefined;
          if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...securityHeaders, ...cors } });
          if (!validSecret(request.headers.get("x-extension-token"), db.extensionToken())) {
            return json(403, { error: "Token da extensão inválido" }, cors);
          }
          if (path === "/api/extension/state" && request.method === "GET") return json(200, snapshot(false), cors);
          if (request.method !== "POST") return json(405, { error: "Método não permitido" }, cors);
          if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
            return json(400, { error: "Esperado application/json" }, cors);
          }
          const payload: unknown = await request.json().catch(() => null);
          try {
            if (path === "/api/extension/preview") {
              return json(200, discovery.previewHtml(extensionPreviewInput.parse(payload)), cors);
            }
            if (path === "/api/extension/add") {
              const input = listingInput.parse(payload);
              const id = discovery.add(input.token, input.threshold, input.watchId);
              publish();
              return json(201, { id, scheduled: monitor.manual() }, cors);
            }
            if (path === "/api/extension/observe") {
              const result = discovery.observeHtml(extensionObserveInput.parse(payload), () => notify.channels());
              if (result.matched) {
                await notify.flush();
                publish();
              }
              return json(200, result, cors);
            }
            if (path === "/api/extension/check") {
              const input = checkInput.safeParse(payload ?? {});
              return input.success ? json(202, { accepted: monitor.manual(input.data.store) }, cors) : json(400, { error: "Loja inválida" }, cors);
            }
            return json(404, { error: "Rota desconhecida" }, cors);
          } catch (error) {
            return json(400, { error: errorText(error) }, cors);
          }
        }
        if (!origin || (from && origin !== from) || request.headers.get("sec-fetch-site") === "cross-site") {
          return json(403, { error: "Origem não permitida" });
        }
        if (path === "/api/live" && request.method === "GET") {
          if (from !== origin || !runtime.upgrade(request, { data: undefined })) return json(403, { error: "WebSocket não autorizado" });
          return;
        }
        if (request.method === "GET") {
          if (path === "/api/state") return json(200, snapshot());
          if (path === "/api/history") {
            const input = historyInput.safeParse({ product: url.searchParams.get("product"), before: url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER });
            return input.success ? json(200, { rows: db.history(input.data.product, input.data.before) }) : json(400, { error: "Consulta de histórico inválida" });
          }
          if (path === "/" || /^\/[\w-]+\.(?:js|css|svg|png|woff2?)$/.test(path)) {
            const file = Bun.file(join(ui, path === "/" ? "index.html" : path.slice(1)));
            if (await file.exists()) return new Response(file, { headers: { ...securityHeaders, "Content-Type": file.type } });
          }
          return json(404, { error: "Rota desconhecida" });
        }
        if (request.method !== "POST") return json(405, { error: "Método não permitido" });
        const candidate = request.headers.get("x-monitor-token");
        if (from !== origin || !validSecret(candidate, token)) return json(403, { error: "Pedido não autorizado" });
        if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json(400, { error: "Esperado application/json" });
        const rawBody = await request.text().catch(() => "");
        if (Buffer.byteLength(rawBody) > 8192) return json(413, { error: "Pedido demasiado grande" });
        const payload: unknown = (() => { try { return JSON.parse(rawBody); } catch { return null; } })();
        if (path === "/api/extension/token/rotate") {
          const next = db.rotateExtensionToken();
          publish();
          return json(200, { extensionToken: next });
        }
        if (path === "/api/campaign") {
          const input = campaignInput.safeParse(payload);
          if (!input.success) return json(400, { error: "Define um período válido ou deixa ambas as datas vazias." });
          db.saveSetting("campaign", input.data);
          publish();
          return json(200, { updated: true });
        }
        if (path === "/api/ai") {
          const input = aiSettings.safeParse(payload);
          if (!input.success) return json(400, { error: "Configuração de IA inválida." });
          db.saveSetting("ai", input.data);
          publish();
          return json(200, { updated: true });
        }
        if (path === "/api/ai/test") {
          if (ai.settings.provider === "off") return json(400, { error: "Guarda primeiro um fornecedor de IA local." });
          const ready = await ai.probe();
          publish();
          return ready ? json(200, ai.state()) : json(503, { error: "O modelo não respondeu. Confirma o servidor, o modelo e se há uma inferência em curso." });
        }
        if (path === "/api/catalog/search" || path === "/api/catalog/preview" || path === "/api/catalog/add" ||
          path === "/api/catalog/edit" || path === "/api/catalog/settings" || path === "/api/catalog/watch" ||
          path === "/api/catalog/watch/candidate") {
          try {
            if (path === "/api/catalog/search") {
              const input = searchInput.parse(payload);
              return json(200, await discovery.search(input.query, input.external, input.google));
            }
            if (path === "/api/catalog/preview") return json(200, await discovery.preview(previewInput.parse(payload)));
            if (path === "/api/catalog/watch/candidate") {
              discovery.saveCandidate(watchCandidateInput.parse(payload));
              return json(201, { saved: true });
            }
            if (path === "/api/catalog/edit") {
              await discovery.edit(listingEditInput.parse(payload));
              return json(200, { updated: true });
            }
            if (path === "/api/catalog/watch") {
              const { id, threshold, ...details } = watchInput.parse(payload);
              if (id && !db.updateWatch(id, details)) return json(404, { error: "Produto desconhecido." });
              const watchId = id ?? db.addWatch(details, threshold);
              return json(id ? 200 : 201, { id: watchId, scheduled: monitor.manual() });
            }
            if (path === "/api/catalog/add") {
              const input = listingInput.parse(payload);
              const id = discovery.add(input.token, input.threshold, input.watchId);
              return json(201, { id, scheduled: monitor.manual() });
            }
            const input = listingSettingsInput.parse(payload);
            return db.watchSettings(input.id, input.active, input.threshold) || db.listingSettings(input.id, input.active, input.threshold)
              ? json(200, { updated: true }) : json(404, { error: "Produto desconhecido." });
          } catch (error) {
            return json(400, { error: errorText(error) });
          } finally { publish(); }
        }
        if (path === "/api/check") {
          const input = checkInput.safeParse(payload);
          return input.success ? json(202, { accepted: monitor.manual(input.data.store) }) : json(400, { error: "Loja inválida" });
        }
        if (path === "/api/store") {
          const input = storeInput.safeParse(payload);
          if (!input.success) return json(400, { error: "Escolhe uma loja e um intervalo entre 10 e 1440 minutos" });
          db.shopSettings(input.data.id, input.data.enabled, input.data.minutes);
          monitor.tick();
          publish();
          return json(200, { updated: true });
        }
        if (path === "/api/preferences") {
          const input = preferencesInput.safeParse(payload);
          if (!input.success) return json(400, { error: "Preferências inválidas" });
          db.savePreferences(input.data);
          publish();
          return json(200, { updated: true });
        }
        if (path === "/api/stop" && ip === "127.0.0.1") {
          setImmediate(stop);
          return json(202, { stopping: true });
        }
        return json(404, { error: "Rota desconhecida" });
      } catch (error) {
        log("error", "api.error", { error: errorText(error) });
        return json(500, { error: "Erro interno" });
      }
    },
  });
  function publish() {
    timer ??= setTimeout(() => {
      timer = undefined;
      if (server.subscriberCount(stateTopic)) server.publish(stateTopic, JSON.stringify(snapshot()));
    }, 100);
  }
  const unsubscribe = monitor.subscribe(publish);
  let phase = JSON.stringify(campaignState(db.campaign()));
  const campaignClock = setInterval(() => {
    const current = JSON.stringify(campaignState(db.campaign()));
    if (current !== phase) { phase = current; publish(); }
  }, 15000);
  return {
    publish,
    async close() {
      unsubscribe();
      clearTimeout(timer);
      clearInterval(campaignClock);
      await server.stop(true);
    },
  };
}
