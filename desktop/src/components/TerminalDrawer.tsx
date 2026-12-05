import React, { useCallback, useEffect, useRef, useState } from "react"
import { Terminal as XTerm } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"
import { Loader2, Plus, Terminal as TerminalIcon, X } from "lucide-react"
import { t, type Lang } from "../i18n"
import { PALETTES, type ThemeId } from "../themes"
import { createPty, removePty, resizePty } from "../lib/opencode-client"

interface TerminalTab {
  id: string
  ptyId: string
  title: string
  status: "connecting" | "open" | "closed" | "error"
}

interface TerminalDrawerProps {
  open: boolean
  lang: Lang
  theme: ThemeId
  directory: string
  serverOnline: boolean
  onClose: () => void
  onOutputUpdate?: (lines: string[]) => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

const ANSI_RE = /\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g
function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "")
}

function buildXtermTheme(themeId: ThemeId) {
  const p = PALETTES[themeId] ?? PALETTES.cyber
  return {
    background: p.bg,
    foreground: p.text,
    cursor: p.cyan,
    cursorAccent: p.bg,
    selectionBackground: p.cyan + "40",
    black: p.scheme === "light" ? p.text : p.surface,
    red: p.red,
    green: p.green,
    yellow: p.amber,
    blue: p.cyanDim,
    magenta: p.magenta,
    cyan: p.cyan,
    white: p.text,
    brightBlack: p.muted,
    brightRed: p.red,
    brightGreen: p.green,
    brightYellow: p.amber,
    brightBlue: p.cyan,
    brightMagenta: p.magenta,
    brightCyan: p.cyan,
    brightWhite: p.scheme === "light" ? p.text : "#ffffff",
  }
}

const XTermInstance: React.FC<{
  tab: TerminalTab
  active: boolean
  theme: ThemeId
  directory: string
  onChunk?: (tabId: string, chunk: string) => void
  onStatus: (tabId: string, status: TerminalTab["status"]) => void
}> = ({ tab, active, theme, directory, onChunk, onStatus }) => {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<XTerm | null>(null)
  const fitRef = useRef<FitAddon | null>(null)

  useEffect(() => {
    const el = hostRef.current
    if (!el) return

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.3,
      theme: buildXtermTheme(theme),
      scrollback: 3000,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(el)
    termRef.current = term
    fitRef.current = fit

    const fitAndResize = () => {
      try {
        fit.fit()
        if (term.cols > 0 && term.rows > 0) {
          void resizePty(tab.ptyId, term.cols, term.rows, directory || undefined).catch(() => {})
        }
      } catch {
        // ignore layout race
      }
    }

    const inputDisp = term.onData((data) => {
      void window.agentLink.ptySend(tab.ptyId, data).catch(() => {})
    })

    const unsubWs = window.agentLink.ptyConnect(
      { ptyId: tab.ptyId, directory: directory || undefined },
      (chunk) => {
        // Strip OpenCode PTY control frames starting with NUL (\u0000)
        if (chunk.length > 0 && chunk.charCodeAt(0) === 0) return
        term.write(chunk)
        onChunk?.(tab.id, chunk)
      },
      (st) => {
        onStatus(tab.id, st.status)
        if (st.status === "open") {
          fitAndResize()
        } else if (st.status === "error" && st.error) {
          term.writeln(`\r\n\x1b[31m[PTY error: ${st.error}]\x1b[0m`)
        }
      },
    )

    const ro = new ResizeObserver(() => {
      fitAndResize()
    })
    ro.observe(el)
    setTimeout(fitAndResize, 60)

    return () => {
      ro.disconnect()
      inputDisp.dispose()
      unsubWs()
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
  }, [tab.ptyId])

  useEffect(() => {
    const refresh = () => {
      if (termRef.current) termRef.current.options.theme = buildXtermTheme(theme)
    }
    refresh()
    if (theme !== "system") return
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    media.addEventListener("change", refresh)
    return () => media.removeEventListener("change", refresh)
  }, [theme])

  useEffect(() => {
    if (active && fitRef.current && termRef.current) {
      setTimeout(() => {
        try {
          fitRef.current?.fit()
          termRef.current?.focus()
          if (termRef.current && termRef.current.cols > 0 && termRef.current.rows > 0) {
            void resizePty(tab.ptyId, termRef.current.cols, termRef.current.rows, directory || undefined).catch(() => {})
          }
        } catch {
          // ignore
        }
      }, 30)
    }
  }, [active, tab.ptyId, directory])

  return <div ref={hostRef} className={`terminal-pane ${active ? "" : "hidden"}`} />
}

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  open,
  lang,
  theme,
  directory,
  serverOnline,
  onClose,
  onOutputUpdate,
  onNotify,
}) => {
  const [height, setHeight] = useState(260)
  const [tabs, setTabs] = useState<TerminalTab[]>([])
  const [activeTabId, setActiveTabId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const tabCountRef = useRef(1)
  const buffersRef = useRef<Map<string, string>>(new Map())

  const handleChunk = useCallback(
    (tabId: string, chunk: string) => {
      const clean = stripAnsi(chunk).replace(/\r\n/g, "\n").replace(/\r/g, "\n")
      const prev = buffersRef.current.get(tabId) || ""
      const next = (prev + clean).slice(-16_000)
      buffersRef.current.set(tabId, next)
      if (tabId === activeTabId) {
        onOutputUpdate?.(next.split("\n").slice(-80))
      }
    },
    [activeTabId, onOutputUpdate],
  )

  useEffect(() => {
    if (!activeTabId) return
    const buf = buffersRef.current.get(activeTabId) || ""
    onOutputUpdate?.(buf ? buf.split("\n").slice(-80) : [])
  }, [activeTabId, onOutputUpdate])

  const handleStatus = useCallback((tabId: string, status: TerminalTab["status"]) => {
    setTabs((prev) => prev.map((item) => (item.id === tabId ? { ...item, status } : item)))
  }, [])

  const spawnTab = useCallback(async () => {
    if (!serverOnline || creating) return
    setCreating(true)
    try {
      const idx = tabCountRef.current++
      const title = `Shell ${idx}`
      const pty = await createPty({ title, cwd: directory || undefined }, directory || undefined)
      const tab: TerminalTab = {
        id: `term-${pty.id}`,
        ptyId: pty.id,
        title: pty.title || title,
        status: "connecting",
      }
      setTabs((prev) => [...prev, tab])
      setActiveTabId(tab.id)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setCreating(false)
    }
  }, [serverOnline, creating, directory, lang, onNotify])

  useEffect(() => {
    if (open && serverOnline && tabs.length === 0 && !creating) {
      void spawnTab()
    }
  }, [open, serverOnline, tabs.length, creating, spawnTab])

  const closeTab = async (tab: TerminalTab, e: React.MouseEvent) => {
    e.stopPropagation()
    setTabs((prev) => {
      const next = prev.filter((item) => item.id !== tab.id)
      if (activeTabId === tab.id) {
        setActiveTabId(next[next.length - 1]?.id ?? null)
      }
      return next
    })
    void removePty(tab.ptyId, directory || undefined).catch(() => {})
  }

  const startDragResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = height
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY
      setHeight(Math.max(150, Math.min(window.innerHeight - 180, startH + delta)))
    }
    const onUp = () => {
      window.removeEventListener("mousemove", onMove)
      window.removeEventListener("mouseup", onUp)
    }
    window.addEventListener("mousemove", onMove)
    window.addEventListener("mouseup", onUp)
  }

  if (!open) return null

  return (
    <div className="terminal-drawer" style={{ height }}>
      <div className="terminal-resize-handle" onMouseDown={startDragResize} />
      <div className="terminal-header">
        <div className="terminal-tabs">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginRight: 6, fontSize: 12, fontWeight: 700 }}>
            <TerminalIcon size={13} color="var(--cyan)" />
            {t(lang, "terminalTitle")}
          </span>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`terminal-tab ${activeTabId === tab.id ? "active" : ""}`}
              onClick={() => setActiveTabId(tab.id)}
            >
              <span
                className={`status-dot ${
                  tab.status === "open" ? "online" : tab.status === "connecting" ? "warn" : "offline"
                }`}
              />
              <span>{tab.title}</span>
              <span
                role="button"
                tabIndex={-1}
                onClick={(e) => void closeTab(tab, e)}
                style={{ display: "inline-flex", opacity: 0.7 }}
                title={t(lang, "close")}
              >
                <X size={12} />
              </span>
            </button>
          ))}
          <button
            type="button"
            className="btn btn-icon btn-ghost"
            style={{ width: 24, height: 24 }}
            disabled={!serverOnline || creating}
            onClick={() => void spawnTab()}
            title={t(lang, "newTerminalTab")}
          >
            {creating ? <Loader2 size={12} className="spin" /> : <Plus size={13} />}
          </button>
        </div>

        <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} title={t(lang, "close")}>
          <X size={14} />
        </button>
      </div>

      <div className="terminal-body">
        {!serverOnline ? (
          <div className="empty-state" style={{ padding: 16 }}>
            <span>{t(lang, "terminalOffline")}</span>
          </div>
        ) : tabs.length === 0 ? (
          <div className="empty-state" style={{ padding: 16 }}>
            <Loader2 size={18} className="spin" color="var(--cyan)" />
            <span>{t(lang, "terminalConnecting")}</span>
          </div>
        ) : (
          tabs.map((tab) => (
            <XTermInstance
              key={tab.id}
              tab={tab}
              active={tab.id === activeTabId}
              theme={theme}
              directory={directory}
              onChunk={handleChunk}
              onStatus={handleStatus}
            />
          ))
        )}
      </div>
    </div>
  )
}
