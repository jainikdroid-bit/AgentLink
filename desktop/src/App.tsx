import React, { useCallback, useEffect, useRef, useState } from "react"
import {
  Bot,
  FolderGit2,
  FolderOpen,
  MessageSquare,
  Server,
  Settings,
  Terminal,
} from "lucide-react"
import type { DesktopConfig, LocalProbeResult, SaveConfigPatch } from "../shared/ipc-types"
import { applyTheme, resolveTheme } from "./themes"
import { t, type Lang } from "./i18n"
import { ToastStack, type ToastItem } from "./components/Toast"
import { ChatsView } from "./views/ChatsView"
import { AcpView } from "./views/AcpView"
import { WorkspaceView } from "./views/WorkspaceView"
import { ServerView } from "./views/ServerView"
import { SettingsView } from "./views/SettingsView"

type NavSection = "chats" | "acp" | "workspace" | "server" | "settings"

const DEFAULT_CONFIG: DesktopConfig = {
  theme: "cyber",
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
  appVersion: "0.27.3",
}

export const App: React.FC = () => {
  const [config, setConfig] = useState<DesktopConfig>(DEFAULT_CONFIG)
  const [nav, setNav] = useState<NavSection>("chats")
  const [probe, setProbe] = useState<LocalProbeResult | null>(null)
  const [remoteServerOnline, setRemoteServerOnline] = useState(false)
  const [remoteLauncherOnline, setRemoteLauncherOnline] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastIdRef = useRef(1)

  const lang: Lang = config.language === "en" ? "en" : "ru"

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
      setConfig(loaded)
      applyTheme(resolveTheme(loaded.theme))
      document.documentElement.lang = loaded.language
    } catch {
      applyTheme("cyber")
    }
  }, [])

  const saveConfig = useCallback(
    async (patch: SaveConfigPatch) => {
      const updated = await window.agentLink.saveConfig(patch)
      setConfig(updated)
      applyTheme(resolveTheme(updated.theme))
      document.documentElement.lang = updated.language
    },
    [],
  )

  const refreshProbe = useCallback(async () => {
    if (config.mode === "local") {
      try {
        const res = await window.agentLink.localServer.probe()
        setProbe(res)
      } catch {
        // ignore probe error
      }
      return
    }
    try {
      const [srv, lnch] = await Promise.all([
        window.agentLink.api({ target: "server", path: "/global/health", timeoutMs: 4000 }).catch(() => ({ ok: false })),
        window.agentLink.api({ target: "launcher", path: "/status", timeoutMs: 4000 }).catch(() => ({ ok: false })),
      ])
      setRemoteServerOnline(Boolean(srv.ok))
      setRemoteLauncherOnline(Boolean(lnch.ok))
    } catch {
      setRemoteServerOnline(false)
      setRemoteLauncherOnline(false)
    }
  }, [config.mode])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  useEffect(() => {
    void refreshProbe()
    const timer = setInterval(() => void refreshProbe(), 10_000)
    return () => clearInterval(timer)
  }, [refreshProbe])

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

  const serverOnline = config.mode === "local" ? Boolean(probe?.serverHealthy) : remoteServerOnline
  const launcherOnline = config.mode === "local" ? Boolean(probe?.launcherHealthy) : remoteLauncherOnline

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
    { id: "chats", label: t(lang, "navChats"), icon: <MessageSquare size={17} /> },
    { id: "acp", label: t(lang, "navAcp"), icon: <Bot size={17} /> },
    { id: "workspace", label: t(lang, "navWorkspace"), icon: <FolderGit2 size={17} /> },
    { id: "server", label: t(lang, "navServer"), icon: <Server size={17} /> },
    { id: "settings", label: t(lang, "navSettings"), icon: <Settings size={17} /> },
  ]

  return (
    <div className="app-shell">
      {/* Top Draggable Titlebar */}
      <header className="titlebar">
        <div className="titlebar-left">
          <div className="brand-mark">
            <Terminal size={14} />
          </div>
          <span className="brand-title">{t(lang, "appTitle")}</span>
          <span className="brand-badge">v{config.appVersion}</span>
        </div>

        <div className="titlebar-center">
          <button
            type="button"
            className="dir-pill"
            onClick={() => void handlePickWorkspace()}
            title={config.workspaceDir || t(lang, "pickWorkingDir")}
          >
            <FolderOpen size={14} color="var(--cyan)" />
            <span className="dir-pill-path">{config.workspaceDir || t(lang, "noWorkingDir")}</span>
          </button>
        </div>

        <div className="titlebar-status">
          <button type="button" className="status-chip" onClick={() => setNav("server")} title={t(lang, "opencodePort")}>
            <span className={`status-dot ${serverOnline ? "online" : "offline"}`} />
            <span>{t(lang, "opencodeLabel")}</span>
          </button>
          <button type="button" className="status-chip" onClick={() => setNav("server")} title={t(lang, "launcherPort")}>
            <span className={`status-dot ${launcherOnline ? "online" : "offline"}`} />
            <span>{t(lang, "launcherLabel")}</span>
          </button>
        </div>
      </header>

      {/* Main Layout */}
      <div className="app-body">
        <nav className="nav-rail" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${nav === item.id ? "active" : ""}`}
              onClick={() => setNav(item.id)}
              title={item.label}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
          <div className="nav-spacer" />
          <div className="nav-footer">
            <span>{config.mode === "local" ? "LOCAL" : "REMOTE"}</span>
            <span>{config.theme.toUpperCase()}</span>
          </div>
        </nav>

        <main className="main-content">
          {nav === "chats" && (
            <ChatsView
              lang={lang}
              workspaceDir={config.workspaceDir}
              serverOnline={serverOnline}
              onNotify={notify}
            />
          )}
          {nav === "acp" && (
            <AcpView
              lang={lang}
              workspaceDir={config.workspaceDir}
              launcherOnline={launcherOnline}
              onNotify={notify}
            />
          )}
          {nav === "workspace" && (
            <WorkspaceView
              lang={lang}
              workspaceDir={config.workspaceDir}
              recentWorkspaces={config.recentWorkspaces}
              onSelectWorkspace={(dir) => void handleSelectWorkspace(dir)}
              onPickWorkspace={() => void handlePickWorkspace()}
              onNotify={notify}
            />
          )}
          {nav === "server" && (
            <ServerView
              lang={lang}
              probe={probe}
              onRefreshProbe={refreshProbe}
              onNotify={notify}
            />
          )}
          {nav === "settings" && (
            <SettingsView config={config} onSaveConfig={saveConfig} onNotify={notify} />
          )}
        </main>
      </div>

      <ToastStack toasts={toasts} />
    </div>
  )
}
