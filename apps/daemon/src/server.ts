import { existsSync } from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import {
  SupervisorError,
  type ActivityLog,
  InvalidServerUrlError,
  type ServerDirectory,
  type MetricsMonitor,
  type RuntimeSupervisor,
} from "@reator-llm-local/core";
import { Action, APP_ID, SSE_EVENTS, type ApiError } from "@reator-llm-local/shared";

export interface ServerOptions {
  supervisor: RuntimeSupervisor;
  /** Real-time machine + runtime process metrics (optional). */
  metrics?: MetricsMonitor;
  /** Persistent history of what changed in the Runtimes (optional). */
  activity?: ActivityLog;
  /** Local AI servers: well-known ports + addresses the user added (optional). */
  servers?: ServerDirectory;
  /** Built web UI (apps/web/dist). Skipped if missing. */
  webDir?: string;
  /** Host headers accepted (DNS-rebinding guard). Default: localhost/127.0.0.1 on `port`. */
  port: number;
  version?: string;
  sseHeartbeatMs?: number;
}

const STATUS: Record<ApiError["error"], number> = {
  bad_request: 400,
  not_found: 404,
  conflict: 409,
  not_allowed: 422,
  /** The Action was cancelled by the user before it finished. */
  cancelled: 409,
  action_failed: 502,
};

export async function buildServer(opts: ServerOptions): Promise<FastifyInstance> {
  const { supervisor } = opts;
  const app = Fastify({ logger: false });
  const allowedHosts = new Set([
    `127.0.0.1:${opts.port}`,
    `localhost:${opts.port}`,
    `[::1]:${opts.port}`,
  ]);

  // Only this machine's own pages may talk to the Daemon: reject foreign Host headers
  // (DNS rebinding) and non-JSON POSTs (cross-site "simple" requests skip CORS preflight).
  app.addHook("onRequest", async (req, reply) => {
    if (!allowedHosts.has(req.headers.host ?? "")) {
      return reply.code(403).send({ error: "bad_request", message: "Host não permitido." });
    }
    if (req.method === "POST" && !req.headers["content-type"]?.startsWith("application/json")) {
      return reply
        .code(415)
        .send({ error: "bad_request", message: "Content-Type deve ser application/json." });
    }
  });

  app.get("/api/health", () => ({ app: APP_ID, version: opts.version ?? "0.0.0" }));

  app.get("/api/snapshot", () => supervisor.getSnapshot());

  app.get("/api/metrics", () => opts.metrics?.latest() ?? null);

  app.get("/api/activity", () => opts.activity?.list() ?? []);

  app.get("/api/servers", () => opts.servers?.list() ?? []);

  /** Checks every address now (the Servidores tab calls it when it opens). */
  app.post("/api/servers/refresh", async () => {
    await opts.servers?.refresh();
    return opts.servers?.list() ?? [];
  });

  app.post("/api/servers", async (req, reply) => {
    const url = (req.body as { url?: unknown } | null)?.url;
    if (!opts.servers || typeof url !== "string") {
      return reply.code(400).send({ error: "bad_request", message: "Informe o endereço (url)." });
    }
    try {
      return await opts.servers.add(url);
    } catch (err) {
      if (err instanceof InvalidServerUrlError) {
        return reply.code(400).send({ error: "bad_request", message: err.message });
      }
      throw err;
    }
  });

  app.post("/api/servers/remove", async (req, reply) => {
    const url = (req.body as { url?: unknown } | null)?.url;
    if (!opts.servers || typeof url !== "string") {
      return reply.code(400).send({ error: "bad_request", message: "Informe o endereço (url)." });
    }
    await opts.servers.remove(url);
    return { ok: true };
  });

  app.post("/api/activity/clear", (_req, reply) => {
    if (!opts.activity)
      return reply.code(404).send({ error: "not_found", message: "Sem histórico." });
    opts.activity.clear();
    return { ok: true };
  });

  app.get("/api/events", (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    const send = (event: string, data: unknown) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send(SSE_EVENTS.snapshot, supervisor.getSnapshot());
    const unsubscribe = supervisor.subscribe((e) => {
      if (e.type === "snapshot") send(SSE_EVENTS.snapshot, e.snapshot);
      if (e.type === "notice") send(SSE_EVENTS.notice, e.notice);
    });
    if (opts.activity) send(SSE_EVENTS.activity, opts.activity.list());
    const unsubscribeActivity = opts.activity?.subscribe((list) => send(SSE_EVENTS.activity, list));
    if (opts.servers) send(SSE_EVENTS.servers, opts.servers.list());
    const unsubscribeServers = opts.servers?.subscribe((list) => send(SSE_EVENTS.servers, list));
    const latest = opts.metrics?.latest();
    if (latest) send(SSE_EVENTS.metrics, latest);
    const unsubscribeMetrics = opts.metrics?.subscribe((m) => send(SSE_EVENTS.metrics, m));
    const ping = setInterval(() => res.write(": ping\n\n"), opts.sseHeartbeatMs ?? 15_000);
    req.raw.on("close", () => {
      unsubscribe();
      unsubscribeMetrics?.();
      unsubscribeActivity?.();
      unsubscribeServers?.();
      clearInterval(ping);
    });
  });

  app.post("/api/actions", async (req, reply) => {
    const parsed = Action.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "bad_request",
        message: parsed.error.issues[0]?.message ?? "Ação inválida.",
      });
    }
    try {
      await supervisor.perform(parsed.data);
      return { ok: true };
    } catch (err) {
      if (err instanceof SupervisorError && err.code === "cancelled") {
        // The user cancelled it: not an error, so no failed request in the browser.
        return { ok: false, cancelled: true, message: err.message };
      }
      if (err instanceof SupervisorError) {
        return reply.code(STATUS[err.code]).send({ error: err.code, message: err.message });
      }
      throw err;
    }
  });

  if (opts.webDir && existsSync(opts.webDir)) {
    await app.register(fastifyStatic, { root: opts.webDir });
  } else {
    app.get("/", (_req, reply) =>
      reply.type("text/html").send("<p>UI não compilada. Rode <code>npm run build</code>.</p>"),
    );
  }

  return app;
}
