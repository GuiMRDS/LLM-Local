import { useState } from "react";
import type { Metrics, Snapshot } from "@llm-local/shared";
import { formatBytes } from "../logic/present.ts";
import { perfResources, type PerfResource } from "../logic/performance.ts";
import { PerfChart } from "./PerfChart.tsx";

export interface PerformanceViewProps {
  snapshot: Snapshot | null;
  metrics: Metrics[];
}

/** Machine resources in coolant, the local agent (Runtimes) in yellow. */
const colorOf = (r: PerfResource) => (r.group === "agent" ? "var(--yellow)" : "var(--coolant)");

/** "Desempenho": Windows Task Manager layout — resource list left, detail right. */
export function PerformanceView({ snapshot, metrics }: PerformanceViewProps) {
  const [selected, setSelected] = useState("cpu");
  const resources = perfResources(metrics, snapshot?.runtimes ?? []);
  if (!resources.length)
    return <p className="empty">Coletando a primeira leitura do computador…</p>;
  const cur = resources.find((r) => r.key === selected) ?? resources[0]!;
  const color = colorOf(cur);

  const item = (r: PerfResource) => (
    <button
      key={r.key}
      className={`perf-item ${r.key === cur.key ? "on" : ""}`}
      style={{ ["--c" as string]: colorOf(r) }}
      onClick={() => setSelected(r.key)}
      aria-pressed={r.key === cur.key}
    >
      <PerfChart graph={r.graph} color={colorOf(r)} mini />
      <span className="perf-item-text">
        <b>{r.name}</b>
        <span>{r.summary}</span>
      </span>
    </button>
  );

  const machine = resources.filter((r) => r.group === "machine");
  const agents = resources.filter((r) => r.group === "agent");
  const barTotal = cur.bar?.parts.reduce((s, p) => s + p.value, 0) ?? 0;

  return (
    <section className="perf enter">
      <nav className="perf-list" aria-label="Recursos">
        {machine.map(item)}
        {agents.length > 0 && <div className="perf-group label">Agente local</div>}
        {agents.map(item)}
      </nav>

      <div className="perf-main" key={cur.key}>
        <header className="perf-head">
          <h2>{cur.name}</h2>
          <span>{cur.device}</span>
        </header>

        <PerfChart graph={cur.graph} color={color} height={cur.extra ? 220 : 300} />
        {cur.extra && <PerfChart graph={cur.extra} color={color} height={90} />}

        {cur.bar && (
          <div className="perf-bar">
            <div className="pc-cap">
              <span>{cur.bar.label}</span>
            </div>
            <div className="perf-bar-track">
              {cur.bar.parts.map((p) => (
                <span
                  key={p.label}
                  data-tone={p.tone}
                  style={{ flexGrow: p.value / barTotal }}
                  title={`${p.label}: ${formatBytes(p.value)}`}
                />
              ))}
            </div>
            <div className="perf-bar-legend">
              {cur.bar.parts.map((p) => (
                <span key={p.label}>
                  <i data-tone={p.tone} />
                  {p.label} {formatBytes(p.value)}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="perf-bottom">
          <div className="perf-stats">
            {cur.stats.map((s) => (
              <div key={s.label}>
                <span>{s.label}</span>
                <b>{s.value}</b>
              </div>
            ))}
          </div>
          {cur.specs.length > 0 && (
            <dl className="perf-specs">
              {cur.specs.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </section>
  );
}
