import type { Metrics, Snapshot } from "@llm-local/shared";
import { agentUsage, formatBytes, stateLabel, usageTiles } from "../logic/present.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Sparkline } from "./Sparkline.tsx";

const TILE_ICON: Record<string, IconName> = {
  cpu: "cpu",
  ram: "layers",
  gpu: "box",
  vram: "layers",
};

export interface UsageViewProps {
  snapshot: Snapshot | null;
  metrics: Metrics[];
}

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v)}`);

/** Real-time dashboard: the machine (CPU/RAM/GPU/VRAM) and each Runtime's processes. */
export function UsageView({ snapshot, metrics }: UsageViewProps) {
  const tiles = usageTiles(metrics);
  const agents = snapshot ? agentUsage(snapshot.runtimes, metrics) : [];

  if (!tiles.length) return <p className="empty">Coletando a primeira leitura do computador…</p>;

  return (
    <>
      <section className="tiles">
        {tiles.map((t, i) => (
          <article
            key={t.key}
            className="tile enter"
            style={{ animationDelay: `${100 + i * 80}ms` }}
          >
            <div className="tile-head">
              <span className="label">
                <Icon name={TILE_ICON[t.key]!} size={13} /> {t.label}
              </span>
            </div>
            <div className="tile-num">
              {pct(t.percent)}
              {t.percent !== null && <small>%</small>}
            </div>
            <div className="tile-detail">{t.detail}</div>
            <Sparkline values={t.history} label={t.label} />
          </article>
        ))}
      </section>

      <div className="section-head">
        <div>
          <span className="label">Agente local</span>
          <h2>Runtimes agora</h2>
        </div>
      </div>
      <section className="table">
        <div className="agent thead label">
          <span>Runtime</span>
          <span>CPU</span>
          <span>Memória do processo</span>
          <span>Modelos na memória</span>
          <span>Processos</span>
          <span>CPU · últimos minutos</span>
        </div>
        {agents.length === 0 ? (
          <div className="empty">Nenhum runtime instalado.</div>
        ) : (
          agents.map((a, i) => (
            <div
              key={a.runtime.id}
              className="agent row enter"
              style={{ animationDelay: `${300 + i * 80}ms` }}
            >
              <div>
                <div className="m-id">{a.runtime.displayName}</div>
                <span className="badge" data-s={a.runtime.state}>
                  {stateLabel[a.runtime.state]}
                </span>
              </div>
              <span className="big-cell">{a.processes ? `${a.cpuPercent.toFixed(1)}%` : "—"}</span>
              <span className="big-cell">{a.processes ? formatBytes(a.memoryBytes) : "—"}</span>
              <span className="big-cell">{a.modelBytes ? formatBytes(a.modelBytes) : "—"}</span>
              <span className="cell">{a.processes || "—"}</span>
              <Sparkline
                values={a.cpuHistory}
                color="var(--yellow)"
                label={`CPU de ${a.runtime.displayName}`}
              />
            </div>
          ))
        )}
      </section>
      <p className="foot-note">
        Leituras a cada ~2,5 s direto do sistema operacional. CPU do runtime é a fatia de todos os
        núcleos usada pelos processos dele.
      </p>
    </>
  );
}
