import { useEffect, useRef, useState } from "react"
import { ArrowRight, Loader2, Search } from "lucide-react"
import type { Lang } from "../i18n"
import type { McpRegistryServer } from "../../shared/ipc-types"
import { prepareMcpConnection, connectPreparedMcp, McpConnectError, type PreparedMcpConnection } from "../lib/mcp-connect"

type Props = { lang: Lang; directory?: string; onConnected: () => void }
export function McpStoreView({ lang, directory, onConnected }: Props) {
  const w = (en: string, ru: string) => lang === "ru" ? ru : en
  const [query, setQuery] = useState("")
  const [searched, setSearched] = useState<string | null>(null)
  const [rows, setRows] = useState<McpRegistryServer[]>([])
  const [cursor, setCursor] = useState<string | undefined>()
  const [loading, setLoading] = useState(false)
  const [prepare, setPrepare] = useState<PreparedMcpConnection | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const live = useRef(true)
  const searchId = useRef(0)
  const connectId = useRef(0)
  const directoryRef = useRef(directory)
  directoryRef.current = directory
  useEffect(() => {
    live.current = true
    return () => {live.current = false; ++searchId.current; ++connectId.current}
  },[])
  useEffect(() => {
    ++connectId.current
    setPrepare(null); setConnecting(false); setNotice("")
  },[directory])

  async function search(q: string, next?: string) {
    const id = ++searchId.current
    setLoading(true); setError(""); setNotice("")
    if (!next) { setRows([]); setCursor(undefined); setSearched(q) }
    try {
      const result = await window.agentLink.searchMcpRegistry({ query:q, cursor:next, limit:16 })
      if (id !== searchId.current) return
      if (!result.ok) throw new Error("search")
      setRows(current => {
        const merged = new Map((next?current:[]).map(row=>[row.id,row]))
        for(const row of result.servers) if(!merged.has(row.id)) merged.set(row.id,row)
        return [...merged.values()].slice(0,128)
      })
      setCursor(result.nextCursor && result.nextCursor !== next ? result.nextCursor : undefined)
    } catch { if (id === searchId.current) setError(w("The MCP registry did not respond. Try again.","Реестр MCP не ответил. Попробуй ещё раз.")) }
    finally { if (id === searchId.current) setLoading(false) }
  }
  function connectError(error: unknown) {
    if (error instanceof McpConnectError) {
      switch (String(error.code)) {
        case "conflict": case "duplicate": case "name-exists":
          return w("That server name is already in use. Existing settings were not overwritten.","Это имя уже занято. Существующие настройки не изменены.")
        case "remote-host": case "remote": case "not-local": case "remote-unsupported":
          return w("Direct connection is available only through local OpenCode. Import settings on the intended host instead.","Прямое подключение доступно только через локальный OpenCode. Для удалённого хоста воспользуйся импортом настроек.")
        case "changed-host": case "target-changed": case "changed-scope":
          return w("The OpenCode host changed. Review the connection again.","Подключён другой экземпляр OpenCode. Проверь подключение ещё раз.")
        case "unsupported-api":
          return w("This OpenCode version is not supported for direct catalog connections. Use Import instead.","Эта версия OpenCode не поддерживается для прямого подключения из каталога. Воспользуйся импортом.")
        case "needs-auth": case "auth":
          return w("This server needs sign-in. Set up authentication in OpenCode.","Сервер требует входа. Настрой авторизацию отдельно в OpenCode.")
      }
    }
    return w("Could not verify the connection. Check the selected project and OpenCode.","Подключение не подтверждено. Проверь выбранный проект и OpenCode.")
  }
  async function stage(row: McpRegistryServer, url: string) {
    const where = directory
    if (!where || connecting) return
    const id=++connectId.current
    setConnecting(true); setError(""); setNotice(""); setPrepare(null)
    try {
      const name = "registry-" + row.id.toLowerCase().replace(/[^a-z0-9_-]+/g,"-").slice(0,38).replace(/-+$/g, "")
      const pending = await prepareMcpConnection({ name,url,directory:where })
      if (id===connectId.current && directoryRef.current===where) setPrepare(pending)
    } catch (e) { if (id===connectId.current) setError(connectError(e)) }
    finally { if (id===connectId.current) setConnecting(false) }
  }
  async function connect() {
    if(!prepare || connecting) return
    const id=++connectId.current
    const candidate=prepare
    setConnecting(true);setError("");setNotice("")
    try {
      const result = await connectPreparedMcp(candidate,{approved:true})
      if(id!==connectId.current || !live.current)return
      setPrepare(null)
      setNotice(result.status==="connected" ? w("Connected to this OpenCode runtime. This does not install a plugin or persist after a restart.","MCP подключён к текущему OpenCode. Плагин не устанавливается, подключение не сохраняется после перезапуска.") :
        result.status==="needs_auth" || result.status==="needs_client_registration" ? w("This server needs sign-in. AgentLink did not sign in; configure authentication separately.","Сервер требует входа. AgentLink не входил в аккаунт: настрой авторизацию отдельно.") :
        w("Added to OpenCode, but not confirmed as connected. Check its status in Connected servers.","Сервер добавлен, но соединение не подтверждено. Проверь статус во вкладке «Подключённые»."))
      onConnected()
    } catch(e) { if(id===connectId.current) {setError(connectError(e));setPrepare(null)} }
    finally{if(id===connectId.current)setConnecting(false)}
  }
  return <section className="mcp-store-block" aria-label={w("MCP store","Магазин MCP")}>
    <p>{w("Search the public MCP Registry. Listings are published by their maintainers and are not security endorsements.","Поиск идёт в публичном реестре MCP. Записи публикуют авторы; наличие в реестре не означает проверку безопасности.")}</p>
    <form className="mcp-store-controls" onSubmit={event => {event.preventDefault(); void search(query.trim())}}>
      <input className="input mcp-search-input" type="search" aria-label={w("Search MCP servers","Поиск серверов MCP")} placeholder={w("Name or publisher","Название или издатель")} value={query} maxLength={100} onChange={e=>setQuery(e.currentTarget.value)} />
      <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>{loading ? <Loader2 className="spin" size={14} aria-hidden /> : <Search size={14} aria-hidden />}{w("Search","Найти")}</button>
    </form>
    {!directory && <p>{w("Choose a workspace before connecting a server.","Перед подключением выбери рабочую папку.")}</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {prepare && <section className="mcp-connection-review" aria-label={w("Review connection","Проверка подключения")}>
      <strong>{w("Connect the selected server?","Подключить выбранный сервер?")}</strong>
      <code>{prepare.name}</code><code>{prepare.url}</code><code>{prepare.hostLabel} · {prepare.directory}</code>
      <p>{w("OpenCode will contact this address and make its tools available. Review tool actions separately; no package is run by AgentLink.","OpenCode свяжется с этим адресом и получит инструменты сервера. Проверяй действия инструментов отдельно; AgentLink не запускает пакет.")}</p>
      <div className="mcp-store-controls"><button type="button" className="btn btn-primary btn-sm" disabled={connecting} onClick={()=>void connect()}>{w("Confirm connection","Подтвердить подключение")}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={connecting} onClick={()=>setPrepare(null)}>{w("Cancel","Отмена")}</button></div>
    </section>}
    {searched!==null && !loading && !error && !rows.length && <p role="status">{w("No matching active servers.","Активные серверы не найдены.")}</p>}
    <ul className="mcp-store-results">
      {rows.map(row=><li key={row.id} className="mcp-store-result">
        <div className="mcp-result-heading"><strong>{row.title || row.id}</strong> {row.version && <span className="badge">{row.version}</span>}</div>
        <small>{row.id}{row.namespace ? " · " + row.namespace : ""}</small>
        {row.description && <p>{row.description}</p>}
        {row.remotes.length ? row.remotes.map((remote,i)=><div className="mcp-store-controls mcp-remote-option" key={remote.host+":"+i}>
          <span>{remote.host || w("Endpoint","Адрес")} · {remote.type}</span>
          {remote.url && !remote.requiresConfiguration ? <button type="button" className="btn btn-sm" disabled={!directory || connecting || !!prepare} onClick={()=>void stage(row,remote.url!)}><ArrowRight size={13} aria-hidden />{w("Review connection","Проверить и подключить")}</button> :
          <small>{w("Manual setup needed","Нужна ручная настройка")}</small>}
        </div>) : <small>{w("No supported remote endpoint listed. Local packages are not installed from here.","Поддерживаемый удалённый адрес не указан. Локальные пакеты отсюда не устанавливаются.")}</small>}
      </li>)}
    </ul>
    {cursor && rows.length<128 && searched!==null && <button type="button" className="btn btn-sm" disabled={loading} onClick={()=>void search(searched,cursor)}>{w("More results","Ещё результаты")}</button>}
  </section>
}
