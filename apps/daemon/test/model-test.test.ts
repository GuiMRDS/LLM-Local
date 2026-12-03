import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  createActivityLog,
  createServerDirectory,
  createSupervisor,
  type ActivityLog,
  type RuntimeSupervisor,
} from "@reator-llm-local/core";
import { FakeProvider, fakeModel } from "@reator-llm-local/core/testing";
import { ModelTestEvent } from "@reator-llm-local/shared";
import { buildServer } from "../src/server.ts";

// Teste de modelo over HTTP (ADR-0010): body validation, NDJSON stream, the Runtime's lock,
// the guards, the Histórico without text, cancel on disconnect, and the Servidores route.

const PORT = 4317;
const HOST = { host: `127.0.0.1:${PORT}` };
const json = { ...HOST, "content-type": "application/json" };
const SLASH_ID = "qwen/qwen3-4b";
const testUrl = (modelId: string, runtimeId = "ollama") =>
  `/api/models/${encodeURIComponent(runtimeId)}/${encodeURIComponent(modelId)}/test`;
const lines = (body: string) =>
  body
    .trim()
    .split("\n")
    .map((l) => ModelTestEvent.parse(JSON.parse(l)));

describe("Teste de modelo routes", () => {
  let provider: FakeProvider;
  let supervisor: RuntimeSupervisor;
  let activity: ActivityLog;
  let app: FastifyInstance;

  beforeEach(async () => {
    provider = new FakeProvider({
      id: "ollama",
      displayName: "Ollama",
      running: true,
      models: [
        fakeModel("chat-1"),
        fakeModel("embed-1", { kind: "embedding" }),
        fakeModel(SLASH_ID),
      ],
    });
    supervisor = createSupervisor({
      providers: [provider],
      systemMemory: () => ({ totalRamBytes: 1, freeRamBytes: 1 }),
    });
    await supervisor.start();
    for (const m of ["chat-1", "embed-1", SLASH_ID]) {
      await supervisor.perform({ kind: "load", runtimeId: "ollama", modelId: m });
    }
    activity = createActivityLog();
    app = await buildServer({ supervisor, activity, port: PORT });
  });
  afterEach(async () => {
    await app.close();
    await supervisor.dispose();
  });

  const post = (url: string, payload: unknown, headers: Record<string, string> = json) =>
    app.inject({ method: "POST", url, headers, payload: JSON.stringify(payload) });

  it("streams NDJSON: tokens, then one result; records the test without its text", async () => {
    provider.testScript = { tokens: ["O", "K"] };
    const res = await post(testUrl("chat-1"), { prompt: "  Diga só OK  " });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/x-ndjson");
    expect(lines(res.body).map((e) => e.type)).toEqual(["token", "token", "result"]);
    expect(provider.prompts).toEqual(["Diga só OK"]);
    const [event] = activity.list();
    expect(event).toMatchObject({
      kind: "tested",
      runtimeId: "ollama",
      modelId: "chat-1",
      text: "chat-1 testado · 42,5 tokens/s",
    });
    expect(JSON.stringify(activity.list())).not.toContain("Diga só OK");
    expect(JSON.stringify(activity.list())).not.toMatch(/"O"|"K"/);
  });

  it("uses the default question and supports model ids with a slash (URL-encoded)", async () => {
    const res = await post(testUrl(SLASH_ID), {});
    expect(lines(res.body).at(-1)).toMatchObject({ result: { outcome: "ok" } });
    expect(provider.prompts).toEqual(["Responda apenas: OK"]);
  });

  it("validates the body: empty or over 500 characters is 400; 500 is fine", async () => {
    const empty = await post(testUrl("chat-1"), { prompt: "   " });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ error: "bad_request", message: "Escreva a pergunta de teste." });
    const long = await post(testUrl("chat-1"), { prompt: "a".repeat(501) });
    expect(long.statusCode).toBe(400);
    expect(long.json().message).toBe("A pergunta de teste tem no máximo 500 caracteres.");
    expect((await post(testUrl("chat-1"), { prompt: "a".repeat(500) })).statusCode).toBe(200);
    expect((await post(testUrl("chat-1"), { prompt: 42 })).statusCode).toBe(400);
  });

  it("keeps the guards: foreign Host is 403, non-JSON is 415", async () => {
    const foreign = await post(testUrl("chat-1"), {}, { ...json, host: "evil.example:4317" });
    expect(foreign.statusCode).toBe(403);
    const plain = await post(testUrl("chat-1"), {}, { ...HOST, "content-type": "text/plain" });
    expect(plain.statusCode).toBe(415);
    expect(provider.prompts).toEqual([]);
  });

  it("maps refusals to HTTP codes: unknown 404, not loaded 422, during a load 409", async () => {
    expect((await post(testUrl("ghost"), {})).statusCode).toBe(404);
    expect((await post(testUrl("chat-1", "nope"), {})).statusCode).toBe(404);
    await supervisor.perform({ kind: "unload", runtimeId: "ollama", modelId: "chat-1" });
    const notLoaded = await post(testUrl("chat-1"), {});
    expect(notLoaded.statusCode).toBe(422);
    expect(notLoaded.json().message).toBe("Carregue o modelo para testar.");

    provider.hold("load");
    const loading = supervisor.perform({ kind: "load", runtimeId: "ollama", modelId: "chat-1" });
    const during = await post(testUrl(SLASH_ID), {});
    expect(during.statusCode).toBe(409);
    expect(during.json().error).toBe("conflict");
    provider.release("load");
    await loading;
    expect(activity.list()).toEqual([]);
  });

  it("refuses an unload while a test runs (409)", async () => {
    provider.hold("test");
    const testing = post(testUrl("chat-1"), {});
    await new Promise((r) => setTimeout(r, 20));
    const unload = await post("/api/actions", {
      kind: "unload",
      runtimeId: "ollama",
      modelId: "chat-1",
    });
    expect(unload.statusCode).toBe(409);
    provider.release("test");
    expect((await testing).statusCode).toBe(200);
  });

  it("tests an embedding model and records its dimensions", async () => {
    const res = await post(testUrl("embed-1"), {});
    expect(lines(res.body)).toEqual([
      {
        type: "result",
        result: expect.objectContaining({ testKind: "embedding", dimensions: 768 }),
      },
    ]);
    expect(activity.list()[0]!.text).toBe("embed-1 testado · 768 dimensões");
  });

  it("cancels the test when the client goes away (Cancelar / closed tab)", async () => {
    await app.listen({ port: 0, host: "127.0.0.1" });
    const port = (app.server.address() as AddressInfo).port;
    provider.hold("test");
    await new Promise<void>((resolve) => {
      const req = request(
        { port, method: "POST", path: testUrl("chat-1"), headers: json },
        (res) => {
          res.once("data", () => {
            req.destroy(); // the first token arrived: the user presses Cancelar
            resolve();
          });
        },
      );
      req.end(JSON.stringify({}));
    });
    for (let i = 0; i < 50 && supervisor.getSnapshot().runtimes[0]!.pendingAction; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(supervisor.getSnapshot().runtimes[0]!.pendingAction).toBeNull();
    expect(provider.calls).toContain("cancelled:test:chat-1");
    expect(activity.list()).toEqual([]); // cancelled tests aren't recorded
  });
});

describe("Teste de modelo on Servidores", () => {
  let fake: Server;
  let app: FastifyInstance;
  let activity: ActivityLog;
  let supervisor: RuntimeSupervisor;
  let base: string;

  beforeEach(async () => {
    // An OpenAI-compatible server that isn't a Runtime (say, llama.cpp on another machine).
    fake = createServer((req, res) => {
      if (req.url === "/v1/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "llama-3.2-3b" }] }));
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n');
        res.end("data: [DONE]\n\n");
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const servers = createServerDirectory({
      known: [],
      store: { load: async () => [base], save: async () => {} },
    });
    await servers.start();
    supervisor = createSupervisor({
      providers: [],
      systemMemory: () => ({ totalRamBytes: 1, freeRamBytes: 1 }),
    });
    activity = createActivityLog();
    app = await buildServer({ supervisor, activity, servers, port: PORT });
  });
  afterEach(async () => {
    await app.close();
    await new Promise((r) => fake.close(r));
  });

  const post = (payload: unknown) =>
    app.inject({
      method: "POST",
      url: "/api/servers/test",
      headers: json,
      payload: JSON.stringify(payload),
    });

  it("streams the test and records it under the server, without text", async () => {
    const res = await post({ url: base, modelId: "llama-3.2-3b", prompt: "Diga OK" });
    expect(res.statusCode).toBe(200);
    expect(lines(res.body).map((e) => e.type)).toEqual(["token", "result"]);
    expect(lines(res.body).at(-1)).toMatchObject({
      result: { outcome: "ok", mayLoad: true, estimated: true },
    });
    expect(activity.list()[0]).toMatchObject({
      kind: "tested",
      runtimeId: null,
      server: { url: base },
      modelId: "llama-3.2-3b",
    });
    expect(JSON.stringify(activity.list())).not.toContain("Diga OK");
  });

  it("only tests listed addresses and models", async () => {
    expect((await post({ url: "http://10.1.2.3:8080", modelId: "x" })).statusCode).toBe(404);
    expect((await post({ url: base, modelId: "ghost" })).statusCode).toBe(404);
    expect((await post({ url: base })).statusCode).toBe(400);
    expect(
      (await post({ url: base, modelId: "llama-3.2-3b", prompt: "a".repeat(501) })).statusCode,
    ).toBe(400);
  });
});
