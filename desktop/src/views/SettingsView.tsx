import React, { useEffect, useState } from "react"
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  Laptop,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Server,
  Sliders,
} from "lucide-react"
import type { DesktopConfig, ReleaseCheckResult, SaveConfigPatch } from "../../shared/ipc-types"
import { t, type Lang } from "../i18n"
import { PALETTES, THEME_IDS, resolveTheme, type ThemeId } from "../themes"
import { resetApiVersionCache } from "../lib/opencode-client"

interface SettingsViewProps {
  config: DesktopConfig
  onSaveConfig: (patch: SaveConfigPatch) => Promise<void>
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

export const SettingsView: React.FC<SettingsViewProps> = ({ config, onSaveConfig, onNotify }) => {
  const lang: Lang = config.language

  const [mode, setMode] = useState(config.mode)
  const [remoteServerUrl, setRemoteServerUrl] = useState(config.remoteServerUrl)
  const [remoteLauncherUrl, setRemoteLauncherUrl] = useState(config.remoteLauncherUrl)
  const [remoteLauncherPort, setRemoteLauncherPort] = useState(String(config.remoteLauncherPort || 4095))
  const [remoteUsername, setRemoteUsername] = useState(config.remoteUsername || "opencode")
  const [remotePassword, setRemotePassword] = useState("")
  const [savingConn, setSavingConn] = useState(false)

  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [release, setRelease] = useState<ReleaseCheckResult | null>(null)

  useEffect(() => {
    setMode(config.mode)
    setRemoteServerUrl(config.remoteServerUrl)
    setRemoteLauncherUrl(config.remoteLauncherUrl)
    setRemoteLauncherPort(String(config.remoteLauncherPort || 4095))
    setRemoteUsername(config.remoteUsername || "opencode")
  }, [config])

  const handleSaveConnection = async () => {
    setSavingConn(true)
    try {
      const patch: SaveConfigPatch = {
        mode,
        remoteServerUrl: remoteServerUrl.trim(),
        remoteLauncherUrl: remoteLauncherUrl.trim(),
        remoteLauncherPort: Number(remoteLauncherPort) || 4095,
        remoteUsername: remoteUsername.trim() || "opencode",
      }
      if (remotePassword.trim().length > 0) {
        patch.remotePassword = remotePassword
      }
      await onSaveConfig(patch)
      resetApiVersionCache()
      setRemotePassword("")
      onNotify(t(lang, "saved"), "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setSavingConn(false)
    }
  }

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true)
    try {
      const res = await window.agentLink.checkRelease()
      setRelease(res)
      if (!res.ok && res.error) {
        onNotify(res.error, "error")
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setCheckingUpdate(false)
    }
  }

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">{t(lang, "settingsTitle")}</h1>
      </div>

      {/* Appearance: Themes & Language */}
      <div className="card">
        <div className="card-title">
          <span className="card-title-left">
            <Palette size={16} color="var(--cyan)" />
            {t(lang, "appearanceSection")}
          </span>
        </div>

        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{t(lang, "themeLabel")}</div>
        <div className="theme-grid appearance-theme-grid" role="group" aria-label={t(lang, "themeLabel")}>
          {THEME_IDS.map((id: ThemeId) => {
            const p = PALETTES[id]
            const active = resolveTheme(config.theme) === id
            const name = ({
              system: lang === "ru" ? "Как в Windows" : "Follow system",
              cyber: lang === "ru" ? "Графит" : "Graphite",
              paper: lang === "ru" ? "Бумага" : "Paper",
              aurora: p.name, nebula: p.name, ember: p.name,
            })[id]
            const detail = id === "system"
              ? (lang === "ru" ? "Светлая или тёмная автоматически" : "Light or dark automatically")
              : (p.scheme === "light" ? (lang === "ru" ? "Светлая" : "Light") : (lang === "ru" ? "Тёмная" : "Dark"))
            const swatches = id === "system" ? [PALETTES.cyber.bg, PALETTES.cyber.cyan, PALETTES.paper.bg, PALETTES.paper.cyan] : [p.bg, p.surface2, p.cyan]
            return (
              <button
                key={id}
                type="button"
                className={`theme-card ${active ? "active" : ""}`}
                style={{ background: id === "system" ? "var(--surface)" : p.surface }}
                aria-pressed={active}
                onClick={() => void onSaveConfig({ theme: id })}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ color: id === "system" ? "var(--text)" : p.text }}>{name}</strong>
                  {active && <CheckCircle2 size={15} color={id === "system" ? "var(--cyan)" : p.cyan} aria-hidden />}
                </div>
                <span className="theme-card-description" style={{ color: id === "system" ? "var(--muted)" : p.muted }}>{detail}</span>
                <span className="theme-swatches" aria-hidden="true">
                  {swatches.map(color => <span key={color} className="theme-swatch" style={{ background: color, borderColor: p.border }} />)}
                </span>
              </button>
            )
          })}
        </div>

        <div className="toggle-row" style={{ marginTop: 6 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Globe size={15} color="var(--cyan)" />
            <strong>{t(lang, "languageLabel")}</strong>
          </div>
          <div className="tabs" style={{ width: 220 }}>
            <button
              type="button"
              className={`tab-btn ${config.language === "ru" ? "active" : ""}`}
              onClick={() => void onSaveConfig({ language: "ru" })}
            >
              Русский
            </button>
            <button
              type="button"
              className={`tab-btn ${config.language === "en" ? "active" : ""}`}
              onClick={() => void onSaveConfig({ language: "en" })}
            >
              English
            </button>
          </div>
        </div>

        <div className="toggle-row">
          <div>
            <strong>{t(lang, "compactChatMode")}</strong>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{t(lang, "compactChatModeDesc")}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.compactChatMode}
            className={`switch ${config.compactChatMode ? "on" : ""}`}
            onClick={() => void onSaveConfig({ compactChatMode: !config.compactChatMode })}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </div>

      {/* Connection Mode */}
      <div className="card">
        <div className="card-title">
          <span className="card-title-left">
            <Server size={16} color="var(--cyan)" />
            {t(lang, "connectionSection")}
          </span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
          <button
            type="button"
            className={`theme-card ${mode === "local" ? "active" : ""}`}
            onClick={() => setMode("local")}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Laptop size={16} color="var(--cyan)" />
              <strong>{t(lang, "modeLocal")}</strong>
            </div>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{t(lang, "modeLocalDesc")}</span>
          </button>

          <button
            type="button"
            className={`theme-card ${mode === "remote" ? "active" : ""}`}
            onClick={() => setMode("remote")}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Server size={16} color="var(--magenta)" />
              <strong>{t(lang, "modeRemote")}</strong>
            </div>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>{t(lang, "modeRemoteDesc")}</span>
          </button>
        </div>

        {mode === "remote" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <div>
              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                {t(lang, "serverUrlLabel")}
              </label>
              <input
                className="input"
                placeholder="http://100.x.y.z:4096"
                value={remoteServerUrl}
                onChange={(e) => setRemoteServerUrl(e.target.value)}
              />
            </div>
            <div>
              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                {t(lang, "launcherUrlLabel")}
              </label>
              <input
                className="input"
                placeholder="http://100.x.y.z:4095"
                value={remoteLauncherUrl}
                onChange={(e) => setRemoteLauncherUrl(e.target.value)}
              />
            </div>
            <div>
              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                {t(lang, "usernameLabel")}
              </label>
              <input
                className="input"
                value={remoteUsername}
                onChange={(e) => setRemoteUsername(e.target.value)}
              />
            </div>
            <div>
              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                {t(lang, "passwordLabel")}
              </label>
              <input
                type="password"
                className="input"
                placeholder={
                  config.hasRemotePassword ? t(lang, "passwordSavedPlaceholder") : t(lang, "passwordPlaceholder")
                }
                value={remotePassword}
                onChange={(e) => setRemotePassword(e.target.value)}
              />
            </div>
            <div>
              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                Launcher Port
              </label>
              <input
                className="input"
                type="number"
                value={remoteLauncherPort}
                onChange={(e) => setRemoteLauncherPort(e.target.value)}
              />
            </div>
          </div>
        )}

        <div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={savingConn}
            onClick={() => void handleSaveConnection()}
          >
            {savingConn ? <Loader2 size={13} className="spin" /> : <Save size={13} />}
            {t(lang, "saveConnection")}
          </button>
        </div>
      </div>

      {/* System & Window */}
      <div className="card">
        <div className="card-title">
          <span className="card-title-left">
            <Sliders size={16} color="var(--cyan)" />
            {t(lang, "systemSection")}
          </span>
        </div>

        <div className="toggle-row">
          <div>
            <strong>{t(lang, "autostartLabel")}</strong>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{t(lang, "autostartDesc")}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.launchAtLogin}
            className={`switch ${config.launchAtLogin ? "on" : ""}`}
            onClick={() => void onSaveConfig({ launchAtLogin: !config.launchAtLogin })}
          >
            <span className="switch-thumb" />
          </button>
        </div>

        <div className="toggle-row">
          <div>
            <strong>{t(lang, "minimizeToTrayLabel")}</strong>
            <div style={{ fontSize: 12, color: "var(--muted)" }}>{t(lang, "minimizeToTrayDesc")}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.minimizeToTray}
            className={`switch ${config.minimizeToTray ? "on" : ""}`}
            onClick={() => void onSaveConfig({ minimizeToTray: !config.minimizeToTray })}
          >
            <span className="switch-thumb" />
          </button>
        </div>
      </div>

      {/* Updates */}
      <div className="card">
        <div className="card-title">
          <span className="card-title-left">
            <Download size={16} color="var(--cyan)" />
            {t(lang, "updatesSection")}
          </span>
          <span className="badge badge-cyan">v{config.appVersion}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
            {t(lang, "currentVersion")}: <strong>v{config.appVersion}</strong>
            {release?.ok && (
              <span style={{ marginLeft: 12, color: release.hasUpdate ? "var(--amber)" : "var(--green)" }}>
                {release.hasUpdate
                  ? t(lang, "updateAvailable", { version: release.latestVersion || "" })
                  : t(lang, "upToDate")}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
            >
              {checkingUpdate ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
              {checkingUpdate ? t(lang, "checkingUpdates") : t(lang, "checkUpdates")}
            </button>
            {release?.releaseUrl && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => void window.agentLink.openExternal(release.releaseUrl)}
              >
                <ExternalLink size={13} />
                {t(lang, "openReleasePage")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
