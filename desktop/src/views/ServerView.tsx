import React, { lazy, Suspense, useCallback, useEffect, useState } from "react"
import {
  Activity,
  Copy,
  Cpu,
  HardDrive,
  Loader2,
  Play,
  QrCode,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  Terminal,
  Wifi,
} from "lucide-react"
import type { LocalProbeResult, PairingPayload } from "../../shared/ipc-types"
import { t, type Lang } from "../i18n"
import {
  fetchHostHardware,
  fetchLocalLlm,
  triggerLocalLlm,
  type HostHardware,
  type LocalLlmStatus,
} from "../lib/opencode-client"
const McpPanel = lazy(() => import("../components/McpPanel").then(module => ({ default: module.McpPanel })))

interface ServerViewProps {
  lang: Lang
  workspaceDir: string
  probe: LocalProbeResult | null
  onRefreshProbe: () => Promise<void>
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let v = bytes
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(1)} ${units[i]}`
}

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return `${h}h ${m}m`
}

function barTone(pct: number): string {
  if (pct >= 88) return "danger"
  if (pct >= 70) return "warn"
  return ""
}

export const ServerView: React.FC<ServerViewProps> = ({ lang, workspaceDir, probe, onRefreshProbe, onNotify }) => {
  const [actionBusy, setActionBusy] = useState<string | null>(null)
  const [hardware, setHardware] = useState<HostHardware | null>(null)
  const [llm, setLlm] = useState<LocalLlmStatus>({ available: false })
  const [llmBusyModel, setLlmBusyModel] = useState<string | null>(null)
  const [pairing, setPairing] = useState<PairingPayload | null>(null)
  const [pairingLeftSec, setPairingLeftSec] = useState(0)
  const [logs, setLogs] = useState<string[]>([])
  const [logPath, setLogPath] = useState<string | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(true)

  const loadMetricsAndLlm = useCallback(async () => {
    try {
      const [hw, llmSt, logRes] = await Promise.all([
        fetchHostHardware().catch(() => null),
        fetchLocalLlm().catch(() => ({ available: false })),
        window.agentLink.localServer.getLogs(120).catch(() => null),
      ])
      if (hw) setHardware(hw)
      setLlm(llmSt)
      if (logRes?.ok) {
        setLogs(logRes.lines)
        setLogPath(logRes.logPath)
      }
    } catch {
      // ignore transient errors
    }
  }, [])

  useEffect(() => {
    void loadMetricsAndLlm()
  }, [loadMetricsAndLlm])

  useEffect(() => {
    if (!autoRefresh) return
    const timer = setInterval(() => {
      void onRefreshProbe()
      void loadMetricsAndLlm()
    }, 5000)
    return () => clearInterval(timer)
  }, [autoRefresh, onRefreshProbe, loadMetricsAndLlm])

  useEffect(() => {
    if (!pairing?.expiresAt) {
      setPairingLeftSec(0)
      return
    }
    const tick = () => {
      const sec = Math.max(0, Math.floor((pairing.expiresAt! - Date.now()) / 1000))
      setPairingLeftSec(sec)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [pairing])

  const handleServerAction = async (action: "start" | "stop" | "restart") => {
    setActionBusy(action)
    try {
      const res = await window.agentLink.localServer.action(action)
      if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
      await onRefreshProbe()
      await loadMetricsAndLlm()
      onNotify(`${action.toUpperCase()} OK`, "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setActionBusy(null)
    }
  }

  const handleStartLauncher = async () => {
    setActionBusy("launcher")
    try {
      const res = await window.agentLink.localServer.startLauncher()
      if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
      await onRefreshProbe()
      await loadMetricsAndLlm()
      onNotify("Launcher OK", "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setActionBusy(null)
    }
  }

  const handleGeneratePairing = async () => {
    setActionBusy("pair")
    try {
      const res = await window.agentLink.localServer.generatePairing()
      if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
      setPairing(res)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setActionBusy(null)
    }
  }

  const handleLlmToggle = async (modelId: string, action: "load" | "unload") => {
    setLlmBusyModel(modelId)
    try {
      await triggerLocalLlm(action, modelId)
      await loadMetricsAndLlm()
      onNotify(`${modelId}: ${action}`, "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setLlmBusyModel(null)
    }
  }

  const copyValue = async (text: string) => {
    await window.agentLink.copyText(text)
    onNotify(t(lang, "copied"), "success")
  }

  const ramUsed = hardware ? hardware.memory.totalBytes - hardware.memory.availableBytes : 0
  const ramPct = hardware && hardware.memory.totalBytes > 0 ? Math.round((ramUsed / hardware.memory.totalBytes) * 100) : 0
  const diskUsed = hardware?.storage ? hardware.storage.totalBytes - hardware.storage.availableBytes : 0
  const diskPct =
    hardware?.storage && hardware.storage.totalBytes > 0
      ? Math.round((diskUsed / hardware.storage.totalBytes) * 100)
      : 0

  return (
    <div className="page-container">
      <div className="page-header">
        <h1 className="page-title">{t(lang, "serverTitle")}</h1>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>
            <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
            {t(lang, "autoRefresh")}
          </label>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              void onRefreshProbe()
              void loadMetricsAndLlm()
            }}
          >
            <RefreshCw size={13} />
            {t(lang, "refresh")}
          </button>
        </div>
      </div>

      <div className="cards-grid">
        {/* Service Status & Controls */}
        <div className="card">
          <div className="card-title">
            <span className="card-title-left">
              <Server size={16} color="var(--cyan)" />
              {t(lang, "serviceStatus")}
            </span>
            {probe?.computerName && <span className="badge">{probe.computerName}</span>}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>
                {t(lang, "opencodePort")} ({probe?.serverPort ?? 4096})
              </span>
              <span className={`badge ${probe?.serverHealthy ? "badge-green" : "badge-red"}`}>
                {probe?.serverHealthy ? t(lang, "statusOnline") : t(lang, "statusOffline")}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>
                {t(lang, "launcherPort")} ({probe?.launcherPort ?? 4095})
              </span>
              <span className={`badge ${probe?.launcherHealthy ? "badge-green" : "badge-red"}`}>
                {probe?.launcherHealthy
                  ? `${t(lang, "statusOnline")}${probe.launcherVersion ? ` v${probe.launcherVersion}` : ""}`
                  : t(lang, "statusOffline")}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-success btn-sm"
              disabled={actionBusy !== null}
              onClick={() => void handleServerAction("start")}
            >
              {actionBusy === "start" ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
              {t(lang, "start")}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={actionBusy !== null}
              onClick={() => void handleServerAction("stop")}
            >
              {actionBusy === "stop" ? <Loader2 size={13} className="spin" /> : <Square size={13} />}
              {t(lang, "stop")}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={actionBusy !== null}
              onClick={() => void handleServerAction("restart")}
            >
              {actionBusy === "restart" ? <Loader2 size={13} className="spin" /> : <RotateCw size={13} />}
              {t(lang, "restart")}
            </button>
            {!probe?.launcherHealthy && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={actionBusy !== null}
                onClick={() => void handleStartLauncher()}
              >
                {actionBusy === "launcher" ? <Loader2 size={13} className="spin" /> : <Play size={13} />}
                {t(lang, "startLauncher")}
              </button>
            )}
          </div>
        </div>

        {/* Network Addresses */}
        <div className="card">
          <div className="card-title">
            <span className="card-title-left">
              <Wifi size={16} color="var(--cyan)" />
              {t(lang, "networkAddresses")}
            </span>
          </div>

          {[
            { label: t(lang, "localAddress"), value: `http://127.0.0.1:${probe?.serverPort ?? 4096}` },
            {
              label: t(lang, "lanAddress"),
              value: probe?.lanHost
                ? `http://${probe.lanHost}:${probe.serverPort}`
                : probe?.lanAddresses?.[0]
                  ? `http://${probe.lanAddresses[0]}:${probe.serverPort}`
                  : "",
            },
            {
              label: t(lang, "tailscaleAddress"),
              value: probe?.tailscaleHost ? `http://${probe.tailscaleHost}:${probe.serverPort}` : "",
            },
          ].map((row) => (
            <div key={row.label} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{row.label}</div>
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {row.value || t(lang, "notAvailable")}
                </div>
              </div>
              {row.value && (
                <button type="button" className="btn btn-icon btn-ghost" onClick={() => void copyValue(row.value)} title={t(lang, "copy")}>
                  <Copy size={13} />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Hardware Metrics */}
        <div className="card">
          <div className="card-title">
            <span className="card-title-left">
              <Activity size={16} color="var(--cyan)" />
              {t(lang, "hardwareMetrics")}
            </span>
            {hardware && <span className="badge">{t(lang, "uptime")}: {formatUptime(hardware.uptimeSeconds)}</span>}
          </div>

          {!hardware ? (
            <div style={{ color: "var(--muted)", fontSize: 12.5 }}>{t(lang, "notAvailable")}</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="metric-row">
                <div className="metric-head">
                  <span>
                    <Cpu size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
                    {t(lang, "cpuUsage")} ({hardware.cpu.logicalCores}c)
                  </span>
                  <strong>{hardware.cpu.percent !== null ? `${hardware.cpu.percent}%` : "—"}</strong>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${barTone(hardware.cpu.percent ?? 0)}`}
                    style={{ width: `${Math.min(100, hardware.cpu.percent ?? 0)}%` }}
                  />
                </div>
              </div>

              <div className="metric-row">
                <div className="metric-head">
                  <span>{t(lang, "ramUsage")}</span>
                  <strong>
                    {formatBytes(ramUsed)} / {formatBytes(hardware.memory.totalBytes)} ({ramPct}%)
                  </strong>
                </div>
                <div className="progress-track">
                  <div className={`progress-fill ${barTone(ramPct)}`} style={{ width: `${Math.min(100, ramPct)}%` }} />
                </div>
              </div>

              {hardware.storage && (
                <div className="metric-row">
                  <div className="metric-head">
                    <span>
                      <HardDrive size={12} style={{ marginRight: 5, verticalAlign: -1 }} />
                      {t(lang, "diskUsage")}
                    </span>
                    <strong>
                      {formatBytes(diskUsed)} / {formatBytes(hardware.storage.totalBytes)} ({diskPct}%)
                    </strong>
                  </div>
                  <div className="progress-track">
                    <div className={`progress-fill ${barTone(diskPct)}`} style={{ width: `${Math.min(100, diskPct)}%` }} />
                  </div>
                </div>
              )}

              {hardware.gpu &&
                hardware.gpu.map((g, idx) => (
                  <div key={idx} className="metric-row">
                    <div className="metric-head">
                      <span>
                        {t(lang, "gpuUsage")}: {g.name}
                      </span>
                      <strong>
                        {g.percent ?? "—"}% · {g.memoryUsedMiB ?? "?"}/{g.memoryTotalMiB ?? "?"} MiB
                        {g.temperatureC !== null ? ` · ${g.temperatureC}°C` : ""}
                      </strong>
                    </div>
                    <div className="progress-track">
                      <div
                        className={`progress-fill ${barTone(g.percent ?? 0)}`}
                        style={{ width: `${Math.min(100, g.percent ?? 0)}%` }}
                      />
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>

        {/* Phone Pairing QR & 6-digit code */}
        <div className="card">
          <div className="card-title">
            <span className="card-title-left">
              <QrCode size={16} color="var(--cyan)" />
              {t(lang, "phonePairing")}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={actionBusy === "pair"}
              onClick={() => void handleGeneratePairing()}
            >
              {actionBusy === "pair" ? <Loader2 size={13} className="spin" /> : <QrCode size={13} />}
              {t(lang, "generatePairing")}
            </button>
          </div>

          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{t(lang, "phonePairingDesc")}</div>

          {pairing?.ok && (
            <div className="pairing-box">
              {pairing.qrDataUrl && (
                <div className="qr-frame">
                  <img src={pairing.qrDataUrl} alt="AgentLink Pairing QR" />
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>{t(lang, "pairingCodeLabel")}</div>
                <div className="pair-code">{pairing.codeFormatted || pairing.code}</div>
                {pairing.pairAddress && (
                  <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--muted)" }}>
                    {pairing.pairAddress}
                  </div>
                )}
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className={`badge ${pairingLeftSec > 0 ? "badge-green" : "badge-red"}`}>
                    {pairingLeftSec > 0
                      ? t(lang, "pairingExpiresIn", { sec: pairingLeftSec })
                      : t(lang, "pairingExpired")}
                  </span>
                  {pairing.code && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void copyValue(pairing.code!)}
                    >
                      <Copy size={12} />
                      {t(lang, "copy")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* MCP Connectors Manager */}
      <Suspense fallback={<p role="status">{lang === "ru" ? "Открываю инструменты MCP…" : "Opening MCP tools…"}</p>}>
        <McpPanel lang={lang} directory={workspaceDir || undefined} onNotify={onNotify} />
      </Suspense>

      {/* Local LLM Manager */}
      <div className="card">
        <div className="card-title">
          <span className="card-title-left">
            <Cpu size={16} color="var(--magenta)" />
            {t(lang, "localLlmTitle")}
          </span>
          <span className={`badge ${llm.available ? "badge-green" : ""}`}>
            {llm.available ? `${llm.models?.length ?? 0}` : t(lang, "statusOffline")}
          </span>
        </div>

        {!llm.available || !llm.models || llm.models.length === 0 ? (
          <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{t(lang, "llmUnavailable")}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {llm.models.map((m) => {
              const isLoaded = m.state === "loaded"
              const isLoading = m.state === "loading" || llmBusyModel === m.id
              return (
                <div
                  key={m.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 6,
                    background: "var(--bg)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                      {m.id}
                    </span>
                    <span className={`badge ${isLoaded ? "badge-green" : isLoading ? "badge-amber" : ""}`}>
                      {isLoaded ? t(lang, "llmLoaded") : isLoading ? t(lang, "llmLoading") : t(lang, "llmUnloaded")}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {isLoaded ? (
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={llmBusyModel !== null}
                        onClick={() => void handleLlmToggle(m.id, "unload")}
                      >
                        {t(lang, "llmUnload")}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={llmBusyModel !== null}
                        onClick={() => void handleLlmToggle(m.id, "load")}
                      >
                        {t(lang, "llmLoad")}
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Launcher Logs Viewer */}
      <div className="card">
        <div className="card-title">
          <span className="card-title-left">
            <Terminal size={16} color="var(--cyan)" />
            {t(lang, "launcherLogs")}
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {logPath && (
              <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--muted)" }}>{logPath}</span>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={logs.length === 0}
              onClick={() => void copyValue(logs.join("\n"))}
            >
              <Copy size={12} />
              {t(lang, "copy")}
            </button>
          </div>
        </div>
        <div className="logs-box">{logs.length > 0 ? logs.join("\n") : t(lang, "noLogs")}</div>
      </div>
    </div>
  )
}
