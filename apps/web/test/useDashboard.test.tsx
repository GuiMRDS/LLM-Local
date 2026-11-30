import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Action, Metrics, Notice, RuntimeView, Snapshot } from "@llm-local/shared";
import { DaemonError, type DaemonClient, type DaemonHandlers } from "../src/api/daemon-client.ts";
import { useDashboard } from "../src/hooks/useDashboard.ts";
import {
  modelControls,
  runtimeControls,
  formatBytes,
  memoryLabel,
  diffRuntimes,
  gaugeFraction,
  loadedBytes,
  usageTiles,
  agentUsage,
} from "../src/logic/present.ts";

function fakeClient() {
  let handlers: DaemonHandlers | null = null;
  const performed: Action[] = [];
  let failWith: DaemonError | null = null;
  const client: DaemonClient = {
    connect(h) {
      handlers = h;
      return () => (handlers = null);
    },
    async perform(a) {
      performed.push(a);
      if (failWith) throw failWith;
    },
  };
  return {
    client,
    performed,
    failNext: (e: DaemonError) => (failWith = e),
    get handlers() {
      return handlers!;
    },
  };
}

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

const snapshot = (r: RuntimeView): Snapshot => ({
  runtimes: [r],
  system: { totalRamBytes: 1, freeRamBytes: 1 },
  updatedAt: "now",
});

const notice = (id: string): Notice => ({
  id,
  level: "error",
  runtimeId: "ollama",
  message: `n${id}`,
  at: "now",
});

describe("useDashboard", () => {
  it("follows snapshots, connection and notices from the Daemon stream", () => {
    const f = fakeClient();
    const { result } = renderHook(() => useDashboard(f.client));
    expect(result.current.snapshot).toBeNull();
    act(() => {
      f.handlers.onConnectionChange(true);
      f.handlers.onSnapshot(snapshot(runtime()));
      f.handlers.onNotice(notice("1"));
      f.handlers.onNotice(notice("2"));
    });
    expect(result.current.connected).toBe(true);
    expect(result.current.snapshot?.runtimes[0]!.state).toBe("running");
    expect(result.current.notices.map((n) => n.id)).toEqual(["2", "1"]);
    act(() => result.current.dismissNotice("2"));
    expect(result.current.notices.map((n) => n.id)).toEqual(["1"]);
  });

  it("sends actions; refusals become local notices, failed actions don't duplicate the Daemon's notice", async () => {
    const f = fakeClient();
    const { result } = renderHook(() => useDashboard(f.client));
    await act(() => result.current.perform({ kind: "start", runtimeId: "ollama" }));
    expect(f.performed).toEqual([{ kind: "start", runtimeId: "ollama" }]);
    expect(result.current.notices).toEqual([]);

    f.failNext(new DaemonError("conflict", "Ollama já está executando outra ação"));
    await act(() => result.current.perform({ kind: "stop", runtimeId: "ollama" }));
    expect(result.current.notices[0]!.message).toContain("outra ação");

    f.failNext(new DaemonError("action_failed", "x"));
    await act(() => result.current.perform({ kind: "stop", runtimeId: "ollama" }));
    expect(result.current.notices).toHaveLength(1);
  });
});

describe("presentation rules", () => {
  it("runtime buttons follow state and pending actions", () => {
    expect(runtimeControls(runtime({ state: "stopped" }))).toMatchObject({
      canStart: true,
      canStop: false,
    });
    expect(runtimeControls(runtime({ state: "error" }))).toMatchObject({ canStart: true });
    expect(runtimeControls(runtime())).toMatchObject({ canStart: false, canStop: true });
    expect(runtimeControls(runtime({ pendingAction: { kind: "start" } }))).toMatchObject({
      canStart: false,
      canStop: false,
      busy: true,
    });
  });

  it("model buttons: load only when running and idle; pending shows on that model", () => {
    const r = runtime();
    const m = r.models[0]!;
    expect(modelControls(r, m)).toMatchObject({ canLoad: true, canUnload: false, pending: null });
    expect(modelControls(runtime({ state: "stopped" }), m).canLoad).toBe(false);
    const loading = runtime({ pendingAction: { kind: "load", modelId: "qwen3:8b" } });
    expect(modelControls(loading, m)).toMatchObject({ canLoad: false, pending: "loading" });
    const loaded = {
      ...m,
      loaded: { totalBytes: 5e9, vramBytes: 5e9, ramBytes: 0, expiresAt: null },
    };
    expect(modelControls(r, loaded)).toMatchObject({ loaded: true, canUnload: true });
    expect(memoryLabel(loaded)).toBe("4.7 GB VRAM · 0 B RAM");
  });

  it("formats bytes", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(274302450)).toBe("262 MB");
    expect(formatBytes(5225388164)).toBe("4.9 GB");
  });
});

describe("session events", () => {
  it("diffRuntimes describes state changes, loads and unloads", () => {
    const before = runtime({ state: "stopped" });
    const starting = runtime({ state: "starting", pendingAction: { kind: "start" } });
    expect(diffRuntimes(null, [before])).toEqual([]);
    expect(diffRuntimes([before], [starting]).map((e) => e.text)).toEqual(["Ollama ligando"]);
    const on = runtime();
    const loading = runtime({ pendingAction: { kind: "load", modelId: "qwen3:8b" } });
    expect(diffRuntimes([on], [loading]).map((e) => e.kind)).toEqual(["loading"]);
    const loaded = runtime({
      models: [
        {
          ...on.models[0]!,
          loaded: { totalBytes: 5.6e9, vramBytes: 5.6e9, ramBytes: 0, expiresAt: null },
        },
      ],
    });
    expect(diffRuntimes([loading], [loaded]).map((e) => e.text)).toEqual([
      "qwen3:8b carregado · 5.2 GB",
    ]);
    expect(diffRuntimes([loaded], [on]).map((e) => e.kind)).toEqual(["unloaded"]);
  });

  it("useDashboard turns consecutive snapshots into timed events, newest first", () => {
    const f = fakeClient();
    const { result } = renderHook(() => useDashboard(f.client));
    act(() => {
      f.handlers.onSnapshot(snapshot(runtime({ state: "stopped" })));
      f.handlers.onSnapshot(
        snapshot(runtime({ state: "starting", pendingAction: { kind: "start" } })),
      );
      f.handlers.onSnapshot(snapshot(runtime()));
    });
    expect(result.current.events.map((e) => e.text)).toEqual(["Ollama ligado", "Ollama ligando"]);
    expect(result.current.events[0]!.at).toBeInstanceOf(Date);
  });

  it("gaugeFraction is the share of RAM held by the runtime's models", () => {
    const r = runtime({
      models: [
        {
          ...runtime().models[0]!,
          loaded: { totalBytes: 4e9, vramBytes: 4e9, ramBytes: 0, expiresAt: null },
        },
      ],
    });
    expect(loadedBytes(r)).toBe(4e9);
    expect(gaugeFraction(r, 16e9)).toBe(0.25);
    expect(gaugeFraction(r, 0)).toBe(0);
  });
});

describe("real-time usage", () => {
  const sample = (cpu: number, ollamaCpu: number): Metrics => ({
    at: "2026-01-01T00:00:00Z",
    cpu: { percent: cpu, cores: 12 },
    ram: { totalBytes: 16e9, usedBytes: 4e9 },
    gpu: { name: "GPU X", percent: null, vramTotalBytes: 8e9, vramUsedBytes: 2e9 },
    runtimes: [{ runtimeId: "ollama", processes: 2, cpuPercent: ollamaCpu, memoryBytes: 1e9 }],
  });

  it("usageTiles shows the latest reading and keeps gaps as null", () => {
    const tiles = usageTiles([sample(10, 1), sample(30, 5)]);
    expect(tiles.map((t) => [t.key, t.percent])).toEqual([
      ["cpu", 30],
      ["ram", 25],
      ["gpu", null],
      ["vram", 25],
    ]);
    expect(tiles[0]!.history).toEqual([10, 30]);
    expect(tiles[2]!.history).toEqual([null, null]);
    expect(usageTiles([])).toEqual([]);
  });

  it("agentUsage joins each installed runtime with its processes", () => {
    const [a] = agentUsage([runtime()], [sample(10, 1), sample(30, 5)]);
    expect(a).toMatchObject({ cpuPercent: 5, memoryBytes: 1e9, processes: 2, cpuHistory: [1, 5] });
    expect(agentUsage([runtime({ state: "not_installed" })], [])).toEqual([]);
  });

  it("useDashboard keeps the metrics history in order", () => {
    const f = fakeClient();
    const { result } = renderHook(() => useDashboard(f.client));
    act(() => {
      f.handlers.onMetrics?.(sample(1, 0));
      f.handlers.onMetrics?.(sample(2, 0));
    });
    expect(result.current.metrics.map((m) => m.cpu.percent)).toEqual([1, 2]);
  });
});
