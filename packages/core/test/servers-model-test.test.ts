import { afterEach, describe, expect, it } from "vitest";
import type { ModelTestEvent } from "@reator-llm-local/shared";
import { createServerDirectory, type ServerDirectory } from "../src/servers.ts";
import {
  fixture,
  fixtureText,
  startFakeHttp,
  streamLines,
  type Route,
} from "./helpers/fake-http.ts";

// Teste de modelo on a server that isn't a Runtime (ADR-0010): the directory picks the API,
// confirms the model is in memory where the server can tell, and runs one test at a time.

const rec = (name: string) => streamLines(fixtureText("ollama", "model-test", name));
let http: Awaited<ReturnType<typeof startFakeHttp>> | null = null;
let dir: ServerDirectory | null = null;
afterEach(async () => {
  dir?.stop();
  await http?.close();
  http = null;
  dir = null;
});

async function directoryFor(routes: Record<string, Route>) {
  http = await startFakeHttp(routes);
  const url = http.baseUrl;
  dir = createServerDirectory({
    known: [],
    store: { load: async () => [url], save: async () => {} },
  });
  await dir.start();
  return { dir, url, http };
}

async function drain(stream: AsyncIterable<ModelTestEvent>) {
  const out: ModelTestEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const ollamaApi: Record<string, Route> = {
  "GET /api/version": () => ({ json: { version: "0.32.15" } }),
  "GET /api/tags": () => ({ json: { models: [{ name: "qwen3:8b" }, { name: "parado:1b" }] } }),
  "GET /api/ps": () => ({ json: fixture("ollama", "ps-loaded.json") }),
  "POST /api/chat": () => ({ chunks: rec("chat-stream.ndjson") }),
};

const openAiOnly = (extra: Record<string, Route> = {}): Record<string, Route> => ({
  "GET /v1/models": () => ({ json: { data: [{ id: "llama-3.2-3b" }] } }),
  "POST /v1/chat/completions": () => ({ chunks: rec("openai-stream.sse") }),
  ...extra,
});

describe("ServerDirectory Teste de modelo", () => {
  it("uses the Ollama API when the server has it, with the model's keep_alive", async () => {
    const { dir, url, http } = await directoryFor(ollamaApi);
    const out = await drain(dir.test({ url, modelId: "qwen3:8b", prompt: "Diga OK" }));
    expect(out.at(-1)).toMatchObject({ result: { outcome: "ok", mayLoad: false } });
    const chat = http.state.requests.find((r) => r.url === "/api/chat")!;
    expect(chat.body).toMatchObject({ keep_alive: -1, messages: [{ content: "Diga OK" }] });
  });

  it("never sends the question to a model that the server says isn't in memory", async () => {
    const { dir, url, http } = await directoryFor(ollamaApi);
    const out = await drain(dir.test({ url, modelId: "parado:1b", prompt: "oi" }));
    expect(out).toEqual([
      {
        type: "result",
        result: expect.objectContaining({
          outcome: "failed",
          reason: "O modelo não está na memória deste servidor.",
        }),
      },
    ]);
    expect(http.state.requests.some((r) => r.url === "/api/chat")).toBe(false);
  });

  it("warns that a server that can't tell what's loaded may load the model", async () => {
    const { dir, url } = await directoryFor(openAiOnly());
    const out = await drain(dir.test({ url, modelId: "llama-3.2-3b", prompt: "oi" }));
    expect(out.at(-1)).toMatchObject({ result: { outcome: "ok", mayLoad: true } });
  });

  it("trusts LM Studio's own list of loaded models", async () => {
    const { dir, url, http } = await directoryFor(
      openAiOnly({
        "GET /api/v0/models": () => ({
          json: { data: [{ id: "llama-3.2-3b", state: "not-loaded" }] },
        }),
      }),
    );
    const out = await drain(dir.test({ url, modelId: "llama-3.2-3b", prompt: "oi" }));
    expect(out.at(-1)).toMatchObject({ result: { outcome: "failed" } });
    expect(http.state.requests.some((r) => r.url === "/v1/chat/completions")).toBe(false);
  });

  it("refuses before streaming: address or model not listed, one test at a time", async () => {
    const { dir, url } = await directoryFor({
      ...openAiOnly(),
      "POST /v1/chat/completions": () => ({ chunks: [], hang: true }),
    });
    expect(() => dir.test({ url: "http://10.0.0.9:1", modelId: "x", prompt: "oi" })).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
    expect(() => dir.test({ url, modelId: "ghost", prompt: "oi" })).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
    const ac = new AbortController();
    const first = drain(dir.test({ url, modelId: "llama-3.2-3b", prompt: "oi" }, ac.signal));
    expect(() => dir.test({ url, modelId: "llama-3.2-3b", prompt: "oi" })).toThrow(
      expect.objectContaining({ code: "conflict" }),
    );
    await new Promise((r) => setTimeout(r, 50));
    ac.abort();
    expect((await first).at(-1)).toMatchObject({ result: { outcome: "cancelled" } });
    // Free again after the cancelled test.
    expect(() => dir.test({ url, modelId: "llama-3.2-3b", prompt: "oi" })).not.toThrow();
  });
});
