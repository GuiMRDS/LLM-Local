import type { Action, Notice, Snapshot } from "@llm-local/shared";
import { formatBytes } from "../logic/present.ts";
import { NoticeList } from "./NoticeList.tsx";
import { RuntimeCard } from "./RuntimeCard.tsx";

export interface DashboardViewProps {
  snapshot: Snapshot | null;
  connected: boolean;
  notices: Notice[];
  onAction: (action: Action) => void;
  onDismissNotice: (id: string) => void;
}

export function DashboardView({
  snapshot,
  connected,
  notices,
  onAction,
  onDismissNotice,
}: DashboardViewProps) {
  return (
    <main className="dashboard">
      <header className="dashboard__header">
        <h1>LLM Local</h1>
        <span className={`conn conn--${connected ? "on" : "off"}`}>
          {connected ? "conectado ao daemon" : "sem conexão com o daemon"}
        </span>
        {snapshot && (
          <span className="sysmem">
            RAM do sistema:{" "}
            {formatBytes(snapshot.system.totalRamBytes - snapshot.system.freeRamBytes)} usados de{" "}
            {formatBytes(snapshot.system.totalRamBytes)}
          </span>
        )}
      </header>
      <NoticeList notices={notices} onDismiss={onDismissNotice} />
      {!snapshot ? (
        <p>Carregando…</p>
      ) : (
        <div className="runtimes">
          {snapshot.runtimes.map((r) => (
            <RuntimeCard key={r.id} runtime={r} onAction={onAction} />
          ))}
        </div>
      )}
    </main>
  );
}
