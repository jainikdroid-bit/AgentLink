import type { ThemeId } from "./theme-colors.ts"
export type { ThemeId } from "./theme-colors.ts"
export type LanguageId = "ru" | "en"
export type ConnectionMode = "local" | "remote"
export type ApiTarget = "server" | "launcher"

export interface AutoApproveConfig {
  read: boolean
  edit: boolean
  safeCommands: boolean
}

export interface DesktopConfig {
  theme: ThemeId
  language: LanguageId
  mode: ConnectionMode
  /** Local opencode-connect directory override (empty = auto-detect). */
  localConnectDir: string
  /** Remote OpenCode server URL, e.g. http://100.x.y.z:4096 or https://host */
  remoteServerUrl: string
  /** Remote launcher URL override (empty = derive from remoteServerUrl with launcherPort). */
  remoteLauncherUrl: string
  /** Remote launcher port when deriving from remoteServerUrl (default 4095). */
  remoteLauncherPort: number
  /** HTTP Basic Auth username for remote mode (default "opencode"). */
  remoteUsername: string
  /** True when a password is stored in OS safeStorage (plaintext is NEVER sent to renderer). */
  hasRemotePassword: boolean
  /** Active working directory selected in desktop header. */
  workspaceDir: string
  /** Recent workspace directories for quick switching. */
  recentWorkspaces: string[]
  /** Minimize to system tray instead of quitting when closing the window. */
  minimizeToTray: boolean
  /** Start AgentLink Desktop when Windows signs in. */
  launchAtLogin: boolean
  /** Optional per-category auto-approval toggles (all false by default). */
  autoApprove: AutoApproveConfig
  /** Collapse intermediate reasoning & tool blocks into a compact summary pill. */
  compactChatMode: boolean
  /** App version from Electron package.json. */
  appVersion: string
}

export interface SaveConfigPatch {
  theme?: ThemeId
  language?: LanguageId
  mode?: ConnectionMode
  localConnectDir?: string
  remoteServerUrl?: string
  remoteLauncherUrl?: string
  remoteLauncherPort?: number
  remoteUsername?: string
  /**
   * Optional remote password update (stored encrypted via safeStorage in Main process).
   * Omit to keep existing stored password; pass "" to clear it.
   */
  remotePassword?: string
  workspaceDir?: string
  recentWorkspaces?: string[]
  minimizeToTray?: boolean
  launchAtLogin?: boolean
  autoApprove?: Partial<AutoApproveConfig>
  compactChatMode?: boolean
}

export interface ApiRequestOptions {
  /** Which backend to call: "server" (OpenCode :4096) or "launcher" (Launcher/ACP/Git/LLM :4095). */
  target: ApiTarget
  /** Path starting with "/" (may include query string), e.g. "/session" or "/acp/agents". */
  path: string
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  /** Optional query parameters appended to path. */
  query?: Record<string, string | number | boolean | undefined | null>
  /** Optional request headers (Authorization is injected by Main process). */
  headers?: Record<string, string>
  /** Optional workspace directory sent as x-opencode-directory header. */
  directory?: string
  /** JSON-serializable body or raw string. */
  body?: unknown
  /** Recheck a local, literal loopback target in the main process before sending. */
  requireLocalLoopback?: true
  /** Request timeout in milliseconds (default 30000). */
  timeoutMs?: number
}

export interface ApiResponse<T = unknown> {
  ok: boolean
  status: number
  statusText: string
  headers: Record<string, string>
  data: T | null
  text: string
  error?: string
}

export interface SseSubscribeOptions {
  /** Which backend to subscribe to: "server" (OpenCode /event) or "launcher" (ACP /acp/...). */
  target: ApiTarget
  /** SSE endpoint path, e.g. "/event", "/api/event", "/acp/events", "/acp/<id>/events?from=0". */
  path: string
  query?: Record<string, string | number | boolean | undefined | null>
  headers?: Record<string, string>
  directory?: string
}

export interface SseEventMessage {
  subscriptionId: string
  type: "open" | "event" | "error" | "close"
  event?: string
  id?: string
  data?: string
  status?: number
  error?: string
}

export interface LocalProbeResult {
  connectDir: string | null
  hasPassword: boolean
  stateLoaded: boolean
  mode: string
  computerName: string
  serverPort: number
  launcherPort: number
  serverListening: boolean
  serverHealthy: boolean
  launcherListening: boolean
  launcherHealthy: boolean
  launcherVersion: number | null
  acpAvailable: boolean
  tailscaleHost: string | null
  lanHost: string | null
  lanAddresses: string[]
  supervisorFound: boolean
  checkedAt: number
}

export type LocalServerAction = "start" | "stop" | "restart"

export interface LocalActionResult {
  ok: boolean
  action: LocalServerAction
  running?: boolean
  healthy?: boolean
  port?: number
  error?: string
  details?: unknown
}

export interface StartLauncherResult {
  ok: boolean
  started: boolean
  alreadyRunning: boolean
  method: "supervisor" | "launcher" | "none"
  launcherPort: number
  error?: string
}

export interface PairingPayload {
  ok: boolean
  /** 6-digit one-time pairing code (formatted as "123456"). */
  code?: string
  /** Formatted 6-digit code ("123 456"). */
  codeFormatted?: string
  /** Host[:port] for manual pairing entry on the phone. */
  pairAddress?: string
  /** PNG data URL of the pairing QR code (generated inside Main process; password never leaves Main). */
  qrDataUrl?: string
  /** Unix timestamp (ms) when the 6-digit code expires. */
  expiresAt?: number
  computerName?: string
  tailscaleHost?: string | null
  lanHost?: string | null
  serverPort?: number
  launcherPort?: number
  error?: string
}

export interface LocalLogsResult {
  ok: boolean
  logPath: string | null
  lines: string[]
  truncated: boolean
  error?: string
}

export interface ReleaseCheckResult {
  ok: boolean
  currentVersion: string
  latestVersion: string | null
  hasUpdate: boolean
  releaseUrl: string
  releaseName?: string
  publishedAt?: string
  notes?: string
  error?: string
}

export interface PtyConnectOptions {
  ptyId: string
  directory?: string
  /** Optional API route prefix (e.g. "/api" if server mounts PTY under /api/pty). */
  apiPrefix?: string
}

export interface PtyStatusEvent {
  ptyId: string
  status: "connecting" | "open" | "closed" | "error"
  code?: number
  reason?: string
  error?: string
}

export interface NotifyOptions {
  title: string
  body: string
  sessionId?: string
}

export interface PickedAttachment {
  name: string
  mime: string
  dataUrl: string
  size: number
}

export interface ProjectSearchOptions {
  dir: string
  query: string
  maxResults?: number
}

export interface ProjectSearchMatch {
  file: string
  line: number
  preview: string
}

export interface ProjectSearchResult {
  ok: boolean
  matches: ProjectSearchMatch[]
  truncated: boolean
  scannedFiles: number
  error?: string
}

export interface FetchUrlTextOptions {
  url: string
}

export interface FetchUrlTextResult {
  ok: boolean
  url: string
  title?: string
  text: string
  truncated: boolean
  status?: number
  error?: string
}

export type ProjectRuleFileName =
  | "AGENTS.md"
  | ".agentlink-handoff.md"
  | "CLAUDE.md"
  | ".cursorrules"
  | ".github/copilot-instructions.md"

export interface ProjectRuleFile {
  fileName: ProjectRuleFileName
  exists: boolean
  text: string
}

export interface ReadProjectRulesOptions {
  dir: string
  fileName?: ProjectRuleFileName
}

export interface ReadProjectRulesResult {
  ok: boolean
  dir: string
  files: ProjectRuleFile[]
  error?: string
}

export interface WriteProjectRulesOptions {
  dir: string
  fileName: ProjectRuleFileName
  text: string
}

export interface WriteProjectRulesResult {
  ok: boolean
  fileName: ProjectRuleFileName
  error?: string
}

export interface ExportMarkdownOptions {
  defaultName: string
  content: string
}

export interface ExportMarkdownResult {
  ok: boolean
  saved: boolean
  filePath?: string
  error?: string
}

export interface PromptTemplate {
  id: string
  title: string
  titleEn?: string
  category?: string
  text: string
  builtIn?: boolean
}

export type AutomationSchedule =
  | { kind: "interval"; intervalMinutes: number }
  | { kind: "daily"; time: string }
  | { kind: "once"; runAt: number }

export interface AutomationRunRecord {
  id: string
  automationId: string
  startedAt: number
  finishedAt: number
  ok: boolean
  sessionId?: string
  summary?: string
  error?: string
}

export interface AutomationItem {
  id: string
  name: string
  prompt: string
  directory: string
  enabled: boolean
  schedule: AutomationSchedule
  createdAt: number
  updatedAt: number
  lastRunAt?: number
  lastStatus?: "ok" | "error"
  lastSessionId?: string
  nextRunAt: number | null
  runs: AutomationRunRecord[]
}

export interface AutomationSaveInput {
  id?: string
  name: string
  prompt: string
  directory: string
  enabled: boolean
  schedule: AutomationSchedule
}

export interface AutomationRunEvent {
  automation: AutomationItem
  run: AutomationRunRecord
}

export type PcClientId = "opencode" | "codex" | "claude" | "antigravity"
export type PcClientMode = "gui" | "cli"
export type PcClientAction = "start" | "stop"
export interface PcClientModeState {
  installed: boolean
  running: "owned" | "external" | "stopped" | "unknown"
  canStart: boolean
  canStop: boolean
  reason?: string
}
export interface PcClientState {
  id: PcClientId
  gui: PcClientModeState
  cli: PcClientModeState
}
export interface PcClientActionResult {
  ok: boolean
  error?: string
}

/** Public ModelType values from Civitai's /api/v1/enums; omitting types includes future kinds. */
export const civitaiModelTypes = [
  "Checkpoint", "LORA", "LLM", "VisionLanguage", "VAE", "Controlnet", "Upscaler",
  "TextualInversion", "Hypernetwork", "AestheticGradient", "LoCon", "DoRA",
  "MotionModule", "TextEncoder", "UNet", "CLIPVision", "Poses", "Wildcards",
  "Workflows", "ComfyWorkflows", "Detection", "CLIP", "Other",
] as const
export type CivitaiModelType = typeof civitaiModelTypes[number]
export type CivitaiModelFilter = CivitaiModelType | "all"
export interface CivitaiModel { id: number; name: string; type: string; creator: string; baseModel: string; formats: string[] }
export interface CivitaiSearchInput { query: string; type: CivitaiModelFilter }
export type CivitaiSearchResult = { ok: true; models: CivitaiModel[] } | {
  ok: false
  code: "invalid" | "busy" | "not-public" | "rate-limit" | "service" | "response" | "network"
}

export interface McpRegistrySearchOptions {
  query?: string
  cursor?: string
  limit?: number
}

export interface McpRegistryRemote {
  type: "streamable-http" | "sse"
  host: string
  /** Present only for static HTTPS URLs without supplied credentials or headers. */
  url?: string
  requiresConfiguration: boolean
}

export interface McpRegistryServer {
  id: string
  title: string
  description: string
  version: string
  namespace: string
  remotes: McpRegistryRemote[]
}

export interface McpRegistrySearchResult {
  ok: boolean
  servers: McpRegistryServer[]
  nextCursor?: string
  error?: "invalid-query" | "registry-busy" | "registry-unavailable"
}

export interface McpInstallInput {
  id: string
  title: string
  url: string
  transport: "streamable-http" | "sse"
}
export interface InstalledMcpServer extends McpInstallInput {
  authorization: "none" | "authorized"
  updatedAt: number
}
export interface AgentNetworkState {
  proxy: { enabled: boolean; listening: boolean; port?: number }
  installed: InstalledMcpServer[]
}
export interface AgentNetworkActionResult {
  ok: boolean
  error?: string
  state?: AgentNetworkState
  pendingAuthorization?: boolean
}
export interface AgentNetworkConnection {
  ok: boolean
  url?: string
  bearer?: string
  error?: string
}
export interface AgentLinkBridge {
  /** Machine-local MCP broker and official public registry. List/install do not contact upstreams. */
  network: {
    list(): Promise<AgentNetworkState>
    searchRegistry(options?: McpRegistrySearchOptions): Promise<McpRegistrySearchResult>
    install(input: McpInstallInput): Promise<AgentNetworkActionResult>
    remove(id: string): Promise<AgentNetworkActionResult>
    authorize(id: string): Promise<AgentNetworkActionResult>
    setProxyEnabled(enabled: boolean): Promise<AgentNetworkActionResult>
    connection(id: string): Promise<AgentNetworkConnection>
  }

  /** Search public metadata from the official MCP Registry; does not connect or install. */
  searchMcpRegistry(options?: McpRegistrySearchOptions): Promise<McpRegistrySearchResult>

  /** Search allowlisted public Civitai metadata, never media or model files. */
  searchCivitaiModels(input: CivitaiSearchInput): Promise<CivitaiSearchResult>
  /** Inspect Windows developer clients; no applications are started by a status request. */
  pcClientsList(): Promise<PcClientState[]>
  /** Explicit actions only; never stops a process owned by another launcher. */
  pcClientAction(id: PcClientId, mode: PcClientMode, action: PcClientAction): Promise<PcClientActionResult>

  /** Proxy an authenticated HTTP request to OpenCode (:4096) or Launcher (:4095). */
  api<T = unknown>(options: ApiRequestOptions): Promise<ApiResponse<T>>

  /**
   * Subscribe to an authenticated Server-Sent Events stream.
   * Returns an unsubscribe function that closes the stream cleanly.
   */
  subscribeSse(
    options: SseSubscribeOptions,
    listener: (message: SseEventMessage) => void,
  ): () => void

  /**
   * Open an authenticated WebSocket stream to an OpenCode PTY in Main process.
   * Returns an unsubscribe function that closes the WebSocket cleanly.
   */
  ptyConnect(
    options: PtyConnectOptions,
    onData: (data: string) => void,
    onStatus?: (status: PtyStatusEvent) => void,
  ): () => void

  /** Send user input/escape sequences to an open PTY WebSocket by ptyId. */
  ptySend(ptyId: string, data: string): Promise<void>

  /** Show a native OS notification; clicking focuses the window and emits onFocusSession. */
  notify(options: NotifyOptions): Promise<void>

  /** Subscribe to session focus requests triggered by clicking a native notification. */
  onFocusSession(listener: (sessionId: string) => void): () => void

  /** Open native file picker for chat attachments (images/text/code, max 10 MiB per file). */
  pickAttachments(): Promise<PickedAttachment[]>

  /** Read desktop configuration (never contains plaintext passwords). */
  getConfig(): Promise<DesktopConfig>

  /** Save partial desktop configuration; updates theme titleBarOverlay and autostart. */
  saveConfig(patch: SaveConfigPatch): Promise<DesktopConfig>

  /** Local Windows PC server/launcher controls and pairing helpers. */
  localServer: {
    probe(): Promise<LocalProbeResult>
    startLauncher(): Promise<StartLauncherResult>
    action(action: LocalServerAction): Promise<LocalActionResult>
    generatePairing(): Promise<PairingPayload>
    getLogs(tailLines?: number): Promise<LocalLogsResult>
  }

  /** Open native folder picker dialog; returns selected absolute path or null if cancelled. */
  pickDirectory(defaultPath?: string): Promise<string | null>

  /** Open an http/https URL in the user's default browser. */
  openExternal(url: string): Promise<{ ok: boolean; error?: string }>

  /** Copy plain text to the system clipboard. */
  copyText(text: string): Promise<{ ok: boolean }>

  /** Check GitHub Releases (jainikdroid-bit/AgentLink) for a newer desktop version. */
  checkRelease(): Promise<ReleaseCheckResult>

  /** Full-text search across project files (skips .git, node_modules, build outputs, binaries). */
  searchProjectFiles(options: ProjectSearchOptions): Promise<ProjectSearchResult>

  /** Fetch readable text from an http:// or https:// URL (10s timeout, 200 KiB limit). */
  fetchUrlText(options: FetchUrlTextOptions): Promise<FetchUrlTextResult>

  /** Read project rule files (AGENTS.md, CLAUDE.md, .cursorrules, .github/copilot-instructions.md). */
  readProjectRules(options: ReadProjectRulesOptions): Promise<ReadProjectRulesResult>

  /** Save one of the allowlisted project rule files strictly inside dir. */
  writeProjectRules(options: WriteProjectRulesOptions): Promise<WriteProjectRulesResult>

  /** Save Markdown content using native Save dialog (.md filter). */
  exportMarkdown(options: ExportMarkdownOptions): Promise<ExportMarkdownResult>

  /** Persistent prompt template library stored in userData/prompts.json. */
  prompts: {
    list(): Promise<PromptTemplate[]>
    save(templates: PromptTemplate[]): Promise<PromptTemplate[]>
  }

  /** Background automation scheduler stored in userData/automations.json. */
  automations: {
    list(): Promise<AutomationItem[]>
    save(item: AutomationSaveInput): Promise<AutomationItem>
    remove(id: string): Promise<{ ok: boolean }>
    runNow(id: string): Promise<AutomationRunRecord>
    onRun(listener: (event: AutomationRunEvent) => void): () => void
  }
}

declare global {
  interface Window {
    agentLink: AgentLinkBridge
  }
}
