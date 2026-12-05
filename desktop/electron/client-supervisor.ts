import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFile, spawn, type ChildProcess } from "node:child_process"
import type { PcClientActionResult, PcClientId, PcClientMode, PcClientModeState, PcClientState } from "../shared/ipc-types.ts"
import { checkTcpListening, getLocalEndpoints, probeLocalServices, readLocalPassword } from "./local-control.ts"

const IDS = ["opencode", "codex", "claude", "antigravity"] as const
const START_IDS: Record<PcClientId, readonly string[]> = {
  opencode: ["ai.opencode.desktop"],
  codex: ["OpenAI.Codex_2p2nqsd0c76g0!App"],
  claude: ["Claude_pzs8sxrjxfjjc!Claude"],
  antigravity: ["electron.app.Antigravity"],
}
const PROCESS: Record<PcClientId, string> = { opencode: "opencode.exe", codex: "chatgpt.exe", claude: "claude.exe", antigravity: "antigravity.exe" }
type Target = { exe: string; args: string[]; env?: NodeJS.ProcessEnv; owned: boolean }
type Inventory = {
  known: boolean
  clients: Record<PcClientId, { gui?: Target; guiRunning: boolean; cliInstalled: boolean; cliRunning: boolean }>
  openCode: { available: boolean; occupied: boolean; healthy: boolean; target?: Target; makeHealthCheck?: () => Promise<boolean> }
}
interface Options {
  inventory?: () => Promise<Inventory>
  spawn?: (target: Target, mode: PcClientMode) => ChildProcess
  closeWindow?: (pid: number, exe: string) => Promise<boolean>
  platform?: NodeJS.Platform
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const windows = () => process.env.SystemRoot || "C:\\Windows"
const ps = () => path.join(windows(), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
const file = (p: string | false): p is string => {
  if (!p) return false
  try { return fs.statSync(p).isFile() } catch { return false }
}
const candidate = (root: string | undefined, ...parts: string[]): string | false => root && path.isAbsolute(root) ? path.join(root, ...parts) : false
const samePath = (a: string, b: string) => path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase()

function shellText(code: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(ps(), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", code], {
      windowsHide: true, timeout: 5000, maxBuffer: 128 * 1024, encoding: "utf8",
    }, (error, stdout) => error ? reject(error) : resolve(stdout))
  })
}
async function requestWindowClose(pid: number, exe: string): Promise<boolean> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  const expected = Buffer.from(exe, "utf8").toString("base64")
  const code = "$p = Get-Process -Id " + pid + " -ErrorAction Stop; $expected = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + expected + "')); if ($p.Path -ieq $expected) { $p.CloseMainWindow() }"
  const result = await shellText(code).catch(() => "")
  return result.trim().toLowerCase() === "true"
}

async function readWindowsInventory(connectDir: string): Promise<Inventory> {
  const knownIds = Object.values(START_IDS).flat().map((id) => "'" + id + "'").join(",")
  const cmd = [
    "$ErrorActionPreference = 'Stop'",
    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
    "$known = @(" + knownIds + "); $apps = @(Get-StartApps | Where-Object { $known -contains $_.AppID } | Select-Object -ExpandProperty AppID)",
    "$procs = @(Get-CimInstance Win32_Process -Filter \"Name = 'OpenCode.exe' OR Name = 'opencode-cli.exe' OR Name = 'ChatGPT.exe' OR Name = 'Codex.exe' OR Name = 'Claude.exe' OR Name = 'Antigravity.exe' OR Name = 'agy.exe'\" | Select-Object Name,ExecutablePath)",
    "@{apps=$apps; procs=$procs} | ConvertTo-Json -Compress",
  ].join("; ")
  const detected = await shellText(cmd).then((value) => JSON.parse(value) as {
    apps: string[]
    procs: { Name: string; ExecutablePath?: string | null }[]
  }).catch(() => undefined)
  const { LOCALAPPDATA, APPDATA, ProgramFiles } = process.env
  const directGui: Record<PcClientId, (string | false)[]> = {
    opencode: [
      candidate(LOCALAPPDATA, "Programs", "@opencode-aidesktop", "OpenCode.exe"),
      candidate(ProgramFiles, "OpenCode", "OpenCode.exe"),
    ],
    codex: [],
    claude: [candidate(LOCALAPPDATA, "Programs", "Claude", "Claude.exe")],
    antigravity: [
      candidate(LOCALAPPDATA, "Programs", "antigravity", "Antigravity.exe"),
      candidate(ProgramFiles, "Antigravity", "Antigravity.exe"),
    ],
  }
  const openCodeExe = [
    candidate(APPDATA, "npm", "node_modules", "opencode-ai", "bin", "opencode.exe"),
    candidate(LOCALAPPDATA, "Programs", "@opencode-aidesktop", "resources", "opencode-cli.exe"),
    candidate(ProgramFiles, "OpenCode", "resources", "opencode-cli.exe"),
    candidate(process.env.USERPROFILE, "scoop", "apps", "opencode", "current", "opencode.exe"),
  ].find(file)
  const launcher = getLocalEndpoints(connectDir)
  const validPort = Number.isInteger(launcher.serverPort) && launcher.serverPort >= 1024 && launcher.serverPort <= 65535
  const loopback = launcher.serverHost === "127.0.0.1"
  const probe = validPort ? await probeLocalServices(connectDir).catch(() => undefined) : undefined
  const pass = validPort && loopback ? readLocalPassword(launcher.connectDir) : ""
  const cliCmd: Record<PcClientId, (string | false)[]> = {
    opencode: [openCodeExe || false, candidate(APPDATA, "npm", "opencode.cmd")],
    codex: [candidate(APPDATA, "npm", "codex.cmd"), candidate(process.env.USERPROFILE, ".local", "bin", "codex.exe")],
    claude: [candidate(APPDATA, "npm", "claude.cmd"), candidate(process.env.USERPROFILE, ".local", "bin", "claude.exe")],
    antigravity: [candidate(LOCALAPPDATA, "Programs", "antigravity", "bin", "antigravity.cmd"), candidate(LOCALAPPDATA, "Programs", "antigravity", "bin", "agy.exe")],
  }
  const clients = {} as Inventory["clients"]
  for (const id of IDS) {
    const guiExe = directGui[id].find(file)
    const startId = START_IDS[id].find((item) => detected?.apps.some((entry) => entry.toLowerCase() === item.toLowerCase()))
    const gui = guiExe ? { exe: guiExe, args: [], owned: true } : startId
      ? { exe: path.join(windows(), "explorer.exe"), args: ["shell:AppsFolder\\" + startId], owned: false } : undefined
    const processes = detected?.procs || []
    const guiRunning = processes.some((item) => {
      if (item.Name.toLowerCase() !== PROCESS[id]) return false
      const exe = item.ExecutablePath
      // An inaccessible process cannot authorize launch or stop. For names also used
      // by CLI builds, distinguish the known desktop executable and Windows packages.
      if (!exe) return id === "codex" || id === "antigravity"
      if (directGui[id].some((p) => Boolean(p && samePath(exe, p)))) return true
      return id === "codex" && /[\\/]WindowsApps[\\/]OpenAI\.Codex_[^\\/]+[\\/]app[\\/]ChatGPT\.exe$/i.test(exe)
        || id === "claude" && /[\\/]WindowsApps[\\/]Claude_[^\\/]+[\\/](?:app[\\/])?Claude\.exe$/i.test(exe)
    })
    const cliRunning = processes.some((item) => {
      const exe = item.ExecutablePath
      if (!exe) return false
      if (id === "codex") return /[\\/]node_modules[\\/]@openai[\\/]codex[^\\/]*[\\/]/i.test(exe)
      if (id === "claude") return /[\\/]node_modules[\\/]@anthropic-ai[\\/]claude-code[^\\/]*[\\/]/i.test(exe) || cliCmd.claude.some((p) => Boolean(p && samePath(exe, p)))
      return id === "antigravity" && cliCmd.antigravity.some((p) => Boolean(p && samePath(exe, p)))
    })
    clients[id] = { gui, guiRunning, cliInstalled: cliRunning || id === "opencode" && !!probe?.serverHealthy || cliCmd[id].some(file), cliRunning }
  }
  return {
    known: Boolean(detected),
    clients,
    openCode: {
      available: Boolean(openCodeExe && pass && probe),
      occupied: Boolean(probe?.serverListening),
      healthy: Boolean(probe?.serverHealthy),
      target: openCodeExe && pass ? {
        exe: openCodeExe, args: ["serve", "--hostname", "127.0.0.1", "--port", String(launcher.serverPort)],
        env: { ...process.env, OPENCODE_SERVER_USERNAME: "opencode", OPENCODE_SERVER_PASSWORD: pass },
        owned: true,
      } : undefined,
      makeHealthCheck: async () => {
        if (!await checkTcpListening("127.0.0.1", launcher.serverPort, 400)) return false
        return (await probeLocalServices(connectDir)).serverHealthy
      },
    },
  }
}

export function createClientSupervisor(connectDir: () => string, options: Options = {}) {
  const platform = options.platform || process.platform
  const inventory = options.inventory || (() => readWindowsInventory(connectDir()))
  const launch = options.spawn || ((target, mode) => spawn(target.exe, target.args, {
    cwd: os.homedir(), env: target.env, shell: false, windowsHide: mode === "cli", stdio: "ignore",
  }))
  const closeWindow = options.closeWindow || requestWindowClose
  const owned = new Map<string, { child: ChildProcess; exe: string }>()
  const pending = new Set<string>()
  const sessionKey = (id: PcClientId, mode: PcClientMode) => id + ":" + mode
  const missing = (reason: string): PcClientModeState => ({ installed: false, running: "unknown", canStart: false, canStop: false, reason })

  const describe = (data: Inventory, id: PcClientId, mode: PcClientMode): PcClientModeState => {
    const k = sessionKey(id, mode)
    const client = data.clients[id]
    const child = owned.get(k)
    const installed = mode === "gui" ? Boolean(client.gui || client.guiRunning) : client.cliInstalled
    const external = mode === "gui" ? client.guiRunning : id === "opencode" ? data.openCode.healthy : client.cliRunning
    const running = child ? "owned" : external ? "external" :
      !data.known || id === "opencode" && mode === "cli" && data.openCode.occupied ? "unknown" : "stopped"
    const canStart = Boolean(data.known && installed && running === "stopped" && !pending.has(k) &&
      (mode === "gui" ? client.gui : id === "opencode" && data.openCode.available))
    const canStop = Boolean(child && !pending.has(k))
    const reason = pending.has(k) ? "busy" : external && !child ? "external" : !data.known ? "inventory-unavailable" :
      !installed ? "not-installed" : mode === "cli" && id !== "opencode" ? "cli-on-demand" :
      mode === "cli" && (!data.openCode.available || data.openCode.occupied) ? "launcher-unavailable" : undefined
    return { installed, running, canStart, canStop, reason }
  }
  const unavailable = (reason: string) => IDS.map((id) => ({ id, gui: missing(reason), cli: missing(reason) }))
  async function list(): Promise<PcClientState[]> {
    if (platform !== "win32") return unavailable("unsupported-platform")
    try {
      const data = await inventory()
      return IDS.map((id) => ({ id, gui: describe(data, id, "gui"), cli: describe(data, id, "cli") }))
    } catch { return unavailable("inventory-unavailable") }
  }
  async function action(rawId: unknown, rawMode: unknown, request: unknown): Promise<PcClientActionResult> {
    if (typeof rawId !== "string" || !IDS.some((id) => id === rawId) || (rawMode !== "gui" && rawMode !== "cli") || (request !== "start" && request !== "stop")) {
      return { ok: false, error: "invalid-action" }
    }
    if (platform !== "win32") return { ok: false, error: "unsupported-platform" }
    const id = rawId as PcClientId
    const mode = rawMode
    const k = sessionKey(id, mode)
    if (pending.has(k)) return { ok: false, error: "busy" }
    pending.add(k)
    try {
      if (request === "stop") {
        const ownedTarget = owned.get(k)
        const child = ownedTarget?.child
        if (!ownedTarget || !child?.pid) return { ok: false, error: "external" }
        if (mode === "gui") {
          if (!await closeWindow(child.pid, ownedTarget.exe)) return { ok: false, error: "action-failed" }
        } else if (!child.kill()) return { ok: false, error: "action-failed" }
        for (let i = 0; owned.get(k)?.child === child && i < 30; i++) await sleep(100)
        return owned.get(k)?.child !== child ? { ok: true } : { ok: false, error: "action-failed" }
      }
      const data = await inventory()
      const current = describe(data, id, mode)
      if (current.running === "owned" || current.running === "external") return { ok: true }
      if (!data.known) return { ok: false, error: "inventory-unavailable" }
      if (!current.installed) return { ok: false, error: "not-installed" }
      if (mode === "cli" && id !== "opencode") return { ok: false, error: "cli-on-demand" }
      const target = mode === "gui" ? data.clients[id].gui :
        data.openCode.available && !data.openCode.occupied ? data.openCode.target : undefined
      if (!target) return { ok: false, error: mode === "cli" ? "launcher-unavailable" : "not-installed" }
      const child = launch(target, mode)
      if (target.owned) owned.set(k, { child, exe: target.exe })
      const forget = () => { if (owned.get(k)?.child === child) owned.delete(k) }
      child.once("exit", forget)
      const spawned = await new Promise<boolean>((resolve) => {
        child.once("spawn", () => resolve(true))
        child.once("error", () => { forget(); resolve(false) })
      })
      if (!spawned) return { ok: false, error: "action-failed" }
      if (mode === "cli" && data.openCode.makeHealthCheck) {
        const deadline = Date.now() + 15_000
        do {
          if (owned.get(k)?.child !== child) return { ok: false, error: "action-failed" }
          if (await data.openCode.makeHealthCheck()) return { ok: true }
          await sleep(250)
        } while (Date.now() < deadline)
        if (owned.get(k)?.child === child) child.kill()
        return { ok: false, error: "action-failed" }
      }
      // Packaged apps are activated by Explorer; the vendor owns their lifecycle.
      child.unref()
      return { ok: true }
    } catch { return { ok: false, error: "action-failed" } }
    finally { pending.delete(k) }
  }
  return { list, action }
}
