import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ActivityEvent, RuntimeView } from "@reator-llm-local/shared";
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
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5 });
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
      "qwen3:8b carregado · 5,2 GB",
    ]);
    expect(diffRuntimes([loaded()], [runtime()]).map((e) => e.text)).toEqual([
      "qwen3:8b saiu da memória",
    ]);
  });

  it("tells a cancelled start and an interrupted load apart from normal events", () => {
    const starting = runtime({ state: "starting", pendingAction: { kind: "start" } });
    expect(diffRuntimes([starting], [runtime({ state: "stopped" })]).map((e) => e.text)).toEqual([
      "Ollama: inicialização cancelada",
    ]);
    expect(diffRuntimes([runtime()], [runtime({ state: "stopped" })]).map((e) => e.text)).toEqual([
      "Ollama desligado",
    ]);
    const loading = runtime({ pendingAction: { kind: "load", modelId: "qwen3:8b" } });
    expect(diffRuntimes([loading], [runtime()]).map((e) => [e.kind, e.text])).toEqual([
      ["unloaded", "carregamento de qwen3:8b interrompido"],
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
      [3, "qwen3:8b carregado · 5,2 GB"],
      [2, "Ollama ligado"],
    ]);
    expect(log.list()[0]!.at).toBe("2026-01-01T10:00:00.000Z");
    expect(seen).toHaveLength(3);
  });

  it("survives a restart through the file store, continuing the ids", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reator-llm-local-activity-"));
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
    await second.flush();
  });

  it("reads a file saved with a BOM (Notepad, PowerShell 5.1)", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reator-llm-local-activity-"));
    const file = path.join(dir, "activity.json");
    await writeFile(
      file,
      String.fromCharCode(0xfeff) +
        JSON.stringify({
          events: [{ id: 3, at: "x", kind: "running", runtimeId: "ollama", text: "ok" }],
          lastId: 3,
        }),
    );
    expect((await createFileActivityStore(file).load()).events.map((e) => e.text)).toEqual(["ok"]);
  });

  it("a missing or corrupt file starts empty; bad entries are skipped", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reator-llm-local-activity-"));
    const file = path.join(dir, "activity.json");
    expect(await createFileActivityStore(file).load()).toEqual({ events: [], lastId: 0 });
    await writeFile(file, "{not json");
    expect(await createFileActivityStore(file).load()).toEqual({ events: [], lastId: 0 });
    await writeFile(
      file,
      JSON.stringify({
        events: [
          { id: 1, at: "x", kind: "running", runtimeId: "ollama", text: "ok" },
          { id: "bad" },
        ],
      }),
    );
    expect((await createFileActivityStore(file).load()).events).toHaveLength(1);
  });

  it("records how long things took: start-up, load, time in memory and busy time", () => {
    let t = Date.parse("2026-01-01T10:00:00Z");
    const log = createActivityLog({ now: () => new Date(t) });
    const usage = (gpu: number) => [
      {
        runtimeId: "ollama",
        processes: 2,
        cpuPercent: 1,
        memoryBytes: 0,
        gpuPercent: gpu,
        vramBytes: 0,
      },
    ];
    log.observe([runtime({ state: "stopped" })]);
    log.observe([runtime({ state: "starting" })]);
    t += 30_000;
    log.observe([runtime()]);
    log.observe([runtime({ pendingAction: { kind: "load", modelId: "qwen3:8b" } })]);
    t += 8_000;
    log.observe([loaded()]);
    log.observeUsage(usage(0)); // first sample only sets the clock
    t += 2_000;
    log.observeUsage(usage(90)); // busy: +2 s
    t += 2_000;
    log.observeUsage(usage(1)); // idle
    t += 60_000;
    log.observeUsage(usage(95)); // gap too long (sleep): not counted
    t += 3_000;
    log.observeUsage(usage(95)); // busy: +3 s
    t += 5_000;
    log.observe([runtime()]);
    t += 1_000;
    log.observe([runtime({ state: "stopped", models: [] })]);

    const byKind = Object.fromEntries(log.list().map((e) => [e.kind, e]));
    expect(byKind.running).toMatchObject({ durationMs: 30_000 });
    expect(byKind.loaded).toMatchObject({
      modelId: "qwen3:8b",
      durationMs: 8_000,
      bytes: 5.6e9,
      model: { family: "qwen3", parameterSize: "8.2B", quantization: "Q4_K_M", kind: "chat" },
    });
    expect(byKind.unloaded).toMatchObject({
      modelId: "qwen3:8b",
      durationMs: 72_000,
      activeMs: 5_000,
    });
    expect(byKind.stopped).toMatchObject({ durationMs: 81_000 });

    log.clear();
    expect(log.list()).toEqual([]);
  });

  it("after a restart, open sessions resume from the saved history", async () => {
    const saved = [
      {
        id: 2,
        at: "2026-01-01T10:05:00.000Z",
        kind: "loaded" as const,
        runtimeId: "ollama",
        text: "x",
        modelId: "qwen3:8b",
      },
      {
        id: 1,
        at: "2026-01-01T10:00:00.000Z",
        kind: "running" as const,
        runtimeId: "ollama",
        text: "y",
      },
    ];
    let t = Date.parse("2026-01-01T11:00:00Z");
    const log = createActivityLog({
      now: () => new Date(t),
      store: { load: async () => ({ events: saved, lastId: 2 }), save: async () => {} },
    });
    await log.start();
    log.observe([loaded()]); // baseline after restart
    t += 60_000;
    log.observe([runtime({ state: "stopped", models: [] })]);
    const byKind = Object.fromEntries(log.list().map((e) => [e.kind, e]));
    expect(byKind.stopped!.durationMs).toBe(61 * 60_000);
  });

  it("ids keep growing after 'Limpar histórico' and a restart (no reuse)", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reator-llm-local-activity-"));
    const file = path.join(dir, "activity.json");
    const first = createActivityLog({ store: createFileActivityStore(file) });
    await first.start();
    first.observe([runtime({ state: "stopped" })]);
    first.observe([runtime()]);
    first.observe([runtime({ state: "stopped" })]);
    first.clear();
    await first.flush();
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ events: [], lastId: 2 });

    const second = createActivityLog({ store: createFileActivityStore(file) });
    await second.start();
    second.observe([runtime({ state: "stopped" })]);
    second.observe([runtime()]);
    expect(second.list().map((e) => e.id)).toEqual([3]);
    await second.flush();
  });

  it("reads files written before lastId existed", async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "reator-llm-local-activity-"));
    const file = path.join(dir, "activity.json");
    await writeFile(
      file,
      JSON.stringify({
        events: [{ id: 7, at: "x", kind: "running", runtimeId: "ollama", text: "ok" }],
      }),
    );
    expect((await createFileActivityStore(file).load()).lastId).toBe(7);
  });
});
