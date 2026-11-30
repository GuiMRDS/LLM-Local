import { useEffect, useRef, useState } from "react";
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

const time = (d: Date) => d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/**
 * Top-bar activity: the latest event in one still line, plus a button that opens the
 * session history. New events since the last look show as a count.
 */
export function ActivityMenu({ events }: { events: TimedEvent[] }) {
  const [open, setOpen] = useState(false);
  const [seenId, setSeenId] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const last = events[0];
  const unread = events.filter((e) => e.id > seenId).length;

  // Opening or closing the list counts as having seen everything in it.
  const lastId = last?.id ?? 0;
  const close = () => {
    setOpen(false);
    setSeenId(lastId);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        setOpen(false);
        setSeenId(lastId);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSeenId(lastId);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, lastId]);

  return (
    <div className="activity" ref={root}>
      <button
        className={`activity-btn ${open ? "on" : ""}`}
        onClick={() => {
          if (open) close();
          else {
            setOpen(true);
            setSeenId(lastId);
          }
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Atividade desta sessão"
      >
        {last ? (
          <span className="activity-last" key={last.id}>
            <i style={{ ["--c" as string]: COLOR[last.kind] }} />
            <time>{time(last.at)}</time>
            <span>{last.text}</span>
          </span>
        ) : (
          <span className="activity-last idle">sem atividade ainda</span>
        )}
        <span className="activity-label">
          Atividade
          {unread > 0 && !open && <b aria-label={`${unread} novas`}>{unread}</b>}
        </span>
      </button>

      {open && (
        <div className="activity-pop" role="dialog" aria-label="Atividade desta sessão">
          <div className="activity-head">
            <b>Atividade</b>
            <span>desde que esta página abriu</span>
          </div>
          {events.length === 0 ? (
            <p className="activity-empty">
              Nada mudou ainda. Ligar, desligar, carregar e descarregar aparecem aqui, inclusive
              quando o runtime faz isso sozinho.
            </p>
          ) : (
            <ol className="activity-list">
              {events.map((e) => (
                <li key={e.id}>
                  <i style={{ ["--c" as string]: COLOR[e.kind] }} />
                  <time>{e.at.toLocaleTimeString("pt-BR")}</time>
                  <span>{e.text}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
