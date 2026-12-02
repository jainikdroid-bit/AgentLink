import crypto from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { spawn, spawnSync } from "node:child_process"
import QRCode from "qrcode"
import type {
  LocalActionResult,
  LocalLogsResult,
  LocalProbeResult,
  LocalServerAction,
  PairingPayload,
  StartLauncherResult,
} from "../shared/ipc-types.ts"
import {
  buildBasicAuthHeader,
  buildPairingLink,
  sanitizeLogs,
  sanitizeText,
} from "./security.ts"

const PRIVATE_V4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/
const PAIR_CODE_TTL_MS = 10 * 60_000
const DEFAULT_SERVER_PORT = 4096
const DEFAULT_LAUNCHER_PORT = 4095

export interface LocalConnectState {
  port?: number
  launcherPort?: number
  launcherHost?: string
  linkHost?: string
  mode?: string
  name?: string
  autostart?: boolean
  phoneTools?: boolean
  lanForward?: boolean
  tunnelUrl?: string
  tunnelTopic?: string
}

export function getCandidateConnectDirs(overrideDir = "", env: NodeJS.ProcessEnv = process.env): string[] {
  const candidates: string[] = []
  const push = (p?: string) => {
    const trimmed = String(p || "").trim()
    if (trimmed && !candidates.includes(trimmed)) candidates.push(trimmed)
  }

  push(overrideDir)
  push(env.OPENCODE_CONNECT_DIR)
  if (process.platform === "win32") {
    push("C:\\II\\opencode-mobile\\opencode-connect")
    push(path.join(env.LOCALAPPDATA || os.homedir(), "opencode-connect"))
  } else {
    push(path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "opencode-connect"))
  }
  return candidates
}

export function findConnectDir(overrideDir = "", env: NodeJS.ProcessEnv = process.env): string | null {
  const candidates = getCandidateConnectDirs(overrideDir, env)
  // Prefer a directory that already has state.json or password.
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "password")) || fs.existsSync(path.join(dir, "state.json"))) {
      return dir
    }
  }
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir
  }
  return null
}

function readUtf8Trimmed(filePath: string): string {
  try {
    return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").trim()
  } catch {
    return ""
  }
}

export function readLocalState(connectDir: string | null): LocalConnectState {
  if (!connectDir) return {}
  const raw = readUtf8Trimmed(path.join(connectDir, "state.json"))
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as LocalConnectState) : {}
  } catch {
    return {}
  }
}

/** Strictly Main-process only. Never pass the returned password to renderer or logs. */
export function readLocalPassword(connectDir: string | null): string {
  if (!connectDir) return ""
  return readUtf8Trimmed(path.join(connectDir, "password"))
}

export function getLocalEndpoints(overrideDir = ""): {
  connectDir: string | null
  state: LocalConnectState
  serverPort: number
  launcherPort: number
  serverHost: string
  launcherHost: string
  serverUrl: string
  launcherUrl: string
} {
  const connectDir = findConnectDir(overrideDir)
  const state = readLocalState(connectDir)
  const serverPort = Number(state.port) || DEFAULT_SERVER_PORT
  const launcherPort = Number(state.launcherPort) || serverPort - 1 || DEFAULT_LAUNCHER_PORT
  const host =
    typeof state.launcherHost === "string" &&
    /^\d{1,3}(\.\d{1,3}){3}$/.test(state.launcherHost) &&
    state.launcherHost !== "0.0.0.0"
      ? state.launcherHost
      : "127.0.0.1"
  return {
    connectDir,
    state,
    serverPort,
    launcherPort,
    serverHost: host,
    launcherHost: host,
    serverUrl: `http://${host}:${serverPort}`,
    launcherUrl: `http://${host}:${launcherPort}`,
  }
}

export function listLanAddresses(interfaces = os.networkInterfaces()): string[] {
  const rank = (ip: string) => (ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : 2)
  const out: string[] = []
  for (const list of Object.values(interfaces || {})) {
    for (const addr of list || []) {
      if ((addr.family !== "IPv4" && (addr.family as unknown) !== 4) || addr.internal || addr.netmask === "255.255.255.255") {
        continue
      }
      if (PRIVATE_V4.test(addr.address) && !out.includes(addr.address)) {
        out.push(addr.address)
      }
    }
  }
  return out.sort((a, b) => rank(a) - rank(b))
}

export function checkTcpListening(host: string, port: number, timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    let settled = false
    const done = (result: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () => done(true))
    socket.once("timeout", () => done(false))
    socket.once("error", () => done(false))
  })
}

interface SimpleHttpResult {
  ok: boolean
  status: number
  body: string
  json: Record<string, unknown> | null
}

function localHttpRequest(opts: {
  host: string
  port: number
  path: string
  method?: string
  password?: string
  timeoutMs?: number
}): Promise<SimpleHttpResult> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {}
    if (opts.password) {
      headers["Authorization"] = buildBasicAuthHeader("opencode", opts.password)
    }
    const req = http.request(
      {
        host: opts.host,
        port: opts.port,
        path: opts.path,
        method: opts.method || "GET",
        timeout: opts.timeoutMs ?? 3000,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on("data", (chunk: Buffer) => chunks.push(chunk))
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8")
          let json: Record<string, unknown> | null = null
          try {
            const parsed = JSON.parse(body)
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              json = parsed as Record<string, unknown>
            }
          } catch {
            // Non-JSON response
          }
          const status = res.statusCode ?? 0
          resolve({ ok: status >= 200 && status < 300, status, body, json })
        })
      },
    )
    req.on("error", () => resolve({ ok: false, status: 0, body: "", json: null }))
    req.on("timeout", () => {
      req.destroy()
      resolve({ ok: false, status: 0, body: "", json: null })
    })
    req.end()
  })
}

export function findSupervisorScript(connectDir: string | null): string | null {
  const candidates: string[] = []
  if (connectDir) {
    candidates.push(path.resolve(connectDir, "..", "launcher-supervisor.cjs"))
    candidates.push(path.join(connectDir, "launcher-supervisor.cjs"))
  }
  if (process.platform === "win32") {
    candidates.push("C:\\II\\opencode-mobile\\launcher-supervisor.cjs")
  }
  for (const file of candidates) {
    if (fs.existsSync(file)) return file
  }
  return null
}

function findNodeBinary(): { command: string; envExtra: Record<string, string> } {
  if (process.platform === "win32") {
    try {
      const res = spawnSync("where.exe", ["node.exe"], { encoding: "utf8", windowsHide: true, timeout: 2500 })
      const first = res.status === 0 ? String(res.stdout).split(/\r?\n/).find((l) => l.trim()) : ""
      if (first && fs.existsSync(first.trim())) {
        return { command: first.trim(), envExtra: {} }
      }
    } catch {
      // ignore
    }
    const standard = [
      path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "nodejs", "node.exe"),
    ]
    for (const candidate of standard) {
      if (fs.existsSync(candidate)) return { command: candidate, envExtra: {} }
    }
  } else {
    try {
      const res = spawnSync("sh", ["-c", "command -v node"], { encoding: "utf8", timeout: 2500 })
      const first = res.status === 0 ? String(res.stdout).trim() : ""
      if (first && fs.existsSync(first)) return { command: first, envExtra: {} }
    } catch {
      // ignore
    }
  }
  // Fallback to Electron's embedded Node runtime.
  return { command: process.execPath, envExtra: { ELECTRON_RUN_AS_NODE: "1" } }
}

export async function probeLocalServices(overrideDir = ""): Promise<LocalProbeResult> {
  const endpoints = getLocalEndpoints(overrideDir)
  const { connectDir, state, serverPort, launcherPort, serverHost, launcherHost } = endpoints
  const password = readLocalPassword(connectDir)
  const lanList = listLanAddresses()
  const supervisorFound = Boolean(findSupervisorScript(connectDir))

  const [launcherListening, serverListening] = await Promise.all([
    checkTcpListening(launcherHost, launcherPort),
    checkTcpListening(serverHost, serverPort),
  ])

  let launcherHealthy = false
  let launcherVersion: number | null = null
  let acpAvailable = false
  let serverHealthy = false
  let tailscaleHost: string | null =
    typeof state.linkHost === "string" && state.linkHost.trim() ? state.linkHost.trim() : null
  let lanHost: string | null = state.lanForward && lanList[0] ? lanList[0] : (lanList[0] || null)

  if (launcherListening && password) {
    const statusRes = await localHttpRequest({
      host: launcherHost,
      port: launcherPort,
      path: "/status",
      password,
      timeoutMs: 3000,
    })
    if (statusRes.ok && statusRes.json) {
      launcherHealthy = true
      launcherVersion = typeof statusRes.json.launcher === "number" ? statusRes.json.launcher : null
      acpAvailable = Boolean(statusRes.json.acp)
      const srv = statusRes.json.server as Record<string, unknown> | undefined
      if (srv && typeof srv.healthy === "boolean") {
        serverHealthy = srv.healthy
      }
      if (typeof statusRes.json.host === "string" && statusRes.json.host.trim()) {
        tailscaleHost = statusRes.json.host.trim()
      }
      if (typeof statusRes.json.lan === "string" && statusRes.json.lan.trim()) {
        lanHost = statusRes.json.lan.trim()
      }
    }
  }

  if (serverListening && !serverHealthy && password) {
    const healthRes = await localHttpRequest({
      host: serverHost,
      port: serverPort,
      path: "/global/health",
      password,
      timeoutMs: 2500,
    })
    serverHealthy = healthRes.ok
  }

  return {
    connectDir,
    hasPassword: Boolean(password),
    stateLoaded: Object.keys(state).length > 0,
    mode: typeof state.mode === "string" ? state.mode : "local",
    computerName: typeof state.name === "string" && state.name.trim() ? state.name.trim() : os.hostname(),
    serverPort,
    launcherPort,
    serverListening,
    serverHealthy,
    launcherListening,
    launcherHealthy,
    launcherVersion,
    acpAvailable,
    tailscaleHost,
    lanHost,
    lanAddresses: lanList,
    supervisorFound,
    checkedAt: Date.now(),
  }
}

export async function startLocalLauncher(overrideDir = ""): Promise<StartLauncherResult> {
  const { connectDir, launcherPort, launcherHost } = getLocalEndpoints(overrideDir)
  if (await checkTcpListening(launcherHost, launcherPort, 800)) {
    return {
      ok: true,
      started: false,
      alreadyRunning: true,
      method: "none",
      launcherPort,
    }
  }
  if (!connectDir) {
    return {
      ok: false,
      started: false,
      alreadyRunning: false,
      method: "none",
      launcherPort,
      error: "opencode-connect directory not found",
    }
  }

  const launcherJs = path.join(connectDir, "launcher.js")
  if (!fs.existsSync(launcherJs)) {
    return {
      ok: false,
      started: false,
      alreadyRunning: false,
      method: "none",
      launcherPort,
      error: `launcher.js not found in ${connectDir}`,
    }
  }

  const supervisorScript = findSupervisorScript(connectDir)
  const logPath = path.join(connectDir, "supervisor.log")
  const nodeBin = findNodeBinary()
  const method: "supervisor" | "launcher" = supervisorScript ? "supervisor" : "launcher"
  const args = supervisorScript ? [supervisorScript, launcherJs, String(launcherPort), logPath] : [launcherJs]

  try {
    const child = spawn(nodeBin.command, args, {
      cwd: connectDir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        ...nodeBin.envExtra,
        OPENCODE_CONNECT_DIR: connectDir,
        OPENCODE_LAUNCHER_PORT: String(launcherPort),
      },
    })
    child.on("error", () => {
      // Handled via port readiness poll below.
    })
    child.unref()
  } catch (error) {
    return {
      ok: false,
      started: false,
      alreadyRunning: false,
      method,
      launcherPort,
      error: sanitizeText(error instanceof Error ? error.message : String(error)),
    }
  }

  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (await checkTcpListening(launcherHost, launcherPort, 600)) {
      return {
        ok: true,
        started: true,
        alreadyRunning: false,
        method,
        launcherPort,
      }
    }
  }

  return {
    ok: false,
    started: false,
    alreadyRunning: false,
    method,
    launcherPort,
    error: `Launcher did not start listening on port ${launcherPort} within 5 seconds`,
  }
}

export async function runLocalServerAction(
  action: LocalServerAction,
  overrideDir = "",
): Promise<LocalActionResult> {
  if (action !== "start" && action !== "stop" && action !== "restart") {
    return { ok: false, action, error: `Unsupported action: ${String(action)}` }
  }

  const { connectDir, launcherPort, launcherHost } = getLocalEndpoints(overrideDir)
  const password = readLocalPassword(connectDir)
  if (!password) {
    return { ok: false, action, error: "Local opencode-connect password file not found" }
  }

  let listening = await checkTcpListening(launcherHost, launcherPort, 800)
  if (!listening && action !== "stop") {
    const launchRes = await startLocalLauncher(overrideDir)
    listening = launchRes.ok
    if (!listening) {
      return { ok: false, action, error: launchRes.error || "Failed to start local launcher" }
    }
  }

  if (!listening) {
    return { ok: false, action, error: `Launcher is not listening on ${launcherHost}:${launcherPort}` }
  }

  const res = await localHttpRequest({
    host: launcherHost,
    port: launcherPort,
    path: `/${action}`,
    method: "POST",
    password,
    timeoutMs: 35_000,
  })

  const serverInfo = (res.json?.server && typeof res.json.server === "object"
    ? (res.json.server as Record<string, unknown>)
    : null)
  const rawError =
    typeof res.json?.error === "string"
      ? res.json.error
      : typeof serverInfo?.error === "string"
        ? serverInfo.error
        : !res.ok
          ? `Launcher returned HTTP ${res.status || "unreachable"}`
          : undefined

  return {
    ok: res.ok && res.json?.ok !== false,
    action,
    running: typeof serverInfo?.running === "boolean" ? serverInfo.running : undefined,
    healthy: typeof serverInfo?.healthy === "boolean" ? serverInfo.healthy : undefined,
    port: typeof serverInfo?.port === "number" ? serverInfo.port : undefined,
    error: rawError ? sanitizeText(rawError, [password]) : undefined,
  }
}

export function generateSixDigitCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0")
}

export function formatPairAddress(host: string, launcherPort: number): string {
  return Number(launcherPort) === DEFAULT_LAUNCHER_PORT ? host : `${host}:${launcherPort}`
}

export interface GeneratePairingOptions {
  overrideDir?: string
  now?: () => number
  codeGenerator?: () => string
  qrToDataUrl?: (text: string) => Promise<string>
}

/**
 * Writes a fresh 6-digit one-time pairing code to `pair.json` (10 min TTL)
 * and renders the `opencode://connect?...` QR image strictly inside Main process.
 * Plaintext password and pairing link are NEVER returned to the renderer.
 */
export async function generateLocalPairing(options: GeneratePairingOptions = {}): Promise<PairingPayload> {
  const { connectDir, state, serverPort, launcherPort } = getLocalEndpoints(options.overrideDir || "")
  if (!connectDir) {
    return { ok: false, error: "opencode-connect directory not found" }
  }
  const password = readLocalPassword(connectDir)
  if (!password) {
    return { ok: false, error: "Local opencode-connect password not found" }
  }

  const nowFn = options.now ?? Date.now
  const code = (options.codeGenerator ?? generateSixDigitCode)()
  const expiresAt = nowFn() + PAIR_CODE_TTL_MS
  const pairFile = path.join(connectDir, "pair.json")

  try {
    fs.writeFileSync(pairFile, JSON.stringify({ code, expires: expiresAt, fails: 0 }), { mode: 0o600 })
  } catch (error) {
    return {
      ok: false,
      error: sanitizeText(error instanceof Error ? error.message : String(error), [password]),
    }
  }

  const lanList = listLanAddresses()
  const lanHost = lanList[0] || null
  const tailscaleHost =
    typeof state.linkHost === "string" && state.linkHost.trim() ? state.linkHost.trim() : null
  const linkHost = tailscaleHost || lanHost || "127.0.0.1"
  const computerName =
    typeof state.name === "string" && state.name.trim() ? state.name.trim() : os.hostname()

  const serverUrl =
    state.mode === "tunnel" && typeof state.tunnelUrl === "string" && state.tunnelUrl.trim()
      ? state.tunnelUrl.trim()
      : `http://${linkHost}:${serverPort}`

  // Sensitive pairing link stays strictly in Main process and is only encoded into a QR image.
  const pairingLink = buildPairingLink({
    url: serverUrl,
    password,
    name: computerName,
    launcherPort,
    topic: state.mode === "tunnel" && typeof state.tunnelTopic === "string" ? state.tunnelTopic : undefined,
    lan: state.lanForward && lanHost ? lanHost : null,
  })

  const renderQr =
    options.qrToDataUrl ??
    ((text: string) =>
      QRCode.toDataURL(text, {
        width: 280,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: "#07080c", light: "#ffffff" },
      }))

  let qrDataUrl: string
  try {
    qrDataUrl = await renderQr(pairingLink)
  } catch (error) {
    return {
      ok: false,
      error: sanitizeText(error instanceof Error ? error.message : String(error), [password]),
    }
  }

  return {
    ok: true,
    code,
    codeFormatted: `${code.slice(0, 3)} ${code.slice(3)}`,
    pairAddress: formatPairAddress(linkHost, launcherPort),
    qrDataUrl,
    expiresAt,
    computerName,
    tailscaleHost,
    lanHost,
    serverPort,
    launcherPort,
  }
}

export function readLocalSupervisorLogs(tailLines = 200, overrideDir = ""): LocalLogsResult {
  const connectDir = findConnectDir(overrideDir)
  if (!connectDir) {
    return { ok: false, logPath: null, lines: [], truncated: false, error: "opencode-connect directory not found" }
  }
  const logPath = path.join(connectDir, "supervisor.log")
  if (!fs.existsSync(logPath)) {
    return { ok: true, logPath, lines: [], truncated: false }
  }

  const limit = Math.min(Math.max(Number(tailLines) || 200, 1), 1000)
  const password = readLocalPassword(connectDir)

  try {
    const raw = fs.readFileSync(logPath, "utf8")
    const allLines = raw.split(/\r?\n/)
    if (allLines.length > 0 && allLines[allLines.length - 1] === "") {
      allLines.pop()
    }
    const truncated = allLines.length > limit
    const slice = truncated ? allLines.slice(allLines.length - limit) : allLines
    const cleanLines = sanitizeLogs(slice, password ? [password] : [])
    return {
      ok: true,
      logPath,
      lines: cleanLines,
      truncated,
    }
  } catch (error) {
    return {
      ok: false,
      logPath,
      lines: [],
      truncated: false,
      error: sanitizeText(error instanceof Error ? error.message : String(error), password ? [password] : []),
    }
  }
}
