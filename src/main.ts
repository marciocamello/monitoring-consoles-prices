import { once } from "node:events";
import { join } from "node:path";
import { config, errorText, log, prepareData, root, telegramConfig } from "./config.js";
import { Repository } from "./db.js";
import { Monitor } from "./monitor.js";
import { Notifications, toast } from "./notify.js";
import { localOrigin, serverFor } from "./api.js";
import { allProducts, stores } from "./catalog.js";

async function requestStop(): Promise<void> {
  const response = await fetch(localOrigin + "/api/state", { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error("Cannot reach the local monitor");
  const state = await response.json() as { csrf?: string };
  if (!state.csrf) throw new Error("Response does not identify the monitor");
  const stop = await fetch(localOrigin + "/api/stop", {
    method: "POST", headers: { origin: localOrigin, "x-monitor-token": state.csrf, "content-type": "application/json" },
    body: "{}", signal: AbortSignal.timeout(3000),
  });
  if (!stop.ok) throw new Error("Local monitor refused to shut down");
  log("info", "shutdown.requested");
}

async function main(): Promise<void> {
  const mode = process.argv[2];
  if (mode === "--stop") return requestStop();
  if (mode === "--test-toast") {
    const product = allProducts[0];
    if (!product) throw new Error("Catalog is empty");
    await toast("PS5 Stock Monitor Portugal", "Notificação de teste · Abrir página oficial", product.url, "test");
    log("info", "windows.toast.accepted");
    return;
  }
  if (mode && mode !== "--once") throw new Error("Supported options: --once, --stop, --test-toast");
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(root, ".browser");
  const { RetailReader } = await import("./retail.js");
  const telegram = telegramConfig();
  const storeTimeouts = new Map(stores.map(store => [store.id, config.storeTimeout(store.id)]));
  prepareData();
  const db = new Repository(join(config.dataDir, "monitor.sqlite"));
  const reader = new RetailReader();
  const notify = new Notifications(db, telegram);
  const monitor = new Monitor(db, reader, () => notify.channels(), () => notify.flush(), config.concurrency, config.timeout,
    undefined, id => storeTimeouts.get(id) ?? 120000);
  const server = serverFor(db, monitor, notify, () => { void shutdown().catch(fatal); });
  let shuttingDown: Promise<void> | undefined;
  let listening = false;
  let stopRequested = false;
  const requestShutdown = () => {
    stopRequested = true;
    if (listening) void shutdown().catch(fatal);
  };
  if (process.connected) {
    process.on("message", message => { if (message === "shutdown") requestShutdown(); });
    process.once("disconnect", requestShutdown);
  }
  function shutdown(): Promise<void> {
    shuttingDown ??= (async () => {
      const closed = new Promise<void>(resolve => server.close(() => resolve()));
      await monitor.stop();
      await reader.close();
      await notify.flush();
      await closed;
      db.close();
      log("info", "monitor.stopped");
      if (process.connected) process.disconnect?.();
    })();
    return shuttingDown;
  }
  try {
    server.listen(config.port, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    db.close();
    if (process.connected) process.disconnect?.();
    throw new Error("Could not bind " + localOrigin + ". Another monitor may already be running. " + errorText(error));
  }
  listening = true;
  if (stopRequested) return shutdown();
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"] as const) {
    process.on(signal, requestShutdown);
  }
  db.recoverDeliveries();
  log("info", "monitor.started", { url: localOrigin, mode: mode ?? "continuous" });
  if (mode === "--once") {
    monitor.manual();
    await monitor.idle();
    await shutdown();
  } else {
    await notify.flush();
    if (!shuttingDown) monitor.start();
  }
}
function fatal(error: unknown): void {
  log("error", "monitor.failure", { error: errorText(error) });
  process.exitCode = 1;
  if (process.connected) process.disconnect?.();
}
void main().catch(fatal);
