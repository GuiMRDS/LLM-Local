import { useState } from "react";
import type { Action, ActivityEvent, Metrics, Notice, Snapshot } from "@llm-local/shared";
import { formatBytes } from "../logic/present.ts";
import { ActivityMenu } from "./ActivityMenu.tsx";
import { GaugeDefs } from "./Gauge.tsx";
import { ModelRow } from "./ModelRow.tsx";
import { NoticeList } from "./NoticeList.tsx";
import { RuntimeCard } from "./RuntimeCard.tsx";
import { PerformanceView } from "./PerformanceView.tsx";
import { HistoryView } from "./HistoryView.tsx";

export interface DashboardViewProps {
  snapshot: Snapshot | null;
  connected: boolean;
  notices: Notice[];
  events: ActivityEvent[];
  metrics: Metrics[];
  onAction: (action: Action) => void;
  onDismissNotice: (id: string) => void;
  onClearHistory: () => void;
}

type Filter = "all" | "chat" | "embedding" | "loaded";
const FILTERS: [Filter, string][] = [
  ["all", "Todos"],
  ["chat", "Chat"],
  ["embedding", "Embedding"],
  ["loaded", "Na memória"],
];

/** Title revealed letter by letter (Reator). */
function RevealTitle({ lines }: { lines: string[] }) {
  let i = 0;
  return (
    <h1>
      {lines.map((line, li) => (
        <span key={li} className={li ? "dim" : undefined} style={{ display: "block" }}>
          {[...line].map((ch, ci) => (
            <span key={ci} className="char" style={{ animationDelay: `${i++ * 28}ms` }}>
              {ch === " " ? " " : ch}
            </span>
          ))}
        </span>
      ))}
    </h1>
  );
}

export function DashboardView({
  snapshot,
  connected,
  notices,
  events,
  metrics,
  onAction,
  onDismissNotice,
  onClearHistory,
}: DashboardViewProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const [tab, setTab] = useState<"control" | "usage" | "history">("control");
  const total = snapshot?.system.totalRamBytes ?? 0;
  const used = snapshot ? total - snapshot.system.freeRamBytes : 0;
  const models = snapshot?.runtimes.flatMap((r) => r.models.map((m) => ({ r, m }))) ?? [];
  const visible = models.filter(
    ({ m }) => filter === "all" || (filter === "loaded" ? m.loaded !== null : m.kind === filter),
  );
  const running = snapshot?.runtimes.filter((r) => r.state === "running").length ?? 0;

  return (
    <div className={`wrap view-${tab}`}>
      <GaugeDefs />
      <header className="top">
        <div className="brand">
          <span className="brand-mark" />
          LLM Local
        </div>
        <nav className="chips tabs" aria-label="Seções">
          <button
            className={`chip ${tab === "control" ? "on" : ""}`}
            onClick={() => setTab("control")}
          >
            Controle
          </button>
          <button className={`chip ${tab === "usage" ? "on" : ""}`} onClick={() => setTab("usage")}>
            Desempenho
          </button>
          <button
            className={`chip ${tab === "history" ? "on" : ""}`}
            onClick={() => setTab("history")}
          >
            Histórico
          </button>
        </nav>
        <span
          className={`live ${connected ? "" : "off"}`}
          title={connected ? "Conectado ao daemon em 127.0.0.1:4317" : undefined}
        >
          <i />
          {connected ? "ao vivo" : "sem conexão"}
        </span>
        <span className="spacer" />
        <ActivityMenu events={events} onOpenHistory={() => setTab("history")} />
        {snapshot && (
          <div className="ram">
            <span className="label">RAM</span>
            <div className="ram-bar">
              <span style={{ width: `${(used / total) * 100}%` }} />
            </div>
            <span className="ram-text">
              {formatBytes(used)} / {formatBytes(total)}
            </span>
          </div>
        )}
      </header>

      <main className="view">
        {tab === "usage" ? (
          <PerformanceView snapshot={snapshot} metrics={metrics} />
        ) : tab === "history" ? (
          <HistoryView events={events} snapshot={snapshot} onClear={onClearHistory} />
        ) : !snapshot ? (
          <p className="empty">Conectando ao daemon…</p>
        ) : (
          <>
            <section className="hero">
              <div>
                <span className="label">Painel de runtimes</span>
                <RevealTitle lines={["Seus modelos,", "sob controle."]} />
              </div>
              <div className="stats">
                <div className="stat">
                  <b>{running}</b>
                  <span>ligados</span>
                </div>
                <div className="stat">
                  <b>{models.length}</b>
                  <span>modelos</span>
                </div>
                <div className="stat">
                  <b>{models.filter(({ m }) => m.loaded).length}</b>
                  <span>na memória</span>
                </div>
              </div>
            </section>

            <section className="cores">
              {snapshot.runtimes.map((r, i) => (
                <RuntimeCard
                  key={r.id}
                  runtime={r}
                  totalRamBytes={total}
                  index={i}
                  onAction={onAction}
                />
              ))}
            </section>

            <section className="models">
              <div className="section-head">
                <div>
                  <span className="label">Biblioteca local</span>
                  <h2>Modelos</h2>
                </div>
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
              </div>
              <div className="table">
                <div className="thead label">
                  <span>Modelo</span>
                  <span>Tipo</span>
                  <span>Família</span>
                  <span>Parâm.</span>
                  <span>Quant.</span>
                  <span>Tamanho</span>
                  <span>Memória</span>
                  <span />
                </div>
                <div className="tbody">
                  {visible.length === 0 ? (
                    <div className="empty">Nenhum modelo neste filtro.</div>
                  ) : (
                    visible.map(({ r, m }, i) => (
                      <ModelRow
                        key={`${r.id}/${m.id}`}
                        runtime={r}
                        model={m}
                        index={i}
                        onAction={onAction}
                      />
                    ))
                  )}
                </div>
              </div>
            </section>
          </>
        )}
      </main>
      <NoticeList notices={notices} onDismiss={onDismissNotice} />
    </div>
  );
}
