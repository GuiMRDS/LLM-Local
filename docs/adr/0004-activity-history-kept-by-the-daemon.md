# Activity history is kept by the Daemon, on disk

What changed in the Runtimes (on/off, model loaded/unloaded, with durations) is derived and stored by the Daemon, not by the page. The `ActivityLog` (`packages/core/src/activity.ts`) diffs consecutive Snapshots, adds timings (start-up, load time, time in memory, busy time from the Metrics) and keeps the newest 200 events in `%LOCALAPPDATA%\reator-llm-local\activity.json`, written atomically (tmp + rename). The web only renders what arrives on the `activity` SSE event.

## Considered Options

- **Diff in the browser** (the first version): simple, but the history vanished on reload, differed between the web and the desktop app, and missed everything that happened while no window was open (e.g. Ollama unloading a model after its keep-alive).
- **A database (SQLite)**: queries for free, but a native dependency and a migration story for a few hundred small records.

## Consequences

- The baseline Snapshot is taken after the Supervisor's first detection, so a Daemon restart doesn't log "ligado" for what was already on; open sessions (model in memory, Runtime on) resume their timers from the saved events.
- Event ids never go back: the file keeps `lastId` next to the events, because the UI's "seen up to" marker (localStorage) compares ids. Clearing the history keeps the counter.
- Changes made while the Daemon is down are not recorded; the next Daemon only sees the new state.
- "Em uso" (busy time) is an estimate: the Runtime's processes above 10% GPU or 20% CPU while the model is loaded. Two models of one Runtime loaded together both get that time, and busy time accumulated before a Daemon restart is lost.
