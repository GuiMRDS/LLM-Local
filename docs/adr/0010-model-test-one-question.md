# Teste de modelo: one question and one answer, not a chat

Status: **in effect**. Bends the "Servidores only sends GETs" invariant of ADR-0008, as recorded below.

## Decided

The user can confirm, from the Reator itself, that a model answers and how fast: the **Teste de modelo**. It is one question and one answer with metrics, not a conversation.

- **What it sends.** A chat model gets one question (default "Responda apenas: OK", editable, at most 500 characters) with fixed limits: at most 64 tokens of answer, `temperature: 0`, 60 s in total. An embedding model gets one fixed sentence and reports the vector's dimensions. Nothing is remembered between tests; a new test replaces the last result.
- **What it measures.** Time to first token (measured by the adapter), tokens per second (Ollama's own `eval_count / eval_duration`; on OpenAI-compatible APIs `completion_tokens / (total − first token)`, marked "≈" when the server reports no usage and the chunks are counted instead), tokens generated, and total time. ✅ when at least one token came back (reasoning included: a reasoning model may spend all 64 tokens thinking), ❌ with a plain reason otherwise. Cancelling is neither.
- **It never changes what is in memory.** It only runs on a model that is already loaded; it never loads one. On Ollama it sends the model's current `keep_alive` with the request (`-1` when it has no expiry, otherwise the seconds left), because a request without it resets the model's timer to 5 minutes. If Ollama reports that the model had to be loaded anyway (`load_duration` well above zero), the test is ❌ "O modelo não estava na memória".
- **It holds the Runtime's lock.** A test takes the same slot as an Ação (`pendingAction: { kind: "test", modelId }`): while it runs, nothing else starts, stops, loads or unloads on that Runtime, and a test can't start while an Ação runs (409). The existing "Cancelar" stops it, and so does closing the request.
- **It is not an Ação.** Ações are fixed operations that change a Runtime's state and answer when done (`POST /api/actions`). A test carries the user's text, streams its answer and leaves no state behind, so it has its own routes: `POST /api/models/:runtimeId/:modelId/test` and `POST /api/servers/test`, answering with NDJSON (one JSON object per line: `token`, then `result`), because `EventSource` can't send a POST with a body and the stream belongs to one request only. Same guards as every route (Host header, JSON body).
- **Servidores.** Each server can test one of the models it exposes. A server that is also a Runtime (`runtimeId`) is tested through the Supervisor, with its lock and checks. Other servers: the Ollama API when they have it (with `/api/ps` to confirm the model is loaded), else the OpenAI-compatible API (LM Studio's `/api/v0/models` confirms it when present). Servers that can't tell what is loaded are tested anyway, with a warning on the card that they may load the model to answer.
- **History without text.** Each finished test becomes a "testado" event in the Histórico with the outcome and the numbers, never the question or the answer. Cancelled tests are not recorded. No Aviso is raised: the result is already on screen.

## Why

- A chat would be a second product (conversations, context, history of messages, a place where private text piles up) inside a control panel. The question users actually have is "does this model answer here, and how fast?", which one bounded request settles.
- Fixed small limits keep a test cheap (a few seconds of GPU) and make numbers comparable between models and machines.
- Holding the Runtime's lock is the same mechanism the Ações use, so a test never races a load or an unload, and the GPU isn't shared with another load while it is being measured.

## The invariant it bends (ADR-0008)

"Servidores is read-only: the Daemon only sends GETs to the addresses it lists" becomes: **only GETs, except the Teste de modelo the user starts with a click, sent only to an address in the list, to one of the models it exposes, with the fixed limits above.** It still never starts, stops, loads or unloads anything on a server it doesn't own.

## Considered Options

- **A chat**: rejected for the reasons above.
- **A new Ação `test`** on `/api/actions`: Ações are synchronous and carry no user text; a test needs both a body and a stream.
- **Tokens over the global SSE channel** (`/api/events`): every open tab would receive someone else's answer, and closing the card couldn't cancel by closing the request.
- **A lock per model**: allows testing one model while another loads, but needs a second mechanism, and both would compete for the same GPU.

## Consequences

- `RuntimeProvider` gains `testModel(modelId, { prompt, maxTokens, signal })` (yields tokens, then a result) and `testEmbedding(modelId, { text, signal })`; the HTTP work lives in shared functions (`packages/core/src/model-test.ts`) used by the Providers and by `ServerDirectory`.
- `PendingAction.kind` gains `"test"`; `ActivityKind` gains `"tested"`; `ActivityEvent.runtimeId` becomes nullable (tests sent to servers that aren't Runtimes carry `server: { url, name }` instead).
- LM Studio's streaming was not recorded from a real LM Studio (its server doesn't start on the reference machine); the OpenAI-compatible client is tested against Ollama's real `/v1` streams.
