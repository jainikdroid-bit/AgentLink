// EN: Keep renderer-facing config, credentials, proxy requests and untrusted text at explicit desktop boundaries.
// RU: Явно отделяем настройки интерфейса, учётные данные, прокси-запросы и недоверенный текст в настольном приложении.
import crypto from "node:crypto"
import path from "node:path"
import type {
  AutoApproveConfig,
  DesktopConfig,
  LanguageId,
  NotifyOptions,
  PickedAttachment,
  ThemeId,
} from "../shared/ipc-types.ts"

export const VALID_THEMES: readonly ThemeId[] = ["cyber", "aurora", "nebula", "ember"]
export const VALID_LANGUAGES: readonly LanguageId[] = ["ru", "en"]

// EN: Permissions default to manual approval; theme and language defaults are independent.
// RU: По умолчанию действия нужно подтверждать вручную. Тема и язык на разрешения не влияют.
export const DEFAULT_AUTO_APPROVE: AutoApproveConfig = {
  read: false,
  edit: false,
  safeCommands: false,
}

export interface StoredDesktopConfig {
  theme: ThemeId
  language: LanguageId
  mode: "local" | "remote"
  localConnectDir: string
  remoteServerUrl: string
  remoteLauncherUrl: string
  remoteLauncherPort: number
  remoteUsername: string
  /** Base64-encoded safeStorage ciphertext. Never exposed to renderer. */
  remotePasswordEncrypted: string
  workspaceDir: string
  recentWorkspaces: string[]
  minimizeToTray: boolean
  launchAtLogin: boolean
  autoApprove: AutoApproveConfig
  compactChatMode: boolean
}

export const DEFAULT_STORED_CONFIG: StoredDesktopConfig = {
  theme: "cyber",
  language: "ru",
  mode: "local",
  localConnectDir: "",
  remoteServerUrl: "",
  remoteLauncherUrl: "",
  remoteLauncherPort: 4095,
  remoteUsername: "opencode",
  remotePasswordEncrypted: "",
  workspaceDir: "",
  recentWorkspaces: [],
  minimizeToTray: true,
  launchAtLogin: false,
  autoApprove: { ...DEFAULT_AUTO_APPROVE },
  compactChatMode: false,
}

export interface TitleBarOverlayTheme {
  color: string
  symbolColor: string
  height: number
  windowBg: string
}

export const TITLEBAR_THEME_OVERLAYS: Record<ThemeId, TitleBarOverlayTheme> = {
  cyber: { color: "#00000000", symbolColor: "#e8ecf4", height: 40, windowBg: "#07080c" },
  aurora: { color: "#00000000", symbolColor: "#E6F6ED", height: 40, windowBg: "#071310" },
  nebula: { color: "#00000000", symbolColor: "#F0EAFE", height: 40, windowBg: "#100C1D" },
  ember: { color: "#00000000", symbolColor: "#FFF0DF", height: 40, windowBg: "#17110D" },
}

export function resolveThemeId(value: unknown): ThemeId {
  return typeof value === "string" && (VALID_THEMES as readonly string[]).includes(value)
    ? (value as ThemeId)
    : "cyber"
}

export function resolveLanguageId(value: unknown): LanguageId {
  return typeof value === "string" && (VALID_LANGUAGES as readonly string[]).includes(value)
    ? (value as LanguageId)
    : "ru"
}

export function getTitleBarOverlay(theme: ThemeId): TitleBarOverlayTheme {
  return TITLEBAR_THEME_OVERLAYS[resolveThemeId(theme)]
}

/**
 * Projects stored main-process config into a safe DTO for the renderer.
 * Plaintext or encrypted passwords are NEVER included.
 */
// EN: Build the renderer payload field by field; expose only the presence of a saved password, not its value or ciphertext.
// RU: Собираем данные для интерфейса по полям: передаём только признак сохранённого пароля, не его значение и не шифротекст.
export function redactConfigForRenderer(
  stored: Partial<StoredDesktopConfig> | null | undefined,
  appVersion: string,
): DesktopConfig {
  const s = stored ?? {}
  const recent = Array.isArray(s.recentWorkspaces)
    ? s.recentWorkspaces.filter((v): v is string => typeof v === "string" && v.trim().length > 0).slice(0, 12)
    : []
  const remoteLauncherPort =
    typeof s.remoteLauncherPort === "number" && Number.isInteger(s.remoteLauncherPort) && s.remoteLauncherPort >= 1 && s.remoteLauncherPort <= 65535
      ? s.remoteLauncherPort
      : 4095

  return {
    theme: resolveThemeId(s.theme),
    language: resolveLanguageId(s.language),
    mode: s.mode === "remote" ? "remote" : "local",
    localConnectDir: typeof s.localConnectDir === "string" ? s.localConnectDir.trim() : "",
    remoteServerUrl: typeof s.remoteServerUrl === "string" ? s.remoteServerUrl.trim() : "",
    remoteLauncherUrl: typeof s.remoteLauncherUrl === "string" ? s.remoteLauncherUrl.trim() : "",
    remoteLauncherPort,
    remoteUsername: typeof s.remoteUsername === "string" && s.remoteUsername.trim() ? s.remoteUsername.trim() : "opencode",
    hasRemotePassword: typeof s.remotePasswordEncrypted === "string" && s.remotePasswordEncrypted.length > 0,
    workspaceDir: typeof s.workspaceDir === "string" ? s.workspaceDir.trim() : "",
    recentWorkspaces: recent,
    minimizeToTray: typeof s.minimizeToTray === "boolean" ? s.minimizeToTray : true,
    launchAtLogin: typeof s.launchAtLogin === "boolean" ? s.launchAtLogin : false,
    autoApprove: {
      read: Boolean(s.autoApprove?.read),
      edit: Boolean(s.autoApprove?.edit),
      safeCommands: Boolean(s.autoApprove?.safeCommands),
    },
    compactChatMode: Boolean(s.compactChatMode),
    appVersion,
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Redacts passwords, Basic/Bearer Authorization headers, pairing query secrets,
 * env credentials, GitHub tokens, and any explicitly known runtime secrets.
 */
// EN: Scrub known secret representations first, then apply pattern-based redaction. This is not a guarantee that arbitrary text is safe to share.
// RU: Сначала закрываем известные представления секретов, затем применяем шаблоны. Это не гарантия, что произвольным текстом можно делиться.
export function sanitizeText(input: string, knownSecrets: readonly string[] = []): string {
  let out = String(input ?? "")

  // 1. Exact runtime secrets first (raw, URI-encoded, and opencode:secret Base64).
  for (const rawSecret of knownSecrets) {
    const secret = String(rawSecret || "").trim()
    if (secret.length < 4) continue
    const variants = new Set<string>([
      secret,
      encodeURIComponent(secret),
      Buffer.from(`opencode:${secret}`, "utf8").toString("base64"),
      Buffer.from(secret, "utf8").toString("base64"),
    ])
    for (const v of variants) {
      if (v.length < 4) continue
      out = out.replace(new RegExp(escapeRegExp(v), "g"), "[REDACTED]")
    }
  }

  // 2. Authorization headers and Basic/Bearer credentials.
  out = out.replace(/(authorization\s*[:=]\s*["']?)(basic|bearer)\s+[A-Za-z0-9+/_=-]+/gi, "$1$2 [REDACTED]")
  out = out.replace(/\b(Basic|Bearer)\s+[A-Za-z0-9+/_=-]{8,}/g, "$1 [REDACTED]")

  // 3. Basic auth credentials embedded in URLs (http://user:pass@host).
  out = out.replace(/(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi, "$1$2:[REDACTED]@")

  // 4. Query parameters carrying secrets (e.g. opencode://connect?url=...&password=...).
  out = out.replace(/([?&](?:password|passwd|pwd|token|secret|api[_-]?key|auth)=)([^&\s"']+)/gi, "$1[REDACTED]")

  // 5. Key/value pairs and JSON fields for passwords/tokens.
  out = out.replace(
    /((?:OPENCODE_SERVER_PASSWORD|GITHUB_TOKEN|API_KEY|ACCESS_TOKEN|AUTH_TOKEN|password|passwd|secret|token)["']?\s*[:=]\s*["']?)([^"'\s,;}\]]+)/gi,
    "$1[REDACTED]",
  )

  // 6. Common token prefixes (GitHub, OpenAI/Anthropic-like keys).
  out = out.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g, "[REDACTED]")
  out = out.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED]")
  out = out.replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]")

  return out
}

export function sanitizeLogs(lines: readonly string[], knownSecrets: readonly string[] = []): string[] {
  return lines.map((line) => sanitizeText(line, knownSecrets))
}

// EN: Basic encodes credentials but does not encrypt them; transport protection is separate.
// RU: Basic кодирует учётные данные, но не шифрует их. Защита транспорта настраивается отдельно.
export function buildBasicAuthHeader(username: string, password: string): string {
  const user = username || "opencode"
  return `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`
}

/** Matches tools/launcher.js: sha256("<nonce>:<password>") in hex. */
// EN: Validate the nonce before computing the launcher's proof from the shared password.
// RU: Проверяем формат одноразового значения перед расчётом подтверждения для лаунчера из общего пароля.
export function computeHelloProof(nonce: string, password: string): string {
  if (!/^[A-Za-z0-9]{16,64}$/.test(nonce)) {
    throw new Error("Invalid nonce format")
  }
  if (!password) {
    throw new Error("Password is required for hello proof")
  }
  return crypto.createHash("sha256").update(`${nonce}:${password}`).digest("hex")
}

/** Matches tools/connect.js opencode://connect pairing link format. */
// EN: The pairing link contains credentials. Treat the whole link as private, including optional network hints.
// RU: Ссылка привязки содержит учётные данные. Считаем приватной всю ссылку, включая необязательные сетевые подсказки.
export function buildPairingLink(params: {
  url: string
  password: string
  name: string
  launcherPort?: number
  topic?: string
  lan?: string | null
}): string {
  const e = encodeURIComponent
  const launcherPart = params.launcherPort ? `&launcher=${params.launcherPort}` : ""
  const topicPart = params.topic ? `&topic=${e(params.topic)}` : ""
  const lanPart = params.lan ? `&lan=${e(params.lan)}` : ""
  return `opencode://connect?url=${e(params.url)}&password=${e(params.password)}&name=${e(params.name)}${launcherPart}${topicPart}${lanPart}`
}

// EN: Only HTTP(S) links can leave the app through this helper; protocol checks alone do not make a site trusted.
// RU: Эта проверка разрешает открывать вне приложения только HTTP(S). Допустимый протокол не делает сайт доверенным.
export function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(String(rawUrl || "").trim())
    return parsed.protocol === "https:" || parsed.protocol === "http:"
  } catch {
    return false
  }
}

// EN: Accept a path under the configured service, not an absolute destination supplied by the renderer.
// RU: Принимаем путь внутри настроенного сервиса, а не абсолютный адрес от интерфейса.
export function normalizeProxyPath(rawPath: string): string {
  const cleaned = String(rawPath || "").replace(/[\r\n]/g, "").trim()
  if (!cleaned || !cleaned.startsWith("/") || cleaned.startsWith("//")) {
    throw new Error("Invalid proxy path")
  }
  return cleaned
}

// EN: Parser errors must not carry the supplied URL or a raw error cause across IPC.
// RU: Ошибки разбора не должны передавать через IPC исходный адрес или необработанную причину.
function parseDesktopUrl(value: string, message: string): URL {
  try {
    return new URL(value)
  } catch {
    throw new Error(message)
  }
}

// EN: Build the request from the configured base and proxy path, then encode query values with URLSearchParams.
// RU: Строим запрос из настроенного адреса и прокси-пути, затем кодируем параметры через URLSearchParams.
export function buildTargetUrl(
  baseUrl: string,
  rawPath: string,
  query?: Record<string, string | number | boolean | undefined | null>,
): string {
  const base = String(baseUrl || "").trim().replace(/\/+$/, "")
  if (!/^https?:\/\//i.test(base)) {
    throw new Error("Invalid target base URL")
  }
  const normalizedPath = normalizeProxyPath(rawPath)
  const url = parseDesktopUrl(`${base}${normalizedPath}`, "Invalid target base URL")
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null) continue
      url.searchParams.set(key, String(value))
    }
  }
  return url.toString()
}

// EN: An explicit launcher overrides the derived one. The derived URL keeps the server host and drops its resource path.
// RU: Явный адрес лаунчера имеет приоритет. Производный адрес сохраняет хост сервера, но не путь к ресурсу.
export function deriveLauncherUrl(
  serverUrl: string,
  launcherPort = 4095,
  overrideUrl = "",
): string {
  const explicit = String(overrideUrl || "").trim().replace(/\/+$/, "")
  if (explicit) {
    if (!/^https?:\/\//i.test(explicit)) {
      throw new Error("Invalid launcher URL")
    }
    return explicit
  }
  const cleanServer = String(serverUrl || "").trim().replace(/\/+$/, "")
  if (!/^https?:\/\//i.test(cleanServer)) {
    throw new Error("Invalid server URL")
  }
  const parsed = parseDesktopUrl(cleanServer, "Invalid server URL")
  parsed.port = String(launcherPort)
  parsed.pathname = ""
  parsed.search = ""
  parsed.hash = ""
  return parsed.toString().replace(/\/+$/, "")
}

// EN: The renderer must not choose the upstream identity or HTTP framing; these headers are controlled in the main process.
// RU: Интерфейс не должен задавать учётные данные сервера или параметры передачи HTTP. Эти заголовки формирует главный процесс.
const BLOCKED_CALLER_HEADERS = new Set([
  "authorization",
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
])

export function buildProxyHeaders(opts: {
  username?: string
  password?: string
  directory?: string
  headers?: Record<string, string>
  hasBody?: boolean
  acceptSse?: boolean
}): Record<string, string> {
  const out: Record<string, string> = {}
  if (opts.headers) {
    for (const [k, v] of Object.entries(opts.headers)) {
      if (!k || typeof v !== "string") continue
      if (BLOCKED_CALLER_HEADERS.has(k.toLowerCase())) continue
      out[k] = v.replace(/[\r\n]/g, "")
    }
  }
  if (opts.password) {
    out["Authorization"] = buildBasicAuthHeader(opts.username || "opencode", opts.password)
  }
  if (opts.directory && opts.directory.trim()) {
    out["x-opencode-directory"] = opts.directory.trim().replace(/[\r\n]/g, "")
  }
  if (opts.acceptSse) {
    out["Accept"] = "text/event-stream"
    out["Cache-Control"] = "no-cache"
  } else if (opts.hasBody) {
    const hasContentType = Object.keys(out).some((k) => k.toLowerCase() === "content-type")
    if (!hasContentType) {
      out["Content-Type"] = "application/json"
    }
  }
  return out
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    String(v || "")
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return da > db ? 1 : -1
  }
  return 0
}

/** Converts http(s):// base URL to ws(s):// PTY WebSocket URL with optional apiPrefix and directory query. */
// EN: Map HTTP(S) to WebSocket transport and encode the terminal ID as one path segment.
// RU: Преобразуем HTTP(S) в транспорт WebSocket и кодируем идентификатор терминала как один сегмент пути.
export function buildPtyWebSocketUrl(
  baseUrl: string,
  ptyId: string,
  options?: { directory?: string; apiPrefix?: string },
): string {
  const cleanBase = String(baseUrl || "").trim().replace(/\/+$/, "")
  if (!/^https?:\/\//i.test(cleanBase) && !/^wss?:\/\//i.test(cleanBase)) {
    throw new Error("Invalid PTY base URL")
  }
  const cleanId = String(ptyId || "").replace(/[\r\n]/g, "").trim()
  if (!cleanId) {
    throw new Error("PTY id is required")
  }

  let prefix = ""
  if (options?.apiPrefix && options.apiPrefix.trim()) {
    const rawPrefix = options.apiPrefix.trim().replace(/\/+$/, "")
    if (!rawPrefix.startsWith("/") || rawPrefix.startsWith("//") || /[\r\n?#]/.test(rawPrefix)) {
      throw new Error("Invalid PTY apiPrefix")
    }
    prefix = rawPrefix
  }

  const wsBase = cleanBase.replace(/^http/i, "ws")
  const url = parseDesktopUrl(`${wsBase}${prefix}/pty/${encodeURIComponent(cleanId)}/connect`, "Invalid PTY base URL")
  const dir = options?.directory?.replace(/[\r\n]/g, "").trim()
  if (dir) {
    url.searchParams.set("directory", dir)
  }
  return url.toString()
}

export function buildPtyHeaders(opts: {
  username?: string
  password?: string
  directory?: string
}): Record<string, string> {
  const headers: Record<string, string> = {}
  if (opts.password) {
    headers["Authorization"] = buildBasicAuthHeader(opts.username || "opencode", opts.password)
  }
  const dir = opts.directory?.replace(/[\r\n]/g, "").trim()
  if (dir) {
    headers["x-opencode-directory"] = dir
  }
  return headers
}

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024 // 10 MiB

const ATTACHMENT_MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".xml": "application/xml",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".csv": "text/csv",
  ".log": "text/plain",
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".scss": "text/plain",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".cjs": "text/javascript",
  ".jsx": "text/javascript",
  ".ts": "text/typescript",
  ".tsx": "text/typescript",
  ".py": "text/x-python",
  ".go": "text/plain",
  ".rs": "text/plain",
  ".java": "text/plain",
  ".kt": "text/plain",
  ".c": "text/plain",
  ".cpp": "text/plain",
  ".h": "text/plain",
  ".hpp": "text/plain",
  ".cs": "text/plain",
  ".sh": "text/x-shellscript",
  ".ps1": "text/plain",
  ".bat": "text/plain",
  ".cmd": "text/plain",
  ".sql": "text/plain",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
  ".toml": "text/plain",
  ".ini": "text/plain",
  ".conf": "text/plain",
  ".diff": "text/x-diff",
  ".patch": "text/x-diff",
}

export function detectAttachmentMime(filePath: string): string {
  const ext = path.extname(String(filePath || "")).toLowerCase()
  return ATTACHMENT_MIME_MAP[ext] || "application/octet-stream"
}

// EN: Enforce the raw byte limit before Base64 conversion; use the basename in the renderer payload.
// RU: Проверяем размер исходных байтов до преобразования в Base64. В интерфейс передаём только имя файла без пути.
export function buildAttachmentFromBuffer(
  fileName: string,
  buffer: Buffer,
  maxBytes = MAX_ATTACHMENT_BYTES,
): PickedAttachment {
  if (buffer.length > maxBytes) {
    throw new Error(`Attachment "${fileName}" exceeds the ${Math.round(maxBytes / (1024 * 1024))} MiB limit`)
  }
  const cleanName = path.basename(String(fileName || "attachment"))
  const mime = detectAttachmentMime(cleanName)
  return {
    name: cleanName,
    mime,
    dataUrl: `data:${mime};base64,${buffer.toString("base64")}`,
    size: buffer.length,
  }
}

// EN: Bound text displayed by the operating system and scrub known credentials, while preserving the optional click destination.
// RU: Ограничиваем текст для системного уведомления и скрываем известные учётные данные, сохраняя необязательный адрес перехода.
export function sanitizeNotificationPayload(
  options: Partial<NotifyOptions> | null | undefined,
  knownSecrets: readonly string[] = [],
): NotifyOptions {
  const rawTitle = sanitizeText(String(options?.title ?? ""), knownSecrets)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
  const rawBody = sanitizeText(String(options?.body ?? ""), knownSecrets)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
  const rawSessionId =
    typeof options?.sessionId === "string"
      ? options.sessionId.replace(/[\r\n\u0000-\u001f\u007f]/g, "").trim().slice(0, 200)
      : undefined

  return {
    title: (rawTitle || "AgentLink Desktop").slice(0, 120),
    body: rawBody.slice(0, 400),
    ...(rawSessionId ? { sessionId: rawSessionId } : {}),
  }
}
