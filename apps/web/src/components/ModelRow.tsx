import type { Action, Model, RuntimeView } from "@reator-llm-local/shared";
import { formatBytes, kindLabel, memoryLabel, modelControls } from "../logic/present.ts";
import { Icon } from "./Icon.tsx";

/** Lane color per Runtime (left stripe of each row). */
const TINT: Record<string, string> = {
  ollama: "var(--yellow)",
  lmstudio: "var(--coolant)",
  llamacpp: "#a78bfa",
};

export interface ModelRowProps {
  runtime: RuntimeView;
  model: Model;
  index: number;
  onAction: (action: Action) => void;
}

export function ModelRow({ runtime, model: m, index, onAction }: ModelRowProps) {
  const c = modelControls(runtime, m);
  const target = { runtimeId: runtime.id, modelId: m.id };
  // Share of the GPU budget used by this model (8 GB card on the reference machine).
  const pct = m.loaded?.totalBytes ? Math.max(6, (m.loaded.totalBytes / 8.6e9) * 100) : 0;
  const memText =
    c.pending === "loading"
      ? "carregando…"
      : c.pending === "unloading"
        ? "descarregando…"
        : c.loaded
          ? memoryLabel(m)
          : "fora da memória";
  return (
    <div
      className="row enter"
      data-loaded={c.loaded || undefined}
      style={{
        ["--tint" as string]: TINT[runtime.id] ?? "var(--dim)",
        animationDelay: `${500 + index * 70}ms`,
      }}
      aria-label={m.id}
    >
      <div>
        <div className="m-id">{m.id}</div>
        <div className="m-rt">{runtime.displayName}</div>
      </div>
      <span className="kind">
        <Icon name={m.kind === "embedding" ? "vector" : "chat"} size={14} />
        {kindLabel[m.kind]}
      </span>
      <span className="cell">{m.family ?? "—"}</span>
      <span className="cell">{m.parameterSize ?? "—"}</span>
      <span className="cell">{m.quantization ?? "—"}</span>
      <span className="cell">{formatBytes(m.sizeBytes)}</span>
      <div className="mem">
        <div className={`mem-bar ${c.pending ? "busy" : ""}`}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <span className="mem-text">{memText}</span>
      </div>
      <div style={{ textAlign: "right" }}>
        {c.pending === "loading" ? (
          <button
            className="btn sm danger"
            onClick={() => onAction({ kind: "cancel", runtimeId: runtime.id })}
            title="Interrompe o carregamento e libera a memória. O arquivo do modelo não é afetado."
          >
            <Icon name="x" size={14} />
            Cancelar
          </button>
        ) : c.loaded ? (
          <button
            className="btn sm"
            disabled={!c.canUnload}
            onClick={() => onAction({ kind: "unload", ...target })}
          >
            <Icon name="unload" size={14} />
            Descarregar
          </button>
        ) : (
          <button
            className="btn sm primary"
            disabled={!c.canLoad}
            onClick={() => onAction({ kind: "load", ...target })}
          >
            <Icon name="load" size={14} />
            Carregar
          </button>
        )}
      </div>
    </div>
  );
}
