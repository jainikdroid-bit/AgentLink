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
  PairingPayload,
  ReleaseCheckResult,
  SaveConfigPatch,
  SseEventMessage,
  SseSubscribeOptions,
  StartLauncherResult,
} from "../shared/ipc-types.ts"

const sseListeners = new Map<string, (message: SseEventMessage) => void>()
let sseCounter = 0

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
