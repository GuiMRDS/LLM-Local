import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * A route answers with `json`, or streams `chunks` (raw text, e.g. recorded NDJSON or SSE lines)
 * with `chunkDelayMs` between them; `hang: true` then keeps the response open forever (a model
 * that stopped answering), so timeouts and cancelling can be tested.
 */
export type RouteReply =
  | { status?: number; json: unknown }
  | { status?: number; chunks: string[]; chunkDelayMs?: number; hang?: boolean };
export type Route = (body: any, req: IncomingMessage) => RouteReply;

/**
 * Local HTTP server standing in for a Runtime's API.
 * `up = false` makes it drop connections, like a stopped Runtime.
 */
export async function startFakeHttp(routes: Record<string, Route>) {
  const state = { up: true, requests: [] as { method: string; url: string; body: any }[] };
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (!state.up) {
      req.socket.destroy();
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const key = `${req.method} ${req.url}`;
    state.requests.push({ method: req.method!, url: req.url!, body });
    const route = routes[key];
    if (!route) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
      return;
    }
    const reply = route(body, req);
    const status = reply.status ?? 200;
    if ("json" in reply) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(reply.json));
      return;
    }
    res.writeHead(status, { "content-type": "application/x-ndjson" });
    for (const chunk of reply.chunks) {
      if (res.destroyed) return;
      res.write(chunk);
      if (reply.chunkDelayMs) await new Promise((r) => setTimeout(r, reply.chunkDelayMs));
    }
    if (!reply.hang) res.end();
  };
  const server = createServer((req, res) => void handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    state,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export const fixture = (...parts: string[]) =>
  JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "fixtures", ...parts), "utf8"));

/** A recorded stream, as raw text (NDJSON or SSE). */
export const fixtureText = (...parts: string[]) =>
  readFileSync(path.join(import.meta.dirname, "..", "fixtures", ...parts), "utf8");

/** Splits a recorded stream into its lines, newline kept, to send them one by one. */
export const streamLines = (text: string) => text.split(/(?<=\n)/).filter((l) => l.trim());

export const fixtureDir = (...parts: string[]) =>
  path.join(import.meta.dirname, "..", "fixtures", ...parts);
