import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpRight, Check, Plus, Search, Trash2 } from "lucide-react"
import type { Lang } from "../i18n"
import { endpointHost, localMcpEndpoint, useAgentNetwork, type McpCandidate } from "../lib/agent-network-ui"
import "./AgentNetwork.css"

type Props = { lang: Lang }
function defaultId(title: string) {
  return title.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "").slice(0, 60)
}

export function McpNetworkView({ lang }: Props) {
  const w = (en: string, ru: string) => lang === "ru" ? ru : en
  const network = useAgentNetwork()
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<McpCandidate[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [next, setNext] = useState("")
  const [lastQuery, setLastQuery] = useState("")
  const [title, setTitle] = useState("")
  const [url, setUrl] = useState("")
  const [review, setReview] = useState<McpCandidate | null>(null)
  const [pendingAuth, setPendingAuth] = useState<string | null>(null)
  const [copyId, setCopyId] = useState<string | null>(null)
  const [removeId, setRemoveId] = useState<string | null>(null)
  const [toast, setToast] = useState("")
  const sequence = useRef(0)
  const reviewRegion = useRef<HTMLElement>(null)
  const installed = network.state?.installed || []
  const installedIds = useMemo(() => new Set(installed.map(row => row.id)), [installed])
  const actionError = (() => {
    switch (network.actionError) {
      case "unsafe-endpoint": return w("This address is not a supported public HTTPS endpoint.", "Этот адрес не подходит для публичного HTTPS-подключения.")
      case "already-installed": return w("This server is already registered.", "Этот сервер уже добавлен.")
      case "oauth-unsupported": return w("This provider does not support AgentLink authorization.", "Провайдер не поддерживает способ авторизации AgentLink.")
      case "credential-storage-unavailable": return w("Windows secure storage is unavailable.", "Защищённое хранилище Windows недоступно.")
      case "proxy-unavailable": return w("Start the local MCP proxy first.", "Сначала включи локальный MCP-прокси.")
      default: return w("AgentLink could not complete this action.", "AgentLink не смог выполнить действие.")
    }
  })()
  useEffect(() => {
    if (!review) return
    reviewRegion.current?.focus({ preventScroll: true })
    reviewRegion.current?.scrollIntoView({ block: "nearest" })
  }, [review])
  const authorized = !!pendingAuth && installed.some(row => row.id === pendingAuth && row.authorization === "authorized")
  useEffect(() => {
    if (!pendingAuth) return
    if (authorized) {
      setPendingAuth(null)
      setToast(lang === "ru" ? "Авторизация подтверждена." : "Authorization confirmed.")
      return
    }
    const timer = window.setInterval(() => void network.refresh(), 3000)
    const timeout = window.setTimeout(() => {
      setPendingAuth(null)
      setToast(lang === "ru" ? "Авторизация пока не подтверждена. Проверь окно провайдера." : "Authorization is not confirmed yet. Check the provider window.")
    }, 90_000)
    return () => { window.clearInterval(timer); window.clearTimeout(timeout) }
  }, [authorized, pendingAuth, network.refresh, lang])

  async function search(cursor?: string) {
    if (loading) return
    const id = ++sequence.current
    const term = cursor ? lastQuery : query.trim()
    setLoading(true); setSearchFailed(false)
    if (!cursor) { setResults(null); setNext(""); setLastQuery(term) }
    try {
      const result = await network.search({query:term, cursor, limit:16})
      if (id !== sequence.current) return
      setResults(old => cursor ? [...(old || []), ...result.servers] : result.servers)
      setNext(result.nextCursor || "")
    } catch { if (id === sequence.current) setSearchFailed(true) }
    finally { if (id === sequence.current) setLoading(false) }
  }
  async function install(candidate: McpCandidate) {
    setToast("")
    const {id,title,url,transport} = candidate
    if (await network.action(api => api.install({id,title,url,transport}))) {
      setToast(w("Added to AgentLink.", "Добавлено в AgentLink."))
      setReview(null)
    }
  }
  async function remove(id: string) {
    setToast("")
    if (await network.action(api => api.remove(id))) {
      setToast(w("Removed from AgentLink.", "Убрано из AgentLink."))
      setRemoveId(null)
    }
  }
  async function authorize(id: string) {
    setToast("")
    const result = await network.action(api => api.authorize(id))
    if (result && result.pendingAuthorization) {
      setPendingAuth(id)
      setToast(w("Finish authorization in the provider browser window.", "Заверши авторизацию в окне провайдера."))
    }
  }

  return <section className="network-mcp" aria-label="MCP">
    <div className="network-mcp-section">
      <div className="network-row-heading">
        <h3>{w("Added to AgentLink", "Добавлено в AgentLink")}</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void network.refresh()} disabled={network.loading || network.busy}>{w("Refresh", "Обновить")}</button>
      </div>
      <p>{w("These are AgentLink connections, not a list of tools already available in OpenCode.", "Это подключения AgentLink, а не список инструментов, уже доступных в OpenCode.")}</p>
      {!network.state && <p role="status">{network.loading ? w("Reading connections…", "Читаю подключения…") : w("AgentLink connection service is unavailable.", "Служба подключений AgentLink недоступна.")}</p>}
      {network.state && !installed.length && <p>{w("No AgentLink connections added yet.", "Подключений AgentLink пока нет.")}</p>}
      {installed.length > 0 && <ul className="network-mcp-list">
        {installed.map(row => <li key={row.id}>
          <div className="network-mcp-name">
            <strong>{row.title}</strong>
            <small>{endpointHost(row.url) || "HTTPS"} · {row.transport} · {row.authorization === "authorized" ? w("Authorization saved", "Авторизация сохранена") : w("Not authorized", "Без авторизации")}</small>
          </div>
          <div className="network-actions">
            {row.transport === "streamable-http" && localMcpEndpoint(network.state,row.id) && <button type="button" className="btn btn-sm" disabled={network.busy}
              onClick={() => setCopyId(copyId === row.id ? null : row.id)}>{w("Connection details", "Данные подключения")}</button>}
            <button type="button" className="btn btn-sm" disabled={network.busy || !!pendingAuth || row.transport !== "streamable-http" || row.authorization === "authorized"}
              title={w("Request authorization from the provider separately", "Запросить авторизацию у провайдера отдельно")}
              onClick={() => void authorize(row.id)}><ArrowUpRight size={13} aria-hidden />{row.authorization === "authorized" ? w("Authorized", "Авторизован") : pendingAuth === row.id ? w("Waiting for authorization", "Ожидает авторизации") : w("Authorize", "Авторизоваться")}</button>
            {removeId === row.id ? <>
              <button type="button" className="btn btn-danger btn-sm" disabled={network.busy} onClick={() => void remove(row.id)}>{w("Confirm removal", "Подтвердить удаление")}</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoveId(null)}>{w("Cancel", "Отмена")}</button>
            </> : <button type="button" className="btn btn-ghost btn-icon" disabled={network.busy}
              aria-label={w("Remove AgentLink connection ", "Удалить подключение AgentLink ") + row.title}
              onClick={() => setRemoveId(row.id)}><Trash2 size={14} aria-hidden /></button>}
          </div>
          {copyId === row.id && localMcpEndpoint(network.state,row.id) && <div className="network-mcp-copy">
            <code>{localMcpEndpoint(network.state,row.id)}</code>
            <p>{w("Copies a connection snippet including a local access token. Paste it only in a local client you trust.", "В буфер попадёт конфигурация с токеном доступа. Вставляй её только в доверенный локальный клиент.")}</p>
            <button type="button" className="btn btn-sm" onClick={async () => {
              const copied = await network.copyDetails(row.id)
              setToast(copied ? w("Connection details copied.", "Данные подключения скопированы.") : w("Could not copy connection details.", "Не удалось скопировать данные подключения."))
              if (copied) setCopyId(null)
            }}>{w("Copy including token", "Скопировать с токеном")}</button>
          </div>}
        </li>)}
      </ul>}
    </div>

    <div className="network-mcp-section">
      <h3>{w("Official MCP Registry", "Официальный каталог MCP")}</h3>
      <p>{w("Search only reads the catalog. Review the endpoint before adding it. Local commands and packages aren’t installed here.", "Поиск только читает каталог. Проверь адрес перед добавлением. Локальные команды и пакеты здесь не устанавливаются.")}</p>
      <form className="network-mcp-search" onSubmit={event => {event.preventDefault(); void search()}}>
        <input className="input" type="search" aria-label={w("Search official MCP Registry", "Поиск в официальном каталоге MCP")}
          placeholder={w("Server name or publisher", "Имя сервера или издателя")} value={query} maxLength={100}
          onChange={event => setQuery(event.currentTarget.value)} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={loading}><Search size={14} aria-hidden />
          {loading ? w("Searching…", "Ищу…") : w("Search", "Поиск")}</button>
      </form>
      {searchFailed && <p role="alert">{w("The registry search failed. Try again.", "Не удалось выполнить поиск в каталоге. Попробуй снова.")}</p>}
      {results?.length === 0 && <p role="status">{w("No results for this search.", "Ничего не найдено.")}</p>}
      {!!results?.length && <ul className="network-mcp-list">
        {results.map((row, index) => {
          const host = endpointHost(row.url)
          return <li key={row.id + ":" + row.url + ":" + index}>
            <div className="network-mcp-name"><strong>{row.title}</strong><small>{row.id}{host ? " · " + host + " · " + row.transport : ""}</small>
              {row.description && <p>{row.description}</p>}</div>
            {host ? <button type="button" className="btn btn-sm" disabled={installedIds.has(row.id) || network.busy} onClick={() => setReview(row)}>
              {installedIds.has(row.id) ? w("Added", "Добавлено") : w("Review", "Проверить")}</button> :
              <small>{w("No supported remote endpoint", "Нет поддерживаемого удалённого адреса")}</small>}
          </li>
        })}
      </ul>}
      {next && <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={() => void search(next)}>{w("More results", "Ещё результаты")}</button>}
      <details className="network-mcp-manual">
        <summary>{w("Add an HTTPS server manually", "Добавить HTTPS-сервер вручную")}</summary>
        <form className="network-mcp-manual-form" onSubmit={event => {
          event.preventDefault()
          const name = title.trim(), endpoint = url.trim(), id = defaultId(name) || defaultId(endpointHost(endpoint) || "")
          if (id && endpointHost(endpoint)) setReview({id,title:name,url:endpoint,transport:"streamable-http"})
        }}>
          <label>{w("Display name", "Название")}<input className="input" required maxLength={60} value={title} onChange={event => setTitle(event.currentTarget.value)} /></label>
          <label>{w("Remote MCP URL", "Адрес MCP")}<input className="input" required type="url" maxLength={1000} value={url} placeholder="https://provider.com/mcp" onChange={event => setUrl(event.currentTarget.value)} /></label>
          <button type="submit" disabled={!endpointHost(url.trim()) || !title.trim() || network.busy} className="btn btn-sm"><Plus size={14} aria-hidden />{w("Review", "Проверить")}</button>
        </form>
      </details>
    </div>
    {review && <section ref={reviewRegion} tabIndex={-1} className="network-mcp-review" aria-label={w("Review remote MCP server", "Проверка удалённого MCP-сервера")}>
      <h3>{w("Review endpoint", "Проверь адрес")}</h3>
      <p>{review.title} · {review.transport}</p>
      <p className="network-address">{review.url}</p>
      <p>{w("Adding saves this remote endpoint to AgentLink. Authorization is a separate step.", "Адрес сохранится в AgentLink. Авторизация выполняется отдельно.")}</p>
      <div className="network-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={network.busy}
          onClick={() => void install(review)}><Check size={14} aria-hidden />{w("Confirm and add", "Подтвердить и добавить")}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={network.busy} onClick={() => setReview(null)}>{w("Cancel", "Отмена")}</button>
      </div>
    </section>}
    {network.actionError && <p className="network-error" role="alert">{actionError}</p>}
    {toast && <p role="status">{toast}</p>}
  </section>
}
