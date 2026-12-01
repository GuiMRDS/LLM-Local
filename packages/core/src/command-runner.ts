import { spawn as nodeSpawn, execFile } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface SpawnedProcess {
  pid: number | undefined;
  /**
   * Resolves when the process exits. `stderrTail` holds the last lines it printed. `code` is
   * null when the exit code can't be known (on Windows the Runtime isn't our child).
   */
  exited: Promise<{ code: number | null; stderrTail: string }>;
}

/**
 * Internal seam of the Providers: the only way they touch processes.
 * `run` and `spawn` refuse executables outside the allowlist the runner was built with.
 */
export interface CommandRunner {
  run(file: string, args: string[], opts: { timeoutMs: number }): Promise<RunResult>;
  /** Starts a long-lived Runtime. It must outlive the Daemon, whatever way the Daemon dies. */
  spawn(file: string, args: string[]): Promise<SpawnedProcess>;
  killTree(pid: number): Promise<void>;
  killImage(imageName: string): Promise<void>;
}

export class CommandNotAllowedError extends Error {
  constructor(file: string) {
    super(`Executable not allowed: ${file}`);
  }
}

const TAIL_CHARS = 2000;
const EXIT_POLL_MS = 1000;

/**
 * Runs as a separate, short-lived Node process: starts the Runtime detached (stderr to a log
 * file), prints its pid and exits. The Runtime's parent is then gone, so it is not part of the
 * Daemon's process tree and `taskkill /T` on the Daemon (closing a terminal, killing the app)
 * doesn't take it down (ADR-0006).
 */
const LAUNCHER = `
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const [file, log, ...args] = process.argv.slice(1);
const err = fs.openSync(log, "w");
const child = spawn(file, args, { detached: true, windowsHide: true, stdio: ["ignore", "ignore", err] });
child.on("error", (e) => { process.stdout.write(JSON.stringify({ error: e.message })); process.exit(0); });
child.on("spawn", () => { process.stdout.write(JSON.stringify({ pid: child.pid })); child.unref(); process.exit(0); });
`;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: it exists but belongs to someone else.
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function tail(file: string): string {
  try {
    return readFileSync(file, "utf8").slice(-TAIL_CHARS);
  } catch {
    return "";
  }
}

/** Where a launched Runtime's stderr goes (truncated on every start). */
export function runtimeLogFile(file: string): string {
  const dir = path.join(os.tmpdir(), "reator-llm-local");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, `${path.basename(file, path.extname(file))}.stderr.log`);
}

/** Real runner on child_process. Windows-only kill helpers (taskkill). */
export function createNodeCommandRunner(allowedExecutables: string[]): CommandRunner {
  const allowed = new Set(allowedExecutables.map((f) => path.resolve(f).toLowerCase()));
  const check = (file: string) => {
    if (!allowed.has(path.resolve(file).toLowerCase())) throw new CommandNotAllowedError(file);
  };

  const taskkill = (args: string[]) =>
    new Promise<void>((resolve) => {
      // Exit code 128 = "process not found": fine, it's already gone.
      execFile("taskkill", args, { windowsHide: true }, () => resolve());
    });

  /** Unix: a detached child gets its own session, which is enough to outlive the Daemon. */
  function spawnDirect(file: string, args: string[]): SpawnedProcess {
    const child = nodeSpawn(file, args, {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-TAIL_CHARS);
    });
    const exited = new Promise<{ code: number | null; stderrTail: string }>((resolve) => {
      child.on("error", (e) => resolve({ code: -1, stderrTail: e.message }));
      child.on("exit", (code) => resolve({ code, stderrTail: stderr }));
    });
    child.unref();
    return { pid: child.pid, exited };
  }

  /** Windows: through the launcher, so the Runtime leaves the Daemon's process tree. */
  async function spawnOutsideTree(file: string, args: string[]): Promise<SpawnedProcess> {
    const log = runtimeLogFile(file);
    const out = await new Promise<string>((resolve) => {
      execFile(
        process.execPath,
        ["-e", LAUNCHER, file, log, ...args],
        // Under Electron, execPath is electron.exe: make it behave as Node.
        { windowsHide: true, timeout: 15_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
        (err, stdout) => resolve(err ? JSON.stringify({ error: err.message }) : String(stdout)),
      );
    });
    let parsed: { pid?: number; error?: string } = {};
    try {
      parsed = JSON.parse(out) as typeof parsed;
    } catch {
      parsed = { error: out.trim() || "o lançador não respondeu" };
    }
    const pid = parsed.pid;
    if (!pid) {
      return {
        pid: undefined,
        exited: Promise.resolve({ code: -1, stderrTail: parsed.error ?? "" }),
      };
    }
    // Not our child: no exit event. Watch the pid instead; the log holds what it printed.
    const exited = new Promise<{ code: number | null; stderrTail: string }>((resolve) => {
      const timer = setInterval(() => {
        if (isAlive(pid)) return;
        clearInterval(timer);
        resolve({ code: null, stderrTail: tail(log) });
      }, EXIT_POLL_MS);
      timer.unref();
    });
    return { pid, exited };
  }

  return {
    run(file, args, { timeoutMs }) {
      check(file);
      return new Promise((resolve) => {
        execFile(
          file,
          args,
          { timeout: timeoutMs, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
          (err, stdout, stderr) => {
            const code = err ? (typeof err.code === "number" ? err.code : null) : 0;
            resolve({ exitCode: code, stdout: String(stdout), stderr: String(stderr) });
          },
        );
      });
    },

    async spawn(file, args) {
      check(file);
      return process.platform === "win32" ? spawnOutsideTree(file, args) : spawnDirect(file, args);
    },

    killTree(pid) {
      return taskkill(["/PID", String(pid), "/T", "/F"]);
    },

    killImage(imageName) {
      const known = [...allowed].some((f) => path.basename(f) === imageName.toLowerCase());
      if (!known) return Promise.reject(new CommandNotAllowedError(imageName));
      return taskkill(["/IM", imageName, "/T", "/F"]);
    },
  };
}
