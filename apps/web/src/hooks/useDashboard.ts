import { useCallback, useEffect, useRef, useState } from "react";
import type { Action, Metrics, Notice, Snapshot } from "@llm-local/shared";
import { createDaemonClient, DaemonError, type DaemonClient } from "../api/daemon-client.ts";
import { diffRuntimes, type DashboardEvent } from "../logic/present.ts";

const MAX_NOTICES = 20;
const MAX_EVENTS = 30;
/** ~6 minutes of samples at the daemon's ~2.5 s pace. */
const MAX_METRICS = 150;

export interface TimedEvent extends DashboardEvent {
  id: number;
  at: Date;
}

export interface Dashboard {
  snapshot: Snapshot | null;
  connected: boolean;
  /** Newest first. */
  notices: Notice[];
  /** What changed during this session, newest first. */
  events: TimedEvent[];
  /** Real-time samples of the machine and runtime processes, oldest first. */
  metrics: Metrics[];
  perform: (action: Action) => Promise<void>;
  dismissNotice: (id: string) => void;
}

let localSeq = 0;
let eventSeq = 0;

/** All UI state and behaviour. Components only render what this returns. */
export function useDashboard(client?: DaemonClient): Dashboard {
  const clientRef = useRef<DaemonClient>(client ?? createDaemonClient());
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [events, setEvents] = useState<TimedEvent[]>([]);
  const [metrics, setMetrics] = useState<Metrics[]>([]);
  const prevRef = useRef<Snapshot | null>(null);

  const onMetrics = useCallback((m: Metrics) => {
    setMetrics((prev) => [...prev, m].slice(-MAX_METRICS));
  }, []);

  // Each snapshot is compared with the previous one; changes become events.
  const onSnapshot = useCallback((next: Snapshot) => {
    const fresh = diffRuntimes(prevRef.current?.runtimes ?? null, next.runtimes);
    prevRef.current = next;
    setSnapshot(next);
    if (fresh.length) {
      const at = new Date();
      setEvents((prev) =>
        [...fresh.reverse().map((e) => ({ ...e, id: ++eventSeq, at })), ...prev].slice(
          0,
          MAX_EVENTS,
        ),
      );
    }
  }, []);

  const pushNotice = useCallback((n: Notice) => {
    setNotices((prev) => [n, ...prev.filter((p) => p.id !== n.id)].slice(0, MAX_NOTICES));
  }, []);

  useEffect(
    () =>
      clientRef.current.connect({
        onSnapshot,
        onNotice: pushNotice,
        onConnectionChange: setConnected,
        onMetrics,
      }),
    [pushNotice, onSnapshot, onMetrics],
  );

  const perform = useCallback(
    async (action: Action) => {
      try {
        await clientRef.current.perform(action);
      } catch (err) {
        // Failed Actions already arrive as notices from the Daemon; show the rest locally.
        if (err instanceof DaemonError && err.code === "action_failed") return;
        pushNotice({
          id: `local-${++localSeq}`,
          level: "warning",
          runtimeId: action.runtimeId,
          message: err instanceof Error ? err.message : String(err),
          at: new Date().toISOString(),
        });
      }
    },
    [pushNotice],
  );

  const dismissNotice = useCallback(
    (id: string) => setNotices((prev) => prev.filter((n) => n.id !== id)),
    [],
  );

  return { snapshot, connected, notices, events, metrics, perform, dismissNotice };
}
