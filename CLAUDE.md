@AGENTS.md

## Claude Code

- Verify a visible change with the `reator-verify` skill before calling it done; it drives the app through the chrome-devtools MCP when it's available.
- Run long builds and the Daemon in the foreground or with `Start-Process -WindowStyle Hidden`, so they don't depend on the shell you're in.
- Commit messages end with the `Co-Authored-By` trailer the session provides; PR bodies end with its attribution line.
