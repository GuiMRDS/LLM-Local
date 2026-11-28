import type { Action, RuntimeView } from "@llm-local/shared";
import { runtimeControls, stateLabel } from "../logic/present.ts";
import { ModelRow } from "./ModelRow.tsx";

export interface RuntimeCardProps {
  runtime: RuntimeView;
  onAction: (action: Action) => void;
}

export function RuntimeCard({ runtime: r, onAction }: RuntimeCardProps) {
  const c = runtimeControls(r);
  return (
    <section className={`runtime runtime--${r.state}`} aria-label={r.displayName}>
      <header className="runtime__header">
        <h2>{r.displayName}</h2>
        <span className={`badge badge--${r.state}`} data-testid={`state-${r.id}`}>
          {stateLabel[r.state]}
        </span>
        {r.state === "running" && r.externallyStarted && (
          <span className="hint">iniciado externamente</span>
        )}
        <span className="spacer" />
        {r.state !== "not_installed" && (
          <>
            <button
              disabled={!c.canStart}
              onClick={() => onAction({ kind: "start", runtimeId: r.id })}
            >
              Ligar
            </button>
            <button
              disabled={!c.canStop}
              onClick={() => onAction({ kind: "stop", runtimeId: r.id })}
            >
              Desligar
            </button>
          </>
        )}
      </header>
      {r.error && <pre className="runtime__error">{r.error}</pre>}
      {r.state === "not_installed" ? (
        <p className="hint">Não encontrado nesta máquina.</p>
      ) : r.models.length === 0 ? (
        <p className="hint">Nenhum modelo baixado.</p>
      ) : (
        <table className="models">
          <thead>
            <tr>
              <th>Modelo</th>
              <th>Tipo</th>
              <th>Família</th>
              <th>Parâmetros</th>
              <th>Quantização</th>
              <th>Tamanho</th>
              <th>Memória</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {r.models.map((m) => (
              <ModelRow key={m.id} runtime={r} model={m} onAction={onAction} />
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
