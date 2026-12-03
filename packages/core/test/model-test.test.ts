import { afterEach, describe, expect, it } from "vitest";
import type { ModelTestEvent } from "@reator-llm-local/shared";
import { ActionCancelledError } from "../src/errors.ts";
import {
  ollamaChatTest,
  ollamaEmbedTest,
  ollamaKeepAlive,
  openAiChatTest,
  openAiEmbedTest,
} from "../src/model-test.ts";
import {
  fixture,
  fixtureText,
  startFakeHttp,
  streamLines,
  type Route,
} from "./helpers/fake-http.ts";

// Streams recorded from a real Ollama 0.32 with qwen3:8b and nomic-embed-text loaded.
const rec = (name: string) => fixtureText("ollama", "model-test", name);
const chatNdjson = streamLines(rec("chat-stream.ndjson"));
const openAiSse = streamLines(rec("openai-stream.sse"));
const openAiReasoningSse = streamLines(rec("openai-stream-reasoning.sse"));
// Same real stream, minus the usage chunk: what a server that doesn't report usage sends.
const openAiNoUsageSse = openAiSse.filter((l) => !l.includes('"usage"'));

const opts = { prompt: "Responda apenas: OK", maxTokens: 64 };

let http: Awaited<ReturnType<typeof startFakeHttp>> | null = null;
async function serve(routes: Record<string, Route>) {
  http = await startFakeHttp(routes);
  return http;
}
afterEach(async () => {
  await http?.close();
  http = null;
});

async function run(stream: AsyncIterable<ModelTestEvent>) {
  const events: ModelTestEvent[] = [];
  for await (const e of stream) events.push(e);
  const last = events.at(-1);
  if (last?.type !== "result") throw new Error("no result");
  return {
    tokens: events.flatMap((e) => (e.type === "token" ? [e.text] : [])),
    reasoning: events.filter((e) => e.type === "reasoning").length,
    result: last.result,
  };
}

describe("Teste de modelo over Ollama's API", () => {
  it("streams the answer and takes tokens/s from Ollama's own eval counters", async () => {
    const s = await serve({ "POST /api/chat": () => ({ chunks: chatNdjson }) });
    const { tokens, result } = await run(
      ollamaChatTest(s.baseUrl, "qwen3:8b", { ...opts, keepAlive: -1 }),
    );
    expect(tokens).toEqual(["OK"]);
    expect(result).toMatchObject({
      testKind: "chat",
      outcome: "ok",
      reason: null,
      tokens: 2,
      estimated: false,
      // eval_count 2 / eval_duration 0.4165 s
      tokensPerSecond: 4.8,
      reasoningOnly: false,
    });
    expect(result.firstTokenMs).not.toBeNull();
    expect(s.state.requests[0]!.body).toMatchObject({
      model: "qwen3:8b",
      stream: true,
      think: false,
      keep_alive: -1,
      options: { num_predict: 64, temperature: 0 },
    });
  });

  it("asks again without `think` when the model or the Ollama version doesn't know it", async () => {
    const s = await serve({
      "POST /api/chat": (b) =>
        "think" in b
          ? { status: 400, json: { error: '"x" does not support thinking' } }
          : { chunks: chatNdjson },
    });
    const { result } = await run(ollamaChatTest(s.baseUrl, "x", { ...opts, keepAlive: 300 }));
    expect(result.outcome).toBe("ok");
    expect(s.state.requests.map((r) => "think" in r.body)).toEqual([true, false]);
    expect(s.state.requests[1]!.body.keep_alive).toBe(300);
  });

  it("explains errors in plain words (model missing, embedding model asked a question)", async () => {
    const s = await serve({
      "POST /api/chat": (b) =>
        b.model === "nomic-embed-text:latest"
          ? { status: 400, json: { error: '"nomic-embed-text:latest" does not support chat' } }
          : { status: 404, json: { error: "model 'naoexiste:1b' not found" } },
    });
    const missing = await run(
      ollamaChatTest(s.baseUrl, "naoexiste:1b", { ...opts, keepAlive: -1 }),
    );
    expect(missing.result).toMatchObject({
      outcome: "failed",
      reason: "O servidor não encontrou este modelo.",
    });
    const embed = await run(
      ollamaChatTest(s.baseUrl, "nomic-embed-text:latest", { ...opts, keepAlive: -1 }),
    );
    expect(embed.result.reason).toBe("Este modelo não responde a perguntas (é de embedding?).");
  });

  it("fails when Ollama had to load the model to answer (the test never loads one)", async () => {
    const loadedNow = chatNdjson.map((l) =>
      l.replace('"load_duration":70152600', '"load_duration":4500000000'),
    );
    const s = await serve({ "POST /api/chat": () => ({ chunks: loadedNow }) });
    const { result } = await run(ollamaChatTest(s.baseUrl, "qwen3:8b", { ...opts, keepAlive: -1 }));
    expect(result).toMatchObject({
      outcome: "failed",
      reason: "O modelo não estava na memória: o Ollama o carregou para responder.",
    });
  });

  it("gives up after the time limit with a failed result", async () => {
    const s = await serve({ "POST /api/chat": () => ({ chunks: [chatNdjson[0]!], hang: true }) });
    const { tokens, result } = await run(
      ollamaChatTest(s.baseUrl, "qwen3:8b", { ...opts, keepAlive: -1 }, { timeoutMs: 300 }),
    );
    expect(tokens).toEqual(["OK"]);
    expect(result.outcome).toBe("failed");
    expect(result.reason).toMatch(/^O modelo não respondeu em \d+ s\.$/);
  });

  it("is cancelled mid-stream by the caller's signal (ActionCancelledError, no result)", async () => {
    const s = await serve({ "POST /api/chat": () => ({ chunks: [chatNdjson[0]!], hang: true }) });
    const ac = new AbortController();
    const seen: ModelTestEvent[] = [];
    const go = (async () => {
      for await (const e of ollamaChatTest(s.baseUrl, "qwen3:8b", {
        ...opts,
        keepAlive: -1,
        signal: ac.signal,
      })) {
        seen.push(e);
        if (e.type === "token") ac.abort();
      }
    })();
    await expect(go).rejects.toBeInstanceOf(ActionCancelledError);
    expect(seen.map((e) => e.type)).toEqual(["token"]);
  });

  it("embeds the fixed sentence and reports the vector's dimensions", async () => {
    const s = await serve({
      "POST /api/embed": () => ({ json: fixture("ollama", "model-test", "embed.json") }),
    });
    const result = await ollamaEmbedTest(s.baseUrl, "nomic-embed-text:latest", {
      text: "frase",
      keepAlive: -1,
    });
    expect(result).toMatchObject({ testKind: "embedding", outcome: "ok", dimensions: 768 });
    expect(s.state.requests[0]!.body).toEqual({
      model: "nomic-embed-text:latest",
      input: "frase",
      keep_alive: -1,
    });
  });

  it("reads the keep_alive that leaves the model's timer as it was", async () => {
    const at = Date.parse("2026-12-02T12:00:00Z");
    const s = await serve({
      "GET /api/ps": () => ({
        json: {
          models: [
            ...fixture("ollama", "ps-loaded.json").models,
            { name: "temp:1b", expires_at: "2026-12-02T12:04:30Z" },
          ],
        },
      }),
    });
    expect(await ollamaKeepAlive(s.baseUrl, "qwen3:8b", at)).toBe(-1);
    expect(await ollamaKeepAlive(s.baseUrl, "temp:1b", at)).toBe(270);
    expect(await ollamaKeepAlive(s.baseUrl, "not-loaded:1b", at)).toBeNull();
  });
});

describe("Teste de modelo over the OpenAI-compatible API", () => {
  it("streams the answer and takes the token count from `usage`", async () => {
    const s = await serve({ "POST /v1/chat/completions": () => ({ chunks: openAiSse }) });
    const { tokens, result } = await run(openAiChatTest(s.baseUrl, "qwen3:8b", opts));
    expect(tokens).toEqual(["OK"]);
    expect(result).toMatchObject({ outcome: "ok", tokens: 2, estimated: false, mayLoad: false });
    expect(s.state.requests[0]!.body).toMatchObject({
      stream: true,
      max_tokens: 64,
      temperature: 0,
      stream_options: { include_usage: true },
    });
  });

  it("estimates tokens from the chunks when the server reports no usage", async () => {
    const s = await serve({ "POST /v1/chat/completions": () => ({ chunks: openAiNoUsageSse }) });
    const { result } = await run(openAiChatTest(s.baseUrl, "qwen3:8b", opts));
    expect(result).toMatchObject({ outcome: "ok", tokens: 1, estimated: true });
  });

  it("counts reasoning as generated but never shows it as the answer", async () => {
    const s = await serve({
      "POST /v1/chat/completions": () => ({ chunks: openAiReasoningSse, chunkDelayMs: 1 }),
    });
    const { tokens, reasoning, result } = await run(openAiChatTest(s.baseUrl, "qwen3:8b", opts));
    expect(tokens).toEqual([]);
    // One event per reasoning chunk (62 in the recording); the token count comes from `usage`,
    // because some chunks carry more than one token.
    expect(reasoning).toBe(openAiReasoningSse.filter((l) => l.includes('"reasoning"')).length);
    expect(result).toMatchObject({
      outcome: "ok",
      reasoningOnly: true,
      tokens: 64,
      estimated: false,
    });
    expect(result.tokensPerSecond).not.toBeNull();
  });

  it("asks again without stream_options when the server rejects it", async () => {
    const s = await serve({
      "POST /v1/chat/completions": (b) =>
        b.stream_options
          ? { status: 400, json: { error: { message: "unknown field stream_options" } } }
          : { chunks: openAiNoUsageSse },
    });
    const { result } = await run(openAiChatTest(s.baseUrl, "m", opts));
    expect(result).toMatchObject({ outcome: "ok", estimated: true });
  });

  it("explains OpenAI-style errors and keeps the may-load warning", async () => {
    const s = await serve({
      "POST /v1/chat/completions": () => ({
        status: 404,
        json: { error: { message: "model 'naoexiste:1b' not found", type: "not_found_error" } },
      }),
    });
    const { result } = await run(
      openAiChatTest(s.baseUrl, "naoexiste:1b", { ...opts, mayLoad: true }),
    );
    expect(result).toMatchObject({
      outcome: "failed",
      reason: "O servidor não encontrou este modelo.",
      mayLoad: true,
    });
  });

  it("reports a server that doesn't answer at all", async () => {
    const s = await serve({});
    s.state.up = false;
    const { result } = await run(openAiChatTest(s.baseUrl, "m", opts));
    expect(result).toMatchObject({ outcome: "failed", reason: "O servidor não respondeu." });
  });

  it("embeds through /v1/embeddings", async () => {
    const s = await serve({
      "POST /v1/embeddings": () => ({
        json: fixture("ollama", "model-test", "openai-embeddings.json"),
      }),
    });
    const result = await openAiEmbedTest(s.baseUrl, "nomic-embed-text:latest", { text: "frase" });
    expect(result).toMatchObject({ testKind: "embedding", outcome: "ok", dimensions: 768 });
  });
});
