import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveDataDir } from "../src/data-dir.ts";

describe("data folder after the rename", () => {
  let base = "";
  const make = () => (base = mkdtempSync(path.join(os.tmpdir(), "reator-data-")));
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it("moves the old llm-local folder (history, cache) to reator-llm-local once", () => {
    make();
    mkdirSync(path.join(base, "llm-local"));
    writeFileSync(path.join(base, "llm-local", "activity.json"), '{"events":[],"lastId":7}');
    expect(resolveDataDir(base)).toEqual({
      dir: path.join(base, "reator-llm-local"),
      migrated: true,
    });
    expect(readFileSync(path.join(base, "reator-llm-local", "activity.json"), "utf8")).toContain(
      '"lastId":7',
    );
    expect(existsSync(path.join(base, "llm-local"))).toBe(false);
    expect(resolveDataDir(base).migrated).toBe(false);
  });

  it("never overwrites: if both exist the new folder wins and the old one is kept", () => {
    make();
    mkdirSync(path.join(base, "llm-local"));
    mkdirSync(path.join(base, "reator-llm-local"));
    expect(resolveDataDir(base).migrated).toBe(false);
    expect(existsSync(path.join(base, "llm-local"))).toBe(true);
  });

  it("fresh install: just the new path", () => {
    make();
    expect(resolveDataDir(base)).toEqual({
      dir: path.join(base, "reator-llm-local"),
      migrated: false,
    });
  });
});
