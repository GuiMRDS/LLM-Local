import { spawn as nodeSpawn, execFile } from "node:child_process";
import path from "node:path";

export interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

export interface SpawnedProcess {
  pid: number | undefined;
  /** Resolves when the process exits. `stderrTail` holds the last lines it printed. */
  exited: Promise<{ code: number | null; stderrTail: string }>;
}

/**
 * Internal seam of the Providers: the only way they touch processes.
 * `run` and `spawn` refuse executables outside the allowlist the runner was built with.
 */
export interface CommandRunner {
  run(file: string, args: string[], opts: { timeoutMs: number }): Promise<RunResult>;
  spawn(file: string, args: string[]): SpawnedProcess;
  killTree(pid: number): Promise<void>;
  killImage(imageName: string): Promise<void>;
}

export class CommandNotAllowedError extends Error {
  constructor(file: string) {
    super(`Executable not allowed: ${file}`);
  }
}

const TAIL_CHARS = 2000;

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

    spawn(file, args) {
      check(file);
      const child = nodeSpawn(file, args, {
        detached: true,
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
      });
      let tail = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        tail = (tail + chunk.toString()).slice(-TAIL_CHARS);
      });
      const exited = new Promise<{ code: number | null; stderrTail: string }>((resolve) => {
        child.on("error", (e) => resolve({ code: -1, stderrTail: e.message }));
        child.on("exit", (code) => resolve({ code, stderrTail: tail }));
      });
      child.unref();
      return { pid: child.pid, exited };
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
