import { isIP } from "node:net"
import type { McpRegistryRemote, McpRegistrySearchResult, McpRegistryServer } from "../shared/ipc-types.ts"

const REGISTRY = "https://registry.modelcontextprotocol.io/v0.1/servers"
const OFFICIAL = "io.modelcontextprotocol.registry/official"
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_IN_FLIGHT = 4
const PAGE_SIZE = 25
const TIMEOUT_MS = 8500
const RESERVED_TOP_LEVEL = new Set(["example", "invalid", "test", "local", "localhost", "internal", "lan", "localdomain", "onion", "arpa"])

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const cleanText = (value: unknown, length: number) => typeof value === "string"
  ? value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, length)
  : ""
const cursorValue = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 768 && !/[\u0000-\u001f\u007f]/.test(value)

function publicHostname(url: URL): boolean {
  const host = url.hostname
  const labels = host.split(".")
  return host.length <= 253 && labels.length >= 2 && !isIP(host.replace(/^\[|\]$/g, "")) &&
    labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
    /^[a-z]/i.test(labels[labels.length - 1]) &&
    !RESERVED_TOP_LEVEL.has(labels[labels.length - 1].toLowerCase())
}

/** URL-shape check only; any later network connection needs its own security policy and consent. */
export function normalizePublicMcpEndpoint(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\//i.test(value) ||
      /[\s\\{}<>?#]|%(?:0[0-9a-f]|1[0-9a-f]|7f|7b|7d|3c|3e|5c)/i.test(value)) return
  let url: URL
  try { url = new URL(value) } catch { return }
  // URL normalization may strip empty userinfo; reject even that explicitly.
  const originalAuthority = value.slice(value.indexOf("//") + 2).split("/")[0]
  if (originalAuthority.includes("@") || url.username || url.password || url.port || !publicHostname(url)) return
  return url.href
}

function projectRemote(value: unknown): McpRegistryRemote | undefined {
  const remote = record(value)
  if (!remote || (remote.type !== "streamable-http" && remote.type !== "sse") ||
      typeof remote.url !== "string" || remote.url.length > 2048) return
  // Expose only a sanitized host for template/header-based remotes, never parameter values.
  let host: string
  try {
    const url = new URL(remote.url)
    if (url.protocol !== "https:" || !publicHostname(url)) return
    host = url.hostname
  } catch { return }
  const normalized = normalizePublicMcpEndpoint(remote.url)
  const headersOrVariables = (remote.headers !== undefined && (!Array.isArray(remote.headers) || remote.headers.length > 0)) ||
    (remote.variables !== undefined && (!record(remote.variables) || Object.keys(record(remote.variables) || {}).length > 0))
  const url = headersOrVariables ? undefined : normalized
  return { type: remote.type, host, requiresConfiguration: !url, ...(url ? { url } : {}) }
}

function projectRow(value: unknown): McpRegistryServer | undefined {
  const row = record(value)
  const source = record(row?.server)
  const metadata = record(record(row?._meta)?.[OFFICIAL])
  if (!source || metadata?.status !== "active" || metadata.isLatest !== true) return
  const id = typeof source.name === "string" ? source.name : ""
  if (id.length > 255 || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(id)) return
  const version = cleanText(source.version, 128)
  if (!version) return
  const remotes: McpRegistryRemote[] = []
  const seen = new Set<string>()
  if (Array.isArray(source.remotes)) {
    for (const raw of source.remotes.slice(0, 16)) {
      const remote = projectRemote(raw)
      const key = remote && remote.type + ":" + (remote.url || remote.host)
      if (!remote || !key || seen.has(key)) continue
      seen.add(key)
      remotes.push(remote)
    }
  }
  return {
    id, version, namespace: id.split("/")[0], title: cleanText(source.title, 160) || id,
    description: cleanText(source.description, 512), remotes,
  }
}

async function checkedJson(response: Response): Promise<unknown> {
  const mime = response.headers.get("content-type") || ""
  const length = Number(response.headers.get("content-length"))
  if (!response.ok || response.redirected || !/^application\/(?:json|[\w.-]+\+json)(?:\s*;|$)/i.test(mime) ||
      length > MAX_RESPONSE_BYTES || !response.body) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error("Invalid registry response")
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > MAX_RESPONSE_BYTES || chunks.length >= 8192) {
        await reader.cancel().catch(() => undefined)
        throw new Error("Registry response exceeds limits")
      }
      chunks.push(part.value)
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString("utf8"))
  } finally { reader.releaseLock() }
}

export function createMcpRegistrySearch(fetcher: typeof fetch = fetch) {
  const pending = new Map<string, Promise<McpRegistrySearchResult>>()
  const fail = (error: NonNullable<McpRegistrySearchResult["error"]>): McpRegistrySearchResult => ({ ok: false, servers: [], error })
  async function fetchPage(url: URL, limit: number, prevCursor?: string): Promise<McpRegistrySearchResult> {
    try {
      const response = await fetcher(url, {
        method: "GET", headers: { Accept: "application/json" }, credentials: "omit", redirect: "error",
        referrerPolicy: "no-referrer", signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      const data = record(await checkedJson(response))
      if (!data || !Array.isArray(data.servers)) return fail("registry-unavailable")
      const seen = new Set<string>()
      const servers = data.servers.slice(0, limit).flatMap((raw) => {
        const row = projectRow(raw)
        if (!row || seen.has(row.id)) return []
        seen.add(row.id)
        return [row]
      })
      const next = record(data.metadata)?.nextCursor
      return { ok: true, servers, ...(cursorValue(next) && next !== prevCursor ? { nextCursor: next } : {}) }
    } catch { return fail("registry-unavailable") }
  }
  return async (input?: unknown): Promise<McpRegistrySearchResult> => {
    const options = input === undefined ? {} : record(input)
    if (!options) return fail("invalid-query")
    const { query, cursor, limit } = options
    if (query !== undefined && (typeof query !== "string" || query.length > 128 || /[\u0000-\u001f\u007f]/.test(query))) return fail("invalid-query")
    if (cursor !== undefined && !cursorValue(cursor)) return fail("invalid-query")
    if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE)) return fail("invalid-query")
    const size = typeof limit === "number" ? limit : PAGE_SIZE
    const url = new URL(REGISTRY)
    url.searchParams.set("version", "latest")
    url.searchParams.set("limit", String(size))
    if (typeof query === "string" && query.trim()) url.searchParams.set("search", query.trim())
    if (typeof cursor === "string") url.searchParams.set("cursor", cursor)
    const key = url.href
    const underway = pending.get(key)
    if (underway) return underway
    if (pending.size >= MAX_IN_FLIGHT) return fail("registry-busy")
    const request = fetchPage(url, size, typeof cursor === "string" ? cursor : undefined)
    pending.set(key, request)
    try { return await request } finally { pending.delete(key) }
  }
}
