import { z } from "zod";

/** Estado do Runtime — see GLOSSARY.md. */
export const RuntimeState = z.enum([
  "not_installed",
  "stopped",
  "starting",
  "running",
  "stopping",
  "error",
]);
export type RuntimeState = z.infer<typeof RuntimeState>;

export const ModelKind = z.enum(["chat", "embedding", "unknown"]);
export type ModelKind = z.infer<typeof ModelKind>;

/** Instância carregada. Memory fields are null when the Runtime doesn't report them. */
export const LoadedInstance = z.object({
  totalBytes: z.number().nullable(),
  vramBytes: z.number().nullable(),
  ramBytes: z.number().nullable(),
  /** ISO timestamp; null means "stays until unloaded". */
  expiresAt: z.string().nullable(),
});
export type LoadedInstance = z.infer<typeof LoadedInstance>;

export const Model = z.object({
  id: z.string(),
  sizeBytes: z.number().nullable(),
  family: z.string().nullable(),
  parameterSize: z.string().nullable(),
  quantization: z.string().nullable(),
  kind: ModelKind,
  loaded: LoadedInstance.nullable(),
});
export type Model = z.infer<typeof Model>;

export const ActionKind = z.enum(["start", "stop", "load", "unload"]);
export type ActionKind = z.infer<typeof ActionKind>;

export const PendingAction = z.object({
  kind: ActionKind,
  modelId: z.string().optional(),
});
export type PendingAction = z.infer<typeof PendingAction>;

export const RuntimeView = z.object({
  id: z.string(),
  displayName: z.string(),
  state: RuntimeState,
  externallyStarted: z.boolean(),
  installPath: z.string().nullable(),
  /** Human-readable reason when state is "error". */
  error: z.string().nullable(),
  pendingAction: PendingAction.nullable(),
  models: z.array(Model),
});
export type RuntimeView = z.infer<typeof RuntimeView>;

export const Snapshot = z.object({
  runtimes: z.array(RuntimeView),
  system: z.object({
    totalRamBytes: z.number(),
    freeRamBytes: z.number(),
  }),
  updatedAt: z.string(),
});
export type Snapshot = z.infer<typeof Snapshot>;

export const Action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("start"), runtimeId: z.string() }),
  z.object({ kind: z.literal("stop"), runtimeId: z.string() }),
  z.object({ kind: z.literal("load"), runtimeId: z.string(), modelId: z.string() }),
  z.object({ kind: z.literal("unload"), runtimeId: z.string(), modelId: z.string() }),
  /** Stops whatever is starting the Runtime or loading a model on it, and undoes it. */
  z.object({ kind: z.literal("cancel"), runtimeId: z.string() }),
]);
export type Action = z.infer<typeof Action>;

export const Notice = z.object({
  id: z.string(),
  level: z.enum(["info", "warning", "error"]),
  runtimeId: z.string().nullable(),
  message: z.string(),
  at: z.string(),
});
export type Notice = z.infer<typeof Notice>;

export const ApiError = z.object({
  error: z.enum([
    "conflict",
    "not_found",
    "not_allowed",
    "action_failed",
    "cancelled",
    "bad_request",
  ]),
  message: z.string(),
});
export type ApiError = z.infer<typeof ApiError>;

export const Health = z.object({
  app: z.literal("reator-llm-local"),
  version: z.string(),
});
export type Health = z.infer<typeof Health>;

export const APP_ID = "reator-llm-local" as const;
export const DEFAULT_PORT = 4317;

/** SSE event names sent on /api/events. */
export const SSE_EVENTS = {
  snapshot: "snapshot",
  notice: "notice",
  metrics: "metrics",
  activity: "activity",
  servers: "servers",
} as const;

export const ActivityKind = z.enum([
  "running",
  "stopped",
  "starting",
  "stopping",
  "error",
  "loading",
  "loaded",
  "unloaded",
]);
export type ActivityKind = z.infer<typeof ActivityKind>;

/** One thing that changed in a Runtime, kept by the Daemon across restarts. */
export const ActivityEvent = z.object({
  id: z.number(),
  at: z.string(),
  kind: ActivityKind,
  runtimeId: z.string(),
  text: z.string(),
  /** Model events: which model, and what it is. */
  modelId: z.string().optional(),
  model: z
    .object({
      family: z.string().nullable(),
      parameterSize: z.string().nullable(),
      quantization: z.string().nullable(),
      kind: ModelKind,
    })
    .optional(),
  /** Memory taken when it loaded. */
  bytes: z.number().nullable().optional(),
  /**
   * How long the thing that just ended lasted: loading time ("loaded"), time in memory
   * ("unloaded"), time starting up ("running"), time switched on ("stopped").
   */
  durationMs: z.number().nullable().optional(),
  /** "unloaded" only: part of the time in memory with the Runtime actually busy. */
  activeMs: z.number().nullable().optional(),
});
export type ActivityEvent = z.infer<typeof ActivityEvent>;

/** Real-time usage of one Runtime's processes (the local "agent"). */
export const RuntimeUsage = z.object({
  runtimeId: z.string(),
  processes: z.number(),
  /** 0..100 share of the whole CPU (all cores). */
  cpuPercent: z.number(),
  /** Private working set of its processes. */
  memoryBytes: z.number(),
  /** 0..100 busiest GPU engine used by its processes. */
  gpuPercent: z.number().nullable(),
  /** Dedicated GPU memory held by its processes. */
  vramBytes: z.number().nullable(),
});
export type RuntimeUsage = z.infer<typeof RuntimeUsage>;

const n = z.number().nullable();

/** One real-time sample of the machine (Task Manager style). Null = the OS didn't report it. */
export const Metrics = z.object({
  at: z.string(),
  cpu: z.object({
    percent: n,
    /** Logical processors. */
    cores: z.number(),
    physicalCores: n,
    name: z.string().nullable(),
    speedGhz: n,
    baseGhz: n,
  }),
  system: z.object({ processes: n, threads: n, handles: n, uptimeSeconds: n }),
  ram: z.object({
    totalBytes: z.number(),
    usedBytes: z.number(),
    committedBytes: n,
    commitLimitBytes: n,
    cachedBytes: n,
  }),
  disk: z.object({ percent: n, readBytesPerSec: n, writeBytesPerSec: n }),
  network: z.object({ sendBytesPerSec: n, receiveBytesPerSec: n }),
  gpu: z.object({
    name: z.string().nullable(),
    percent: n,
    vramTotalBytes: n,
    vramUsedBytes: n,
    sharedUsedBytes: n,
  }),
  runtimes: z.array(RuntimeUsage),
});
export type Metrics = z.infer<typeof Metrics>;

export const ServerApi = z.enum(["ollama", "openai"]);
export type ServerApi = z.infer<typeof ServerApi>;

/** A local AI server found on a well-known port, or an address the user added. */
export const LocalServer = z.object({
  /** Base address, e.g. http://127.0.0.1:11434. */
  url: z.string(),
  name: z.string(),
  source: z.enum(["known", "manual"]),
  /** Set when the Daemon also controls it (Controle tab). */
  runtimeId: z.string().nullable(),
  online: z.boolean(),
  apis: z.array(ServerApi),
  version: z.string().nullable(),
  models: z.array(z.string()),
  checkedAt: z.string(),
});
export type LocalServer = z.infer<typeof LocalServer>;
