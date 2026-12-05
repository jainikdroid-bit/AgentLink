import type { ApiRequestOptions, ApiResponse } from "../../shared/ipc-types.ts"

type Api = (options: ApiRequestOptions) => Promise<ApiResponse>
export type AcpProjectScope = { id: string; cwd: string }
export type AcpProjectFiles = { cwd: string; files: string[]; truncated: boolean }
export type AcpProjectPreview = { cwd: string; file: string; text: string; truncated: boolean }
export type AcpProjectErrorCode = "unsupported" | "denied" | "size" | "binary" | "missing" | "network" | "invalid"
export class AcpProjectError extends Error {
  code: AcpProjectErrorCode
  constructor(code: AcpProjectErrorCode) { super(code); this.code = code }
}

const controls = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/
const limit = 3000
const maxText = 256 * 1024

function relative(path: unknown): path is string {
  return typeof path === "string" && path.length <= 2048 && path.length > 0 &&
    !controls.test(path) && !path.includes(":") &&
    path.split(/[\\/]/).every(part => !!part && part !== "." && part !== "..")
}
function cwdKey(path: unknown): string | null {
  if (typeof path !== "string" || path.length > 2048 || controls.test(path)) return null
  const windows = /^[A-Za-z]:[\\/]/.test(path) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(path)
  if (!windows && !/^\/(?!\/)/.test(path)) return null
  const replaced = path.replace(/\\/g, "/").replace(/\/+$/, "") || "/"
  return windows ? replaced.toLowerCase() : replaced
}
function parseObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
}
function denied(status: number): AcpProjectError {
  if (status === 401 || status === 403) return new AcpProjectError("denied")
  if (status === 404 || status === 409 || status === 410) return new AcpProjectError("missing")
  if (status === 413) return new AcpProjectError("size")
  if (status === 415) return new AcpProjectError("binary")
  if (status === 501 || status === 405) return new AcpProjectError("unsupported")
  return new AcpProjectError("network")
}

async function scopedRead(api: Api, scope: AcpProjectScope, file?: string) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(scope.id) || !cwdKey(scope.cwd)) throw new AcpProjectError("invalid")
  let res: ApiResponse
  try {
    res = await api({
      target: "launcher",
      method: "GET",
      path: "/acp/" + encodeURIComponent(scope.id) + "/project",
      ...(file ? { query: { file } } : {}),
      timeoutMs: 8500,
    })
  } catch { throw new AcpProjectError("network") }
  if (!res.ok) {
    // Older launchers frequently use an unstructured 404 for this unknown route.
    if (!file && res.status === 404) throw new AcpProjectError("unsupported")
    throw denied(res.status)
  }
  const value = parseObject(res.data)
  if (value?.ok !== true || cwdKey(value.cwd) !== cwdKey(scope.cwd)) throw new AcpProjectError("invalid")
  return value
}

export async function listAcpProject(api: Api, scope: AcpProjectScope): Promise<AcpProjectFiles> {
  const value = await scopedRead(api, scope)
  if (!Array.isArray(value.files)) throw new AcpProjectError("invalid")
  const files = [...new Set(value.files.slice(0, limit).filter(relative))]
  return { cwd: value.cwd as string, files, truncated: value.truncated === true || value.files.length > limit }
}

export async function readAcpProjectFile(api: Api, scope: AcpProjectScope, project: AcpProjectFiles, file: string): Promise<AcpProjectPreview> {
  if (!relative(file) || !project.files.includes(file) || cwdKey(project.cwd) !== cwdKey(scope.cwd)) throw new AcpProjectError("invalid")
  const value = await scopedRead(api, scope, file)
  if (!relative(value.file) || value.file.replace(/\\/g, "/") !== file.replace(/\\/g, "/") || typeof value.text !== "string") {
    throw new AcpProjectError("invalid")
  }
  return {
    cwd: value.cwd as string,
    file: value.file,
    text: value.text.slice(0, maxText),
    truncated: value.truncated === true || value.text.length > maxText,
  }
}
