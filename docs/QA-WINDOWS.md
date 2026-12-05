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
