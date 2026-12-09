# AgentLink workspace design

AgentLink should feel like a tool for working across trusted computers, not a showcase for an AI skin. The Windows desktop is the primary workspace; Android keeps the same vocabulary and hierarchy with fewer columns.

## References

- [LM Studio 0.4](https://lmstudio.ai/blog/0.4.0): discover the active model and whether its host is ready without leaving the conversation. AgentLink uses that idea with explicit PC model status rather than duplicating the product layout.
- [Open WebUI conversation organization](https://docs.openwebui.com/features/chat-conversations/chat-features/conversation-organization/): clear projects, recent chats and pinned work. AgentLink keeps those routes in one predictable sidebar rather than repeating them across dashboards.
- [Msty Studio workspace guide](https://msty-studio-docs.nuxt.dev/v3/getting-started/find-your-way): dedicated navigation for tools and workspace state, leaving the conversation as the primary content.

## Layout

- **Windows:** keep workspace navigation, active host and current model separate from the conversation. Place action/status controls near the thing they affect. Keep loading and empty states explicit and quiet. Use a single status entry for PC load, model settings and the launcher rather than a strip of telemetry in every conversation.
- **Android:** lead with the connected workspace and one clear way to start chatting; use a flat, searchable session list. Hardware is a separate screen, so it only samples when useful.
- **Shared visual language:** graphite canvas, warm off-white text, restrained teal for actions/status, quiet borders, clear type sizing, and consistent spacing. Use icons alongside labels for important actions rather than making users memorize them. Where a user deliberately chose a custom theme, retain that choice.
- **Operational states:** distinguish server disconnected, model stopped, launching, ready, and memory policy pending until the next runtime launch. Do not treat unavailable readings as zero. Never start, restart, or stop a model simply because a status panel was opened.

## Интерфейсы для сравнения

| Продукт | Приём, который стоит перенести в AgentLink |
|---|---|
| [Codex](https://openai.com/index/introducing-the-codex-app/) | Группировать чаты по проектам и показывать выбранный worktree в шапке задачи. |
| [Claude Code Desktop](https://code.claude.com/docs/en/desktop) | Открывать diff и результаты рядом с беседой, чтобы для ревью не терялось место в чате. |
| [Cursor](https://cursor.com/changelog/3-0) | Явно показывать, где работает агент — на этом ПК, по сети или в облаке. |
| [VS Code Agents](https://code.visualstudio.com/docs/agents/run/sessions/manage-sessions) | Возврат к задаче из списка по проекту и состоянию, включая завершённые задачи. |
| [Zed](https://zed.dev/docs/ai/parallel-agents) | При смене ACP-агента оставлять стабильную структуру чата и показывать имя агента у сессии. |
| [Google Antigravity](https://antigravity.google/docs/features) | Собирать файлы, изменения, ссылки и исполнителей задачи в одной панели результатов. |
| [OpenCode Desktop](https://dev.opencode.ai/desktop) | Держать предпросмотр проекта рядом с беседой и давать быстрый переход к мобильному управлению. |
| [Happy](https://github.com/slopus/happy) | На телефоне сразу показывать, какие сессии доступны для управления с текущего устройства. |
| [Omnara](https://docs.omnara.com/how-it-works) | Давать один путь к текущей задаче с компьютера и телефона, включая запросы на подтверждение. |
| [Vibe Kanban](https://vibekanban.com/) | Помечать задачи, готовые к ревью, и открывать изменения непосредственно из списка. |
| [n8n](https://docs.n8n.io/workflows/executions/) | Отдельно показывать топологию и состояние выполнения. Привязывать диагностические переходы к конкретным узлам. |

## Карта связей

- Desktop и Android показывают выбранное подключение с двумя ветвями — OpenCode с MCP-коннекторами и лаунчер с ACP-агентами. Подсветка линии показывает доступность маршрута. Статусы коннекторов и агентов берутся из их API. На Android лаунчер появляется, если задан в профиле подключения.
- Узлы ведут к существующим разделам управления. Если список не удалось загрузить, показывается неизвестный статус. Системное сокращение движения отключает анимацию.
- Следующий шаг для карты — несколько хостов с выбором проекта и просмотром причины сбоя по узлу. Для рабочего окна — компактный список задач по проектам и панель изменений рядом с чатом.
