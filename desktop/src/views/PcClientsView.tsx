import React, { useEffect, useRef, useState } from "react"
import { Bot, CircleHelp, Monitor, Play, RefreshCw, Square, Terminal } from "lucide-react"
import type { PcClientId, PcClientMode, PcClientModeState, PcClientState } from "../../shared/ipc-types"
import type { Lang } from "../i18n"

const clients: readonly { id: PcClientId; label: string }[] = [
  { id: "opencode", label: "OpenCode" },
  { id: "codex", label: "Codex" },
  { id: "claude", label: "Claude" },
  { id: "antigravity", label: "Antigravity" },
]
const modes = ["gui", "cli"] as const
const preferenceKey = "agentlink.pc-clients.preferred-mode"
type PreferredModes = Partial<Record<PcClientId, PcClientMode>>
type Action = "start" | "stop"

function readModes(): PreferredModes {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}")
    return Object.fromEntries(clients.flatMap(({ id }) =>
      saved?.[id] === "gui" || saved?.[id] === "cli" ? [[id, saved[id]]] : []))
  } catch {
    return {}
  }
}

function controls(lang: Lang) {
  const ru = lang === "ru"
  return {
    title: ru ? "Клиенты на ПК" : "PC clients",
    intro: ru ? "Запускай нужную среду на этом компьютере и проверяй, что уже работает." : "Launch a client on this computer and see what is already running.",
    local: ru ? "Этот компьютер" : "This computer",
    notes: ru ? "AgentLink останавливает только процессы, которые запустил сам." : "AgentLink stops only the processes it started.",
    note2: ru ? "Предпочтительный режим сохраняется здесь, но серверы не запускаются автоматически." : "Mode preferences are saved here and never start a client automatically.",
    refreshHint: ru ? "Повторно проверить установленные клиенты и запущенные процессы." : "Check installed clients and running processes again.",
    preferenceHint: ru ? "Показывать этот режим первым. Он не запускается автоматически." : "Show this mode first. It will not start automatically.",
    guiHint: ru ? "Открывает обычное окно клиента на Windows." : "Opens the client’s normal Windows window.",
    cliHint: ru ? "Фоновый запуск, если у клиента есть поддерживаемый серверный режим." : "Runs in the background if this client has a supported server mode.",
    startHint: ru ? "Запустить выбранный режим." : "Launch the selected mode.",
    stopHint: ru ? "Остановить процесс, запущенный через AgentLink." : "Stop the process launched by AgentLink.",
    disabledHint: ru ? "Действие недоступно при текущем состоянии." : "This action is unavailable in the current state.",
    checking: ru ? "Проверяю состояние…" : "Checking status…",
    refresh: ru ? "Обновить состояние" : "Refresh status",
    preferences: ru ? "Предпочтительный режим" : "Preferred mode",
    noPreference: ru ? "Не задан" : "Not set",
    gui: ru ? "Окно приложения" : "Desktop app",
    cli: ru ? "Командная строка" : "Command line",
    start: ru ? "Запустить" : "Start",
    stop: ru ? "Остановить" : "Stop",
    pending: ru ? "Выполняется…" : "Working…",
    failure: ru ? "Не удалось выполнить действие. Проверь состояние клиента." : "The action failed. Check the client’s status.",
    unknown: ru ? "Нет данных" : "Unknown",
    managed: ru ? "Запущен AgentLink" : "Managed by AgentLink",
    external: ru ? "Запущен отдельно" : "Started outside AgentLink",
    stopped: ru ? "Не запущен" : "Not running",
    missing: ru ? "Не обнаружен" : "Not detected",
    reasons: {
      "unsupported-platform": ru ? "Управление недоступно на этой платформе." : "Control is unavailable on this platform.",
      "not-installed": ru ? "AgentLink не нашёл эту программу." : "AgentLink could not find this client.",
      "cli-on-demand": ru ? "Запускается под отдельную команду, без фонового процесса." : "Runs per command, with no background process.",
      "external": ru ? "Закрывай в самом клиенте, чтобы не потерять работу." : "Close it from the client to avoid losing work.",
      "inventory-unavailable": ru ? "Не удалось проверить процессы." : "Could not inspect running processes.",
      "launcher-unavailable": ru ? "Локальный запуск недоступен." : "Local launcher is unavailable.",
      "action-failed": ru ? "Действие не выполнено." : "The action failed.",
      "invalid-action": ru ? "Действие недоступно для этого режима." : "This action is unavailable in this mode.",
      "busy": ru ? "Другое действие уже выполняется." : "Another action is in progress.",
    } as Record<string, string>,
  }
}

function statusLabel(words: ReturnType<typeof controls>, state?: PcClientModeState) {
  if (!state || state.running === "unknown") return words.unknown
  if (state.running === "owned") return words.managed
  if (state.running === "external") return words.external
  return state.installed ? words.stopped : words.missing
}

export function PcClientsView({ lang, children }: { lang: Lang; children?: React.ReactNode }) {
  const words = controls(lang)
  const [inventory, setInventory] = useState<PcClientState[] | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [preferences, setPreferences] = useState(readModes)
  const [failure, setFailure] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(true)
  const actionInFlight = useRef(false)
  const refreshRef = useRef<(showProgress?: boolean) => Promise<void>>(async () => {})

  useEffect(() => {
    let active = true
    let inFlight = false
    const refresh = async (showProgress = false) => {
      if (!active || inFlight) return
      inFlight = true
      if (showProgress) setRefreshing(true)
      try {
        const next = await window.agentLink.pcClientsList()
        if (active) setInventory(next)
      } catch {
        if (active) setInventory(null)
      } finally {
        inFlight = false
        if (active) setRefreshing(false)
      }
    }
    refreshRef.current = refresh
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden && !actionInFlight.current) void refresh()
    }, 8000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  async function act(id: PcClientId, mode: PcClientMode, action: Action) {
    if (actionInFlight.current) return
    actionInFlight.current = true
    setPending(id + ":" + mode)
    setFailure(null)
    try {
      const result = await window.agentLink.pcClientAction(id, mode, action)
      if (!result.ok) setFailure(result.error || "action-failed")
    } catch {
      setFailure("action-failed")
    } finally {
      await refreshRef.current()
      actionInFlight.current = false
      setPending(null)
    }
  }

  return (
    <section className="pc-clients" aria-label={words.title}>
      <div className="pc-clients-content">
        <header className="pc-clients-header">
          <div>
            <div className="pc-clients-overline"><Monitor size={14} />{words.local}</div>
            <h1>{words.title}</h1>
            <p>{words.intro}</p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => void refreshRef.current(true)} title={words.refreshHint} disabled={refreshing || pending !== null}>
            <RefreshCw size={14} />{words.refresh}
          </button>
        </header>
        <div className="pc-clients-note">
          <CircleHelp size={16} aria-hidden="true" />
          <span>{words.notes} {words.note2}</span>
        </div>
        {refreshing && !inventory && <p className="pc-clients-feedback" role="status">{words.checking}</p>}
        {!refreshing && inventory === null && <p className="pc-clients-feedback" role="status">{words.reasons["inventory-unavailable"]}</p>}
        {failure && <p className="pc-clients-feedback is-error" role="alert">{Object.hasOwn(words.reasons, failure) ? words.reasons[failure] : words.failure}</p>}
        <div className="pc-clients-grid">
          {clients.map(({ id, label }) => {
            const info = inventory?.find((client) => client.id === id)
            const ordered = preferences[id] === "cli" ? [...modes].reverse() : modes
            return (
              <article className="pc-client" key={id} aria-label={label}>
                <header className="pc-client-header">
                  <div className="pc-client-icon"><Bot size={19} aria-hidden="true" /></div>
                  <h2>{label}</h2>
                  <label className="pc-client-preference">
                    <span>{words.preferences}</span>
                    <select className="select pc-client-choice" aria-label={label + ": " + words.preferences} title={words.preferenceHint}
                    value={preferences[id] || ""}
                    onChange={(event) => {
                      const value = event.currentTarget.value
                      const next = { ...preferences, [id]: value === "gui" || value === "cli" ? value : undefined }
                      setPreferences(next)
                      try { localStorage.setItem(preferenceKey, JSON.stringify(next)) } catch { /* preference stays in memory */ }
                    }}>
                    <option value="">{words.noPreference}</option>
                    <option value="gui">GUI</option>
                    <option value="cli">CLI</option>
                    </select>
                  </label>
                </header>
                {ordered.map((mode) => {
                  const part = info?.[mode]
                  const busy = pending === id + ":" + mode
                  const showStop = part?.running === "owned"
                  const allowed = showStop ? part?.canStop : part?.canStart
                  const reason = part?.reason || (part?.running === "external" ? "external" : "")
                  const hint = reason && Object.hasOwn(words.reasons, reason) ? words.reasons[reason] : null
                  const Icon = mode === "gui" ? Monitor : Terminal
                  return (
                    <div className="pc-client-mode" key={mode}>
                      <Icon size={16} aria-hidden="true" />
                      <div className="pc-client-detail">
                        <strong title={mode === "gui" ? words.guiHint : words.cliHint}>{words[mode]} <small>{mode.toUpperCase()}</small></strong>
                        <div className="pc-client-state" title={hint || statusLabel(words, part)}>
                          <i data-state={part?.running || "unknown"} aria-hidden="true" />
                          {statusLabel(words, part)}
                        </div>
                        {hint && <p id={id + "-" + mode + "-hint"}>{hint}</p>}
                      </div>
                      <span className="pc-client-action" title={hint || (!allowed ? words.disabledHint : showStop ? words.stopHint : words.startHint)}>
                      <button type="button" className={"btn btn-sm " + (allowed && !showStop ? "btn-primary" : "btn-ghost")}
                        disabled={!allowed || pending !== null || refreshing}
                        aria-describedby={hint ? id + "-" + mode + "-hint" : undefined}
                        aria-label={label + " " + mode.toUpperCase() + ": " + (showStop ? words.stop : words.start)}
                        onClick={() => void act(id, mode, showStop ? "stop" : "start")}>
                        {showStop ? <Square size={13} /> : <Play size={13} />}
                        {busy ? words.pending : showStop ? words.stop : words.start}
                      </button>
                      </span>
                    </div>
                  )
                })}
              </article>
            )
          })}
        </div>
        {children}
      </div>
    </section>
  )
}
