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
  /** `signal` kills the command (exitCode null) when aborted. */
  run(
    file: string,
    args: string[],
    opts: { timeoutMs: number; signal?: AbortSignal },
  ): Promise<RunResult>;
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
 * Runs as a short-lived PowerShell process: `Start-Process -WindowStyle Hidden` gives the Runtime
 * a console of its own that is hidden, prints its pid and exits (ADR-0006).
 *
 * - The Runtime's parent is then gone, so it is not part of the Daemon's process tree and
 *   `taskkill /T` on the Daemon (closing a terminal, killing the app) doesn't take it down.
 * - The hidden console is inherited by everything the Runtime starts (Ollama's llama-server,
 *   GPU discovery runners), so no terminal window ever shows up. Node's `detached` gave the
 *   Runtime no console at all, and each child then opened a visible one (Windows Terminal).
 *
 * Inputs come through environment variables, never through the script text.
 */
const LAUNCHER = String.raw`
$ErrorActionPreference = 'Stop'
try {
  $a = @($env:REATOR_LAUNCH_ARGS | ConvertFrom-Json)
  $quoted = @($a | Where-Object { $_ -ne $null } | ForEach-Object { '"' + ($_ -replace '"', '\"') + '"' })
  $opts = @{ FilePath = $env:REATOR_LAUNCH_FILE; WindowStyle = 'Hidden'; PassThru = $true
             RedirectStandardError = $env:REATOR_LAUNCH_LOG; RedirectStandardOutput = $env:REATOR_LAUNCH_OUT }
  if ($quoted.Count -gt 0) { $opts.ArgumentList = $quoted -join ' ' }
  $p = Start-Process @opts
  @{ pid = $p.Id } | ConvertTo-Json -Compress
} catch {
  @{ error = $_.Exception.Message } | ConvertTo-Json -Compress
}`;
const LAUNCHER_ENCODED = Buffer.from(LAUNCHER, "utf16le").toString("base64");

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

  /** Windows: through the launcher: hidden console, outside the Daemon's process tree. */
  async function spawnOutsideTree(file: string, args: string[]): Promise<SpawnedProcess> {
    const log = runtimeLogFile(file);
    const out = await new Promise<string>((resolve) => {
      execFile(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-EncodedCommand",
          LAUNCHER_ENCODED,
        ],
        {
          windowsHide: true,
          timeout: 15_000,
          env: {
            ...process.env,
            REATOR_LAUNCH_FILE: file,
            REATOR_LAUNCH_ARGS: JSON.stringify(args),
            REATOR_LAUNCH_LOG: log,
            REATOR_LAUNCH_OUT: log.replace(/\.stderr\.log$/, ".stdout.log"),
          },
        },
        (err, stdout) =>
          resolve(err ? JSON.stringify({ error: err.message }) : String(stdout).trim()),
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
    run(file, args, { timeoutMs, signal }) {
      check(file);
      return new Promise((resolve) => {
        execFile(
          file,
          args,
          { timeout: timeoutMs, windowsHide: true, maxBuffer: 10 * 1024 * 1024, signal },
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
