import { useRef, useState } from "react"
import { Clipboard, FileUp, Loader2 } from "lucide-react"
import type { Lang } from "../i18n"
import { maxMcpSource, exportMcpPreview, previewMcpImport, type McpImportFormat, type McpImportIssue, type McpImportPreview } from "../lib/mcp-import"

export function McpImportView({ lang }: { lang: Lang }) {
  const w = (en: string, ru: string) => lang === "ru" ? ru : en
  const [format, setFormat] = useState<McpImportFormat>("json")
  const [source, setSource] = useState("")
  const [preview, setPreview] = useState<McpImportPreview | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [targetSchema, setTargetSchema] = useState<"v1"|"v2">("v1")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const picker = useRef<HTMLInputElement>(null)
  const issues: Record<McpImportIssue,string> = {
    "invalid-name":w("Invalid server name", "Неподдерживаемое имя"),
    unsupported:w("Unsupported entry", "Неподдерживаемая запись"),
    "local-review":w("Local program; setup and review needed", "Локальная программа: нужна настройка и проверка"),
    "legacy-sse":w("Legacy SSE; verify transport manually", "Старый SSE: требуется отдельная проверка"),
    "manual-address":w("A fixed public HTTPS address is required", "Нужен постоянный публичный адрес HTTPS"),
    "configure-auth":w("Sign-in or headers need separate setup", "Вход или заголовки надо настроить отдельно"),
    duplicate:w("Duplicate name", "Повторяющееся имя"),
  }
  function inspect(raw: string, kind: McpImportFormat) {
    setError(""); setNotice(""); setPreview(null); setPicked(new Set())
    try {
      const result = previewMcpImport(raw, kind)
      setPreview(result)
      setSource("")
    } catch (e) {
      const key = e instanceof Error ? e.message : ""
      setError(key === "size" ? w("Choose a non-empty file under 128 KB.","Выбери непустой файл до 128 КБ.") :
        key === "syntax" ? w("The file is not valid JSON or TOML.","Не удалось прочитать JSON или TOML.") :
        w("No MCP settings found. Choose mcp.json, .mcp.json, or Codex config.toml.","Настройки MCP не найдены. Выбери mcp.json, .mcp.json или config.toml Codex."))
    }
  }
  return <section className="mcp-store-block" aria-label={w("Import MCP configuration","Импорт настроек MCP")}>
    <p>{w("Choose a manifest from Claude Code or Codex, or paste just its MCP section. Nothing runs, connects, or is saved during import.","Выбери манифест из Claude Code или Codex либо вставь только раздел MCP. Импорт ничего не запускает, не подключает и не сохраняет.")}</p>
    <div className="mcp-store-controls">
      <input ref={picker} type="file" accept=".json,.toml,application/json,text/plain,application/toml" hidden onChange={async event => {
        const input = event.currentTarget
        const file = input.files?.[0]
        input.value = ""
        if (!file) return
        setSource("")
        setError(""); setNotice(""); setPreview(null); setPicked(new Set())
        const detected = file.name.toLowerCase().endsWith(".toml") ? "toml" : "json"
        setFormat(detected)
        if (file.size > maxMcpSource) { setError(w("Choose a file under 128 KB.","Выбери файл до 128 КБ.")); return }
        setBusy(true)
        try { inspect(await file.text(), detected) }
        catch { setError(w("Could not read the file.","Не удалось прочитать файл.")) }
        finally { setBusy(false) }
      }} />
      <button type="button" className="btn btn-sm" disabled={busy} onClick={() => picker.current?.click()}><FileUp size={14} aria-hidden />{w("Choose file","Выбрать файл")}</button>
      <label>{w("Pasted format", "Формат текста")} <select aria-label={w("Pasted format", "Формат текста")} value={format} onChange={e => setFormat(e.target.value as McpImportFormat)} className="input"><option value="json">JSON</option><option value="toml">TOML</option></select></label>
    </div>
    <textarea className="input mcp-import-source" aria-label={w("MCP configuration", "Настройки MCP")} value={source} maxLength={maxMcpSource} rows={4} spellCheck={false}
      placeholder={w("Paste only MCP configuration; omit passwords and keys","Вставь раздел MCP без паролей и ключей")} onChange={e=>{setSource(e.currentTarget.value);setPreview(null);setPicked(new Set());setError("");setNotice("")}} />
    <div className="mcp-store-controls">
      <button type="button" className="btn btn-primary btn-sm" disabled={busy || !source.trim()} onClick={()=>inspect(source,format)}>{busy && <Loader2 className="spin" size={14} aria-hidden />}{w("Preview","Предпросмотр")}</button>
      {source && <button type="button" className="btn btn-ghost btn-sm" onClick={()=>setSource("")}>{w("Clear text","Очистить текст")}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {preview?.manifestOnly && <p role="status">{w("This manifest refers to another file. Choose that MCP file separately. AgentLink does not follow plugin paths automatically.","Этот манифест ссылается на другой файл. Выбери указанный файл MCP отдельно: AgentLink не открывает пути плагина автоматически.")}</p>}
    {preview?.limited && <p role="status">{w("Showing the first 40 entries.","Показаны первые 40 записей.")}</p>}
    {preview && !preview.manifestOnly && <>
      {!preview.recipes.length && <p>{w("This configuration does not list servers.","В конфигурации нет серверов.")}</p>}
      <ul className="mcp-import-list">
        {preview.recipes.map(recipe => <li key={recipe.id}>
          <label>
            <input type="checkbox" checked={picked.has(recipe.id)} disabled={!!recipe.issue || !recipe.url} onChange={e=>{
              const checked=e.currentTarget.checked
              setPicked(old=>{const next=new Set(old);checked?next.add(recipe.id):next.delete(recipe.id);return next})
              setNotice("")
            }} />
            <strong>{recipe.name}</strong> {recipe.host && <span>{recipe.host}</span>}
          </label>
          <small>{recipe.issue ? issues[recipe.issue] : w("HTTPS server; can be exported disabled","HTTPS-сервер: можно скопировать в выключенном виде")}</small>
        </li>)}
      </ul>
      <div className="mcp-store-controls">
        <label>{w("OpenCode format","Формат OpenCode")} <select className="input" value={targetSchema} onChange={e=>setTargetSchema(e.target.value as "v1"|"v2")}><option value="v1">1.x</option><option value="v2">2.x</option></select></label>
        <button type="button" className="btn btn-sm" disabled={!picked.size} onClick={async ()=>{
          try { await navigator.clipboard.writeText(exportMcpPreview(preview.recipes,picked,targetSchema));setNotice(w("Disabled configuration copied.","Выключенная конфигурация скопирована.")) }
          catch {setNotice(w("Could not access the clipboard.","Не удалось открыть буфер обмена."))}
        }}><Clipboard size={14} aria-hidden />{w("Copy disabled settings","Копировать выключенные настройки")}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
    </>}
  </section>
}
