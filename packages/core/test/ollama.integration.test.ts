import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OllamaProvider } from "../src/adapters/ollama.ts";
import { createNodeCommandRunner } from "../src/command-runner.ts";

// Real Ollama on this machine: starts it, loads/unloads the smallest model, stops it.
// Run with `npm run test:integration`. Requires Ollama to be stopped beforehand.
const enabled = process.env.INTEGRATION === "1";
const exe = path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe");

describe.skipIf(!enabled)("OllamaProvider (real Ollama)", () => {
  it("start → list → load → unload → stop", async () => {
    const provider = new OllamaProvider({
      exeCandidates: [exe],
      modelsDir: process.env.OLLAMA_MODELS ?? path.join(os.homedir(), ".ollama", "models"),
      runner: createNodeCommandRunner([exe, path.join(path.dirname(exe), "ollama app.exe")]),
    });
    expect((await provider.detect()).installed).toBe(true);
    expect((await provider.status()).running).toBe(false);

    await provider.start();
    const status = await provider.status();
    expect(status).toMatchObject({ running: true, externallyStarted: false });

    const models = await provider.listModels();
    expect(models.length).toBeGreaterThan(0);
    const smallest = [...models].sort((a, b) => (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0))[0]!;

    await provider.load(smallest.id);
    const loaded = (await provider.status()).instances.find((i) => i.modelId === smallest.id);
    expect(loaded).toBeDefined();
    expect(loaded!.expiresAt).toBeNull();

    await provider.unload(smallest.id);
    // Ollama frees the runner asynchronously after answering.
    for (let i = 0; i < 20 && (await provider.status()).instances.length > 0; i++) {
      await new Promise((r) => setTimeout(r, 250));
    }
    expect((await provider.status()).instances).toEqual([]);

    await provider.stop();
    expect((await provider.status()).running).toBe(false);
  });
});
