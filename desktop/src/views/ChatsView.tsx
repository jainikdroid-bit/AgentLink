import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Wrench,
  Brain,
  HelpCircle,
  Wifi,
  WifiOff,
} from "lucide-react"
import { t, type Lang } from "../i18n"
import { MarkdownView } from "../components/MarkdownView"
import { buildMergePrompt } from "../lib/session-merge"
import {
  abortSession,
  createSession,
  deleteSession,
  getSessionMessages,
  listModels,
  listPendingForSession,
  listSessions,
  rejectQuestion,
  replyPermission,
  replyQuestion,
  sendSessionPrompt,
  subscribeOpenCodeEvents,
  type MessagePart,
  type MessageWithParts,
  type ModelItem,
  type PendingPermission,
  type PendingQuestion,
  type SessionInfo,
} from "../lib/opencode-client"

interface ChatsViewProps {
  lang: Lang
  workspaceDir: string
  serverOnline: boolean
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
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
  const d = new Date(ms)
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

const CollapsiblePart: React.FC<{
  part: MessagePart
  lang: Lang
}> = ({ part, lang }) => {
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
          {field.question && <div style={{ color: "var(--muted)", fontSize: 12 }}>{field.question}</div>}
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

export const ChatsView: React.FC<ChatsViewProps> = ({ lang, workspaceDir, serverOnline, onNotify }) => {
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [search, setSearch] = useState("")
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<MessageWithParts[]>([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [busySessions, setBusySessions] = useState<Record<string, boolean>>({})
  const [permissions, setPermissions] = useState<Record<string, PendingPermission[]>>({})
  const [questions, setQuestions] = useState<Record<string, PendingQuestion[]>>({})
  const [sseConnected, setSseConnected] = useState(false)

  // Multi-select
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [merging, setMerging] = useState(false)

  // Models & composer
  const [models, setModels] = useState<ModelItem[]>([])
  const [selectedModelKey, setSelectedModelKey] = useState("")
  const [selectedVariant, setSelectedVariant] = useState("")
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const activeIdRef = useRef<string | null>(null)
  activeIdRef.current = activeSessionId

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  )

  const effectiveDir = activeSession?.directory || workspaceDir || undefined

  const selectedModel = useMemo(() => {
    if (!selectedModelKey) return null
    return models.find((m) => `${m.providerID}::${m.modelID}` === selectedModelKey) ?? null
  }, [models, selectedModelKey])

  const loadAllSessions = useCallback(async () => {
    setLoadingSessions(true)
    try {
      const list = await listSessions(workspaceDir || undefined)
      setSessions(list)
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
  }, [workspaceDir, serverOnline, lang, onNotify])

  const loadModelsCatalog = useCallback(async () => {
    try {
      const list = await listModels(workspaceDir || undefined)
      setModels(list)
    } catch {
      // keep existing catalog
    }
  }, [workspaceDir])

  const loadMessagesAndPending = useCallback(
    async (sid: string, dir?: string) => {
      setLoadingMessages(true)
      try {
        const [msgs, pending] = await Promise.all([
          getSessionMessages(sid, dir),
          listPendingForSession(sid, dir).catch(() => ({ permissions: [], questions: [] })),
        ])
        if (activeIdRef.current === sid) {
          setMessages(msgs)
        }
        setPermissions((prev) => ({ ...prev, [sid]: pending.permissions }))
        setQuestions((prev) => ({ ...prev, [sid]: pending.questions }))
      } catch (err) {
        onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
      } finally {
        setLoadingMessages(false)
      }
    },
    [lang, onNotify],
  )

  useEffect(() => {
    void loadAllSessions()
    void loadModelsCatalog()
  }, [loadAllSessions, loadModelsCatalog, serverOnline])

  useEffect(() => {
    if (!activeSessionId) {
      setMessages([])
      return
    }
    const dir = sessions.find((s) => s.id === activeSessionId)?.directory || workspaceDir || undefined
    void loadMessagesAndPending(activeSessionId, dir)
  }, [activeSessionId, workspaceDir])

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
            setBusySessions((prev) => ({ ...prev, [sid]: stType === "busy" }))
            if (stType === "idle" && activeIdRef.current === sid) {
              void loadMessagesAndPending(sid, workspaceDir || undefined)
            }
            break
          }
          case "session.created": {
            const info = props.info as SessionInfo | undefined
            if (!info?.id) break
            setSessions((prev) => (prev.some((s) => s.id === info.id) ? prev : [info, ...prev]))
            break
          }
          case "session.updated": {
            const info = props.info as SessionInfo | undefined
            if (!info?.id) break
            setSessions((prev) =>
              prev.map((s) => (s.id === info.id ? { ...s, ...info } : s)),
            )
            break
          }
          case "message.updated": {
            const info = props.info
            if (!info?.id || info.sessionID !== activeIdRef.current) break
            setMessages((prev) => {
              const idx = prev.findIndex((m) => m.info.id === info.id)
              if (idx >= 0) {
                const next = [...prev]
                next[idx] = { ...next[idx], info: { ...next[idx].info, ...info } }
                return next
              }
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
              patterns: Array.isArray(props.patterns) ? props.patterns : Array.isArray(props.resources) ? props.resources : [],
              metadata: props.metadata,
            }
            setPermissions((prev) => {
              const list = prev[sid] || []
              if (list.some((p) => p.id === id)) return prev
              return { ...prev, [sid]: [...list, perm] }
            })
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
  }, [serverOnline, workspaceDir, loadMessagesAndPending, lang, onNotify])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages.length, activeSessionId])

  const filteredSessions = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return sessions
    return sessions.filter(
      (s) =>
        (s.title || "").toLowerCase().includes(q) ||
        (s.directory || "").toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q),
    )
  }, [sessions, search])

  const handleCreateSession = async () => {
    try {
      const created = await createSession(undefined, workspaceDir || undefined)
      setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)])
      setActiveSessionId(created.id)
      setMessages([])
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleDeleteOne = async (sid: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!window.confirm(t(lang, "confirmDeleteOne"))) return
    try {
      await deleteSession(sid, workspaceDir || undefined)
      setSessions((prev) => prev.filter((s) => s.id !== sid))
      if (activeSessionId === sid) {
        setActiveSessionId(null)
        setMessages([])
      }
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
      setSessions((prev) => prev.filter((s) => !removed.has(s.id)))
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
      const newSession = await createSession(title, workspaceDir || undefined)
      setSessions((prev) => [newSession, ...prev])
      setActiveSessionId(newSession.id)
      setSelectedIds([])
      setSelectMode(false)
      setBusySessions((prev) => ({ ...prev, [newSession.id]: true }))
      await sendSessionPrompt(newSession.id, built.text, {
        directory: workspaceDir || undefined,
        model: selectedModel ? { providerID: selectedModel.providerID, modelID: selectedModel.modelID } : undefined,
        variant: selectedVariant || undefined,
      })
      onNotify(title, "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setMerging(false)
    }
  }

  const handleSend = async () => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true)
    try {
      let sid = activeSessionId
      if (!sid) {
        const created = await createSession(undefined, workspaceDir || undefined)
        setSessions((prev) => [created, ...prev])
        setActiveSessionId(created.id)
        sid = created.id
      }
      setDraft("")
      const optimisticId = `local-${Date.now()}`
      setMessages((prev) => [
        ...prev,
        {
          info: { id: optimisticId, sessionID: sid!, role: "user", time: { created: Date.now() } },
          parts: [{ id: `${optimisticId}-t`, messageID: optimisticId, type: "text", text }],
        },
      ])
      setBusySessions((prev) => ({ ...prev, [sid!]: true }))
      await sendSessionPrompt(sid, text, {
        directory: effectiveDir,
        model: selectedModel ? { providerID: selectedModel.providerID, modelID: selectedModel.modelID } : undefined,
        variant: selectedVariant || undefined,
      })
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setSending(false)
    }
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

  const activeBusy = !!(activeSessionId && busySessions[activeSessionId])
  const activePerms = activeSessionId ? permissions[activeSessionId] || [] : []
  const activeQuestions = activeSessionId ? questions[activeSessionId] || [] : []

  return (
    <div className="split-view">
      {/* Sessions Column */}
      <aside className="middle-pane">
        <div className="middle-header">
          <div className="middle-header-row">
            <span className="pane-title">{t(lang, "sessionsTitle")}</span>
            <div style={{ display: "flex", gap: 4 }}>
              <button
                type="button"
                className={`btn btn-sm ${selectMode ? "btn-primary" : "btn-ghost"}`}
                onClick={() => {
                  setSelectMode((v) => !v)
                  setSelectedIds([])
                }}
              >
                <CheckSquare size={13} />
                {selectMode ? t(lang, "exitMultiSelect") : t(lang, "multiSelect")}
              </button>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => void loadAllSessions()} title={t(lang, "refresh")}>
                <RefreshCw size={14} className={loadingSessions ? "spin" : ""} />
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => void handleCreateSession()}>
                <Plus size={14} />
                {t(lang, "newSession")}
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
          {filteredSessions.length === 0 ? (
            <div className="empty-state" style={{ padding: 20 }}>
              <MessageSquare size={26} opacity={0.4} />
              <div style={{ fontWeight: 600 }}>{t(lang, "noSessions")}</div>
              <div style={{ fontSize: 12 }}>{t(lang, "noSessionsHint")}</div>
            </div>
          ) : (
            filteredSessions.map((s) => {
              const isSelected = selectedIds.includes(s.id)
              const isActive = activeSessionId === s.id
              const isBusy = !!busySessions[s.id]
              return (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={0}
                  className={`list-card ${isActive ? "active" : ""}`}
                  onClick={() => {
                    if (selectMode) toggleSelectId(s.id)
                    else setActiveSessionId(s.id)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      if (selectMode) toggleSelectId(s.id)
                      else setActiveSessionId(s.id)
                    }
                  }}
                >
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
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        style={{ width: 22, height: 22 }}
                        onClick={(e) => void handleDeleteOne(s.id, e)}
                        title={t(lang, "delete")}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                  <div className="list-card-meta">
                    <span className="list-card-path">{s.directory || "—"}</span>
                    <span>{formatTime(s.time?.updated || s.time?.created)}</span>
                  </div>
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

      {/* Main Chat Pane */}
      <section className="work-pane">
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
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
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

        <div className="chat-messages">
          {!activeSessionId ? (
            <div className="empty-state">
              <MessageSquare size={36} opacity={0.35} />
              <div>{t(lang, "selectSessionHint")}</div>
              <button type="button" className="btn btn-primary" onClick={() => void handleCreateSession()}>
                <Plus size={15} />
                {t(lang, "newSession")}
              </button>
            </div>
          ) : loadingMessages && messages.length === 0 ? (
            <div className="empty-state">
              <Loader2 size={26} className="spin" color="var(--cyan)" />
              <span>{t(lang, "loading")}</span>
            </div>
          ) : (
            <>
              {messages.map((msg) => {
                const isUser = msg.info.role === "user"
                const textParts = msg.parts.filter((p) => p.type === "text" && p.text)
                const extraParts = msg.parts.filter((p) => p.type === "reasoning" || p.type === "tool")
                return (
                  <div key={msg.info.id} className="msg-row">
                    <div className={`msg-bubble ${isUser ? "user" : "assistant"}`}>
                      <div className="msg-head">
                        <span className="msg-role">{isUser ? t(lang, "you") : t(lang, "assistant")}</span>
                        <span>
                          {msg.info.modelID ? `${msg.info.modelID} · ` : ""}
                          {formatTime(msg.info.time?.created)}
                        </span>
                      </div>

                      {extraParts.map((part) => (
                        <CollapsiblePart key={part.id} part={part} lang={lang} />
                      ))}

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
                  {perm.patterns.length > 0 && (
                    <pre className="mono-pre">{perm.patterns.join("\n")}</pre>
                  )}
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
          <div className="composer-inner">
            <div className="composer-toolbar">
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <select
                  className="select"
                  value={selectedModelKey}
                  onChange={(e) => {
                    setSelectedModelKey(e.target.value)
                    setSelectedVariant("")
                  }}
                  aria-label={t(lang, "modelLabel")}
                >
                  <option value="">
                    {t(lang, "modelLabel")}: {t(lang, "defaultModel")}
                  </option>
                  {models.map((m) => (
                    <option key={`${m.providerID}::${m.modelID}`} value={`${m.providerID}::${m.modelID}`}>
                      {m.providerName} / {m.name}
                    </option>
                  ))}
                </select>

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
            </div>

            <div className="composer-box">
              <textarea
                className="composer-textarea"
                rows={2}
                placeholder={t(lang, "messagePlaceholder")}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault()
                    void handleSend()
                  }
                }}
              />
              {activeBusy ? (
                <button type="button" className="btn btn-danger" style={{ height: 44 }} onClick={() => void handleStop()}>
                  <Square size={15} />
                  {t(lang, "stop")}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 44 }}
                  disabled={!draft.trim() || sending || !serverOnline}
                  onClick={() => void handleSend()}
                >
                  <Send size={15} />
                  {t(lang, "send")}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
