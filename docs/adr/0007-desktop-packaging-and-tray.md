# Desktop: tray now, installer when the platform is finished

Status: the tray is implemented; packaging is **decided, implementation deferred** until the platform is declared finished. Whoever builds the installer follows this record.

## Decided

**Tray (implemented).** Closing the window only hides it; the app stays in the system tray with the Reator icon ("Abrir Reator LLM Local", "Sair"), so the Daemon keeps measuring metrics and busy time (ADR-0004). A balloon says so the first time per run. "Sair" stops the Daemon if this app started it, never the Runtimes (ADR-0006). A second launch shows the hidden window.

**Packaging (deferred):**

- **Tool:** electron-builder (NSIS, portable, electron-updater and GitHub Releases from one config). Electron Forge's default Windows maker (Squirrel) is less flexible.
- **Formats:** NSIS installer (`Reator LLM Local Setup x.y.z.exe`: Start menu and desktop shortcuts, listed in Installed apps) **and** a portable `.exe`.
- **Scope:** per user, no admin, in `%LOCALAPPDATA%\Programs\Reator LLM Local` (like Ollama); updates need no elevation.
- **Start with Windows:** a tray menu toggle, off by default (only meaningful for the installed exe).
- **Code signing:** none for now. SmartScreen warns on first install ("Mais informações → Executar assim mesmo"), documented in the README. Signing can be added later without other changes.
- **Uninstall:** keeps `%LOCALAPPDATA%\reator-llm-local` (history, model cache) by default; an unchecked "apagar também meu histórico" option removes it. Models and Runtimes are never touched.
- **Builds:** `npm run dist` locally (output in `release/`) and CI on every `v*` tag: build the installer and the portable exe and publish a GitHub Release with them (public repository: anyone can download).
- **Inside the package:** `daemon.mjs` (one bundled file) and the web UI in `resources/`, outside the asar; the Daemon runs on Electron itself in a utility process, so no Node install is needed (ADR-0009, which replaced `ELECTRON_RUN_AS_NODE=1` so the `RunAsNode` fuse can be off; the installer sets the fuses listed there). `main.ts` resolves those paths from `process.resourcesPath` when packaged.
- **Updates:** installed version uses electron-updater against GitHub Releases: check at start and every 6 h, download in the background, show "Atualização pronta · reiniciar para aplicar" in the tray/top bar, never restart on its own (a restart could cut a model load). The portable version only shows "nova versão disponível" with a link.

## Consequences

- Until the installer exists the app runs with `npm run desktop`, and the executable still carries Electron's icon in Explorer (the window and the tray already use ours).
- The tray means the Daemon runs until "Sair" or shutdown: ~100 MB and ~0.2% CPU for the metrics loop (ADR-0005).
