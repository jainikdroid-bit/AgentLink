import React, { useCallback, useEffect, useState } from "react"
import {
  BookOpen,
  Clock,
  FileText,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
} from "lucide-react"
import type {
  AutomationItem,
  AutomationSchedule,
  ProjectRuleFile,
  ProjectRuleFileName,
  PromptTemplate,
} from "../../shared/ipc-types"
import { t, type Lang } from "../i18n"

interface AutomationsViewProps {
  lang: Lang
  workspaceDir: string
  onPickWorkspace: () => void
  onInsertPrompt: (text: string) => void
  onOpenSession: (sessionId: string) => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

function formatDateTime(ms?: number | null): string {
  if (!ms) return "—"
  return new Date(ms).toLocaleString([], {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  lang,
  workspaceDir,
  onPickWorkspace,
  onInsertPrompt,
  onOpenSession,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<"automations" | "rules" | "prompts">("automations")

  // Automations state
  const [automations, setAutomations] = useState<AutomationItem[]>([])
  const [loadingAuto, setLoadingAuto] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [editAutoId, setEditAutoId] = useState<string | null>(null)
  const [autoName, setAutoName] = useState("")
  const [autoPrompt, setAutoPrompt] = useState("")
  const [autoDir, setAutoDir] = useState(workspaceDir)
  const [autoEnabled, setAutoEnabled] = useState(true)
  const [schedKind, setSchedKind] = useState<"interval" | "daily" | "once">("interval")
  const [intervalMin, setIntervalMin] = useState("60")
  const [dailyTime, setDailyTime] = useState("09:00")
  const [onceDate, setOnceDate] = useState("")

  // Project rules state
  const [rules, setRules] = useState<ProjectRuleFile[]>([])
  const [loadingRules, setLoadingRules] = useState(false)
  const [selectedRuleName, setSelectedRuleName] = useState<ProjectRuleFileName>("AGENTS.md")
  const [ruleDraft, setRuleDraft] = useState("")
  const [savingRule, setSavingRule] = useState(false)

  // Prompt library state
  const [prompts, setPrompts] = useState<PromptTemplate[]>([])
  const [editPromptId, setEditPromptId] = useState<string | null>(null)
  const [promptTitle, setPromptTitle] = useState("")
  const [promptText, setPromptText] = useState("")

  useEffect(() => {
    if (!editAutoId) setAutoDir(workspaceDir)
  }, [workspaceDir, editAutoId])

  const loadAutomations = useCallback(async () => {
    setLoadingAuto(true)
    try {
      const list = await window.agentLink.automations.list()
      setAutomations(list)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setLoadingAuto(false)
    }
  }, [lang, onNotify])

  const loadRules = useCallback(async () => {
    if (!workspaceDir) {
      setRules([])
      setRuleDraft("")
      return
    }
    setLoadingRules(true)
    try {
      const res = await window.agentLink.readProjectRules({ dir: workspaceDir })
      if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
      setRules(res.files)
      const current = res.files.find((f) => f.fileName === selectedRuleName) || res.files[0]
      if (current) {
        setSelectedRuleName(current.fileName)
        setRuleDraft(current.text)
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setLoadingRules(false)
    }
  }, [workspaceDir, selectedRuleName, lang, onNotify])

  const loadPrompts = useCallback(async () => {
    try {
      const list = await window.agentLink.prompts.list()
      setPrompts(list)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }, [lang, onNotify])

  useEffect(() => {
    void loadAutomations()
    void loadPrompts()
    const unsub = window.agentLink.automations.onRun((ev) => {
      setAutomations((prev) =>
        prev.map((a) => (a.id === ev.automation.id ? ev.automation : a)),
      )
    })
    return unsub
  }, [loadAutomations, loadPrompts])

  useEffect(() => {
    if (subTab === "rules") {
      void loadRules()
    }
  }, [subTab, loadRules])

  const resetAutoForm = () => {
    setEditAutoId(null)
    setAutoName("")
    setAutoPrompt("")
    setAutoDir(workspaceDir)
    setAutoEnabled(true)
    setSchedKind("interval")
    setIntervalMin("60")
    setDailyTime("09:00")
    setOnceDate("")
  }

  const startEditAuto = (item: AutomationItem) => {
    setEditAutoId(item.id)
    setAutoName(item.name)
    setAutoPrompt(item.prompt)
    setAutoDir(item.directory)
    setAutoEnabled(item.enabled)
    setSchedKind(item.schedule.kind)
    if (item.schedule.kind === "interval") setIntervalMin(String(item.schedule.intervalMinutes))
    else if (item.schedule.kind === "daily") setDailyTime(item.schedule.time)
    else if (item.schedule.kind === "once") {
      const d = new Date(item.schedule.runAt)
      const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      setOnceDate(iso)
    }
  }

  const handleSaveAutomation = async () => {
    if (!autoName.trim() || !autoPrompt.trim()) return
    let schedule: AutomationSchedule
    if (schedKind === "interval") {
      schedule = { kind: "interval", intervalMinutes: Math.max(1, Number(intervalMin) || 60) }
    } else if (schedKind === "daily") {
      schedule = { kind: "daily", time: /^\d{2}:\d{2}$/.test(dailyTime) ? dailyTime : "09:00" }
    } else {
      const ts = onceDate ? new Date(onceDate).getTime() : Date.now() + 300_000
      schedule = { kind: "once", runAt: Number.isFinite(ts) ? ts : Date.now() + 300_000 }
    }
    try {
      await window.agentLink.automations.save({
        ...(editAutoId ? { id: editAutoId } : {}),
        name: autoName.trim(),
        prompt: autoPrompt.trim(),
        directory: autoDir.trim() || workspaceDir,
        enabled: autoEnabled,
        schedule,
      })
      resetAutoForm()
      await loadAutomations()
      onNotify(t(lang, "saved"), "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleToggleAuto = async (item: AutomationItem) => {
    try {
      await window.agentLink.automations.save({
        id: item.id,
        name: item.name,
        prompt: item.prompt,
        directory: item.directory,
        enabled: !item.enabled,
        schedule: item.schedule,
      })
      await loadAutomations()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleDeleteAuto = async (id: string) => {
    try {
      await window.agentLink.automations.remove(id)
      await loadAutomations()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleRunAutoNow = async (id: string) => {
    setRunningId(id)
    try {
      const run = await window.agentLink.automations.runNow(id)
      await loadAutomations()
      onNotify(run.ok ? t(lang, "statusOnline") : run.error || t(lang, "unknownError"), run.ok ? "success" : "error")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setRunningId(null)
    }
  }

  const handleSaveRule = async () => {
    if (!workspaceDir || savingRule) return
    setSavingRule(true)
    try {
      const res = await window.agentLink.writeProjectRules({
        dir: workspaceDir,
        fileName: selectedRuleName,
        text: ruleDraft,
      })
      if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
      await loadRules()
      onNotify(t(lang, "fileSaved"), "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setSavingRule(false)
    }
  }

  const handleSavePromptTemplate = async () => {
    if (!promptTitle.trim() || !promptText.trim()) return
    const next: PromptTemplate[] = editPromptId
      ? prompts.map((p) => (p.id === editPromptId ? { ...p, title: promptTitle.trim(), text: promptText.trim() } : p))
      : [
          ...prompts,
          {
            id: `tpl-${Date.now()}`,
            title: promptTitle.trim(),
            text: promptText.trim(),
          },
        ]
    try {
      const saved = await window.agentLink.prompts.save(next)
      setPrompts(saved)
      setEditPromptId(null)
      setPromptTitle("")
      setPromptText("")
      onNotify(t(lang, "saved"), "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleDeletePrompt = async (id: string) => {
    try {
      const saved = await window.agentLink.prompts.save(prompts.filter((p) => p.id !== id))
      setPrompts(saved)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">{t(lang, "automationsPageTitle")}</h1>
        <div className="tabs" style={{ width: 420, maxWidth: "100%" }}>
          <button
            type="button"
            className={`tab-btn ${subTab === "automations" ? "active" : ""}`}
            onClick={() => setSubTab("automations")}
          >
            <Clock size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
            {t(lang, "subTabAutomations")}
          </button>
          <button
            type="button"
            className={`tab-btn ${subTab === "rules" ? "active" : ""}`}
            onClick={() => setSubTab("rules")}
          >
            <FileText size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
            {t(lang, "subTabRules")}
          </button>
          <button
            type="button"
            className={`tab-btn ${subTab === "prompts" ? "active" : ""}`}
            onClick={() => setSubTab("prompts")}
          >
            <BookOpen size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
            {t(lang, "subTabPrompts")}
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Automations */}
      {subTab === "automations" && (
        <div className="cards-grid">
          <div className="card">
            <div className="card-title">
              <span className="card-title-left">
                <Plus size={15} color="var(--cyan)" />
                {editAutoId ? t(lang, "rename") : t(lang, "newAutomation")}
              </span>
              {editAutoId && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={resetAutoForm}>
                  {t(lang, "cancel")}
                </button>
              )}
            </div>

            <input
              className="input"
              placeholder={t(lang, "automationName")}
              value={autoName}
              onChange={(e) => setAutoName(e.target.value)}
            />
            <textarea
              className="textarea"
              rows={3}
              placeholder={t(lang, "automationPrompt")}
              value={autoPrompt}
              onChange={(e) => setAutoPrompt(e.target.value)}
            />
            <input
              className="input"
              placeholder={t(lang, "workingDir")}
              value={autoDir}
              onChange={(e) => setAutoDir(e.target.value)}
            />

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <select
                className="select"
                value={schedKind}
                onChange={(e) => setSchedKind(e.target.value as "interval" | "daily" | "once")}
              >
                <option value="interval">{t(lang, "scheduleInterval")}</option>
                <option value="daily">{t(lang, "scheduleDaily")}</option>
                <option value="once">{t(lang, "scheduleOnce")}</option>
              </select>

              {schedKind === "interval" && (
                <input
                  className="input"
                  style={{ width: 110 }}
                  type="number"
                  min={1}
                  value={intervalMin}
                  onChange={(e) => setIntervalMin(e.target.value)}
                />
              )}
              {schedKind === "daily" && (
                <input
                  className="input"
                  style={{ width: 120 }}
                  type="time"
                  value={dailyTime}
                  onChange={(e) => setDailyTime(e.target.value)}
                />
              )}
              {schedKind === "once" && (
                <input
                  className="input"
                  style={{ width: 200 }}
                  type="datetime-local"
                  value={onceDate}
                  onChange={(e) => setOnceDate(e.target.value)}
                />
              )}
            </div>

            <div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!autoName.trim() || !autoPrompt.trim()}
                onClick={() => void handleSaveAutomation()}
              >
                <Save size={13} />
                {t(lang, "save")}
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span className="card-title-left">
                <Clock size={15} color="var(--cyan)" />
                {t(lang, "subTabAutomations")} ({automations.length})
              </span>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => void loadAutomations()}>
                <RefreshCw size={13} className={loadingAuto ? "spin" : ""} />
              </button>
            </div>

            {automations.length === 0 ? (
              <div style={{ color: "var(--muted)", fontSize: 12.5 }}>{t(lang, "noAutomations")}</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {automations.map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      background: "var(--bg)",
                      border: "1px solid var(--border)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <strong style={{ cursor: "pointer" }} onClick={() => startEditAuto(item)}>
                        {item.name}
                      </strong>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          type="button"
                          className={`switch ${item.enabled ? "on" : ""}`}
                          onClick={() => void handleToggleAuto(item)}
                        >
                          <span className="switch-thumb" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={runningId === item.id}
                          onClick={() => void handleRunAutoNow(item.id)}
                        >
                          {runningId === item.id ? <Loader2 size={12} className="spin" /> : <Play size={12} />}
                          {t(lang, "runNow")}
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon btn-danger"
                          onClick={() => void handleDeleteAuto(item.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>{item.prompt}</div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 11, color: "var(--muted)" }}>
                      <span>Next: {formatDateTime(item.nextRunAt)}</span>
                      <span>Last: {formatDateTime(item.lastRunAt)}</span>
                      {item.lastStatus && (
                        <span className={`badge ${item.lastStatus === "ok" ? "badge-green" : "badge-red"}`}>
                          {item.lastStatus}
                        </span>
                      )}
                    </div>
                    {item.runs.length > 0 && (
                      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--muted)" }}>
                          {t(lang, "automationRuns")}
                        </div>
                        {item.runs.slice(0, 4).map((r) => (
                          <div key={r.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 11, gap: 6 }}>
                            <span style={{ color: r.ok ? "var(--green)" : "var(--red)" }}>
                              {formatDateTime(r.startedAt)} · {r.ok ? r.summary || "OK" : r.error || "Error"}
                            </span>
                            {r.sessionId && (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                style={{ padding: "1px 6px", fontSize: 10.5 }}
                                onClick={() => onOpenSession(r.sessionId!)}
                              >
                                Chat
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-tab 2: Project Rules */}
      {subTab === "rules" && (
        <div className="card" style={{ flex: 1, minHeight: 420 }}>
          <div className="card-title">
            <span className="card-title-left">
              <FileText size={16} color="var(--cyan)" />
              {t(lang, "subTabRules")}
              {workspaceDir && <span className="badge">{workspaceDir}</span>}
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={onPickWorkspace}>
                <FolderOpen size={13} />
                {t(lang, "addRepo")}
              </button>
              {workspaceDir && (
                <button type="button" className="btn btn-primary btn-sm" disabled={savingRule} onClick={() => void handleSaveRule()}>
                  <Save size={13} />
                  {t(lang, "save")}
                </button>
              )}
            </div>
          </div>

          {!workspaceDir ? (
            <div className="empty-state">
              <span>{t(lang, "projectRulesHint")}</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={onPickWorkspace}>
                <FolderOpen size={13} />
                {t(lang, "addRepo")}
              </button>
            </div>
          ) : loadingRules ? (
            <div className="empty-state">
              <Loader2 size={22} className="spin" color="var(--cyan)" />
            </div>
          ) : (
            <>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {rules.map((rf) => (
                  <button
                    key={rf.fileName}
                    type="button"
                    className={`btn btn-sm ${selectedRuleName === rf.fileName ? "btn-primary" : ""}`}
                    onClick={() => {
                      setSelectedRuleName(rf.fileName)
                      setRuleDraft(rf.text)
                    }}
                  >
                    {rf.fileName}
                    <span className={`badge ${rf.exists ? "badge-green" : ""}`} style={{ fontSize: 10 }}>
                      {rf.exists ? "✓" : "+"}
                    </span>
                  </button>
                ))}
              </div>
              <textarea
                className="code-editor-area"
                style={{ minHeight: 320, border: "1px solid var(--border)", borderRadius: 6 }}
                spellCheck={false}
                value={ruleDraft}
                onChange={(e) => setRuleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault()
                    void handleSaveRule()
                  }
                }}
              />
            </>
          )}
        </div>
      )}

      {/* Sub-tab 3: Prompt Library */}
      {subTab === "prompts" && (
        <div className="cards-grid">
          <div className="card">
            <div className="card-title">
              <span className="card-title-left">
                <Plus size={15} color="var(--cyan)" />
                {editPromptId ? t(lang, "rename") : t(lang, "newPromptTemplate")}
              </span>
              {editPromptId && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setEditPromptId(null)
                    setPromptTitle("")
                    setPromptText("")
                  }}
                >
                  {t(lang, "cancel")}
                </button>
              )}
            </div>
            <input
              className="input"
              placeholder={t(lang, "promptTitle")}
              value={promptTitle}
              onChange={(e) => setPromptTitle(e.target.value)}
            />
            <textarea
              className="textarea"
              rows={5}
              placeholder={t(lang, "promptContent")}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
            />
            <div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!promptTitle.trim() || !promptText.trim()}
                onClick={() => void handleSavePromptTemplate()}
              >
                <Save size={13} />
                {t(lang, "save")}
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-title">
              <span className="card-title-left">
                <BookOpen size={15} color="var(--magenta)" />
                {t(lang, "subTabPrompts")} ({prompts.length})
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {prompts.map((tpl) => {
                const displayTitle = lang === "en" && tpl.titleEn ? tpl.titleEn : tpl.title
                return (
                  <div
                    key={tpl.id}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      background: "var(--bg)",
                      border: "1px solid var(--border)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <strong
                        style={{ cursor: "pointer" }}
                        onClick={() => {
                          setEditPromptId(tpl.id)
                          setPromptTitle(displayTitle)
                          setPromptText(tpl.text)
                        }}
                      >
                        {displayTitle}
                      </strong>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => onInsertPrompt(tpl.text)}
                        >
                          <Send size={12} />
                          {t(lang, "insertToChat")}
                        </button>
                        <button
                          type="button"
                          className="btn btn-icon btn-danger"
                          onClick={() => void handleDeletePrompt(tpl.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted)", whiteSpace: "pre-wrap" }}>{tpl.text}</div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
