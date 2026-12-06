import { contextBridge, ipcRenderer } from "electron"
import type {
  AgentLinkBridge,
  ApiRequestOptions,
  ApiResponse,
  AutomationItem,
  AutomationRunEvent,
  AutomationRunRecord,
  AutomationSaveInput,
  CivitaiSearchInput,
  CivitaiSearchResult,
  DesktopConfig,
  ExportMarkdownOptions,
  ExportMarkdownResult,
  FetchUrlTextOptions,
  FetchUrlTextResult,
  LocalActionResult,
  LocalLogsResult,
  LocalProbeResult,
  LocalServerAction,
  NotifyOptions,
  PairingPayload,
  PickedAttachment,
  ProjectSearchOptions,
  ProjectSearchResult,
  PromptTemplate,
  PtyConnectOptions,
  PtyStatusEvent,
  ReadProjectRulesOptions,
  ReadProjectRulesResult,
  ReleaseCheckResult,
  SaveConfigPatch,
  SseEventMessage,
  SseSubscribeOptions,
  StartLauncherResult,
  WriteProjectRulesOptions,
  WriteProjectRulesResult,
} from "../shared/ipc-types.ts"

const sseListeners = new Map<string, (message: SseEventMessage) => void>()
const ptyListeners = new Map<
  string,
  { onData: (data: string) => void; onStatus?: (status: PtyStatusEvent) => void }
>()
const focusSessionListeners = new Set<(sessionId: string) => void>()
const automationRunListeners = new Set<(event: AutomationRunEvent) => void>()

let sseCounter = 0
let ptyCounter = 0

ipcRenderer.on("agentlink:sse:message", (_event, message: SseEventMessage) => {
  if (!message || !message.subscriptionId) return
  const listener = sseListeners.get(message.subscriptionId)
  if (!listener) return
  try {
    listener(message)
  } finally {
    if (message.type === "close") {
      sseListeners.delete(message.subscriptionId)
    }
  }
})

ipcRenderer.on(
  "agentlink:pty:data",
  (_event, payload: { connectionId: string; ptyId: string; data: string }) => {
    if (!payload?.connectionId) return
    const entry = ptyListeners.get(payload.connectionId)
    if (!entry) return
    entry.onData(payload.data)
  },
)

ipcRenderer.on(
  "agentlink:pty:status",
  (_event, payload: PtyStatusEvent & { connectionId: string }) => {
    if (!payload?.connectionId) return
    const entry = ptyListeners.get(payload.connectionId)
    if (!entry) return
    try {
      entry.onStatus?.({
        ptyId: payload.ptyId,
        status: payload.status,
        ...(payload.code !== undefined ? { code: payload.code } : {}),
        ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
        ...(payload.error !== undefined ? { error: payload.error } : {}),
      })
    } finally {
      if (payload.status === "closed") {
        ptyListeners.delete(payload.connectionId)
      }
    }
  },
)

ipcRenderer.on("agentlink:focus-session", (_event, sessionId: string) => {
  if (typeof sessionId !== "string" || !sessionId) return
  for (const listener of focusSessionListeners) {
    try {
      listener(sessionId)
    } catch {
      // Isolate listener errors
    }
  }
})

ipcRenderer.on("agentlink:automations:run", (_event, payload: AutomationRunEvent) => {
  if (!payload?.automation || !payload?.run) return
  for (const listener of automationRunListeners) {
    try {
      listener(payload)
    } catch {
      // Isolate listener errors
    }
  }
})

const apiBridge: AgentLinkBridge = {
  api<T = unknown>(options: ApiRequestOptions): Promise<ApiResponse<T>> {
    return ipcRenderer.invoke("agentlink:api", options)
  },

  subscribeSse(
    options: SseSubscribeOptions,
    listener: (message: SseEventMessage) => void,
  ): () => void {
    const subscriptionId = `sse-${++sseCounter}-${Date.now()}`
    sseListeners.set(subscriptionId, listener)
    ipcRenderer.send("agentlink:sse:subscribe", subscriptionId, options)

    let unsubscribed = false
    return () => {
      if (unsubscribed) return
      unsubscribed = true
      sseListeners.delete(subscriptionId)
      ipcRenderer.send("agentlink:sse:unsubscribe", subscriptionId)
    }
  },

  ptyConnect(
    options: PtyConnectOptions,
    onData: (data: string) => void,
    onStatus?: (status: PtyStatusEvent) => void,
  ): () => void {
    const connectionId = `pty-${++ptyCounter}-${Date.now()}`
    ptyListeners.set(connectionId, { onData, onStatus })
    ipcRenderer.send("agentlink:pty:connect", connectionId, options)

    let unsubscribed = false
    return () => {
      if (unsubscribed) return
      unsubscribed = true
      ptyListeners.delete(connectionId)
      ipcRenderer.send("agentlink:pty:disconnect", connectionId, options?.ptyId || "")
    }
  },

  ptySend(ptyId: string, data: string): Promise<void> {
    return ipcRenderer.invoke("agentlink:pty:send", ptyId, data)
  },

  notify(options: NotifyOptions): Promise<void> {
    return ipcRenderer.invoke("agentlink:notify", options)
  },

  onFocusSession(listener: (sessionId: string) => void): () => void {
    focusSessionListeners.add(listener)
    return () => {
      focusSessionListeners.delete(listener)
    }
  },

  pickAttachments(): Promise<PickedAttachment[]> {
    return ipcRenderer.invoke("agentlink:dialog:pick-attachments")
  },

  getConfig(): Promise<DesktopConfig> {
    return ipcRenderer.invoke("agentlink:config:get")
  },

  saveConfig(patch: SaveConfigPatch): Promise<DesktopConfig> {
    return ipcRenderer.invoke("agentlink:config:save", patch)
  },

  searchMcpRegistry(options) {
    return ipcRenderer.invoke("agentlink:mcp-registry:search", options)
  },
  pcClientsList() {
    return ipcRenderer.invoke("agentlink:pc-clients:list")
  },
  pcClientAction(id, mode, action) {
    return ipcRenderer.invoke("agentlink:pc-clients:action", id, mode, action)
  },
  network: {
    list: () => ipcRenderer.invoke("agentlink:network:list"),
    searchRegistry: (options) => ipcRenderer.invoke("agentlink:network:search", options),
    install: (input) => ipcRenderer.invoke("agentlink:network:install", input),
    remove: (id) => ipcRenderer.invoke("agentlink:network:remove", id),
    authorize: (id) => ipcRenderer.invoke("agentlink:network:authorize", id),
    setProxyEnabled: (enabled) => ipcRenderer.invoke("agentlink:network:proxy", enabled),
    connection: (id) => ipcRenderer.invoke("agentlink:network:connection", id),
  },
  localServer: {
    probe(): Promise<LocalProbeResult> {
      return ipcRenderer.invoke("agentlink:local:probe")
    },
    startLauncher(): Promise<StartLauncherResult> {
      return ipcRenderer.invoke("agentlink:local:start-launcher")
    },
    action(action: LocalServerAction): Promise<LocalActionResult> {
      return ipcRenderer.invoke("agentlink:local:action", action)
    },
    generatePairing(): Promise<PairingPayload> {
      return ipcRenderer.invoke("agentlink:local:pairing")
    },
    getLogs(tailLines?: number): Promise<LocalLogsResult> {
      return ipcRenderer.invoke("agentlink:local:logs", tailLines)
    },
  },

  pickDirectory(defaultPath?: string): Promise<string | null> {
    return ipcRenderer.invoke("agentlink:dialog:pick-directory", defaultPath)
  },

  searchCivitaiModels(input: CivitaiSearchInput): Promise<CivitaiSearchResult> {
    return ipcRenderer.invoke("agentlink:civitai:search", input)
  },
  openExternal(url: string): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("agentlink:shell:open-external", url)
  },

  copyText(text: string): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("agentlink:clipboard:copy", text)
  },

  checkRelease(): Promise<ReleaseCheckResult> {
    return ipcRenderer.invoke("agentlink:release:check")
  },

  searchProjectFiles(options: ProjectSearchOptions): Promise<ProjectSearchResult> {
    return ipcRenderer.invoke("agentlink:project:search", options)
  },

  fetchUrlText(options: FetchUrlTextOptions): Promise<FetchUrlTextResult> {
    return ipcRenderer.invoke("agentlink:net:fetch-url-text", options)
  },

  readProjectRules(options: ReadProjectRulesOptions): Promise<ReadProjectRulesResult> {
    return ipcRenderer.invoke("agentlink:project:read-rules", options)
  },

  writeProjectRules(options: WriteProjectRulesOptions): Promise<WriteProjectRulesResult> {
    return ipcRenderer.invoke("agentlink:project:write-rules", options)
  },

  exportMarkdown(options: ExportMarkdownOptions): Promise<ExportMarkdownResult> {
    return ipcRenderer.invoke("agentlink:dialog:export-markdown", options)
  },

  prompts: {
    list(): Promise<PromptTemplate[]> {
      return ipcRenderer.invoke("agentlink:prompts:list")
    },
    save(templates: PromptTemplate[]): Promise<PromptTemplate[]> {
      return ipcRenderer.invoke("agentlink:prompts:save", templates)
    },
  },

  automations: {
    list(): Promise<AutomationItem[]> {
      return ipcRenderer.invoke("agentlink:automations:list")
    },
    save(item: AutomationSaveInput): Promise<AutomationItem> {
      return ipcRenderer.invoke("agentlink:automations:save", item)
    },
    remove(id: string): Promise<{ ok: boolean }> {
      return ipcRenderer.invoke("agentlink:automations:remove", id)
    },
    runNow(id: string): Promise<AutomationRunRecord> {
      return ipcRenderer.invoke("agentlink:automations:run-now", id)
    },
    onRun(listener: (event: AutomationRunEvent) => void): () => void {
      automationRunListeners.add(listener)
      return () => {
        automationRunListeners.delete(listener)
      }
    },
  },
}

contextBridge.exposeInMainWorld("agentLink", apiBridge)
