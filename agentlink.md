# AgentLink: public product reference

> AgentLink is a Windows workspace and Android companion for coding agents that run on a computer you control. It is an independent client, not affiliated with the agent providers.

## What it does

- Work with OpenCode and supported ACP agents such as Codex and Claude Code, with the relevant agent configured separately.
- Follow a session from Android over a trusted LAN or a private Tailscale network. The host must stay running and reachable. Do not expose a local agent port on the public internet.
- Run compatible GGUF models on supported Android devices using the built-in llama.cpp runtime. This does not require the desktop host for inference.
- See the [feature guide](https://jainikdroid-bit.github.io/AgentLink/features/) for connection maps and Windows MCP management. A connector entry does not automatically grant authorization.

## What it is not

- The public website does not host your agent, expose a hosted inference API, or provide access to your sessions, files, account, or subscription.
- The standalone public card only describes the app. It does not connect to any installation.
- The current downloads and their release notes define the shipped version and license terms. The historical source archive's MIT license does not describe every later download.

## Official links

- [Current downloads and checksums](https://jainikdroid-bit.github.io/AgentLink/download/)
- [Release notes](https://github.com/jainikdroid-bit/AgentLink/releases)
- [Setup guide](https://jainikdroid-bit.github.io/AgentLink/guide/) and [руководство на русском](https://jainikdroid-bit.github.io/AgentLink/guide/#ru)
- [Troubleshooting](https://jainikdroid-bit.github.io/AgentLink/troubleshooting/) · [Privacy](https://jainikdroid-bit.github.io/AgentLink/privacy/)
- [Public JSON metadata](https://jainikdroid-bit.github.io/AgentLink/agentlink.json) · [Embedding guide](https://jainikdroid-bit.github.io/AgentLink/integrate/)

## Кратко по-русски

AgentLink — рабочее пространство Windows и приложение Android для подключения к агентам на вашем компьютере. Подключение идёт через доверенную локальную сеть или Tailscale. Для доступа к удалённой сессии компьютер должен оставаться включённым. Некоторые GGUF-модели можно запускать прямо на Android. Публичный сайт не получает доступ к сессиям и не предоставляет API запуска агентов.

## Current release

Release v0.29.1 · Windows, Linux and Android.

- [GitHub release](https://github.com/jainikdroid-bit/AgentLink/releases/tag/v0.29.1)
- [GitLab release](https://gitlab.com/jainikdroid/agentlink-site/-/releases/v0.29.1)

- Windows and Linux: unload a running AgentLink-managed model from Computer Resources or Local Studio, or from the local chat when the action is available.
- Android: stop on-device generation from Models, or unload a supported paired computer model from its local chat. This leaves the chat and model files in place.
- New managed local setups use a 15-minute idle unload default. The timer does not interrupt an active generation.
- Install using the files listed under Assets. Automatically generated source archives contain only the public repository, not the source of the current desktop binaries.
