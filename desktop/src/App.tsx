import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react"
import {
  Activity,
  Bot,
  ChevronRight,
  Clock,
  Command,
  FolderGit2,
  FolderOpen,
  Layers3,
  PanelRight,
  MessageSquare,
  Network,
  PanelLeft,
  Plus,
  Plug,
  Unplug,
  Server,
  Settings,
  Terminal,
  X,
} from "lucide-react"
import { version as packageVersion } from "../package.json"
import type { AutoApproveConfig, DesktopConfig, LocalProbeResult, SaveConfigPatch } from "../shared/ipc-types"
import { applyTheme, resolveTheme, type ThemeId } from "./themes"
import { t, type Lang } from "./i18n"
import { ToastStack, type ToastItem } from "./components/Toast"
import { TerminalDrawer } from "./components/TerminalDrawer"
import { CommandPalette } from "./components/CommandPalette"
import type { McpPanelTab } from "./components/McpPanel"
import { AttentionBar, type AttentionSessionItem } from "./components/AttentionBar"
import { ToolsDock, dockShortcuts, type DockProject, type ToolDockTab } from "./components/ToolsDock"
import { ChatsView } from "./views/ChatsView"
import { AcpView } from "./views/AcpView"
import { WorkspaceView } from "./views/WorkspaceView"
import { ServerView } from "./views/ServerView"
import { PcClientsView } from "./views/PcClientsView"
import { PcWorkflowView } from "./views/PcWorkflowView"
import { PcRuntimeView } from "./views/PcRuntimeView"
import { AutomationsView } from "./views/AutomationsView"
import { NetworkView } from "./views/NetworkView"
import { SettingsView } from "./views/SettingsView"
import {
  listProjects,
  type OpenCodeAgent,
  type ProjectInfo,
  type SessionInfo,
  type SlashCommand,
} from "./lib/opencode-client"

const McpPanel = lazy(() => import("./components/McpPanel").then(module => ({ default: module.McpPanel })))

type NavSection = "chats" | "acp" | "workspace" | "server" | "runtime" | "clients" | "network" | "automations" | "settings"

const DEFAULT_CONFIG: DesktopConfig = {
  theme: "system",
  language: "ru",
  mode: "local",
  localConnectDir: "",
  remoteServerUrl: "",
  remoteLauncherUrl: "",
  remoteLauncherPort: 4095,
  remoteUsername: "opencode",
  hasRemotePassword: false,
  workspaceDir: "",
  recentWorkspaces: [],
  minimizeToTray: true,
  launchAtLogin: false,
  autoApprove: { read: false, edit: false, safeCommands: false },
  compactChatMode: false,
  appVersion: packageVersion,
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<DesktopConfig>(DEFAULT_CONFIG)
  const [nav, setNav] = useState<NavSection>("chats")
  const [probe, setProbe] = useState<LocalProbeResult | null>(null)
  const [remoteServerOnline, setRemoteServerOnline] = useState<boolean | null>(null)
  const [remoteLauncherOnline, setRemoteLauncherOnline] = useState<boolean | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastIdRef = useRef(1)

  // Global UI drawers & modals
  const [sidebarVisible, setSidebarVisible] = useState(true)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [toolsTab, setToolsTab] = useState<ToolDockTab>("browser")
  const [acpProject, setAcpProject] = useState<DockProject | null>(null)
  const toolsToggle = useRef<HTMLButtonElement>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [mcpModalOpen, setMcpModalOpen] = useState(false)
  const [mcpTab, setMcpTab] = useState<McpPanelTab>("agentlink")
  const mcpDialog = useRef<HTMLDialogElement>(null)
  const mcpEntry = useRef<HTMLButtonElement>(null)
  const mcpClose = useRef<HTMLButtonElement>(null)
  const mcpReturnFocus = useRef<HTMLElement | null>(null)
  const [configReady, setConfigReady] = useState(false)
  const [checkedConnection, setCheckedConnection] = useState("")
  const latestConnection = useRef("")
  const newChatConsumed = useRef(0)

  // Cross-view sync for CommandPalette, AttentionBar, @terminal & notifications
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const [agents, setAgents] = useState<OpenCodeAgent[]>([])
  const [commands, setCommands] = useState<SlashCommand[]>([])
  const [attentionItems, setAttentionItems] = useState<AttentionSessionItem[]>([])
  const [focusSessionReq, setFocusSessionReq] = useState<{ sessionId: string; seq: number } | null>(null)
  const [newChatTick, setNewChatTick] = useState(0)
  const [globalSearchTick, setGlobalSearchTick] = useState(0)
  const [agentSelectReq, setAgentSelectReq] = useState<{ agent: string; seq: number } | null>(null)
  const [commandRunReq, setCommandRunReq] = useState<{ command: string; seq: number } | null>(null)
  const [insertPromptReq, setInsertPromptReq] = useState<{ text: string; seq: number } | null>(null)
  const terminalLinesRef = useRef<string[]>([])
  const seqRef = useRef(1)

  const lang: Lang = config.language === "en" ? "en" : "ru"
  const connectionKey = JSON.stringify([config.mode, config.localConnectDir, config.remoteServerUrl, config.remoteLauncherUrl, config.remoteLauncherPort])
  latestConnection.current = connectionKey
  const openMcp = useCallback((tab: McpPanelTab = "agentlink") => {
    mcpReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setMcpTab(tab)
    setMcpModalOpen(true)
  }, [])
  const closeMcp = useCallback(() => {
    mcpDialog.current?.close()
    setMcpModalOpen(false)
    const previous = mcpReturnFocus.current
    if (previous?.isConnected) previous.focus()
    else mcpEntry.current?.focus()
  }, [])
  useEffect(() => {
    if (mcpModalOpen && mcpDialog.current && !mcpDialog.current.open) {
      mcpDialog.current.showModal()
      mcpClose.current?.focus()
    }
  }, [mcpModalOpen])

  const notify = useCallback((text: string, tone: "info" | "success" | "error" = "info") => {
    const id = toastIdRef.current++
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id))
    }, 3200)
  }, [])

  const loadConfig = useCallback(async () => {
    try {
      const loaded = await window.agentLink.getConfig()
      setConfig({
        ...DEFAULT_CONFIG,
        ...loaded,
        autoApprove: { ...DEFAULT_CONFIG.autoApprove, ...(loaded.autoApprove || {}) },
      })
      applyTheme(resolveTheme(loaded.theme))
      document.documentElement.lang = loaded.language
    } catch {
      applyTheme("system")
    } finally { setConfigReady(true) }
  }, [])

  const saveConfig = useCallback(async (patch: SaveConfigPatch) => {
    const updated = await window.agentLink.saveConfig(patch)
    setConfig({
      ...DEFAULT_CONFIG,
      ...updated,
      autoApprove: { ...DEFAULT_CONFIG.autoApprove, ...(updated.autoApprove || {}) },
    })
    applyTheme(resolveTheme(updated.theme))
    document.documentElement.lang = updated.language
  }, [])

  const handleSaveAutoApprove = useCallback(
    async (patch: Partial<AutoApproveConfig>) => {
      await saveConfig({ autoApprove: patch })
    },
    [saveConfig],
  )

  const refreshProbe = useCallback(async () => {
    if (!configReady) return
    const stillCurrent = () => latestConnection.current === connectionKey
    try {
      if (config.mode === "local") {
        const res = await window.agentLink.localServer.probe()
        if (stillCurrent()) setProbe(res)
      } else {
        const [srv, lnch] = await Promise.all([
          window.agentLink.api({ target: "server", path: "/global/health", timeoutMs: 4000 }).catch(() => ({ ok: false })),
          window.agentLink.api({ target: "launcher", path: "/status", timeoutMs: 4000 }).catch(() => ({ ok: false })),
        ])
        if (stillCurrent()) {
          setRemoteServerOnline(Boolean(srv.ok))
          setRemoteLauncherOnline(Boolean(lnch.ok))
        }
      }
    } catch {
      if (stillCurrent()) {
        setProbe(null)
        setRemoteServerOnline(false)
        setRemoteLauncherOnline(false)
      }
    } finally {
      if (stillCurrent()) setCheckedConnection(connectionKey)
    }
  }, [configReady, config.mode, connectionKey])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  useEffect(() => {
    void refreshProbe()
    const timer = setInterval(() => void refreshProbe(), 10_000)
    return () => clearInterval(timer)
  }, [refreshProbe])

  const connectionChecked = configReady && checkedConnection === connectionKey
  const serverOnline = connectionChecked && (config.mode === "local" ? Boolean(probe?.serverHealthy) : remoteServerOnline === true)
  const launcherOnline = connectionChecked && (config.mode === "local" ? Boolean(probe?.launcherHealthy) : remoteLauncherOnline === true)
  const openConnection = useCallback(() => setNav(config.mode === "local" ? "server" : "settings"), [config.mode])
  const requestNewChat = useCallback(() => {
    if (!connectionChecked) return
    if (!serverOnline) { openConnection(); return }
    setNav("chats")
    setNewChatTick(n => n + 1)
  }, [connectionChecked, serverOnline, openConnection])
  const consumeNewChat = useCallback((sequence: number) => {
    if (sequence <= newChatConsumed.current) return false
    newChatConsumed.current = sequence
    return true
  }, [])
  const newChatLabel = !connectionChecked
    ? (lang === "ru" ? "Проверка OpenCode" : "Checking OpenCode")
    : serverOnline ? t(lang, "newSession") : (lang === "ru" ? "Подключить OpenCode" : "Connect OpenCode")
  const mcpLabel = lang === "ru" ? "Инструменты MCP" : "MCP tools"
  const remoteHost = (() => { try { return new URL(config.remoteLauncherUrl || config.remoteServerUrl).host } catch { return "" } })()
  const serverReachable = connectionChecked ? config.mode === "local" ? probe?.serverHealthy ?? null : remoteServerOnline : null
  const launcherReachable = connectionChecked ? config.mode === "local" ? probe?.launcherHealthy ?? null : remoteLauncherOnline : null

  useEffect(() => {
    if (!serverOnline) return
    void listProjects()
      .then(setProjects)
      .catch(() => {})
  }, [serverOnline])

  // Native notification click -> jump directly to session
  useEffect(() => {
    const unsub = window.agentLink.onFocusSession((sessionId) => {
      if (!sessionId) return
      setNav("chats")
      setFocusSessionReq({ sessionId, seq: seqRef.current++ })
    })
    return unsub
  }, [])

  // Global keyboard shortcuts: Ctrl+K, Ctrl+`, Ctrl+N, Ctrl+B, Ctrl+Shift+F
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (e.shiftKey && key === "f") {
        e.preventDefault()
        setNav("workspace")
        setSidebarVisible(true)
        setGlobalSearchTick((n) => n + 1)
        return
      }
      if (e.shiftKey) return
      if (key === "k") {
        e.preventDefault()
        setPaletteOpen((v) => !v)
      } else if (e.code === "Backquote" || key === "`") {
        e.preventDefault()
        setTerminalOpen((v) => !v)
      } else if (key === "n") {
        e.preventDefault()
        requestNewChat()
      } else if (key === "b") {
        e.preventDefault()
        setSidebarVisible((v) => !v)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [requestNewChat])

  const handleSelectWorkspace = useCallback(
    async (dir: string) => {
      const clean = dir.trim()
      if (!clean) return
      const recent = [clean, ...config.recentWorkspaces.filter((p) => p !== clean)].slice(0, 10)
      await saveConfig({ workspaceDir: clean, recentWorkspaces: recent })
    },
    [config.recentWorkspaces, saveConfig],
  )

  const handlePickWorkspace = useCallback(async () => {
    const picked = await window.agentLink.pickDirectory(config.workspaceDir || undefined)
    if (picked) {
      await handleSelectWorkspace(picked)
    }
  }, [config.workspaceDir, handleSelectWorkspace])

  const handleTerminalOutput = useCallback((lines: string[]) => {
    terminalLinesRef.current = lines
  }, [])

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
    { id: "chats", label: t(lang, "navChats"), icon: <MessageSquare size={17} /> },
    { id: "acp", label: t(lang, "navAcp"), icon: <Bot size={17} /> },
    { id: "workspace", label: t(lang, "navWorkspace"), icon: <FolderGit2 size={17} /> },
    { id: "automations", label: t(lang, "navAutomations"), icon: <Clock size={17} /> },
    { id: "network", label: t(lang, "navNetwork"), icon: <Network size={17} /> },
    { id: "server", label: t(lang, "navServer"), icon: <Server size={17} /> },
    { id: "clients", label: lang === "ru" ? "Клиенты на ПК" : "PC clients", icon: <Layers3 size={17} /> },
    { id: "runtime", label: lang === "ru" ? "Модели и нагрузка" : "Models & hardware", icon: <Activity size={17} /> },
    { id: "settings", label: t(lang, "navSettings"), icon: <Settings size={17} /> },
  ]

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="titlebar-left">
          <div className="brand-mark" aria-hidden="true"><Terminal size={14} /></div>
          <span className="brand-title">AgentLink</span>
          <span className="brand-badge">v{config.appVersion}</span>
        </div>

        <div className="titlebar-center">
          <button type="button" className="command-launcher" onClick={() => setPaletteOpen(true)} title={t(lang, "commandPaletteBtn")} aria-keyshortcuts="Control+K">
            <Command size={14} aria-hidden="true" />
            <span>{t(lang, "commandPaletteBtn")}</span>
            <kbd className="kbd">Ctrl+K</kbd>
          </button>
        </div>
      </header>

      {/* Mission Control Attention Bar */}
      <AttentionBar
        lang={lang}
        items={attentionItems}
        onSelectSession={(sid) => {
          setNav("chats")
          setFocusSessionReq({ sessionId: sid, seq: seqRef.current++ })
        }}
      />

      {/* Main Layout */}
      <div className="app-body">
        <nav className="nav-rail" aria-label={lang === "ru" ? "Основная навигация" : "Main navigation"}>
          <button type="button" className="nav-primary" onClick={requestNewChat} disabled={!connectionChecked} title={newChatLabel} aria-label={newChatLabel}>
            {serverOnline ? <Plus size={16} aria-hidden="true" /> : <Unplug size={16} aria-hidden="true" />}
            <span>{newChatLabel}</span>
          </button>
          {[
            { label: lang === "ru" ? "Работа" : "Work", items: navItems.slice(0, 4) },
            { label: lang === "ru" ? "Система" : "System", items: navItems.slice(4) },
          ].map((group) => (
            <div className="nav-group" key={group.label}>
              <span className="nav-group-label">{group.label}</span>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${nav === item.id ? "active" : ""}`}
                  aria-current={nav === item.id ? "page" : undefined}
                  aria-label={item.label}
                  onClick={() => setNav(item.id)}
                  title={item.label}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="nav-spacer" />
          <div className="nav-footer">
            <button type="button" className="nav-connection" onClick={() => setNav("server")} title={`OpenCode: ${t(lang, serverOnline ? "statusOnline" : "statusOffline")} · ${t(lang, "navServer")}`} aria-label={`OpenCode: ${t(lang, serverOnline ? "statusOnline" : "statusOffline")}`}>
              <span className={`status-dot ${serverOnline ? "online" : "offline"}`} />
              <span>OpenCode</span>
            </button>
            <button type="button" className="nav-connection" onClick={() => setNav("server")} title={`${t(lang, "launcherLabel")}: ${t(lang, launcherOnline ? "statusOnline" : "statusOffline")} · ${t(lang, "navServer")}`} aria-label={`${t(lang, "launcherLabel")}: ${t(lang, launcherOnline ? "statusOnline" : "statusOffline")}`}>
              <span className={`status-dot ${launcherOnline ? "online" : "offline"}`} />
              <span>{t(lang, "launcherLabel")}</span>
            </button>
          </div>
        </nav>

        <div className="workspace-frame">
          <div className="workspace-context">
            <div className="workspace-breadcrumb">
              <button type="button" className="context-icon" onClick={() => setSidebarVisible((v) => !v)} title={t(lang, "toggleSidebar")} aria-label={t(lang, "toggleSidebar")} aria-pressed={sidebarVisible}>
                <PanelLeft size={16} />
              </button>
              <button type="button" className="workspace-picker" onClick={() => void handlePickWorkspace()} title={config.workspaceDir ? `${t(lang, "pickWorkingDir")}: ${config.workspaceDir}` : t(lang, "pickWorkingDir")} aria-label={t(lang, "pickWorkingDir")}>
                <FolderOpen size={16} aria-hidden="true" />
                <span>{config.workspaceDir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || t(lang, "noWorkingDir")}</span>
              </button>
              <ChevronRight className="workspace-chevron" size={14} aria-hidden="true" />
              <span className="workspace-current">{navItems.find((item) => item.id === nav)?.label}</span>
            </div>
            <div className="workspace-actions">
              <button type="button" className="context-icon" onClick={() => setTerminalOpen((v) => !v)} title={t(lang, "terminalBtn")} aria-label={t(lang, "terminalBtn")} aria-pressed={terminalOpen}>
                <Terminal size={16} />
                <span>{t(lang, "terminalBtn")}</span>
              </button>
              <button ref={mcpEntry} type="button" className="context-icon" onClick={() => openMcp()} title={mcpLabel}
                aria-label={mcpLabel} aria-haspopup="dialog">
                <Plug size={16} aria-hidden="true" />
                <span>MCP</span>
              </button>
              <button ref={toolsToggle} type="button" className="context-icon" onClick={() => setToolsOpen(v => !v)} title={dockShortcuts.label[lang]}
                aria-label={dockShortcuts.label[lang]} aria-expanded={toolsOpen} aria-controls={toolsOpen ? "workspace-tools-panel" : undefined}>
                <PanelRight size={16} aria-hidden />
                <span>{dockShortcuts.label[lang]}</span>
              </button>
            </div>
          </div>
          <div style={{ flex: 1, display: "flex", position: "relative", minWidth: 0, minHeight: 0, overflow: "hidden" }}>
            <main className="main-content">
              {nav === "chats" && (
                <ChatsView
                  lang={lang}
                  workspaceDir={config.workspaceDir}
                  serverOnline={serverOnline}
                  sidebarVisible={sidebarVisible}
                  autoApprove={config.autoApprove}
                  onSaveAutoApprove={(patch) => void handleSaveAutoApprove(patch)}
                  compactChatMode={config.compactChatMode}
                  onToggleCompactChatMode={() => void saveConfig({ compactChatMode: !config.compactChatMode })}
                  terminalLinesRef={terminalLinesRef}
                  focusSessionRequest={focusSessionReq}
                  newChatTrigger={newChatTick}
                  consumeNewChat={consumeNewChat}
                  onOpenConnection={connectionChecked ? openConnection : undefined}
                  agentSelectRequest={agentSelectReq}
                  commandRunRequest={commandRunReq}
                  insertPromptRequest={insertPromptReq}
                  onSessionsSync={setSessions}
                  onAgentsSync={setAgents}
                  onCommandsSync={setCommands}
                  onAttentionSync={setAttentionItems}
                  onNotify={notify}
                />
              )}
              {nav === "acp" && (
                <AcpView
                  lang={lang}
                  workspaceDir={config.workspaceDir}
                  localConnection={config.mode === "local"}
                  launcherOnline={launcherOnline}
                  onProjectContext={setAcpProject}
                  onNotify={notify}
                />
              )}
              {nav === "workspace" && (
                <WorkspaceView
                  lang={lang}
                  workspaceDir={config.workspaceDir}
                  recentWorkspaces={config.recentWorkspaces}
                  sidebarVisible={sidebarVisible}
                  globalSearchTrigger={globalSearchTick}
                  onSelectWorkspace={(dir) => void handleSelectWorkspace(dir)}
                  onPickWorkspace={() => void handlePickWorkspace()}
                  onNotify={notify}
                />
              )}
              {nav === "network" && (
                <NetworkView
                  key={JSON.stringify([connectionKey, config.workspaceDir])}
                  lang={lang}
                  directory={config.workspaceDir || undefined}
                  server={serverReachable}
                  launcher={launcherReachable}
                  onServer={openConnection}
                  onAgents={() => setNav("acp")}
                  onConnectors={openMcp}
                  scopeLabel={config.mode === "local" ? t(lang, "mapThisDevice") : (() => {
                    try { return new URL(config.remoteLauncherUrl || config.remoteServerUrl).host } catch { return undefined }
                  })()}
                />
              )}
              {nav === "server" && (
                <ServerView
                  lang={lang}
                  workspaceDir={config.workspaceDir}
                  probe={probe}
                  onRefreshProbe={refreshProbe}
                  onNotify={notify}
                />
              )}
              {nav === "clients" && (
                <PcClientsView lang={lang}>
                  <PcWorkflowView lang={lang} cwd={config.workspaceDir || ""} launcherReady={config.mode === "local" && launcherOnline}
                    onPickWorkspace={() => void handlePickWorkspace()} />
                </PcClientsView>
              )}
              {nav === "runtime" && <PcRuntimeView lang={lang} launcherOnline={launcherOnline} onNotify={notify} />}
              {nav === "automations" && (
                <AutomationsView
                  lang={lang}
                  workspaceDir={config.workspaceDir}
                  onPickWorkspace={() => void handlePickWorkspace()}
                  onInsertPrompt={(text) => {
                    setNav("chats")
                    setInsertPromptReq({ text, seq: seqRef.current++ })
                  }}
                  onOpenSession={(sid) => {
                    setNav("chats")
                    setFocusSessionReq({ sessionId: sid, seq: seqRef.current++ })
                  }}
                  onNotify={notify}
                />
              )}
              {nav === "settings" && (
                <SettingsView config={config} onSaveConfig={saveConfig} onNotify={notify} />
              )}
            </main>

            {toolsOpen && <ToolsDock lang={lang} tab={toolsTab} setTab={setToolsTab}
              close={() => { setToolsOpen(false); toolsToggle.current?.focus() }}
              host={config.mode === "local" ? (probe?.computerName || (lang === "ru" ? "Этот компьютер" : "This computer")) : (remoteHost || (lang === "ru" ? "Подключённый компьютер" : "Remote computer"))}
              online={launcherOnline} serverOnline={serverOnline} version={config.mode === "local" ? probe?.launcherVersion ?? null : null}
              project={nav === "acp" ? acpProject : null} workspace={config.workspaceDir}
              onOpenWorkspaces={() => setNav("workspace")} onConnections={() => setNav("server")}
              onClients={() => setNav("clients")} onHardware={() => setNav("runtime")}
              onConnectors={openMcp} onNotify={notify} />}
          </div>

          {/* Built-in Resizable xterm.js Terminal Drawer */}
          <TerminalDrawer
            open={terminalOpen}
            lang={lang}
            theme={resolveTheme(config.theme)}
            directory={config.workspaceDir}
            serverOnline={serverOnline}
            onClose={() => setTerminalOpen(false)}
            onOutputUpdate={handleTerminalOutput}
            onNotify={notify}
          />
        </div>
      </div>

      {/* Ctrl+K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        lang={lang}
        sessions={sessions}
        projects={projects}
        commands={commands}
        agents={agents}
        onClose={() => setPaletteOpen(false)}
        onNewChat={requestNewChat}
        onSelectSession={(sid) => {
          setNav("chats")
          setFocusSessionReq({ sessionId: sid, seq: seqRef.current++ })
        }}
        onSelectProject={(dir) => void handleSelectWorkspace(dir)}
        onRunSlashCommand={(cmd) => {
          setNav("chats")
          setCommandRunReq({ command: cmd, seq: seqRef.current++ })
        }}
        onSelectAgent={(ag) => {
          setNav("chats")
          setAgentSelectReq({ agent: ag, seq: seqRef.current++ })
        }}
        onSelectNav={setNav}
        onSelectTheme={(tid: ThemeId) => void saveConfig({ theme: tid })}
        onToggleTerminal={() => setTerminalOpen((v) => !v)}
        onToggleSidebar={() => setSidebarVisible((v) => !v)}
        onTogglePreview={() => { setToolsOpen(v => !v || toolsTab !== "browser"); setToolsTab("browser") }}
        onGlobalSearch={() => {
          setNav("workspace")
          setSidebarVisible(true)
          setGlobalSearchTick((n) => n + 1)
        }}
        onOpenMcpModal={() => openMcp()}
      />

      {mcpModalOpen && (
        <dialog ref={mcpDialog} className="modal-card mcp-store-modal mcp-native-dialog" aria-label={t(lang, "mcpTitle")}
          onCancel={e => { e.preventDefault(); closeMcp() }}
          onClick={e => { if (e.target === e.currentTarget) closeMcp() }}
          onKeyDown={e => { if (e.ctrlKey || e.metaKey) e.stopPropagation() }}>
          <div className="mcp-native-content">
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
              <button ref={mcpClose} type="button" className="btn btn-icon btn-ghost" aria-label={t(lang, "close")} onClick={closeMcp}>
                <X size={15} />
              </button>
            </div>
            <Suspense fallback={<p role="status">{lang === "ru" ? "Открываю инструменты MCP…" : "Opening MCP tools…"}</p>}>
              <McpPanel lang={lang} directory={config.workspaceDir || undefined} onNotify={notify} initialTab={mcpTab} />
            </Suspense>
          </div>
        </dialog>
      )}

      <ToastStack toasts={toasts} />
    </div>
  )
}
