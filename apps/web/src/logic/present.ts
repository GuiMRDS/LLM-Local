import type { Model, ModelKind, RuntimeState, RuntimeView } from "@llm-local/shared";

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
