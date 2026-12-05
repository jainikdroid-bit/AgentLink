<p align="center">
  <img src="docs/brand/cheri.png" width="200" alt="Cheri, the AgentLink mascot" />
</p>

<h1 align="center">AgentLink</h1>
<p align="center"><sub>formerly OpenCode Mobile · works with opencode, Claude Code, Codex, Gemini CLI and other agents</sub></p>

<p align="center">
  <b>Your coding agent, in your pocket.</b><br/>
  A dark, minimal, neon-edged client where you can see the agent think, work and write.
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
  <img alt="Version: v0.27.6" src="https://img.shields.io/badge/release-v0.27.6-ff3df0?labelColor=07080c" />
  <img alt="UI languages" src="https://img.shields.io/badge/UI-11%20languages-8a93a8?labelColor=07080c" />
</p>

### Fresh screenshots (v0.27.4)

**Android (3D Cheri, Compact Chat Mode, 4 Themes & Unified Avatar Picker)**

<p align="center">
  <img src="docs/screenshots/mobile-sessions.png" width="28%" alt="AgentLink Android v0.27.4: Sessions list with floating 3D Cheri and grouped projects" />
  <img src="docs/screenshots/mobile-chat.png" width="28%" alt="AgentLink Android v0.27.4: Chat screen with Compact Chat Mode, 3D Cheri, agent and model pickers" />
  <img src="docs/screenshots/mobile-settings.png" width="28%" alt="AgentLink Android v0.27.4: Settings with Cyber/Aurora/Nebula/Ember themes and unified Cheri/RIG/Byte/Orbit avatar picker" />
</p>

**Windows Desktop (`AgentLink-Desktop-0.27.4-win-x64-setup.exe`)**

<p align="center">
  <img src="docs/screenshots/desktop-chats.png" width="88%" alt="AgentLink Desktop v0.27.4: OpenCode chats with Compact Mode, Review/Diff, Auto-Approve, Ctrl+K, PTY Terminal and Live Preview" />
</p>
<p align="center">
  <img src="docs/screenshots/desktop-workspace.png" width="43%" alt="AgentLink Desktop v0.27.4: Workspace, Git diff, file search and Worktrees" />
  <img src="docs/screenshots/desktop-automations.png" width="43%" alt="AgentLink Desktop v0.27.4: Background Automations scheduler, Project Rules and Prompt Library" />
</p>

A native Android client for coding agents that run on **your own computer**: [opencode](https://github.com/sst/opencode)
out of the box, and through the open [Agent Client Protocol](https://agentclientprotocol.com) also Claude Code, Codex,
Gemini CLI and more (table below). It talks only to the computer **you** run, over your own network. The recommended LAN and Tailscale modes do not require an AgentLink-hosted relay. Optional public tunnels use third-party infrastructure.

> Independent community client; not affiliated with the opencode team or any agent vendor. Android package id: `cc.agentlabs.opencode`.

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

**Themes & automatic verified updates.** Switch between Cyber (default), Aurora, Nebula and Ember themes. Verified APK auto-updates (checked via SHA-256 against GitHub Releases, with 24-hour per-version cooldown and Android install confirmation) are enabled by default, and the desktop launcher (v13) updates itself automatically. See [`docs/UPDATES.md`](docs/UPDATES.md).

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

[Download Android APK](https://github.com/jainikdroid-bit/AgentLink/releases/latest) · [Windows Desktop Setup (.exe)](https://github.com/jainikdroid-bit/AgentLink/releases/download/v0.27.6/AgentLink-Desktop-0.27.6-win-x64-setup.exe) · [Full setup guide](docs/INSTALL.md) · [Русская инструкция](docs/INSTALL.ru.md)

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

### Current release: v0.27.6

[AgentLink v0.27.6](https://github.com/jainikdroid-bit/AgentLink/releases/tag/v0.27.6) refreshes **Windows Desktop** and **Android**, adds PC hardware monitoring, and can launch a configured Windows llama.cpp server on demand with an optional idle-memory policy. See [PC local model setup](docs/PC-LOCAL-MODELS.md). For planned Windows/phone parity improvements, see the [product roadmap](docs/PRODUCT-ROADMAP.ru.md).

- **Compact Chat Mode** (`opencode-mobile#320`): one-tap/one-click toggle in Settings and chat header folds intermediate reasoning & tool calls into an expandable summary.
- **OOM-safe long session pagination** (`opencode-mobile#331`): loads the newest 50 messages first with a **Load earlier messages** button and safely truncates giant tool outputs in memory and UI.
- **Markdown in agent questions** (`opencode#67832`) & **Slash commands on `Enter`** (`opencode#67835`): rich Markdown in interactive agent prompts and instant `/command` selection/send on `Enter` without broken newlines.
- **Worktree `baseBranch` selector** (`opencode#67824`) + **Launcher v14** (`AgentLink-launcher-14.cjs`): create isolated Git worktrees from any chosen branch, alongside UTF-8 body safety, non-blocking ACP discovery, parallel read-only Git queries, and resilient rate limiting.
- **Stable session list & explicit ACP `run.failed`** (`cline#15926`, `#15932`): active session stays pinned across SSE updates and ACP errors surface clearly instead of silent completion.
- **Full AgentLink Desktop for Windows:** Mission Control `AttentionBar`, built-in multi-tab `@xterm/xterm` PTY terminal (`Ctrl+\``), sandboxed Live Preview, Unified & Side-by-Side Diff Review, background Automations scheduler / Project Rules / Prompt Library, `Ctrl+K` Command Palette, `Ctrl+Shift+F` project search, Auto-Approve, Prompt Queue, Fork, `.md` export, smart `@diff`/`@status`/`@terminal`/`@url` contexts, voice input, MCP manager, system tray, autostart, 4 themes, RU/EN.

Release assets: `AgentLink-0.27.4-{arm64-v8a,armeabi-v7a,x86_64}.apk`, universal `AgentLink-0.27.4.apk`, `AgentLink-Desktop-0.27.4-win-x64-setup.exe`, `AgentLink-launcher-14.cjs`, and `SHA256SUMS-0.27.4`.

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
