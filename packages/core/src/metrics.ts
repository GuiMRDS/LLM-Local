import { spawn, type ChildProcess } from "node:child_process";
import os from "node:os";
import type { Metrics, RuntimeUsage } from "@llm-local/shared";

/** One raw reading from the OS, before mapping processes to Runtimes. */
export interface RawSample {
  cpuPercent: number | null;
  gpuPercent: number | null;
  gpuName: string | null;
  vramUsedBytes: number | null;
  vramTotalBytes: number | null;
  /** cpuPercent here is the OS "% processor time": 100 per fully used core. */
  processes: { name: string; cpuPercent: number; memoryBytes: number }[];
}

/** Seam: where raw samples come from (Windows CIM loop, plain Node, or a test fake). */
export interface MetricsSource {
  start(onSample: (s: RawSample) => void): void;
  stop(): void;
}

/** Which Runtime a process belongs to, by executable name. */
export function runtimeOfProcess(name: string): string | null {
  const n = name.toLowerCase().replace(/#\d+$/, "");
  if (n.startsWith("ollama")) return "ollama";
  if (n.startsWith("lm studio") || n === "lms" || n.startsWith("llmster")) return "lmstudio";
  if (n.startsWith("llama-server")) return "llamacpp";
  return null;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v)
    ? v
    : typeof v === "string" && v !== "" && Number.isFinite(Number(v))
      ? Number(v)
      : null;

/** Parses one JSON line printed by the Windows script. Returns null for garbage. */
export function parseWindowsLine(line: string): RawSample | null {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!j || typeof j !== "object") return null;
  const procs = Array.isArray(j.procs) ? j.procs : j.procs ? [j.procs] : [];
  return {
    cpuPercent: num(j.cpu),
    gpuPercent: num(j.gpu) === null ? null : Math.min(100, num(j.gpu)!),
    gpuName: typeof j.gpuName === "string" ? j.gpuName : null,
    vramUsedBytes: num(j.vramUsed),
    vramTotalBytes: num(j.vramTotal),
    processes: (procs as Record<string, unknown>[])
      .filter((p) => p && typeof p.n === "string")
      .map((p) => ({ name: p.n as string, cpuPercent: num(p.c) ?? 0, memoryBytes: num(p.m) ?? 0 })),
  };
}

// CIM classes have English names on every Windows locale (counter paths don't).
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$g = Get-ItemProperty 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -Name 'HardwareInformation.qwMemorySize','DriverDesc' |
  Sort-Object 'HardwareInformation.qwMemorySize' -Descending | Select-Object -First 1
while ($true) {
  $cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
  $eng = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine
  $gpu = ($eng | Group-Object { ($_.Name -split '_engtype_')[1] } | ForEach-Object { ($_.Group | Measure-Object UtilizationPercentage -Sum).Sum } | Measure-Object -Maximum).Maximum
  $vram = (Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory | Measure-Object DedicatedUsage -Maximum).Maximum
  $procs = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Filter "Name LIKE 'ollama%' OR Name LIKE 'lm studio%' OR Name LIKE 'lms%' OR Name LIKE 'llmster%' OR Name LIKE 'llama-server%'" |
    ForEach-Object { @{ n = $_.Name; c = $_.PercentProcessorTime; m = $_.WorkingSetPrivate } })
  @{ cpu = $cpu; gpu = $gpu; vramUsed = $vram; vramTotal = $g.'HardwareInformation.qwMemorySize'; gpuName = $g.DriverDesc; procs = $procs } | ConvertTo-Json -Compress -Depth 3
  Start-Sleep -Milliseconds 1500
}`;

/** Windows: one long-lived PowerShell loop printing a JSON line per sample. */
export function createWindowsMetricsSource(): MetricsSource {
  let child: ChildProcess | null = null;
  let stopped = false;
  return {
    start(onSample) {
      stopped = false;
      const encoded = Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64");
      const launch = () => {
        child = spawn(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            encoded,
          ],
          { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
        );
        let buf = "";
        child.stdout?.on("data", (chunk: Buffer) => {
          buf += chunk.toString();
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const sample = parseWindowsLine(buf.slice(0, i).trim());
            buf = buf.slice(i + 1);
            if (sample) onSample(sample);
          }
        });
        // If the loop dies, restart it (unless we were asked to stop).
        child.on("exit", () => {
          if (!stopped) setTimeout(launch, 3000);
        });
      };
      launch();
    },
    stop() {
      stopped = true;
      child?.kill();
      child = null;
    },
  };
}

/** Anywhere else: CPU from os.cpus() deltas; no GPU or per-process data. */
export function createNodeMetricsSource(intervalMs = 1500): MetricsSource {
  let timer: ReturnType<typeof setInterval> | null = null;
  const times = () =>
    os.cpus().reduce(
      (t, c) => {
        const v = c.times;
        t.idle += v.idle;
        t.total += v.idle + v.user + v.nice + v.sys + v.irq;
        return t;
      },
      { idle: 0, total: 0 },
    );
  return {
    start(onSample) {
      let last = times();
      timer = setInterval(() => {
        const now = times(),
          total = now.total - last.total,
          idle = now.idle - last.idle;
        last = now;
        onSample({
          cpuPercent: total > 0 ? Math.round((1 - idle / total) * 100) : null,
          gpuPercent: null,
          gpuName: null,
          vramUsedBytes: null,
          vramTotalBytes: null,
          processes: [],
        });
      }, intervalMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export interface MetricsMonitor {
  start(): void;
  stop(): void;
  latest(): Metrics | null;
  subscribe(listener: (m: Metrics) => void): () => void;
}

export interface MetricsMonitorOptions {
  source: MetricsSource;
  runtimeIds: string[];
  systemMemory?: () => { totalBytes: number; usedBytes: number };
  cores?: number;
  now?: () => Date;
}

/** Turns raw OS samples into API Metrics: RAM from Node, processes grouped per Runtime. */
export function createMetricsMonitor(opts: MetricsMonitorOptions): MetricsMonitor {
  const cores = opts.cores ?? os.cpus().length;
  const mem =
    opts.systemMemory ??
    (() => ({ totalBytes: os.totalmem(), usedBytes: os.totalmem() - os.freemem() }));
  const now = opts.now ?? (() => new Date());
  const listeners = new Set<(m: Metrics) => void>();
  let last: Metrics | null = null;

  const toMetrics = (raw: RawSample): Metrics => {
    const usage = new Map<string, RuntimeUsage>(
      opts.runtimeIds.map((id) => [
        id,
        { runtimeId: id, processes: 0, cpuPercent: 0, memoryBytes: 0 },
      ]),
    );
    for (const p of raw.processes) {
      const id = runtimeOfProcess(p.name);
      const u = id ? usage.get(id) : undefined;
      if (!u) continue;
      u.processes += 1;
      u.cpuPercent += p.cpuPercent / cores;
      u.memoryBytes += p.memoryBytes;
    }
    return {
      at: now().toISOString(),
      cpu: { percent: raw.cpuPercent, cores },
      ram: mem(),
      gpu: {
        name: raw.gpuName,
        percent: raw.gpuPercent,
        vramTotalBytes: raw.vramTotalBytes,
        vramUsedBytes: raw.vramUsedBytes,
      },
      runtimes: [...usage.values()].map((u) => ({
        ...u,
        cpuPercent: Math.round(u.cpuPercent * 10) / 10,
      })),
    };
  };

  return {
    start() {
      opts.source.start((raw) => {
        last = toMetrics(raw);
        for (const l of listeners) {
          try {
            l(last);
          } catch {
            /* a broken listener must not stop sampling */
          }
        }
      });
    },
    stop() {
      opts.source.stop();
      listeners.clear();
    },
    latest: () => last,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
