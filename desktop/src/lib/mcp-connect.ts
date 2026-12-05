import type { ApiRequestOptions, ApiResponse, DesktopConfig } from "../../shared/ipc-types.ts"

type Config = Pick<DesktopConfig, "mode" | "workspaceDir" | "localConnectDir">
type Deps = {
  api(options: ApiRequestOptions): Promise<ApiResponse>
  getConfig(): Promise<Config>
  nonce(): string
  now(): number
}
export type McpConnectCode =
  | "invalid-name" | "invalid-url" | "invalid-directory" | "remote-unsupported"
  | "unavailable" | "unsupported-api" | "name-exists" | "changed-scope"
  | "not-approved" | "invalid-prepared" | "busy" | "not-verified"
export class McpConnectError extends Error {
  code: McpConnectCode
  constructor(code: McpConnectCode) { super(code); this.name = "McpConnectError"; this.code = code }
}
export type McpConnectStatus = "connected" | "disabled" | "failed" | "needs_auth" | "needs_client_registration"
export type PreparedMcpConnection = Readonly<{
  name: string
  requestedName: string
  url: string
  directory: string
  hostLabel: string
}>
type PreparedScope = { fingerprint: string; expiresAt: number }
const statusCodes = ["connected", "disabled", "failed", "needs_auth", "needs_client_registration"] as const
const controls = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/
const maxAgeMs = 5 * 60_000
const validName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/
const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && !!value && !Array.isArray(value) ? value as Record<string, unknown> : null

function endpoint(raw: string): URL {
  // No IP literals, credentials, substitutions, custom ports, query secrets,
  // encoded characters or fragment. DNS and later redirects are OpenCode's responsibility.
  if (typeof raw !== "string" || raw.length > 420 || !/^https:\/\/[A-Za-z0-9.-]+(?::443)?(?:\/[A-Za-z0-9._~/-]*)?$/.test(raw)) throw new McpConnectError("invalid-url")
  try {
    const url = new URL(raw)
    const host = url.hostname
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
        /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|corp|test|invalid|example|onion|arpa)$/.test(host) ||
        !/^\/[A-Za-z0-9._~/-]*$/.test(url.pathname) ||
        url.username || url.password || url.port || url.search || url.hash ||
        url.pathname.split("/").some(part => /^(?:eyj|sk[-_]|gh[pousr]_)/i.test(part) || /^[a-z0-9_=-]{64,}$/i.test(part))) {
      throw new McpConnectError("invalid-url")
    }
    return url
  } catch { throw new McpConnectError("invalid-url") }
}

function workspaceKey(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > 2048 || controls.test(value)) return null
  const windows = /^[A-Za-z]:[\\/]/.test(value)
  if (!windows && !/^\/(?!\/)/.test(value)) return null
  const normalized = value.replace(/\\/g, "/")
  if (normalized.split("/").some(part => part === "." || part === "..")) return null
  const rooted = normalized.replace(/\/+$/, "") || "/"
  return windows ? rooted.toLowerCase() : rooted
}

export function createMcpConnector(deps: Deps) {
  const grants = new WeakMap<PreparedMcpConnection, PreparedScope>()
  let busy = false

  const scope = async (directory: string) => {
    const expected = workspaceKey(directory)
    if (!expected) throw new McpConnectError("invalid-directory")
    try {
      const current = await deps.getConfig()
      if (current.mode !== "local") throw new McpConnectError("remote-unsupported")
      if (workspaceKey(current.workspaceDir) !== expected) throw new McpConnectError("changed-scope")
      return { fingerprint: JSON.stringify([current.localConnectDir, expected]), hostLabel: "localhost" }
    } catch (e) { throw e instanceof McpConnectError ? e : new McpConnectError("unavailable") }
  }

  const request = async (directory: string, method: "GET" | "POST", path: string, body?: unknown) => {
    try {
      return await deps.api({
        target: "server", method, path, directory, requireLocalLoopback: true,
        timeoutMs: method === "GET" ? 8000 : 20_000,
        ...(method === "POST" ? { body } : {}),
      })
    } catch { throw new McpConnectError("unavailable") }
  }

  const list = async (directory: string) => {
    const res = await request(directory, "GET", "/mcp")
    if (!res.ok) throw new McpConnectError([404,405,501].includes(res.status) ? "unsupported-api" : "unavailable")
    const map = record(res.data)
    if (!map || !Object.values(map).every(value => typeof record(value)?.status === "string")) {
      throw new McpConnectError("unsupported-api")
    }
    return map
  }

  const ensureFree = (entries: Record<string, unknown>, names: readonly string[]) => {
    const existing = new Set(Object.keys(entries).map(name => name.toLowerCase()))
    if (names.some(name => existing.has(name.toLowerCase()))) throw new McpConnectError("name-exists")
  }

  async function prepareMcpConnection(input: { name: string; url: string; directory: string }): Promise<PreparedMcpConnection> {
    if (!validName.test(input.name)) throw new McpConnectError("invalid-name")
    const url = endpoint(input.url)
    const verified = await scope(input.directory)
    const status = await request(input.directory, "GET", "/global/health")
    const data = record(status.data)
    if (!status.ok || data?.healthy !== true) throw new McpConnectError("unavailable")
    if (typeof data.version !== "string" || !/^1\.\d+\.\d+(?:[-+].*)?$/.test(data.version)) throw new McpConnectError("unsupported-api")
    const hex = deps.nonce()
    if (!/^[a-f0-9]{12}$/.test(hex)) throw new McpConnectError("invalid-prepared")
    // v1 add has no compare-and-set. A fresh, visible per-review suffix makes
    // external same-name races practically unambiguous. Check all statuses too.
    const name = input.name + "-al-" + hex
    ensureFree(await list(input.directory), [input.name, name])
    const prepared = Object.freeze({ name, requestedName: input.name, url: url.href,
      directory: input.directory, hostLabel: verified.hostLabel })
    grants.set(prepared, { fingerprint: verified.fingerprint, expiresAt: deps.now() + maxAgeMs })
    return prepared
  }

  async function connectPreparedMcp(prepared: PreparedMcpConnection, confirmation: { approved: true }): Promise<{ name:string; status:McpConnectStatus; persistence:"runtime" }> {
    if (confirmation?.approved !== true) throw new McpConnectError("not-approved")
    const grant = grants.get(prepared)
    if (!grant || grant.expiresAt < deps.now()) throw new McpConnectError("invalid-prepared")
    if (busy) throw new McpConnectError("busy")
    busy = true
    grants.delete(prepared)
    try {
      const first = await scope(prepared.directory)
      if (first.fingerprint !== grant.fingerprint) throw new McpConnectError("changed-scope")
      ensureFree(await list(prepared.directory), [prepared.requestedName, prepared.name])
      if ((await scope(prepared.directory)).fingerprint !== grant.fingerprint) throw new McpConnectError("changed-scope")
      const config = { type: "remote", url: prepared.url, enabled: true, oauth: false }
      try {
        const add = await request(prepared.directory, "POST", "/mcp", { name: prepared.name, config })
        if (!add.ok) throw new McpConnectError([404,405,501].includes(add.status) ? "unsupported-api" : "not-verified")
      } catch (e) {
        if (e instanceof McpConnectError && e.code === "unsupported-api") throw e
        throw new McpConnectError("not-verified")
      }
      try {
        if ((await scope(prepared.directory)).fingerprint !== grant.fingerprint) throw new McpConnectError("not-verified")
        const result = await list(prepared.directory)
        const status = Object.hasOwn(result, prepared.name) ? record(result[prepared.name])?.status : undefined
        if (!statusCodes.some(value => value === status)) throw new McpConnectError("not-verified")
        return { name: prepared.name, status: status as McpConnectStatus, persistence: "runtime" }
      } catch { throw new McpConnectError("not-verified") }
    } finally { busy = false }
  }

  return { prepareMcpConnection, connectPreparedMcp }
}

const connector = createMcpConnector({
  api: options => window.agentLink.api(options),
  getConfig: () => window.agentLink.getConfig(),
  nonce: () => [...crypto.getRandomValues(new Uint8Array(6))].map(byte => byte.toString(16).padStart(2, "0")).join(""),
  now: Date.now,
})
export const { prepareMcpConnection, connectPreparedMcp } = connector
