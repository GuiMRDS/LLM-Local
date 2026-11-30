import type { TimedEvent } from "../hooks/useDashboard.ts";

const COLOR: Record<TimedEvent["kind"], string> = {
  running: "var(--ok)",
  loaded: "var(--yellow)",
  error: "var(--err)",
  starting: "var(--warn)",
  stopping: "var(--warn)",
  loading: "var(--warn)",
  stopped: "var(--muted)",
  unloaded: "var(--muted)",
};

/** The Reator event strip: what changed this session, newest first. */
export function EventTicker({ events }: { events: TimedEvent[] }) {
  return (
    <section className="log">
      <span className="label">Eventos</span>
      <div className="log-list">
        {events.length === 0 ? (
          <span className="ev">aguardando mudanças…</span>
        ) : (
          events.slice(0, 12).map((e) => (
            <span className="ev" key={e.id}>
              <i style={{ ["--c" as string]: COLOR[e.kind] }} />
              <time>{e.at.toLocaleTimeString("pt-BR")}</time>
              {e.text}
            </span>
          ))
        )}
      </div>
    </section>
  );
}
