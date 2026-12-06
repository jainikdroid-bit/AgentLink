import fs from "node:fs"
import path from "node:path"
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  Notification,
  safeStorage,
  shell,
  type WebContents,
} from "electron"
import WebSocket, { type RawData } from "ws"
import type {
  ApiRequestOptions,
  ApiResponse,
  ApiTarget,
  AutomationItem,
  AutomationRunEvent,
  AutomationRunRecord,
  AutomationSaveInput,
  DesktopConfig,
  ExportMarkdownOptions,
  ExportMarkdownResult,
  FetchUrlTextOptions,
  FetchUrlTextResult,
  LocalServerAction,
  NotifyOptions,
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
  ThemeId,
  WriteProjectRulesOptions,
  WriteProjectRulesResult,
} from "../shared/ipc-types.ts"
import {
  generateLocalPairing,
  getLocalEndpoints,
  probeLocalServices,
  readLocalPassword,
  readLocalSupervisorLogs,
  runLocalServerAction,
  startLocalLauncher,
} from "./local-control.ts"
import {
  fetchUrlText,
  PromptTemplateStore,
  readProjectRules,
  searchProjectFiles,
  writeProjectRules,
} from "./project-tools.ts"
import { createCivitaiSearch } from "./civitai-catalog.ts"
import { createClientSupervisor } from "./client-supervisor.ts"
import { createMcpBroker } from "./mcp-broker.ts"
import { createMcpRegistrySearch } from "./mcp-registry.ts"
import { AutomationScheduler, type ExecuteAutomationResult } from "./scheduler.ts"
import {
  buildAttachmentFromBuffer,
  buildProxyHeaders,
  buildPtyHeaders,
  buildPtyWebSocketUrl,
  buildTargetUrl,
  compareSemver,
  DEFAULT_AUTO_APPROVE,
  DEFAULT_STORED_CONFIG,
  deriveLauncherUrl,
  isAllowedExternalUrl,
  MAX_ATTACHMENT_BYTES,
  redactConfigForRenderer,
  resolveLanguageId,
  resolveThemeId,
  sanitizeNotificationPayload,
  sanitizeText,
  type StoredDesktopConfig,
} from "./security.ts"

const GITHUB_RELEASES_API = "https://api.github.com/repos/jainikdroid-bit/AgentLink/releases/latest"
const GITHUB_RELEASES_PAGE = "https://github.com/jainikdroid-bit/AgentLink/releases/latest"

export interface ConfigStoreHooks {
  onThemeChanged?: (theme: ThemeId) => void
  onAutostartChanged?: (enabled: boolean) => void
  onMinimizeToTrayChanged?: (enabled: boolean) => void
}

export class DesktopConfigStore {
  private readonly filePath: string
  private readonly appVersion: string
  private cached: StoredDesktopConfig

  constructor(userDataDir: string, appVersion: string) {
    this.filePath = path.join(userDataDir, "config.json")
    this.appVersion = appVersion
    this.cached = this.loadFromDisk()
  }

  private loadFromDisk(): StoredDesktopConfig {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...DEFAULT_STORED_CONFIG }
      }
      const raw = fs.readFileSync(this.filePath, "utf8")
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ...DEFAULT_STORED_CONFIG }
      }
      return {
        ...DEFAULT_STORED_CONFIG,
        ...parsed,
        theme: resolveThemeId(parsed.theme),
        language: resolveLanguageId(parsed.language),
        mode: parsed.mode === "remote" ? "remote" : "local",
        remotePasswordEncrypted:
          typeof parsed.remotePasswordEncrypted === "string" ? parsed.remotePasswordEncrypted : "",
        autoApprove: {
          read: Boolean(parsed.autoApprove?.read),
          edit: Boolean(parsed.autoApprove?.edit),
          safeCommands: Boolean(parsed.autoApprove?.safeCommands),
        },
      }
    } catch {
      return { ...DEFAULT_STORED_CONFIG }
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    fs.writeFileSync(this.filePath, JSON.stringify(this.cached, null, 2), { mode: 0o600 })
  }

  getStored(): StoredDesktopConfig {
    return this.cached
  }

  getPublicConfig(): DesktopConfig {
    return redactConfigForRenderer(this.cached, this.appVersion)
  }

  getRemotePassword(): string {
    const enc = this.cached.remotePasswordEncrypted
    if (!enc) return ""
    try {
      if (!safeStorage.isEncryptionAvailable()) return ""
      return safeStorage.decryptString(Buffer.from(enc, "base64"))
    } catch {
      return ""
    }
  }

  update(patch: SaveConfigPatch, hooks: ConfigStoreHooks = {}): DesktopConfig {
    const next: StoredDesktopConfig = { ...this.cached }

    if (patch.theme !== undefined) next.theme = resolveThemeId(patch.theme)
    if (patch.language !== undefined) next.language = resolveLanguageId(patch.language)
    if (patch.mode !== undefined) next.mode = patch.mode === "remote" ? "remote" : "local"
    if (typeof patch.localConnectDir === "string") next.localConnectDir = patch.localConnectDir.trim()
    if (typeof patch.remoteServerUrl === "string") next.remoteServerUrl = patch.remoteServerUrl.trim()
    if (typeof patch.remoteLauncherUrl === "string") next.remoteLauncherUrl = patch.remoteLauncherUrl.trim()
    if (
      typeof patch.remoteLauncherPort === "number" &&
      Number.isInteger(patch.remoteLauncherPort) &&
      patch.remoteLauncherPort >= 1 &&
      patch.remoteLauncherPort <= 65535
    ) {
      next.remoteLauncherPort = patch.remoteLauncherPort
    }
    if (typeof patch.remoteUsername === "string" && patch.remoteUsername.trim()) {
      next.remoteUsername = patch.remoteUsername.trim()
    }
    if (typeof patch.workspaceDir === "string") {
      const dir = patch.workspaceDir.trim()
      next.workspaceDir = dir
      if (dir) {
        const deduped = [dir, ...next.recentWorkspaces.filter((w) => w !== dir)].slice(0, 12)
        next.recentWorkspaces = deduped
      }
    }
    if (Array.isArray(patch.recentWorkspaces)) {
      const cleaned: string[] = []
      for (const item of patch.recentWorkspaces) {
        if (typeof item === "string" && item.trim() && !cleaned.includes(item.trim())) {
          cleaned.push(item.trim())
        }
      }
      next.recentWorkspaces = cleaned.slice(0, 12)
    }
    if (typeof patch.minimizeToTray === "boolean") next.minimizeToTray = patch.minimizeToTray
    if (typeof patch.launchAtLogin === "boolean") next.launchAtLogin = patch.launchAtLogin
    if (typeof patch.compactChatMode === "boolean") next.compactChatMode = patch.compactChatMode
    if (patch.autoApprove && typeof patch.autoApprove === "object") {
      const prevApprove = next.autoApprove ?? DEFAULT_AUTO_APPROVE
      next.autoApprove = {
        read: typeof patch.autoApprove.read === "boolean" ? patch.autoApprove.read : prevApprove.read,
        edit: typeof patch.autoApprove.edit === "boolean" ? patch.autoApprove.edit : prevApprove.edit,
        safeCommands:
          typeof patch.autoApprove.safeCommands === "boolean"
            ? patch.autoApprove.safeCommands
            : prevApprove.safeCommands,
      }
    }

    if (patch.remotePassword !== undefined) {
      const rawPwd = String(patch.remotePassword)
      if (!rawPwd) {
        next.remotePasswordEncrypted = ""
      } else {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("OS safeStorage encryption is unavailable; refusing to save plaintext password")
        }
        next.remotePasswordEncrypted = safeStorage.encryptString(rawPwd).toString("base64")
      }
    }

    const themeChanged = next.theme !== this.cached.theme
    const autostartChanged = next.launchAtLogin !== this.cached.launchAtLogin
    const trayChanged = next.minimizeToTray !== this.cached.minimizeToTray

    this.cached = next
    this.persist()

    if (themeChanged) hooks.onThemeChanged?.(next.theme)
    if (autostartChanged) hooks.onAutostartChanged?.(next.launchAtLogin)
    if (trayChanged) hooks.onMinimizeToTrayChanged?.(next.minimizeToTray)

    return this.getPublicConfig()
  }
}

interface EffectiveConnection {
  baseUrl: string
  username: string
  password: string
}

function resolveConnection(store: DesktopConfigStore, target: ApiTarget): EffectiveConnection {
  const cfg = store.getStored()
  if (cfg.mode === "remote") {
    if (!cfg.remoteServerUrl) {
      throw new Error("Remote server URL is not configured")
    }
    const baseUrl =
      target === "server"
        ? cfg.remoteServerUrl.replace(/\/+$/, "")
        : deriveLauncherUrl(cfg.remoteServerUrl, cfg.remoteLauncherPort, cfg.remoteLauncherUrl)
    return {
      baseUrl,
      username: cfg.remoteUsername || "opencode",
      password: store.getRemotePassword(),
    }
  }

  const local = getLocalEndpoints(cfg.localConnectDir)
  const password = readLocalPassword(local.connectDir)
  return {
    baseUrl: target === "server" ? local.serverUrl : local.launcherUrl,
    username: "opencode",
    password,
  }
}

function parseSseFrames(
  buffer: string,
  emit: (frame: { event?: string; id?: string; data: string }) => void,
): string {
  const normalized = buffer.replace(/\r\n/g, "\n").replace(/\r/g, "\n")
  const parts = normalized.split("\n\n")
  const remainder = parts.pop() ?? ""

  for (const block of parts) {
    if (!block.trim()) continue
    let eventName: string | undefined
    let id: string | undefined
    const dataLines: string[] = []
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue
      const colonIdx = line.indexOf(":")
      const field = colonIdx >= 0 ? line.slice(0, colonIdx) : line
      let value = colonIdx >= 0 ? line.slice(colonIdx + 1) : ""
      if (value.startsWith(" ")) value = value.slice(1)
      if (field === "event") eventName = value
      else if (field === "id") id = value
      else if (field === "data") dataLines.push(value)
    }
    if (dataLines.length > 0 || eventName) {
      emit({ event: eventName, id, data: dataLines.join("\n") })
    }
  }
  return remainder
}

export function registerIpcHandlers(deps: {
  configStore: DesktopConfigStore
  getMainWindow: () => BrowserWindow | null
  showMainWindow?: () => void
  resolveIconPath?: () => string
  hooks: ConfigStoreHooks
}): { cleanupAllSse: () => void; cleanupAllPty: () => void; stopScheduler: () => void } {
  const { configStore, getMainWindow, showMainWindow, resolveIconPath, hooks } = deps
  const userDataDir = app.getPath("userData")
  const promptStore = new PromptTemplateStore(userDataDir)
  const pcClients = createClientSupervisor(() => configStore.getStored().localConnectDir)
  const searchMcpRegistry = createMcpRegistrySearch()
  const mcpBroker = createMcpBroker(path.join(userDataDir, "mcp-broker.json"), {
    encrypt(value) {
      if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text"))
        throw new Error("credential-storage-unavailable")
      return safeStorage.encryptString(value).toString("base64")
    },
    decrypt(value) {
      if (!safeStorage.isEncryptionAvailable() || (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text"))
        throw new Error("credential-storage-unavailable")
      return safeStorage.decryptString(Buffer.from(value, "base64"))
    },
    openBrowser: (url) => shell.openExternal(url),
  })
  app.once("before-quit", () => mcpBroker.close())

  // Map<webContentsId, Map<subscriptionId, AbortController>>
  const sseStreams = new Map<number, Map<string, AbortController>>()
  // Map<webContentsId, Map<ptyId, { connectionId: string; ws: WebSocket }>>
  const ptySockets = new Map<number, Map<string, { connectionId: string; ws: WebSocket }>>()
  // Keep references to active notifications until closed so GC doesn't drop click listeners on Windows.
  const activeNotifications = new Set<Notification>()

  const stopStream = (webContentsId: number, subscriptionId: string) => {
    const bucket = sseStreams.get(webContentsId)
    const ctrl = bucket?.get(subscriptionId)
    if (ctrl) {
      ctrl.abort()
      bucket?.delete(subscriptionId)
    }
  }

  const stopPty = (webContentsId: number, ptyId: string, expectedConnectionId?: string) => {
    const bucket = ptySockets.get(webContentsId)
    const entry = bucket?.get(ptyId)
    if (!entry) return
    if (expectedConnectionId && entry.connectionId !== expectedConnectionId) return
    bucket?.delete(ptyId)
    try {
      if (entry.ws.readyState === WebSocket.OPEN || entry.ws.readyState === WebSocket.CONNECTING) {
        entry.ws.close(1000, "client disconnect")
      }
    } catch {
      try {
        entry.ws.terminate()
      } catch {
        // ignore
      }
    }
  }

  const cleanupForWebContents = (webContentsId: number) => {
    const bucket = sseStreams.get(webContentsId)
    if (bucket) {
      for (const ctrl of bucket.values()) {
        ctrl.abort()
      }
      bucket.clear()
      sseStreams.delete(webContentsId)
    }
    const ptyBucket = ptySockets.get(webContentsId)
    if (ptyBucket) {
      for (const ptyId of [...ptyBucket.keys()]) {
        stopPty(webContentsId, ptyId)
      }
      ptyBucket.clear()
      ptySockets.delete(webContentsId)
    }
  }

  const cleanupAllSse = () => {
    for (const id of [...sseStreams.keys()]) {
      const bucket = sseStreams.get(id)
      if (!bucket) continue
      for (const ctrl of bucket.values()) ctrl.abort()
      bucket.clear()
      sseStreams.delete(id)
    }
  }

  const cleanupAllPty = () => {
    for (const id of [...ptySockets.keys()]) {
      const bucket = ptySockets.get(id)
      if (!bucket) continue
      for (const ptyId of [...bucket.keys()]) stopPty(id, ptyId)
      bucket.clear()
      ptySockets.delete(id)
    }
  }

  const sendSseMessage = (sender: WebContents, msg: SseEventMessage) => {
    if (!sender.isDestroyed()) {
      sender.send("agentlink:sse:message", msg)
    }
  }

  const sendPtyData = (sender: WebContents, payload: { connectionId: string; ptyId: string; data: string }) => {
    if (!sender.isDestroyed()) {
      sender.send("agentlink:pty:data", payload)
    }
  }

  const sendPtyStatus = (sender: WebContents, payload: PtyStatusEvent & { connectionId: string }) => {
    if (!sender.isDestroyed()) {
      sender.send("agentlink:pty:status", payload)
    }
  }

  const ensureWebContentsHooks = (sender: WebContents) => {
    const senderId = sender.id
    const alreadyHooked = sseStreams.has(senderId) || ptySockets.has(senderId)
    if (!sseStreams.has(senderId)) sseStreams.set(senderId, new Map())
    if (!ptySockets.has(senderId)) ptySockets.set(senderId, new Map())
    if (!alreadyHooked) {
      sender.once("destroyed", () => cleanupForWebContents(senderId))
      sender.on("did-start-navigation", () => cleanupForWebContents(senderId))
    }
  }

  // ----- Config -----
  ipcMain.handle("agentlink:config:get", () => configStore.getPublicConfig())
  ipcMain.handle("agentlink:config:save", (_event, patch: SaveConfigPatch) =>
    configStore.update(patch || {}, hooks),
  )

  // ----- Authenticated HTTP proxy -----
  ipcMain.handle("agentlink:api", async (_event, options: ApiRequestOptions): Promise<ApiResponse> => {
    let secret = ""
    try {
      if (!options || (options.target !== "server" && options.target !== "launcher")) {
        return {
          ok: false,
          status: 400,
          statusText: "Bad Request",
          headers: {},
          data: null,
          text: "",
          error: "Invalid API target",
        }
      }
      const conn = resolveConnection(configStore, options.target)
      if (options.requireLocalLoopback === true) {
        const address = new URL(conn.baseUrl)
        if (configStore.getStored().mode !== "local" || options.target !== "server" ||
            !["127.0.0.1", "[::1]"].includes(address.hostname)) {
          return { ok:false, status:403, statusText:"Forbidden", headers:{}, data:null, text:"", error:"Local loopback is required" }
        }
      }
      secret = conn.password
      const url = buildTargetUrl(conn.baseUrl, options.path, options.query)
      const method = options.method || "GET"
      const hasBody = options.body !== undefined && options.body !== null && method !== "GET"
      const bodyStr = hasBody
        ? typeof options.body === "string"
          ? options.body
          : JSON.stringify(options.body)
        : undefined
      const headers = buildProxyHeaders({
        username: conn.username,
        password: conn.password,
        directory: options.directory,
        headers: options.headers,
        hasBody,
      })

      const controller = new AbortController()
      const timeoutMs = Math.min(Math.max(Number(options.timeoutMs) || 30_000, 1000), 120_000)
      const timer = setTimeout(() => controller.abort(), timeoutMs)

      try {
        const res = await fetch(url, {
          method,
          headers,
          body: bodyStr,
          redirect: "manual",
          signal: controller.signal,
        })
        const text = await res.text()
        let data: unknown = null
        if (text) {
          try {
            data = JSON.parse(text)
          } catch {
            data = null
          }
        }
        const respHeaders: Record<string, string> = {}
        res.headers.forEach((value, key) => {
          if (key.toLowerCase() !== "set-cookie") {
            respHeaders[key] = value
          }
        })
        return {
          ok: res.ok,
          status: res.status,
          statusText: res.statusText,
          headers: respHeaders,
          data,
          text,
          error: res.ok
            ? undefined
            : sanitizeText(
                typeof (data as Record<string, unknown> | null)?.error === "string"
                  ? String((data as Record<string, unknown>).error)
                  : `HTTP ${res.status} ${res.statusText}`.trim(),
                secret ? [secret] : [],
              ),
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        ok: false,
        status: 0,
        statusText: "",
        headers: {},
        data: null,
        text: "",
        error: sanitizeText(message, secret ? [secret] : []),
      }
    }
  })

  // ----- Authenticated SSE stream proxy -----
  ipcMain.on(
    "agentlink:sse:subscribe",
    (event, subscriptionId: string, options: SseSubscribeOptions) => {
      const sender = event.sender
      const senderId = sender.id
      if (!subscriptionId || !options || (options.target !== "server" && options.target !== "launcher")) {
        sendSseMessage(sender, {
          subscriptionId: String(subscriptionId || ""),
          type: "error",
          error: "Invalid SSE subscription options",
        })
        return
      }

      ensureWebContentsHooks(sender)
      const bucket = sseStreams.get(senderId)!

      stopStream(senderId, subscriptionId)
      const controller = new AbortController()
      bucket.set(subscriptionId, controller)

      void (async () => {
        let secret = ""
        try {
          const conn = resolveConnection(configStore, options.target)
          secret = conn.password
          const url = buildTargetUrl(conn.baseUrl, options.path, options.query)
          const headers = buildProxyHeaders({
            username: conn.username,
            password: conn.password,
            directory: options.directory,
            headers: options.headers,
            acceptSse: true,
          })

          const res = await fetch(url, {
            method: "GET",
            headers,
            redirect: "manual",
            signal: controller.signal,
          })

          if (!res.ok || !res.body) {
            sendSseMessage(sender, {
              subscriptionId,
              type: "error",
              status: res.status,
              error: `SSE HTTP ${res.status} ${res.statusText}`.trim(),
            })
            sendSseMessage(sender, { subscriptionId, type: "close" })
            return
          }

          sendSseMessage(sender, { subscriptionId, type: "open", status: res.status })

          const reader = res.body.getReader()
          const decoder = new TextDecoder("utf-8")
          let pending = ""

          while (!controller.signal.aborted && !sender.isDestroyed()) {
            const { value, done } = await reader.read()
            if (done) break
            pending += decoder.decode(value, { stream: true })
            pending = parseSseFrames(pending, (frame) => {
              sendSseMessage(sender, {
                subscriptionId,
                type: "event",
                event: frame.event,
                id: frame.id,
                data: frame.data,
              })
            })
          }

          // Flush trailing decoder bytes.
          pending += decoder.decode()
          if (pending.trim()) {
            parseSseFrames(`${pending}\n\n`, (frame) => {
              sendSseMessage(sender, {
                subscriptionId,
                type: "event",
                event: frame.event,
                id: frame.id,
                data: frame.data,
              })
            })
          }

          if (!controller.signal.aborted) {
            sendSseMessage(sender, { subscriptionId, type: "close" })
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            const message = error instanceof Error ? error.message : String(error)
            sendSseMessage(sender, {
              subscriptionId,
              type: "error",
              error: sanitizeText(message, secret ? [secret] : []),
            })
            sendSseMessage(sender, { subscriptionId, type: "close" })
          }
        } finally {
          bucket?.delete(subscriptionId)
        }
      })()
    },
  )

  ipcMain.on("agentlink:sse:unsubscribe", (event, subscriptionId: string) => {
    stopStream(event.sender.id, subscriptionId)
  })

  // ----- Authenticated PTY WebSocket proxy -----
  ipcMain.on(
    "agentlink:pty:connect",
    (event, connectionId: string, options: PtyConnectOptions) => {
      const sender = event.sender
      const senderId = sender.id
      const ptyId = typeof options?.ptyId === "string" ? options.ptyId.trim() : ""
      if (!connectionId || !ptyId) {
        sendPtyStatus(sender, {
          connectionId: String(connectionId || ""),
          ptyId,
          status: "error",
          error: "Invalid PTY connect options",
        })
        return
      }

      ensureWebContentsHooks(sender)
      stopPty(senderId, ptyId)

      let secret = ""
      try {
        const conn = resolveConnection(configStore, "server")
        secret = conn.password
        const wsUrl = buildPtyWebSocketUrl(conn.baseUrl, ptyId, {
          directory: options.directory,
          apiPrefix: options.apiPrefix,
        })
        const headers = buildPtyHeaders({
          username: conn.username,
          password: conn.password,
          directory: options.directory,
        })

        sendPtyStatus(sender, { connectionId, ptyId, status: "connecting" })

        const ws = new WebSocket(wsUrl, {
          headers,
          handshakeTimeout: 15_000,
        })
        const bucket = ptySockets.get(senderId)!
        bucket.set(ptyId, { connectionId, ws })

        ws.on("open", () => {
          sendPtyStatus(sender, { connectionId, ptyId, status: "open" })
        })

        ws.on("message", (raw: RawData) => {
          let text = ""
          if (typeof raw === "string") {
            text = raw
          } else if (Buffer.isBuffer(raw)) {
            text = raw.toString("utf8")
          } else if (Array.isArray(raw)) {
            text = Buffer.concat(raw).toString("utf8")
          } else {
            text = Buffer.from(raw).toString("utf8")
          }
          sendPtyData(sender, { connectionId, ptyId, data: text })
        })

        ws.on("error", (err) => {
          const message = err instanceof Error ? err.message : String(err)
          sendPtyStatus(sender, {
            connectionId,
            ptyId,
            status: "error",
            error: sanitizeText(message, secret ? [secret] : []),
          })
        })

        ws.on("close", (code, reasonBuf) => {
          const current = ptySockets.get(senderId)?.get(ptyId)
          if (current?.connectionId === connectionId) {
            ptySockets.get(senderId)?.delete(ptyId)
          }
          const reason = reasonBuf ? reasonBuf.toString("utf8") : ""
          sendPtyStatus(sender, {
            connectionId,
            ptyId,
            status: "closed",
            code,
            ...(reason ? { reason: sanitizeText(reason, secret ? [secret] : []) } : {}),
          })
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        sendPtyStatus(sender, {
          connectionId,
          ptyId,
          status: "error",
          error: sanitizeText(message, secret ? [secret] : []),
        })
      }
    },
  )

  ipcMain.on("agentlink:pty:disconnect", (event, connectionId: string, ptyId: string) => {
    if (!ptyId) return
    stopPty(event.sender.id, ptyId, connectionId)
  })

  ipcMain.handle("agentlink:pty:send", (event, ptyId: string, data: string): void => {
    const cleanId = typeof ptyId === "string" ? ptyId.trim() : ""
    if (!cleanId || typeof data !== "string") return
    const entry = ptySockets.get(event.sender.id)?.get(cleanId)
    if (!entry || entry.ws.readyState !== WebSocket.OPEN) return
    try {
      entry.ws.send(data)
    } catch {
      // Ignore writes raced with close
    }
  })

  // ----- Native OS notifications -----
  const showDesktopNotification = (options: NotifyOptions): void => {
    if (!Notification.isSupported()) return
    const knownSecrets: string[] = []
    try {
      const cfg = configStore.getStored()
      if (cfg.mode === "remote") {
        const rp = configStore.getRemotePassword()
        if (rp) knownSecrets.push(rp)
      } else {
        const lp = readLocalPassword(getLocalEndpoints(cfg.localConnectDir).connectDir)
        if (lp) knownSecrets.push(lp)
      }
    } catch {
      // ignore secret collection failure
    }

    const clean = sanitizeNotificationPayload(options, knownSecrets)
    const iconPath = resolveIconPath?.()
    const icon = iconPath && fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : undefined

    const notification = new Notification({
      title: clean.title,
      body: clean.body,
      ...(icon && !icon.isEmpty() ? { icon } : {}),
    })
    activeNotifications.add(notification)

    const release = () => activeNotifications.delete(notification)
    notification.once("close", release)
    notification.once("failed", release)
    notification.once("click", () => {
      release()
      showMainWindow?.()
      if (clean.sessionId) {
        const win = getMainWindow()
        if (win && !win.isDestroyed()) {
          win.webContents.send("agentlink:focus-session", clean.sessionId)
        }
      }
    })
    notification.show()
  }

  ipcMain.handle("agentlink:notify", (_event, options: NotifyOptions): void => {
    showDesktopNotification(options)
  })

  // ----- Chat attachments file picker (10 MiB max per file) -----
  ipcMain.handle("agentlink:dialog:pick-attachments", async (): Promise<PickedAttachment[]> => {
    const win = getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "Images, Code & Text",
          extensions: [
            "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg",
            "txt", "md", "json", "yaml", "yml", "xml", "csv", "log", "pdf",
            "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java",
            "kt", "c", "cpp", "h", "hpp", "cs", "sh", "ps1", "bat", "sql",
            "html", "css", "scss", "toml", "ini", "diff", "patch",
          ],
        },
        { name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"] },
        { name: "All Files", extensions: ["*"] },
      ],
    }

    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return []

    const attachments: PickedAttachment[] = []
    for (const filePath of result.filePaths) {
      try {
        const stat = fs.statSync(filePath)
        if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES) continue
        const buf = fs.readFileSync(filePath)
        attachments.push(buildAttachmentFromBuffer(filePath, buf, MAX_ATTACHMENT_BYTES))
      } catch {
        // Skip unreadable or oversized files safely
      }
    }
    return attachments
  })

  // ----- Official MCP Registry (read-only metadata) -----
  ipcMain.handle("agentlink:mcp-registry:search", (event, options?: unknown) => {
    const main = getMainWindow()?.webContents
    if (!main || main !== event.sender || event.senderFrame !== main.mainFrame) {
      return { ok: false, servers: [], error: "invalid-query" }
    }
    return searchMcpRegistry(options)
  })

  // ----- Explicit Windows developer client controls -----
  ipcMain.handle("agentlink:pc-clients:list", (event) => {
    const main = getMainWindow()?.webContents
    if (!main || main !== event.sender || event.senderFrame !== main.mainFrame) return []
    return pcClients.list()
  })
  ipcMain.handle("agentlink:pc-clients:action", (event, id: unknown, mode: unknown, action: unknown) => {
    const main = getMainWindow()?.webContents
    if (!main || main !== event.sender || event.senderFrame !== main.mainFrame) return { ok: false, error: "invalid-action" }
    return pcClients.action(id, mode, action)
  })
  // ----- Windows-local MCP catalog, OAuth and loopback service -----
  const networkHandler = (method: string, handler: (input?: unknown) => unknown) => {
    ipcMain.handle("agentlink:network:" + method, (event, input?: unknown) => {
      const main = getMainWindow()?.webContents
      if (!main || main !== event.sender || event.senderFrame !== main.mainFrame) throw new Error("untrusted-renderer")
      return handler(input)
    })
  }
  networkHandler("list", () => mcpBroker.list())
  networkHandler("search", searchMcpRegistry)
  networkHandler("install", mcpBroker.install)
  networkHandler("remove", mcpBroker.remove)
  networkHandler("authorize", mcpBroker.authorize)
  networkHandler("proxy", mcpBroker.setProxyEnabled)
  networkHandler("connection", mcpBroker.connection)

  // ----- Local PC server & launcher controls -----
  ipcMain.handle("agentlink:local:probe", () =>
    probeLocalServices(configStore.getStored().localConnectDir),
  )
  ipcMain.handle("agentlink:local:start-launcher", () =>
    startLocalLauncher(configStore.getStored().localConnectDir),
  )
  ipcMain.handle("agentlink:local:action", (_event, action: LocalServerAction) =>
    runLocalServerAction(action, configStore.getStored().localConnectDir),
  )
  ipcMain.handle("agentlink:local:pairing", () =>
    generateLocalPairing({ overrideDir: configStore.getStored().localConnectDir }),
  )
  ipcMain.handle("agentlink:local:logs", (_event, tailLines?: number) =>
    readLocalSupervisorLogs(tailLines, configStore.getStored().localConnectDir),
  )

  const searchCivitai = createCivitaiSearch()
  ipcMain.handle("agentlink:civitai:search", (_event, input: unknown) => searchCivitai(input))

  // ----- Native desktop utilities -----
  ipcMain.handle("agentlink:dialog:pick-directory", async (_event, defaultPath?: string) => {
    const win = getMainWindow()
    const opts: Electron.OpenDialogOptions = {
      properties: ["openDirectory"],
      ...(defaultPath && fs.existsSync(defaultPath) ? { defaultPath } : {}),
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle("agentlink:shell:open-external", async (_event, rawUrl: string) => {
    if (!isAllowedExternalUrl(rawUrl)) {
      return { ok: false, error: "Only http:// and https:// URLs are allowed" }
    }
    try {
      await shell.openExternal(rawUrl.trim())
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle("agentlink:clipboard:copy", (_event, text: string) => {
    clipboard.writeText(String(text ?? ""))
    return { ok: true }
  })

  ipcMain.handle("agentlink:release:check", async (): Promise<ReleaseCheckResult> => {
    const currentVersion = app.getVersion()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": `AgentLink-Desktop/${currentVersion}`,
        },
        signal: controller.signal,
      })
      if (!res.ok) {
        return {
          ok: false,
          currentVersion,
          latestVersion: null,
          hasUpdate: false,
          releaseUrl: GITHUB_RELEASES_PAGE,
          error: `GitHub API returned HTTP ${res.status}`,
        }
      }
      const data = (await res.json()) as {
        tag_name?: string
        html_url?: string
        name?: string
        published_at?: string
        body?: string
      }
      const latestVersion = String(data.tag_name || "").replace(/^v/i, "") || null
      const hasUpdate = Boolean(latestVersion && compareSemver(latestVersion, currentVersion) > 0)
      return {
        ok: true,
        currentVersion,
        latestVersion,
        hasUpdate,
        releaseUrl:
          typeof data.html_url === "string" && isAllowedExternalUrl(data.html_url)
            ? data.html_url
            : GITHUB_RELEASES_PAGE,
        releaseName: typeof data.name === "string" ? data.name : undefined,
        publishedAt: typeof data.published_at === "string" ? data.published_at : undefined,
        notes: typeof data.body === "string" ? data.body.slice(0, 4000) : undefined,
      }
    } catch (error) {
      return {
        ok: false,
        currentVersion,
        latestVersion: null,
        hasUpdate: false,
        releaseUrl: GITHUB_RELEASES_PAGE,
        error: error instanceof Error ? error.message : String(error),
      }
    } finally {
      clearTimeout(timer)
    }
  })

  // ----- Stage 3: Project search, URL reader, project rules, markdown export, prompts & automations -----
  ipcMain.handle(
    "agentlink:project:search",
    (_event, options: ProjectSearchOptions): ProjectSearchResult => searchProjectFiles(options),
  )

  ipcMain.handle(
    "agentlink:net:fetch-url-text",
    (_event, options: FetchUrlTextOptions): Promise<FetchUrlTextResult> => fetchUrlText(options),
  )

  ipcMain.handle(
    "agentlink:project:read-rules",
    (_event, options: ReadProjectRulesOptions): ReadProjectRulesResult => readProjectRules(options),
  )

  ipcMain.handle(
    "agentlink:project:write-rules",
    (_event, options: WriteProjectRulesOptions): WriteProjectRulesResult => writeProjectRules(options),
  )

  ipcMain.handle(
    "agentlink:dialog:export-markdown",
    async (_event, options: ExportMarkdownOptions): Promise<ExportMarkdownResult> => {
      const rawName = String(options?.defaultName || "session-export.md")
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
        .trim()
      const fileName = rawName.toLowerCase().endsWith(".md") ? rawName : `${rawName || "session-export"}.md`
      const win = getMainWindow()
      const saveOpts: Electron.SaveDialogOptions = {
        defaultPath: fileName,
        filters: [
          { name: "Markdown", extensions: ["md"] },
          { name: "All Files", extensions: ["*"] },
        ],
      }
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts)
      if (res.canceled || !res.filePath) {
        return { ok: true, saved: false }
      }
      try {
        fs.writeFileSync(res.filePath, String(options?.content ?? ""), "utf8")
        return { ok: true, saved: true, filePath: res.filePath }
      } catch (error) {
        return {
          ok: false,
          saved: false,
          error: sanitizeText(error instanceof Error ? error.message : String(error)),
        }
      }
    },
  )

  ipcMain.handle("agentlink:prompts:list", (): PromptTemplate[] => promptStore.list())
  ipcMain.handle("agentlink:prompts:save", (_event, templates: PromptTemplate[]): PromptTemplate[] =>
    promptStore.save(templates),
  )

  const executeAutomationViaOpenCode = async (item: AutomationItem): Promise<ExecuteAutomationResult> => {
    let secret = ""
    try {
      const conn = resolveConnection(configStore, "server")
      secret = conn.password
      const dir = item.directory || configStore.getStored().workspaceDir || undefined
      const title = `[Auto] ${item.name}`.slice(0, 100)

      const postJson = async (apiPath: string, body: unknown, timeoutMs = 30_000) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          const res = await fetch(buildTargetUrl(conn.baseUrl, apiPath), {
            method: "POST",
            headers: buildProxyHeaders({
              username: conn.username,
              password: conn.password,
              directory: dir,
              hasBody: true,
            }),
            body: JSON.stringify(body),
            redirect: "manual",
            signal: controller.signal,
          })
          const text = await res.text()
          let json: Record<string, unknown> | null = null
          try {
            const parsed = text ? JSON.parse(text) : null
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              json = parsed as Record<string, unknown>
            }
          } catch {
            // non-JSON
          }
          return { ok: res.ok, status: res.status, json, text }
        } finally {
          clearTimeout(timer)
        }
      }

      // Try OpenCode v2 (/api/session + /prompt), fall back to v1 (/session + /prompt_async).
      let apiVersion: "v2" | "v1" = "v2"
      let createRes = await postJson("/api/session", { title })
      if (createRes.status === 404 || createRes.status === 405) {
        apiVersion = "v1"
        createRes = await postJson("/session", { title })
      }
      if (!createRes.ok) {
        return {
          ok: false,
          error: sanitizeText(`Failed to create session (HTTP ${createRes.status})`, secret ? [secret] : []),
        }
      }

      const dataObj =
        apiVersion === "v2" && createRes.json?.data && typeof createRes.json.data === "object"
          ? (createRes.json.data as Record<string, unknown>)
          : createRes.json
      const sessionId = typeof dataObj?.id === "string" ? dataObj.id : ""
      if (!sessionId) {
        return { ok: false, error: "Server did not return a session id" }
      }

      const promptRes =
        apiVersion === "v2"
          ? await postJson(`/api/session/${encodeURIComponent(sessionId)}/prompt`, {
              text: item.prompt,
              files: [],
            })
          : await postJson(`/session/${encodeURIComponent(sessionId)}/prompt_async`, {
              parts: [{ type: "text", text: item.prompt }],
            })

      if (!promptRes.ok) {
        return {
          ok: false,
          sessionId,
          error: sanitizeText(`Prompt failed (HTTP ${promptRes.status})`, secret ? [secret] : []),
        }
      }

      return {
        ok: true,
        sessionId,
        summary: `Launched in session ${sessionId.slice(0, 12)}`,
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return { ok: false, error: sanitizeText(msg, secret ? [secret] : []) }
    }
  }

  const scheduler = new AutomationScheduler({
    userDataDir,
    execute: executeAutomationViaOpenCode,
    onRun: (event: AutomationRunEvent) => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send("agentlink:automations:run", event)
      }
      const isRu = configStore.getStored().language !== "en"
      showDesktopNotification({
        title: event.run.ok
          ? isRu
            ? `Автоматизация запущена: ${event.automation.name}`
            : `Automation started: ${event.automation.name}`
          : isRu
            ? `Ошибка автоматизации: ${event.automation.name}`
            : `Automation failed: ${event.automation.name}`,
        body: event.run.ok
          ? event.run.summary || (isRu ? "Нажмите, чтобы открыть сессию" : "Click to open session")
          : event.run.error || "Unknown error",
        sessionId: event.run.sessionId,
      })
    },
  })
  scheduler.start()

  ipcMain.handle("agentlink:automations:list", (): AutomationItem[] => scheduler.list())
  ipcMain.handle("agentlink:automations:save", (_event, input: AutomationSaveInput): AutomationItem =>
    scheduler.save(input),
  )
  ipcMain.handle("agentlink:automations:remove", (_event, id: string): { ok: boolean } =>
    scheduler.remove(String(id || "")),
  )
  ipcMain.handle("agentlink:automations:run-now", (_event, id: string): Promise<AutomationRunRecord> =>
    scheduler.runNow(String(id || "")),
  )

  return { cleanupAllSse, cleanupAllPty, stopScheduler: () => scheduler.stop() }
}
