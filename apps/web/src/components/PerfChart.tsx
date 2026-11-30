import { useId, useState } from "react";
import { WINDOW_MS, type PerfGraph } from "../logic/performance.ts";

export interface PerfChartProps {
  graph: PerfGraph;
  color: string;
  /** Thumbnail for the left list: no grid, labels or hover. */
  mini?: boolean;
  height?: number;
}

const W = 600;

/** Task Manager style plot: last 60 s on x, fixed scale on y, grid, crosshair + tooltip. */
export function PerfChart({ graph, color, mini = false, height = 260 }: PerfChartProps) {
  const gid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const H = mini ? 100 : height;
  const all = graph.series[0]?.points ?? [];
  const end = all.length ? all[all.length - 1]!.t : 0;
  const x = (t: number) => W - ((end - t) / WINDOW_MS) * W;
  const y = (v: number) => H - (Math.max(0, Math.min(graph.max, v)) / graph.max) * H;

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

  const hp = hover !== null ? all[hover] : undefined;
  const hx = hp ? (x(hp.t) / W) * 100 : 0;

  const svg = (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ height: mini ? 40 : H }}>
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={mini ? 0.3 : 0.22} />
          <stop offset="1" stopColor={color} stopOpacity="0.04" />
        </linearGradient>
      </defs>
      {!mini &&
        Array.from({ length: 9 }, (_, i) => (
          <g key={i} className="pc-grid">
            <line x1="0" x2={W} y1={((i + 1) * H) / 10} y2={((i + 1) * H) / 10} />
            <line y1="0" y2={H} x1={((i + 1) * W) / 10} x2={((i + 1) * W) / 10} />
          </g>
        ))}
      {area && <path d={area} fill={`url(#${gid})`} />}
      {paths.map((d, i) => (
        <path
          key={i}
          className="pc-line"
          d={d}
          stroke={color}
          strokeDasharray={graph.series[i]?.dashed ? "6 4" : undefined}
        />
      ))}
      {hp && <line className="pc-cross" x1={x(hp.t)} x2={x(hp.t)} y1="0" y2={H} />}
    </svg>
  );

  if (mini)
    return (
      <div className="pc pc-mini" style={{ ["--c" as string]: color }}>
        {svg}
      </div>
    );

  return (
    <div className="pc" style={{ ["--c" as string]: color }}>
      <div className="pc-cap">
        <span>{graph.title}</span>
        <span>{graph.maxLabel}</span>
      </div>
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
        aria-label={`${graph.title}, últimos 60 segundos`}
      >
        {svg}
        {hp && (
          <div className="pc-tip" style={{ left: `${Math.min(82, Math.max(18, hx))}%` }}>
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
      <div className="pc-cap pc-foot">
        <span>60 segundos</span>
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
        <span>0</span>
      </div>
    </div>
  );
}
