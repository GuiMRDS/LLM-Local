import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createActivityLog,
  createFileActivityStore,
  createFileModelCache,
  createMetricsMonitor,
  createNodeMetricsSource,
  createWindowsMetricsSource,
  createNodeCommandRunner,
  createSupervisor,
  LmStudioProvider,
  OllamaProvider,
} from "@llm-local/core";
import { APP_ID, DEFAULT_PORT } from "@llm-local/shared";
import { buildServer } from "./server.ts";

const VERSION = "0.1.0";
const HOST = "127.0.0.1";
const port = Number(process.env.LLM_LOCAL_PORT ?? DEFAULT_PORT);
const home = os.homedir();
const localAppData = process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");

/** Known install locations first, then every PATH entry. */
function candidates(known: string[], exe: string): string[] {
  const fromPath = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, exe));
  return [...new Set([...known, ...fromPath].map((p) => path.resolve(p)))];
}

const ollamaExes = candidates(
  [path.join(localAppData, "Programs", "Ollama", "ollama.exe")],
  "ollama.exe",
);
const lmsExes = candidates([path.join(home, ".lmstudio", "bin", "lms.exe")], "lms.exe");

// The fixed set of executables the Daemon may ever run or kill.
const runner = createNodeCommandRunner([
  ...ollamaExes,
  ...ollamaExes.map((p) => path.join(path.dirname(p), "ollama app.exe")),
  ...lmsExes,
]);

// Windows gets GPU/VRAM and per-process numbers; elsewhere only CPU and RAM.
const metrics = createMetricsMonitor({
  source: process.platform === "win32" ? createWindowsMetricsSource() : createNodeMetricsSource(),
  runtimeIds: ["ollama", "lmstudio"],
});

// What changed in the Runtimes, kept across restarts (newest 200).
const activity = createActivityLog({
  store: createFileActivityStore(path.join(localAppData, "llm-local", "activity.json")),
});

const supervisor = createSupervisor({
  providers: [
    new OllamaProvider({
      exeCandidates: ollamaExes,
      modelsDir: process.env.OLLAMA_MODELS ?? path.join(home, ".ollama", "models"),
      runner,
    }),
    new LmStudioProvider({
      lmsCandidates: lmsExes,
      modelsDir: path.join(home, ".lmstudio", "models"),
      runner,
    }),
  ],
  modelCache: createFileModelCache(path.join(localAppData, "llm-local", "cache.json")),
});

// src/main.ts (tsx) and dist/daemon.mjs (bundle) sit at the same depth under apps/daemon.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = process.env.LLM_LOCAL_WEB_DIR ?? path.resolve(here, "..", "..", "web", "dist");

async function alreadyRunning(): Promise<boolean> {
  try {
    const res = await fetch(`http://${HOST}:${port}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    const body = (await res.json()) as { app?: unknown } | null;
    return body?.app === APP_ID;
  } catch {
    return false;
  }
}

async function main() {
  const app = await buildServer({ supervisor, metrics, activity, webDir, port, version: VERSION });
  try {
    await app.listen({ host: HOST, port });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      if (await alreadyRunning()) {
        console.log(`llm-local já está rodando em http://${HOST}:${port}`);
        process.exit(0);
      }
      console.error(
        `A porta ${port} está ocupada por outro programa. Libere-a ou defina LLM_LOCAL_PORT.`,
      );
      process.exit(1);
    }
    throw err;
  }
  await activity.start();
  await supervisor.start();
  // Baseline after detection, so a restart doesn't log "ligado" for what was already on.
  activity.observe(supervisor.getSnapshot().runtimes);
  supervisor.subscribe((e) => {
    if (e.type === "snapshot") activity.observe(e.snapshot.runtimes);
  });
  // Busy time per loaded model comes from the Runtime processes' GPU/CPU.
  metrics.subscribe((m) => activity.observeUsage(m.runtimes));
  metrics.start();
  console.log(`llm-local ouvindo em http://${HOST}:${port}`);
  if (!existsSync(webDir)) console.log(`(UI não encontrada em ${webDir}; rode npm run build)`);

  const shutdown = async () => {
    // Runtimes keep running: the Daemon going away is not "stop".
    metrics.stop();
    await supervisor.dispose();
    await activity.flush();
    await app.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
