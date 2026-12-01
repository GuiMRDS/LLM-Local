# Runtimes start hidden, outside the Daemon's process tree

On Windows the Daemon starts a Runtime (`ollama serve`) through a short-lived launcher: a PowerShell process that runs `Start-Process -WindowStyle Hidden -PassThru` (stdout/stderr redirected to log files), prints the Runtime's pid and exits. Two things follow:

1. **Outside the tree.** The Runtime's parent is a process that no longer exists, so it is not a descendant of the Daemon. This keeps the promise "closing the Daemon or the app doesn't switch the Runtimes off" in every way the Daemon can die: a tree kill (`taskkill /T`, a terminal or tool that closes its whole tree) used to take Ollama down with it, because Node's `detached` doesn't change the parent pid that Windows uses to walk a tree.
2. **No terminal windows.** The Runtime gets a console of its own that is **hidden**, and everything it starts inherits it (Ollama's `llama-server`, its GPU discovery runners). The first launcher used Node's `detached`, which on Windows starts the process with **no console at all**: every child Ollama spawned then opened a new console, and Windows 11's default terminal (Windows Terminal) showed each one — nine windows on a single "Ligar".

## Considered Options

- **Direct `detached` child from the Daemon**: survives a plain kill only, and shows terminal windows.
- **Node launcher (`process.execPath -e …`) spawning `detached`**: outside the tree, but still no console → terminal windows (this was the first version).
- **Node `spawn` without `detached`, with `windowsHide`**: hidden console, but libuv puts the child in a kill-on-close job, so it dies with its parent.
- **WMI `Win32_Process.Create`**: also outside the tree, but no `CREATE_NO_WINDOW`, and stderr capture is harder.
- **`conhost.exe --headless`**: works, but undocumented.

## Consequences

- PowerShell costs ~1 s at start, once per "Ligar". Inputs reach the script through environment variables, never the script text; each argument is quoted.
- The Runtime isn't our child, so there is no exit event or exit code: the runner polls the pid every second (`code: null`), and stderr goes to `%TEMP%\reator-llm-local\<exe>.stderr.log` (stdout to `<exe>.stdout.log`), truncated on every start, so a crash still reports its last lines.
- `CommandRunner.spawn` is async (the pid comes from the launcher). Stopping still works: `killTree(pid)` for what the Daemon started (and its children), image kill for what it found running.
- Verified for real: no new visible window while starting Ollama, loading and unloading `qwen3:8b`, cancelling and stopping; Ollama survives a tree kill of the Daemon, also when the Daemon runs inside the desktop app.
- On other platforms a detached child already gets its own session and there are no console windows; the launcher is Windows-only.
