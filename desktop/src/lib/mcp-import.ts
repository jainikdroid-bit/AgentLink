import { parse as parseToml } from "smol-toml"

type RecordValue = Record<string, unknown>
export const maxMcpSource = 128 * 1024
export type McpImportFormat = "json" | "toml"
export type McpImportKind = "remote" | "local" | "sse" | "unknown"
export type McpImportIssue = "invalid-name" | "unsupported" | "local-review" | "legacy-sse" | "manual-address" | "configure-auth" | "duplicate"
export type McpRecipe = { id: string; name: string; kind: McpImportKind; host?: string; issue?: McpImportIssue; url?: string }
export type McpImportPreview = { recipes: McpRecipe[]; manifestOnly: boolean; limited: boolean }
const badKeys = new Set(["__proto__", "prototype", "constructor"])
const record = (value: unknown): RecordValue | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null
const canonicalName = (s: string) => /^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(s) && !badKeys.has(s.toLowerCase())
const localKeys = ["command", "args", "cwd", "env"]
const authKeys = ["headers", "http_headers", "env_http_headers", "bearer_token_env_var", "bearerToken", "oauth", "oauth_scopes", "auth", "auth_token", "authorization", "oauth_client_id"]
const serverKeys = ["type", "url", ...localKeys, ...authKeys]
const isServer = (v: unknown) => {const o = record(v); return o && serverKeys.some(k => Object.hasOwn(o,k))}
function httpsAddress(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 1024 ||
    !/^https:\/\//i.test(value) || /[\s\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069{}$\\?#]/u.test(value)) return null
  try {
    const u = new URL(value)
    if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash ||
        !u.hostname || u.hostname.endsWith(".") || /^(localhost|.*\.(local|internal|localhost|home|lan))$/i.test(u.hostname) ||
        /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.startsWith("[") || !u.hostname.includes(".")) return null
    if (u.pathname.split("/").some(part => /^(?:eyJ|sk[-_]|gh[pousr]_)/.test(part) || /^[a-z0-9_=-]{64,}$/i.test(part))) return null
    return u
  } catch { return null }
}
function hasAuth(s: RecordValue) {
  if (authKeys.some(k => Object.hasOwn(s,k) && s[k] !== false)) return true
  const ex = record(s.extensions)
  const openai = record(ex?.["com.openai"])
  const auth = record(openai?.auth)
  return Boolean(auth && auth.type !== "none")
}

export function previewMcpImport(raw: string, format: McpImportFormat): McpImportPreview {
  if (!raw.trim() || raw.length > maxMcpSource) throw new Error("size")
  let parsed: unknown
  try { parsed = format === "toml" ? parseToml(raw) : JSON.parse(raw.replace(/^\uFEFF/, "")) } catch { throw new Error("syntax") }
  const doc = record(parsed)
  if (!doc) throw new Error("shape")
  const declared = doc.mcpServers ?? doc.mcp_servers
  const manifestOnly = typeof declared === "string" || Array.isArray(declared)
  if (manifestOnly) return { recipes: [], manifestOnly: true, limited:false }
  const map = record(declared) ?? (declared === undefined && format === "json" && Object.values(doc).some(isServer) ? doc : null)
  if (!map) throw new Error("shape")
  const entries = Object.entries(map).filter(([name]) => name !== "$schema")
  const names = new Set<string>()
  const recipes = entries.slice(0,40).map(([name,value],i): McpRecipe => {
    const recipe: McpRecipe = { id: String(i), name: canonicalName(name) ? name : "—", kind: "unknown" }
    if (!canonicalName(name)) return { ...recipe, issue: "invalid-name" }
    if (names.has(name.toLowerCase())) return { ...recipe, issue: "duplicate" }
    names.add(name.toLowerCase())
    const spec = record(value)
    if (!spec) return { ...recipe, issue:"unsupported" }
    const kind = typeof spec.type === "string" ? spec.type.toLowerCase() : undefined
    if (kind === "stdio" || kind === "local" || (kind === undefined && Object.hasOwn(spec,"command"))) {
      return { ...recipe, kind:"local", issue:"local-review" }
    }
    const u = httpsAddress(spec.url)
    if (kind === "sse") return { ...recipe, kind:"sse", host:u?.host, issue:"legacy-sse" }
    if (kind !== undefined && !["http","streamable-http","streamable_http","remote"].includes(kind)) {
      return { ...recipe, issue:"unsupported" }
    }
    if (!u || localKeys.some(k => Object.hasOwn(spec,k))) return { ...recipe, kind:"remote", issue:"manual-address" }
    if (hasAuth(spec)) return { ...recipe, kind:"remote", host:u.host, issue:"configure-auth" }
    return { ...recipe, kind:"remote", host:u.host, url:u.href }
  })
  return { recipes, manifestOnly:false, limited:entries.length > recipes.length }
}

export function exportMcpPreview(rows: readonly McpRecipe[], selected: ReadonlySet<string>, schema: "v1" | "v2" = "v1"): string {
  const servers = Object.create(null) as RecordValue
  for (const row of rows) {
    if (!selected.has(row.id) || row.issue || row.kind !== "remote" || !canonicalName(row.name)) continue
    const u = httpsAddress(row.url)
    if (!u) continue
    servers[row.name] = schema === "v2" ? { type:"remote", url:u.href, disabled:true } : { type:"remote", url:u.href, enabled:false }
  }
  return JSON.stringify({ $schema:"https://opencode.ai/config.json", mcp: schema === "v2" ? { servers } : servers },null,2)
}
