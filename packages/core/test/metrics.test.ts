import { describe, expect, it } from "vitest";
import type { Metrics } from "@llm-local/shared";
import {
  createMetricsMonitor,
  parseWindowsLine,
  runtimeOfProcess,
  type MetricsSource,
  type RawSample,
} from "../src/metrics.ts";

function fakeSource() {
  let emit: ((s: RawSample) => void) | null = null;
  const source: MetricsSource = { start: (cb) => (emit = cb), stop: () => (emit = null) };
  return { source, push: (s: RawSample) => emit?.(s) };
}

const raw = (over: Partial<RawSample> = {}): RawSample => ({
  cpuPercent: 12,
  gpuPercent: 40,
  gpuName: "AMD Radeon RX 7600",
  vramUsedBytes: 5e9,
  vramTotalBytes: 8.5e9,
  processes: [],
  ...over,
});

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

  it("parses the Windows script line (single process comes as an object, not an array)", () => {
    const one = parseWindowsLine(
      '{"cpu":7,"gpu":131,"vramUsed":"2589908992","vramTotal":8573157376,"gpuName":"AMD Radeon RX 7600","procs":{"n":"ollama","c":25,"m":1024}}',
    );
    expect(one).toEqual({
      cpuPercent: 7,
      gpuPercent: 100,
      gpuName: "AMD Radeon RX 7600",
      vramUsedBytes: 2589908992,
      vramTotalBytes: 8573157376,
      processes: [{ name: "ollama", cpuPercent: 25, memoryBytes: 1024 }],
    });
    expect(parseWindowsLine('{"cpu":3,"gpu":null,"procs":[]}')).toMatchObject({
      cpuPercent: 3,
      gpuPercent: null,
      processes: [],
    });
    expect(parseWindowsLine("WARNING: something")).toBeNull();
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
    f.push(
      raw({
        processes: [
          { name: "ollama", cpuPercent: 100, memoryBytes: 1e9 },
          { name: "ollama#1", cpuPercent: 60, memoryBytes: 5e8 },
          { name: "chrome", cpuPercent: 300, memoryBytes: 9e9 },
        ],
      }),
    );
    expect(seen).toHaveLength(1);
    expect(mon.latest()).toEqual({
      at: "2026-01-01T00:00:00.000Z",
      cpu: { percent: 12, cores: 4 },
      ram: { totalBytes: 16e9, usedBytes: 10e9 },
      gpu: { name: "AMD Radeon RX 7600", percent: 40, vramTotalBytes: 8.5e9, vramUsedBytes: 5e9 },
      runtimes: [
        { runtimeId: "ollama", processes: 2, cpuPercent: 40, memoryBytes: 1.5e9 },
        { runtimeId: "lmstudio", processes: 0, cpuPercent: 0, memoryBytes: 0 },
      ],
    });
    mon.stop();
    f.push(raw());
    expect(seen).toHaveLength(1);
  });
});
