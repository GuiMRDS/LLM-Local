import type { Action, Model, RuntimeView } from "@llm-local/shared";
import { formatBytes, kindLabel, memoryLabel, modelControls } from "../logic/present.ts";

export interface ModelRowProps {
  runtime: RuntimeView;
  model: Model;
  onAction: (action: Action) => void;
}

export function ModelRow({ runtime, model: m, onAction }: ModelRowProps) {
  const c = modelControls(runtime, m);
  const target = { runtimeId: runtime.id, modelId: m.id };
  const memory =
    c.pending === "loading"
      ? "carregando…"
      : c.pending === "unloading"
        ? "descarregando…"
        : c.loaded
          ? `carregado · ${memoryLabel(m)}`
          : "—";
  return (
    <tr className={c.loaded ? "model model--loaded" : "model"} aria-label={m.id}>
      <td className="model__id">{m.id}</td>
      <td>{kindLabel[m.kind]}</td>
      <td>{m.family ?? "—"}</td>
      <td>{m.parameterSize ?? "—"}</td>
      <td>{m.quantization ?? "—"}</td>
      <td>{formatBytes(m.sizeBytes)}</td>
      <td>{memory}</td>
      <td>
        {c.loaded ? (
          <button disabled={!c.canUnload} onClick={() => onAction({ kind: "unload", ...target })}>
            Descarregar
          </button>
        ) : (
          <button disabled={!c.canLoad} onClick={() => onAction({ kind: "load", ...target })}>
            Carregar
          </button>
        )}
      </td>
    </tr>
  );
}
