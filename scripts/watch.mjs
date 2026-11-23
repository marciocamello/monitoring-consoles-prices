import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { watch } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const main = new URL("../dist/src/main.js", import.meta.url);

if (process.argv.length > 2) {
  await import(main.href);
} else {
  watchMonitor();
}

function watchMonitor() {
  const compiler = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
  let worker;
  let queued;
  let rebuilding = false;
  let pending = false;
  let stopping = false;
  const watchers = [
    watch(new URL("../src/", import.meta.url), { recursive: true }, schedule),
    watch(root, (_event, name) => {
      if (name === ".env" || name === "tsconfig.json") schedule();
    }),
  ];
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) {
    process.on(signal, () => void stop());
  }
  for (const watcher of watchers) watcher.on("error", fail);
  void rebuild();

  function schedule() {
    if (stopping) return;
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
    try {
      const build = spawn(process.execPath, [compiler, "-p", "tsconfig.json", "--noEmitOnError"], {
        cwd: root, stdio: "inherit",
      });
      const [code] = await once(build, "exit");
      if (stopping) return;
      if (code === 0) {
        if (worker) console.log("Recarregando o monitor…");
        await stopWorker();
        if (!stopping) startWorker();
      } else {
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
