import React, { useCallback, useEffect, useState } from "react"
import { Loader2, Plug, Power, RefreshCw, Unplug } from "lucide-react"
import { t, type Lang } from "../i18n"
import { connectMcp, disconnectMcp, listMcp, type McpServerRow } from "../lib/opencode-client"
import { McpImportView } from "./McpImportView"
import { McpStoreView } from "./McpStoreView"
import "./McpStore.css"

interface McpPanelProps {
  lang: Lang
  directory?: string
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

export const McpPanel: React.FC<McpPanelProps> = ({ lang, directory, onNotify }) => {
  const w = (en: string, ru: string) => lang === "ru" ? ru : en
  const [tab, setTab] = useState<"store" | "connected" | "import">("store")
  const [rows, setRows] = useState<McpServerRow[]>([])
  const [loading, setLoading] = useState(false)
  const [busyName, setBusyName] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const list = await listMcp(directory)
      setRows(list)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setLoading(false)
    }
  }, [directory, lang, onNotify])

  useEffect(() => {
    if (tab === "connected") void load()
  }, [load, tab])

  const handleToggle = async (row: McpServerRow) => {
    setBusyName(row.name)
    try {
      const isCurrentlyOn = row.status === "connected" || row.status === "failed" || row.status === "needs_auth"
      if (isCurrentlyOn) {
        await disconnectMcp(row.name, directory)
      } else {
        await connectMcp(row.name, directory)
      }
      await load()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setBusyName(null)
    }
  }

  const statusBadge = (status: string) => {
    switch (status) {
      case "connected":
        return <span className="badge badge-green">{t(lang, "mcpConnected")}</span>
      case "disabled":
        return <span className="badge">{t(lang, "mcpDisabled")}</span>
      case "failed":
        return <span className="badge badge-red">{t(lang, "mcpFailed")}</span>
      case "needs_auth":
      case "needs_client_registration":
        return <span className="badge badge-amber">{t(lang, "mcpNeedsAuth")}</span>
      default:
        return <span className="badge">{status}</span>
    }
  }

  return (
    <div className="card">
      <div className="card-title">
        <span className="card-title-left">
          <Plug size={16} color="var(--cyan)" />
          {t(lang, "mcpTitle")}
          <span className="badge">{rows.length}</span>
        </span>
        {tab === "connected" && <button type="button" className="btn btn-icon btn-ghost" onClick={() => void load()} title={t(lang, "refresh")}>
          <RefreshCw size={13} className={loading ? "spin" : ""} />
        </button>}
      </div>
      <nav className="mcp-store-tabs" aria-label={w("MCP sections", "Разделы MCP")}>
        <button type="button" className="btn btn-sm" aria-pressed={tab === "store"} onClick={() => setTab("store")}>{w("Store", "Магазин")}</button>
        <button type="button" className="btn btn-sm" aria-pressed={tab === "connected"} onClick={() => setTab("connected")}>{w("Connected servers", "Подключённые")}</button>
        <button type="button" className="btn btn-sm" aria-pressed={tab === "import"} onClick={() => setTab("import")}>{w("Import", "Импорт")}</button>
      </nav>
      {tab === "store" && <McpStoreView lang={lang} directory={directory} onConnected={() => void load()} />}
      {tab === "import" && <McpImportView lang={lang} />}
      {tab === "connected" && (rows.length === 0 ? (
        <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{t(lang, "mcpEmpty")}</div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((row) => {
            const isOn = row.status === "connected" || row.status === "failed" || row.status === "needs_auth"
            const isBusy = busyName === row.name
            return (
              <div
                key={row.name}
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
                <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <strong style={{ fontFamily: "var(--font-mono)", fontSize: 12.5 }}>{row.name}</strong>
                    {statusBadge(row.status)}
                  </div>
                  {row.error && (
                    <div style={{ fontSize: 11.5, color: "var(--red)", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {row.error}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${isOn ? "btn-danger" : "btn-primary"}`}
                  disabled={busyName !== null}
                  onClick={() => void handleToggle(row)}
                >
                  {isBusy ? (
                    <Loader2 size={12} className="spin" />
                  ) : isOn ? (
                    <Unplug size={12} />
                  ) : (
                    <Power size={12} />
                  )}
                  {isOn ? t(lang, "mcpDisconnect") : t(lang, "mcpConnect")}
                </button>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
