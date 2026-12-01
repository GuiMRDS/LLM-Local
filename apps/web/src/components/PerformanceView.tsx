import { useState } from "react";
import type { Metrics, Snapshot } from "@reator-llm-local/shared";
import { formatBytes } from "../logic/present.ts";
import { perfResources, type PerfResource } from "../logic/performance.ts";
import { PerfChart } from "./PerfChart.tsx";

export interface PerformanceViewProps {
  snapshot: Snapshot | null;
  metrics: Metrics[];
}

/** Machine resources in coolant, the local agent (Runtimes) in yellow. */
const colorOf = (r: PerfResource) => (r.group === "agent" ? "var(--yellow)" : "var(--coolant)");

const R = 17;
const CIRC = 2 * Math.PI * R;

/** A tiny Reator core: the resource's current level as a ring. */
function Ring({ level }: { level: number | null }) {
  const f = level === null ? 0 : Math.max(0, Math.min(100, level)) / 100;
  return (
    <svg className="ring" viewBox="0 0 44 44" aria-hidden="true">
      <circle cx="22" cy="22" r={R} className="ring-track" />
      <circle
        cx="22"
        cy="22"
        r={R}
        className="ring-arc"
        strokeDasharray={CIRC}
        strokeDashoffset={CIRC * (1 - f)}
      />
      <circle cx="22" cy="22" r="4" className="ring-core" />
    </svg>
  );
}

/**
 * "Desempenho": Windows Task Manager's structure (resource list → detail with 60 s graph,
 * stats and specs) drawn with the Reator DS — rings instead of thumbnails, an open stage
 * instead of boxes.
 */
export function PerformanceView({ snapshot, metrics }: PerformanceViewProps) {
  const [selected, setSelected] = useState("cpu");
  const resources = perfResources(metrics, snapshot?.runtimes ?? []);
  if (!resources.length) {
    return <p className="empty">Coletando a primeira leitura do computador…</p>;
  }
  const cur = resources.find((r) => r.key === selected) ?? resources[0]!;
  const color = colorOf(cur);
  const barTotal = cur.bar?.parts.reduce((s, p) => s + p.value, 0) ?? 0;

  const item = (r: PerfResource) => (
    <button
      key={r.key}
      className={`rail-item ${r.key === cur.key ? "on" : ""}`}
      style={{ ["--c" as string]: colorOf(r) }}
      onClick={() => setSelected(r.key)}
      aria-pressed={r.key === cur.key}
    >
      <Ring level={r.level} />
      <span className="rail-text">
        <b>{r.name}</b>
        <span>{r.summary}</span>
      </span>
    </button>
  );

  return (
    <section className="perf">
      <nav className="perf-rail" aria-label="Recursos">
        <span className="label">Computador</span>
        {resources.filter((r) => r.group === "machine").map(item)}
        {resources.some((r) => r.group === "agent") && <span className="label">Agente local</span>}
        {resources.filter((r) => r.group === "agent").map(item)}
      </nav>

      <div className="stage" key={cur.key} style={{ ["--c" as string]: color }}>
        <header className="stage-head">
          <div>
            <span className="label">{cur.device}</span>
            <h2>{cur.name}</h2>
            {cur.specs.length > 0 && (
              <dl className="stage-specs">
                {cur.specs.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <div className="stage-readout">
            <b>{cur.readout.value}</b>
            <span>{cur.readout.caption}</span>
          </div>
        </header>

        <div className="stage-graphs">
          <PerfChart graph={cur.graph} color={color} />
          {cur.extra && <PerfChart graph={cur.extra} color={color} compact />}
          {cur.bar && (
            <div className="stage-bar">
              <div className="pc-cap">
                <span>{cur.bar.label}</span>
              </div>
              <div className="stage-bar-track">
                {cur.bar.parts.map((p) => (
                  <span
                    key={p.label}
                    data-tone={p.tone}
                    style={{ flexGrow: p.value / barTotal }}
                    title={`${p.label}: ${formatBytes(p.value)}`}
                  />
                ))}
              </div>
              <div className="stage-bar-legend">
                {cur.bar.parts.map((p) => (
                  <span key={p.label}>
                    <i data-tone={p.tone} />
                    {p.label} {formatBytes(p.value)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="stage-stats">
          {cur.stats.map((s) => (
            <div key={s.label}>
              <span className="label">{s.label}</span>
              <b>{s.value}</b>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
