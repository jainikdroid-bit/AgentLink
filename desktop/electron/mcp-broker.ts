import fs from "node:fs"
import path from "node:path"
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import type { AgentNetworkActionResult, AgentNetworkConnection, AgentNetworkState, InstalledMcpServer } from "../shared/ipc-types.ts"
import { normalizePublicMcpEndpoint } from "./mcp-registry.ts"
import { openMcpHttps, readMcpBytes, resolveMcpHost, type OpenMcpHttps } from "./mcp-network.ts"

const MAX_SERVERS = 128
const MAX_JSON = 256 * 1024
const MAX_MCP = 4 * 1024 * 1024
const MAX_OUT = 32 * 1024 * 1024
const MAX_IN_FLIGHT = 8
const OAUTH_MS = 5 * 60_000
const validId = (id: unknown): id is string =>
  typeof id === "string" && id.length <= 180 && /^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)?$/i.test(id)
const json = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined
const clean = (v: unknown, length: number) => typeof v === "string" ? v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, length) : ""
const credential = (v: unknown, max = 16384): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max && !/[\x00-\x20\x7f]/.test(v)
const random = () => randomBytes(32).toString("base64url")
type Connection = Omit<InstalledMcpServer, "authorization"> & { nonce: string; cipher?: string }
interface DiskState { version: 1; enabled: boolean; installed: Connection[] }
interface OAuthClient {
  issuer: string
  tokenEndpoint: string
  clientId: string
  accessToken: string
  refreshToken?: string
  expiresAt?: number
}
interface Options {
  encrypt(clear: string): string
  decrypt(cipher: string): string
  openBrowser(url: string): Promise<void>
  https?: OpenMcpHttps
  checkBrowserDestination?: (url: string) => Promise<unknown>
  now?: () => number
}
interface Pending {
  id: string
  nonce: string
  verifier: string
  clientId: string
  issuer: string
  tokenEndpoint: string
  resource: string
  redirect: string
  expire: number
  requireIss: boolean
}
const fail = (error: string): AgentNetworkActionResult => ({ ok: false, error })
function readEntry(raw: unknown): Connection | undefined {
  const x = json(raw)
  if (!x || !validId(x.id) || typeof x.nonce !== "string" || !/^[\w-]{40,64}$/.test(x.nonce) ||
    !["streamable-http", "sse"].includes(String(x.transport)) || !Number.isSafeInteger(x.updatedAt)) return
  const url = normalizePublicMcpEndpoint(x.url)
  if (!url) return
  return {
    id: x.id, title: clean(x.title, 160) || x.id, url, transport: x.transport as Connection["transport"],
    nonce: x.nonce, updatedAt: x.updatedAt as number,
    ...(typeof x.cipher === "string" && x.cipher.length < 65536 && /^[a-z0-9+/=]+$/i.test(x.cipher) ? { cipher: x.cipher } : {}),
  }
}
function loadDisk(file: string): DiskState {
  const blank: DiskState = { version: 1, enabled: false, installed: [] }
  try {
    if (fs.statSync(file).size > 8 * 1024 * 1024) return blank
    const saved = json(JSON.parse(fs.readFileSync(file, "utf8")))
    if (saved?.version !== 1 || !Array.isArray(saved.installed)) return blank
    const seen = new Set<string>()
    const installed = saved.installed.slice(0, MAX_SERVERS).flatMap((raw) => {
      const row = readEntry(raw)
      if (!row || seen.has(row.id)) return []
      seen.add(row.id)
      return [row]
    })
    return { ...blank, enabled: saved.enabled === true, installed }
  } catch { return blank }
}
function secureEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
function stableOrigin(url: string, expected: string): string {
  const normalized = normalizePublicMcpEndpoint(url)
  if (!normalized || new URL(normalized).origin !== expected) throw new Error("oauth-unsupported")
  return normalized
}

/** Fixed URL-specific loopback broker; no generic URL, DNS override, or command inputs. */
export function createMcpBroker(file: string, options: Options) {
  const remote = options.https || openMcpHttps
  const now = options.now || Date.now
  const checkPublic = options.checkBrowserDestination || resolveMcpHost
  const key = randomBytes(32)
  let config = loadDisk(file)
  let server: Server | undefined
  let opening: Promise<number> | undefined
  let inFlight = 0
  let closed = false
  let epoch = 0
  const pending = new Map<string, Pending>()
  const refreshing = new Map<string, Promise<string | undefined>>()
  const authorizing = new Set<string>()
  const port = () => (server?.address() as AddressInfo | null)?.port
  const find = (id: string) => config.installed.find((x) => x.id === id)
  const bearer = (row: Connection) => createHmac("sha256", key).update(row.nonce).digest("base64url")
  function cleanExpired() {
    for (const [state, request] of pending) if (request.expire <= now()) pending.delete(state)
  }
  function save(next: DiskState) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = file + "." + randomBytes(6).toString("hex") + ".tmp"
    try {
      fs.writeFileSync(tmp, JSON.stringify(next) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" })
      fs.renameSync(tmp, file)
      config = next
    } catch (error) {
      try { fs.unlinkSync(tmp) } catch { /* no temporary file */ }
      throw error
    }
  }
  function secret(row: Connection): OAuthClient | undefined {
    if (!row.cipher) return
    try {
      const o = json(JSON.parse(options.decrypt(row.cipher)))
      if (!o || o.resource !== row.url || o.nonce !== row.nonce || !credential(o.accessToken) || !credential(o.clientId, 512) || typeof o.issuer !== "string" ||
          typeof o.tokenEndpoint !== "string" || !normalizePublicMcpEndpoint(o.issuer)) return
      const tokenEndpoint = stableOrigin(o.tokenEndpoint, new URL(o.issuer).origin)
      return {
        accessToken: o.accessToken, clientId: o.clientId, issuer: o.issuer, tokenEndpoint,
        ...(credential(o.refreshToken) ? { refreshToken: o.refreshToken } : {}),
        ...(typeof o.expiresAt === "number" && Number.isFinite(o.expiresAt) ? { expiresAt: o.expiresAt } : {}),
      }
    } catch { return undefined }
  }
  function list(): AgentNetworkState {
    return {
      proxy: { enabled: config.enabled, listening: config.enabled && Boolean(port()), ...(config.enabled && port() ? { port: port() } : {}) },
      installed: config.installed.map((row) => {
        const { id, title, url, transport, updatedAt } = row
        const saved = secret(row)
        const valid = saved && (!saved.expiresAt || saved.expiresAt > now() || saved.refreshToken)
        return { id, title, url, transport, updatedAt, authorization: valid ? "authorized" : "none" }
      }),
    }
  }
  function persistCredentials(id: string, nonce: string, value: OAuthClient, generation = epoch) {
    const row = find(id)
    if (!row || row.nonce !== nonce || closed || generation !== epoch) throw new Error("authorization-cancelled")
    const cipher = options.encrypt(JSON.stringify({ ...value, resource: row.url, nonce: row.nonce }))
    if (typeof cipher !== "string" || cipher.length === 0 || cipher.length >= 65536 || !/^[a-z0-9+/=]+$/i.test(cipher)) throw new Error("credential-storage-unavailable")
    save({ ...config, installed: config.installed.map((entry) => entry === row ? { ...row, cipher, updatedAt: now() } : entry) })
  }
  async function fetchJson(url: string, method: "GET" | "POST", payload?: Buffer, type?: string, allowError = false) {
    const response = await remote(url, method, {
      Accept: "application/json",
      ...(payload ? { "Content-Type": type, "Content-Length": payload.length } : {}),
    }, payload)
    try {
      if ((response.statusCode || 0) >= 300 || (response.statusCode || 0) < 200) {
        if (!allowError) throw new Error("oauth-unsupported")
      }
      if (!/^application\/(?:json|[\w.-]+\+json)(?:\s*;|$)/i.test(String(response.headers["content-type"]))) throw new Error("oauth-unsupported")
      const data = json(JSON.parse((await readMcpBytes(response, MAX_JSON)).toString("utf8")))
      if (!data) throw new Error("oauth-unsupported")
      return data
    } finally { response.destroy() }
  }
  function tokenData(data: Record<string, unknown>, meta: Pick<OAuthClient, "issuer" | "tokenEndpoint" | "clientId">, prior?: string): OAuthClient {
    if (!credential(data.access_token) || String(data.token_type).toLowerCase() !== "bearer") throw new Error("oauth-unsupported")
    const expires = typeof data.expires_in === "number" && data.expires_in > 0 ? Math.min(31_536_000, data.expires_in) : undefined
    const refresh = credential(data.refresh_token) ? data.refresh_token : prior
    return { issuer: meta.issuer, tokenEndpoint: meta.tokenEndpoint, clientId: meta.clientId, accessToken: data.access_token,
      ...(expires ? { expiresAt: now() + expires * 1000 } : {}), ...(refresh ? { refreshToken: refresh } : {}) }
  }
  async function access(row: Connection): Promise<string | undefined> {
    const saved = secret(row)
    if (!saved) return
    if (!saved.expiresAt || saved.expiresAt > now() + 10_000) return saved.accessToken
    if (!saved.refreshToken) return saved.expiresAt > now() ? saved.accessToken : undefined
    const active = refreshing.get(row.nonce)
    if (active) return active
    const generation = epoch
    const request = (async () => {
      try {
        const args = new URLSearchParams({ grant_type: "refresh_token", client_id: saved.clientId,
          refresh_token: saved.refreshToken!, resource: row.url })
        const data = await fetchJson(saved.tokenEndpoint, "POST", Buffer.from(args.toString()), "application/x-www-form-urlencoded", true)
        if (data.error === "invalid_grant" && find(row.id) === row && generation === epoch && !closed) {
          const { cipher: _cipher, ...rest } = row
          save({ ...config, installed: config.installed.map((x) => x === row ? rest : x) })
          return undefined
        }
        const value = tokenData(data, saved, saved.refreshToken)
        persistCredentials(row.id, row.nonce, value, generation)
        return value.accessToken
      } catch { return saved.expiresAt && saved.expiresAt > now() && find(row.id) === row ? saved.accessToken : undefined }
    })()
    refreshing.set(row.nonce, request)
    try { return await request } finally { refreshing.delete(row.nonce) }
  }
  function reply(res: ServerResponse, status: number, message?: string) {
    if (res.destroyed || res.headersSent) { res.destroy(); return }
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" })
    res.end(JSON.stringify(message ? { error: message } : {}))
  }
  function browserReply(res: ServerResponse, status: number) {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'", "Referrer-Policy": "no-referrer" })
    res.end(status === 200 ? "AgentLink authorization completed. You can close this tab." : "AgentLink authorization was not completed. Return to AgentLink and try again.")
  }
  async function callback(req: IncomingMessage, res: ServerResponse, url: URL) {
    cleanExpired()
    if (req.method !== "GET") return browserReply(res, 405)
    const state = url.searchParams.get("state")
    const auth = state && pending.get(state)
    if (!state || !auth || url.searchParams.getAll("state").length !== 1) return browserReply(res, 400)
    pending.delete(state) // Single-use even on refusal or exchange failure.
    const code = url.searchParams.get("code")
    const iss = url.searchParams.get("iss")
    if (!credential(code, 2048) || url.searchParams.has("error") || url.searchParams.getAll("code").length !== 1 ||
        url.searchParams.getAll("iss").length > 1 || auth.requireIss && !iss || iss && iss !== auth.issuer) return browserReply(res, 400)
    const row = find(auth.id)
    if (!row || row.nonce !== auth.nonce) return browserReply(res, 400)
    const generation = epoch
    try {
      const args = new URLSearchParams({ grant_type: "authorization_code", client_id: auth.clientId, code,
        code_verifier: auth.verifier, redirect_uri: auth.redirect, resource: auth.resource })
      const data = await fetchJson(auth.tokenEndpoint, "POST", Buffer.from(args.toString()), "application/x-www-form-urlencoded")
      persistCredentials(auth.id, auth.nonce, tokenData(data, auth), generation)
      browserReply(res, 200)
    } catch { browserReply(res, 400) }
  }
  async function forwardMcp(row: Connection, req: IncomingMessage, res: ServerResponse) {
    const method = req.method
    if (method !== "GET" && method !== "POST" && method !== "DELETE") return reply(res, 405, "method-not-supported")
    const headers: Record<string, string | number> = { Accept: "application/json, text/event-stream" }
    for (const name of ["mcp-session-id", "mcp-protocol-version", "last-event-id"]) {
      const value = req.headers[name]
      if (typeof value === "string" && /^[\x21-\x7e]{1,512}$/.test(value)) headers[name] = value
    }
    let body: Buffer | undefined
    if (method === "POST") {
      if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers["content-type"]))) return reply(res, 415, "json-required")
      body = await readMcpBytes(req, MAX_MCP)
      let message: Record<string, unknown> | undefined
      try { message = json(JSON.parse(body.toString("utf8"))) } catch { /* invalid JSON */ }
      if (!message || message.jsonrpc !== "2.0") return reply(res, 400, "invalid-json-rpc")
      headers["Content-Type"] = "application/json"
      headers["Content-Length"] = body.length
    } else if (req.headers["transfer-encoding"] || Number(req.headers["content-length"]) > 0) return reply(res, 400, "unexpected-body")
    const token = await access(row)
    if (!config.enabled || closed || find(row.id)?.nonce !== row.nonce) return reply(res, 403, "proxy-disabled")
    if (token) headers.Authorization = "Bearer " + token
    const response = await remote(row.url, method, headers, body)
    const onClose = () => response.destroy()
    res.on("close", onClose)
    try {
      const code = response.statusCode || 502
      if (code === 401) return reply(res, 401, "authorize-in-agentlink")
      if (code >= 300 && code < 400 || code < 200 || code >= 500) return reply(res, 502, "upstream-unavailable")
      const contentType = String(response.headers["content-type"] || "").split(";")[0].toLowerCase()
      if (code !== 202 && code !== 204 && !["application/json", "text/event-stream"].includes(contentType)) return reply(res, 502, "unsupported-upstream-response")
      const resultHeaders: Record<string, string> = { "Content-Type": contentType || "application/json",
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
      const session = response.headers["mcp-session-id"]
      if (typeof session === "string" && /^[\x21-\x7e]{1,512}$/.test(session)) resultHeaders["mcp-session-id"] = session
      res.writeHead(code, resultHeaders)
      let bytes = 0
      for await (const chunk of response) {
        bytes += chunk.length
        if (bytes > MAX_OUT || res.destroyed || !config.enabled || find(row.id)?.nonce !== row.nonce) break
        if (!res.write(chunk)) {
          await new Promise<void>((resolve) => {
            const done = () => { res.off("drain", done); res.off("close", done); resolve() }
            res.once("drain", done)
            res.once("close", done)
          })
        }
      }
      if (bytes > MAX_OUT) res.destroy()
      else res.end()
    } finally { res.off("close", onClose); response.destroy() }
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (!port() || req.headers.host !== "127.0.0.1:" + port()) return reply(res, 403, "loopback-only")
    const raw = req.url || "/"
    if (raw.startsWith("/oauth/callback?") && raw.length < 8192) return callback(req, res, new URL(raw, "http://127.0.0.1"))
    if (req.headers.origin || req.headers["sec-fetch-site"] || !config.enabled) return reply(res, 403, "proxy-disabled")
    const route = /^\/mcp\/([^/?#]{1,600})$/.exec(raw)
    if (!route) return reply(res, 404, "not-found")
    let id: string
    try { id = decodeURIComponent(route[1]) } catch { return reply(res, 404, "not-found") }
    const row = validId(id) && find(id)
    if (!row || row.transport !== "streamable-http") return reply(res, 404, "not-found")
    const auth = req.headers.authorization
    if (typeof auth !== "string" || !secureEqual(auth, "Bearer " + bearer(row))) return reply(res, 401, "invalid-local-credential")
    if (inFlight >= MAX_IN_FLIGHT) return reply(res, 429, "busy")
    inFlight++
    try { await forwardMcp(row, req, res) }
    catch (error) { reply(res, error instanceof Error && error.message === "body-limit" ? 413 : 502, "upstream-unavailable") }
    finally { inFlight-- }
  }
  function ensureListener(): Promise<number> {
    if (closed) return Promise.reject(new Error("proxy-unavailable"))
    if (port()) return Promise.resolve(port()!)
    if (opening) return opening
    opening = new Promise((resolve, reject) => {
      const listener = createServer({ headersTimeout: 10_000, requestTimeout: 20_000, maxHeaderSize: 8192 }, (req, res) => {
        void handle(req, res).catch(() => reply(res, 502, "upstream-unavailable"))
      })
      listener.maxConnections = 32
      listener.once("error", reject)
      listener.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
        if (closed) { listener.close(); reject(new Error("proxy-unavailable")); return }
        server = listener
        listener.unref()
        resolve(port()!)
      })
    })
    void opening.finally(() => { opening = undefined }).catch(() => {})
    return opening
  }
  function closeListener() {
    const current = server
    server = undefined
    if (current) { current.close(); current.closeAllConnections() }
  }
  async function setProxyEnabled(enabled: unknown): Promise<AgentNetworkActionResult> {
    if (typeof enabled !== "boolean" || closed) return fail("invalid-input")
    try {
      if (enabled) {
        const generation = epoch
        await ensureListener()
        if (closed || generation !== epoch) {
          if (!config.enabled && !pending.size) closeListener()
          return fail("proxy-unavailable")
        }
        save({ ...config, enabled })
      } else {
        save({ ...config, enabled })
        epoch++
        pending.clear()
        closeListener()
      }
      return { ok: true, state: list() }
    } catch {
      if (!config.enabled && !pending.size) closeListener()
      return fail("proxy-unavailable")
    }
  }
  function install(input: unknown): AgentNetworkActionResult {
    const value = json(input)
    if (!value || !validId(value.id) || !["streamable-http", "sse"].includes(String(value.transport))) return fail("invalid-input")
    const url = normalizePublicMcpEndpoint(value.url)
    if (!url) return fail("unsafe-endpoint")
    if (find(value.id)) return fail("already-installed")
    if (config.installed.length >= MAX_SERVERS) return fail("catalog-full")
    try {
      save({ ...config, installed: [...config.installed, {
        id: value.id, title: clean(value.title, 160) || value.id, url, transport: value.transport as Connection["transport"],
        nonce: random(), updatedAt: now(),
      }] })
      return { ok: true, state: list() }
    } catch { return fail("storage-unavailable") }
  }
  function remove(raw: unknown): AgentNetworkActionResult {
    if (!validId(raw)) return fail("invalid-input")
    if (!find(raw)) return fail("not-installed")
    try {
      save({ ...config, installed: config.installed.filter((entry) => entry.id !== raw) })
      for (const [k, item] of pending) if (raw === item.id) pending.delete(k)
      return { ok: true, state: list() }
    } catch { return fail("storage-unavailable") }
  }
  function connection(raw: unknown): AgentNetworkConnection {
    if (!validId(raw)) return { ok: false, error: "invalid-input" }
    const row = find(raw)
    if (!row || row.transport !== "streamable-http" || !config.enabled || !port())
      return { ok: false, error: "proxy-unavailable" }
    return { ok: true, url: "http://127.0.0.1:" + port() + "/mcp/" + encodeURIComponent(raw), bearer: bearer(row) }
  }
  async function authorize(raw: unknown): Promise<AgentNetworkActionResult> {
    if (!validId(raw) || closed) return fail("invalid-input")
    const row = find(raw)
    if (!row) return fail("not-installed")
    if (row.transport !== "streamable-http") return fail("oauth-unsupported")
    cleanExpired()
    if (authorizing.has(raw) || pending.size + authorizing.size >= 8) return fail("busy")
    for (const [k, item] of pending) if (item.id === raw) pending.delete(k)
    authorizing.add(raw)
    const generation = epoch
    let issued: string | undefined
    try {
      try { options.encrypt("{}") } catch { return fail("credential-storage-unavailable") }
      const resource = new URL(row.url)
      const metadataPath = resource.origin + "/.well-known/oauth-protected-resource" + (resource.pathname === "/" ? "" : resource.pathname)
      let md: Record<string, unknown>
      try { md = await fetchJson(metadataPath, "GET") }
      catch {
        if (resource.pathname === "/") throw new Error("oauth-unsupported")
        md = await fetchJson(resource.origin + "/.well-known/oauth-protected-resource", "GET")
      }
      if (normalizePublicMcpEndpoint(md.resource) !== row.url || !Array.isArray(md.authorization_servers) || md.authorization_servers.length !== 1)
        throw new Error("oauth-unsupported")
      const rawIssuer = md.authorization_servers[0]
      const issuer = normalizePublicMcpEndpoint(rawIssuer)
      if (!issuer || typeof rawIssuer !== "string") throw new Error("oauth-unsupported")
      const authHost = new URL(issuer)
      const authPath = authHost.pathname === "/" ? "" : authHost.pathname
      const discovery = authHost.origin + "/.well-known/oauth-authorization-server" + authPath
      let info: Record<string, unknown>
      try { info = await fetchJson(discovery, "GET") }
      catch { info = await fetchJson(issuer.replace(/\/$/, "") + "/.well-known/openid-configuration", "GET") }
      if (info.issuer !== rawIssuer || !Array.isArray(info.code_challenge_methods_supported) ||
          !info.code_challenge_methods_supported.includes("S256") ||
          ![info.authorization_endpoint, info.token_endpoint, info.registration_endpoint].every((v) => typeof v === "string"))
        throw new Error("oauth-unsupported")
      const endpoint = stableOrigin(String(info.authorization_endpoint), authHost.origin)
      const tokenEndpoint = stableOrigin(String(info.token_endpoint), authHost.origin)
      const registration = stableOrigin(String(info.registration_endpoint), authHost.origin)
      const localPort = await ensureListener()
      const redirect = "http://127.0.0.1:" + localPort + "/oauth/callback"
      if (find(raw)?.nonce !== row.nonce || closed || generation !== epoch) throw new Error("authorization-cancelled")
      const reg = await fetchJson(registration, "POST", Buffer.from(JSON.stringify({
        client_name: "AgentLink", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"], token_endpoint_auth_method: "none", application_type: "native",
      })), "application/json")
      if (!credential(reg.client_id, 512) || reg.client_secret || reg.token_endpoint_auth_method && reg.token_endpoint_auth_method !== "none" ||
          find(raw)?.nonce !== row.nonce || closed || generation !== epoch) throw new Error("oauth-unsupported")
      const state = random(), verifier = random()
      const auth = new URL(endpoint)
      await checkPublic(endpoint)
      if (find(raw)?.nonce !== row.nonce || closed || generation !== epoch) throw new Error("authorization-cancelled")
      auth.search = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, state,
        code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"), resource: row.url }).toString()
      pending.set(state, { id: raw, nonce: row.nonce, verifier, clientId: reg.client_id, issuer: rawIssuer, tokenEndpoint,
        resource: row.url, redirect, expire: now() + OAUTH_MS, requireIss: info.authorization_response_iss_parameter_supported === true })
      issued = state
      await options.openBrowser(auth.href)
      return { ok: true, state: list(), pendingAuthorization: true }
    } catch {
      if (issued) pending.delete(issued)
      return fail("oauth-unsupported")
    } finally { authorizing.delete(raw) }
  }
  const prune = setInterval(() => {
    cleanExpired()
    if (!config.enabled && !pending.size && !authorizing.size && !inFlight && !refreshing.size) closeListener()
  }, 30_000)
  prune.unref()
  if (config.enabled) void ensureListener().catch(() => {})
  return { list, install, remove, connection, setProxyEnabled, authorize, close() {
    closed = true; epoch++; clearInterval(prune); pending.clear(); closeListener()
  } }
}
