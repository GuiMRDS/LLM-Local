import type { ReactNode } from "react";

const SIZE = 170;
const R = 74;
const CIRC = 2 * Math.PI * R;

/** The Reator core ring: memory held by a Runtime's models (0..1), yellow halo when running. */
export function Gauge({ fraction, children }: { fraction: number; children: ReactNode }) {
  return (
    <div className="gauge">
      <div className="halo" />
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <circle className="ticks" cx={SIZE / 2} cy={SIZE / 2} r={82} fill="none" strokeWidth={5} />
        <circle className="track" cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={3} />
        <circle
          className="arc"
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={R}
          fill="none"
          strokeWidth={6}
          strokeDasharray={CIRC}
          style={{ strokeDashoffset: CIRC * (1 - fraction) }}
        />
        <circle className="spin" cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={6} />
      </svg>
      <div className="gauge-center">{children}</div>
    </div>
  );
}

/** Gradient used by every memory meter (coolant blue → yellow). Render once per page. */
export function GaugeDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
      <defs>
        <linearGradient id="mem" x1="0" x2="1">
          <stop offset="0" stopColor="#3fd8ff" />
          <stop offset="1" stopColor="#fcd34d" />
        </linearGradient>
      </defs>
    </svg>
  );
}
