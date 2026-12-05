import { useEffect, useRef } from "react"
import { FolderOpen, Globe, Monitor, PanelRight, X } from "lucide-react"
import type { Lang } from "../i18n"
import { PreviewPanel } from "./PreviewPanel"
import { AcpProjectFilesAction } from "./AcpProjectFiles"
import "./ToolsDock.css"

export type ToolDockTab = "browser" | "computer" | "project"
export type DockProject = { sessionId: string; cwd: string; available: boolean }
export const dockShortcuts = { label: { en: "Tools panel", ru: "Панель инструментов" } }
type Props = {
  lang: Lang; tab: ToolDockTab; setTab: (tab: ToolDockTab) => void; close: () => void
  host: string; online: boolean; serverOnline: boolean; version: number | null
  project: DockProject | null; workspace: string; onOpenWorkspaces: () => void
  onConnections: () => void; onClients: () => void; onHardware: () => void; onConnectors: () => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}
export function ToolsDock(p: Props) {
  const w = (en: string, ru: string) => p.lang === "ru" ? ru : en
  const label = dockShortcuts.label[p.lang]
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [])
  const tabs = [
    { id: "browser", title: w("Browser", "Браузер"), Icon: Globe },
    { id: "computer", title: w("Computer", "Компьютер"), Icon: Monitor },
    { id: "project", title: w("Files", "Файлы"), Icon: FolderOpen },
  ] as const
  return <aside className="tools-dock" id="workspace-tools-panel" aria-label={label}
    onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); p.close() } }}>
    <header className="tools-dock-top">
      <h2><PanelRight size={14} aria-hidden /> {label}</h2>
      <button ref={closeRef} type="button" className="btn btn-ghost btn-icon" onClick={p.close} aria-label={w("Close tools panel", "Закрыть панель инструментов")}><X size={15} aria-hidden /></button>
    </header>
    <div className="tools-dock-tabs" role="group" aria-label={w("Tools", "Инструменты")}>
      {tabs.map(({ id, title, Icon }) => <button key={id} type="button" className="tools-dock-tab" aria-pressed={p.tab === id}
        aria-controls="workspace-tool-page" onClick={() => p.setTab(id)}><Icon size={14} aria-hidden />{title}</button>)}
    </div>
    <div className="tools-dock-page" id="workspace-tool-page" aria-label={tabs.find(x => x.id === p.tab)?.title}>
      {p.tab === "browser" && <PreviewPanel open embedded lang={p.lang} onClose={p.close} onNotify={p.onNotify} />}
      {p.tab === "computer" && <>
        <section className="tools-dock-card">
          <h3>{p.host}</h3>
          <div className="tools-status"><span className={`status-dot ${p.online ? "online" : "offline"}`} aria-hidden />{p.online ? w("Launcher connected","Лаунчер подключён") + (p.version ? " · v" + p.version : "") : w("Launcher offline","Лаунчер не на связи")}</div>
          <div className="tools-status"><span className={`status-dot ${p.serverOnline ? "online" : "offline"}`} aria-hidden />{p.serverOnline ? w("OpenCode responding","OpenCode отвечает") : w("OpenCode not connected","OpenCode не подключён")}</div>
          <div className="tools-shortcuts">
            <button type="button" className="btn btn-sm" onClick={p.onConnections}>{w("Connections","Подключения")}</button>
            <button type="button" className="btn btn-sm" onClick={p.onClients}>{w("PC clients","Клиенты ПК")}</button>
            <button type="button" className="btn btn-sm" onClick={p.onHardware}>{w("Hardware","Нагрузка")}</button>
            <button type="button" className="btn btn-sm" onClick={p.onConnectors}>{w("MCP tools","Инструменты MCP")}</button>
          </div>
        </section>
        <section className="tools-dock-card">
          <h3>{w("Screen and input", "Экран и управление")}</h3>
          <p>{w("The launcher connection does not grant screen, mouse or keyboard access to the agent.","Подключение лаунчера не даёт агенту доступ к экрану, мыши или клавиатуре.")}</p>
        </section>
      </>}
      {p.tab === "project" && <section className="tools-dock-card">
        <h3>{w("Working folder", "Рабочая папка")}</h3>
        {p.project ? <>
          <p>{p.project.cwd}</p>
          <AcpProjectFilesAction key={p.project.sessionId + ":" + p.project.cwd} lang={p.lang} bridgeId={p.project.sessionId}
            cwd={p.project.cwd} launcherOnline={p.online} exited={!p.project.available} />
        </> : <>
          <p>{p.workspace ? w("Selected workspace: ","Выбранная рабочая папка: ") + p.workspace : w("No workspace is selected.","Рабочая папка не выбрана.")}</p>
          <p>{w("For files attached to an agent chat, first open that chat. This view does not expand its access.","Для файлов, привязанных к чату агента, сначала открой сам чат. Эта панель не расширяет его права.")}</p>
          <button type="button" className="btn btn-sm" onClick={p.onOpenWorkspaces}>{w("Open workspace","Открыть рабочую область")}</button>
        </>}
      </section>}
    </div>
  </aside>
}
