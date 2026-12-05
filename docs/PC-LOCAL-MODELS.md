# PC local models

AgentLink talks to two Windows processes: OpenCode receives messages and llama.cpp generates replies. The existing AgentLink launcher (v16 or newer) can start the latter without opening a console. Cloud models and the phone's built-in local model do not use this feature.

On Windows, install a llama.cpp build with `--sleep-idle-seconds` support and prepare its router preset. In the launcher configuration directory (normally `%LOCALAPPDATA%\opencode-connect`), save `llm-runtime.json`:

```json
{
  "executable": "C:/Models/llama.cpp/llama-server.exe",
  "args": ["--models-preset", "C:/Models/models.ini", "--models-max", "1"]
}
```

Use absolute paths. Do not include `--host`, `--port`, or `--sleep-idle-seconds` in the profile: the launcher sets these and keeps the model endpoint on loopback. Keep the port the same as the llama.cpp provider in OpenCode. The model IDs in OpenCode must match the IDs returned by the llama.cpp router.

Open the AgentLink settings to select **Ask first**, **On demand**, or **Always** (prewarm a focused chat with a PC model selected). The memory setting is stored on the PC: keep models loaded, or let llama.cpp release model weights after the chosen idle time (30 minutes by default). Changing the timer does not interrupt an active model server; the new value applies the next time it starts through the launcher. Standalone servers you start outside AgentLink keep their own settings. The Hardware tab only polls while visible.

Neither profile needs to be copied to another device or committed. Paired clients can request a configured model, not provide an executable or its arguments.
