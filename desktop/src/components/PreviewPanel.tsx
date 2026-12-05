import React, { useState } from "react"
import { ExternalLink, Globe, Monitor, RefreshCw, Smartphone, Tablet, X } from "lucide-react"
import { t, type Lang } from "../i18n"
import { previewUrl } from "../lib/preview-url"

interface PreviewPanelProps {
  open: boolean
  embedded?: boolean
  lang: Lang
  onClose: () => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

type ViewportPreset = "desktop" | "tablet" | "mobile"

export const PreviewPanel: React.FC<PreviewPanelProps> = ({ open, embedded, lang, onClose, onNotify }) => {
  const [urlInput, setUrlInput] = useState("")
  const [activeUrl, setActiveUrl] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [viewport, setViewport] = useState<ViewportPreset>("desktop")

  if (!open) return null

  const navigate = () => {
    const clean = previewUrl(urlInput, location.origin)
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
    <div className={"preview-drawer" + (embedded ? " preview-drawer--embedded" : "")}>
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
            disabled={!activeUrl} onClick={() => setReloadKey((k) => k + 1)}
            title={t(lang, "refresh")}
          >
            <RefreshCw size={13} />
          </button>
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={!activeUrl} onClick={() => { if (activeUrl) void window.agentLink.openExternal(activeUrl) }}
            title={t(lang, "openExternal")}
          >
            <ExternalLink size={13} />
          </button>
          {!embedded && <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} title={t(lang, "close")}>
            <X size={14} />
          </button>}
        </div>
      </div>

      <div className="preview-url-bar">
        <input
          className="input"
          style={{ padding: "5px 8px", fontFamily: "var(--font-mono)", fontSize: 12 }}
          value={urlInput}
          aria-label={lang === "ru" ? "Адрес страницы" : "Page address"}
          placeholder="http://localhost:3000"
          onChange={(e) => setUrlInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") navigate()
          }}
        />
        <button type="button" className="btn btn-primary btn-sm" onClick={navigate}>
          {lang === "ru" ? "Открыть" : "Open"}
        </button>
      </div>

      <div className="preview-stage">
        {activeUrl ? <iframe
          key={`${activeUrl}::${reloadKey}`}
          src={activeUrl}
          title="Live Preview"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          {...{ credentialless: "" }}
          className="preview-iframe"
          style={{ width: widthStyle }}
        /> : <p className="preview-empty">{lang === "ru" ? "Введи адрес, чтобы открыть предпросмотр. Сайты, запрещающие встраивание, можно открыть во внешнем браузере." : "Enter an address to start. Sites that block embedding can be opened in your external browser."}</p>}
      </div>
    </div>
  )
}
