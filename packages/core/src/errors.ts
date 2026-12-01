import type { ApiError } from "@reator-llm-local/shared";

export class SupervisorError extends Error {
  constructor(
    readonly code: ApiError["error"],
    message: string,
  ) {
    super(message);
  }
}

/** Another Action is already running on this Runtime. */
export const conflict = (m: string) => new SupervisorError("conflict", m);
export const notFound = (m: string) => new SupervisorError("not_found", m);
/** The Action makes no sense in the current state (e.g. load while stopped). */
export const notAllowed = (m: string) => new SupervisorError("not_allowed", m);
/** The Runtime refused or failed the Action. */
export const actionFailed = (m: string) => new SupervisorError("action_failed", m);
