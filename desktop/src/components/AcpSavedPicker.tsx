import { useMemo, useRef, useState } from "react"
import { History, X } from "lucide-react"
import type { Lang } from "../i18n"
import { desktopAcpHostKey, desktopAcpHostLabel, listDesktopSavedAcp, SavedAcpError, type SavedAcpErrorCode, type SavedAcpSession } from "../lib/acp-saved"
import "./AcpProjectFiles.css"

type Props = {
  lang: Lang
  launcherOnline: boolean
  onOpen: (session: SavedAcpSession, hostKey: string) => Promise<void>
}

export function AcpSavedPicker({ lang, launcherOnline, onOpen }: Props) {
  const w = (en: string, ru: string) => lang === "ru" ? ru : en
  const heading = w("Saved conversations", "Сохранённые чаты")
  const [rows, setRows] = useState<SavedAcpSession[]>([])
  const [host, setHost] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [failure, setFailure] = useState<SavedAcpErrorCode | null>(null)
  const [busy, setBusy] = useState<"list" | "open" | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const token = useRef(0)
  const hostKey = useRef("")
  const errors: Record<SavedAcpErrorCode, string> = {
    unsupported: w("Update the launcher to reopen saved ACP chats safely.", "Обнови лаунчер для безопасного открытия сохранённых ACP-чатов."),
    "changed-host": w("The current launcher changed. Reload the list on the intended computer.", "Подключён другой лаунчер. Загрузи список на нужном компьютере ещё раз."),
    "not-saved": w("This saved chat cannot be reopened in its original folder.", "Не удалось открыть сохранённый чат в его исходной папке."),
    invalid: w("The launcher returned unexpected session information. No new chat was created.", "Лаунчер вернул неожиданные сведения. Новый чат не создавался."),
    unavailable: w("The launcher could not open or list saved chats. Try again.", "Не удалось получить или открыть сохранённые чаты. Попробуй ещё раз."),
  }
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(lang)
    return rows.filter(row => [row.agent,row.cwd,row.sessionId].some(value => value.toLocaleLowerCase(lang).includes(needle)))
  }, [rows, query, lang])
  const close = () => {
    ++token.current
    dialog.current?.close()
    trigger.current?.focus()
    setBusy(null)
    setRows([])
    setHost(null)
    setFailure(null)
    setQuery("")
  }

  async function load() {
    const request = ++token.current
    setBusy("list")
    setFailure(null)
    setRows([])
    try {
      const current = await window.agentLink.getConfig()
      const key = desktopAcpHostKey(current)
      const records = await listDesktopSavedAcp(options => window.agentLink.api(options))
      if (desktopAcpHostKey(await window.agentLink.getConfig()) !== key) throw new SavedAcpError("changed-host")
      if (request === token.current) {
        hostKey.current = key
        setRows(records)
        setHost(desktopAcpHostLabel(current) || w("This computer", "Этот компьютер"))
      }
    } catch (e) {
      if (request === token.current) setFailure(e instanceof SavedAcpError ? e.code : "unavailable")
    } finally { if (request === token.current) setBusy(null) }
  }
  async function open(row: SavedAcpSession) {
    if (busy || !row.loadSession || !launcherOnline) return
    setBusy("open")
    setFailure(null)
    try { await onOpen(row, hostKey.current); close() }
    catch (e) {
      setFailure(e instanceof SavedAcpError ? e.code : "unavailable")
      setBusy(null)
    }
  }

  return <>
    <button ref={trigger} className="btn btn-ghost btn-sm" type="button" disabled={!launcherOnline} aria-haspopup="dialog"
      title={w("Open saved conversations on the current AgentLink launcher", "Открыть сохранённые чаты на текущем лаунчере AgentLink")}
      onClick={() => { dialog.current?.showModal(); search.current?.focus(); void load() }}>
      <History size={14} aria-hidden />{heading}
    </button>
    <dialog ref={dialog} className="acp-project-dialog acp-saved-dialog" aria-label={heading}
      onCancel={event => { event.preventDefault(); if (busy !== "open") close() }}
      onClick={event => { if (event.target === event.currentTarget && busy !== "open") close() }}
      onKeyDown={event => { if (event.ctrlKey || event.metaKey) event.stopPropagation() }}>
      <div className="acp-project-panel">
        <header className="acp-project-heading">
          <div><h2>{heading}</h2><p className="acp-project-path">{host ?? w("Current launcher", "Текущий лаунчер")}</p></div>
          <button type="button" className="btn btn-icon btn-ghost" onClick={close} disabled={busy === "open"} aria-label={w("Close saved conversations", "Закрыть список сохранённых чатов")}><X size={17} aria-hidden /></button>
        </header>
        <div className="acp-saved-body">
          <p>{w(
            "Only chats recorded by this launcher are listed. AgentLink reopens the original session in its saved folder; it does not import history from standalone apps.",
            "Здесь только чаты, записанные этим лаунчером. AgentLink открывает исходный сеанс в сохранённой папке и не импортирует историю из отдельных приложений.",
          )}</p>
          <input ref={search} className="input" type="search" value={query} onChange={event => setQuery(event.currentTarget.value)}
            aria-label={w("Filter saved chats", "Фильтр сохранённых чатов")} placeholder={w("Filter by agent or project path", "Фильтр по агенту или папке проекта")} />
          {busy === "list" && <p role="status">{w("Reading saved chats…", "Читаю сохранённые чаты…")}</p>}
          {busy === "open" && <p role="status">{w("Opening original conversation…", "Открываю исходный чат…")}</p>}
          {failure && <div role="alert"><p>{errors[failure]}</p>
            <button type="button" className="btn btn-sm" disabled={!launcherOnline || !!busy} onClick={() => void load()}>{w("Reload list", "Обновить список")}</button>
          </div>}
          {!busy && !failure && !filtered.length && <p>{query ? w("No matches.", "Совпадений нет.") : w("No saved chats on this launcher.", "На этом лаунчере нет сохранённых чатов.")}</p>}
          <ul>{filtered.slice(0, 100).map(row => (
            <li key={JSON.stringify([row.agent,row.sessionId,row.cwd])}>
              <div><strong>{row.agent}</strong><p title={row.cwd}>{row.cwd}</p>
                <small>{row.at ? new Intl.DateTimeFormat(lang, { dateStyle:"short", timeStyle:"short" }).format(row.at) : ""} · {row.sessionId.slice(-8)}</small>
              </div>
              {row.loadSession ? <button type="button" className="btn btn-sm" disabled={!launcherOnline || !!busy}
                aria-label={w("Reopen saved chat in ", "Открыть сохранённый чат в ") + row.cwd} onClick={() => void open(row)}>
                {w("Reopen", "Открыть")}
              </button> : <small>{w("Agent did not support reopening", "Агент не поддерживал повторное открытие")}</small>}
            </li>
          ))}</ul>
          {filtered.length > 100 && <p>{w("First 100 shown. Narrow your search to see other chats.", "Показаны первые 100. Уточни фильтр, чтобы найти остальные.")}</p>}
        </div>
      </div>
    </dialog>
  </>
}
