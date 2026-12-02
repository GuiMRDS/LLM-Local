import { afterEach, describe, expect, it } from "vitest";
import type { ModelTestEvent } from "@reator-llm-local/shared";
import { LmStudioProvider } from "../src/adapters/lmstudio.ts";
import { OllamaProvider } from "../src/adapters/ollama.ts";
import { createRecordingCommandRunner } from "../src/testing/index.ts";
import { fixture, fixtureText, startFakeHttp, streamLines } from "./helpers/fake-http.ts";

// Teste de modelo through the Providers (ADR-0010). The HTTP clients themselves are covered in
// model-test.test.ts; here: what each Provider adds (memory check, keep_alive, which API).

const rec = (name: string) => streamLines(fixtureText("ollama", "model-test", name));
const opts = { prompt: "Responda apenas: OK", maxTokens: 64 };

let http: Awaited<ReturnType<typeof startFakeHttp>> | null = null;
afterEach(async () => {
  await http?.close();
  http = null;
});

async function collect(stream: AsyncIterable<ModelTestEvent>) {
  const out: ModelTestEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const ollama = (baseUrl: string) =>
  new OllamaProvider({
    baseUrl,
    exeCandidates: [],
    modelsDir: "x",
    runner: createRecordingCommandRunner(),
  });

describe("OllamaProvider Teste de modelo", () => {
  it("tests a loaded model with the keep_alive it already has (no reset to 5 min)", async () => {
    http = await startFakeHttp({
      "GET /api/ps": () => ({ json: fixture("ollama", "ps-loaded.json") }),
      "POST /api/chat": () => ({ chunks: rec("chat-stream.ndjson") }),
    });
    const events = await collect(ollama(http.baseUrl).testModel("qwen3:8b", opts));
    expect(events.at(-1)).toMatchObject({ type: "result", result: { outcome: "ok" } });
    const chat = http.state.requests.find((r) => r.url === "/api/chat")!;
    expect(chat.body.keep_alive).toBe(-1);
  });

  it("refuses a model that isn't in memory without sending the question", async () => {
    http = await startFakeHttp({
      "GET /api/ps": () => ({ json: fixture("ollama", "ps-empty.json") }),
    });
    const events = await collect(ollama(http.baseUrl).testModel("qwen3:8b", opts));
    expect(events).toEqual([
      {
        type: "result",
        result: expect.objectContaining({
          outcome: "failed",
          reason: "O modelo não está na memória.",
        }),
      },
    ]);
    expect(http.state.requests.map((r) => r.url)).toEqual(["/api/ps"]);
  });

  it("says so when Ollama doesn't answer", async () => {
    http = await startFakeHttp({});
    http.state.up = false;
    const result = await ollama(http.baseUrl).testEmbedding("nomic-embed-text:latest", {
      text: "frase",
    });
    expect(result).toMatchObject({ outcome: "failed", reason: "O Ollama não respondeu." });
  });

  it("embeds with the model's keep_alive", async () => {
    http = await startFakeHttp({
      "GET /api/ps": () => ({ json: fixture("ollama", "ps-loaded.json") }),
      "POST /api/embed": () => ({ json: fixture("ollama", "model-test", "embed.json") }),
    });
    const result = await ollama(http.baseUrl).testEmbedding("nomic-embed-text:latest", {
      text: "frase",
    });
    expect(result).toMatchObject({ outcome: "ok", dimensions: 768 });
    expect(http.state.requests.find((r) => r.url === "/api/embed")!.body.keep_alive).toBe(-1);
  });
});

describe("LmStudioProvider Teste de modelo", () => {
  const lms = (baseUrl: string) =>
    new LmStudioProvider({
      baseUrl,
      lmsCandidates: [],
      modelsDir: "x",
      runner: createRecordingCommandRunner(),
    });

  // LM Studio's server doesn't start on the dev machine: these are Ollama's real /v1 streams,
  // which speak the same OpenAI-compatible protocol LM Studio does.
  it("asks through the OpenAI-compatible chat API", async () => {
    http = await startFakeHttp({
      "POST /v1/chat/completions": () => ({ chunks: rec("openai-stream.sse") }),
    });
    const events = await collect(lms(http.baseUrl).testModel("qwen/qwen3-4b", opts));
    expect(events.map((e) => e.type)).toEqual(["token", "result"]);
    expect(http.state.requests[0]!.body.model).toBe("qwen/qwen3-4b");
  });

  it("embeds through /v1/embeddings", async () => {
    http = await startFakeHttp({
      "POST /v1/embeddings": () => ({
        json: fixture("ollama", "model-test", "openai-embeddings.json"),
      }),
    });
    const result = await lms(http.baseUrl).testEmbedding("text-embedding-nomic", {
      text: "frase",
    });
    expect(result).toMatchObject({ outcome: "ok", dimensions: 768 });
  });
});
