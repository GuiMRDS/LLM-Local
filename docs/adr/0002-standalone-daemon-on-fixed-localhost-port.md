# Standalone Daemon on a fixed localhost port

All access to Runtimes (HTTP APIs, processes, CLIs) lives in one standalone Node process, the Daemon, bound to `127.0.0.1:4317`. The UI never talks to a Runtime directly. The Daemon also serves the built web UI. The web works without the desktop app (`npm start` + browser), and the desktop app _adopts_ an already-running Daemon (identified via `GET /api/health`) or spawns one, stopping it on exit only if it spawned it.

## Considered Options

- **Daemon inside Electron's main process**: simpler, but the web version would only work while the desktop app is open.
- **Windows service / autostart**: always available, but an invasive install; deferred.

## Consequences

- The port is fixed so the web URL is predictable; if it's taken by another program the Daemon fails loudly instead of picking another port (overridable by env var).
- Only a fixed list of Actions per Provider is executable; the Daemon never runs arbitrary commands. No authentication, because it only binds to localhost.
