import "./require-bun.mjs";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { watch } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const main = new URL("../src/main.ts", import.meta.url);

if (process.argv.length > 2) {
  await import(main.href);
} else {
  watchMonitor();
}

function watchMonitor() {
  let worker;
  let queued;
  let rebuilding = false;
  let pending = false;
  let stopping = false;
  let restartRequired = true;
  const watchers = [
    watch(new URL("../src/", import.meta.url), { recursive: true }, () => schedule(true)),
    watch(new URL("../web/", import.meta.url), { recursive: true }, () => schedule(false)),
    watch(new URL("../public/", import.meta.url), { recursive: true }, () => schedule(false)),
    watch(root, (_event, name) => {
      if (name === ".env" || name === ".env.local" || name === "tsconfig.json") schedule(true);
    }),
  ];
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) {
    process.on(signal, () => void stop());
  }
  for (const watcher of watchers) watcher.on("error", fail);
  void rebuild();

  function schedule(restart = false) {
    if (stopping) return;
    restartRequired ||= restart;
    clearTimeout(queued);
    queued = setTimeout(() => void rebuild(), 250);
  }

  async function stopWorker() {
    const child = worker;
    worker = undefined;
    if (!child) return;
    const exited = once(child, "exit");
    if (child.connected) child.send("shutdown", () => {});
    await exited;
  }

  async function stop() {
    if (stopping) return;
    stopping = true;
    clearTimeout(queued);
    for (const watcher of watchers) watcher.close();
    await stopWorker();
  }

  function fail(error) {
    console.error(error);
    process.exitCode = 1;
    void stop();
  }

  function startWorker() {
    const child = fork(main, [], { cwd: root, stdio: "inherit" });
    worker = child;
    child.once("error", error => {
      if (worker === child) worker = undefined;
      fail(error);
    });
    child.once("exit", code => {
      if (worker !== child) return;
      worker = undefined;
      if (!code) void stop();
      else fail(new Error("Monitor exited with code " + code));
    });
  }

  async function rebuild() {
    if (stopping) return;
    if (rebuilding) {
      pending = true;
      return;
    }
    rebuilding = true;
    const restart = restartRequired;
    restartRequired = false;
    try {
      const build = spawn(process.execPath, ["run", "build"], {
        cwd: root, stdio: "inherit",
      });
      const [code] = await once(build, "exit");
      if (stopping) return;
      if (code === 0) {
        if (worker && !restart) worker.send("dashboard", () => {});
        else {
          if (worker) console.log("A reiniciar o monitor…");
          await stopWorker();
          if (!stopping) startWorker();
        }
      } else {
        restartRequired ||= restart;
        console.error("Build falhou. À espera da próxima alteração.");
      }
    } catch (error) {
      fail(error);
    } finally {
      rebuilding = false;
      if (pending) {
        pending = false;
        schedule();
      }
    }
  }
}
