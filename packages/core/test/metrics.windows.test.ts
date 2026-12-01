import { describe, expect, it } from "vitest";
import type { Metrics } from "@reator-llm-local/shared";
import { createMetricsMonitor, createWindowsMetricsSource } from "../src/metrics.ts";

/** The real PowerShell/CIM loop (ADR-0005): one sample must come out and parse. */
describe.runIf(process.platform === "win32")("Windows metrics loop (real)", () => {
  it("delivers a parsed sample from the machine", async () => {
    const monitor = createMetricsMonitor({
      source: createWindowsMetricsSource(),
      runtimeIds: ["ollama", "lmstudio"],
    });
    const first = new Promise<Metrics>((resolve) => monitor.subscribe(resolve));
    monitor.start();
    try {
      const m = await first;
      expect(m.cpu.percent).toBeTypeOf("number");
      expect(m.cpu.name).toBeTypeOf("string");
      expect(m.ram.totalBytes).toBeGreaterThan(0);
      expect(m.system.processes).toBeGreaterThan(0);
      expect(m.runtimes.map((r) => r.runtimeId)).toEqual(["ollama", "lmstudio"]);
      // GPU counters may be missing (e.g. CI machines without a GPU): then they're null.
      expect(m.gpu.percent === null || typeof m.gpu.percent === "number").toBe(true);
    } finally {
      monitor.stop();
    }
  }, 60_000);
});
