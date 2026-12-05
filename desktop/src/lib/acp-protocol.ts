export const PROTOCOL_VERSION = 1
const AUTH_REQUIRED = -32000
const METHOD_NOT_FOUND = -32601

export type RpcId = number | string
export interface RpcMessage {
  jsonrpc?: "2.0"
  id?: RpcId | null
  method?: string
  params?: any
  result?: any
  error?: { code?: number; message?: string; data?: unknown }
}

export type StreamEvent =
  | { kind: "out" | "sent"; seq: number; msg: RpcMessage }
  | { kind: "live"; seq?: number }
  | { kind: "gap"; seq?: number }
  | { kind: "exit"; seq?: number; code: number | null; stderr: string }

export type ToolKind =
  | "read"
  | "edit"
  | "delete"
  | "move"
  | "search"
  | "execute"
  | "think"
  | "fetch"
  | "switch_mode"
  | "other"

export type ToolStatus = "pending" | "in_progress" | "completed" | "failed"

export type ToolContent =
  | { kind: "text"; text: string }
  | { kind: "diff"; path: string; oldText: string | null; newText: string }
  | { kind: "terminal"; terminalId: string }

export interface ToolCall {
  id: string
  title: string
  kind: ToolKind
  status: ToolStatus
  content: ToolContent[]
  locations: { path: string; line?: number }[]
}

export interface PlanEntry {
  content: string
  priority: string
  status: "pending" | "in_progress" | "completed"
}

export interface PermissionOption {
  optionId: string
  name: string
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always"
}

export interface AcpPermissionRequest {
  requestId: RpcId
  toolCallId: string
  title: string
  options: PermissionOption[]
}

export type AcpChatItem =
  | { id: string; type: "user"; text: string; images: number }
  | { id: string; type: "agent"; text: string }
  | { id: string; type: "thought"; text: string }
  | { id: string; type: "tool"; call: ToolCall }
  | { id: string; type: "plan"; entries: PlanEntry[] }
  | { id: string; type: "notice"; text: string; tone: "info" | "error"; params?: Record<string, string> }

export interface AgentMode {
  id: string
  name: string
  description: string
}

export type Handshake =
  | "none"
  | "initializing"
  | "initialized"
  | "creating"
  | "auth-required"
  | "authenticating"
  | "done"
  | "failed"

export interface AcpState {
  replaying: boolean
  streamGap?: boolean
  handshake: Handshake
  agentName: string
  agentVersion: string
  imagesAllowed: boolean
  loadSession?: boolean
  authMethods: { id: string; name: string; type: string }[]
  sessionId: string | null
  modelName: string
  modelConfig: { id: string; current: string; options: { value: string; name: string }[] } | null
  items: AcpChatItem[]
  busy: boolean
  pendingPermissions: AcpPermissionRequest[]
  commands: { name: string; description: string }[]
  modes: AgentMode[]
  modeId: string
  safeSwitch: { toId: string } | null
  usage: { used: number; size: number } | null
  error: string | null
  exit: { code: number | null; stderr: string } | null
  lastSeq: number
  requests: Record<string, string>
  nextId: number
  itemCounter: number
}

export const initialAcpState: AcpState = {
  replaying: true,
  handshake: "none",
  agentName: "",
  agentVersion: "",
  imagesAllowed: false,
  authMethods: [],
  sessionId: null,
  modelName: "",
  modelConfig: null,
  items: [],
  busy: false,
  pendingPermissions: [],
  commands: [],
  modes: [],
  modeId: "",
  safeSwitch: null,
  usage: null,
  error: null,
  exit: null,
  lastSeq: 0,
  requests: {},
  nextId: 1,
  itemCounter: 0,
}

const isObject = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x)
const str = (x: unknown): string => (typeof x === "string" ? x : "")

export function blockText(block: unknown): string {
  if (!isObject(block)) return ""
  if (block.type === "text") return str(block.text)
  if (block.type === "resource_link") return `[${str(block.name) || str(block.uri)}](${str(block.uri)})`
  if (block.type === "resource" && isObject(block.resource)) return str(block.resource.text) || str(block.resource.uri)
  if (block.type === "image") return "[image]"
  return ""
}

function toolContent(raw: unknown): ToolContent[] {
  if (!Array.isArray(raw)) return []
  const out: ToolContent[] = []
  for (const c of raw) {
    if (!isObject(c)) continue
    if (c.type === "content") {
      const text = blockText(c.content)
      if (text) out.push({ kind: "text", text })
    } else if (c.type === "diff") {
      out.push({
        kind: "diff",
        path: str(c.path),
        oldText: typeof c.oldText === "string" ? c.oldText : null,
        newText: str(c.newText),
      })
    } else if (c.type === "terminal") {
      out.push({ kind: "terminal", terminalId: str(c.terminalId) })
    }
  }
  return out
}

function locations(raw: unknown): { path: string; line?: number }[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((l) => isObject(l) && typeof l.path === "string")
    .map((l) => ({ path: l.path as string, ...(Number.isInteger(l.line) ? { line: l.line as number } : {}) }))
}

const KINDS = new Set(["read", "edit", "delete", "move", "search", "execute", "think", "fetch", "switch_mode", "other"])
const STATUSES = new Set(["pending", "in_progress", "completed", "failed"])
const kindOf = (x: unknown, fallback: ToolKind): ToolKind => (typeof x === "string" && KINDS.has(x) ? (x as ToolKind) : fallback)
const statusOf = (x: unknown, fallback: ToolStatus): ToolStatus =>
  typeof x === "string" && STATUSES.has(x) ? (x as ToolStatus) : fallback

function withItem(state: AcpState, make: (id: string) => AcpChatItem): AcpState {
  const id = `i${state.itemCounter + 1}`
  return { ...state, itemCounter: state.itemCounter + 1, items: [...state.items, make(id)] }
}

function appendText(state: AcpState, type: "agent" | "thought" | "user", text: string, images = 0): AcpState {
  if (!text && !images) return state
  const last = state.items[state.items.length - 1]
  if (last && last.type === type) {
    const added = last.type === "user" ? { ...last, text: last.text + text, images: last.images + images } : { ...last, text: last.text + text }
    return { ...state, items: [...state.items.slice(0, -1), added] }
  }
  return withItem(state, (id) => type === "user" ? ({ id, type, text, images }) : ({ id, type, text }))
}

function upsertTool(state: AcpState, update: Record<string, any>, isNew: boolean): AcpState {
  const callId = str(update.toolCallId)
  if (!callId) return state
  const at = state.items.findIndex((i) => i.type === "tool" && i.call.id === callId)
  if (at < 0) {
    const call: ToolCall = {
      id: callId,
      title: str(update.title) || str(update.name) || "...",
      kind: kindOf(update.kind, "other"),
      status: statusOf(update.status, isNew ? "pending" : "in_progress"),
      content: toolContent(update.content),
      locations: locations(update.locations),
    }
    return withItem(state, (id) => ({ id, type: "tool", call }))
  }
  const item = state.items[at] as Extract<AcpChatItem, { type: "tool" }>
  const call: ToolCall = {
    ...item.call,
    title: str(update.title) || item.call.title,
    kind: kindOf(update.kind, item.call.kind),
    status: statusOf(update.status, item.call.status),
    content: Array.isArray(update.content) ? toolContent(update.content) : item.call.content,
    locations: Array.isArray(update.locations) ? locations(update.locations) : item.call.locations,
  }
  return { ...state, items: state.items.map((i, n) => (n === at ? { ...item, call } : i)) }
}

function notice(state: AcpState, text: string, tone: "info" | "error", params?: Record<string, string>): AcpState {
  return withItem(state, (id) => ({ id, type: "notice", text, tone, ...(params ? { params } : {}) }))
}

const RISKY_MODES = new Set(["bypasspermissions", "yolo", "full-access", "dontask"])
const SAFE_MODES = ["default", "approve", "smart_approve", "read-only", "on-request"]

function modesFrom(raw: unknown): { modes: AgentMode[]; modeId: string } {
  if (!isObject(raw)) return { modes: [], modeId: "" }
  const modes = (Array.isArray(raw.availableModes) ? raw.availableModes : [])
    .filter(isObject)
    .map((m) => ({ id: str(m.id), name: str(m.name) || str(m.id), description: str(m.description) }))
    .filter((m) => m.id)
  return { modes, modeId: str(raw.currentModeId) }
}

function modelFrom(configOptions: unknown): Pick<AcpState, "modelConfig" | "modelName"> {
  if (!Array.isArray(configOptions)) return { modelConfig: null, modelName: "" }
  const model = configOptions.find((o) => isObject(o) && (o.category === "model" || o.id === "model"))
  if (!isObject(model)) return { modelConfig: null, modelName: "" }
  const raw = Array.isArray(model.options) ? model.options : []
  const options = raw
    .filter(isObject)
    .flatMap((item) => (Array.isArray(item.options) ? item.options.filter(isObject) : [item]))
    .map((item) => ({ value: str(item.value), name: str(item.name) || str(item.value) }))
    .filter((item) => item.value)
  const current = str(model.currentValue)
  const id = str(model.id)
  return {
    modelConfig: id && options.length ? { id, current, options } : null,
    modelName: options.find((item) => item.value === current)?.name || current,
  }
}

function errorText(error: RpcMessage["error"]): string {
  return str(error?.message) || `error ${error?.code ?? ""}`.trim()
}

export const PREFACE_META = "agentlink/preface"

function onResponse(state: AcpState, msg: RpcMessage): AcpState {
  const key = String(msg.id)
  const method = state.requests[key]
  if (!method) return state
  const { [key]: _done, ...requests } = state.requests
  let next: AcpState = { ...state, requests }
  const failed = !!msg.error
  if (method === "initialize") {
    if (failed) return { ...next, handshake: "failed", error: errorText(msg.error) }
    const r = isObject(msg.result) ? msg.result : {}
    return {
      ...next,
      handshake: "initialized",
      agentName: str(r.agentInfo?.name),
      agentVersion: str(r.agentInfo?.version),
      imagesAllowed: !!r.agentCapabilities?.promptCapabilities?.image,
      loadSession: r.agentCapabilities?.loadSession === true,
      authMethods: Array.isArray(r.authMethods)
        ? r.authMethods.filter(isObject).map((m) => ({ id: str(m.id), name: str(m.name), type: str(m.type) }))
        : [],
    }
  }
  if (method === "session/new" || method === "session/load") {
    if (msg.error?.code === AUTH_REQUIRED) return { ...next, handshake: "auth-required" }
    if (failed) return { ...next, handshake: "failed", error: errorText(msg.error) }
    const r = isObject(msg.result) ? msg.result : {}
    const { modes, modeId } = modesFrom(r.modes)
    const sessionId = method === "session/load" ? next.sessionId : str(r.sessionId) || null
    if (!sessionId) return { ...next, handshake: "failed", error: "Agent returned no session ID" }
    next = { ...next, handshake: "done", sessionId, ...modelFrom(r.configOptions), modes, modeId }
    const safe = RISKY_MODES.has(modeId.toLowerCase())
      ? SAFE_MODES.map((id) => modes.find((m) => m.id === id)).find(Boolean)
      : undefined
    if (!safe) return next
    const from = modes.find((m) => m.id === modeId)
    return notice({ ...next, safeSwitch: { toId: safe.id } }, `Switched mode ${from?.name ?? modeId} -> ${safe.name}`, "info")
  }
  if (method === "session/set_config_option") {
    if (failed) return notice(next, errorText(msg.error), "error")
    return Array.isArray(msg.result?.configOptions) ? { ...next, ...modelFrom(msg.result.configOptions) } : next
  }
  if (method === "session/set_mode") return failed ? notice(next, errorText(msg.error), "error") : next
  if (method === "authenticate") {
    return failed ? { ...next, handshake: "failed", error: errorText(msg.error) } : { ...next, handshake: "initialized" }
  }
  if (method === "session/prompt") {
    next = { ...next, busy: false, pendingPermissions: [] }
    if (failed) {
      const errMsg = errorText(msg.error)
      return notice({ ...next, error: errMsg }, errMsg, "error")
    }
    const stop = str(msg.result?.stopReason)
    if (stop === "error" || stop === "failed" || stop === "run.failed") {
      const errMsg = str(msg.result?.error?.message) || str(msg.result?.message) || `Run failed (${stop})`
      return notice({ ...next, error: errMsg }, errMsg, "error")
    }
    if (stop === "refusal" || stop === "max_tokens" || stop === "max_turn_requests") return notice(next, stop, "info")
    return next
  }
  return next
}

function onUpdate(state: AcpState, update: Record<string, any>): AcpState {
  switch (update.sessionUpdate) {
    case "user_message_chunk":
      // For active prompts we have the user's sent message already. session/load
      // history has no sent prompt locally and is replayed as ACP updates.
      return Object.values(state.requests).includes("session/load")
        ? appendText(state, "user", blockText(update.content), update.content?.type === "image" ? 1 : 0)
        : state
    case "agent_message_chunk":
      return appendText(state, "agent", blockText(update.content))
    case "agent_thought_chunk":
      return appendText(state, "thought", blockText(update.content))
    case "tool_call":
      return upsertTool(state, update, true)
    case "tool_call_update":
      return upsertTool(state, update, false)
    case "plan": {
      const entries: PlanEntry[] = (Array.isArray(update.entries) ? update.entries : [])
        .filter(isObject)
        .map((e) => ({
          content: str(e.content),
          priority: str(e.priority),
          status: e.status === "completed" || e.status === "in_progress" ? e.status : "pending",
        }))
      const lastUser = state.items.map((i) => i.type).lastIndexOf("user")
      const at = state.items.findIndex((i, n) => n > lastUser && i.type === "plan")
      if (at >= 0) return { ...state, items: state.items.map((i, n) => (n === at ? ({ ...i, entries } as AcpChatItem) : i)) }
      return withItem(state, (id) => ({ id, type: "plan", entries }))
    }
    case "config_option_update":
      return Array.isArray(update.configOptions) ? { ...state, ...modelFrom(update.configOptions) } : state
    case "current_mode_update":
      return typeof update.currentModeId === "string" ? { ...state, modeId: update.currentModeId } : state
    case "available_commands_update":
      return {
        ...state,
        commands: (Array.isArray(update.availableCommands) ? update.availableCommands : [])
          .filter(isObject)
          .map((c) => ({ name: str(c.name), description: str(c.description) })),
      }
    case "usage_update":
      return Number.isFinite(update.used) && Number.isFinite(update.size)
        ? { ...state, usage: { used: update.used, size: update.size } }
        : state
    case "run.failed":
    case "run_failed":
    case "error": {
      const errMsg =
        str(update.error?.message) ||
        str(update.message) ||
        str(update.reason) ||
        "Agent run failed"
      return notice({ ...state, busy: false, error: errMsg }, errMsg, "error")
    }
    default:
      return state
  }
}

function onAgentRequest(state: AcpState, msg: RpcMessage): AcpState {
  if (msg.method !== "session/request_permission" || msg.id === undefined || msg.id === null) return state
  const tool = isObject(msg.params?.toolCall) ? msg.params.toolCall : {}
  const rawOptions: any[] = Array.isArray(msg.params?.options) ? msg.params.options : []
  const options: PermissionOption[] = rawOptions.filter(isObject).map((o) => ({
    optionId: str(o.optionId),
    name: str(o.name),
    kind:
      o.kind === "allow_always" || o.kind === "reject_once" || o.kind === "reject_always"
        ? o.kind
        : "allow_once",
  }))
  const known = state.items.find((i) => i.type === "tool" && i.call.id === str(tool.toolCallId))
  const title = str(tool.title) || (known && known.type === "tool" ? known.call.title : "")
  const withTool = tool.toolCallId && !known ? upsertTool(state, tool, true) : state
  return {
    ...withTool,
    pendingPermissions: [
      ...withTool.pendingPermissions.filter((p) => p.requestId !== msg.id),
      { requestId: msg.id, toolCallId: str(tool.toolCallId), title, options },
    ],
  }
}

export function reduceAcp(state: AcpState, event: StreamEvent): AcpState {
  const seq = typeof event.seq === "number" ? Math.max(state.lastSeq, event.seq) : state.lastSeq
  let next: AcpState = { ...state, lastSeq: seq }
  switch (event.kind) {
    case "live":
      return { ...next, replaying: false }
    case "gap":
      return notice({ ...next, streamGap: true }, "Event stream gap detected", "info")
    case "exit":
      return { ...next, busy: false, pendingPermissions: [], exit: { code: event.code, stderr: event.stderr } }
    case "sent": {
      const msg = event.msg
      if (typeof msg.id === "number") next = { ...next, nextId: Math.max(next.nextId, msg.id + 1) }
      if (typeof msg.method === "string" && msg.id !== undefined && msg.id !== null) {
        next = { ...next, requests: { ...next.requests, [String(msg.id)]: msg.method } }
        if (msg.method === "initialize") next = { ...next, handshake: "initializing" }
        else if (msg.method === "session/new" || msg.method === "session/load") {
          next = {
            ...next,
            handshake: "creating",
            ...(msg.method === "session/load" ? { sessionId: str(msg.params?.sessionId) || null } : {}),
          }
        } else if (msg.method === "authenticate") next = { ...next, handshake: "authenticating" }
        else if (msg.method === "session/set_mode") {
          next = { ...next, safeSwitch: null, modeId: str(msg.params?.modeId) || next.modeId }
        } else if (msg.method === "session/prompt") {
          const blocks: unknown[] = Array.isArray(msg.params?.prompt) ? msg.params.prompt : []
          const isPreface = (b: unknown) => isObject(b) && isObject(b._meta) && b._meta[PREFACE_META] === true
          const text = blocks
            .map((b) => (isObject(b) && b.type === "text" && !isPreface(b) ? str(b.text) : ""))
            .join("")
          const images = blocks.filter((b) => isObject(b) && b.type === "image").length
          next = withItem({ ...next, busy: true, error: null }, (id) => ({ id, type: "user", text, images }))
        }
      } else if (msg.id !== undefined && msg.id !== null && !msg.method) {
        next = { ...next, pendingPermissions: next.pendingPermissions.filter((p) => p.requestId !== msg.id) }
      }
      return next
    }
    case "out": {
      const msg = event.msg
      if (typeof msg.method === "string") {
        if (msg.id !== undefined && msg.id !== null) return onAgentRequest(next, msg)
        if (msg.method === "run.failed" || msg.method === "session/error") {
          const errMsg =
            str(msg.params?.error?.message) ||
            str(msg.params?.message) ||
            str(msg.params?.reason) ||
            "Agent run failed"
          return notice({ ...next, busy: false, error: errMsg }, errMsg, "error")
        }
        if (msg.method === "session/update" && isObject(msg.params?.update)) {
          if (next.sessionId && typeof msg.params.sessionId === "string" && msg.params.sessionId !== next.sessionId) return next
          return onUpdate(next, msg.params.update)
        }
        return next
      }
      if (msg.id !== undefined && msg.id !== null) return onResponse(next, msg)
      return next
    }
  }
}

export function parseAcpSseMessage(eventName: string, data: string, id?: string): StreamEvent | null {
  const seqNum = id !== undefined && id !== "" ? Number(id) : undefined
  const validSeq = seqNum !== undefined && Number.isInteger(seqNum) ? seqNum : undefined
  if (eventName === "live") return { kind: "live" }
  if (eventName === "gap") return { kind: "gap" }
  let body: any
  try {
    body = data ? JSON.parse(data) : null
  } catch {
    return null
  }
  if (eventName === "exit") {
    return {
      kind: "exit",
      code: typeof body?.code === "number" ? body.code : null,
      stderr: typeof body?.stderr === "string" ? body.stderr : "",
    }
  }
  if (!body || typeof body !== "object") return null
  return {
    kind: eventName === "sent" ? "sent" : "out",
    seq: validSeq ?? 0,
    msg: body as RpcMessage,
  }
}

export const initializeRequest = (id: number, version = "0.27.3"): RpcMessage => ({
  jsonrpc: "2.0",
  id,
  method: "initialize",
  params: {
    protocolVersion: PROTOCOL_VERSION,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: "agentlink-desktop", title: "AgentLink Desktop", version },
  },
})

export const newSessionRequest = (id: number, cwd: string): RpcMessage => ({
  jsonrpc: "2.0",
  id,
  method: "session/new",
  params: { cwd, mcpServers: [] },
})

export const setModelRequest = (id: number, sessionId: string, configId: string, value: string): RpcMessage => ({
  jsonrpc: "2.0",
  id,
  method: "session/set_config_option",
  params: { sessionId, configId, value },
})

export const setModeRequest = (id: number, sessionId: string, modeId: string): RpcMessage => ({
  jsonrpc: "2.0",
  id,
  method: "session/set_mode",
  params: { sessionId, modeId },
})

export const authenticateRequest = (id: number, methodId: string): RpcMessage => ({
  jsonrpc: "2.0",
  id,
  method: "authenticate",
  params: { methodId },
})

export function promptRequest(id: number, sessionId: string, text: string): RpcMessage {
  return {
    jsonrpc: "2.0",
    id,
    method: "session/prompt",
    params: { sessionId, prompt: [{ type: "text", text }] },
  }
}

export const cancelNotification = (sessionId: string): RpcMessage => ({
  jsonrpc: "2.0",
  method: "session/cancel",
  params: { sessionId },
})

export const permissionResponse = (requestId: RpcId, optionId: string | null): RpcMessage => ({
  jsonrpc: "2.0",
  id: requestId,
  result: { outcome: optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId } },
})

export function unsupportedRequestReply(msg: RpcMessage): RpcMessage | null {
  if (typeof msg.method !== "string" || msg.id === undefined || msg.id === null) return null
  if (msg.method === "session/request_permission") return null
  return {
    jsonrpc: "2.0",
    id: msg.id,
    error: { code: METHOD_NOT_FOUND, message: `${msg.method} is not supported by this client` },
  }
}

export function nextHandshakeStep(state: AcpState, cwd: string, version = "0.27.3", resumeId?: string): RpcMessage | null {
  if (state.replaying || state.streamGap || state.exit) return null
  const id = state.nextId
  switch (state.handshake) {
    case "none":
      return initializeRequest(id, version)
    case "initialized":
      if (resumeId !== undefined) {
        return resumeId && state.loadSession
          ? { jsonrpc: "2.0", id, method: "session/load", params: { sessionId: resumeId, cwd, mcpServers: [] } }
          : null
      }
      return newSessionRequest(id, cwd)
    case "auth-required": {
      const method = state.authMethods.find((m) => m.type !== "terminal" && m.id)
      return method ? authenticateRequest(id, method.id) : null
    }
    case "done":
      return state.safeSwitch && state.sessionId ? setModeRequest(id, state.sessionId, state.safeSwitch.toId) : null
    default:
      return null
  }
}
