import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ActivityEvent,
  type ActivityKind,
  type RuntimeState,
  type RuntimeView,
} from "@llm-local/shared";

export interface ActivityChange {
  kind: ActivityKind;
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

function gb(bytes: number | null): string {
  if (bytes === null) return "tamanho não informado";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

/** What changed between two snapshots, in plain Portuguese. */
export function diffRuntimes(prev: RuntimeView[] | null, next: RuntimeView[]): ActivityChange[] {
  if (!prev) return [];
  const out: ActivityChange[] = [];
  for (const r of next) {
    const p = prev.find((x) => x.id === r.id);
    if (!p) continue;
    const verb = stateVerb[r.state];
    if (p.state !== r.state && verb) {
      out.push({
        kind: r.state as ActivityKind,
        runtimeId: r.id,
        text: `${r.displayName} ${verb}`,
      });
    }
    for (const m of r.models) {
      const pm = p.models.find((x) => x.id === m.id);
      if (!pm) continue;
      const loadingNow = r.pendingAction?.kind === "load" && r.pendingAction.modelId === m.id;
      const loadingBefore = p.pendingAction?.kind === "load" && p.pendingAction.modelId === m.id;
      if (loadingNow && !loadingBefore) {
        out.push({ kind: "loading", runtimeId: r.id, text: `carregando ${m.id}` });
      }
      if (!pm.loaded && m.loaded) {
        out.push({
          kind: "loaded",
          runtimeId: r.id,
          text: `${m.id} carregado · ${gb(m.loaded.totalBytes)}`,
        });
      }
      if (pm.loaded && !m.loaded) {
        out.push({ kind: "unloaded", runtimeId: r.id, text: `${m.id} saiu da memória` });
      }
    }
  }
  return out;
}

/** Where the history survives restarts. */
export interface ActivityStore {
  load(): Promise<ActivityEvent[]>;
  save(events: ActivityEvent[]): Promise<void>;
}

/** JSON file, e.g. %LOCALAPPDATA%\llm-local\activity.json. Written atomically (tmp + rename). */
export function createFileActivityStore(file: string): ActivityStore {
  return {
    async load() {
      try {
        const data = JSON.parse(await readFile(file, "utf8")) as { events?: unknown } | null;
        const list = Array.isArray(data?.events) ? data.events : [];
        return list.flatMap((e) => {
          const parsed = ActivityEvent.safeParse(e);
          return parsed.success ? [parsed.data] : [];
        });
      } catch {
        return [];
      }
    },
    async save(events) {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify({ events }, null, 1));
      await rename(tmp, file);
    },
  };
}

export interface ActivityLog {
  /** Loads the saved history. Call once before observing. */
  start(): Promise<void>;
  /** Feed every snapshot's runtimes; changes since the previous one become events. */
  observe(runtimes: RuntimeView[]): void;
  /** Newest first. */
  list(): ActivityEvent[];
  /** Called with the whole list (newest first) after every change. */
  subscribe(listener: (events: ActivityEvent[]) => void): () => void;
  /** Resolves when pending writes are on disk. */
  flush(): Promise<void>;
}

export interface ActivityLogOptions {
  store?: ActivityStore;
  /** Oldest events beyond this are dropped. */
  max?: number;
  now?: () => Date;
}

export function createActivityLog(opts: ActivityLogOptions = {}): ActivityLog {
  const max = opts.max ?? 200;
  const now = opts.now ?? (() => new Date());
  const listeners = new Set<(events: ActivityEvent[]) => void>();
  let events: ActivityEvent[] = [];
  let prev: RuntimeView[] | null = null;
  let seq = 0;
  // Writes run one after another; a failed write doesn't block the next ones.
  let writing: Promise<void> = Promise.resolve();

  return {
    async start() {
      events = ((await opts.store?.load()) ?? []).slice(0, max);
      seq = events.reduce((m, e) => Math.max(m, e.id), 0);
    },
    observe(runtimes) {
      const changes = diffRuntimes(prev, runtimes);
      prev = runtimes;
      if (!changes.length) return;
      const at = now().toISOString();
      const fresh = changes.map((c) => ({ ...c, id: ++seq, at })).reverse();
      events = [...fresh, ...events].slice(0, max);
      const snapshot = events;
      if (opts.store) {
        const store = opts.store;
        writing = writing.then(() => store.save(snapshot)).catch(() => {});
      }
      for (const l of listeners) {
        try {
          l(snapshot);
        } catch {
          /* a broken listener must not stop the log */
        }
      }
    },
    list: () => events,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    flush: () => writing,
  };
}
