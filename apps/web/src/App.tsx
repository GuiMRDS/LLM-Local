import { useDashboard } from "./hooks/useDashboard.ts";
import { DashboardView } from "./components/DashboardView.tsx";

/** Wires logic (hook) to visuals (components). The only place they meet. */
export function App() {
  const d = useDashboard();
  return (
    <DashboardView
      snapshot={d.snapshot}
      connected={d.connected}
      notices={d.notices}
      events={d.events}
      metrics={d.metrics}
      onAction={(action) => void d.perform(action)}
      onDismissNotice={d.dismissNotice}
      onClearHistory={() => void d.clearActivity()}
    />
  );
}
