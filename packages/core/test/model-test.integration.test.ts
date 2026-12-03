import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MODEL_TEST_EMBED_TEXT,
  MODEL_TEST_MAX_TOKENS,
  type ModelTestEvent,
} from "@reator-llm-local/shared";
import { OllamaProvider } from "../src/adapters/ollama.ts";
import { createNodeCommandRunner } from "../src/command-runner.ts";
import { ActionCancelledError } from "../src/errors.ts";
import { openAiChatTest } from "../src/model-test.ts";

// Teste de modelo against the real Ollama (ADR-0010), with models already on this machine:
// nothing is downloaded. Leaves Ollama as it found it: switches it off only if it switched it
// on, and unloads only the models it loaded. Run with `npm run test:integration`.
//   INTEGRATION_CHAT_MODEL  (default qwen3:8b)
//   INTEGRATION_EMBED_MODEL (default nomic-embed-text:latest)
const enabled = process.env.INTEGRATION === "1";
const chatModel = process.env.INTEGRATION_CHAT_MODEL ?? "qwen3:8b";
const embedModel = process.env.INTEGRATION_EMBED_MODEL ?? "nomic-embed-text:latest";
const exe = path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe");

async function collect(stream: AsyncIterable<ModelTestEvent>) {
  const out: ModelTestEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

describe.skipIf(!enabled)("Teste de modelo (real Ollama)", () => {
  const provider = new OllamaProvider({
    exeCandidates: [exe],
    modelsDir: process.env.OLLAMA_MODELS ?? path.join(os.homedir(), ".ollama", "models"),
    runner: createNodeCommandRunner([exe, path.join(path.dirname(exe), "ollama app.exe")]),
  });
  let startedHere = false;
  const loadedHere: string[] = [];

  beforeAll(async () => {
    if (!(await provider.status()).running) {
      await provider.start();
      startedHere = true;
    }
    const ids = (await provider.listModels()).map((m) => m.id);
    for (const m of [chatModel, embedModel]) {
      if (!ids.includes(m)) throw new Error(`${m} não está instalado (veja INTEGRATION_*_MODEL).`);
    }
    const inMemory = (await provider.status()).instances.map((i) => i.modelId);
    for (const m of [chatModel, embedModel]) {
      if (inMemory.includes(m)) continue;
      await provider.load(m);
      loadedHere.push(m);
    }
  }, 300_000);

  afterAll(async () => {
    for (const m of loadedHere) await provider.unload(m).catch(() => {});
    if (startedHere) await provider.stop().catch(() => {});
  }, 120_000);

  it("asks a loaded chat model and measures it from Ollama's own numbers", async () => {
    const events = await collect(
      provider.testModel(chatModel, {
        prompt: "Responda apenas: OK",
        maxTokens: MODEL_TEST_MAX_TOKENS,
      }),
    );
    const last = events.at(-1)!;
    expect(last.type).toBe("result");
    if (last.type !== "result") return;
    expect(last.result).toMatchObject({ testKind: "chat", outcome: "ok", estimated: false });
    expect(last.result.tokens).toBeGreaterThan(0);
    expect(last.result.tokens).toBeLessThanOrEqual(MODEL_TEST_MAX_TOKENS);
    expect(last.result.tokensPerSecond).toBeGreaterThan(0);
    expect(last.result.firstTokenMs).toBeGreaterThan(0);
    const answer = events.flatMap((e) => (e.type === "token" ? [e.text] : [])).join("");
    expect(answer.trim().length).toBeGreaterThan(0);
    // The test kept the model's keep_alive: it is still in memory, timer untouched.
    const inst = (await provider.status()).instances.find((i) => i.modelId === chatModel);
    expect(inst?.expiresAt ?? null).toBeNull();
  });

  it("embeds the fixed sentence", async () => {
    const r = await provider.testEmbedding(embedModel, { text: MODEL_TEST_EMBED_TEXT });
    expect(r).toMatchObject({ testKind: "embedding", outcome: "ok" });
    expect(r.dimensions).toBeGreaterThan(0);
  });

  it("speaks the OpenAI-compatible API too (what Servidores uses)", async () => {
    const events = await collect(
      openAiChatTest("http://127.0.0.1:11434", chatModel, {
        prompt: "Responda apenas: OK",
        maxTokens: MODEL_TEST_MAX_TOKENS,
      }),
    );
    const last = events.at(-1)!;
    expect(last).toMatchObject({ type: "result", result: { outcome: "ok" } });
  });

  it("cancels mid-answer without unloading the model", async () => {
    const ac = new AbortController();
    const seen: ModelTestEvent[] = [];
    await expect(
      (async () => {
        for await (const e of provider.testModel(chatModel, {
          prompt: "Conte de 1 a 200, um número por linha.",
          maxTokens: MODEL_TEST_MAX_TOKENS,
          signal: ac.signal,
        })) {
          seen.push(e);
          if (seen.length === 2) ac.abort();
        }
      })(),
    ).rejects.toBeInstanceOf(ActionCancelledError);
    const inst = (await provider.status()).instances.find((i) => i.modelId === chatModel);
    expect(inst).toBeDefined();
  });

  it("refuses a model that isn't in memory, without loading it", async () => {
    const other = (await provider.listModels()).find(
      (m) => ![chatModel, embedModel].includes(m.id),
    );
    if (!other) return;
    const before = (await provider.status()).instances.some((i) => i.modelId === other.id);
    if (before) return;
    const events = await collect(
      provider.testModel(other.id, { prompt: "oi", maxTokens: MODEL_TEST_MAX_TOKENS }),
    );
    expect(events).toEqual([
      {
        type: "result",
        result: expect.objectContaining({
          outcome: "failed",
          reason: "O modelo não está na memória.",
        }),
      },
    ]);
    expect((await provider.status()).instances.some((i) => i.modelId === other.id)).toBe(false);
  });
});
