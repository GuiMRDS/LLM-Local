# What "start" and "stop" mean per Runtime

A Runtime is _running_ when its API answers, regardless of who started it. Stopping differs per Runtime on purpose:

- **Ollama**: start spawns `ollama.exe serve` directly (no tray app). Stop kills the child the Daemon spawned; if Ollama was started externally, the Daemon kills both `ollama app.exe` and `ollama.exe` by name, because the tray app respawns the server if only the server is killed.
- **LM Studio**: start/stop are `lms server start` / `lms server stop`. The Daemon never kills the LM Studio app, since the user may be using its own UI.
  **Observation never goes through `lms`**: every `lms` command (even `ls`/`ps`) wakes the LM Studio service as a side effect, so polling via `lms` would turn LM Studio on. State and models are read over HTTP (`/api/v0/models`) when the server answers, and from the `.gguf` files under `~/.lmstudio/models` when it doesn't. `lms` is used only for Actions.

Loaded models in Ollama use `keep_alive: -1` (stay until unloaded), overriding Ollama's 5-minute idle default, so "loaded" in the UI doesn't silently expire. There is no auto-restart when a Runtime crashes; the user decides.
