import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";

export type Route = (body: any, req: IncomingMessage) => { status?: number; json: unknown };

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
    const { status = 200, json } = route(body, req);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(json));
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

export const fixtureDir = (...parts: string[]) =>
  path.join(import.meta.dirname, "..", "fixtures", ...parts);
