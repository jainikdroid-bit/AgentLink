import React, { useEffect, useMemo, useRef, useState } from "react"
import {
  Activity,
  Bot,
  Clock,
  FolderGit2,
  FolderOpen,
  Layers3,
  Globe,
  MessageSquare,
  Palette,
  PanelLeft,
  Plug,
  Plus,
  Search,
  Server,
  Settings,
  Slash,
  Sparkles,
  Terminal,
} from "lucide-react"
import { t, type Lang } from "../i18n"
import { PALETTES, THEME_IDS, type ThemeId } from "../themes"
import type { OpenCodeAgent, ProjectInfo, SessionInfo, SlashCommand } from "../lib/opencode-client"

export interface CommandPaletteItem {
  id: string
  group: string
  label: string
  detail?: string
  shortcut?: string
  icon: React.ReactNode
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  lang: Lang
  sessions: SessionInfo[]
  projects: ProjectInfo[]
  commands: SlashCommand[]
  agents: OpenCodeAgent[]
  onClose: () => void
  onNewChat: () => void
  onSelectSession: (sessionId: string) => void
  onSelectProject: (directory: string) => void
  onRunSlashCommand: (commandName: string) => void
  onSelectAgent: (agentName: string) => void
  onSelectNav: (nav: "chats" | "acp" | "workspace" | "server" | "runtime" | "clients" | "automations" | "settings") => void
  onSelectTheme: (theme: ThemeId) => void
  onToggleTerminal: () => void
  onToggleSidebar: () => void
  onTogglePreview: () => void
  onGlobalSearch: () => void
  onOpenMcpModal: () => void
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  lang,
  sessions,
  projects,
  commands,
  agents,
  onClose,
  onNewChat,
  onSelectSession,
  onSelectProject,
  onRunSlashCommand,
  onSelectAgent,
  onSelectNav,
  onSelectTheme,
  onToggleTerminal,
  onToggleSidebar,
  onTogglePreview,
  onGlobalSearch,
  onOpenMcpModal,
}) => {
  const [query, setQuery] = useState("")
  const [activeIdx, setActiveIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (open) {
      setQuery("")
      setActiveIdx(0)
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [
      {
        id: "act-new-chat",
        group: t(lang, "paletteGroupActions"),
        label: t(lang, "newSession"),
        shortcut: "Ctrl+N",
        icon: <Plus size={14} color="var(--cyan)" />,
        run: onNewChat,
      },
      {
        id: "act-terminal",
        group: t(lang, "paletteGroupActions"),
        label: t(lang, "paletteToggleTerminal"),
        shortcut: "Ctrl+`",
        icon: <Terminal size={14} color="var(--cyan)" />,
        run: onToggleTerminal,
      },
      {
        id: "act-sidebar",
        group: t(lang, "paletteGroupActions"),
        label: t(lang, "paletteToggleSidebar"),
        shortcut: "Ctrl+B",
        icon: <PanelLeft size={14} color="var(--cyan)" />,
        run: onToggleSidebar,
      },
      {
        id: "act-preview",
        group: t(lang, "paletteGroupActions"),
        label: t(lang, "paletteTogglePreview"),
        icon: <Globe size={14} color="var(--cyan)" />,
        run: onTogglePreview,
      },
      {
        id: "act-search",
        group: t(lang, "paletteGroupActions"),
        label: t(lang, "paletteSearchProject"),
        shortcut: "Ctrl+Shift+F",
        icon: <Search size={14} color="var(--cyan)" />,
        run: onGlobalSearch,
      },
      {
        id: "act-mcp",
        group: t(lang, "paletteGroupActions"),
        label: t(lang, "paletteOpenMcp"),
        icon: <Plug size={14} color="var(--magenta)" />,
        run: onOpenMcpModal,
      },
      {
        id: "nav-chats",
        group: t(lang, "paletteGroupNav"),
        label: t(lang, "navChats"),
        icon: <MessageSquare size={14} />,
        run: () => onSelectNav("chats"),
      },
      {
        id: "nav-acp",
        group: t(lang, "paletteGroupNav"),
        label: t(lang, "navAcp"),
        icon: <Bot size={14} />,
        run: () => onSelectNav("acp"),
      },
      {
        id: "nav-workspace",
        group: t(lang, "paletteGroupNav"),
        label: t(lang, "navWorkspace"),
        icon: <FolderGit2 size={14} />,
        run: () => onSelectNav("workspace"),
      },
      {
        id: "nav-server",
        group: t(lang, "paletteGroupNav"),
        label: t(lang, "navServer"),
        icon: <Server size={14} />,
        run: () => onSelectNav("server"),
      },
      {
        id: "nav-clients",
        group: t(lang, "paletteGroupNav"),
        label: lang === "ru" ? "Клиенты на ПК" : "PC clients",
        icon: <Layers3 size={14} />,
        run: () => onSelectNav("clients"),
      },
      {
        id: "nav-runtime",
        group: t(lang, "paletteGroupNav"),
        label: lang === "ru" ? "Модели и нагрузка" : "Models & hardware",
        icon: <Activity size={14} />,
        run: () => onSelectNav("runtime"),
      },
      {
        id: "nav-automations",
        group: t(lang, "paletteGroupNav"),
        label: t(lang, "navAutomations"),
        icon: <Clock size={14} />,
        run: () => onSelectNav("automations"),
      },
      {
        id: "nav-settings",
        group: t(lang, "paletteGroupNav"),
        label: t(lang, "navSettings"),
        icon: <Settings size={14} />,
        run: () => onSelectNav("settings"),
      },
    ]

    for (const ag of agents) {
      items.push({
        id: `agent-${ag.name}`,
        group: t(lang, "paletteGroupAgents"),
        label: `${t(lang, "agentLabel")}: ${ag.name}`,
        detail: ag.description,
        icon: <Sparkles size={14} color="var(--magenta)" />,
        run: () => onSelectAgent(ag.name),
      })
    }

    for (const cmd of commands) {
      items.push({
        id: `cmd-${cmd.name}`,
        group: t(lang, "paletteGroupCommands"),
        label: `/${cmd.name}`,
        detail: cmd.description,
        icon: <Slash size={14} color="var(--cyan)" />,
        run: () => onRunSlashCommand(cmd.name),
      })
    }

    for (const proj of projects) {
      items.push({
        id: `proj-${proj.id}-${proj.directory}`,
        group: t(lang, "paletteGroupProjects"),
        label: proj.name,
        detail: proj.directory,
        icon: <FolderOpen size={14} color="var(--amber)" />,
        run: () => onSelectProject(proj.directory),
      })
    }

    for (const s of sessions.slice(0, 30)) {
      items.push({
        id: `sess-${s.id}`,
        group: t(lang, "paletteGroupSessions"),
        label: s.title?.trim() || t(lang, "untitledSession"),
        detail: s.directory,
        icon: <MessageSquare size={14} color="var(--muted)" />,
        run: () => onSelectSession(s.id),
      })
    }

    for (const tid of THEME_IDS) {
      items.push({
        id: `theme-${tid}`,
        group: t(lang, "paletteGroupThemes"),
        label: `${t(lang, "themeLabel")}: ${PALETTES[tid].name}`,
        icon: <Palette size={14} color={PALETTES[tid].cyan} />,
        run: () => onSelectTheme(tid),
      })
    }

    return items
  }, [
    lang,
    sessions,
    projects,
    commands,
    agents,
    onNewChat,
    onSelectSession,
    onSelectProject,
    onRunSlashCommand,
    onSelectAgent,
    onSelectNav,
    onSelectTheme,
    onToggleTerminal,
    onToggleSidebar,
    onTogglePreview,
    onGlobalSearch,
    onOpenMcpModal,
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return allItems.slice(0, 40)
    return allItems
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          (item.detail || "").toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q),
      )
      .slice(0, 40)
  }, [allItems, query])

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  if (!open) return null

  const execute = (item: CommandPaletteItem | undefined) => {
    if (!item) return
    onClose()
    item.run()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="palette-dialog"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault()
            onClose()
          } else if (e.key === "ArrowDown") {
            e.preventDefault()
            setActiveIdx((i) => Math.min(filtered.length - 1, i + 1))
          } else if (e.key === "ArrowUp") {
            e.preventDefault()
            setActiveIdx((i) => Math.max(0, i - 1))
          } else if (e.key === "Enter") {
            e.preventDefault()
            execute(filtered[activeIdx])
          }
        }}
      >
        <div className="palette-input-row">
          <Search size={16} color="var(--cyan)" />
          <input
            ref={inputRef}
            className="palette-input"
            placeholder={t(lang, "palettePlaceholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="kbd">Esc</kbd>
        </div>

        <div className="palette-list">
          {filtered.length === 0 ? (
            <div className="empty-state" style={{ padding: 24 }}>
              <span>{t(lang, "paletteEmpty")}</span>
            </div>
          ) : (
            filtered.map((item, idx) => {
              const showGroup = idx === 0 || filtered[idx - 1].group !== item.group
              return (
                <React.Fragment key={item.id}>
                  {showGroup && <div className="palette-group">{item.group}</div>}
                  <button
                    type="button"
                    className={`palette-item ${idx === activeIdx ? "active" : ""}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => execute(item)}
                  >
                    <span className="palette-item-left">
                      {item.icon}
                      <span className="palette-item-label">{item.label}</span>
                      {item.detail && <span className="palette-item-detail">{item.detail}</span>}
                    </span>
                    {item.shortcut && <kbd className="kbd">{item.shortcut}</kbd>}
                  </button>
                </React.Fragment>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
