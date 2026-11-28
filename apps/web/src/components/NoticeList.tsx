import type { Notice } from "@llm-local/shared";

export interface NoticeListProps {
  notices: Notice[];
  onDismiss: (id: string) => void;
}

export function NoticeList({ notices, onDismiss }: NoticeListProps) {
  if (notices.length === 0) return null;
  return (
    <ul className="notices" aria-label="Avisos">
      {notices.map((n) => (
        <li key={n.id} className={`notice notice--${n.level}`}>
          <span>{n.message}</span>
          <button aria-label="Dispensar" onClick={() => onDismiss(n.id)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
