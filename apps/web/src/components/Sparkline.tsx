import { useId, useState } from "react";

export interface SparklineProps {
  /** 0..100 values, oldest first; null = no reading. */
  values: (number | null)[];
  /** Sample spacing in seconds, for the hover label ("há 12 s"). */
  stepSeconds?: number;
  color?: string;
  label: string;
}

const W = 300;
const H = 64;

/** Single-series area line on a fixed 0–100 scale, with crosshair + tooltip on hover. */
export function Sparkline({
  values,
  stepSeconds = 2.5,
  color = "var(--coolant)",
  label,
}: SparklineProps) {
  const gid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const n = values.length;
  const x = (i: number) => (n <= 1 ? W : (i / (n - 1)) * W);
  const y = (v: number) => H - 2 - (Math.max(0, Math.min(100, v)) / 100) * (H - 4);

  // Gaps (null) break the line instead of being drawn as zero.
  let line = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) return void (pen = false);
    line += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  const firstIdx = values.findIndex((v) => v !== null);
  const lastIdx = n - 1 - [...values].reverse().findIndex((v) => v !== null);
  const area =
    firstIdx >= 0 && !values.slice(firstIdx).includes(null)
      ? `${line}L${x(lastIdx).toFixed(1)},${H}L${x(firstIdx).toFixed(1)},${H}Z`
      : "";

  const h = hover !== null && values[hover] !== undefined ? hover : null;
  const hv = h !== null ? (values[h] ?? null) : null;
  const ago = h !== null ? Math.round((n - 1 - h) * stepSeconds) : 0;

  return (
    <div
      className="spark"
      style={{ ["--c" as string]: color }}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        if (n > 1) setHover(Math.round(((e.clientX - r.left) / r.width) * (n - 1)));
      }}
      onPointerLeave={() => setHover(null)}
      role="img"
      aria-label={`${label}: histórico dos últimos ${Math.round(n * stepSeconds)} s`}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".22" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line className="spark-grid" x1="0" x2={W} y1={y(50)} y2={y(50)} />
        {area && <path d={area} fill={`url(#${gid})`} />}
        <path className="spark-line" d={line} />
        {h !== null && <line className="spark-cross" x1={x(h)} x2={x(h)} y1="0" y2={H} />}
      </svg>
      {h !== null && (
        <>
          {hv !== null && (
            <i
              className="spark-dot"
              style={{ left: `${(x(h) / W) * 100}%`, top: `${(y(hv) / H) * 100}%` }}
            />
          )}
          <span
            className="spark-tip"
            style={{ left: `${Math.min(80, Math.max(20, (x(h) / W) * 100))}%` }}
          >
            <b>{hv === null ? "—" : `${Math.round(hv)}%`}</b> {ago === 0 ? "agora" : `há ${ago} s`}
          </span>
        </>
      )}
    </div>
  );
}
