# Working with AgentLink

AgentLink runs on Windows, Linux and Android. The Android companion can continue a session on a computer the user controls, via trusted LAN or Tailscale. Agent/provider sign-in is separate from pairing.

## When helping someone install or connect

- Start with the [AI setup runbook](docs/AI-SETUP.md) and [official downloads](https://jainikdroid-bit.github.io/AgentLink/download/). Use the stable release and select the right OS/ABI; check SHA-256 against the matching release manifest.
- Run the documented read-only Doctor first. Confirm the host, network path and which action needs user approval. Ask before installing a dependency, changing networking or stopping a running service. Do not retry pairing to fix a provider sign-in or model error.
- Pairing links, QR contents, server passwords, provider tokens and logs containing them are secrets. Never paste them into issues, prompts handed to other agents, or CI output. Do not expose a server on a public port as a shortcut.

## When contributing

- Read [agent.md](agent.md) for repository and release boundaries. Verify the current branch and worktree before editing. The public source archive may differ from the latest official binaries; don't infer feature parity or move private history into a public repo.
- Use `npm ci` when dependencies are absent, then `npm run typecheck && npm run check:versions && npm test` for relevant changes. Pure logic lives in `src/lib` (no React/Expo imports; use `.ts` extensions for imports loaded directly by tests).
- User-visible strings go through `src/lib/i18n/*.json`. Keep the 11 locales in sync. For new source comments, add the Russian equivalent immediately after the English line.
- Keep documentation-only changes separate from release work. Do not bump versions, build/sign artifacts, tag, publish, or deploy solely because the repo mentions release steps. Do not add analytics or expose private statistics to the public distribution.
- For release work explicitly requested by the owner, keep `app.json`, `package.json`, `android/app/build.gradle` and `changelogs/<versionCode>.txt` aligned. Android release builds require JDK 17 and the Android SDK.

## Кратко по-русски

- Настройка: сначала [диагностика из AI-SETUP](docs/AI-SETUP.md), затем подключение по доверенной LAN или Tailscale. Авторизация провайдера модели выполняется отдельно. Токены, пароли и QR сопряжения не передавайте.
- Разработка: проверьте ветку, не затирайте чужие правки, проверьте тесты. Публичный архив может не совпадать с текущей бинарной сборкой. Закрытые исходники и статистику не публикуйте.
- Источник релизов: [GitHub Releases](https://github.com/jainikdroid-bit/AgentLink/releases); [GitLab](https://gitlab.com/jainikdroid/agentlink-site/-/releases) зеркалирует стабильные файлы. Сборка, подпись, теги и выпуск выполняются только по явной задаче владельца.
