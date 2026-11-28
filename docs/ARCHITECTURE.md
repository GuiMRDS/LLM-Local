# Architecture

Vocabulary: see [GLOSSARY.md](../GLOSSARY.md). Decisions: see [docs/adr](./adr).

## Shape

```mermaid
flowchart LR
  subgraph Desktop["apps/desktop (Electron)"]
    W[BrowserWindow]
  end
  Browser[Browser] -->|http://127.0.0.1:4317| D
  W -->|same URL| D
  Desktop -. "adopts or spawns" .-> D

  subgraph D["apps/daemon (Fastify, 127.0.0.1:4317)"]
    R["REST /api/*  +  SSE /api/events"]
    S["static: apps/web/dist"]
  end

  R --> SUP

  subgraph Core["packages/core"]
    SUP["RuntimeSupervisor<br/>(polling, state machine,<br/>action locks, events, cache)"]
    SUP --> P{{"RuntimeProvider (seam)"}}
    P --> OA[OllamaProvider]
    P --> LA[LmStudioProvider]
    P --> FA["FakeProvider (tests)"]
    OA --> CR{{"CommandRunner (seam)"}}
    LA --> CR
  end

  OA -->|HTTP :11434| OL[(Ollama)]
  OA -->|ollama serve / taskkill| OL
  LA -->|HTTP :1234| LM[(LM Studio)]
  LA -->|lms server/load/unload| LM
```

`packages/shared` holds the zod schemas (Snapshot, Action, Notice) used by both the Daemon and the web UI.

## Modules

### `RuntimeProvider` (seam, `packages/core`)

One adapter per Runtime type. Small interface, no knowledge of polling, events or other Runtimes.

```ts
interface RuntimeProvider {
  readonly id: string; // "ollama", "lmstudio"
  readonly displayName: string;
  detect(): Promise<Detection>; // { installed, path? }, cheap, no side effects
  status(): Promise<ProviderStatus>; // { running, externallyStarted, instances[], crash? }, no side effects
  start(): Promise<void>; // resolves when the API answers; throws on timeout/failure
  stop(): Promise<void>; // resolves when the API stops answering
  listModels(): Promise<ModelInfo[]>; // works when stopped (best effort, fields may be unknown)
  load(modelId: string): Promise<void>;
  unload(modelId: string): Promise<void>;
}
```

Invariants: `detect`, `status` and `listModels` never change the machine's state. Actions only run a fixed set of commands. Adapters receive dependencies (base URL, paths, `CommandRunner`, timeouts) and never create them.

Adapters:

- **OllamaProvider**: HTTP `/api/version`, `/api/tags`, `/api/show`, `/api/ps`, `/api/generate|embed` (`keep_alive` -1/0). Offline listing reads `~/.ollama/models/manifests`. Start = spawn `ollama.exe serve`; stop = kill own process tree, or `ollama app.exe` + `ollama.exe` when externally started.
- **LmStudioProvider**: HTTP `/api/v0/models` for state, models and loaded instances. Offline listing scans `.gguf` files under `~/.lmstudio/models`. Actions via `lms server start|stop`, `lms load|unload`.
- **FakeProvider**: in memory, scriptable (crash, fail load, slow start). Used by core, daemon and contract tests.

### `CommandRunner` (internal seam of the adapters)

```ts
interface CommandRunner {
  run(file, args, { timeoutMs }): Promise<{ exitCode; stdout; stderr }>;
  spawn(file, args): SpawnedProcess; // { pid, exited: Promise<{code, stderrTail}> }
  killTree(pid): Promise<void>;
  killImage(imageName): Promise<void>;
}
```

Two adapters: `NodeCommandRunner` (child_process + `taskkill`, with an allowlist of executables fixed at construction) and `RecordingCommandRunner` (tests). HTTP needs no seam: adapter tests point the base URL at a local fake HTTP server serving payloads captured from the real Runtimes.

### `RuntimeSupervisor` (deep module, `packages/core`)

The only thing the Daemon talks to.

```ts
interface RuntimeSupervisor {
  start(): void; // begins detection + polling
  dispose(): Promise<void>;
  getSnapshot(): Snapshot;
  subscribe(listener: (e: SupervisorEvent) => void): () => void; // 'snapshot' | 'notice'
  perform(action: Action): Promise<void>; // throws Conflict / NotFound / NotAllowed / ActionFailed
}
```

Hidden inside: detection every 30 s; status polling 2 s (running) / 5 s (otherwise); the state machine (`not_installed`, `stopped`, `starting`, `running`, `stopping`, `error`); one Action at a time per Runtime (`Conflict` → HTTP 409); `load`/`unload` refused when not running; refreshing models after transitions and Actions; merging offline model lists with the last full list (cache file); emitting a new Snapshot only when something changed; turning unexpected stops and failed Actions into Notices; isolating Provider exceptions.

### Daemon (`apps/daemon`)

`buildServer({ supervisor, webDir })` → Fastify instance, bound to `127.0.0.1:4317`.

- `GET /api/health` → `{ app: "llm-local", version }`
- `GET /api/snapshot` → `Snapshot`
- `GET /api/events` → SSE: `snapshot` events (whole Snapshot, it's small) and `notice` events. First event is always the current Snapshot.
- `POST /api/actions` with an `Action` body (`{ kind, runtimeId, modelId? }`). It waits for the Action to finish. Errors: 404 not_found, 409 conflict, 422 not_allowed, 502 action_failed. Model ids go in the body because LM Studio keys contain `/`.
- `/*` → `apps/web/dist`

Guard: requests whose `Host` isn't `127.0.0.1|localhost:<port>` get 403 (DNS rebinding), and POSTs without `Content-Type: application/json` get 415 (a cross-site page can't send them without a CORS preflight, which the Daemon never grants). Binding to localhost alone doesn't stop a web page in your browser from calling the Daemon.

Timeouts: Ollama start 90 s (cold start does GPU discovery before opening its port, ~40 s observed), LM Studio start 90 s, stop 15 s, load/unload 180 s (qwen3:8b cold load ~50 s).

### Web UI (`apps/web`)

- `api/client.ts`: typed calls to the Daemon (relative URLs).
- `hooks/useDashboard.ts`: subscribes to `/api/events`, exposes `{ snapshot, notices, connected, perform }`. All logic lives here.
- `components/*`: presentational only (props in, callbacks out). These are what gets replaced by your design.

### Desktop (`apps/desktop`)

`main.ts`: `GET /api/health`; if it's our Daemon, adopt it; otherwise spawn the bundled Daemon (`ELECTRON_RUN_AS_NODE`) and wait for health; open a `BrowserWindow` on `http://127.0.0.1:4317`. On quit, kill the Daemon only if it spawned it.

## Repo layout

```
apps/daemon     Fastify server, wires real Providers into the Supervisor
apps/web        React + Vite UI
apps/desktop    Electron shell
packages/shared zod schemas + types for the Daemon API
packages/core   RuntimeProvider, Supervisor, adapters, CommandRunner
```

## Vertical slices

Each slice ends with something visible and tests at the interface of the modules it touches.

1. **Skeleton + read-only Ollama**: monorepo, shared schemas, Supervisor (detection, polling, snapshot, events) tested with FakeProvider; OllamaProvider `detect/status/listModels` (offline manifests + online API); Daemon `snapshot` + SSE + static; web shows Runtimes and models live.
2. **Ollama start/stop**: CommandRunner, Supervisor transitions/locks/notices, buttons in UI.
3. **Ollama load/unload**: `keep_alive`, loaded instances with RAM/VRAM, buttons in UI. _(MVP done criterion met here, on web.)_
4. **LM Studio**: read-only (HTTP + `.gguf` scan), then actions via `lms`.
5. **Desktop**: Electron shell adopting/spawning the Daemon.

Integration tests against the real Runtimes run only with `INTEGRATION=1`.
