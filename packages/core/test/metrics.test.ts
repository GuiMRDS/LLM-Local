import { describe, expect, it } from "vitest";
import type { Metrics } from "@reator-llm-local/shared";
import {
  assignRuntimes,
  countLogicalCores,
  createMetricsMonitor,
  emptySample,
  parseWindowsLine,
  readNodeCpu,
  runtimeOfProcess,
  type MetricsSource,
  type RawSample,
} from "../src/metrics.ts";

function fakeSource() {
  let emit: ((s: RawSample) => void) | null = null;
  const source: MetricsSource = { start: (cb) => (emit = cb), stop: () => (emit = null) };
  return { source, push: (s: RawSample) => emit?.(s) };
}

describe("metrics", () => {
  it("maps process names to runtimes", () => {
    expect(runtimeOfProcess("ollama")).toBe("ollama");
    expect(runtimeOfProcess("ollama#2")).toBe("ollama");
    expect(runtimeOfProcess("ollama app")).toBe("ollama");
    expect(runtimeOfProcess("LM Studio")).toBe("lmstudio");
    expect(runtimeOfProcess("lms")).toBe("lmstudio");
    expect(runtimeOfProcess("llmster")).toBe("lmstudio");
    expect(runtimeOfProcess("llama-server")).toBe("llamacpp");
    expect(runtimeOfProcess("chrome")).toBeNull();
  });

  it("attributes child processes to their parent's runtime (Ollama's llama-server)", () => {
    expect(
      assignRuntimes([
        { name: "ollama", pid: 10, parentPid: 1 },
        { name: "llama-server", pid: 11, parentPid: 10 },
        { name: "llama-server", pid: 20, parentPid: 1 },
        { name: "lms", pid: 30, parentPid: 1 },
      ]),
    ).toEqual(["ollama", "ollama", "llamacpp", "lmstudio"]);
  });

  it("parses the Windows script line (a single process comes as an object, not an array)", () => {
    const line = JSON.stringify({
      cpu: 7,
      perf: 91,
      cpuName: "AMD Ryzen 5 5600GT ",
      baseMhz: 3600,
      phys: 6,
      nproc: 294,
      threads: 5121,
      uptime: 105683,
      handles: 170750,
      commit: 27e9,
      commitLimit: 49e9,
      cached: 3e9,
      diskIdle: 97,
      rd: 1000,
      wr: 2000,
      rx: 44032,
      tx: 64473,
      gpu: 131,
      vramUsed: "2589908992",
      vramShared: 2e8,
      vramTotal: 8573157376,
      gpuName: "AMD Radeon RX 7600",
      procs: { n: "ollama", c: 25, m: 1024, g: 40, v: 5e9 },
    });
    const s = parseWindowsLine(line)!;
    expect(s).toMatchObject({
      cpuPercent: 7,
      cpuName: "AMD Ryzen 5 5600GT",
      physicalCores: 6,
      baseGhz: 3.6,
      processCount: 294,
      handles: 170750,
      uptimeSeconds: 105683,
      cachedBytes: 3e9,
      diskPercent: 3,
      netSendBps: 64473,
      netReceiveBps: 44032,
      gpuPercent: 100, // engines can add up past 100: clamped
      vramUsedBytes: 2589908992,
      gpuSharedBytes: 2e8,
      processes: [
        { name: "ollama", cpuPercent: 25, memoryBytes: 1024, gpuPercent: 40, vramBytes: 5e9 },
      ],
    });
    expect(s.speedGhz).toBeCloseTo(3.276);
    expect(parseWindowsLine('{"cpu":3,"gpu":null,"procs":[]}')).toMatchObject({
      cpuPercent: 3,
      gpuPercent: null,
      speedGhz: null,
      processes: [],
    });
    expect(parseWindowsLine("WARNING: something")).toBeNull();
  });

  it("treats a zero or bogus Windows clock as not reported, never 0 GHz", () => {
    expect(parseWindowsLine('{"baseMhz":0,"perf":91}')).toMatchObject({
      baseGhz: null,
      speedGhz: null,
    });
    expect(parseWindowsLine('{"baseMhz":3600,"perf":0}')).toMatchObject({
      baseGhz: 3.6,
      speedGhz: null,
    });
  });

  it("reads the CPU clock outside Windows, with 0, NaN or a negative speed as not reported", () => {
    const cpu = (speed: number) => [{ model: " Apple M2 ", speed }];
    expect(readNodeCpu(cpu(3500))).toEqual({ cpuName: "Apple M2", speedGhz: 3.5 });
    expect(readNodeCpu(cpu(0)).speedGhz).toBeNull();
    expect(readNodeCpu(cpu(Number.NaN)).speedGhz).toBeNull();
    expect(readNodeCpu(cpu(-1)).speedGhz).toBeNull();
    expect(readNodeCpu(cpu(Number.POSITIVE_INFINITY)).speedGhz).toBeNull();
    expect(readNodeCpu([{ model: "  ", speed: 0 }])).toEqual({ cpuName: null, speedGhz: null });
    expect(readNodeCpu([])).toEqual({ cpuName: null, speedGhz: null });
  });

  it("counts logical cores even when os.cpus() comes back empty", () => {
    expect(countLogicalCores(12, () => 4)).toBe(12);
    expect(countLogicalCores(0, () => 4)).toBe(4);
    expect(countLogicalCores(0, () => 0)).toBe(1);
  });

  it("groups processes per runtime, normalizing CPU by core count; RAM comes from the system", () => {
    const f = fakeSource();
    const mon = createMetricsMonitor({
      source: f.source,
      runtimeIds: ["ollama", "lmstudio"],
      cores: 4,
      systemMemory: () => ({ totalBytes: 16e9, usedBytes: 10e9 }),
      now: () => new Date("2026-01-01T00:00:00Z"),
    });
    const seen: Metrics[] = [];
    mon.subscribe((m) => seen.push(m));
    mon.start();
    expect(mon.latest()).toBeNull();
    f.push({
      ...emptySample(),
      cpuPercent: 12,
      gpuPercent: 40,
      vramUsedBytes: 5e9,
      processes: [
        { name: "ollama", cpuPercent: 100, memoryBytes: 1e9, gpuPercent: 30, vramBytes: 4e9 },
        { name: "ollama#1", cpuPercent: 60, memoryBytes: 5e8, gpuPercent: null, vramBytes: null },
        { name: "chrome", cpuPercent: 300, memoryBytes: 9e9, gpuPercent: 50, vramBytes: 1e9 },
      ],
    });
    expect(seen).toHaveLength(1);
    const m = mon.latest()!;
    expect(m).toMatchObject({
      at: "2026-01-01T00:00:00.000Z",
      cpu: { percent: 12, cores: 4 },
      ram: { totalBytes: 16e9, usedBytes: 10e9, cachedBytes: null },
      gpu: { percent: 40, vramUsedBytes: 5e9 },
    });
    expect(m.runtimes).toEqual([
      {
        runtimeId: "ollama",
        processes: 2,
        cpuPercent: 40,
        memoryBytes: 1.5e9,
        gpuPercent: 30,
        vramBytes: 4e9,
      },
      {
        runtimeId: "lmstudio",
        processes: 0,
        cpuPercent: 0,
        memoryBytes: 0,
        gpuPercent: null,
        vramBytes: null,
      },
    ]);
    mon.stop();
    f.push(emptySample());
    expect(seen).toHaveLength(1);
  });
});
