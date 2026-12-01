# Runtimes start outside the Daemon's process tree

On Windows the Daemon starts a Runtime (`ollama serve`) through a short-lived launcher: a second Node process (`process.execPath -e …`, `ELECTRON_RUN_AS_NODE=1` under Electron) that spawns the Runtime detached, prints its pid and exits. The Runtime's parent is then a process that no longer exists, so it is not a descendant of the Daemon.

This keeps the promise "closing the Daemon or the app doesn't switch the Runtimes off" in every way the Daemon can die: a plain kill already left the Runtime alive, but a tree kill (`taskkill /T`, a terminal or tool that closes its whole tree) took Ollama down with it, because `detached` doesn't change the parent pid that Windows uses to walk a tree.

## Considered Options

- **Keep the direct `detached` child**: survives a plain kill only.
- **PowerShell `Start-Process -PassThru`**: same effect, but ~1 s to start PowerShell and argument quoting through a second shell.
- **WMI `Win32_Process.Create`**: the parent becomes `WmiPrvSE.exe`, also outside the tree, but it needs PowerShell or COM and makes stderr capture harder.

## Consequences

- The Runtime isn't our child, so there is no exit event or exit code: the runner polls the pid every second (`code: null`), and stderr goes to `%TEMP%\reator-llm-local\<exe>.stderr.log` (truncated on every start) so a crash still reports its last lines.
- `CommandRunner.spawn` is now async (the pid comes from the launcher). Stopping still works: `killTree(pid)` for what the Daemon started, image kill for what it found running.
- On other platforms a detached child already gets its own session; the launcher is Windows-only.
