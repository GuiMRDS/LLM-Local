// Simulated Daemon for the design prototypes. Same Snapshot shape as packages/shared,
// so every design renders real-looking data and the visuals port to React unchanged.
// Usage: const store = createMockDaemon(); store.subscribe(render); store.perform({kind, runtimeId, modelId});
(function () {
  const GB = 1024 ** 3;
  const model = (id, sizeBytes, family, parameterSize, quantization, kind) => ({
    id,
    sizeBytes,
    family,
    parameterSize,
    quantization,
    kind,
    loaded: null,
  });

  function initialSnapshot() {
    return {
      runtimes: [
        {
          id: "ollama",
          displayName: "Ollama",
          state: "stopped",
          externallyStarted: false,
          installPath: "C:\\Users\\you\\AppData\\Local\\Programs\\Ollama\\ollama.exe",
          error: null,
          pendingAction: null,
          models: [
            model("nomic-embed-text:latest", 274302450, "nomic-bert", "137M", "F16", "embedding"),
            model("qwen3:8b", 5225388164, "qwen3", "8.2B", "Q4_K_M", "chat"),
          ],
        },
        {
          id: "lmstudio",
          displayName: "LM Studio",
          state: "stopped",
          externallyStarted: false,
          installPath: "C:\\Users\\you\\.lmstudio\\bin\\lms.exe",
          error: null,
          pendingAction: null,
          models: [],
        },
        {
          id: "llamacpp",
          displayName: "llama.cpp server",
          state: "not_installed",
          externallyStarted: false,
          installPath: null,
          error: null,
          pendingAction: null,
          models: [],
        },
      ],
      system: { totalRamBytes: 16 * GB, freeRamBytes: 6 * GB },
      updatedAt: new Date().toISOString(),
    };
  }

  // Timings observed on the real machine (see docs/ARCHITECTURE.md), shortened for demos.
  const DELAY = { start: 2600, stop: 900, load: 3200, unload: 700 };

  window.createMockDaemon = function createMockDaemon(opts = {}) {
    let snap = initialSnapshot();
    const listeners = new Set();
    const noticeListeners = new Set();
    let seq = 0;
    const emit = () => {
      snap.updatedAt = new Date().toISOString();
      // Listeners get copies, like real SSE payloads: diffing prev/next keeps working.
      listeners.forEach((l) => l(structuredClone(snap)));
    };
    const notice = (level, runtimeId, message) =>
      noticeListeners.forEach((l) =>
        l({ id: String(++seq), level, runtimeId, message, at: new Date().toISOString() }),
      );
    const rt = (id) => snap.runtimes.find((r) => r.id === id);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms * (opts.speed ?? 1)));

    // Free RAM breathes a little, like the real system.
    setInterval(() => {
      const used = snap.runtimes
        .flatMap((r) => r.models)
        .reduce((s, m) => s + (m.loaded?.ramBytes ?? 0), 0);
      snap.system.freeRamBytes = Math.max(GB, 6 * GB - used + (Math.random() - 0.5) * 0.3 * GB);
      emit();
    }, 2000);

    return {
      getSnapshot: () => structuredClone(snap),
      subscribe(l) {
        listeners.add(l);
        l(structuredClone(snap));
        return () => listeners.delete(l);
      },
      onNotice(l) {
        noticeListeners.add(l);
        return () => noticeListeners.delete(l);
      },
      /** Same rules as the real Supervisor: one action per runtime, load only when running. */
      async perform(a) {
        const r = rt(a.runtimeId);
        if (!r || r.state === "not_installed")
          return notice("warning", a.runtimeId, "Runtime não instalado.");
        if (r.pendingAction)
          return notice("warning", r.id, `${r.displayName} já está executando outra ação.`);
        r.pendingAction = { kind: a.kind, modelId: a.modelId };
        if (a.kind === "start") r.state = "starting";
        if (a.kind === "stop") r.state = "stopping";
        emit();
        await wait(DELAY[a.kind]);
        // LM Studio fails to start on the dev machine: keep that story visible in the designs.
        if (a.kind === "start" && r.id === "lmstudio") {
          r.state = "error";
          r.pendingAction = null;
          r.error = "Error: Timed out waiting for LM Studio daemon to start.";
          emit();
          return notice("error", r.id, `Falha ao ligar (LM Studio): ${r.error}`);
        }
        const m = r.models.find((x) => x.id === a.modelId);
        if (a.kind === "start") {
          r.state = "running";
          r.error = null;
        }
        if (a.kind === "stop") {
          r.state = "stopped";
          r.models.forEach((x) => (x.loaded = null));
        }
        if (a.kind === "load" && m) {
          const total = Math.round(m.sizeBytes * 1.07);
          m.loaded = { totalBytes: total, vramBytes: total, ramBytes: 0, expiresAt: null };
        }
        if (a.kind === "unload" && m) m.loaded = null;
        r.pendingAction = null;
        emit();
      },
      /** Demo helper: the runtime dies on its own. */
      crash(runtimeId) {
        const r = rt(runtimeId);
        r.state = "stopped";
        r.models.forEach((x) => (x.loaded = null));
        emit();
        notice("warning", runtimeId, `${r.displayName} parou inesperadamente.`);
      },
    };
  };

  /** Human events derived from two snapshots: what changed, in plain Portuguese. */
  window.snapshotEvents = function (prev, next) {
    if (!prev) return [];
    const out = [];
    const verb = {
      starting: "ligando",
      running: "ligado",
      stopping: "desligando",
      stopped: "desligado",
      error: "em erro",
      not_installed: "não instalado",
    };
    for (const r of next.runtimes) {
      const p = prev.runtimes.find((x) => x.id === r.id);
      if (!p) continue;
      if (p.state !== r.state)
        out.push({ runtimeId: r.id, kind: r.state, text: `${r.displayName} ${verb[r.state]}` });
      for (const m of r.models) {
        const pm = p.models.find((x) => x.id === m.id);
        const pend = r.pendingAction?.modelId === m.id ? r.pendingAction.kind : null;
        const prevPend = p.pendingAction?.modelId === m.id ? p.pendingAction.kind : null;
        if (pend && pend !== prevPend)
          out.push({
            runtimeId: r.id,
            kind: pend,
            text: `${pend === "load" ? "carregando" : "descarregando"} ${m.id}`,
          });
        if (pm && !pm.loaded && m.loaded)
          out.push({
            runtimeId: r.id,
            kind: "loaded",
            text: `${m.id} carregado · ${fmtBytes(m.loaded.totalBytes)}`,
          });
        if (pm && pm.loaded && !m.loaded)
          out.push({ runtimeId: r.id, kind: "unloaded", text: `${m.id} saiu da memória` });
      }
    }
    return out;
  };

  /** Bytes held by loaded instances, per runtime or overall. */
  window.loadedBytes = (runtime) =>
    runtime.models.reduce((s, m) => s + (m.loaded?.totalBytes ?? 0), 0);

  window.fmtBytes = function (b) {
    if (b == null) return "—";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) {
      b /= 1024;
      i++;
    }
    const d = b >= 10 || i === 0 ? 0 : 1;
    return `${b.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d })} ${u[i]}`;
  };
  window.STATE_LABEL = {
    not_installed: "Não instalado",
    stopped: "Desligado",
    starting: "Ligando…",
    running: "Ligado",
    stopping: "Desligando…",
    error: "Erro",
  };
})();
