# Windows metrics come from one long-lived PowerShell/CIM loop

The Daemon reads machine and per-process metrics (CPU, speed, memory, disk, network, GPU engines, VRAM, and the Runtimes' processes) from a single `powershell.exe` started once, which loops over `Get-CimInstance Win32_PerfFormattedData_*` and prints one JSON line per sample (~2.5 s). `createMetricsMonitor` (`packages/core/src/metrics.ts`) parses the lines, groups processes per Runtime (children count for their parent, so Ollama's `llama-server.exe` is Ollama's) and streams `Metrics` on the `metrics` SSE event. Off Windows, a Node source gives CPU, RAM and uptime only.

## Considered Options

- **Spawn a command per sample**: PowerShell takes ~1 s just to start; too slow and too heavy at this rate.
- **`Get-Counter` / performance counter paths**: counter names are localized (e.g. Portuguese Windows), so paths break across machines; CIM class names are always English.
- **A native Node module (PDH, DXGI)**: fastest, but a compiled dependency to build and ship for every Electron/Node version.
- **nvidia-smi / vendor tools**: vendor-specific; the reference machine has an AMD GPU. The GPU engine counters work for any vendor through WDDM.

## Consequences

- Cost measured on the reference machine: ~115 MB and ~0.2% of the CPU for the PowerShell loop, running while the Daemon runs (also with no window open, so busy time keeps being measured).
- If the loop dies it is restarted after 3 s. Fields the OS doesn't report are `null` and the UI shows "—".
- Total VRAM comes from the display adapter's registry key (`HardwareInformation.qwMemorySize`), the largest adapter wins.
