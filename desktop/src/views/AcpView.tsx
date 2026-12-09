import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Loader2,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  Wrench,
} from "lucide-react"
import { t, type Lang } from "../i18n"
import { MarkdownView } from "../components/MarkdownView"
import { DiffViewer } from "../components/DiffViewer"
import {
  fetchAcpAgents,
  sendAcpMessage,
  startAcpAgent,
  stopAcpAgent,
  type AcpAgentInfo,
  type AcpRunningAgent,
} from "../lib/opencode-client"
import {
  cancelNotification,
  initialAcpState,
  nextHandshakeStep,
  parseAcpSseMessage,
  permissionResponse,
  promptRequest,
  reduceAcp,
  setModeRequest,
  setModelRequest,
  unsupportedRequestReply,
  type AcpChatItem,
  type AcpState,
  type ToolCall,
} from "../lib/acp-protocol"

interface AcpViewProps {
  lang: Lang
  workspaceDir: string
  localConnection: boolean
  launcherOnline: boolean
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

function buildSimpleDiff(oldText: string | null, newText: string, filePath: string): string {
  const header = `--- a/${filePath}\n+++ b/${filePath}\n@@ -1 +1 @@\n`
  const oldLines = (oldText || "").split("\n").map((l) => `-${l}`)
  const newLines = newText.split("\n").map((l) => `+${l}`)
  return header + [...(oldText !== null ? oldLines : []), ...newLines].join("\n")
}

const AcpToolCard: React.FC<{ call: ToolCall; lang: Lang }> = ({ call, lang }) => {
  const [open, setOpen] = useState(false)
  const badgeClass =
    call.status === "completed"
      ? "badge-green"
      : call.status === "failed"
        ? "badge-red"
        : call.status === "in_progress"
          ? "badge-cyan"
          : "badge-amber"

  return (
    <div className="collapsible">
      <button type="button" className="collapsible-head" onClick={() => setOpen((v) => !v)}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Wrench size={14} color="var(--cyan)" />
          <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {call.title}
          </span>
        </span>
        <span className={`badge ${badgeClass}`}>{call.status}</span>
      </button>
      {open && (
        <div className="collapsible-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {call.locations.length > 0 && (
            <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--muted)" }}>
              {call.locations.map((loc, idx) => (
                <div key={idx}>
                  {loc.path}
                  {loc.line ? `:${loc.line}` : ""}
                </div>
              ))}
            </div>
          )}
          {call.content.map((c, idx) => {
            if (c.kind === "text") {
              return (
                <pre key={idx} className="mono-pre">
                  {c.text}
                </pre>
              )
            }
            if (c.kind === "diff") {
              return (
                <DiffViewer
                  key={idx}
                  diff={buildSimpleDiff(c.oldText, c.newText, c.path)}
                  emptyLabel={t(lang, "emptyDiff")}
                />
              )
            }
            return (
              <div key={idx} className="badge">
                terminal: {c.terminalId}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const AcpThoughtCard: React.FC<{ text: string; lang: Lang }> = ({ text, lang }) => {
  const [open, setOpen] = useState(false)
  return (
    <div className="collapsible">
      <button type="button" className="collapsible-head" onClick={() => setOpen((v) => !v)}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Brain size={14} color="var(--magenta)" />
          <span>{t(lang, "thinking")}</span>
        </span>
        <span className="badge">{text.length} ch</span>
      </button>
      {open && (
        <div className="collapsible-body">
          <pre className="mono-pre" style={{ color: "var(--muted)" }}>
            {text}
          </pre>
        </div>
      )}
    </div>
  )
}

export const AcpView: React.FC<AcpViewProps> = ({ lang, workspaceDir, localConnection, launcherOnline, onNotify }) => {
  const [agents, setAgents] = useState<AcpAgentInfo[]>([])
  const [running, setRunning] = useState<AcpRunningAgent[]>([])
  const [loading, setLoading] = useState(false)
  const [startingAgent, setStartingAgent] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [acpState, setAcpState] = useState<AcpState>(initialAcpState)
  const [draft, setDraft] = useState("")
  const [handoff, setHandoff] = useState<{ key: string; text: string } | null>(null)
  const [loadingHandoff, setLoadingHandoff] = useState(false)

  const handshakeSentRef = useRef<string>("")
  const endRef = useRef<HTMLDivElement | null>(null)

  const activeAgent = useMemo(() => running.find((r) => r.id === activeId) ?? null, [running, activeId])
  const handoffKey = localConnection && activeAgent && workspaceDir && activeAgent.cwd === workspaceDir
    ? JSON.stringify([activeAgent.id, workspaceDir])
    : null
  const attachedHandoff = handoffKey && handoff?.key === handoffKey ? handoff.text : null

  const loadAgents = useCallback(async () => {
    if (!launcherOnline) return
    setLoading(true)
    try {
      const res = await fetchAcpAgents()
      setAgents(res.agents)
      setRunning(res.running)
      if (!activeId && res.running.length > 0) {
        const firstLive = res.running.find((r) => !r.exited) || res.running[0]
        setActiveId(firstLive.id)
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setLoading(false)
    }
  }, [launcherOnline, activeId, lang, onNotify])

  useEffect(() => {
    void loadAgents()
  }, [loadAgents])

  // Subscribe to ACP SSE stream for active running agent
  useEffect(() => {
    if (!activeId || !launcherOnline) {
      setAcpState(initialAcpState)
      return
    }
    setAcpState(initialAcpState)
    handshakeSentRef.current = ""

    const unsub = window.agentLink.subscribeSse(
      { target: "launcher", path: `/acp/${encodeURIComponent(activeId)}/events?from=0` },
      (msg) => {
        if (msg.type === "event") {
          const ev = parseAcpSseMessage(msg.event || "message", msg.data || "", msg.id)
          if (!ev) return
          if (ev.kind === "out") {
            const reply = unsupportedRequestReply(ev.msg)
            if (reply) {
              void sendAcpMessage(activeId, reply).catch(() => {})
            }
          }
          setAcpState((prev) => reduceAcp(prev, ev))
        }
      },
    )

    return unsub
  }, [activeId, launcherOnline])

  // Progress ACP handshake automatically once backlog replay finishes
  useEffect(() => {
    if (!activeId || !activeAgent) return
    const step = nextHandshakeStep(acpState, activeAgent.cwd || workspaceDir || ".")
    if (!step) return
    const key = `${activeId}:${acpState.handshake}:${step.id}:${step.method}`
    if (handshakeSentRef.current === key) return
    handshakeSentRef.current = key
    void sendAcpMessage(activeId, step).catch((err) => {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    })
  }, [acpState, activeId, activeAgent, workspaceDir, lang, onNotify])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [acpState.items.length, acpState.pendingPermissions.length])

  const handleStartAgent = async (agentId: string) => {
    setStartingAgent(agentId)
    try {
      const started = await startAcpAgent(agentId, workspaceDir || undefined)
      await loadAgents()
      setActiveId(started.id)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setStartingAgent(null)
    }
  }

  const handleStopAgent = async (id: string) => {
    try {
      await stopAcpAgent(id)
      await loadAgents()
      if (activeId === id) {
        setActiveId(null)
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const attachHandoff = async () => {
    if (!handoffKey || loadingHandoff) return
    setLoadingHandoff(true)
    try {
      const result = await window.agentLink.readProjectRules({ dir: workspaceDir, fileName: ".agentlink-handoff.md" })
      if (!result.ok) throw new Error(t(lang, "acpHandoffUnavailable"))
      const text = result.files[0]?.text.trim()
      if (!text) {
        onNotify(t(lang, "acpHandoffEmpty"), "info")
        return
      }
      setHandoff({ key: handoffKey, text })
    } catch {
      onNotify(t(lang, "acpHandoffUnavailable"), "error")
    } finally {
      setLoadingHandoff(false)
    }
  }

  const handleSend = async () => {
    const text = draft.trim()
    if (!text || !activeId || !acpState.sessionId || acpState.busy) return
    setDraft("")
    try {
      const prompt = attachedHandoff
        ? `${text}\n\n--- .agentlink-handoff.md ---\n${attachedHandoff}\n---`
        : text
      await sendAcpMessage(activeId, promptRequest(acpState.nextId, acpState.sessionId, prompt))
      if (attachedHandoff) setHandoff((previous) => previous?.key === handoffKey ? null : previous)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleCancel = async () => {
    if (!activeId || !acpState.sessionId) return
    try {
      await sendAcpMessage(activeId, cancelNotification(acpState.sessionId))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handlePermission = async (requestId: number | string, optionId: string | null) => {
    if (!activeId) return
    try {
      await sendAcpMessage(activeId, permissionResponse(requestId, optionId))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleModeChange = async (modeId: string) => {
    if (!activeId || !acpState.sessionId || !modeId) return
    try {
      await sendAcpMessage(activeId, setModeRequest(acpState.nextId, acpState.sessionId, modeId))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleModelChange = async (value: string) => {
    if (!activeId || !acpState.sessionId || !acpState.modelConfig || !value) return
    try {
      await sendAcpMessage(activeId, setModelRequest(acpState.nextId, acpState.sessionId, acpState.modelConfig.id, value))
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const renderItem = (item: AcpChatItem) => {
    switch (item.type) {
      case "user":
        return (
          <div key={item.id} className="msg-row">
            <div className="msg-bubble user">
              <div className="msg-head">
                <span className="msg-role">{t(lang, "you")}</span>
              </div>
              <MarkdownView text={item.text} copyLabel={t(lang, "copyCode")} copiedLabel={t(lang, "copied")} />
            </div>
          </div>
        )
      case "agent":
        return (
          <div key={item.id} className="msg-row">
            <div className="msg-bubble assistant">
              <div className="msg-head">
                <span className="msg-role">{acpState.agentName || activeAgent?.name || "ACP"}</span>
              </div>
              <MarkdownView
                text={item.text}
                copyLabel={t(lang, "copyCode")}
                copiedLabel={t(lang, "copied")}
                onCopied={(m) => onNotify(m, "success")}
              />
            </div>
          </div>
        )
      case "thought":
        return (
          <div key={item.id} className="msg-row">
            <AcpThoughtCard text={item.text} lang={lang} />
          </div>
        )
      case "tool":
        return (
          <div key={item.id} className="msg-row">
            <AcpToolCard call={item.call} lang={lang} />
          </div>
        )
      case "plan":
        return (
          <div key={item.id} className="msg-row">
            <div className="plan-box">
              <div style={{ fontWeight: 700, fontSize: 12.5, color: "var(--cyan)" }}>{t(lang, "acpPlan")}</div>
              {item.entries.map((entry, idx) => (
                <div key={idx} className="plan-item">
                  {entry.status === "completed" ? (
                    <CheckCircle2 size={14} color="var(--green)" style={{ marginTop: 2, flexShrink: 0 }} />
                  ) : entry.status === "in_progress" ? (
                    <Loader2 size={14} className="spin" color="var(--cyan)" style={{ marginTop: 2, flexShrink: 0 }} />
                  ) : (
                    <Circle size={14} color="var(--muted)" style={{ marginTop: 2, flexShrink: 0 }} />
                  )}
                  <span style={{ opacity: entry.status === "completed" ? 0.72 : 1 }}>{entry.content}</span>
                </div>
              ))}
            </div>
          </div>
        )
      case "notice":
        return (
          <div key={item.id} className="msg-row">
            <div
              className="badge"
              style={{
                alignSelf: "flex-start",
                color: item.tone === "error" ? "var(--red)" : "var(--amber)",
                borderColor: item.tone === "error" ? "var(--red)" : "var(--amber)",
              }}
            >
              {item.text}
            </div>
          </div>
        )
    }
  }

  const handshakeBadge = () => {
    if (acpState.exit) return <span className="badge badge-red">{t(lang, "acpExited", { code: acpState.exit.code ?? "?" })}</span>
    if (acpState.handshake === "done") return <span className="badge badge-green">{t(lang, "acpHandshakeReady")}</span>
    if (acpState.handshake === "auth-required") return <span className="badge badge-amber">{t(lang, "acpHandshakeAuth")}</span>
    if (acpState.handshake === "failed") return <span className="badge badge-red">{acpState.error || "Failed"}</span>
    return (
      <span className="badge badge-cyan">
        <Loader2 size={11} className="spin" />
        {acpState.handshake === "creating" ? t(lang, "acpHandshakeSession") : t(lang, "acpHandshakeInit")}
      </span>
    )
  }

  return (
    <div className="split-view">
      {/* Agents Sidebar */}
      <aside className="middle-pane">
        <div className="middle-header">
          <div className="middle-header-row">
            <span className="pane-title">{t(lang, "acpTitle")}</span>
            <button type="button" className="btn btn-icon btn-ghost" onClick={() => void loadAgents()} title={t(lang, "refresh")}>
              <RefreshCw size={14} className={loading ? "spin" : ""} />
            </button>
          </div>
          {workspaceDir && (
            <div className="list-card-path" title={workspaceDir}>
              {t(lang, "acpCwdHint")}: {workspaceDir}
            </div>
          )}
        </div>

        <div className="middle-list">
          {!launcherOnline ? (
            <div className="empty-state" style={{ padding: 20 }}>
              <Bot size={28} opacity={0.4} />
              <div style={{ fontSize: 12.5 }}>{t(lang, "acpLauncherRequired")}</div>
            </div>
          ) : (
            <>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--muted)", padding: "4px 6px", textTransform: "uppercase" }}>
                {t(lang, "acpRunning")} ({running.length})
              </div>
              {running.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--muted)", padding: "4px 8px 10px" }}>{t(lang, "acpNoRunning")}</div>
              ) : (
                running.map((proc) => (
                  <div
                    key={proc.id}
                    role="button"
                    tabIndex={0}
                    className={`list-card ${activeId === proc.id ? "active" : ""}`}
                    onClick={() => setActiveId(proc.id)}
                    onKeyDown={(e) => e.key === "Enter" && setActiveId(proc.id)}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <span className="list-card-title">{proc.name || proc.agent}</span>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleStopAgent(proc.id)
                        }}
                      >
                        <Square size={11} />
                        {t(lang, "acpStop")}
                      </button>
                    </div>
                    <div className="list-card-meta">
                      <span className="list-card-path">{proc.cwd}</span>
                      <span className={`badge ${proc.exited ? "badge-red" : "badge-green"}`}>
                        {proc.exited ? "exit" : "live"}
                      </span>
                    </div>
                  </div>
                ))
              )}

              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--muted)",
                  padding: "12px 6px 4px",
                  textTransform: "uppercase",
                  borderTop: "1px solid var(--border)",
                  marginTop: 6,
                }}
              >
                {t(lang, "acpInstalled")}
              </div>

              {agents.length === 0 ? (
                <div style={{ fontSize: 12, color: "var(--muted)", padding: "4px 8px" }}>{t(lang, "acpNoAgents")}</div>
              ) : (
                agents.map((ag) => (
                  <div key={ag.id} className="list-card" style={{ cursor: "default" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                      <div>
                        <div className="list-card-title">{ag.name}</div>
                        <div style={{ fontSize: 11, color: ag.installed ? "var(--green)" : "var(--muted)" }}>
                          {ag.installed ? ag.id : t(lang, "acpNotInstalled")}
                        </div>
                      </div>
                      {ag.installed && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={startingAgent === ag.id}
                          onClick={() => void handleStartAgent(ag.id)}
                        >
                          {startingAgent === ag.id ? <Loader2 size={12} className="spin" /> : <Play size={12} />}
                          {t(lang, "acpStart")}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </aside>

      {/* Active ACP Chat Pane */}
      <section className="work-pane">
        <header className="work-header">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              {activeAgent ? `${activeAgent.name || activeAgent.agent}` : t(lang, "acpTitle")}
            </div>
            {activeAgent && (
              <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "var(--font-mono)" }}>
                {activeAgent.cwd}
              </div>
            )}
          </div>
          {activeAgent && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {handshakeBadge()}
              {!activeAgent.exited && (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => void handleStopAgent(activeAgent.id)}>
                  <Square size={12} />
                  {t(lang, "acpStop")}
                </button>
              )}
            </div>
          )}
        </header>

        <div className="chat-messages">
          {!activeAgent ? (
            <div className="empty-state">
              <Bot size={38} opacity={0.35} />
              <div>{t(lang, "acpSelectAgent")}</div>
            </div>
          ) : (
            <>
              {acpState.error && (
                <div
                  className="prompt-card"
                  style={{ borderColor: "var(--red)", background: "rgba(255, 77, 109, 0.12)" }}
                >
                  <div className="prompt-card-title" style={{ color: "var(--red)" }}>
                    <ShieldAlert size={16} color="var(--red)" />
                    <span>{t(lang, "acpRunFailedBanner")}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--text)" }}>{acpState.error}</div>
                </div>
              )}

              {acpState.items.map(renderItem)}

              {acpState.pendingPermissions.map((perm) => (
                <div key={String(perm.requestId)} className="prompt-card">
                  <div className="prompt-card-title">
                    <ShieldAlert size={16} color="var(--amber)" />
                    <span>
                      {t(lang, "permissionTitle")}: {perm.title || perm.toolCallId}
                    </span>
                  </div>
                  <div className="prompt-actions">
                    {perm.options.map((opt) => (
                      <button
                        key={opt.optionId}
                        type="button"
                        className={`btn btn-sm ${
                          opt.kind.startsWith("reject")
                            ? "btn-danger"
                            : opt.kind === "allow_always"
                              ? "btn-primary"
                              : "btn-success"
                        }`}
                        onClick={() => void handlePermission(perm.requestId, opt.optionId)}
                      >
                        {opt.name}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      onClick={() => void handlePermission(perm.requestId, null)}
                    >
                      {t(lang, "cancel")}
                    </button>
                  </div>
                </div>
              ))}

              {acpState.busy && (
                <div className="msg-row">
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--cyan)", fontSize: 12.5 }}>
                    <Loader2 size={14} className="spin" />
                    <span>{t(lang, "sessionBusy")}</span>
                  </div>
                </div>
              )}

              <div ref={endRef} />
            </>
          )}
        </div>

        {activeAgent && (
          <div className="composer-wrap">
            <div className="composer-inner">
              {(acpState.modes.length > 0 || acpState.modelConfig) && (
                <div className="composer-toolbar">
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {acpState.modes.length > 0 && (
                      <select
                        className="select"
                        value={acpState.modeId}
                        onChange={(e) => void handleModeChange(e.target.value)}
                      >
                        {acpState.modes.map((m) => (
                          <option key={m.id} value={m.id}>
                            {t(lang, "acpMode")}: {m.name}
                          </option>
                        ))}
                      </select>
                    )}
                    {acpState.modelConfig && (
                      <select
                        className="select"
                        value={acpState.modelConfig.current}
                        onChange={(e) => void handleModelChange(e.target.value)}
                      >
                        {acpState.modelConfig.options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {t(lang, "modelLabel")}: {o.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              )}

              {handoffKey && !acpState.exit && (
                <div className="acp-handoff">
                  {attachedHandoff ? (
                    <>
                      <div className="acp-handoff-heading">
                        <strong>{t(lang, "acpHandoffPreview")}</strong>
                        <button type="button" className="btn btn-sm" onClick={() => setHandoff(null)}>
                          {t(lang, "acpHandoffRemove")}
                        </button>
                      </div>
                      <pre tabIndex={0}>{attachedHandoff}</pre>
                    </>
                  ) : (
                    <button type="button" className="btn btn-sm" disabled={loadingHandoff || acpState.busy || acpState.handshake !== "done"} onClick={() => void attachHandoff()}>
                      {t(lang, "acpHandoffAttach")}
                    </button>
                  )}
                </div>
              )}
              <div className="composer-box">
                <textarea
                  className="composer-textarea"
                  rows={2}
                  disabled={acpState.handshake !== "done" || !!acpState.exit}
                  placeholder={t(lang, "acpPromptPlaceholder")}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault()
                      void handleSend()
                    }
                  }}
                />
                {acpState.busy ? (
                  <button type="button" className="btn btn-danger" style={{ height: 44 }} onClick={() => void handleCancel()}>
                    <Square size={15} />
                    {t(lang, "stop")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 44 }}
                    disabled={!draft.trim() || acpState.handshake !== "done" || !!acpState.exit}
                    onClick={() => void handleSend()}
                  >
                    <Send size={15} />
                    {t(lang, "send")}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
