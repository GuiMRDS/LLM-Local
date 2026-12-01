import { useEffect, useState } from "react";
import type { LocalServer } from "@reator-llm-local/shared";
import { endpointsOf, isLocalAddress, sortServers, sourceLabel } from "../logic/servers.ts";
import { Icon } from "./Icon.tsx";

export interface ServersViewProps {
  servers: LocalServer[];
  onRefresh: () => void;
  /** Resolves to an error message, or null when the address was added. */
  onAdd: (url: string) => Promise<string | null>;
  onRemove: (url: string) => void;
}

/** One address with a copy button ("Copiado" for a moment after clicking). */
function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <div className="srv-endpoint">
      <span className="label">{label}</span>
      <code>{value}</code>
      <button
        className="srv-copy"
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => setCopied(true));
        }}
        aria-label={`Copiar ${label}: ${value}`}
      >
        {copied ? "Copiado" : "Copiar"}
      </button>
    </div>
  );
}

/**
 * "Servidores": every local AI server that answers — here or on another machine the user
 * added — with the addresses to paste into other apps. Read-only: nothing is started here.
 */
export function ServersView({ servers, onRefresh, onAdd, onRemove }: ServersViewProps) {
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Fresh check when the tab opens (the Daemon also checks every 15 s).
  useEffect(() => onRefresh(), [onRefresh]);

  const list = sortServers(servers);
  const online = list.filter((s) => s.online).length;

  return (
    <section className="srv">
      <header className="view-head">
        <div>
          <span className="label">{online} respondendo · endereços para conectar seus apps</span>
          <h2>Servidores</h2>
        </div>
        <form
          className="srv-add"
          onSubmit={(e) => {
            e.preventDefault();
            if (!address.trim()) return;
            setBusy(true);
            void onAdd(address).then((err) => {
              setBusy(false);
              setError(err);
              if (!err) setAddress("");
            });
          }}
        >
          <input
            value={address}
            onChange={(e) => {
              setAddress(e.target.value);
              setError(null);
            }}
            placeholder="http://192.168.0.50:11434"
            aria-label="Endereço de um servidor de IA"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "srv-add-error" : undefined}
          />
          <button className="btn sm primary" disabled={busy || !address.trim()}>
            Adicionar
          </button>
          <button type="button" className="btn sm" onClick={onRefresh}>
            Verificar agora
          </button>
          {error && (
            <span className="srv-error" id="srv-add-error" role="alert">
              {error}
            </span>
          )}
        </form>
      </header>

      <div className="table srv-list">
        <div className="tbody">
          {list.length === 0 ? (
            <div className="empty">
              Nenhum servidor de IA respondendo. Ligue um no Controle ou adicione um endereço.
            </div>
          ) : (
            list.map((s) => (
              <article
                key={s.url}
                className="srv-row"
                data-online={s.online || undefined}
                aria-label={s.name}
              >
                <div className="srv-id">
                  <div className="srv-name">
                    <i aria-hidden="true" />
                    <b>{s.name}</b>
                    <span className="srv-state">{s.online ? "respondendo" : "sem resposta"}</span>
                  </div>
                  <div className="m-rt">
                    {sourceLabel(s)}
                    {!isLocalAddress(s.url) && " · outra máquina"}
                    {s.version && ` · v${s.version}`}
                  </div>
                </div>

                <div className="srv-endpoints">
                  {s.online ? (
                    endpointsOf(s).map((e) => <CopyField key={e.label} {...e} />)
                  ) : (
                    <CopyField label="Endereço" value={s.url} />
                  )}
                </div>

                <div className="srv-models">
                  <span className="label">
                    {s.models.length} modelo{s.models.length === 1 ? "" : "s"}
                  </span>
                  <div>
                    {s.models.slice(0, 4).map((m) => (
                      <span key={m} className="srv-chip">
                        {m}
                      </span>
                    ))}
                    {s.models.length > 4 && (
                      <span className="srv-chip more">+{s.models.length - 4}</span>
                    )}
                  </div>
                </div>

                <div className="srv-actions">
                  {s.source === "manual" && (
                    <button
                      className="btn sm"
                      onClick={() => onRemove(s.url)}
                      aria-label={`Remover ${s.url}`}
                    >
                      <Icon name="x" size={14} />
                      Remover
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
      <p className="foot-note">
        Só leitura: o Reator consulta estes endereços a cada 15 s e nunca liga ou desliga um
        servidor que não controla. Portas verificadas nesta máquina: 11434, 1234, 8080, 8000, 5000,
        5001, 1337, 4891.
      </p>
    </section>
  );
}
