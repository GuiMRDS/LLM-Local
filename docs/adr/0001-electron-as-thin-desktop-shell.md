# Electron as a thin desktop shell

The desktop app is Electron, used only as a window that ensures the Daemon is running and opens the Daemon-served web UI (`http://127.0.0.1:4317/`). We chose it over Tauri because the whole stack is already Node/TypeScript and the machine has no Rust toolchain; Tauri would require Rust + MSVC and shipping the Node Daemon as a packaged sidecar. The cost is a larger installer (~100 MB) and extra RAM for Chromium, which is acceptable for a personal local tool.

## Consequences

- The desktop app contains no UI code and no runtime logic, so swapping to Tauri later means rewriting only `apps/desktop`.
- There is exactly one UI, loaded from the same origin as the API in both web and desktop.
