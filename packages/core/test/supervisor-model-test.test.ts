import { afterEach, describe, expect, it } from "vitest";
import type { ModelTestEvent } from "@reator-llm-local/shared";
import { createSupervisor, type RuntimeSupervisor, type SupervisorEvent } from "../src/index.ts";
import { FakeProvider } from "../src/testing/index.ts";

// Teste de modelo through the Supervisor (ADR-0010): checks before the stream starts, the
// Runtime's lock held both ways, cancelling, and the event the Histórico records.

const system = () => ({ totalRamBytes: 16e9, freeRamBytes: 8e9 });
let sup: RuntimeSupervisor | undefined;
afterEach(async () => {
  await sup?.dispose();
  sup = undefined;
});

async function ready(loaded: string[] = ["chat-1", "embed-1"]) {
  const p = new FakeProvider({ running: true });
  const events: SupervisorEvent[] = [];
  sup = createSupervisor({ providers: [p], systemMemory: system });
  sup.subscribe((e) => events.push(e));
  await sup.start();
  for (const m of loaded) await sup.perform({ kind: "load", runtimeId: "fake", modelId: m });
  return { p, sup, events };
}

const req = (modelId = "chat-1", prompt = "Responda apenas: OK") => ({
  runtimeId: "fake",
  modelId,
  prompt,
});

async function drain(stream: AsyncIterable<ModelTestEvent>) {
  const out: ModelTestEvent[] = [];
  for await (const e of stream) out.push(e);
  return out;
}

const pending = (s: RuntimeSupervisor) => s.getSnapshot().runtimes[0]!.pendingAction;

describe("Supervisor Teste de modelo", () => {
  it("streams the answer, then the result, and records the test (no text in the event)", async () => {
    const { p, sup, events } = await ready();
    p.testScript = { tokens: ["O", "K"] };
    const out = await drain(sup.test(req("chat-1", "Diga OK")));
    expect(out.map((e) => e.type)).toEqual(["token", "token", "result"]);
    expect(p.prompts).toEqual(["Diga OK"]);
    const tested = events.find((e) => e.type === "test");
    expect(tested).toMatchObject({
      type: "test",
      runtimeId: "fake",
      modelId: "chat-1",
      result: { outcome: "ok", testKind: "chat", tokensPerSecond: 42.5 },
    });
    expect(JSON.stringify(tested)).not.toContain("Diga OK");
    expect(pending(sup)).toBeNull();
  });

  it("tests an embedding model with the fixed sentence, never the prompt", async () => {
    const { p, sup } = await ready();
    const out = await drain(sup.test(req("embed-1", "ignored")));
    expect(out).toEqual([
      {
        type: "result",
        result: expect.objectContaining({ testKind: "embedding", dimensions: 768 }),
      },
    ]);
    expect(p.calls).toContain("embed:embed-1");
    expect(p.prompts).toEqual([]);
  });

  it("refuses before streaming: unknown model, not loaded, Runtime off", async () => {
    const { sup } = await ready(["embed-1"]);
    expect(() => sup.test(req("ghost"))).toThrow(expect.objectContaining({ code: "not_found" }));
    expect(() => sup.test(req("chat-1"))).toThrow(
      expect.objectContaining({ code: "not_allowed", message: "Carregue o modelo para testar." }),
    );
    await sup.perform({ kind: "stop", runtimeId: "fake" });
    expect(() => sup.test(req("embed-1"))).toThrow(
      expect.objectContaining({ code: "not_allowed" }),
    );
  });

  it("holds the Runtime's lock: no unload during a test, no test during a load", async () => {
    const { p, sup } = await ready(["chat-1"]);
    p.hold("test");
    const stream = sup.test(req())[Symbol.asyncIterator]();
    expect((await stream.next()).value).toEqual({ type: "token", text: "OK" });
    expect(pending(sup)).toEqual({ kind: "test", modelId: "chat-1" });
    await expect(
      sup.perform({ kind: "unload", runtimeId: "fake", modelId: "chat-1" }),
    ).rejects.toMatchObject({ code: "conflict" });
    p.release("test");
    while (!(await stream.next()).done);
    expect(pending(sup)).toBeNull();

    p.hold("load");
    const loading = sup.perform({ kind: "load", runtimeId: "fake", modelId: "embed-1" });
    expect(() => sup.test(req())).toThrow(expect.objectContaining({ code: "conflict" }));
    p.release("load");
    await loading;
  });

  it("the cancel Ação stops a test: result 'cancelled', lock released, nothing recorded", async () => {
    const { p, sup, events } = await ready(["chat-1"]);
    p.hold("test");
    const done = drain(sup.test(req()));
    await new Promise((r) => setTimeout(r, 10));
    await sup.perform({ kind: "cancel", runtimeId: "fake" });
    const out = await done;
    expect(out.at(-1)).toMatchObject({ type: "result", result: { outcome: "cancelled" } });
    expect(pending(sup)).toBeNull();
    expect(events.find((e) => e.type === "test")).toMatchObject({
      result: { outcome: "cancelled" },
    });
  });

  it("the caller's signal (a closed request) cancels too, and the lock never stays held", async () => {
    const { p, sup } = await ready(["chat-1"]);
    p.hold("test");
    const ac = new AbortController();
    const stream = sup.test(req(), ac.signal)[Symbol.asyncIterator]();
    await stream.next();
    ac.abort();
    const rest: ModelTestEvent[] = [];
    for (let r = await stream.next(); !r.done; r = await stream.next()) rest.push(r.value);
    expect(rest).toEqual([
      { type: "result", result: expect.objectContaining({ outcome: "cancelled" }) },
    ]);
    expect(pending(sup)).toBeNull();
  });

  it("a caller that stops reading early releases the lock", async () => {
    const { p, sup } = await ready(["chat-1"]);
    p.hold("test");
    const stream = sup.test(req())[Symbol.asyncIterator]();
    await stream.next();
    await stream.return?.(undefined);
    expect(pending(sup)).toBeNull();
    p.release("test");
    // The Runtime is free again: a new test runs to the end.
    expect((await drain(sup.test(req()))).at(-1)).toMatchObject({ result: { outcome: "ok" } });
  });
});
