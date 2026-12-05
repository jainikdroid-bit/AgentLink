import type { ApiRequestOptions, ApiResponse, DesktopConfig } from "../../shared/ipc-types.ts"

type Api = (options: ApiRequestOptions) => Promise<ApiResponse>
export type SavedAcpSession = { agent: string; cwd: string; sessionId: string; at: number; loadSession: boolean }
export type SavedAcpStart = { id: string; cwd: string; savedSessionId: string; reused: boolean; name: string }
export type SavedAcpErrorCode = "unsupported" | "changed-host" | "not-saved" | "invalid" | "unavailable"
export class SavedAcpError extends Error {
  code: SavedAcpErrorCode
  freshBridgeId?: string
  constructor(code: SavedAcpErrorCode, freshBridgeId?: string) {
    super(code); this.code = code; this.freshBridgeId = freshBridgeId
  }
}

const controls = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/
const slug = /^[A-Za-z0-9_-]{1,128}$/
function object(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && !!value && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function cwdKey(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || controls.test(value)) return null
  const windows = /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(value)
  if (!windows && !/^\/(?!\/)/.test(value)) return null
  const unified = value.replace(/\\/g, "/").replace(/\/+$/, "") || "/"
  return windows ? unified.toLowerCase() : unified
}
function cleanId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 512 && !controls.test(value)
}
export function sameAcpCwd(a: string, b: string): boolean {
  const x = cwdKey(a)
  return x !== null && x === cwdKey(b)
}

export function desktopAcpHostKey(config: Pick<DesktopConfig, "mode"|"localConnectDir"|"remoteLauncherUrl"|"remoteServerUrl"|"remoteLauncherPort"|"remoteUsername">): string {
  return config.mode === "local" ? JSON.stringify(["local", config.localConnectDir])
    : JSON.stringify(["remote", config.remoteLauncherUrl, config.remoteServerUrl, config.remoteLauncherPort, config.remoteUsername])
}

export function desktopAcpHostLabel(config: Pick<DesktopConfig, "mode"|"remoteLauncherUrl"|"remoteServerUrl"|"remoteLauncherPort">): string | null {
  if (config.mode === "local") return null
  try {
    const url = new URL(config.remoteLauncherUrl || config.remoteServerUrl)
    if (!config.remoteLauncherUrl && config.remoteLauncherPort > 0) url.port = String(config.remoteLauncherPort)
    return url.host || null
  } catch { return null }
}

export function findLiveSavedAcp<T extends { agent:string; sessionId?:string | null; cwd:string; exited:boolean }>(
  running: readonly T[], saved: SavedAcpSession,
): T | undefined {
  return running.find((row) => !row.exited && row.agent === saved.agent && row.sessionId === saved.sessionId && sameAcpCwd(row.cwd, saved.cwd))
}

export async function listDesktopSavedAcp(api: Api): Promise<SavedAcpSession[]> {
  const result = await api({ target:"launcher", path:"/acp/saved", method:"GET", timeoutMs:8000 })
  if (!result.ok) throw new SavedAcpError(result.status === 404 ? "unsupported" : "unavailable")
  const data = object(result.data)
  if (data?.resumeStartSupported !== true) throw new SavedAcpError("unsupported")
  if (!Array.isArray(data.sessions)) throw new SavedAcpError("invalid")
  const seen = new Set<string>()
  const rows: SavedAcpSession[] = []
  for (const raw of data.sessions.slice(0, 1000)) {
    const row = object(raw)
    if (!row || typeof row.agent !== "string" || !slug.test(row.agent) || !cleanId(row.sessionId) ||
      typeof row.cwd !== "string" || !cwdKey(row.cwd)) continue
    const key = JSON.stringify([row.agent, row.sessionId, cwdKey(row.cwd)])
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({
      agent:row.agent, cwd:row.cwd, sessionId:row.sessionId,
      at:typeof row.at === "number" && Number.isFinite(row.at) && row.at > 0 && row.at <= 8.64e15 ? row.at : 0,
      loadSession:row.loadSession === true,
    })
  }
  return rows.sort((a,b) => b.at - a.at)
}

export async function startDesktopSavedAcp(api: Api, saved: SavedAcpSession): Promise<SavedAcpStart> {
  if (!slug.test(saved.agent) || !cleanId(saved.sessionId) || !cwdKey(saved.cwd) || !saved.loadSession) throw new SavedAcpError("not-saved")
  const result = await api({
    target:"launcher", path:"/acp/start", method:"POST", timeoutMs:30_000,
    body:{ agent:saved.agent, cwd:saved.cwd, savedSessionId:saved.sessionId },
  })
  if (!result.ok) throw new SavedAcpError(result.status === 404 ? "unsupported" : result.status === 403 || result.status === 409 ? "not-saved" : "unavailable")
  const data = object(result.data)
  const id = typeof data?.id === "string" && slug.test(data.id) ? data.id : undefined
  if (data?.savedSessionId !== saved.sessionId || !id || typeof data.reused !== "boolean" ||
    typeof data.cwd !== "string" || !sameAcpCwd(data.cwd, saved.cwd)) {
    throw new SavedAcpError("invalid", data?.reused === false ? id : undefined)
  }
  return { id, cwd:data.cwd, savedSessionId:saved.sessionId, reused:data.reused, name:typeof data.name === "string" ? data.name : saved.agent }
}
