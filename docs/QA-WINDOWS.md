# Windows package smoke test

Test the existing unpacked Windows artifact without running the setup program:

```powershell
cd desktop
node scripts/smoke-packaged-win.mjs release/win-unpacked/AgentLink.exe "$env:TEMP\agentlink-packaged-qa.json"
npm test
```

Requires Windows and Node 24. The optional JSON output contains only version, test coverage flags and developer-client mode statuses. The test starts a hidden instance from the package, uses a disposable Electron user-data directory (and isolated instance lock), and seeds only that instance with a temporary workspace, temporary connection state and loopback server. The renderer is loaded from `app.asar`. A local-only ephemeral DevTools socket runs renderer assertions; the process and temporary profile are cleaned up afterward.

- The real preload and IPC inventory are used to inspect known GUI and CLI clients. No client action is requested, and a fresh instance must not offer to stop anything.
- Processor, GPU and memory rendering use fixture output through the isolated launcher HTTP API, not the live system's model server. The fixture accepts GET only. AgentLink does not start a model, agent session or launcher.
- `npm test` exercises GUI ownership and CLI lifecycle with in-process mocks, including preventing a stop on an externally owned process.
- Confirmed on Windows with the unpacked AgentLink Desktop 0.27.6 artifact. The setup executable was inspected but not run. The available artifact was unsigned and Windows Sandbox was not present. Installer upgrade, shortcuts, registry effects, and real licensed agent session launch remain unverified; use a disposable Windows VM for installer testing.

## Windows workflow audit

The desktop renderer and Electron main/preload were built into a disposable test app on Windows. The instance used its own user-data directory, workspace, connection state and loopback OpenCode/launcher fixture. No normal profile, setup program, real agent, model, or user project was used. The screenshots were rendered in an offscreen QA build; the same UI was exercised through the real Electron preload and IPC path.

| Journey | Verified result |
| --- | --- |
| Startup | Workspace and connection status reach the initial chat view with zero clicks after booting the QA app. This is a fixture with a configured connection, not a first-time pairing test. |
| New OpenCode chat | One click from the main rail, one fixture creation request. Before the fix returning from another view recreated a chat (two requests total); after the fix it stays at one. |
| OpenCode offline | One click from the rail opens connection diagnostics with no attempted chat creation. Remote-mode recovery directs to connection settings. |
| ACP project file | Three clicks from the chat screen: ACP Agents, Project files on the active linked chat, README.md. Only a scoped listing and one read-only preview were requested. |
| MCP store | One click via the new toolbar button instead of Tools panel → Computer → MCP tools (three). Escape closes the focused, native modal. This native audit opens the store only; mock and protocol tests cover search and connection separately. |
| Resource diagnosis | One click to Models & hardware. CPU, RAM/disk and GPU telemetry now appear before llama.cpp policy controls; absent GPU telemetry does not imply no GPU. |

The window was checked at 1360×860 and 960×620. The navigation changed from 193 px labelled to 62 px compact, and the renderer had no horizontal overflow at either width. The MCP UI now has its own lazily loaded chunk. The Vite production build measured initial application JavaScript at about 602.4 kB gzip before and 590.2 kB gzip after, with about 15.1 kB gzip deferred to the MCP chunk. This is bundle size, not a launch-time benchmark.

Not verified here: signed installer/upgrade, first-time pairing, full desktop accessibility audit, non-fixture ACP/vendor sessions, live external MCP setup, or actual models and GPU loads.
