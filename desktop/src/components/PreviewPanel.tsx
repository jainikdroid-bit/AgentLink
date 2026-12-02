import React, { useState } from "react"
import { ExternalLink, Globe, Monitor, RefreshCw, Smartphone, Tablet, X } from "lucide-react"
import { t, type Lang } from "../i18n"

interface PreviewPanelProps {
  open: boolean
  lang: Lang
  onClose: () => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

type ViewportPreset = "desktop" | "tablet" | "mobile"

function sanitizePreviewUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  try {
    const parsed = new URL(withProto)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    return parsed.toString()
  } catch {
    return null
  }
}

export const PreviewPanel: React.FC<PreviewPanelProps> = ({ open, lang, onClose, onNotify }) => {
  const [urlInput, setUrlInput] = useState("http://localhost:5173")
  const [activeUrl, setActiveUrl] = useState("http://localhost:5173")
  const [reloadKey, setReloadKey] = useState(0)
  const [viewport, setViewport] = useState<ViewportPreset>("desktop")

  if (!open) return null

  const navigate = () => {
    const clean = sanitizePreviewUrl(urlInput)
    if (!clean) {
      onNotify(t(lang, "previewInvalidUrl"), "error")
      return
    }
    setUrlInput(clean)
    setActiveUrl(clean)
    setReloadKey((k) => k + 1)
  }

  const widthStyle =
    viewport === "mobile" ? "390px" : viewport === "tablet" ? "768px" : "100%"

  return (
    <aside className="preview-drawer">
      <div className="preview-head">
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Globe size={15} color="var(--cyan)" />
          <strong style={{ fontSize: 13 }}>{t(lang, "livePreview")}</strong>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button
            type="button"
            className={`btn btn-icon ${viewport === "desktop" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setViewport("desktop")}
            title="Desktop (100%)"
          >
            <Monitor size={13} />
          </button>
          <button
            type="button"
            className={`btn btn-icon ${viewport === "tablet" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setViewport("tablet")}
            title="Tablet (768px)"
          >
            <Tablet size={13} />
          </button>
          <button
            type="button"
            className={`btn btn-icon ${viewport === "mobile" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setViewport("mobile")}
            title="Mobile (390px)"
          >
            <Smartphone size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => setReloadKey((k) => k + 1)}
            title={t(lang, "refresh")}
          >
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => void window.agentLink.openExternal(activeUrl)}
            title={t(lang, "openExternal")}
          >
            <ExternalLink size={13} />
          </button>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} title={t(lang, "close")}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="preview-url-bar">
        <input
          className="input"
          style={{ padding: "5px 8px", fontFamily: "var(--font-mono)", fontSize: 12 }}
          value={urlInput}
          placeholder="http://localhost:3000"
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") navigate()
          }}
        />
        <button type="button" className="btn btn-primary btn-sm" onClick={navigate}>
          Go
        </button>
      </div>

      <div className="preview-stage">
        <iframe
          key={`${activeUrl}::${reloadKey}`}
          src={activeUrl}
          title="Live Preview"
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
          className="preview-iframe"
          style={{ width: widthStyle }}
        />
      </div>
    </aside>
  )
}
