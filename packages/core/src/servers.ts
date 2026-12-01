import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LocalServer, ServerApi } from "@reator-llm-local/shared";

/**
 * Local AI servers: who answers on the well-known ports of this machine, plus addresses the
 * user added (they may be on other machines). Read-only: only GET requests, short timeouts,
 * nothing is ever started or stopped here.
 */

export interface KnownServer {
  name: string;
  port: number;
  /** Set when this Daemon also controls it (Controle tab). */
  runtimeId?: string;
}

export const KNOWN_SERVERS: KnownServer[] = [
  { name: "Ollama", port: 11434, runtimeId: "ollama" },
  { name: "LM Studio", port: 1234, runtimeId: "lmstudio" },
  { name: "llama.cpp / LocalAI", port: 8080 },
  { name: "vLLM", port: 8000 },
  { name: "text-generation-webui", port: 5000 },
  { name: "KoboldCpp", port: 5001 },
  { name: "Jan", port: 1337 },
  { name: "GPT4All", port: 4891 },
];

const PROBE_MS = 1500;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as unknown;
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

/** What answers at `baseUrl`? null when nothing (or nothing that looks like an AI API). */
export async function probeServer(
  baseUrl: string,
): Promise<{ apis: ServerApi[]; version: string | null; models: string[] } | null> {
  const apis: ServerApi[] = [];
  const models = new Set<string>();
  let version: string | null = null;

  // Ollama's native API.
  try {
    const v = asRecord(await getJson(`${baseUrl}/api/version`));
    if (typeof v.version === "string") {
      version = v.version;
      apis.push("ollama");
      const tags = asRecord(await getJson(`${baseUrl}/api/tags`).catch(() => ({})));
      for (const m of Array.isArray(tags.models) ? tags.models : []) {
        const name = asRecord(m).name;
        if (typeof name === "string") models.add(name);
      }
    }
  } catch {
    // not Ollama
  }

  // OpenAI-compatible API (LM Studio, llama.cpp, vLLM, LocalAI, Jan, KoboldCpp, Ollama too).
  try {
    const list = asRecord(await getJson(`${baseUrl}/v1/models`));
    if (Array.isArray(list.data)) {
      apis.push("openai");
      for (const m of list.data) {
        const id = asRecord(m).id;
        if (typeof id === "string") models.add(id);
      }
    }
  } catch {
    // no OpenAI-compatible API here
  }

  return apis.length ? { apis, version, models: [...models].sort() } : null;
}

/** Accepts http(s) addresses only, without credentials; returns the normalized base URL. */
export function normalizeServerUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim().includes("://") ? input.trim() : `http://${input.trim()}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || !url.hostname) return null;
  // The API base: scheme://host:port, without paths like /v1.
  return `${url.protocol}//${url.host}`;
}

/** Where the user's added addresses survive restarts (servers.json in the data folder). */
export interface ServerStore {
  load(): Promise<string[]>;
  save(urls: string[]): Promise<void>;
}

export function createFileServerStore(file: string): ServerStore {
  return {
    async load() {
      try {
        const text = await readFile(file, "utf8");
        const data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as {
          manual?: unknown;
        } | null;
        const list = Array.isArray(data?.manual) ? data.manual : [];
        return list.flatMap((u) => {
          const n = typeof u === "string" ? normalizeServerUrl(u) : null;
          return n ? [n] : [];
        });
      } catch {
        return [];
      }
    },
    async save(urls) {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify({ manual: urls }, null, 1));
      await rename(tmp, file);
    },
  };
}

export interface ServerDirectory {
  start(): Promise<void>;
  stop(): void;
  list(): LocalServer[];
  /** Checks every address now (the UI calls it when the tab opens). */
  refresh(): Promise<void>;
  add(input: string): Promise<LocalServer>;
  remove(url: string): Promise<void>;
  subscribe(listener: (servers: LocalServer[]) => void): () => void;
}

export interface ServerDirectoryOptions {
  store?: ServerStore;
  known?: KnownServer[];
  /** Host used for the well-known ports. */
  host?: string;
  intervalMs?: number;
  probe?: typeof probeServer;
  now?: () => Date;
}

export class InvalidServerUrlError extends Error {}

export function createServerDirectory(opts: ServerDirectoryOptions = {}): ServerDirectory {
  const known = opts.known ?? KNOWN_SERVERS;
  const host = opts.host ?? "127.0.0.1";
  const intervalMs = opts.intervalMs ?? 15_000;
  const probe = opts.probe ?? probeServer;
  const now = opts.now ?? (() => new Date());
  const listeners = new Set<(s: LocalServer[]) => void>();
  let manual: string[] = [];
  let servers: LocalServer[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let scanning: Promise<void> | null = null;
  let lastSignature = "";

  const knownAt = (url: string) => known.find((k) => `http://${host}:${k.port}` === url);

  async function check(url: string, source: LocalServer["source"]): Promise<LocalServer> {
    const k = knownAt(url);
    const found = await probe(url).catch(() => null);
    return {
      url,
      name: k?.name ?? new URL(url).host,
      source,
      runtimeId: k?.runtimeId ?? null,
      online: found !== null,
      apis: found?.apis ?? [],
      version: found?.version ?? null,
      models: found?.models ?? [],
      checkedAt: now().toISOString(),
    };
  }

  function publish() {
    const signature = JSON.stringify(servers.map(({ checkedAt: _, ...s }) => s));
    if (signature === lastSignature) return;
    lastSignature = signature;
    for (const l of listeners) {
      try {
        l(servers);
      } catch {
        /* a broken listener must not stop discovery */
      }
    }
  }

  async function scan() {
    const knownUrls = known.map((k) => `http://${host}:${k.port}`);
    const urls = [...new Set([...knownUrls, ...manual])];
    const results = await Promise.all(
      urls.map((u) => check(u, manual.includes(u) ? "manual" : "known")),
    );
    // Known ports show up only while something answers; added addresses always show.
    servers = results.filter((s) => s.online || s.source === "manual");
    publish();
  }

  const refresh = () => {
    scanning ??= scan().finally(() => {
      scanning = null;
    });
    return scanning;
  };

  return {
    async start() {
      manual = (await opts.store?.load()) ?? [];
      await refresh();
      timer = setInterval(() => void refresh(), intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      listeners.clear();
    },
    list: () => servers,
    refresh,
    async add(input) {
      const url = normalizeServerUrl(input);
      if (!url)
        throw new InvalidServerUrlError(
          "Endereço inválido. Use algo como http://192.168.0.50:11434",
        );
      if (!manual.includes(url)) {
        manual = [...manual, url];
        await opts.store?.save(manual);
      }
      await scan();
      return servers.find((s) => s.url === url) ?? (await check(url, "manual"));
    },
    async remove(url) {
      manual = manual.filter((u) => u !== url);
      await opts.store?.save(manual);
      await scan();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
