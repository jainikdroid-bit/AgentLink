import { isLocalProvider } from "../../../src/lib/model-source.ts"
import type { SseEventMessage } from "../../shared/ipc-types"

export type ServerApiVersion = "v1" | "v2"

export interface SessionInfo {
  id: string
  projectID: string
  directory: string
  parentID?: string
  title: string
  time: {
    created: number
    updated: number
    archived?: number
  }
  revert?: {
    messageID: string
    partID?: string
  }
}

export interface MessageTokens {
  input: number
  output: number
  reasoning?: number
  cache?: { read: number; write: number }
}

export interface MessageInfo {
  id: string
  sessionID: string
  role: "user" | "assistant"
  time: { created: number; completed?: number }
  agent?: string
  modelID?: string
  providerID?: string
  cost?: number
  tokens?: MessageTokens
  error?: { message: string }
}

export interface MessagePart {
  id: string
  sessionID?: string
  messageID: string
  type: "text" | "reasoning" | "tool" | "file" | string
  text?: string
  tool?: string
  callID?: string
  state?: {
    status: "pending" | "running" | "completed" | "error" | string
    input?: unknown
    output?: unknown
    title?: string
    error?: { message: string }
  }
  filename?: string
  url?: string
  mime?: string
}

export interface MessageWithParts {
  info: MessageInfo
  parts: MessagePart[]
}

export interface ModelItem {
  providerID: string
  providerName: string
  providerLocal?: boolean
  modelID: string
  name: string
  variants: string[]
}

export interface ProjectInfo {
  id: string
  name: string
  directory: string
}

export interface OpenCodeAgent {
  name: string
  description?: string
  mode: "subagent" | "primary" | "all" | string
  hidden?: boolean
  color?: string
}

export interface SlashCommand {
  name: string
  description?: string
  template?: string
}

export interface SessionDiffFile {
  file: string
  before?: string
  after?: string
  diff?: string
  additions: number
  deletions: number
}

export interface McpServerRow {
  name: string
  status: "connected" | "disabled" | "failed" | "needs_auth" | string
  error?: string
}

export interface PtyInfo {
  id: string
  title: string
  command?: string
  cwd?: string
  status?: "running" | "exited" | string
}

export interface PromptAttachment {
  name: string
  mime: string
  dataUrl: string
  size?: number
}

export interface PendingPermission {
  id: string
  sessionID: string
  permission: string
  patterns: string[]
  metadata?: Record<string, unknown>
}

export interface QuestionOption {
  label: string
  description?: string
  value?: string
}

export interface QuestionField {
  key?: string
  header: string
  question: string
  options: QuestionOption[]
  multiple?: boolean
  custom?: boolean
}

export interface PendingQuestion {
  id: string
  sessionID: string
  questions: QuestionField[]
}

export interface AcpAgentInfo {
  id: string
  name: string
  installed: boolean
}

export interface AcpRunningAgent {
  id: string
  agent: string
  name: string
  cwd: string
  startedAt: number
  exited: boolean
  busy?: boolean
  pendingPermissions?: number
  sessionId?: string | null
  savedSessionId?: string | null
}

export interface HostHardware {
  at: number
  platform: string
  arch: string
  cpu: { model: string | null; logicalCores: number; percent: number | null }
  memory: { totalBytes: number; availableBytes: number; source: string }
  storage: { totalBytes: number; availableBytes: number } | null
  gpu:
    | Array<{
        name: string
        percent: number | null
        memoryUsedMiB: number | null
        memoryTotalMiB: number | null
        temperatureC: number | null
      }>
    | null
  temperatureC: number | null
  uptimeSeconds: number
}

export interface LocalLlmModel {
  id: string
  state: "loaded" | "unloaded" | "loading" | string
}

export interface LocalLlmStatus {
  available: boolean
  models?: LocalLlmModel[]
}

export interface GitInventoryResponse {
  ok: boolean
  root: string
  statusPorcelain: string
  branches: string[]
  worktrees: Array<{ path: string; branch: string | null; head: string | null; locked: boolean }>
}

export interface NormalizedSseEvent {
  type: string
  properties: Record<string, any>
}

const formRegistry = new Map<string, { sessionID: string; fields: QuestionField[] }>()
const permRegistry = new Map<string, { sessionID: string }>()

let detectedApiCache: ServerApiVersion | null = null

export function resetApiVersionCache(): void {
  detectedApiCache = null
}

export async function detectServerApi(): Promise<ServerApiVersion> {
  if (detectedApiCache) return detectedApiCache
  const v2Res = await window.agentLink.api<Record<string, unknown>>({
    target: "server",
    path: "/api/info",
    method: "GET",
    timeoutMs: 5000,
  })
  const ct = (v2Res.headers["content-type"] || "").toLowerCase()
  if (v2Res.ok && ct.includes("application/json")) {
    detectedApiCache = "v2"
    return "v2"
  }
  detectedApiCache = "v1"
  return "v1"
}

function normalizeV2Session(raw: any): SessionInfo {
  return {
    id: String(raw?.id ?? ""),
    projectID: String(raw?.projectID ?? ""),
    directory: String(raw?.location?.directory ?? raw?.directory ?? ""),
    parentID: raw?.parentID,
    title: String(raw?.title ?? ""),
    time: {
      created: Number(raw?.time?.created ?? 0),
      updated: Number(raw?.time?.updated ?? 0),
      archived: raw?.time?.archived,
    },
    revert: raw?.revert?.messageID
      ? { messageID: String(raw.revert.messageID), partID: raw.revert.partID ? String(raw.revert.partID) : undefined }
      : undefined,
  }
}

function normalizeV2Messages(list: any[]): MessageWithParts[] {
  const out: MessageWithParts[] = []
  for (const m of list || []) {
    if (m?.info && Array.isArray(m?.parts)) {
      out.push(m as MessageWithParts)
      continue
    }
    if (m?.type === "user") {
      const parts: MessagePart[] = []
      if (m.text) parts.push({ id: `${m.id}-text`, messageID: m.id, type: "text", text: String(m.text) })
      for (const f of m.files || []) {
        const url = f.uri || (f.data && f.mime ? `data:${f.mime};base64,${f.data}` : "")
        if (url) {
          parts.push({
            id: `${m.id}-file-${parts.length}`,
            messageID: m.id,
            type: "file",
            mime: f.mime,
            url,
            filename: f.name,
          })
        }
      }
      out.push({
        info: {
          id: m.id,
          sessionID: m.sessionID ?? "",
          role: "user",
          time: { created: Number(m.time?.created ?? 0) },
          agent: m.agent,
        },
        parts,
      })
    } else if (m?.type === "assistant") {
      const parts: MessagePart[] = []
      const content = Array.isArray(m.content) ? m.content : []
      content.forEach((c: any, idx: number) => {
        if (c.type === "text" || c.type === "reasoning") {
          parts.push({ id: `${m.id}-${c.type}-${idx}`, messageID: m.id, type: c.type, text: String(c.text ?? "") })
        } else if (c.type === "tool") {
          const st = c.state || {}
          const textOut = Array.isArray(st.content)
            ? st.content.map((item: any) => item?.text || "").filter(Boolean).join("\n")
            : undefined
          parts.push({
            id: `${m.id}-tool-${c.id || idx}`,
            messageID: m.id,
            type: "tool",
            tool: c.name || "tool",
            callID: c.id,
            state: {
              status: st.status === "streaming" ? "running" : st.status || "pending",
              input: st.input,
              output: textOut,
              title: typeof st.metadata?.title === "string" ? st.metadata.title : undefined,
              error: st.error ? { message: String(st.error.message || JSON.stringify(st.error)) } : undefined,
            },
          })
        }
      })
      out.push({
        info: {
          id: m.id,
          sessionID: m.sessionID ?? "",
          role: "assistant",
          time: { created: Number(m.time?.created ?? 0), completed: m.time?.completed },
          agent: m.agent,
          modelID: m.model?.id,
          providerID: m.model?.providerID,
          cost: typeof m.cost === "number" ? m.cost : undefined,
          tokens: m.tokens
            ? {
                input: Number(m.tokens.input ?? 0),
                output: Number(m.tokens.output ?? 0),
                reasoning: typeof m.tokens.reasoning === "number" ? m.tokens.reasoning : undefined,
                cache: m.tokens.cache,
              }
            : undefined,
          error: m.error ? { message: String(m.error.message || JSON.stringify(m.error)) } : undefined,
        },
        parts,
      })
    }
  }
  return out
}

export async function listSessions(directory?: string): Promise<SessionInfo[]> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api<{ data?: any[] }>({
      target: "server",
      path: "/api/session",
      query: { limit: 200, order: "desc" },
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    return (res.data?.data || []).map(normalizeV2Session).filter((s) => !s.parentID && !s.time.archived)
  }

  let res = await window.agentLink.api<SessionInfo[]>({
    target: "server",
    path: "/experimental/session",
    directory,
  })
  if (!res.ok && res.status === 404) {
    res = await window.agentLink.api<SessionInfo[]>({
      target: "server",
      path: "/session",
      directory,
    })
  }
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  const arr = Array.isArray(res.data) ? res.data : []
  return arr
    .filter((s) => !s.parentID && !s.time?.archived)
    .sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0))
}

export async function createSession(title?: string, directory?: string): Promise<SessionInfo> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api<{ data: any }>({
      target: "server",
      path: "/api/session",
      method: "POST",
      body: title ? { title } : {},
      directory,
    })
    if (!res.ok || !res.data?.data) throw new Error(res.error || `HTTP ${res.status}`)
    return normalizeV2Session(res.data.data)
  }
  const res = await window.agentLink.api<SessionInfo>({
    target: "server",
    path: "/session",
    method: "POST",
    body: title ? { title } : {},
    directory,
  })
  if (!res.ok || !res.data) throw new Error(res.error || `HTTP ${res.status}`)
  return res.data
}

export async function deleteSession(sessionID: string, directory?: string): Promise<void> {
  const api = await detectServerApi()
  const path = api === "v2" ? `/api/session/${sessionID}` : `/session/${sessionID}`
  const res = await window.agentLink.api({
    target: "server",
    path,
    method: "DELETE",
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function renameSession(sessionID: string, title: string, directory?: string): Promise<SessionInfo | null> {
  const api = await detectServerApi()
  const path = api === "v2" ? `/api/session/${sessionID}` : `/session/${sessionID}`
  const res = await window.agentLink.api<any>({
    target: "server",
    path,
    method: "PATCH",
    body: { title },
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  if (!res.data) return null
  return api === "v2" ? normalizeV2Session(res.data.data ?? res.data) : (res.data as SessionInfo)
}

export async function getSessionMessages(
  sessionID: string,
  directory?: string,
  limit?: number,
): Promise<MessageWithParts[]> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api<{ data?: any[] }>({
      target: "server",
      path: `/api/session/${sessionID}/message`,
      query: { order: "desc", ...(limit ? { limit } : { limit: 200 }) },
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    return normalizeV2Messages(res.data?.data || []).reverse()
  }
  const res = await window.agentLink.api<MessageWithParts[]>({
    target: "server",
    path: `/session/${sessionID}/message`,
    ...(limit ? { query: { limit } } : {}),
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  return Array.isArray(res.data) ? res.data : []
}

export async function sendSessionPrompt(
  sessionID: string,
  text: string,
  opts: {
    directory?: string
    model?: { providerID: string; modelID: string }
    variant?: string
    agent?: string
    attachments?: PromptAttachment[]
  } = {},
): Promise<void> {
  const api = await detectServerApi()
  const attachments = opts.attachments || []
  if (api === "v2") {
    if (opts.model) {
      await window.agentLink.api({
        target: "server",
        path: `/api/session/${sessionID}/model`,
        method: "POST",
        body: {
          model: {
            id: opts.model.modelID,
            providerID: opts.model.providerID,
            ...(opts.variant ? { variant: opts.variant } : {}),
          },
        },
        directory: opts.directory,
      })
    }
    if (opts.agent) {
      await window.agentLink.api({
        target: "server",
        path: `/api/session/${sessionID}/agent`,
        method: "POST",
        body: { agent: opts.agent },
        directory: opts.directory,
      })
    }
    const files = attachments.map((a) => ({ uri: a.dataUrl, name: a.name }))
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sessionID}/prompt`,
      method: "POST",
      body: { text, files },
      directory: opts.directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    return
  }

  const parts: Array<{ type: "text"; text: string } | { type: "file"; mime: string; url: string; filename?: string }> = []
  if (text) parts.push({ type: "text", text })
  for (const att of attachments) {
    parts.push({ type: "file", mime: att.mime || "application/octet-stream", url: att.dataUrl, filename: att.name })
  }

  const res = await window.agentLink.api({
    target: "server",
    path: `/session/${sessionID}/prompt_async`,
    method: "POST",
    body: {
      parts,
      ...(opts.model ? { model: opts.model } : {}),
      ...(opts.variant ? { variant: opts.variant } : {}),
      ...(opts.agent ? { agent: opts.agent } : {}),
    },
    directory: opts.directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function abortSession(sessionID: string, directory?: string): Promise<void> {
  const api = await detectServerApi()
  const path = api === "v2" ? `/api/session/${sessionID}/interrupt` : `/session/${sessionID}/abort`
  const res = await window.agentLink.api({
    target: "server",
    path,
    method: "POST",
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function listProjects(): Promise<ProjectInfo[]> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api<Array<{ id: string; canonical?: string; directory?: string }>>({
      target: "server",
      path: "/api/project",
    })
    if (!res.ok || !Array.isArray(res.data)) return []
    return res.data
      .map((p) => {
        const dir = p.canonical || p.directory || ""
        const base = dir.split(/[\\/]+/).filter(Boolean).pop() || dir || p.id
        return { id: p.id, name: base, directory: dir }
      })
      .filter((p) => !!p.directory)
  }
  const res = await window.agentLink.api<
    Array<{ id: string; name?: string; worktree?: string; path?: { cwd?: string; root?: string; absolute?: string } }>
  >({
    target: "server",
    path: "/project",
  })
  if (!res.ok || !Array.isArray(res.data)) return []
  return res.data
    .map((p) => {
      const dir = p.path?.root || p.path?.cwd || p.path?.absolute || p.worktree || ""
      const base = p.name || dir.split(/[\\/]+/).filter(Boolean).pop() || p.id
      return { id: p.id, name: base, directory: dir }
    })
    .filter((p) => !!p.directory)
}

export async function listAgents(directory?: string): Promise<OpenCodeAgent[]> {
  const api = await detectServerApi()
  if (api === "v2") {
    const query = directory ? { "location[directory]": directory } : undefined
    const res = await window.agentLink.api<{ data?: any[] }>({
      target: "server",
      path: "/api/agent",
      query,
      directory,
    })
    if (!res.ok) return []
    return (res.data?.data || [])
      .map((a) => ({
        name: String(a.name || a.id || ""),
        description: a.description ? String(a.description) : undefined,
        mode: String(a.mode || "primary"),
        hidden: Boolean(a.hidden),
        color: a.color ? String(a.color) : undefined,
      }))
      .filter((a) => a.name && !a.hidden && a.mode !== "subagent")
  }
  const res = await window.agentLink.api<any[]>({
    target: "server",
    path: "/agent",
    directory,
  })
  if (!res.ok || !Array.isArray(res.data)) return []
  return res.data
    .map((a) => ({
      name: String(a.name || ""),
      description: a.description ? String(a.description) : undefined,
      mode: String(a.mode || "primary"),
      hidden: Boolean(a.hidden),
      color: a.color ? String(a.color) : undefined,
    }))
    .filter((a) => a.name && !a.hidden && a.mode !== "subagent")
}

export async function listCommands(directory?: string): Promise<SlashCommand[]> {
  const api = await detectServerApi()
  if (api === "v2") {
    const query = directory ? { "location[directory]": directory } : undefined
    const res = await window.agentLink.api<{ data?: any[] }>({
      target: "server",
      path: "/api/command",
      query,
      directory,
    })
    if (!res.ok) return []
    return (res.data?.data || [])
      .map((c) => ({
        name: String(c.name || ""),
        description: c.description ? String(c.description) : undefined,
      }))
      .filter((c) => !!c.name)
  }
  const res = await window.agentLink.api<any[]>({
    target: "server",
    path: "/command",
    directory,
  })
  if (!res.ok || !Array.isArray(res.data)) return []
  return res.data
    .map((c) => ({
      name: String(c.name || ""),
      description: c.description ? String(c.description) : undefined,
      template: c.template ? String(c.template) : undefined,
    }))
    .filter((c) => !!c.name)
}

export async function sendCommand(
  sessionID: string,
  params: {
    command: string
    arguments: string
    agent?: string
    model?: string
    variant?: string
    attachments?: PromptAttachment[]
  },
  directory?: string,
): Promise<void> {
  const api = await detectServerApi()
  const attachments = params.attachments || []
  if (api === "v2") {
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sessionID}/command`,
      method: "POST",
      body: {
        name: params.command,
        text: params.arguments,
        files: attachments.map((a) => ({ uri: a.dataUrl, name: a.name })),
      },
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    return
  }
  const res = await window.agentLink.api({
    target: "server",
    path: `/session/${sessionID}/command`,
    method: "POST",
    body: {
      command: params.command,
      arguments: params.arguments,
      sessionID,
      ...(params.agent ? { agent: params.agent } : {}),
      ...(params.model ? { model: params.model } : {}),
      ...(params.variant ? { variant: params.variant } : {}),
      ...(attachments.length > 0
        ? { parts: attachments.map((a) => ({ type: "file", mime: a.mime, url: a.dataUrl, filename: a.name })) }
        : {}),
    },
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function getSessionDiff(sessionID: string, directory?: string): Promise<SessionDiffFile[]> {
  const api = await detectServerApi()
  const path = api === "v2" ? `/api/session/${sessionID}/diff` : `/session/${sessionID}/diff`
  const res = await window.agentLink.api<any>({
    target: "server",
    path,
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  const rawList: any[] = Array.isArray(res.data) ? res.data : Array.isArray(res.data?.data) ? res.data.data : []
  return rawList.map((item) => {
    const file = String(item?.file || item?.path || item?.filename || "file")
    const before = typeof item?.before === "string" ? item.before : undefined
    const after = typeof item?.after === "string" ? item.after : undefined
    const diff = typeof item?.diff === "string" ? item.diff : typeof item?.patch === "string" ? item.patch : undefined
    let additions = typeof item?.additions === "number" ? item.additions : 0
    let deletions = typeof item?.deletions === "number" ? item.deletions : 0
    if (additions === 0 && deletions === 0 && diff) {
      for (const line of diff.split("\n")) {
        if (line.startsWith("+") && !line.startsWith("+++")) additions++
        else if (line.startsWith("-") && !line.startsWith("---")) deletions++
      }
    }
    return { file, before, after, diff, additions, deletions }
  })
}

export async function revertSession(sessionID: string, messageID: string, directory?: string): Promise<SessionInfo | null> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sessionID}/revert/stage`,
      method: "POST",
      body: { messageID },
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    const getRes = await window.agentLink.api<{ data?: any }>({
      target: "server",
      path: `/api/session/${sessionID}`,
      directory,
    })
    return getRes.data?.data ? normalizeV2Session(getRes.data.data) : null
  }
  const res = await window.agentLink.api<SessionInfo>({
    target: "server",
    path: `/session/${sessionID}/revert`,
    method: "POST",
    body: { messageID },
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  return res.data
}

export async function unrevertSession(sessionID: string, directory?: string): Promise<SessionInfo | null> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sessionID}/revert`,
      method: "DELETE",
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    const getRes = await window.agentLink.api<{ data?: any }>({
      target: "server",
      path: `/api/session/${sessionID}`,
      directory,
    })
    return getRes.data?.data ? normalizeV2Session(getRes.data.data) : null
  }
  const res = await window.agentLink.api<SessionInfo>({
    target: "server",
    path: `/session/${sessionID}/unrevert`,
    method: "POST",
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  return res.data
}

export async function summarizeSession(
  sessionID: string,
  model?: { providerID: string; modelID: string },
  directory?: string,
): Promise<void> {
  const api = await detectServerApi()
  if (api === "v2") {
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sessionID}/compact`,
      method: "POST",
      body: model ? { providerID: model.providerID, modelID: model.modelID } : {},
      directory,
    })
    if (res.ok) return
    // Fallback to slash command /compact if endpoint absent
    await sendCommand(sessionID, { command: "compact", arguments: "" }, directory)
    return
  }
  const res = await window.agentLink.api({
    target: "server",
    path: `/session/${sessionID}/summarize`,
    method: "POST",
    body: model ? { providerID: model.providerID, modelID: model.modelID } : {},
    directory,
    timeoutMs: 60_000,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function findFiles(query: string, directory?: string): Promise<string[]> {
  const api = await detectServerApi()
  const q = query.trim()
  if (api === "v1") {
    const res = await window.agentLink.api<string[]>({
      target: "server",
      path: "/find/file",
      query: { query: q },
      directory,
      timeoutMs: 6000,
    })
    if (res.ok && Array.isArray(res.data)) {
      return res.data.slice(0, 40)
    }
  }
  // Fallback: list files from server /file or /api/fs/list
  const path = api === "v2" ? "/api/fs/list" : "/file"
  const res = await window.agentLink.api<any>({
    target: "server",
    path,
    query: api === "v2" && directory ? { path: ".", "location[directory]": directory } : { path: "." },
    directory,
    timeoutMs: 6000,
  })
  if (!res.ok) return []
  const raw: any[] = Array.isArray(res.data) ? res.data : Array.isArray(res.data?.data) ? res.data.data : []
  const names = raw.map((e) => String(e?.path || e?.name || "")).filter(Boolean)
  if (!q) return names.slice(0, 40)
  const lower = q.toLowerCase()
  return names.filter((n) => n.toLowerCase().includes(lower)).slice(0, 40)
}

export async function listMcp(directory?: string): Promise<McpServerRow[]> {
  const res = await window.agentLink.api<Record<string, { status?: string; error?: string }>>({
    target: "server",
    path: "/mcp",
    directory,
    timeoutMs: 8000,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  if (!res.data || typeof res.data !== "object" || Array.isArray(res.data)) throw new Error("Invalid MCP status response")
  return Object.entries(res.data)
    .map(([name, info]) => ({
      name,
      status: String(info?.status || "unknown"),
      error: info?.error ? String(info.error) : undefined,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function connectMcp(name: string, directory?: string): Promise<void> {
  const res = await window.agentLink.api({
    target: "server",
    path: `/mcp/${encodeURIComponent(name)}/connect`,
    method: "POST",
    directory,
    timeoutMs: 15_000,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function disconnectMcp(name: string, directory?: string): Promise<void> {
  const res = await window.agentLink.api({
    target: "server",
    path: `/mcp/${encodeURIComponent(name)}/disconnect`,
    method: "POST",
    directory,
    timeoutMs: 15_000,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function createPty(
  options: { title?: string; command?: string; cwd?: string } = {},
  directory?: string,
): Promise<PtyInfo> {
  const res = await window.agentLink.api<PtyInfo>({
    target: "server",
    path: "/pty",
    method: "POST",
    body: {
      title: options.title || "Desktop",
      ...(options.command ? { command: options.command } : {}),
      ...(options.cwd || directory ? { cwd: options.cwd || directory } : {}),
    },
    directory,
    timeoutMs: 15_000,
  })
  if (!res.ok || !res.data?.id) throw new Error(res.error || `HTTP ${res.status}`)
  return res.data
}

export async function resizePty(id: string, cols: number, rows: number, directory?: string): Promise<void> {
  await window.agentLink.api({
    target: "server",
    path: `/pty/${encodeURIComponent(id)}`,
    method: "PUT",
    body: { size: { rows, cols } },
    directory,
    timeoutMs: 5000,
  })
}

export async function removePty(id: string, directory?: string): Promise<void> {
  await window.agentLink.api({
    target: "server",
    path: `/pty/${encodeURIComponent(id)}`,
    method: "DELETE",
    directory,
    timeoutMs: 5000,
  })
}

const providerEndpointUrls = (value: unknown) => Array.isArray(value) ? value.filter((url): url is string => typeof url === "string") : []

export async function listModels(directory?: string): Promise<ModelItem[]> {
  const api = await detectServerApi()
  if (api === "v2") {
    const query = directory ? { "location[directory]": directory } : undefined
    const [provRes, modRes] = await Promise.all([
      window.agentLink.api<{ data?: Array<{ id: string; name: string; endpointUrls?: string[] }> }>({
        target: "server",
        path: "/api/provider",
        query,
        directory,
      }),
      window.agentLink.api<{
        data?: Array<{ id: string; providerID: string; name: string; variants?: Array<{ id: string }> }>
      }>({
        target: "server",
        path: "/api/model",
        query,
        directory,
      }),
    ])
    if (!modRes.ok) return []
    const providers = new Map((provRes.data?.data || []).map((p) => [p.id, p]))
    return (modRes.data?.data || []).map((m) => ({
      providerID: m.providerID,
      providerName: providers.get(m.providerID)?.name || m.providerID,
      providerLocal: isLocalProvider(m.providerID, providerEndpointUrls(providers.get(m.providerID)?.endpointUrls)),
      modelID: m.id,
      name: m.name || m.id,
      variants: (m.variants || []).map((v) => v.id).filter(Boolean),
    }))
  }

  const res = await window.agentLink.api<{
    all?: Array<{
      id: string
      name: string
      endpointUrls?: string[]
      models?: Record<string, { id: string; name: string; variants?: Record<string, unknown> }>
    }>
    connected?: string[]
  }>({
    target: "server",
    path: "/provider",
    directory,
  })
  if (!res.ok || !res.data?.all) return []
  const connected = new Set(res.data.connected || [])
  const providers = connected.size > 0 ? res.data.all.filter((p) => connected.has(p.id)) : res.data.all
  const items: ModelItem[] = []
  for (const p of providers) {
    for (const m of Object.values(p.models || {})) {
      items.push({
        providerID: p.id,
        providerName: p.name || p.id,
        providerLocal: isLocalProvider(p.id, providerEndpointUrls(p.endpointUrls)),
        modelID: m.id,
        name: m.name || m.id,
        variants: m.variants ? Object.keys(m.variants) : [],
      })
    }
  }
  return items
}

export async function listPendingForSession(
  sessionID: string,
  directory?: string,
): Promise<{ permissions: PendingPermission[]; questions: PendingQuestion[] }> {
  const api = await detectServerApi()
  if (api === "v2") {
    const [pRes, qRes] = await Promise.all([
      window.agentLink.api<{ data?: any[] }>({ target: "server", path: `/api/session/${sessionID}/permission`, directory }),
      window.agentLink.api<{ data?: any[] }>({ target: "server", path: `/api/session/${sessionID}/form`, directory }),
    ])
    const permissions: PendingPermission[] = (pRes.data?.data || []).map((p) => {
      permRegistry.set(p.id, { sessionID: p.sessionID || sessionID })
      return {
        id: String(p.id),
        sessionID: String(p.sessionID || sessionID),
        permission: String(p.action || p.permission || "tool"),
        patterns: Array.isArray(p.resources) ? p.resources : [],
        metadata: p.metadata,
      }
    })
    const questions: PendingQuestion[] = (qRes.data?.data || []).map((f) => {
      const fields: QuestionField[] = (f.fields || []).map((fld: any) => ({
        key: fld.key,
        header: fld.title || f.title || fld.key || "Question",
        question: fld.description || fld.title || "",
        options: (fld.options || []).map((o: any) => ({
          label: o.label || o.value,
          value: o.value,
          description: o.description,
        })),
        multiple: fld.type === "multiselect",
        custom: fld.custom !== false,
      }))
      formRegistry.set(f.id, { sessionID: f.sessionID || sessionID, fields })
      return { id: String(f.id), sessionID: String(f.sessionID || sessionID), questions: fields }
    })
    return { permissions, questions }
  }

  const [pRes, qRes] = await Promise.all([
    window.agentLink.api<any[]>({ target: "server", path: "/permission", directory }),
    window.agentLink.api<any[]>({ target: "server", path: "/question", directory }),
  ])
  const permissions: PendingPermission[] = (Array.isArray(pRes.data) ? pRes.data : [])
    .filter((p) => p?.sessionID === sessionID)
    .map((p) => ({
      id: String(p.id),
      sessionID: String(p.sessionID),
      permission: String(p.permission || p.tool || p.title || "tool"),
      patterns: Array.isArray(p.patterns) ? p.patterns : p.pattern ? [String(p.pattern)] : [],
      metadata: p.metadata || (p.input ? { input: p.input } : undefined),
    }))

  const questions: PendingQuestion[] = (Array.isArray(qRes.data) ? qRes.data : [])
    .filter((q) => q?.sessionID === sessionID)
    .map((q) => ({
      id: String(q.id),
      sessionID: String(q.sessionID),
      questions: Array.isArray(q.questions) ? q.questions : [],
    }))

  return { permissions, questions }
}

export async function replyPermission(
  requestID: string,
  reply: "once" | "always" | "reject",
  sessionID?: string,
  directory?: string,
): Promise<void> {
  const api = await detectServerApi()
  if (api === "v2") {
    const sid = sessionID || permRegistry.get(requestID)?.sessionID
    if (!sid) throw new Error("Missing sessionID for permission reply")
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sid}/permission/${requestID}/reply`,
      method: "POST",
      body: { decision: reply },
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    return
  }
  const res = await window.agentLink.api({
    target: "server",
    path: `/permission/${requestID}/reply`,
    method: "POST",
    body: { reply },
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function replyQuestion(
  requestID: string,
  answers: string[][],
  sessionID?: string,
  directory?: string,
): Promise<void> {
  const api = await detectServerApi()
  if (api === "v2") {
    const known = formRegistry.get(requestID)
    const sid = sessionID || known?.sessionID
    if (!sid) throw new Error("Missing sessionID for form reply")
    const answerObj: Record<string, unknown> = {}
    ;(known?.fields || []).forEach((fld, idx) => {
      const k = fld.key || `q${idx}`
      const selected = answers[idx] || []
      answerObj[k] = fld.multiple ? selected : selected[0] ?? ""
    })
    const res = await window.agentLink.api({
      target: "server",
      path: `/api/session/${sid}/form/${requestID}/reply`,
      method: "POST",
      body: { answer: answerObj },
      directory,
    })
    if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
    return
  }
  const res = await window.agentLink.api({
    target: "server",
    path: `/question/${requestID}/reply`,
    method: "POST",
    body: { answers },
    directory,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function rejectQuestion(requestID: string, sessionID?: string, directory?: string): Promise<void> {
  const api = await detectServerApi()
  if (api === "v2") {
    const sid = sessionID || formRegistry.get(requestID)?.sessionID
    if (!sid) return
    await window.agentLink.api({
      target: "server",
      path: `/api/session/${sid}/form/${requestID}`,
      method: "DELETE",
      directory,
    })
    return
  }
  await window.agentLink.api({
    target: "server",
    path: `/question/${requestID}/reject`,
    method: "POST",
    directory,
  })
}

export function createOpenCodeEventTranslator() {
  const textBuf = new Map<string, string>()
  const reasonBuf = new Map<string, string>()
  const toolBuf = new Map<string, { name: string; input: string }>()

  return (rawJson: string): NormalizedSseEvent[] => {
    let parsed: any
    try {
      parsed = JSON.parse(rawJson)
    } catch {
      return []
    }
    const payload = parsed?.payload || parsed
    if (payload && typeof payload.type === "string" && payload.properties && typeof payload.properties === "object") {
      return [{ type: payload.type, properties: payload.properties }]
    }

    const type = String(parsed?.type || "")
    const d = parsed?.data || {}
    const sid = d.sessionID as string | undefined

    switch (type) {
      case "session.execution.started":
        return sid ? [{ type: "session.status", properties: { sessionID: sid, status: { type: "busy" } } }] : []
      case "session.execution.succeeded":
      case "session.execution.interrupted":
        return sid ? [{ type: "session.status", properties: { sessionID: sid, status: { type: "idle" } } }] : []
      case "session.execution.failed":
        return sid
          ? [
              { type: "session.error", properties: { sessionID: sid, error: { message: d.error?.message || "Execution failed" } } },
              { type: "session.status", properties: { sessionID: sid, status: { type: "idle" } } },
            ]
          : []
      case "session.step.started":
        return sid && d.assistantMessageID
          ? [
              {
                type: "message.updated",
                properties: {
                  info: {
                    id: d.assistantMessageID,
                    sessionID: sid,
                    role: "assistant",
                    time: { created: d.started || Date.now() },
                    agent: d.agent,
                    modelID: d.model?.id,
                    providerID: d.model?.providerID,
                  },
                },
              },
            ]
          : []
      case "session.step.ended":
        return d.assistantMessageID
          ? [
              {
                type: "message.updated",
                properties: {
                  info: {
                    id: d.assistantMessageID,
                    sessionID: sid || "",
                    role: "assistant",
                    time: { created: Date.now(), completed: Date.now() },
                    cost: typeof d.cost === "number" ? d.cost : undefined,
                    tokens: d.tokens,
                  },
                },
              },
            ]
          : []
      case "session.text.started":
      case "session.text.delta":
      case "session.text.ended": {
        if (!sid || !d.assistantMessageID) return []
        const key = `${d.assistantMessageID}|${d.ordinal ?? 0}`
        const chunk = type === "session.text.delta" ? String(d.delta ?? "") : String(d.text ?? "")
        const nextText = type === "session.text.ended" && d.text !== undefined ? String(d.text) : (textBuf.get(key) ?? "") + chunk
        textBuf.set(key, nextText)
        return [
          {
            type: "message.part.updated",
            properties: { part: { id: `text-${key}`, sessionID: sid, messageID: d.assistantMessageID, type: "text", text: nextText } },
          },
        ]
      }
      case "session.reasoning.started":
      case "session.reasoning.delta":
      case "session.reasoning.ended": {
        if (!sid || !d.assistantMessageID) return []
        const key = `${d.assistantMessageID}|${d.ordinal ?? 0}`
        const chunk = type === "session.reasoning.delta" ? String(d.delta ?? "") : String(d.text ?? "")
        const nextText =
          type === "session.reasoning.ended" && d.text !== undefined ? String(d.text) : (reasonBuf.get(key) ?? "") + chunk
        reasonBuf.set(key, nextText)
        return [
          {
            type: "message.part.updated",
            properties: {
              part: { id: `reasoning-${key}`, sessionID: sid, messageID: d.assistantMessageID, type: "reasoning", text: nextText },
            },
          },
        ]
      }
      case "session.tool.input.started":
      case "session.tool.input.delta":
      case "session.tool.input.ended":
      case "session.tool.called":
      case "session.tool.progress":
      case "session.tool.success":
      case "session.tool.failed": {
        if (!sid || !d.id || !d.assistantMessageID) return []
        const cur = toolBuf.get(d.id) || { name: d.name || "tool", input: "" }
        if (d.name) cur.name = d.name
        if (type === "session.tool.input.delta") cur.input += String(d.delta ?? "")
        if (type === "session.tool.input.ended" && d.text !== undefined) cur.input = String(d.text)
        toolBuf.set(d.id, cur)
        let parsedInput: unknown = d.input
        if (parsedInput === undefined && cur.input) {
          try {
            parsedInput = JSON.parse(cur.input)
          } catch {
            parsedInput = cur.input
          }
        }
        const outText = Array.isArray(d.content)
          ? d.content.map((c: any) => c?.text || "").filter(Boolean).join("\n")
          : undefined
        const status = type === "session.tool.success" ? "completed" : type === "session.tool.failed" ? "error" : "running"
        return [
          {
            type: "message.part.updated",
            properties: {
              part: {
                id: `tool-${d.id}`,
                sessionID: sid,
                messageID: d.assistantMessageID,
                type: "tool",
                tool: cur.name,
                callID: d.id,
                state: {
                  status,
                  input: parsedInput,
                  output: outText,
                  title: typeof d.metadata?.title === "string" ? d.metadata.title : undefined,
                  error: d.error ? { message: String(d.error.message || JSON.stringify(d.error)) } : undefined,
                },
              },
            },
          },
        ]
      }
      case "permission.asked":
        if (d.id && sid) {
          permRegistry.set(d.id, { sessionID: sid })
          return [
            {
              type: "permission.asked",
              properties: { id: d.id, sessionID: sid, permission: d.action || "tool", patterns: d.resources || [], metadata: d.metadata },
            },
          ]
        }
        return []
      case "permission.replied":
      case "permission.rejected":
        return d.id ? [{ type: "permission.replied", properties: { requestID: d.id, sessionID: sid } }] : []
      case "form.created": {
        const f = d.form ?? d
        if (!f?.id || !f?.sessionID) return []
        const fields: QuestionField[] = (f.fields || []).map((fld: any) => ({
          key: fld.key,
          header: fld.title || f.title || fld.key || "Question",
          question: fld.description || fld.title || "",
          options: (fld.options || []).map((o: any) => ({ label: o.label || o.value, value: o.value, description: o.description })),
          multiple: fld.type === "multiselect",
          custom: fld.custom !== false,
        }))
        formRegistry.set(f.id, { sessionID: f.sessionID, fields })
        return [{ type: "question.asked", properties: { id: f.id, sessionID: f.sessionID, questions: fields } }]
      }
      case "form.replied":
      case "form.cancelled":
        return d.id ? [{ type: "question.replied", properties: { requestID: d.id, sessionID: sid } }] : []
      case "session.created":
      case "session.updated":
      case "session.renamed":
        return d.id ? [{ type: type === "session.created" ? "session.created" : "session.updated", properties: { info: normalizeV2Session(d) } }] : []
      default:
        return []
    }
  }
}

export function subscribeOpenCodeEvents(
  directory: string | undefined,
  onEvent: (ev: NormalizedSseEvent) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  let active = true
  let unsub: (() => void) | null = null
  const translate = createOpenCodeEventTranslator()

  const openStream = (path: string, fallbackPath?: string) => {
    if (!active) return
    unsub?.()
    let opened = false
    unsub = window.agentLink.subscribeSse({ target: "server", path, directory }, (msg: SseEventMessage) => {
      if (!active) return
      if (msg.type === "open") {
        opened = true
        onStatus(true)
      } else if (msg.type === "event" && msg.data) {
        for (const ev of translate(msg.data)) {
          onEvent(ev)
        }
      } else if (msg.type === "error" || msg.type === "close") {
        onStatus(false)
        if (!opened && fallbackPath) {
          openStream(fallbackPath)
        }
      }
    })
  }

  void detectServerApi()
    .then((api) => {
      if (!active) return
      if (api === "v2") {
        openStream("/api/event")
      } else {
        openStream("/event", "/global/event")
      }
    })
    .catch(() => {
      if (active) openStream("/event", "/global/event")
    })

  return () => {
    active = false
    unsub?.()
    unsub = null
  }
}

// --- Launcher Helpers (ACP, Git, Hardware, LLM) ---

export async function fetchAcpAgents(): Promise<{ agents: AcpAgentInfo[]; running: AcpRunningAgent[] }> {
  const res = await window.agentLink.api<{ agents?: AcpAgentInfo[]; running?: AcpRunningAgent[] }>({
    target: "launcher",
    path: "/acp/agents",
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
  return { agents: res.data?.agents ?? [], running: res.data?.running ?? [] }
}

export async function startAcpAgent(agent: string, cwd?: string): Promise<{ id: string; name: string; cwd: string }> {
  const res = await window.agentLink.api<{ id: string; name: string; cwd: string }>({
    target: "launcher",
    path: "/acp/start",
    method: "POST",
    body: { agent, ...(cwd ? { cwd } : {}) },
    timeoutMs: 30_000,
  })
  if (!res.ok || !res.data) throw new Error(res.error || `HTTP ${res.status}`)
  return res.data
}

export async function stopAcpAgent(id: string): Promise<void> {
  const res = await window.agentLink.api({
    target: "launcher",
    path: `/acp/${encodeURIComponent(id)}/stop`,
    method: "POST",
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function sendAcpMessage(id: string, msg: unknown): Promise<void> {
  const res = await window.agentLink.api({
    target: "launcher",
    path: `/acp/${encodeURIComponent(id)}/send`,
    method: "POST",
    body: msg,
  })
  if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`)
}

export async function fetchHostHardware(): Promise<HostHardware> {
  const res = await window.agentLink.api<HostHardware>({
    target: "launcher",
    path: "/hardware",
    timeoutMs: 8000,
  })
  if (!res.ok || !res.data) throw new Error(res.error || `HTTP ${res.status}`)
  return res.data
}

export async function fetchLocalLlm(): Promise<LocalLlmStatus> {
  const res = await window.agentLink.api<LocalLlmStatus>({
    target: "launcher",
    path: "/llm",
    timeoutMs: 8000,
  })
  if (!res.ok || !res.data) return { available: false }
  return res.data
}

export async function triggerLocalLlm(action: "load" | "unload", model: string): Promise<void> {
  const res = await window.agentLink.api<{ ok?: boolean; error?: string }>({
    target: "launcher",
    path: `/llm/${action}`,
    method: "POST",
    body: { model },
    timeoutMs: 120_000,
  })
  if (!res.ok || res.data?.ok === false) {
    throw new Error(res.data?.error || res.error || `HTTP ${res.status}`)
  }
}

export async function fetchGitInventory(cwd: string): Promise<GitInventoryResponse> {
  const res = await window.agentLink.api<GitInventoryResponse>({
    target: "launcher",
    path: "/git/inventory",
    query: { cwd },
    timeoutMs: 12_000,
  })
  if (!res.ok || !res.data) throw new Error((res.data as any)?.error || res.error || `HTTP ${res.status}`)
  return res.data
}

export async function runGitAction<T = Record<string, unknown>>(cwd: string, body: Record<string, unknown>): Promise<T> {
  const res = await window.agentLink.api<T & { error?: string }>({
    target: "launcher",
    path: "/git/action",
    method: "POST",
    query: { cwd },
    body,
    timeoutMs: 15_000,
  })
  if (!res.ok || !res.data) throw new Error((res.data as any)?.error || res.error || `HTTP ${res.status}`)
  return res.data
}

export async function readGitFile(cwd: string, file: string): Promise<{ text: string; revision: string }> {
  const res = await window.agentLink.api<{ text: string; revision: string; error?: string }>({
    target: "launcher",
    path: "/git/file",
    method: "GET",
    query: { cwd, file },
  })
  if (!res.ok || !res.data) throw new Error(res.data?.error || res.error || `HTTP ${res.status}`)
  return { text: res.data.text, revision: res.data.revision }
}

export async function writeGitFile(
  cwd: string,
  file: string,
  text: string,
  revision: string,
): Promise<{ revision: string }> {
  const res = await window.agentLink.api<{ revision: string; error?: string }>({
    target: "launcher",
    path: "/git/file",
    method: "PUT",
    query: { cwd, file },
    body: { text, revision },
  })
  if (!res.ok || !res.data) throw new Error(res.data?.error || res.error || `HTTP ${res.status}`)
  return { revision: res.data.revision }
}
