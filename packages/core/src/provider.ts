import type { LoadedInstance, ModelKind } from "@reator-llm-local/shared";

export interface Detection {
  installed: boolean;
  path: string | null;
}

export interface LoadedInstanceInfo extends LoadedInstance {
  modelId: string;
}

export interface ProviderStatus {
  running: boolean;
  /** Running, but not started by this Daemon. */
  externallyStarted: boolean;
  instances: LoadedInstanceInfo[];
  /** Set when a process this Daemon started exited on its own with an error. */
  crash: { message: string } | null;
}

export interface ModelInfo {
  id: string;
  sizeBytes: number | null;
  family: string | null;
  parameterSize: string | null;
  quantization: string | null;
  kind: ModelKind;
}

/**
 * The seam between the Daemon and one kind of Runtime.
 *
 * Invariants:
 * - `detect`, `status` and `listModels` never change the machine's state.
 * - `listModels` works while the Runtime is stopped (fields may be unknown/null).
 * - `start` resolves once the Runtime's API answers; `stop` once it no longer does.
 *   Both throw on failure or timeout.
 * - Actions only ever run a fixed set of commands.
 */
export interface RuntimeProvider {
  readonly id: string;
  readonly displayName: string;
  detect(): Promise<Detection>;
  status(): Promise<ProviderStatus>;
  start(): Promise<void>;
  stop(): Promise<void>;
  listModels(): Promise<ModelInfo[]>;
  load(modelId: string): Promise<void>;
  unload(modelId: string): Promise<void>;
}
