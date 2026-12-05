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
