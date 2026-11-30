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
} from "../src/logic/present.ts";
import { formatRate, formatUptime, niceMax, perfResources } from "../src/logic/performance.ts";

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

describe("Desempenho (Task Manager view)", () => {
  const sample = (sec: number, cpu: number, ollamaCpu: number): Metrics => ({
    at: new Date(Date.UTC(2026, 0, 1, 0, 0, sec)).toISOString(),
    cpu: { percent: cpu, cores: 12, physicalCores: 6, name: "Ryzen", speedGhz: 3.5, baseGhz: 3.6 },
    system: { processes: 300, threads: 5000, handles: 170000, uptimeSeconds: 90061 },
    ram: {
      totalBytes: 16e9,
      usedBytes: 4e9,
      committedBytes: 8e9,
      commitLimitBytes: 20e9,
      cachedBytes: 2e9,
    },
    disk: { percent: 3, readBytesPerSec: 1000, writeBytesPerSec: 0 },
    network: { sendBytesPerSec: 1000, receiveBytesPerSec: 50_000 },
    gpu: {
      name: "GPU X",
      percent: 7,
      vramTotalBytes: 8e9,
      vramUsedBytes: 2e9,
      sharedUsedBytes: 1e8,
    },
    runtimes: [
      {
        runtimeId: "ollama",
        processes: 2,
        cpuPercent: ollamaCpu,
        memoryBytes: 1e9,
        gpuPercent: 40,
        vramBytes: 5e9,
      },
    ],
  });

  it("formats like Task Manager", () => {
    expect(formatUptime(90061)).toBe("1:01:01:01");
    expect(formatRate(50_000)).toBe("400 Kbps");
    expect(formatRate(1000)).toBe("8.0 Kbps");
    expect(niceMax(420_000, 1e5)).toBe(500_000);
    expect(niceMax(10, 1e5)).toBe(1e5);
  });

  it("lists machine resources then each installed runtime, graphs over the last 60 s", () => {
    const metrics = [sample(0, 50, 1), sample(70, 10, 2), sample(100, 30, 5)];
    const rs = perfResources(metrics, [
      runtime(),
      runtime({ id: "lmstudio", state: "not_installed" }),
    ]);
    expect(rs.map((r) => r.key)).toEqual(["cpu", "ram", "disk", "net", "gpu", "agent:ollama"]);
    const cpu = rs[0]!;
    expect(cpu.graph.series[0]!.points.map((p) => p.v)).toEqual([10, 30]); // sample at 0 s is out of the window
    expect(cpu.stats.find((s) => s.label === "Tempo ativo")!.value).toBe("1:01:01:01");
    expect(rs[1]!.bar!.parts.map((p) => [p.label, p.value])).toEqual([
      ["Em uso", 4e9],
      ["Em cache", 2e9],
      ["Livre", 10e9],
    ]);
    expect(rs[3]!.graph.maxLabel).toBe("500 Kbps");
    const agent = rs[5]!;
    expect(agent).toMatchObject({ group: "agent", name: "Ollama", summary: "5.0%  5.6 GB" });
    expect(agent.stats.find((s) => s.label === "VRAM")!.value).toBe("4.7 GB");
    expect(perfResources([], [])).toEqual([]);
  });

  it("useDashboard keeps the metrics history in order", () => {
    const f = fakeClient();
    const { result } = renderHook(() => useDashboard(f.client));
    act(() => {
      f.handlers.onMetrics?.(sample(1, 1, 0));
      f.handlers.onMetrics?.(sample(2, 2, 0));
    });
    expect(result.current.metrics.map((m) => m.cpu.percent)).toEqual([1, 2]);
  });
});
