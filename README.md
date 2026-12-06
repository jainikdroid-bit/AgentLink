<p align="center">
  <img src="docs/brand/cheri.png" width="200" alt="Cheri, the AgentLink mascot" />
</p>

<h1 align="center">AgentLink</h1>
<p align="center"><sub>formerly OpenCode Mobile · works with opencode, Claude Code, Codex, Gemini CLI and other agents</sub></p>

<p align="center">
  <b>Your coding agent, in your pocket.</b><br/>
  A local-first workspace on Windows and a remote companion on Android.
</p>

<p align="center">
  <b>English</b> ·
  <a href="docs/readme/README.ru.md">Русский</a> ·
  <a href="docs/readme/README.zh-Hans.md">中文</a> ·
  <a href="docs/readme/README.es.md">Español</a> ·
  <a href="docs/readme/README.de.md">Deutsch</a> ·
  <a href="docs/readme/README.fr.md">Français</a> ·
  <a href="docs/readme/README.pt.md">Português</a> ·
  <a href="docs/readme/README.ja.md">日本語</a> ·
  <a href="docs/readme/README.ko.md">한국어</a> ·
  <a href="docs/readme/README.uk.md">Українська</a> ·
  <a href="docs/readme/README.tr.md">Türkçe</a>
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-22d3ee?labelColor=07080c" />
  <img alt="Platforms: Android & Windows" src="https://img.shields.io/badge/platforms-Android%20%2B%20Windows-34f5a5?labelColor=07080c" />
  <img alt="UI languages" src="https://img.shields.io/badge/UI-11%20languages-8a93a8?labelColor=07080c" />
</p>

## Release v0.29.1 · Windows, Linux and Android

- Windows and Linux: unload a running AgentLink-managed model from Computer Resources or Local Studio, or from the local chat when the action is available.
- Android: stop on-device generation from Models, or unload a supported paired computer model from its local chat. This leaves the chat and model files in place.
- New managed local setups use a 15-minute idle unload default. The timer does not interrupt an active generation.
- Install using the files listed under Assets. Automatically generated source archives contain only the public repository, not the source of the current desktop binaries.

| Platform | GitHub | GitLab |
|---|---|---|
| Windows x64 | [Download](https://github.com/jainikdroid-bit/AgentLink/releases/download/v0.29.1/AgentLink-Desktop-0.29.1-win-x64-setup.exe) | [Download](https://gitlab.com/jainikdroid/agentlink-site/-/releases/v0.29.1/downloads/AgentLink-Desktop-0.29.1-win-x64-setup.exe) |
| Linux x64 | [Download](https://github.com/jainikdroid-bit/AgentLink/releases/download/v0.29.1/AgentLink-Desktop-0.29.1-linux-x64.deb) | [Download](https://gitlab.com/jainikdroid/agentlink-site/-/releases/v0.29.1/downloads/AgentLink-Desktop-0.29.1-linux-x64.deb) |
| Android APK | [Download](https://github.com/jainikdroid-bit/AgentLink/releases/download/v0.29.1/AgentLink-0.29.1-arm64-v8a.apk) | [Download](https://gitlab.com/jainikdroid/agentlink-site/-/releases/v0.29.1/downloads/AgentLink-0.29.1-arm64-v8a.apk) |
| SHA-256 | [Download](https://github.com/jainikdroid-bit/AgentLink/releases/download/v0.29.1/SHA256SUMS-0.29.1) | [Download](https://gitlab.com/jainikdroid/agentlink-site/-/releases/v0.29.1/downloads/SHA256SUMS-0.29.1) |

[![Windows Resources showing the Unload model action](docs/screenshots/v0.29.1/windows-resources.png)](docs/screenshots/v0.29.1/windows-resources.png)

[![Linux local chat showing the Unload model action](docs/screenshots/v0.29.1/linux-chat.png)](docs/screenshots/v0.29.1/linux-chat.png)

[![Android chat showing the Unload model action for a paired computer](docs/screenshots/v0.29.1/android-local-chat.png)](docs/screenshots/v0.29.1/android-local-chat.png)

## AgentLink for Windows and Android

Pair your phone with a computer you control, then keep working in the same coding sessions. **AgentLink** is a local-first client for [OpenCode](https://github.com/sst/opencode) and compatible agents using the [Agent Client Protocol](https://agentclientprotocol.com), including Codex, Claude Code and Gemini CLI. The agents keep running on your computer with their own tools and sign-ins. On LAN or Tailscale, AgentLink does not require its own hosted relay; optional internet tunnels use a third party.

[Windows and Android downloads](https://jainikdroid-bit.github.io/AgentLink/download/) · [GitHub Releases](https://github.com/jainikdroid-bit/AgentLink/releases) · [GitLab website](https://jainikdroid.gitlab.io/agentlink-site/)

### What's new in v0.27.8

- **Windows:** see how agents, the PC and MCP tools are connected. Search and save supported remote MCP servers, authorize compatible services, and optionally run a proxy that is reachable only from the same computer.
- **Android:** open the connection map from an ACP or OpenCode chat. It shows the computer paired to that chat and does not silently substitute another one.
- **On the PC:** monitor CPU, RAM, disk and GPU, and configure on-demand startup and idle memory release for a local model server.

<p align="center">
  <img src="docs/screenshots/v0.27.8/windows-hardware.png" width="70%" alt="AgentLink v0.27.8 on Windows: hardware dashboard and local model controls" />
  <img src="docs/screenshots/v0.27.8/android-chat-map.png" width="23%" alt="AgentLink v0.27.8 on Android: the computer, OpenCode, MCP and ACP routes for a chat" />
</p>

Screenshots are from v0.27.8 with test data. AgentLink is an independent community client, not affiliated with OpenCode or any agent vendor. Android package: `cc.agentlabs.opencode`.

## Supported agents

| Agent | How |
|---|---|
| opencode | Native: sessions, models, MCP connectors, terminal, files |
| Claude Code, Codex, Gemini CLI, Cursor, Kimi Code, Mistral Vibe, Augment (Auggie), Factory Droid, Kiro, Goose, Qwen Code, GitHub Copilot CLI | Through ACP: **Sessions → Other agents**. The agent runs on the computer with its own login and tools; the phone shows its answers, plan, tool calls and file changes and asks before it acts |

The *Other agents* screen also lists supported agents that are not installed on the computer yet. Up to four agents run
at once, and a running agent keeps working when you close the screen. Some features (model picker, server-side session
list) are still opencode-only.

## Highlights

**See what the agent is doing.** A live activity bar names the phase (*Agent is thinking*, *Using bash*,
*Writing the answer*), pulses while it works and keeps a timer. While a reasoning model thinks, its block
breathes, previews the last lines of the thought and collapses to *Thought for 0:12* when done.

**Clear chat.** The agent's thinking is shown open by default and its commands and edits fold into one *Actions* line;
both are switches in *Settings → Chat*. *Agent speaks my language* asks the agent to think and reply in the app's language.

**Know what is wrong.** A status chip walks the chain phone → computer → server → agent, says which link is down,
explains why and offers the fix. Error messages say what happened.

**Pair with your computer in one scan.** Run one script on the computer, point the phone camera at the QR
code, confirm, done (no camera? type the 6-digit code). The server stays on `127.0.0.1` and is published only inside
your Tailscale network. At home the app connects straight over the home network, no VPN needed, and the phone has
a built-in Tailscale client, so the Tailscale app is optional.

**Pick the brain, local or cloud.** The model picker has *All / Local / Cloud* chips with counts. Models
served from your own machine (llama.cpp, Ollama, LM Studio, anything on localhost, LAN or Tailscale) are
marked *on your computer*, so switching from a hosted model to your local one is a single tap.

**Connectors on tap.** Settings lists the server's MCP connectors (mail, browser, phone, ...) with on/off
switches. No config editing on the computer.

**Listen and dictate in your language.** Read any reply aloud; voice input follows the app or device
language instead of being English-only.

**Start the server from your phone.** If the server on your computer is off, the app shows a **Start it** button.

**Answer the agent from anywhere.** When the agent asks for approval, a banner with Deny / Always / Allow appears on
any screen, and the notification has the same buttons.

**Talk to it.** Tap the headset: speak, hear the reply, and it listens again.

**Share to AgentLink.** Send text, links, images and small files from any app into a session. Search, multi-select, merge context and pin sessions.

**Workspace & Git.** Monitor your computer's CPU, RAM, disk and uptime; reopen saved ACP agent sessions; browse project files and diffs; stage, commit, switch branches or create isolated worktrees; edit files with offline syntax highlighting; preview local dev servers; and track all active agents from the global attention center and message queue.

**On-device local AI (no Termux required).** Run GGUF models directly on Android via the built-in native `llama.cpp` module (`:localmodel`), with hardware performance presets, thermal protection and reproducible local benchmarks.

**Themes & automatic verified updates.** Switch between Cyber (default), Aurora, Nebula and Ember themes. Verified APK auto-updates (checked via SHA-256 against GitHub Releases, with 24-hour per-version cooldown and Android install confirmation) are enabled by default, and the desktop launcher (v17) updates itself automatically. See [`docs/UPDATES.md`](docs/UPDATES.md).

**Give the agent a phone (optional).** Ready-made tools let an agent look at and tap the screen, read the
battery, send notifications, take photos and more, always behind per-action approval. See
[agent phone tools](#agent-phone-tools).

Also: streaming chat, inline diffs, tool-call approval, image attachments, several servers, biometric lock,
credentials in the Android Keystore, dark mode.

**Terminal and files.** Open a real shell on the computer (xterm in a WebView, with Esc / Tab / Ctrl and
arrow keys) or browse the project and read files, straight from the session header.

## Meet Cheri, Byte, and Orbit

<p align="center"><img src="docs/brand/cheri.png" width="160" alt="Cheri" /></p>

**Cheri** is the default AgentLink mascot. Her ear lights and face show what the agent is doing (thinking, working, writing,
done, offline). She waves, winks, yawns, naps and plays skits in rotation, and reacts when you tap her.

- **3D Cheri** floats over the whole app. She types while the agent works, crouches and ponders during long thinking,
  celebrates when it is done and sleeps when the computer is off. Drag her anywhere, pinch to resize, a quick tap
  cycles her skit and passes through to the button underneath, hold to pick her up and hold a little longer for her menu (hide, transparency, size).
- **Byte** (3D companion fox) and **Orbit** (3D companion robot) are original Three.js procedural 3D companions you can select in **Settings → Avatar**, alongside the animated 2D Cheri.
- The earlier robot mascot **RIG** is also selectable in Settings (including the offline runner game, **RIG RUN**).

Design: dark themes — Cyber (default neon cyan/magenta), Aurora, Nebula and Ember — with monospace in the chrome. Tokens live in
[`src/theme/palettes.ts`](src/theme/palettes.ts) and [`src/theme/cyber.ts`](src/theme/cyber.ts).

**Credit.** The 3D model is "Sendagaya Shino" by the VRoid project (pixiv), an official VRoid Studio sample model. Its
license allows redistribution, modification and commercial use; see
[`web/cheri3d/model/LICENSE.md`](web/cheri3d/model/LICENSE.md).

## Get started — choose your connection

[Windows and Android downloads](https://jainikdroid-bit.github.io/AgentLink/download/) · [GitHub Releases](https://github.com/jainikdroid-bit/AgentLink/releases) · [GitLab website](https://jainikdroid.gitlab.io/agentlink-site/) · [Full setup guide](docs/INSTALL.md) · [Русская инструкция](docs/INSTALL.ru.md)

| Where you connect | Setup |
|---|---|
| From home or away | Tailscale — private network, same account on both devices |
| Same trusted Wi-Fi | LAN — no Tailscale account required |

**1. Prepare your computer.** Open PowerShell on Windows or Terminal on macOS/Linux. Run the command for your platform.

<details open>
<summary>Windows (PowerShell)</summary>

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/jainikdroid-bit/AgentLink/main/tools/opencode-connect.ps1)))
```

For trusted home Wi-Fi only, add `-Mode lan` at the end.

</details>

<details>
<summary>Linux / macOS (Terminal)</summary>

```sh
curl -fsSL https://raw.githubusercontent.com/jainikdroid-bit/AgentLink/main/tools/opencode-connect.sh | sh
```

For trusted home Wi-Fi only, replace the final `sh` with `sh -s -- --mode lan`.

</details>

**2. Install AgentLink on Android.** Get the APK from this project's [GitHub Releases](https://github.com/jainikdroid-bit/AgentLink/releases/latest). In Tailscale mode, sign into the same account on both devices; LAN skips this step.

**3. Pair.** Scan the pairing QR (not the APK QR), enter the six-digit code, or paste the pairing link. Verify the computer name and tap Connect. The installer creates the server password; no manual password entry is needed for pairing.

<details>
<summary>HTTP 401, no computer found, or no model response?</summary>

- HTTP 401: the server rejected credentials. Run the installer again and pair using fresh details. Installer-managed username: `opencode`.
- Computer not found: check that it is awake and on the same trusted LAN or Tailscale network; enter the address printed next to the code if necessary.
- Session error or retries: server access and AI provider login are separate. Configure the provider or sign into the agent on the computer. Never publish passwords, API keys or pairing links.

</details>

### Current release: v0.27.8

See the [download page](https://jainikdroid-bit.github.io/AgentLink/download/) for current installers, release notes and SHA-256 checksums. For more about the PC-side model runner, see [PC local model setup](docs/PC-LOCAL-MODELS.md).

### Let an AI agent do it

Tell your AI agent (Claude Code, opencode, Codex, ...): *"Set up AgentLink for me following
https://github.com/jainikdroid-bit/AgentLink/blob/main/docs/AI-SETUP.md"*. The runbook is written for agents: JSON output,
exit codes, exact commands, safety rules. You only click **Yes** on a Windows prompt, sign in to Tailscale once and tap **Connect** on the phone.

## Agent phone tools

Built in: run the installer with `-PhoneTools` and switch the tools on in the app. The agent gets `phone_*` tools,
including `phone_termux_run` (a bash command in Termux on the phone, approved on the phone each time), and is told about
them (`phone-tools.md` for opencode; ACP agents get the phone MCP server on `session/new`).

Termux needs no manual setup: **Settings → Phone tools → Set up Termux** downloads Termux from its official GitHub
release, checks its SHA-256, installs it and walks you through allowing external apps, the permission and a test command.

Other options run on the desktop side and plug into opencode as MCP servers.

| Tool | What it gives the agent |
|---|---|
| [`@mobilenext/mobile-mcp`](https://www.npmjs.com/package/@mobilenext/mobile-mcp) | See the screen, tap, type, launch apps (adb, wireless debugging) |
| [`tools/termux-mcp/phone_mcp.py`](tools/termux-mcp/phone_mcp.py) | Battery, location, notifications, camera, SMS, clipboard, speech, ... via Termux:API, run over SSH |

Keep them behind a dedicated agent and approval, for example:

```jsonc
"permission": { "phone_*": "ask", "mobile_*": "ask" },
"tools": { "phone_*": false, "mobile_*": false },
"agent": { "phone": { "mode": "primary", "tools": { "phone_*": true, "mobile_*": true } } }
```

**Notifications.** The app itself notifies about approval requests (with Allow / Deny buttons) while it holds
its connection; Android may put it to sleep after a few minutes. A notification you build yourself can open a session and
send a reply to it with a link such as `opencode://session/<id>?replyHex=<hex-encoded text>`.

## Build

Requirements: Node 22+, JDK 17, Android SDK.

```bash
npm ci
npm run typecheck && npm run check:versions && npm test      # unit & i18n tests
node scripts/build-cheri3d.mjs                               # bundles 3D Cheri, Byte and Orbit
cd android && ./gradlew assembleRelease
```

The APKs land in `android/app/build/outputs/apk/release/`: one per CPU architecture (`arm64-v8a` fits almost
every modern phone, `armeabi-v7a` old 32-bit ones, `x86_64` emulators) and a larger universal one. A release build is signed with the debug key unless
you provide your own signing config, so uninstall other builds of the app before installing it.

## Privacy

No analytics, no crash reporting, no accounts. The app talks only to the servers you add. The one other
request is an optional once-a-day check of this project's GitHub releases to tell you about updates.
Credentials live in the Android Keystore.

## License

MIT. See [LICENSE](LICENSE). Based on the MIT-licensed OpenCode Mobile project.
