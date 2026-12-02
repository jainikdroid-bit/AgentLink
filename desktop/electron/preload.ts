import { contextBridge, ipcRenderer } from "electron"
import type {
  AgentLinkBridge,
  ApiRequestOptions,
  ApiResponse,
  DesktopConfig,
  LocalActionResult,
  LocalLogsResult,
  LocalProbeResult,
  LocalServerAction,
  NotifyOptions,
  PairingPayload,
  PickedAttachment,
  PtyConnectOptions,
  PtyStatusEvent,
  ReleaseCheckResult,
  SaveConfigPatch,
  SseEventMessage,
  SseSubscribeOptions,
  StartLauncherResult,
} from "../shared/ipc-types.ts"

const sseListeners = new Map<string, (message: SseEventMessage) => void>()
const ptyListeners = new Map<
  string,
  { onData: (data: string) => void; onStatus?: (status: PtyStatusEvent) => void }
>()
const focusSessionListeners = new Set<(sessionId: string) => void>()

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

  openExternal(url: string): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("agentlink:shell:open-external", url)
  },

  copyText(text: string): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("agentlink:clipboard:copy", text)
  },

  checkRelease(): Promise<ReleaseCheckResult> {
    return ipcRenderer.invoke("agentlink:release:check")
  },
}

contextBridge.exposeInMainWorld("agentLink", apiBridge)
