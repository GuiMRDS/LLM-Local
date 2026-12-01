import { existsSync, renameSync } from "node:fs";
import path from "node:path";

/** Data folder of the app (history, model cache) under %LOCALAPPDATA%. */
export const DATA_DIR_NAME = "reator-llm-local";
/** Name used before the project became "Reator LLM Local". */
export const LEGACY_DATA_DIR_NAME = "llm-local";

/**
 * Returns the data folder, moving the legacy one into place the first time so history and
 * model cache survive the rename. Never overwrites: if both exist, the new one wins and the
 * old one is left untouched.
 */
export function resolveDataDir(base: string): { dir: string; migrated: boolean } {
  const dir = path.join(base, DATA_DIR_NAME);
  const legacy = path.join(base, LEGACY_DATA_DIR_NAME);
  if (!existsSync(dir) && existsSync(legacy)) {
    try {
      renameSync(legacy, dir);
      return { dir, migrated: true };
    } catch {
      // Locked or on another volume: start fresh in the new folder instead of failing.
    }
  }
  return { dir, migrated: false };
}
