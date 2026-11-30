import type { Metrics, Model, ModelKind, RuntimeState, RuntimeView } from "@llm-local/shared";

/** Pure presentation rules, shared by any visual design. */

export const stateLabel: Record<RuntimeState, string> = {
  not_installed: "Não instalado",
  stopped: "Desligado",
  starting: "Ligando…",
  running: "Ligado",
  stopping: "Desligando…",
  error: "Erro",
};

export const kindLabel: Record<ModelKind, string> = {
  chat: "Chat",
  embedding: "Embedding",
  unknown: "—",
};

export interface RuntimeControls {
  canStart: boolean;
  canStop: boolean;
  busy: boolean;
}

export function runtimeControls(r: RuntimeView): RuntimeControls {
  const busy = r.pendingAction !== null;
  return {
    busy,
    canStart: !busy && (r.state === "stopped" || r.state === "error"),
    canStop: !busy && r.state === "running",
  };
}

export interface ModelControls {
  loaded: boolean;
  canLoad: boolean;
  canUnload: boolean;
  /** "loading" / "unloading" while an Action on this Model is pending. */
  pending: "loading" | "unloading" | null;
}

export function modelControls(r: RuntimeView, m: Model): ModelControls {
  const running = r.state === "running" && r.pendingAction === null;
  const p = r.pendingAction?.modelId === m.id ? r.pendingAction.kind : null;
  return {
    loaded: m.loaded !== null,
    canLoad: running && m.loaded === null,
    canUnload: running && m.loaded !== null,
    pending: p === "load" ? "loading" : p === "unload" ? "unloading" : null,
  };
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function memoryLabel(m: Model): string | null {
  const l = m.loaded;
  if (!l) return null;
  if (l.vramBytes !== null && l.ramBytes !== null) {
    return `${formatBytes(l.vramBytes)} VRAM · ${formatBytes(l.ramBytes)} RAM`;
  }
  return l.totalBytes !== null ? formatBytes(l.totalBytes) : "memória não informada";
}

/** Bytes held by a Runtime's loaded instances. */
export function loadedBytes(r: RuntimeView): number {
  return r.models.reduce((sum, m) => sum + (m.loaded?.totalBytes ?? 0), 0);
}

/** 0..1 share of the machine's RAM held by a Runtime's models (the Reator gauge). */
export function gaugeFraction(r: RuntimeView, totalRamBytes: number): number {
  return totalRamBytes > 0 ? Math.min(1, loadedBytes(r) / totalRamBytes) : 0;
}

export type EventKind =
  "running" | "stopped" | "starting" | "stopping" | "error" | "loading" | "loaded" | "unloaded";

export interface DashboardEvent {
  kind: EventKind;
  runtimeId: string;
  text: string;
}

const stateVerb: Partial<Record<RuntimeState, string>> = {
  starting: "ligando",
  running: "ligado",
  stopping: "desligando",
  stopped: "desligado",
  error: "em erro",
};

/** What changed between two snapshots, in plain Portuguese (feeds the event ticker). */
export function diffRuntimes(prev: RuntimeView[] | null, next: RuntimeView[]): DashboardEvent[] {
  if (!prev) return [];
  const out: DashboardEvent[] = [];
  for (const r of next) {
    const p = prev.find((x) => x.id === r.id);
    if (!p) continue;
    const verb = stateVerb[r.state];
    if (p.state !== r.state && verb) {
      out.push({ kind: r.state as EventKind, runtimeId: r.id, text: `${r.displayName} ${verb}` });
    }
    for (const m of r.models) {
      const pm = p.models.find((x) => x.id === m.id);
      if (!pm) continue;
      const loadingNow = r.pendingAction?.kind === "load" && r.pendingAction.modelId === m.id;
      const loadingBefore = p.pendingAction?.kind === "load" && p.pendingAction.modelId === m.id;
      if (loadingNow && !loadingBefore)
        out.push({ kind: "loading", runtimeId: r.id, text: `carregando ${m.id}` });
      if (!pm.loaded && m.loaded) {
        out.push({
          kind: "loaded",
          runtimeId: r.id,
          text: `${m.id} carregado · ${formatBytes(m.loaded.totalBytes)}`,
        });
      }
      if (pm.loaded && !m.loaded)
        out.push({ kind: "unloaded", runtimeId: r.id, text: `${m.id} saiu da memória` });
    }
  }
  return out;
}

/** used/total as 0..100, or null when either side is unknown. */
export function percentOf(used: number | null, total: number | null): number | null {
  return used === null || total === null || total <= 0 ? null : Math.min(100, (used / total) * 100);
}

/** One number per sample, oldest first (null where the OS had no reading). */
export function series(metrics: Metrics[], pick: (m: Metrics) => number | null): (number | null)[] {
  return metrics.map(pick);
}

export interface UsageTile {
  key: "cpu" | "ram" | "gpu" | "vram";
  label: string;
  percent: number | null;
  detail: string;
  history: (number | null)[];
}

/** The four machine tiles of the "Uso" dashboard, from the latest sample and its history. */
export function usageTiles(metrics: Metrics[]): UsageTile[] {
  const m = metrics[metrics.length - 1];
  if (!m) return [];
  const ram = (x: Metrics) => percentOf(x.ram.usedBytes, x.ram.totalBytes);
  const vram = (x: Metrics) => percentOf(x.gpu.vramUsedBytes, x.gpu.vramTotalBytes);
  return [
    {
      key: "cpu",
      label: "CPU",
      percent: m.cpu.percent,
      detail: `${m.cpu.cores} núcleos`,
      history: series(metrics, (x) => x.cpu.percent),
    },
    {
      key: "ram",
      label: "RAM",
      percent: ram(m),
      detail: `${formatBytes(m.ram.usedBytes)} de ${formatBytes(m.ram.totalBytes)}`,
      history: series(metrics, ram),
    },
    {
      key: "gpu",
      label: "GPU",
      percent: m.gpu.percent,
      detail: m.gpu.name ?? "sem leitura neste sistema",
      history: series(metrics, (x) => x.gpu.percent),
    },
    {
      key: "vram",
      label: "VRAM",
      percent: vram(m),
      detail:
        m.gpu.vramUsedBytes === null
          ? "sem leitura neste sistema"
          : `${formatBytes(m.gpu.vramUsedBytes)} de ${formatBytes(m.gpu.vramTotalBytes)}`,
      history: series(metrics, vram),
    },
  ];
}

export interface AgentUsage {
  runtime: RuntimeView;
  cpuPercent: number;
  memoryBytes: number;
  processes: number;
  modelBytes: number;
  cpuHistory: (number | null)[];
}

/** Each installed Runtime (the local "agent") with its processes' live usage. */
export function agentUsage(runtimes: RuntimeView[], metrics: Metrics[]): AgentUsage[] {
  const last = metrics[metrics.length - 1];
  return runtimes
    .filter((r) => r.state !== "not_installed")
    .map((r) => {
      const u = last?.runtimes.find((x) => x.runtimeId === r.id);
      return {
        runtime: r,
        cpuPercent: u?.cpuPercent ?? 0,
        memoryBytes: u?.memoryBytes ?? 0,
        processes: u?.processes ?? 0,
        modelBytes: loadedBytes(r),
        cpuHistory: series(
          metrics,
          (x) => x.runtimes.find((y) => y.runtimeId === r.id)?.cpuPercent ?? 0,
        ),
      };
    });
}
