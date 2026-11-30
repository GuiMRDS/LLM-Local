import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ActivityEvent, RuntimeView } from "@llm-local/shared";
import { createActivityLog, createFileActivityStore, diffRuntimes } from "../src/activity.ts";

const runtime = (over: Partial<RuntimeView> = {}): RuntimeView => ({
  id: "ollama",
  displayName: "Ollama",
  state: "running",
  externallyStarted: false,
  installPath: null,
  error: null,
  pendingAction: null,
  models: [
    {
      id: "qwen3:8b",
      sizeBytes: 5e9,
      family: "qwen3",
      parameterSize: "8.2B",
      quantization: "Q4_K_M",
      kind: "chat",
      loaded: null,
    },
  ],
  ...over,
});
const loaded = () =>
  runtime({
    models: [
      {
        ...runtime().models[0]!,
        loaded: { totalBytes: 5.6e9, vramBytes: 5.6e9, ramBytes: 0, expiresAt: null },
      },
    ],
  });

describe("activity", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  it("diffRuntimes describes state changes, loads and unloads", () => {
    const stopped = runtime({ state: "stopped" });
    const starting = runtime({ state: "starting", pendingAction: { kind: "start" } });
    expect(diffRuntimes(null, [stopped])).toEqual([]);
    expect(diffRuntimes([stopped], [starting]).map((e) => e.text)).toEqual(["Ollama ligando"]);
    const loading = runtime({ pendingAction: { kind: "load", modelId: "qwen3:8b" } });
    expect(diffRuntimes([runtime()], [loading]).map((e) => e.kind)).toEqual(["loading"]);
    expect(diffRuntimes([loading], [loaded()]).map((e) => e.text)).toEqual([
      "qwen3:8b carregado · 5.2 GB",
    ]);
    expect(diffRuntimes([loaded()], [runtime()]).map((e) => e.text)).toEqual([
      "qwen3:8b saiu da memória",
    ]);
  });

  it("keeps events newest first, capped, and tells subscribers", () => {
    const log = createActivityLog({ max: 2, now: () => new Date("2026-01-01T10:00:00Z") });
    const seen: ActivityEvent[][] = [];
    log.subscribe((e) => seen.push(e));
    log.observe([runtime({ state: "stopped" })]); // first snapshot: nothing to compare
    log.observe([runtime({ state: "starting" })]);
    log.observe([runtime()]);
    log.observe([loaded()]);
    expect(log.list().map((e) => [e.id, e.text])).toEqual([
      [3, "qwen3:8b carregado · 5.2 GB"],
      [2, "Ollama ligado"],
    ]);
    expect(log.list()[0]!.at).toBe("2026-01-01T10:00:00.000Z");
    expect(seen).toHaveLength(3);
  });

  it("survives a restart through the file store, continuing the ids", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "llm-local-activity-"));
    const file = path.join(dir, "sub", "activity.json");

    const first = createActivityLog({ store: createFileActivityStore(file) });
    await first.start();
    first.observe([runtime({ state: "stopped" })]);
    first.observe([runtime()]);
    await first.flush();
    expect(JSON.parse(await readFile(file, "utf8")).events).toHaveLength(1);

    const second = createActivityLog({ store: createFileActivityStore(file) });
    await second.start();
    expect(second.list().map((e) => e.text)).toEqual(["Ollama ligado"]);
    second.observe([runtime()]);
    second.observe([runtime({ state: "stopped" })]);
    expect(second.list().map((e) => [e.id, e.text])).toEqual([
      [2, "Ollama desligado"],
      [1, "Ollama ligado"],
    ]);
  });

  it("a missing or corrupt file starts empty; bad entries are skipped", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "llm-local-activity-"));
    const file = path.join(dir, "activity.json");
    expect(await createFileActivityStore(file).load()).toEqual([]);
    await writeFile(file, "{not json");
    expect(await createFileActivityStore(file).load()).toEqual([]);
    await writeFile(
      file,
      JSON.stringify({
        events: [
          { id: 1, at: "x", kind: "running", runtimeId: "ollama", text: "ok" },
          { id: "bad" },
        ],
      }),
    );
    expect(await createFileActivityStore(file).load()).toHaveLength(1);
  });
});
