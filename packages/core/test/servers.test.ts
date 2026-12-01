import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { LocalServer } from "@reator-llm-local/shared";
import {
  createServerDirectory,
  normalizeServerUrl,
  probeServer,
  type ServerStore,
} from "../src/servers.ts";

/** A tiny HTTP server answering fixed JSON per path (404 elsewhere). */
async function fakeServer(
  routes: Record<string, unknown>,
): Promise<{ port: number; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const body = routes[req.url ?? ""];
    if (body === undefined) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((r) => server.close(() => r())),
  };
}

const ollamaRoutes = {
  "/api/version": { version: "0.32.15" },
  "/api/tags": { models: [{ name: "qwen3:8b" }, { name: "nomic-embed-text:latest" }] },
  "/v1/models": { data: [{ id: "qwen3:8b" }] },
};
const openaiRoutes = { "/v1/models": { data: [{ id: "llama-3.2-3b" }] } };

describe("local AI servers", () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });
  const serve = async (routes: Record<string, unknown>) => {
    const s = await fakeServer(routes);
    closers.push(s.close);
    return s.port;
  };

  it("recognizes Ollama and OpenAI-compatible APIs, and ignores what isn't an AI API", async () => {
    const ollama = await serve(ollamaRoutes);
    const openai = await serve(openaiRoutes);
    const other = await serve({ "/": { hello: "world" } });
    expect(await probeServer(`http://127.0.0.1:${ollama}`)).toEqual({
      apis: ["ollama", "openai"],
      version: "0.32.15",
      models: ["nomic-embed-text:latest", "qwen3:8b"],
    });
    expect(await probeServer(`http://127.0.0.1:${openai}`)).toEqual({
      apis: ["openai"],
      version: null,
      models: ["llama-3.2-3b"],
    });
    expect(await probeServer(`http://127.0.0.1:${other}`)).toBeNull();
  });

  it("normalizes addresses: base URL only, http(s) only, no credentials", () => {
    expect(normalizeServerUrl("192.168.0.50:11434")).toBe("http://192.168.0.50:11434");
    expect(normalizeServerUrl("http://localhost:1234/v1/")).toBe("http://localhost:1234");
    expect(normalizeServerUrl("https://ia.casa.lan")).toBe("https://ia.casa.lan");
    expect(normalizeServerUrl("ftp://host")).toBeNull();
    expect(normalizeServerUrl("http://user:pass@host:1")).toBeNull();
    expect(normalizeServerUrl("não é endereço")).toBeNull();
  });

  it("lists known ports only while they answer; added addresses always, and they persist", async () => {
    const ollama = await serve(ollamaRoutes);
    const remote = await serve(openaiRoutes);
    let saved: string[] = [];
    const store: ServerStore = { load: async () => saved, save: async (u) => void (saved = u) };
    const dir = createServerDirectory({
      store,
      known: [
        { name: "Ollama", port: ollama, runtimeId: "ollama" },
        { name: "vLLM", port: 1 }, // nothing listens here
      ],
    });
    const seen: LocalServer[][] = [];
    dir.subscribe((s) => seen.push(s));
    await dir.start();
    expect(dir.list().map((s) => [s.name, s.online, s.runtimeId])).toEqual([
      ["Ollama", true, "ollama"],
    ]);

    const added = await dir.add(`127.0.0.1:${remote}`);
    expect(added).toMatchObject({ source: "manual", online: true, apis: ["openai"] });
    expect(saved).toEqual([`http://127.0.0.1:${remote}`]);
    await expect(dir.add("ftp://nope")).rejects.toThrow(/Endereço inválido/);

    // An added address that stops answering stays listed, offline.
    await dir.add("http://127.0.0.1:1");
    expect(dir.list().find((s) => s.url === "http://127.0.0.1:1")).toMatchObject({
      online: false,
      models: [],
    });

    await dir.remove("http://127.0.0.1:1");
    expect(saved).toEqual([`http://127.0.0.1:${remote}`]);
    expect(seen.length).toBeGreaterThan(1);
    dir.stop();
  });
});
