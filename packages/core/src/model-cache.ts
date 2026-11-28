import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ModelInfo } from "./provider.ts";
import type { ModelCache } from "./supervisor.ts";

/** JSON file cache, e.g. %LOCALAPPDATA%\llm-local\cache.json. */
export function createFileModelCache(file: string): ModelCache {
  return {
    async load() {
      try {
        const data = JSON.parse(await readFile(file, "utf8")) as {
          models?: Record<string, ModelInfo[]>;
        } | null;
        return data?.models ?? {};
      } catch {
        return {};
      }
    },
    async save(models) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify({ models }, null, 2));
    },
  };
}
