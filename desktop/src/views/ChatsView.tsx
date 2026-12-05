import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Brain,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Coins,
  Download,
  FileDiff,
  Folder,
  GitFork,
  GitMerge,
  HelpCircle,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wifi,
  WifiOff,
  Wrench,
  X,
} from "lucide-react"
import type { AutoApproveConfig } from "../../shared/ipc-types"
import { t, type Lang } from "../i18n"
import { DesktopModelPicker } from "../components/DesktopModelPicker"
import { MarkdownView } from "../components/MarkdownView"
import { SessionDiffPanel } from "../components/SessionDiffPanel"
import type { AttentionSessionItem } from "../components/AttentionBar"
import { buildMergePrompt } from "../lib/session-merge"
import { preparePcModel, PcStartCancelled, pcText, isLlamaModel, getPcStartMode, type ModelSelection } from "../lib/pc-runtime"
import {
  abortSession,
  createSession,
  deleteSession,
  fetchGitInventory,
  findFiles,
  getSessionMessages,
  listAgents,
  listCommands,
  listModels,
  listPendingForSession,
  listSessions,
  rejectQuestion,
  renameSession,
  replyPermission,
  replyQuestion,
  revertSession,
  runGitAction,
  sendCommand,
  sendSessionPrompt,
  subscribeOpenCodeEvents,
  summarizeSession,
  unrevertSession,
  type MessagePart,
  type MessageWithParts,
  type ModelItem,
  type OpenCodeAgent,
  type PendingPermission,
  type PendingQuestion,
  type PromptAttachment,
  type SessionInfo,
  type SlashCommand,
} from "../lib/opencode-client"

interface ChatsViewProps {
  lang: Lang
  workspaceDir: string
  serverOnline: boolean
  sidebarVisible: boolean
  autoApprove: AutoApproveConfig
  onSaveAutoApprove: (patch: Partial<AutoApproveConfig>) => void
  compactChatMode: boolean
  onToggleCompactChatMode: () => void
  terminalLinesRef: React.RefObject<string[]>
  focusSessionRequest?: { sessionId: string; seq: number } | null
  newChatTrigger?: number
  consumeNewChat: (sequence: number) => boolean
  onOpenConnection?: () => void
  agentSelectRequest?: { agent: string; seq: number } | null
  commandRunRequest?: { command: string; seq: number } | null
  insertPromptRequest?: { text: string; seq: number } | null
  onSessionsSync?: (sessions: SessionInfo[]) => void
  onAgentsSync?: (agents: OpenCodeAgent[]) => void
  onCommandsSync?: (commands: SlashCommand[]) => void
  onAttentionSync?: (items: AttentionSessionItem[]) => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

interface QueuedPrompt {
  id: string
  text: string
  attachments: PromptAttachment[]
  model: ModelSelection | null
}

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const SAFE_CMD_PREFIXES = [
  "git status",
  "git diff",
  "git log",
  "git branch",
  "ls",
  "dir",
  "pwd",
  "npm test",
  "npm run typecheck",
  "npx tsc",
  "node --test",
  "pytest",
  "rg ",
]

function matchesAutoApprove(perm: PendingPermission, cfg: AutoApproveConfig): boolean {
  const name = perm.permission.toLowerCase()
  if (cfg.read && /(read|glob|grep|list|search|find|view|ls)/.test(name)) return true
  if (cfg.edit && /(edit|write|patch|create|file)/.test(name)) return true
  if (cfg.safeCommands && /(bash|shell|exec|command|terminal)/.test(name)) {
    const patterns = perm.patterns.length > 0 ? perm.patterns : []
    if (patterns.length === 0) return false
    return patterns.every((cmd) => {
      const c = cmd.trim().toLowerCase()
      if (/[;&|><`$]/.test(c)) return false
      return SAFE_CMD_PREFIXES.some((prefix) => c === prefix.trim() || c.startsWith(prefix))
    })
  }
  return false
}

function formatJsonPreview(value: unknown): string {
  if (value === undefined || value === null) return ""
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function formatTime(ms?: number): string {
  if (!ms) return ""
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

function folderLabel(dir: string | undefined, fallback: string): string {
  if (!dir) return fallback
  const parts = dir.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] || dir
}

function readFileAsDataUrl(file: File): Promise<PromptAttachment | null> {
  return new Promise((resolve) => {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      resolve(null)
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve({
          name: file.name || `paste-${Date.now()}.png`,
          mime: file.type || "application/octet-stream",
          dataUrl: reader.result,
          size: file.size,
        })
      } else {
        resolve(null)
      }
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

function buildSessionMarkdown(session: SessionInfo | null, messages: MessageWithParts[]): string {
  const title = session?.title?.trim() || "AgentLink Session"
  const lines: string[] = [
    `# ${title}`,
    "",
    session?.directory ? `- **Directory:** \`${session.directory}\`` : "",
    `- **Exported:** ${new Date().toISOString()}`,
    "",
    "---",
    "",
  ].filter((l, i) => i !== 2 || l !== "")

  for (const m of messages) {
    const role = m.info.role === "user" ? "## User" : "## Assistant"
    lines.push(role, "")
    for (const p of m.parts) {
      if (p.type === "text" && p.text) {
        lines.push(p.text, "")
      } else if (p.type === "tool" && p.tool) {
        lines.push(`> Tool \`${p.tool}\` (${p.state?.status || "unknown"})`, "")
      }
    }
  }
  return lines.join("\n")
}

const SMART_CONTEXTS = [
  { key: "@diff", descRu: "Текущий Git diff репозитория", descEn: "Current Git diff" },
  { key: "@status", descRu: "Git status и ветка", descEn: "Git status & branch" },
  { key: "@terminal", descRu: "Последние ~80 строк терминала", descEn: "Last ~80 terminal lines" },
  { key: "@url", descRu: "Загрузить текст http(s) страницы", descEn: "Fetch http(s) page text" },
] as const

const CollapsiblePart: React.FC<{ part: MessagePart; lang: Lang }> = ({ part, lang }) => {
  const [open, setOpen] = useState(false)

  if (part.type === "reasoning") {
    if (!part.text?.trim()) return null
    return (
      <div className="collapsible">
        <button type="button" className="collapsible-head" onClick={() => setOpen((v) => !v)}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <Brain size={14} color="var(--magenta)" />
            <span>{t(lang, "thinking")}</span>
          </span>
          <span className="badge">{part.text.length} ch</span>
        </button>
        {open && (
          <div className="collapsible-body">
            <pre className="mono-pre" style={{ color: "var(--muted)" }}>
              {part.text}
            </pre>
          </div>
        )}
      </div>
    )
  }

  if (part.type === "tool") {
    const status = part.state?.status || "pending"
    const badgeClass =
      status === "completed"
        ? "badge-green"
        : status === "error"
          ? "badge-red"
          : status === "running"
            ? "badge-cyan"
            : "badge-amber"
    return (
      <div className="collapsible">
        <button type="button" className="collapsible-head" onClick={() => setOpen((v) => !v)}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <Wrench size={14} color="var(--cyan)" />
            <strong style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>
              {part.tool || t(lang, "toolCall")}
            </strong>
            {part.state?.title && (
              <span style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                — {part.state.title}
              </span>
            )}
          </span>
          <span className={`badge ${badgeClass}`}>{status}</span>
        </button>
        {open && (
          <div className="collapsible-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {part.state?.input !== undefined && (
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>{t(lang, "toolInput")}</div>
                <pre className="mono-pre">{formatJsonPreview(part.state.input)}</pre>
              </div>
            )}
            {part.state?.output !== undefined && (
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 4 }}>{t(lang, "toolOutput")}</div>
                <pre className="mono-pre">{formatJsonPreview(part.state.output)}</pre>
              </div>
            )}
            {part.state?.error?.message && (
              <div>
                <div style={{ fontSize: 11, color: "var(--red)", marginBottom: 4 }}>{t(lang, "toolError")}</div>
                <pre className="mono-pre" style={{ color: "var(--red)" }}>
                  {part.state.error.message}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return null
}

const CompactPartsGroup: React.FC<{ parts: MessagePart[]; lang: Lang }> = ({ parts, lang }) => {
  const [expanded, setExpanded] = useState(false)
  if (parts.length === 0) return null
  return (
    <div style={{ margin: "6px 0" }}>
      <button
        type="button"
        className="btn btn-sm btn-ghost"
        style={{
          padding: "3px 9px",
          fontSize: 11.5,
          border: "1px solid var(--border)",
          background: "var(--surface2)",
          color: "var(--muted)",
        }}
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>
          {expanded
            ? t(lang, "compactSummaryHide", { count: parts.length })
            : t(lang, "compactSummaryPill", { count: parts.length })}
        </span>
      </button>
      {expanded && (
        <div style={{ marginTop: 4 }}>
          {parts.map((p) => (
            <CollapsiblePart key={p.id} part={p} lang={lang} />
          ))}
        </div>
      )}
    </div>
  )
}

const QuestionCard: React.FC<{
  question: PendingQuestion
  lang: Lang
  onReply: (id: string, answers: string[][]) => Promise<void>
  onReject: (id: string) => Promise<void>
}> = ({ question, lang, onReply, onReject }) => {
  const [selected, setSelected] = useState<Record<number, string[]>>({})
  const [custom, setCustom] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)

  const toggleOption = (qIdx: number, val: string, multiple?: boolean) => {
    setSelected((prev) => {
      const cur = prev[qIdx] || []
      if (multiple) {
        return { ...prev, [qIdx]: cur.includes(val) ? cur.filter((x) => x !== val) : [...cur, val] }
      }
      return { ...prev, [qIdx]: [val] }
    })
  }

  const handleSubmit = async () => {
    setBusy(true)
    try {
      const answers = question.questions.map((q, idx) => {
        const picks = [...(selected[idx] || [])]
        const text = (custom[idx] || "").trim()
        if (text) picks.push(text)
        return picks.length > 0 ? picks : [q.options[0]?.value || q.options[0]?.label || ""]
      })
      await onReply(question.id, answers)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="prompt-card question">
      <div className="prompt-card-title">
        <HelpCircle size={16} color="var(--cyan)" />
        <span>{t(lang, "questionTitle")}</span>
      </div>
      {question.questions.map((field, idx) => (
        <div key={idx} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{field.header}</div>
          {field.question && (
            <div style={{ fontSize: 12.5 }}>
              <MarkdownView
                text={field.question}
                copyLabel={t(lang, "copyCode")}
                copiedLabel={t(lang, "copied")}
              />
            </div>
          )}
          {field.options.length > 0 && (
            <div className="prompt-actions">
              {field.options.map((opt) => {
                const val = opt.value || opt.label
                const active = (selected[idx] || []).includes(val)
                return (
                  <button
                    key={val}
                    type="button"
                    className={`btn btn-sm ${active ? "btn-primary" : ""}`}
                    onClick={() => toggleOption(idx, val, field.multiple)}
                    title={opt.description}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          )}
          {field.custom !== false && (
            <input
              className="input"
              placeholder={t(lang, "customAnswerPlaceholder")}
              value={custom[idx] || ""}
              onChange={(e) => setCustom((prev) => ({ ...prev, [idx]: e.target.value }))}
            />
          )}
        </div>
      ))}
      <div className="prompt-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={handleSubmit}>
          {t(lang, "submitAnswer")}
        </button>
        <button
          type="button"
          className="btn btn-danger btn-sm"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void onReject(question.id).finally(() => setBusy(false))
          }}
        >
          {t(lang, "rejectQuestion")}
        </button>
      </div>
    </div>
  )
}

export const ChatsView: React.FC<ChatsViewProps> = ({
  lang,
  workspaceDir,
  serverOnline,
  sidebarVisible,
  autoApprove,
  onSaveAutoApprove,
  compactChatMode,
  onToggleCompactChatMode,
  terminalLinesRef,
  focusSessionRequest,
  newChatTrigger,
  consumeNewChat,
  onOpenConnection,
  agentSelectRequest,
  commandRunRequest,
  insertPromptRequest,
  onSessionsSync,
  onAgentsSync,
  onCommandsSync,
  onAttentionSync,
  onNotify,
}) => {
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [search, setSearch] = useState("")
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set())
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<MessageWithParts[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [hasMoreMessages, setHasMoreMessages] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [worktreeModalOpen, setWorktreeModalOpen] = useState(false)
  const [worktreeBranchName, setWorktreeBranchName] = useState("")
  const [worktreeBaseBranch, setWorktreeBaseBranch] = useState("")
  const [worktreeBranches, setWorktreeBranches] = useState<string[]>([])
  const [busySessions, setBusySessions] = useState<Record<string, boolean>>({})
  const [permissions, setPermissions] = useState<Record<string, PendingPermission[]>>({})
  const [questions, setQuestions] = useState<Record<string, PendingQuestion[]>>({})
  const [sseConnected, setSseConnected] = useState(false)

  // Session actions
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState("")
  const [diffOpen, setDiffOpen] = useState(false)
  const [compacting, setCompacting] = useState(false)

  // Multi-select
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [merging, setMerging] = useState(false)

  // Prompt Queue & Voice input
  const [promptQueue, setPromptQueue] = useState<Record<string, QueuedPrompt[]>>({})
  const [recordingVoice, setRecordingVoice] = useState(false)
  const recognitionRef = useRef<any>(null)

  // Agents, Commands, Models, Attachments
  const [models, setModels] = useState<ModelItem[]>([])
  const [selectedModelKey, setSelectedModelKey] = useState("")
  const [selectedVariant, setSelectedVariant] = useState("")
  const [agents, setAgents] = useState<OpenCodeAgent[]>([])
  const [selectedAgent, setSelectedAgent] = useState("")
  const [commands, setCommands] = useState<SlashCommand[]>([])
  const [draft, setDraft] = useState("")
  const [attachments, setAttachments] = useState<PromptAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [sending, setSending] = useState(false)

  // Popups (/ commands and @ smart contexts + files)
  const [popupIndex, setPopupIndex] = useState(0)
  const [fileSuggestions, setFileSuggestions] = useState<string[]>([])

  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const activeIdRef = useRef<string | null>(null)
  const busyMapRef = useRef<Record<string, boolean>>({})
  const sessionsRef = useRef<SessionInfo[]>([])
  const autoApproveRef = useRef<AutoApproveConfig>(autoApprove)
  const queueRef = useRef<Record<string, QueuedPrompt[]>>(promptQueue)

  activeIdRef.current = activeSessionId
  busyMapRef.current = busySessions
  sessionsRef.current = sessions
  autoApproveRef.current = autoApprove
  queueRef.current = promptQueue

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  )

  const effectiveDir = activeSession?.directory || workspaceDir || undefined

  const selectedModel = useMemo(() => {
    if (!selectedModelKey) return null
    return models.find((m) => `${m.providerID}::${m.modelID}` === selectedModelKey) ?? null
  }, [models, selectedModelKey])

  // Sync live AttentionBar items to App
  useEffect(() => {
    if (!onAttentionSync) return
    const items: AttentionSessionItem[] = sessions.map((s) => ({
      sessionId: s.id,
      title: s.title?.trim() || t(lang, "untitledSession"),
      busy: !!busySessions[s.id],
      pendingPermissions: (permissions[s.id] || []).length,
      pendingQuestions: (questions[s.id] || []).length,
    }))
    onAttentionSync(items)
  }, [sessions, busySessions, permissions, questions, lang, onAttentionSync])

  // Token & cost totals
  const sessionTotals = useMemo(() => {
    let input = 0
    let output = 0
    let cost = 0
    for (const m of messages) {
      if (m.info.tokens) {
        input += m.info.tokens.input || 0
        output += m.info.tokens.output || 0
      }
      if (typeof m.info.cost === "number") cost += m.info.cost
    }
    return { input, output, total: input + output, cost }
  }, [messages])

  const loadAllSessions = useCallback(async () => {
    setLoadingSessions(true)
    try {
      const list = await listSessions(workspaceDir || undefined)
      setSessions((prev) => {
        const curActive = activeIdRef.current
        const merged =
          curActive && !list.some((s) => s.id === curActive)
            ? [...prev.filter((s) => s.id === curActive), ...list]
            : list
        onSessionsSync?.(merged)
        return merged
      })
      if (!activeIdRef.current && list.length > 0) {
        setActiveSessionId(list[0].id)
      }
    } catch (err) {
      if (serverOnline) {
        onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
      }
    } finally {
      setLoadingSessions(false)
    }
  }, [workspaceDir, serverOnline, lang, onNotify, onSessionsSync])

  const loadCatalogs = useCallback(async () => {
    try {
      const [modList, agList, cmdList] = await Promise.all([
        listModels(workspaceDir || undefined).catch(() => []),
        listAgents(workspaceDir || undefined).catch(() => []),
        listCommands(workspaceDir || undefined).catch(() => []),
      ])
      setModels(modList)
      setAgents(agList)
      setCommands(cmdList)
      onAgentsSync?.(agList)
      onCommandsSync?.(cmdList)
      if (!selectedAgent && agList.length > 0) {
        const preferred = agList.find((a) => a.name.toLowerCase() === "build") || agList[0]
        setSelectedAgent(preferred.name)
      }
    } catch {
      // ignore transient errors
    }
  }, [workspaceDir, selectedAgent, onAgentsSync, onCommandsSync])

  const INITIAL_MSG_LIMIT = 50

  const loadMessagesAndPending = useCallback(
    async (sid: string, dir?: string, fullHistory = false) => {
      if (fullHistory) setLoadingEarlier(true)
      else setLoadingMessages(true)
      try {
        const [msgs, pending] = await Promise.all([
          getSessionMessages(sid, dir, fullHistory ? undefined : INITIAL_MSG_LIMIT),
          listPendingForSession(sid, dir).catch(() => ({ permissions: [], questions: [] })),
        ])
        if (activeIdRef.current === sid) {
          setMessages(msgs)
          setHasMoreMessages(!fullHistory && msgs.length >= INITIAL_MSG_LIMIT)
        }
        setPermissions((prev) => ({ ...prev, [sid]: pending.permissions }))
        setQuestions((prev) => ({ ...prev, [sid]: pending.questions }))
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
      } finally {
        setLoadingMessages(false)
        setLoadingEarlier(false)
      }
    },
    [lang, onNotify],
  )

  useEffect(() => {
    void loadAllSessions()
    void loadCatalogs()
  }, [loadAllSessions, loadCatalogs, serverOnline])

  useEffect(() => {
    if (!activeSessionId) {
      setMessages([])
      return
    }
    const dir = sessions.find((s) => s.id === activeSessionId)?.directory || workspaceDir || undefined
    void loadMessagesAndPending(activeSessionId, dir)
  }, [activeSessionId, workspaceDir])

  useEffect(() => {
    if (focusSessionRequest?.sessionId) setActiveSessionId(focusSessionRequest.sessionId)
  }, [focusSessionRequest])

  useEffect(() => {
    if (newChatTrigger && serverOnline && consumeNewChat(newChatTrigger)) void handleCreateSession()
  }, [newChatTrigger, serverOnline, consumeNewChat])

  useEffect(() => {
    if (agentSelectRequest?.agent) setSelectedAgent(agentSelectRequest.agent)
  }, [agentSelectRequest])

  useEffect(() => {
    if (commandRunRequest?.command) {
      setDraft(`/${commandRunRequest.command} `)
      textareaRef.current?.focus()
    }
  }, [commandRunRequest])

  useEffect(() => {
    if (insertPromptRequest?.text) {
      setDraft((prev) => (prev ? `${prev}\n${insertPromptRequest.text}` : insertPromptRequest.text))
      textareaRef.current?.focus()
    }
  }, [insertPromptRequest])

  const maybeDesktopNotify = useCallback((title: string, body: string, sessionId?: string) => {
    if (document.hidden || !document.hasFocus()) {
      void window.agentLink.notify({ title, body, sessionId }).catch(() => {})
    }
  }, [])

  const [preparing, setPreparing] = useState(0)
  const messagesRef = useRef(messages)
  messagesRef.current = messages
  const resolvePromptModel = useCallback((sid: string): ModelSelection | null => {
    if (selectedModel) return selectedModel
    const info = [...messagesRef.current].reverse().find(({ info }) =>
      info.sessionID === sid && info.providerID && info.modelID)?.info
    const inherited = info?.providerID && info.modelID ? { providerID: info.providerID, modelID: info.modelID } : null
    return isLlamaModel(inherited) ? inherited : null
  }, [selectedModel])

  const modelForWarmup = resolvePromptModel(activeSessionId || "")
  const prewarmModelId = isLlamaModel(modelForWarmup) ? modelForWarmup.modelID : undefined
  useEffect(() => {
    if (!serverOnline || !prewarmModelId) return
    let pending = false
    const warm = () => {
      if (pending || document.hidden || getPcStartMode() !== "always") return
      pending = true
      void preparePcModel({ providerID: "llama.cpp", modelID: prewarmModelId }, lang)
        .catch(() => { /* An explicit send reports the actionable error without losing the draft. */ })
        .finally(() => { pending = false })
    }
    warm()
    window.addEventListener("focus", warm)
    document.addEventListener("visibilitychange", warm)
    return () => {
      window.removeEventListener("focus", warm)
      document.removeEventListener("visibilitychange", warm)
    }
  }, [activeSessionId, lang, prewarmModelId, serverOnline])

  const restoreQueued = useCallback((sid: string, item: QueuedPrompt) => {
    setPromptQueue((prev) => (prev[sid] || []).some((q) => q.id === item.id)
      ? prev : { ...prev, [sid]: [item, ...(prev[sid] || [])] })
  }, [])

  const dispatchPrompt = useCallback(
    async (sid: string, text: string, promptAttachments: PromptAttachment[], dir?: string, queuedModel?: ModelSelection | null) => {
      const model = queuedModel === undefined ? resolvePromptModel(sid) : queuedModel
      if (isLlamaModel(model)) {
        setPreparing((count) => count + 1)
        try { await preparePcModel(model, lang) } finally { setPreparing((count) => count - 1) }
      }
      const optimisticId = `local-${Date.now()}`
      if (activeIdRef.current === sid) {
        setMessages((prev) => [
          ...prev,
          {
            info: {
              id: optimisticId,
              sessionID: sid,
              role: "user",
              time: { created: Date.now() },
              agent: selectedAgent || undefined,
            },
            parts: [
              ...(text ? [{ id: `${optimisticId}-t`, messageID: optimisticId, type: "text", text }] : []),
              ...promptAttachments.map((a, i) => ({
                id: `${optimisticId}-f-${i}`,
                messageID: optimisticId,
                type: "file",
                mime: a.mime,
                url: a.dataUrl,
                filename: a.name,
              })),
            ],
          },
        ])
      }
      setBusySessions((prev) => ({ ...prev, [sid]: true }))

      const cmdMatch = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(text)
      const knownCmd = cmdMatch ? commands.find((c) => c.name === cmdMatch[1]) : undefined
      if (cmdMatch && knownCmd) {
        await sendCommand(
          sid,
          {
            command: knownCmd.name,
            arguments: (cmdMatch[2] || "").trim(),
            agent: selectedAgent || undefined,
            model: model ? model.providerID + "/" + model.modelID : undefined,
            variant: selectedVariant || undefined,
            attachments: promptAttachments,
          },
          dir,
        )
      } else {
        await sendSessionPrompt(sid, text, {
          directory: dir,
          model: model ? { providerID: model.providerID, modelID: model.modelID } : undefined,
          variant: selectedVariant || undefined,
          agent: selectedAgent || undefined,
          attachments: promptAttachments,
        })
      }
    },
    [commands, lang, resolvePromptModel, selectedAgent, selectedVariant],
  )

  const dispatchRef = useRef(dispatchPrompt)
  dispatchRef.current = dispatchPrompt

  // Subscribe to live OpenCode SSE events
  useEffect(() => {
    if (!serverOnline) {
      setSseConnected(false)
      return
    }
    const unsub = subscribeOpenCodeEvents(
      workspaceDir || undefined,
      (ev) => {
        const props = ev.properties || {}
        switch (ev.type) {
          case "session.status": {
            const sid = String(props.sessionID || "")
            const stType = String(props.status?.type || "idle")
            if (!sid) break
            const wasBusy = !!busyMapRef.current[sid]
            setBusySessions((prev) => ({ ...prev, [sid]: stType === "busy" }))
            if (wasBusy && stType === "idle") {
              const queued = queueRef.current[sid] || []
              if (queued.length > 0) {
                const [nextItem, ...rest] = queued
                setPromptQueue((prev) => ({ ...prev, [sid]: rest }))
                const sessDir = sessionsRef.current.find((s) => s.id === sid)?.directory || workspaceDir || undefined
                void dispatchRef.current(sid, nextItem.text, nextItem.attachments, sessDir, nextItem.model).catch((err) => {
                  restoreQueued(sid, nextItem)
                  if (err instanceof PcStartCancelled) return
                  onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
                })
              } else {
                const sess = sessionsRef.current.find((s) => s.id === sid)
                maybeDesktopNotify(
                  t(lang, "notifyTaskDoneTitle"),
                  t(lang, "notifyTaskDoneBody", { title: sess?.title?.trim() || t(lang, "untitledSession") }),
                  sid,
                )
              }
            }
            if (stType === "idle" && activeIdRef.current === sid) {
              void loadMessagesAndPending(sid, workspaceDir || undefined)
            }
            break
          }
          case "session.created": {
            const info = props.info as SessionInfo | undefined
            if (!info?.id) break
            setSessions((prev) => {
              const next = prev.some((s) => s.id === info.id) ? prev : [info, ...prev]
              onSessionsSync?.(next)
              return next
            })
            break
          }
          case "session.updated": {
            const info = props.info as SessionInfo | undefined
            if (!info?.id) break
            setSessions((prev) => {
              const next = prev.map((s) => (s.id === info.id ? { ...s, ...info } : s))
              onSessionsSync?.(next)
              return next
            })
            break
          }
          case "message.updated": {
            const info = props.info
            if (!info?.id || (info.sessionID && info.sessionID !== activeIdRef.current)) break
            setMessages((prev) => {
              const idx = prev.findIndex((m) => m.info.id === info.id)
              if (idx >= 0) {
                const next = [...prev]
                next[idx] = { ...next[idx], info: { ...next[idx].info, ...info } }
                return next
              }
              if (!info.sessionID) return prev
              return [...prev, { info, parts: [] }]
            })
            break
          }
          case "message.part.updated": {
            const part = props.part as MessagePart | undefined
            if (!part?.messageID) break
            if (part.sessionID && part.sessionID !== activeIdRef.current) break
            setMessages((prev) => {
              const idx = prev.findIndex((m) => m.info.id === part.messageID)
              if (idx < 0) {
                if (part.sessionID && part.sessionID !== activeIdRef.current) return prev
                return [
                  ...prev,
                  {
                    info: {
                      id: part.messageID,
                      sessionID: activeIdRef.current || "",
                      role: "assistant",
                      time: { created: Date.now() },
                    },
                    parts: [part],
                  },
                ]
              }
              const target = prev[idx]
              const pIdx = target.parts.findIndex((p) => p.id === part.id)
              const nextParts =
                pIdx >= 0
                  ? target.parts.map((p, n) => (n === pIdx ? { ...p, ...part } : p))
                  : [...target.parts, part]
              const next = [...prev]
              next[idx] = { ...target, parts: nextParts }
              return next
            })
            break
          }
          case "permission.asked":
          case "permission.v2.asked": {
            const sid = String(props.sessionID || "")
            const id = String(props.id || "")
            if (!sid || !id) break
            const perm: PendingPermission = {
              id,
              sessionID: sid,
              permission: String(props.permission || props.tool || props.action || "tool"),
              patterns: Array.isArray(props.patterns)
                ? props.patterns
                : Array.isArray(props.resources)
                  ? props.resources
                  : [],
              metadata: props.metadata,
            }
            if (matchesAutoApprove(perm, autoApproveRef.current)) {
              const sessDir = sessionsRef.current.find((s) => s.id === sid)?.directory || workspaceDir || undefined
              void replyPermission(perm.id, "once", sid, sessDir)
                .then(() => onNotify(t(lang, "autoApprovedToast", { perm: perm.permission }), "info"))
                .catch(() => {})
              break
            }
            setPermissions((prev) => {
              const list = prev[sid] || []
              if (list.some((p) => p.id === id)) return prev
              return { ...prev, [sid]: [...list, perm] }
            })
            maybeDesktopNotify(
              t(lang, "notifyPermissionTitle"),
              t(lang, "notifyPermissionBody", { perm: perm.permission }),
              sid,
            )
            break
          }
          case "permission.replied": {
            const reqId = String(props.requestID || props.id || "")
            const sid = String(props.sessionID || "")
            setPermissions((prev) => {
              if (sid && prev[sid]) {
                return { ...prev, [sid]: prev[sid].filter((p) => p.id !== reqId) }
              }
              const next: Record<string, PendingPermission[]> = {}
              for (const [k, list] of Object.entries(prev)) {
                next[k] = list.filter((p) => p.id !== reqId)
              }
              return next
            })
            break
          }
          case "question.asked": {
            const sid = String(props.sessionID || "")
            const id = String(props.id || "")
            if (!sid || !id) break
            const q: PendingQuestion = {
              id,
              sessionID: sid,
              questions: Array.isArray(props.questions) ? props.questions : [],
            }
            setQuestions((prev) => {
              const list = prev[sid] || []
              if (list.some((item) => item.id === id)) return prev
              return { ...prev, [sid]: [...list, q] }
            })
            maybeDesktopNotify(
              t(lang, "notifyQuestionTitle"),
              q.questions[0]?.header || t(lang, "questionTitle"),
              sid,
            )
            break
          }
          case "question.replied":
          case "question.rejected": {
            const reqId = String(props.requestID || props.id || "")
            setQuestions((prev) => {
              const next: Record<string, PendingQuestion[]> = {}
              for (const [k, list] of Object.entries(prev)) {
                next[k] = list.filter((item) => item.id !== reqId)
              }
              return next
            })
            break
          }
          case "session.error": {
            const sid = String(props.sessionID || "")
            if (sid) setBusySessions((prev) => ({ ...prev, [sid]: false }))
            if (sid === activeIdRef.current) {
              const msg = props.error?.message || props.error?.data?.message || t(lang, "unknownError")
              onNotify(String(msg), "error")
            }
            break
          }
        }
      },
      setSseConnected,
    )
    return unsub
  }, [serverOnline, workspaceDir, loadMessagesAndPending, lang, onNotify, onSessionsSync, maybeDesktopNotify, restoreQueued])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages.length, activeSessionId])

  // Slash command & @ smart context / file popup detection
  const slashMatch = useMemo(() => {
    const m = /^\/([^\s]*)$/.exec(draft)
    return m ? m[1].toLowerCase() : null
  }, [draft])

  const filteredSlashCommands = useMemo(() => {
    if (slashMatch === null) return []
    return commands.filter((c) => c.name.toLowerCase().includes(slashMatch)).slice(0, 12)
  }, [commands, slashMatch])

  const mentionMatch = useMemo(() => {
    if (slashMatch !== null) return null
    const m = /(?:^|\s)@([^\s@]*)$/.exec(draft)
    return m ? m[1] : null
  }, [draft, slashMatch])

  const smartMatches = useMemo(() => {
    if (mentionMatch === null) return []
    const q = mentionMatch.toLowerCase()
    return SMART_CONTEXTS.filter((c) => c.key.slice(1).includes(q))
  }, [mentionMatch])

  useEffect(() => {
    if (mentionMatch === null || !serverOnline) {
      setFileSuggestions([])
      return
    }
    const timer = setTimeout(() => {
      void findFiles(mentionMatch, effectiveDir)
        .then((res) => setFileSuggestions(res.slice(0, 12)))
        .catch(() => setFileSuggestions([]))
    }, 150)
    return () => clearTimeout(timer)
  }, [mentionMatch, effectiveDir, serverOnline])

  const mentionItems = useMemo(() => {
    if (mentionMatch === null) return []
    return [
      ...smartMatches.map((c) => ({ kind: "smart" as const, value: c.key, desc: lang === "en" ? c.descEn : c.descRu })),
      ...fileSuggestions.map((f) => ({ kind: "file" as const, value: `@${f}`, desc: "" })),
    ]
  }, [mentionMatch, smartMatches, fileSuggestions, lang])

  const activePopupKind: "slash" | "mention" | null =
    filteredSlashCommands.length > 0 ? "slash" : mentionItems.length > 0 ? "mention" : null

  useEffect(() => {
    setPopupIndex(0)
  }, [activePopupKind, slashMatch, mentionMatch])

  // Grouped sessions
  const groupedSessions = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = q
      ? sessions.filter(
          (s) =>
            (s.title || "").toLowerCase().includes(q) ||
            (s.directory || "").toLowerCase().includes(q) ||
            s.id.toLowerCase().includes(q),
        )
      : sessions

    const groups = new Map<string, SessionInfo[]>()
    for (const s of filtered) {
      const key = s.directory || "__ungrouped__"
      const list = groups.get(key) || []
      list.push(s)
      groups.set(key, list)
    }
    return Array.from(groups.entries()).map(([key, items]) => ({
      key,
      label: key === "__ungrouped__" ? t(lang, "ungroupedProject") : folderLabel(key, t(lang, "ungroupedProject")),
      path: key === "__ungrouped__" ? "" : key,
      items,
    }))
  }, [sessions, search, lang])

  const handleCreateSession = async (dirOverride?: string, title?: string) => {
    if (!serverOnline) return null
    try {
      const created = await createSession(title, dirOverride || workspaceDir || undefined)
      setSessions((prev) => {
        const next = [created, ...prev.filter((s) => s.id !== created.id)]
        onSessionsSync?.(next)
        return next
      })
      setActiveSessionId(created.id)
      setMessages([])
      return created
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
      return null
    }
  }

  const handleNewWorktreeSession = async () => {
    if (!workspaceDir) {
      onNotify(t(lang, "noWorkingDir"), "error")
      return
    }
    setWorktreeBranchName(`wt-${Date.now().toString().slice(-4)}`)
    setWorktreeBaseBranch("")
    setWorktreeModalOpen(true)
    try {
      const inv = await fetchGitInventory(workspaceDir)
      setWorktreeBranches(inv.branches || [])
    } catch {
      setWorktreeBranches([])
    }
  }

  const handleConfirmWorktreeSession = async () => {
    const branch = worktreeBranchName.trim()
    if (!workspaceDir || !branch) return
    setWorktreeModalOpen(false)
    try {
      const res = await runGitAction<{ path?: string; branch?: string }>(workspaceDir, {
        action: "worktree",
        branch,
        ...(worktreeBaseBranch ? { baseBranch: worktreeBaseBranch } : {}),
      })
      if (!res.path) throw new Error("No worktree path returned")
      onNotify(t(lang, "worktreeCreated", { path: res.path }), "success")
      await handleCreateSession(res.path, `Worktree: ${branch}`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleForkFromMessage = async (msgIndex: number) => {
    if (!activeSession) return
    try {
      const slice = messages.slice(0, msgIndex + 1)
      const built = buildMergePrompt(
        [{ title: activeSession.title, created: activeSession.time?.created, messages: slice }],
        { untitled: t(lang, "untitledSession") },
      )
      const created = await handleCreateSession(effectiveDir, `Fork: ${activeSession.title || t(lang, "untitledSession")}`)
      if (!created) return
      await dispatchPrompt(created.id, built.text, [], effectiveDir)
      onNotify(t(lang, "forkedToast"), "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleExportMarkdown = async () => {
    if (!activeSessionId) return
    const md = buildSessionMarkdown(activeSession, messages)
    const slug = (activeSession?.title || "agentlink-chat").replace(/[^a-zA-Z0-9а-яА-Я_-]+/g, "-").slice(0, 40)
    try {
      const res = await window.agentLink.exportMarkdown({ defaultName: `${slug || "chat"}.md`, content: md })
      if (res.ok && res.saved) {
        onNotify(t(lang, "exportedToast"), "success")
      } else if (!res.ok && res.error) {
        onNotify(res.error, "error")
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleDeleteOne = async (sid: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!window.confirm(t(lang, "confirmDeleteOne"))) return
    try {
      await deleteSession(sid, workspaceDir || undefined)
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== sid)
        onSessionsSync?.(next)
        return next
      })
      if (activeSessionId === sid) {
        setActiveSessionId(null)
        setMessages([])
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleStartRename = (s: SessionInfo, e: React.MouseEvent) => {
    e.stopPropagation()
    setRenamingId(s.id)
    setRenameDraft(s.title || "")
  }

  const handleCommitRename = async (sid: string) => {
    const nextTitle = renameDraft.trim()
    setRenamingId(null)
    if (!nextTitle) return
    try {
      await renameSession(sid, nextTitle, effectiveDir)
      setSessions((prev) => {
        const next = prev.map((s) => (s.id === sid ? { ...s, title: nextTitle } : s))
        onSessionsSync?.(next)
        return next
      })
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const toggleSelectId = (sid: string) => {
    setSelectedIds((prev) => (prev.includes(sid) ? prev.filter((x) => x !== sid) : [...prev, sid]))
  }

  const handleDeleteSelected = async () => {
    if (selectedIds.length === 0) return
    if (!window.confirm(t(lang, "confirmDeleteSessions", { count: selectedIds.length }))) return
    try {
      await Promise.all(selectedIds.map((sid) => deleteSession(sid, workspaceDir || undefined)))
      const removed = new Set(selectedIds)
      setSessions((prev) => {
        const next = prev.filter((s) => !removed.has(s.id))
        onSessionsSync?.(next)
        return next
      })
      if (activeSessionId && removed.has(activeSessionId)) {
        setActiveSessionId(null)
        setMessages([])
      }
      setSelectedIds([])
      setSelectMode(false)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleMergeSelected = async () => {
    if (selectedIds.length < 2) return
    setMerging(true)
    try {
      const chosen = sessions.filter((s) => selectedIds.includes(s.id))
      const sources = await Promise.all(
        chosen.map(async (s) => ({
          title: s.title,
          created: s.time?.created,
          messages: await getSessionMessages(s.id, s.directory || workspaceDir || undefined),
        })),
      )
      const built = buildMergePrompt(sources, { untitled: t(lang, "untitledSession") })
      const title = t(lang, "mergedSessionTitle", { count: chosen.length })
      const newSession = await handleCreateSession(workspaceDir || undefined, title)
      if (!newSession) return
      setSelectedIds([])
      setSelectMode(false)
      await dispatchPrompt(newSession.id, built.text, [], workspaceDir || undefined)
      onNotify(title, "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setMerging(false)
    }
  }

  const handleCompact = async () => {
    if (!activeSessionId || compacting) return
    setCompacting(true)
    try {
      await summarizeSession(
        activeSessionId,
        selectedModel ? { providerID: selectedModel.providerID, modelID: selectedModel.modelID } : undefined,
        effectiveDir,
      )
      onNotify(t(lang, "compactedSuccess"), "success")
      void loadMessagesAndPending(activeSessionId, effectiveDir)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setCompacting(false)
    }
  }

  const handleRevertTo = async (messageID: string) => {
    if (!activeSessionId) return
    try {
      const updated = await revertSession(activeSessionId, messageID, effectiveDir)
      if (updated) setSessions((prev) => prev.map((s) => (s.id === activeSessionId ? { ...s, ...updated } : s)))
      void loadMessagesAndPending(activeSessionId, effectiveDir)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleRevertLast = async () => {
    const lastUser = [...messages].reverse().find((m) => m.info.role === "user")
    if (!lastUser) return
    await handleRevertTo(lastUser.info.id)
  }

  const handleUnrevert = async () => {
    if (!activeSessionId) return
    try {
      const updated = await unrevertSession(activeSessionId, effectiveDir)
      setSessions((prev) =>
        prev.map((s) => (s.id === activeSessionId ? { ...s, ...(updated || {}), revert: undefined } : s)),
      )
      void loadMessagesAndPending(activeSessionId, effectiveDir)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handlePickAttachments = async () => {
    try {
      const picked = await window.agentLink.pickAttachments()
      if (picked.length > 0) setAttachments((prev) => [...prev, ...picked])
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || [])
    const files: File[] = []
    for (const item of items) {
      if (item.kind === "file") {
        const f = item.getAsFile()
        if (f) files.push(f)
      }
    }
    if (files.length === 0) return
    e.preventDefault()
    const converted = await Promise.all(files.map(readFileAsDataUrl))
    const valid = converted.filter((x): x is PromptAttachment => x !== null)
    if (valid.length > 0) setAttachments((prev) => [...prev, ...valid])
  }

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer?.files || [])
    if (files.length === 0) return
    const converted = await Promise.all(files.map(readFileAsDataUrl))
    const valid = converted.filter((x): x is PromptAttachment => x !== null)
    if (valid.length > 0) setAttachments((prev) => [...prev, ...valid])
  }

  const toggleVoiceInput = () => {
    if (recordingVoice) {
      try {
        recognitionRef.current?.stop()
      } catch {
        // ignore
      }
      setRecordingVoice(false)
      return
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    if (!SpeechRec) {
      onNotify(t(lang, "voiceUnavailable"), "error")
      return
    }
    try {
      const rec = new SpeechRec()
      rec.lang = lang === "en" ? "en-US" : "ru-RU"
      rec.interimResults = false
      rec.continuous = false
      rec.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript || ""
        if (transcript) {
          setDraft((prev) => (prev ? `${prev} ${transcript}` : transcript))
        }
      }
      rec.onerror = () => {
        setRecordingVoice(false)
        onNotify(t(lang, "voiceUnavailable"), "error")
      }
      rec.onend = () => setRecordingVoice(false)
      recognitionRef.current = rec
      setRecordingVoice(true)
      rec.start()
    } catch {
      setRecordingVoice(false)
      onNotify(t(lang, "voiceUnavailable"), "error")
    }
  }

  const cycleAgent = () => {
    if (agents.length < 2) return
    const idx = agents.findIndex((a) => a.name === selectedAgent)
    setSelectedAgent(agents[(idx + 1) % agents.length].name)
  }

  const resolveSmartContext = async (key: string) => {
    const stripToken = (replacement: string) => {
      setDraft((prev) => prev.replace(/@[^\s@]*$/, replacement))
      textareaRef.current?.focus()
    }
    try {
      if (key === "@diff") {
        if (!effectiveDir) throw new Error(t(lang, "noWorkingDir"))
        const res = await runGitAction<{ text?: string }>(effectiveDir, { action: "diff" })
        const diff = (res.text || "(clean)").slice(0, 12_000)
        stripToken(`\n\`\`\`diff\n${diff}\n\`\`\`\n`)
      } else if (key === "@status") {
        if (!effectiveDir) throw new Error(t(lang, "noWorkingDir"))
        const inv = await fetchGitInventory(effectiveDir)
        const readable = inv.statusPorcelain.replaceAll("\0", "\n").trim() || "(clean)"
        stripToken(`\n\`\`\`text\n${readable}\n\`\`\`\n`)
      } else if (key === "@terminal") {
        const lines = (terminalLinesRef.current || []).slice(-80).join("\n").trim() || "(terminal empty)"
        stripToken(`\n\`\`\`terminal\n${lines}\n\`\`\`\n`)
      } else if (key === "@url") {
        const url = window.prompt(t(lang, "urlPrompt"), "https://")
        if (!url?.trim()) return
        const res = await window.agentLink.fetchUrlText({ url: url.trim() })
        if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
        stripToken(`\n[URL: ${res.url}]\n${res.text.slice(0, 15_000)}\n`)
        onNotify(t(lang, "urlFetched"), "success")
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const applyPopupSelection = (idx: number) => {
    if (activePopupKind === "slash") {
      const cmd = filteredSlashCommands[idx]
      if (!cmd) return
      setDraft(`/${cmd.name} `)
      textareaRef.current?.focus()
    } else if (activePopupKind === "mention") {
      const item = mentionItems[idx]
      if (!item) return
      if (item.kind === "smart") {
        void resolveSmartContext(item.value)
      } else {
        setDraft((prev) => prev.replace(/@[^\s@]*$/, `${item.value} `))
        setFileSuggestions([])
        textareaRef.current?.focus()
      }
    }
  }

  const handleSend = async () => {
    const text = draft.trim()
    if ((!text && attachments.length === 0) || sending) return

    // If active session is busy, add to visible Prompt Queue
    if (activeSessionId && busySessions[activeSessionId]) {
      const queued: QueuedPrompt = { id: `q-${Date.now()}`, text, attachments: [...attachments], model: resolvePromptModel(activeSessionId) }
      setPromptQueue((prev) => ({ ...prev, [activeSessionId]: [...(prev[activeSessionId] || []), queued] }))
      setDraft("")
      setAttachments([])
      onNotify(t(lang, "queuedToast"), "info")
      return
    }

    setSending(true)
    const currentAttachments = [...attachments]
    const sentDraft = draft
    try {
      let sid = activeSessionId
      if (!sid) {
        const created = await handleCreateSession()
        if (!created) return
        sid = created.id
      }
      await dispatchPrompt(sid, text, currentAttachments, effectiveDir)
      setDraft((current) => current === sentDraft ? "" : current)
      setAttachments((current) => current.filter((file) => !currentAttachments.includes(file)))
    } catch (err) {
      if (err instanceof PcStartCancelled) return
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setSending(false)
    }
  }

  const handleForceSendQueued = async (item: QueuedPrompt) => {
    if (!activeSessionId) return
    setPromptQueue((prev) => ({
      ...prev,
      [activeSessionId]: (prev[activeSessionId] || []).filter((q) => q.id !== item.id),
    }))
    try {
      await dispatchPrompt(activeSessionId, item.text, item.attachments, effectiveDir, item.model)
    } catch (err) {
      restoreQueued(activeSessionId, item)
      if (err instanceof PcStartCancelled) return
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleEditQueued = (item: QueuedPrompt) => {
    if (!activeSessionId) return
    setPromptQueue((prev) => ({
      ...prev,
      [activeSessionId]: (prev[activeSessionId] || []).filter((q) => q.id !== item.id),
    }))
    setDraft(item.text)
    setAttachments(item.attachments)
    textareaRef.current?.focus()
  }

  const handleStop = async () => {
    if (!activeSessionId) return
    try {
      await abortSession(activeSessionId, effectiveDir)
      setBusySessions((prev) => ({ ...prev, [activeSessionId]: false }))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handlePermissionReply = async (perm: PendingPermission, reply: "once" | "always" | "reject") => {
    try {
      await replyPermission(perm.id, reply, perm.sessionID, effectiveDir)
      setPermissions((prev) => ({
        ...prev,
        [perm.sessionID]: (prev[perm.sessionID] || []).filter((p) => p.id !== perm.id),
      }))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleQuestionReply = async (id: string, answers: string[][]) => {
    if (!activeSessionId) return
    try {
      await replyQuestion(id, answers, activeSessionId, effectiveDir)
      setQuestions((prev) => ({
        ...prev,
        [activeSessionId]: (prev[activeSessionId] || []).filter((q) => q.id !== id),
      }))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleQuestionReject = async (id: string) => {
    if (!activeSessionId) return
    try {
      await rejectQuestion(id, activeSessionId, effectiveDir)
      setQuestions((prev) => ({
        ...prev,
        [activeSessionId]: (prev[activeSessionId] || []).filter((q) => q.id !== id),
      }))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const activeBusy = !!(activeSessionId && busySessions[activeSessionId])
  const activePerms = activeSessionId ? permissions[activeSessionId] || [] : []
  const activeQuestions = activeSessionId ? questions[activeSessionId] || [] : []
  const activeQueue = activeSessionId ? promptQueue[activeSessionId] || [] : []

  return (
    <div className="split-view">
      {/* Sessions Column */}
      {sidebarVisible && (
        <aside className="middle-pane">
          <div className="middle-header">
            <div className="middle-header-row">
              <span className="pane-title">{t(lang, "sessionsTitle")}</span>
              <div style={{ display: "flex", gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  onClick={() => void handleNewWorktreeSession()}
                  title={t(lang, "newWorktreeSession")}
                >
                  <GitFork size={14} />
                </button>
                <button
                  type="button"
                  className={`btn btn-icon ${selectMode ? "btn-primary" : "btn-ghost"}`}
                  aria-label={lang === "ru" ? "Выбрать сеансы" : "Select sessions"}
                  aria-pressed={selectMode}
                  onClick={() => {
                    setSelectMode((v) => !v)
                    setSelectedIds([])
                  }}
                >
                  <CheckSquare size={13} />
                </button>
                <button type="button" className="btn btn-icon btn-ghost" onClick={() => void loadAllSessions()} title={t(lang, "refresh")}>
                  <RefreshCw size={14} className={loadingSessions ? "spin" : ""} />
                </button>
              </div>
            </div>

            <div className="search-wrap">
              <Search size={14} className="search-icon" />
              <input
                className="input"
                placeholder={t(lang, "searchSessions")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          <div className="middle-list">
            {groupedSessions.length === 0 ? (
              <div className="empty-state" style={{ padding: 20 }}>
                <MessageSquare size={26} opacity={0.4} />
                <div style={{ fontWeight: 600 }}>{t(lang, "noSessions")}</div>
                <div style={{ fontSize: 12 }}>{t(lang, "noSessionsHint")}</div>
              </div>
            ) : (
              groupedSessions.map((group) => {
                const isCollapsed = collapsedGroups.has(group.key)
                return (
                  <div key={group.key}>
                    <button
                      type="button"
                      className="project-group-head"
                      onClick={() => toggleGroup(group.key)}
                      title={group.path || group.label}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                        {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                        <Folder size={12} color="var(--cyan)" />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {group.label}
                        </span>
                      </span>
                      <span className="badge" style={{ fontSize: 10 }}>
                        {group.items.length}
                      </span>
                    </button>

                    {!isCollapsed &&
                      group.items.map((s) => {
                        const isSelected = selectedIds.includes(s.id)
                        const isActive = activeSessionId === s.id
                        const isBusy = !!busySessions[s.id]
                        const isRenaming = renamingId === s.id
                        return (
                          <div
                            key={s.id}
                            role="button"
                            tabIndex={0}
                            className={`list-card ${isActive ? "active" : ""}`}
                            onClick={() => {
                              if (isRenaming) return
                              if (selectMode) toggleSelectId(s.id)
                              else setActiveSessionId(s.id)
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !isRenaming) {
                                if (selectMode) toggleSelectId(s.id)
                                else setActiveSessionId(s.id)
                              }
                            }}
                          >
                            {isRenaming ? (
                              <div style={{ display: "flex", gap: 4 }} onClick={(e) => e.stopPropagation()}>
                                <input
                                  className="input"
                                  style={{ padding: "3px 6px", fontSize: 12 }}
                                  autoFocus
                                  placeholder={t(lang, "renameSessionPlaceholder")}
                                  value={renameDraft}
                                  onChange={(e) => setRenameDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") void handleCommitRename(s.id)
                                    else if (e.key === "Escape") setRenamingId(null)
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn btn-icon btn-primary"
                                  style={{ width: 24, height: 24 }}
                                  onClick={() => void handleCommitRename(s.id)}
                                >
                                  <Check size={12} />
                                </button>
                              </div>
                            ) : (
                              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                                  {selectMode && (
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() => toggleSelectId(s.id)}
                                      onClick={(e) => e.stopPropagation()}
                                    />
                                  )}
                                  {isBusy && <Loader2 size={13} className="spin" color="var(--cyan)" />}
                                  <span className="list-card-title">{s.title?.trim() || t(lang, "untitledSession")}</span>
                                </div>
                                {!selectMode && (
                                  <div style={{ display: "flex", gap: 2 }}>
                                    <button
                                      type="button"
                                      className="btn btn-icon btn-ghost"
                                      style={{ width: 22, height: 22 }}
                                      onClick={(e) => handleStartRename(s, e)}
                                      title={t(lang, "rename")}
                                    >
                                      <Pencil size={11} />
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-icon btn-ghost"
                                      style={{ width: 22, height: 22 }}
                                      onClick={(e) => void handleDeleteOne(s.id, e)}
                                      title={t(lang, "delete")}
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                            <div className="list-card-meta">
                              <span className="list-card-path">{s.directory || "—"}</span>
                              <span>{formatTime(s.time?.updated || s.time?.created)}</span>
                            </div>
                          </div>
                        )
                      })}
                  </div>
                )
              })
            )}
          </div>

          {selectMode && selectedIds.length > 0 && (
            <div className="bulk-bar">
              <div style={{ fontSize: 12, fontWeight: 600 }}>
                {t(lang, "selectedCount", { count: selectedIds.length })}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ flex: 1 }}
                  disabled={selectedIds.length < 2 || merging}
                  onClick={() => void handleMergeSelected()}
                >
                  <GitMerge size={13} />
                  {merging ? t(lang, "mergingSessions") : t(lang, "mergeSelected")}
                </button>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleDeleteSelected()}>
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Main Chat Pane */}
      <section
        className="work-pane"
        style={{ position: "relative" }}
        onDragOver={(e) => {
          e.preventDefault()
          if (!dragOver) setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => void handleDrop(e)}
      >
        {dragOver && <div className="drop-overlay">{t(lang, "dropFilesHint")}</div>}

        <header className="work-header">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {activeSession ? activeSession.title?.trim() || t(lang, "untitledSession") : t(lang, "navChats")}
            </div>
            {activeSession?.directory && (
              <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-mono)" }}>
                {activeSession.directory}
              </div>
            )}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {activeSessionId && sessionTotals.total > 0 && (
              <span
                className="badge"
                title={`${t(lang, "tokensLabel")}: ${sessionTotals.input} in / ${sessionTotals.output} out`}
              >
                <Coins size={11} color="var(--amber)" />
                {formatCompactTokens(sessionTotals.total)} tok
                {sessionTotals.cost > 0 ? ` · $${sessionTotals.cost.toFixed(4)}` : ""}
              </span>
            )}
            {activeSessionId && (
              <>
                <button
                  type="button"
                  className={`btn btn-sm ${compactChatMode ? "btn-primary" : ""}`}
                  onClick={onToggleCompactChatMode}
                  title={t(lang, "compactChatModeDesc")}
                >
                  {t(lang, "compactChatMode")}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${diffOpen ? "btn-primary" : ""}`}
                  onClick={() => setDiffOpen((v) => !v)}
                >
                  <FileDiff size={13} />
                  {t(lang, "reviewDiff")}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={compacting || activeBusy}
                  onClick={() => void handleCompact()}
                >
                  {compacting ? <Loader2 size={13} className="spin" /> : <Minimize2 size={13} />}
                  {t(lang, "compactSession")}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={messages.length === 0 || activeBusy}
                  onClick={() => void handleRevertLast()}
                >
                  <RotateCcw size={13} />
                  {t(lang, "undoRevert")}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={messages.length === 0}
                  onClick={() => void handleExportMarkdown()}
                  title={t(lang, "exportMd")}
                >
                  <Download size={13} />
                  {t(lang, "exportMd")}
                </button>
              </>
            )}
            <span className={`badge ${sseConnected ? "badge-green" : "badge-amber"}`}>
              {sseConnected ? <Wifi size={11} /> : <WifiOff size={11} />}
              {sseConnected ? t(lang, "sseConnected") : t(lang, "sseDisconnected")}
            </span>
            {activeBusy && (
              <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleStop()}>
                <Square size={12} />
                {t(lang, "stop")}
              </button>
            )}
          </div>
        </header>

        {/* Auto-Approve Bar */}
        <div className="auto-approve-bar">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--muted)", fontWeight: 600 }}>
            <ShieldCheck size={13} color="var(--cyan)" />
            {t(lang, "autoApproveLabel")}:
          </span>
          <button
            type="button"
            className={`approve-chip ${autoApprove.read ? "on" : ""}`}
            onClick={() => onSaveAutoApprove({ read: !autoApprove.read })}
          >
            {t(lang, "autoApproveRead")}
          </button>
          <button
            type="button"
            className={`approve-chip ${autoApprove.edit ? "on" : ""}`}
            onClick={() => onSaveAutoApprove({ edit: !autoApprove.edit })}
          >
            {t(lang, "autoApproveEdit")}
          </button>
          <button
            type="button"
            className={`approve-chip ${autoApprove.safeCommands ? "on" : ""}`}
            onClick={() => onSaveAutoApprove({ safeCommands: !autoApprove.safeCommands })}
          >
            {t(lang, "autoApproveSafe")}
          </button>
        </div>

        {activeSession?.revert && (
          <div className="revert-banner">
            <span>{t(lang, "revertedBanner")}</span>
            <button type="button" className="btn btn-sm" onClick={() => void handleUnrevert()}>
              <RotateCcw size={12} />
              {t(lang, "unrevertBtn")}
            </button>
          </div>
        )}

        <div className="chat-messages">
          {!activeSessionId ? (
            <div className="empty-state">
              <MessageSquare size={36} opacity={0.35} />
              {serverOnline ? <>
                <div>{t(lang, "selectSessionHint")}</div>
                <button type="button" className="btn btn-primary" onClick={() => void handleCreateSession()}>
                  <Plus size={15} aria-hidden="true" />{t(lang, "newSession")}
                </button>
              </> : onOpenConnection ? <>
                <div>{lang === "ru" ? "OpenCode не отвечает" : "OpenCode isn’t responding"}</div>
                <button type="button" className="btn btn-primary" onClick={onOpenConnection}>
                  {lang === "ru" ? "Проверить подключение" : "Check connection"}
                </button>
              </> : <div>{lang === "ru" ? "Проверка подключения к OpenCode…" : "Checking the OpenCode connection…"}</div>}
            </div>
          ) : loadingMessages && messages.length === 0 ? (
            <div className="empty-state">
              <Loader2 size={26} className="spin" color="var(--cyan)" />
              <span>{t(lang, "loading")}</span>
            </div>
          ) : (
            <>
              {hasMoreMessages && activeSessionId && (
                <div style={{ display: "flex", justifyContent: "center", marginBottom: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={loadingEarlier}
                    onClick={() => void loadMessagesAndPending(activeSessionId, effectiveDir, true)}
                  >
                    {loadingEarlier ? <Loader2 size={12} className="spin" /> : null}
                    {t(lang, "loadEarlierMessages")}
                  </button>
                </div>
              )}

              {messages.map((msg, msgIdx) => {
                const isUser = msg.info.role === "user"
                const textParts = msg.parts.filter((p) => p.type === "text" && p.text)
                const fileParts = msg.parts.filter((p) => p.type === "file")
                const extraParts = msg.parts.filter((p) => p.type === "reasoning" || p.type === "tool")
                return (
                  <div key={msg.info.id} className="msg-row">
                    <div className={`msg-bubble ${isUser ? "user" : "assistant"}`}>
                      <div className="msg-head">
                        <span className="msg-role">
                          {isUser ? t(lang, "you") : t(lang, "assistant")}
                          {msg.info.agent ? ` · ${msg.info.agent}` : ""}
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          {msg.info.modelID ? `${msg.info.modelID} · ` : ""}
                          {formatTime(msg.info.time?.created)}
                          {isUser && !msg.info.id.startsWith("local-") && (
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ width: 20, height: 20 }}
                              title={t(lang, "revertToHere")}
                              onClick={() => void handleRevertTo(msg.info.id)}
                            >
                              <RotateCcw size={11} />
                            </button>
                          )}
                          {!isUser && (
                            <button
                              type="button"
                              className="btn btn-icon btn-ghost"
                              style={{ width: 20, height: 20 }}
                              title={t(lang, "forkSession")}
                              onClick={() => void handleForkFromMessage(msgIdx)}
                            >
                              <GitFork size={11} />
                            </button>
                          )}
                        </span>
                      </div>

                      {compactChatMode ? (
                        <CompactPartsGroup parts={extraParts} lang={lang} />
                      ) : (
                        extraParts.map((part) => <CollapsiblePart key={part.id} part={part} lang={lang} />)
                      )}

                      {fileParts.length > 0 && (
                        <div className="attachment-strip" style={{ marginBottom: 8 }}>
                          {fileParts.map((fp) => (
                            <div key={fp.id} className="attachment-chip">
                              {fp.mime?.startsWith("image/") && fp.url && (
                                <img src={fp.url} alt={fp.filename || "attachment"} className="attachment-thumb" />
                              )}
                              <span>{fp.filename || "file"}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {textParts.map((part) => (
                        <MarkdownView
                          key={part.id}
                          text={part.text || ""}
                          copyLabel={t(lang, "copyCode")}
                          copiedLabel={t(lang, "copied")}
                          onCopied={(m) => onNotify(m, "success")}
                        />
                      ))}

                      {msg.info.error?.message && (
                        <div style={{ color: "var(--red)", marginTop: 8, fontSize: 12.5 }}>
                          {msg.info.error.message}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}

              {activePerms.map((perm) => (
                <div key={perm.id} className="prompt-card">
                  <div className="prompt-card-title">
                    <ShieldAlert size={16} color="var(--amber)" />
                    <span>
                      {t(lang, "permissionTitle")}: <code>{perm.permission}</code>
                    </span>
                  </div>
                  {perm.patterns.length > 0 && <pre className="mono-pre">{perm.patterns.join("\n")}</pre>}
                  <div className="prompt-actions">
                    <button
                      type="button"
                      className="btn btn-success btn-sm"
                      onClick={() => void handlePermissionReply(perm, "once")}
                    >
                      {t(lang, "allowOnce")}
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void handlePermissionReply(perm, "always")}
                    >
                      {t(lang, "allowAlways")}
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => void handlePermissionReply(perm, "reject")}
                    >
                      {t(lang, "reject")}
                    </button>
                  </div>
                </div>
              ))}

              {activeQuestions.map((q) => (
                <QuestionCard
                  key={q.id}
                  question={q}
                  lang={lang}
                  onReply={handleQuestionReply}
                  onReject={handleQuestionReject}
                />
              ))}

              {activeBusy && (
                <div className="msg-row">
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--cyan)", fontSize: 12.5 }}>
                    <Loader2 size={14} className="spin" />
                    <span>{t(lang, "sessionBusy")}</span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </>
          )}
        </div>

        {/* Composer */}
        <div className="composer-wrap">
          <div className="composer-inner" style={{ position: "relative" }}>
            {/* Prompt Queue Panel */}
            {activeQueue.length > 0 && (
              <div className="queue-box">
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--cyan)" }}>
                  {t(lang, "promptQueueTitle", { count: activeQueue.length })}
                </div>
                {activeQueue.map((item) => (
                  <div key={item.id} className="queue-item">
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                      {item.text || `[${item.attachments.length} files]`}
                    </span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => handleEditQueued(item)}
                        title={t(lang, "rename")}
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void handleForceSendQueued(item)}
                      >
                        {t(lang, "sendNow")}
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-danger"
                        style={{ width: 24, height: 24 }}
                        onClick={() =>
                          setPromptQueue((prev) => ({
                            ...prev,
                            [activeSessionId!]: (prev[activeSessionId!] || []).filter((q) => q.id !== item.id),
                          }))
                        }
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* / Commands or @ Smart Contexts + Files Popup */}
            {activePopupKind && (
              <div className="composer-popup">
                <div className="composer-popup-head">
                  {activePopupKind === "slash"
                    ? t(lang, "slashCommandsHint")
                    : `${t(lang, "smartContexts")} / ${t(lang, "fileMentionHint")}`}
                </div>
                {activePopupKind === "slash"
                  ? filteredSlashCommands.map((cmd, idx) => (
                      <button
                        key={cmd.name}
                        type="button"
                        className={`composer-popup-item ${idx === popupIndex ? "active" : ""}`}
                        onMouseEnter={() => setPopupIndex(idx)}
                        onClick={() => applyPopupSelection(idx)}
                      >
                        <strong style={{ fontFamily: "var(--font-mono)" }}>/{cmd.name}</strong>
                        {cmd.description && (
                          <span style={{ color: "var(--muted)", fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                            {cmd.description}
                          </span>
                        )}
                      </button>
                    ))
                  : mentionItems.map((item, idx) => (
                      <button
                        key={`${item.kind}-${item.value}`}
                        type="button"
                        className={`composer-popup-item ${idx === popupIndex ? "active" : ""}`}
                        onMouseEnter={() => setPopupIndex(idx)}
                        onClick={() => applyPopupSelection(idx)}
                      >
                        <strong style={{ fontFamily: "var(--font-mono)", fontSize: 12 }}>{item.value}</strong>
                        {item.desc && <span style={{ color: "var(--muted)", fontSize: 11.5 }}>{item.desc}</span>}
                      </button>
                    ))}
              </div>
            )}

            <div className="composer-toolbar">
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {agents.length > 0 && (
                  <select
                    className="select"
                    value={selectedAgent}
                    onChange={(e) => setSelectedAgent(e.target.value)}
                    title={t(lang, "agentTabHint")}
                    aria-label={t(lang, "agentLabel")}
                  >
                    {agents.map((ag) => (
                      <option key={ag.name} value={ag.name}>
                        {t(lang, "agentLabel")}: {ag.name}
                      </option>
                    ))}
                  </select>
                )}

                <DesktopModelPicker lang={lang} models={models} selectedKey={selectedModelKey}
                  onSelect={(key) => {
                    setSelectedModelKey(key)
                    setSelectedVariant("")
                  }} />

                {selectedModel && selectedModel.variants.length > 0 && (
                  <select
                    className="select"
                    value={selectedVariant}
                    onChange={(e) => setSelectedVariant(e.target.value)}
                    aria-label={t(lang, "variantLabel")}
                  >
                    <option value="">
                      {t(lang, "variantLabel")}: {t(lang, "defaultModel")}
                    </option>
                    {selectedModel.variants.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {agents.length > 1 && (
                <span style={{ fontSize: 11, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Sparkles size={11} color="var(--magenta)" />
                  {t(lang, "agentTabHint")}
                </span>
              )}
            </div>

            {attachments.length > 0 && (
              <div className="attachment-strip">
                {attachments.map((att, idx) => (
                  <div key={`${att.name}-${idx}`} className="attachment-chip">
                    {att.mime.startsWith("image/") && (
                      <img src={att.dataUrl} alt={att.name} className="attachment-thumb" />
                    )}
                    <span>{att.name}</span>
                    <button
                      type="button"
                      className="btn btn-icon btn-ghost"
                      style={{ width: 18, height: 18, padding: 0 }}
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="composer-box">
              <button
                type="button"
                className="btn btn-icon"
                style={{ height: 44, width: 38 }}
                onClick={() => void handlePickAttachments()}
                title={t(lang, "attachFiles")}
              >
                <Paperclip size={16} />
              </button>

              <button
                type="button"
                className={`btn btn-icon ${recordingVoice ? "voice-recording" : ""}`}
                style={{ height: 44, width: 38 }}
                onClick={toggleVoiceInput}
                title={recordingVoice ? t(lang, "voiceStop") : t(lang, "voiceStart")}
              >
                {recordingVoice ? <MicOff size={16} /> : <Mic size={16} />}
              </button>

              <textarea
                ref={textareaRef}
                className="composer-textarea"
                rows={2}
                placeholder={t(lang, "messagePlaceholder")}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onPaste={(e) => void handlePaste(e)}
                onKeyDown={(e) => {
                  if (activePopupKind) {
                    const count = activePopupKind === "slash" ? filteredSlashCommands.length : mentionItems.length
                    if (e.key === "ArrowDown") {
                      e.preventDefault()
                      setPopupIndex((i) => (i + 1) % Math.max(1, count))
                      return
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault()
                      setPopupIndex((i) => (i - 1 + Math.max(1, count)) % Math.max(1, count))
                      return
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault()
                      if (activePopupKind === "slash" && e.key === "Enter") {
                        const picked = filteredSlashCommands[popupIndex]
                        if (picked && draft.trim() === `/${picked.name}`) {
                          void handleSend()
                          return
                        }
                      }
                      applyPopupSelection(popupIndex)
                      return
                    }
                    if (e.key === "Escape") {
                      e.preventDefault()
                      setFileSuggestions([])
                      return
                    }
                  }

                  if (e.key === "Tab" && !e.ctrlKey && !e.altKey) {
                    if (agents.length > 1) {
                      e.preventDefault()
                      cycleAgent()
                      return
                    }
                  }

                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
              />

              {activeBusy && !draft.trim() && attachments.length === 0 ? (
                <button type="button" className="btn btn-danger" style={{ height: 44 }} onClick={() => void handleStop()}>
                  <Square size={15} />
                  {t(lang, "stop")}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 44 }}
                  disabled={(!draft.trim() && attachments.length === 0) || sending || !serverOnline}
                  onClick={() => void handleSend()}
                >
                  <Send size={15} />
                  {!sending || preparing === 0 ? t(lang, "send") : pcText(lang, "preparing")}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Slide-over Session Diff / Review Panel */}
      {diffOpen && activeSessionId && (
        <SessionDiffPanel
          lang={lang}
          sessionId={activeSessionId}
          directory={effectiveDir}
          onClose={() => setDiffOpen(false)}
          onNotify={onNotify}
        />
      )}

      {/* New Git Worktree Session Modal (with baseBranch) */}
      {worktreeModalOpen && (
        <div className="modal-backdrop" onClick={() => setWorktreeModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <GitFork size={15} color="var(--cyan)" />
                {t(lang, "newWorktreeSession")}
              </strong>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => setWorktreeModalOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                  {t(lang, "worktreeBranchPrompt")}
                </label>
                <input
                  className="input"
                  autoFocus
                  value={worktreeBranchName}
                  onChange={(e) => setWorktreeBranchName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleConfirmWorktreeSession()
                  }}
                />
              </div>
              <div>
                <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                  {t(lang, "baseBranchLabel")}
                </label>
                <select
                  className="select"
                  style={{ width: "100%" }}
                  value={worktreeBaseBranch}
                  onChange={(e) => setWorktreeBaseBranch(e.target.value)}
                >
                  <option value="">HEAD</option>
                  {worktreeBranches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setWorktreeModalOpen(false)}>
                  {t(lang, "cancel")}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!worktreeBranchName.trim()}
                  onClick={() => void handleConfirmWorktreeSession()}
                >
                  {t(lang, "confirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
