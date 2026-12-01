/** Small fetch helpers shared by the adapters. */

export async function getJson<T>(url: string, timeoutMs: number): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${res.status} ${await errorText(res)}`);
  return (await res.json()) as T;
}

export async function postJson<T>(
  url: string,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  if (!res.ok) throw new Error(await errorText(res));
  return (await res.json()) as T;
}

/** True when `url` answers at all (any HTTP status). */
export async function answers(url: string, timeoutMs: number): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const j = JSON.parse(text) as { error?: string | { message?: unknown } } | null;
    const e = j?.error;
    if (typeof e === "string") return e;
    if (typeof e?.message === "string") return e.message;
  } catch {
    // not JSON
  }
  return text || res.statusText;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls `check` until it returns true, `timeoutMs` passes or `signal` aborts (→ false). */
export async function waitFor(
  check: () => Promise<boolean>,
  {
    timeoutMs,
    intervalMs,
    signal,
  }: { timeoutMs: number; intervalMs: number; signal?: AbortSignal },
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return false;
    if (await check()) return true;
    await sleep(intervalMs);
  }
  return signal?.aborted ? false : check();
}
