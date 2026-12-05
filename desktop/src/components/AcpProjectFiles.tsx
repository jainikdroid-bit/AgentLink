import { useEffect, useMemo, useRef, useState } from "react"
import { FileText, FolderOpen, Search, X } from "lucide-react"
import type { Lang } from "../i18n"
import { AcpProjectError, listAcpProject, readAcpProjectFile, type AcpProjectErrorCode, type AcpProjectFiles, type AcpProjectPreview } from "../lib/acp-project-files"
import "./AcpProjectFiles.css"

type Props = { lang: Lang; bridgeId: string; cwd: string; launcherOnline: boolean; exited: boolean }
const step = 120

export function AcpProjectFilesAction({ lang, bridgeId, cwd, launcherOnline, exited }: Props) {
  const ru = lang === "ru"
  const w = (en: string, local: string) => ru ? local : en
  const heading = w("Project files", "Файлы проекта")
  const [project, setProject] = useState<AcpProjectFiles | null>(null)
  const [file, setFile] = useState("")
  const [preview, setPreview] = useState<AcpProjectPreview | null>(null)
  const [query, setQuery] = useState("")
  const [visible, setVisible] = useState(step)
  const [error, setError] = useState<AcpProjectErrorCode | null>(null)
  const [fileError, setFileError] = useState<AcpProjectErrorCode | null>(null)
  const [reading, setReading] = useState(false)
  const [loading, setLoading] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const listSeq = useRef(0)
  const fileSeq = useRef(0)
  const available = !!cwd && launcherOnline && !exited
  const scope = { id: bridgeId, cwd }
  const msg: Record<AcpProjectErrorCode, string> = {
    unsupported: w("Project files are unavailable for this session. Update the launcher if it does not support project files.", "Файлы сеанса недоступны. Если лаунчер не поддерживает просмотр проекта, обнови его."),
    denied: w("This launcher does not allow reading the chat's project folder.", "Лаунчер не разрешает читать папку этого чата."),
    size: w("This file exceeds the preview limit.", "Файл слишком большой для предпросмотра."),
    binary: w("This file cannot be shown as text.", "Этот файл нельзя показать как текст."),
    missing: w("The file or session is no longer available.", "Файл или сеанс больше недоступен."),
    network: w("Could not read the project from the launcher. Try again.", "Не удалось прочитать проект через лаунчер. Попробуй ещё раз."),
    invalid: w("The launcher returned an unexpected project path or response.", "Лаунчер вернул неожиданный путь проекта или ответ."),
  }
  const disabledHint = exited ? w("This launcher session has stopped.", "Этот сеанс лаунчера остановлен.")
    : !launcherOnline ? w("The launcher is offline.", "Лаунчер не на связи.")
    : w("This session does not have a recorded project folder.", "Для этого сеанса папка проекта не записана.")
  const list = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(lang)
    return (project?.files || []).filter((path) => path.toLocaleLowerCase(lang).includes(needle))
  }, [project, query, lang])

  useEffect(() => () => { ++listSeq.current; ++fileSeq.current }, [])

  function close(restore = true) {
    ++listSeq.current
    ++fileSeq.current
    dialog.current?.close()
    setProject(null)
    setFile("")
    setPreview(null)
    setQuery("")
    setLoading(false)
    setReading(false)
    setError(null)
    setFileError(null)
    if (restore) trigger.current?.focus()
  }

  useEffect(() => {
    if (!available && dialog.current?.open) close(false)
  }, [available])

  async function load() {
    if (!available) return
    const seq = ++listSeq.current
    ++fileSeq.current
    setProject(null)
    setFile("")
    setPreview(null)
    setError(null)
    setFileError(null)
    setLoading(true)
    setReading(false)
    setVisible(step)
    try {
      const result = await listAcpProject((options) => window.agentLink.api(options), scope)
      if (seq === listSeq.current) setProject(result)
    } catch (e) {
      if (seq === listSeq.current) setError(e instanceof AcpProjectError ? e.code : "network")
    } finally { if (seq === listSeq.current) setLoading(false) }
  }

  async function read(path: string) {
    if (!available || !project) return
    const seq = ++fileSeq.current
    setFile(path)
    setPreview(null)
    setFileError(null)
    setReading(true)
    try {
      const result = await readAcpProjectFile((options) => window.agentLink.api(options), scope, project, path)
      if (seq === fileSeq.current) setPreview(result)
    } catch (e) {
      if (seq === fileSeq.current) setFileError(e instanceof AcpProjectError ? e.code : "network")
    } finally { if (seq === fileSeq.current) setReading(false) }
  }

  return <>
    <span className="acp-project-action" title={available ? heading + ": " + cwd : disabledHint}>
      <button ref={trigger} type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" disabled={!available}
        onClick={() => {
          dialog.current?.showModal()
          search.current?.focus()
          void load()
        }}>
        <FolderOpen size={14} aria-hidden />{heading}
      </button>
    </span>
    <dialog ref={dialog} className="acp-project-dialog" aria-label={heading}
      onCancel={event => { event.preventDefault(); close() }}
      onClick={event => { if (event.target === event.currentTarget) close() }}
      onKeyDown={event => { if (event.ctrlKey || event.metaKey) event.stopPropagation() }}>
      <div className="acp-project-panel">
        <header className="acp-project-heading">
          <div>
            <h2>{heading} <small>{w("Read only", "Только чтение")}</small></h2>
            <p className="acp-project-path">{project?.cwd || cwd}</p>
          </div>
          <button type="button" className="btn btn-icon btn-ghost" onClick={() => close()} aria-label={w("Close project files", "Закрыть файлы проекта")}><X size={17} aria-hidden /></button>
        </header>
        <div className="acp-project-body">
          <div className="acp-project-list-pane">
            <label className="acp-project-search">
              <Search size={15} aria-hidden />
              <input ref={search} type="search" value={query} placeholder={w("Filter paths", "Фильтр по пути")} aria-label={w("Filter file paths", "Фильтр путей файлов")}
                onChange={event => { setQuery(event.currentTarget.value); setVisible(step) }} />
            </label>
            <div className="acp-project-list-scroll">
              {loading && <p role="status">{w("Reading project file list…", "Читаю список файлов…")}</p>}
              {error && <div role="alert"><p>{msg[error]}</p><button type="button" className="btn btn-sm" onClick={() => void load()}>{w("Retry", "Повторить")}</button></div>}
              {project && <>
                {project.truncated && <p>{w("The launcher returned only part of the list.", "Лаунчер вернул только часть списка.")}</p>}
                {!list.length && <p>{query.trim() ? w("No paths match.", "Совпадений нет.") : w("No project files are available.", "Нет доступных файлов проекта.")}</p>}
                <ul>
                  {list.slice(0, visible).map(path => <li key={path}>
                    <button type="button" onClick={() => void read(path)} aria-pressed={file === path} title={path}>
                      <FileText size={13} aria-hidden /><span>{path}</span>
                    </button>
                  </li>)}
                </ul>
                {list.length > visible && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setVisible(n => n + step)}>
                  {w("Show more", "Показать ещё")} ({visible} / {list.length})
                </button>}
              </>}
            </div>
          </div>
          <aside className="acp-project-preview" aria-label={w("Read-only file preview", "Предпросмотр файла без правок")}>
            {file && <div className="acp-project-preview-path">{file}</div>}
            {reading && <p role="status">{w("Reading file…", "Читаю файл…")}</p>}
            {fileError && <p role="alert">{msg[fileError]}</p>}
            {!file && <p>{w("Choose a file to preview it.", "Выбери файл для предпросмотра.")}</p>}
            {preview && <>{preview.truncated && <p>{w("Preview truncated.", "Предпросмотр сокращён.")}</p>}<pre tabIndex={0}>{preview.text || " "}</pre></>}
          </aside>
        </div>
      </div>
    </dialog>
  </>
}
