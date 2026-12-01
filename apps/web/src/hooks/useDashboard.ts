import { useCallback, useEffect, useRef, useState } from "react";
import type { Action, ActivityEvent, Metrics, Notice, Snapshot } from "@reator-llm-local/shared";
import { createDaemonClient, DaemonError, type DaemonClient } from "../api/daemon-client.ts";

const MAX_NOTICES = 20;
/** ~6 minutes of samples at the daemon's ~2.5 s pace. */
const MAX_METRICS = 150;

export interface Dashboard {
  snapshot: Snapshot | null;
  connected: boolean;
  /** Newest first. */
  notices: Notice[];
  /** What changed in the Runtimes, kept by the Daemon across restarts; newest first. */
  events: ActivityEvent[];
  /** Real-time samples of the machine and runtime processes, oldest first. */
  metrics: Metrics[];
  perform: (action: Action) => Promise<void>;
  dismissNotice: (id: string) => void;
  /** Asks the Daemon to forget the activity history (the list updates via the stream). */
  clearActivity: () => Promise<void>;
}

let localSeq = 0;

/** All UI state and behaviour. Components only render what this returns. */
export function useDashboard(client?: DaemonClient): Dashboard {
  const clientRef = useRef<DaemonClient>(client ?? createDaemonClient());
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [metrics, setMetrics] = useState<Metrics[]>([]);

  const onMetrics = useCallback((m: Metrics) => {
    setMetrics((prev) => [...prev, m].slice(-MAX_METRICS));
  }, []);

  const pushNotice = useCallback((n: Notice) => {
    setNotices((prev) => [n, ...prev.filter((p) => p.id !== n.id)].slice(0, MAX_NOTICES));
  }, []);

  useEffect(
    () =>
      clientRef.current.connect({
        onSnapshot: setSnapshot,
        onActivity: setEvents,
        onNotice: pushNotice,
        onConnectionChange: setConnected,
        onMetrics,
      }),
    [pushNotice, onMetrics],
  );

  const perform = useCallback(
    async (action: Action) => {
      try {
        await clientRef.current.perform(action);
      } catch (err) {
        // Failed Actions already arrive as notices from the Daemon; show the rest locally.
        // Failed and cancelled Actions already arrive as notices from the Daemon.
        if (
          err instanceof DaemonError &&
          (err.code === "action_failed" || err.code === "cancelled")
        ) {
          return;
        }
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

  const clearActivity = useCallback(async () => {
    try {
      await clientRef.current.clearActivity();
    } catch (err) {
      pushNotice({
        id: `local-${++localSeq}`,
        level: "warning",
        runtimeId: null,
        message: `Não foi possível limpar o histórico: ${err instanceof Error ? err.message : String(err)}`,
        at: new Date().toISOString(),
      });
    }
  }, [pushNotice]);

  return {
    snapshot,
    connected,
    notices,
    events,
    metrics,
    perform,
    dismissNotice,
    clearActivity,
  };
}
