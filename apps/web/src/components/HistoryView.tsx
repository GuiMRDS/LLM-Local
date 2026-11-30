import { useEffect, useState } from "react";
import type { ActivityEvent, Snapshot } from "@llm-local/shared";
import {
  activityColor,
  eventDetails,
  formatDuration,
  groupByDay,
  modelUsage,
} from "../logic/history.ts";
import { formatBytes } from "../logic/present.ts";
import { Icon } from "./Icon.tsx";

export interface HistoryViewProps {
  events: ActivityEvent[];
  snapshot: Snapshot | null;
  onClear: () => void;
}

type Filter = "all" | "models" | "runtimes";
const FILTERS: [Filter, string][] = [
  ["all", "Tudo"],
  ["models", "Modelos"],
  ["runtimes", "Runtimes"],
];

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const ago = (iso: string, now: number) => `há ${formatDuration(now - Date.parse(iso))}`;

/** "Histórico": usage per model, then the full timeline; clearing asks for confirmation. */
export function HistoryView({ events, snapshot, onClear }: HistoryViewProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [confirming, setConfirming] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Open sessions ("na memória há 12 min") keep counting.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  // The confirm button gives up after a few seconds.
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 5000);
    return () => clearTimeout(t);
  }, [confirming]);

  const runtimes = snapshot?.runtimes ?? [];
  const usage = modelUsage(events, runtimes, now);
  const visible = events.filter((e) =>
    filter === "all" ? true : filter === "models" ? !!e.modelId : !e.modelId,
  );
  const days = groupByDay(visible, now);
  const nameOf = (id: string) => runtimes.find((r) => r.id === id)?.displayName ?? id;

  return (
    <>
      <section className="table hist-usage enter">
        <div className="hist-bar">
          <div>
            <span className="label">Uso por modelo</span>
            <p>Quantas vezes carregou, quanto tempo ficou na memória e quanto trabalhou.</p>
          </div>
        </div>
        <div className="hist-row thead label">
          <span>Modelo</span>
          <span>Carregado</span>
          <span>Na memória</span>
          <span>Em uso</span>
          <span>Última vez</span>
        </div>
        {usage.length === 0 ? (
          <div className="empty">Nenhum modelo foi carregado ou descarregado ainda.</div>
        ) : (
          usage.map((u) => (
            <div
              key={`${u.runtimeId}/${u.modelId}`}
              className="hist-row row"
              data-loaded={u.loadedSince ? true : undefined}
            >
              <div>
                <div className="m-id">{u.modelId}</div>
                <div className="m-rt">
                  {u.runtimeName}
                  {u.spec && ` · ${u.spec}`}
                  {u.bytes !== null && ` · ${formatBytes(u.bytes)}`}
                </div>
              </div>
              <span className="big-cell">{u.loads}×</span>
              <span className="big-cell">{formatDuration(u.inMemoryMs)}</span>
              <span className="big-cell">{u.activeMs ? formatDuration(u.activeMs) : "—"}</span>
              <span className="cell">
                {u.loadedSince ? (
                  <span className="hist-live">
                    <i /> na memória agora
                  </span>
                ) : (
                  ago(u.lastAt, now)
                )}
              </span>
            </div>
          ))
        )}
      </section>

      <div className="section-head">
        <div>
          <span className="label">Linha do tempo</span>
          <h2>
            {events.length} evento{events.length === 1 ? "" : "s"}
          </h2>
        </div>
        <div className="hist-actions">
          <div className="chips">
            {FILTERS.map(([f, label]) => (
              <button
                key={f}
                className={`chip ${filter === f ? "on" : ""}`}
                onClick={() => setFilter(f)}
              >
                {label}
              </button>
            ))}
          </div>
          {confirming ? (
            <>
              <button className="btn sm" onClick={() => setConfirming(false)}>
                Cancelar
              </button>
              <button
                className="btn sm danger"
                onClick={() => {
                  setConfirming(false);
                  onClear();
                }}
              >
                <Icon name="x" size={14} />
                Apagar {events.length} evento{events.length === 1 ? "" : "s"}
              </button>
            </>
          ) : (
            <button
              className="btn sm"
              disabled={events.length === 0}
              onClick={() => setConfirming(true)}
            >
              <Icon name="x" size={14} />
              Limpar histórico
            </button>
          )}
        </div>
      </div>

      <section className="table hist-timeline">
        {days.length === 0 ? (
          <div className="empty">
            {events.length === 0
              ? "Histórico vazio. Ligar, desligar, carregar e descarregar aparecem aqui."
              : "Nada neste filtro."}
          </div>
        ) : (
          days.map((d) => (
            <div key={d.label} className="hist-day">
              <div className="hist-day-label label">{d.label}</div>
              <ol>
                {d.events.map((e) => {
                  const details = eventDetails(e);
                  return (
                    <li key={e.id}>
                      <time dateTime={e.at}>{time(e.at)}</time>
                      <i style={{ ["--c" as string]: activityColor[e.kind] }} />
                      <div>
                        <div className="hist-text">
                          {e.text}
                          {e.modelId && <span className="hist-rt"> · {nameOf(e.runtimeId)}</span>}
                        </div>
                        {details.length > 0 && (
                          <div className="hist-details">
                            {details.map((x) => (
                              <span key={x}>{x}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ))
        )}
      </section>
      <p className="foot-note">
        Salvo pelo daemon (últimos 200 eventos). "Em uso" é o tempo em que o runtime estava
        trabalhando (GPU acima de 10% ou CPU acima de 20%) com o modelo na memória; só é conhecido
        quando o modelo sai da memória.
      </p>
    </>
  );
}
