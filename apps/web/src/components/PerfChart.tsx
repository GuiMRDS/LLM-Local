import { useId, useState } from "react";
import { WINDOW_MS, type PerfGraph } from "../logic/performance.ts";

export interface PerfChartProps {
  graph: PerfGraph;
  color: string;
  /** Smaller secondary plot (disk throughput, VRAM). */
  compact?: boolean;
}

const W = 600;
const H = 200;

/**
 * Task Manager's 60 s plot in Reator dress: no box, faint grid, glowing line, the
 * current reading as a pulsing core, crosshair + tooltip on hover. Fills its container.
 */
export function PerfChart({ graph, color, compact = false }: PerfChartProps) {
  const gid = useId();
  const [hover, setHover] = useState<number | null>(null);
  // Same data as a table: for screen readers, and for anyone who wants exact values.
  const [asTable, setAsTable] = useState(false);
  const all = graph.series[0]?.points ?? [];
  const end = all.length ? all[all.length - 1]!.t : 0;
  const x = (t: number) => W - ((end - t) / WINDOW_MS) * W;
  const y = (v: number) => H - (Math.max(0, Math.min(graph.max, v)) / graph.max) * (H - 6) - 3;

  const paths = graph.series.map((s) => {
    let d = "";
    let pen = false;
    for (const p of s.points) {
      if (p.v === null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
      pen = true;
    }
    return d;
  });
  const first = graph.series[0]?.points.filter((p) => p.v !== null) ?? [];
  const area =
    first.length > 1
      ? `${paths[0]}L${x(first[first.length - 1]!.t).toFixed(1)},${H}L${x(first[0]!.t).toFixed(1)},${H}Z`
      : "";
  const lastV = first.length ? first[first.length - 1]!.v! : null;

  const hp = hover !== null ? all[hover] : undefined;
  const hx = hp ? (x(hp.t) / W) * 100 : 0;
  const pct = (v: number) => `${(y(v) / H) * 100}%`;

  return (
    <div className={`pc ${compact ? "compact" : ""}`} style={{ ["--c" as string]: color }}>
      <div className="pc-cap">
        <span>{graph.title}</span>
        <span className="pc-cap-right">
          {!asTable && graph.maxLabel}
          <button
            className="pc-mode"
            aria-pressed={asTable}
            onClick={() => setAsTable((v) => !v)}
            title={asTable ? "Ver como gráfico" : "Ver os valores em tabela"}
          >
            {asTable ? "Gráfico" : "Tabela"}
          </button>
        </span>
      </div>
      {asTable ? (
        <div
          className="pc-table"
          tabIndex={0}
          role="region"
          aria-label={`${graph.title} em tabela`}
        >
          <table>
            <caption>{graph.title}, últimos 60 segundos</caption>
            <thead>
              <tr>
                <th scope="col">Quando</th>
                {graph.series.map((s) => (
                  <th key={s.label} scope="col">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {all
                .map((p, i) => ({ p, i }))
                .reverse()
                .map(({ p, i }) => {
                  const secs = Math.round((end - p.t) / 1000);
                  return (
                    <tr key={p.t}>
                      <th scope="row">{secs === 0 ? "agora" : `há ${secs} s`}</th>
                      {graph.series.map((s) => {
                        const v = s.points[i]?.v ?? null;
                        return <td key={s.label}>{v === null ? "—" : graph.format(v)}</td>;
                      })}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="pc-plot"
          onPointerMove={(e) => {
            if (!all.length) return;
            const r = e.currentTarget.getBoundingClientRect();
            const t = end - (1 - (e.clientX - r.left) / r.width) * WINDOW_MS;
            let best = 0;
            all.forEach((p, i) => {
              if (Math.abs(p.t - t) < Math.abs(all[best]!.t - t)) best = i;
            });
            setHover(best);
          }}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={`${graph.title}, últimos 60 segundos${lastV === null ? "" : `, agora ${graph.format(lastV)}`}. Use o botão Tabela para ver os valores.`}
        >
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
            <defs>
              <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={color} stopOpacity="0.28" />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {Array.from({ length: compact ? 3 : 4 }, (_, i) => {
              const gy = ((i + 1) * H) / (compact ? 4 : 5);
              return <line key={`h${i}`} className="pc-grid" x1="0" x2={W} y1={gy} y2={gy} />;
            })}
            {Array.from({ length: 11 }, (_, i) => (
              <line
                key={`v${i}`}
                className="pc-tick"
                x1={(i * W) / 10}
                x2={(i * W) / 10}
                y1={H - 4}
                y2={H}
              />
            ))}
            <line className="pc-base" x1="0" x2={W} y1={H - 0.5} y2={H - 0.5} />
            {area && <path d={area} fill={`url(#${gid})`} />}
            {paths.map((d, i) => (
              <path
                key={i}
                className="pc-line"
                d={d}
                stroke={color}
                strokeDasharray={graph.series[i]?.dashed ? "6 5" : undefined}
              />
            ))}
            {hp && <line className="pc-cross" x1={x(hp.t)} x2={x(hp.t)} y1="0" y2={H} />}
          </svg>
          {lastV !== null && !hp && <i className="pc-now" style={{ top: pct(lastV) }} />}
          {hp && hp.v !== null && (
            <i className="pc-dot" style={{ left: `${hx}%`, top: pct(hp.v) }} />
          )}
          {hp && (
            <div className="pc-tip" style={{ left: `${Math.min(84, Math.max(16, hx))}%` }}>
              <div className="pc-tip-time">
                {Math.round((end - hp.t) / 1000) === 0
                  ? "agora"
                  : `há ${Math.round((end - hp.t) / 1000)} s`}
              </div>
              {graph.series.map((s) => {
                const v = s.points[hover!]?.v ?? null;
                return (
                  <div key={s.label} className="pc-tip-row">
                    <i className={s.dashed ? "dashed" : undefined} />
                    {s.label} <b>{v === null ? "—" : graph.format(v)}</b>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {!asTable && (
        <div className="pc-cap pc-foot">
          <span>60 s</span>
          {graph.series.length > 1 && (
            <span className="pc-legend">
              {graph.series.map((s) => (
                <span key={s.label}>
                  <i className={s.dashed ? "dashed" : undefined} />
                  {s.label}
                </span>
              ))}
            </span>
          )}
          <span>agora</span>
        </div>
      )}
    </div>
  );
}
