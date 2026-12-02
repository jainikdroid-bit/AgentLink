import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommit,
  GitFork,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react"
import type { ProjectSearchMatch } from "../../shared/ipc-types"
import { t, type Lang } from "../i18n"
import { DiffViewer } from "../components/DiffViewer"
import {
  buildFileTree,
  parseCurrentBranch,
  parseGitStatus,
  type FileTreeNode,
  type GitChange,
} from "../lib/git-parse"
import {
  fetchGitInventory,
  readGitFile,
  runGitAction,
  writeGitFile,
  type GitInventoryResponse,
} from "../lib/opencode-client"

interface WorkspaceViewProps {
  lang: Lang
  workspaceDir: string
  recentWorkspaces: string[]
  sidebarVisible: boolean
  globalSearchTrigger?: number
  onSelectWorkspace: (dir: string) => void
  onPickWorkspace: () => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

interface OpenFileTab {
  path: string
  text: string
  savedText: string
  revision: string
}

const FileTreeItem: React.FC<{
  node: FileTreeNode
  depth: number
  selectedFile: string | null
  expanded: Set<string>
  onToggleDir: (path: string) => void
  onSelectFile: (path: string) => void
}> = ({ node, depth, selectedFile, expanded, onToggleDir, onSelectFile }) => {
  if (node.type === "dir") {
    const isOpen = expanded.has(node.path)
    return (
      <div>
        <button
          type="button"
          className="tree-row"
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => onToggleDir(node.path)}
        >
          {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {isOpen ? <FolderOpen size={14} color="var(--cyan)" /> : <Folder size={14} color="var(--muted)" />}
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{node.name}</span>
        </button>
        {isOpen &&
          node.children?.map((child) => (
            <FileTreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedFile={selectedFile}
              expanded={expanded}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
            />
          ))}
      </div>
    )
  }

  return (
    <button
      type="button"
      className={`tree-row ${selectedFile === node.path ? "active" : ""}`}
      style={{ paddingLeft: 24 + depth * 14 }}
      onClick={() => onSelectFile(node.path)}
    >
      <FileCode2 size={13} color={selectedFile === node.path ? "var(--cyan)" : "var(--muted)"} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{node.name}</span>
    </button>
  )
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  lang,
  workspaceDir,
  recentWorkspaces,
  sidebarVisible,
  globalSearchTrigger,
  onSelectWorkspace,
  onPickWorkspace,
  onNotify,
}) => {
  const [tab, setTab] = useState<"changes" | "files" | "search" | "worktrees" | "history">("changes")
  const [inventory, setInventory] = useState<GitInventoryResponse | null>(null)
  const [invError, setInvError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Global project search (Ctrl+Shift+F)
  const [globalQuery, setGlobalQuery] = useState("")
  const [globalMatches, setGlobalMatches] = useState<ProjectSearchMatch[]>([])
  const [searchingGlobal, setSearchingGlobal] = useState(false)
  const globalSearchInputRef = useRef<HTMLInputElement | null>(null)

  // Worktrees
  const [newWorktreeBranch, setNewWorktreeBranch] = useState("")
  const [worktreeBaseBranch, setWorktreeBaseBranch] = useState("")
  const [creatingWorktree, setCreatingWorktree] = useState(false)

  // Changes & Diff
  const [selectedDiffTarget, setSelectedDiffTarget] = useState<{ file: string; staged: boolean } | null>(null)
  const [diffText, setDiffText] = useState("")
  const [commitMessage, setCommitMessage] = useState("")
  const [committing, setCommitting] = useState(false)
  const [newBranch, setNewBranch] = useState("")

  // Files & Multi-tab Editor
  const [files, setFiles] = useState<string[]>([])
  const [fileFilter, setFileFilter] = useState("")
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [openTabs, setOpenTabs] = useState<OpenFileTab[]>([])
  const [activeEditorPath, setActiveEditorPath] = useState<string | null>(null)
  const [savingFile, setSavingFile] = useState(false)

  // In-file Find (Ctrl+F)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState("")
  const [findMatchIdx, setFindMatchIdx] = useState(0)

  // Commit log
  const [logText, setLogText] = useState("")

  // Right panel mode
  const [rightMode, setRightMode] = useState<"diff" | "editor">("diff")

  const editorRef = useRef<HTMLTextAreaElement | null>(null)
  const gutterRef = useRef<HTMLDivElement | null>(null)
  const findInputRef = useRef<HTMLInputElement | null>(null)

  const activeTab = useMemo(
    () => openTabs.find((item) => item.path === activeEditorPath) ?? null,
    [openTabs, activeEditorPath],
  )

  const repoOptions = useMemo(() => {
    const set = new Set<string>()
    if (workspaceDir) set.add(workspaceDir)
    for (const p of recentWorkspaces) if (p) set.add(p)
    if (inventory?.root) set.add(inventory.root)
    for (const wt of inventory?.worktrees || []) if (wt.path) set.add(wt.path)
    return Array.from(set)
  }, [workspaceDir, recentWorkspaces, inventory])

  const loadWorkspace = useCallback(async () => {
    if (!workspaceDir) {
      setInventory(null)
      setInvError(null)
      return
    }
    setLoading(true)
    setInvError(null)
    try {
      const inv = await fetchGitInventory(workspaceDir)
      setInventory(inv)
      const [filesRes, logRes] = await Promise.all([
        runGitAction<{ files?: string[] }>(inv.root, { action: "files" }).catch(() => ({ files: [] })),
        runGitAction<{ text?: string }>(inv.root, { action: "log" }).catch(() => ({ text: "" })),
      ])
      setFiles(filesRes.files || [])
      setLogText(logRes.text || "")
    } catch (err) {
      setInventory(null)
      setInvError(err instanceof Error ? err.message : t(lang, "gitNotEnabled"))
    } finally {
      setLoading(false)
    }
  }, [workspaceDir, lang])

  useEffect(() => {
    void loadWorkspace()
  }, [loadWorkspace])

  useEffect(() => {
    if (globalSearchTrigger && globalSearchTrigger > 0) {
      setTab("search")
      setTimeout(() => globalSearchInputRef.current?.focus(), 30)
    }
  }, [globalSearchTrigger])

  const runGlobalSearch = useCallback(async () => {
    const dir = inventory?.root || workspaceDir
    const q = globalQuery.trim()
    if (!dir || !q) {
      setGlobalMatches([])
      return
    }
    setSearchingGlobal(true)
    try {
      const res = await window.agentLink.searchProjectFiles({ dir, query: q, maxResults: 200 })
      if (!res.ok) throw new Error(res.error || t(lang, "unknownError"))
      setGlobalMatches(res.matches)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setSearchingGlobal(false)
    }
  }, [inventory?.root, workspaceDir, globalQuery, lang, onNotify])

  const handleCreateWorktree = async () => {
    if (!inventory || !newWorktreeBranch.trim() || creatingWorktree) return
    setCreatingWorktree(true)
    try {
      const res = await runGitAction<{ path?: string; branch?: string }>(inventory.root, {
        action: "worktree",
        branch: newWorktreeBranch.trim(),
        ...(worktreeBaseBranch ? { baseBranch: worktreeBaseBranch } : {}),
      })
      setNewWorktreeBranch("")
      await loadWorkspace()
      if (res.path) {
        onNotify(t(lang, "worktreeCreated", { path: res.path }), "success")
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setCreatingWorktree(false)
    }
  }

  const handleRemoveWorktree = async (wtPath: string) => {
    if (!inventory) return
    try {
      await runGitAction(inventory.root, { action: "worktree_remove", path: wtPath })
      await loadWorkspace()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const changes = useMemo(() => (inventory ? parseGitStatus(inventory.statusPorcelain) : []), [inventory])
  const currentBranch = useMemo(() => (inventory ? parseCurrentBranch(inventory.statusPorcelain) : ""), [inventory])
  const stagedChanges = useMemo(() => changes.filter((c) => c.staged), [changes])
  const unstagedChanges = useMemo(() => changes.filter((c) => c.unstaged), [changes])

  const filteredFiles = useMemo(() => {
    const q = fileFilter.trim().toLowerCase()
    if (!q) return files
    return files.filter((f) => f.toLowerCase().includes(q))
  }, [files, fileFilter])

  const fileTree = useMemo(() => buildFileTree(filteredFiles), [filteredFiles])

  // Line numbers for active tab
  const lineCount = useMemo(() => {
    if (!activeTab) return 1
    return Math.max(1, activeTab.text.split("\n").length)
  }, [activeTab?.text])

  // Matches in active tab for Ctrl+F
  const findMatches = useMemo(() => {
    if (!activeTab || !findQuery) return []
    const text = activeTab.text.toLowerCase()
    const q = findQuery.toLowerCase()
    const indices: number[] = []
    let pos = 0
    while (pos <= text.length - q.length) {
      const at = text.indexOf(q, pos)
      if (at < 0) break
      indices.push(at)
      pos = at + Math.max(1, q.length)
      if (indices.length >= 1000) break
    }
    return indices
  }, [activeTab?.text, findQuery])

  const jumpToMatch = useCallback(
    (index: number) => {
      if (findMatches.length === 0 || !editorRef.current || !findQuery) return
      const wrapped = ((index % findMatches.length) + findMatches.length) % findMatches.length
      setFindMatchIdx(wrapped)
      const start = findMatches[wrapped]
      const end = start + findQuery.length
      const ta = editorRef.current
      ta.focus()
      ta.setSelectionRange(start, end)
      const lineNum = ta.value.slice(0, start).split("\n").length - 1
      ta.scrollTop = Math.max(0, lineNum * 19.4 - 80)
      if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop
    },
    [findMatches, findQuery],
  )

  const openDiff = async (file: string, staged: boolean) => {
    if (!inventory) return
    setSelectedDiffTarget({ file, staged })
    setRightMode("diff")
    try {
      const res = await runGitAction<{ text?: string }>(inventory.root, { action: "diff", file, staged })
      setDiffText(res.text || "")
    } catch (err) {
      setDiffText("")
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleStageToggle = async (change: GitChange, action: "stage" | "unstage") => {
    if (!inventory) return
    try {
      await runGitAction(inventory.root, { action, file: change.path })
      await loadWorkspace()
      if (selectedDiffTarget?.file === change.path) {
        await openDiff(change.path, action === "stage")
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleCommit = async () => {
    if (!inventory || !commitMessage.trim()) return
    setCommitting(true)
    try {
      await runGitAction(inventory.root, { action: "commit", message: commitMessage.trim() })
      setCommitMessage("")
      setDiffText("")
      setSelectedDiffTarget(null)
      await loadWorkspace()
      onNotify(t(lang, "commitSuccess"), "success")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setCommitting(false)
    }
  }

  const handleSwitchBranch = async (branch: string) => {
    if (!inventory || !branch || branch === currentBranch) return
    try {
      await runGitAction(inventory.root, { action: "switch", branch })
      await loadWorkspace()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const handleCreateBranch = async () => {
    if (!inventory || !newBranch.trim()) return
    try {
      await runGitAction(inventory.root, { action: "branch", branch: newBranch.trim() })
      setNewBranch("")
      await loadWorkspace()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const openFileInEditor = async (relPath: string, targetLine?: number) => {
    if (!inventory) return
    const scrollToLine = (line?: number) => {
      if (!line || line < 1) return
      setTimeout(() => {
        const ta = editorRef.current
        if (!ta) return
        const lines = ta.value.split("\n")
        const idx = Math.min(lines.length - 1, line - 1)
        let offset = 0
        for (let i = 0; i < idx; i++) offset += lines[i].length + 1
        ta.focus()
        ta.setSelectionRange(offset, offset + (lines[idx]?.length ?? 0))
        ta.scrollTop = Math.max(0, idx * 19.4 - 80)
        if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop
      }, 40)
    }
    const existing = openTabs.find((item) => item.path === relPath)
    if (existing) {
      setActiveEditorPath(relPath)
      setRightMode("editor")
      scrollToLine(targetLine)
      return
    }
    try {
      const res = await readGitFile(inventory.root, relPath)
      setOpenTabs((prev) => [
        ...prev,
        { path: relPath, text: res.text, savedText: res.text, revision: res.revision },
      ])
      setActiveEditorPath(relPath)
      setRightMode("editor")
      scrollToLine(targetLine)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const closeEditorTab = (relPath: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setOpenTabs((prev) => {
      const next = prev.filter((item) => item.path !== relPath)
      if (activeEditorPath === relPath) {
        setActiveEditorPath(next[next.length - 1]?.path ?? null)
      }
      return next
    })
  }

  const updateActiveTabText = (nextText: string) => {
    if (!activeEditorPath) return
    setOpenTabs((prev) =>
      prev.map((item) => (item.path === activeEditorPath ? { ...item, text: nextText } : item)),
    )
  }

  const saveEditorFile = async () => {
    if (!inventory || !activeTab || !activeTab.revision || savingFile) return
    setSavingFile(true)
    try {
      const res = await writeGitFile(inventory.root, activeTab.path, activeTab.text, activeTab.revision)
      setOpenTabs((prev) =>
        prev.map((item) =>
          item.path === activeTab.path ? { ...item, savedText: activeTab.text, revision: res.revision } : item,
        ),
      )
      onNotify(t(lang, "fileSaved"), "success")
      void loadWorkspace()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setSavingFile(false)
    }
  }

  const toggleDir = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(dirPath)) next.delete(dirPath)
      else next.add(dirPath)
      return next
    })
  }

  const isDirty = !!activeTab && activeTab.text !== activeTab.savedText

  return (
    <div className="split-view">
      {/* Left Workspace / Git Panel */}
      {sidebarVisible && (
        <aside className="middle-pane" style={{ width: 320, maxWidth: 360 }}>
          <div className="middle-header">
            <div className="middle-header-row">
              <span className="pane-title">{t(lang, "workspaceTitle")}</span>
              <div style={{ display: "flex", gap: 4 }}>
                <button type="button" className="btn btn-sm" onClick={onPickWorkspace}>
                  <FolderOpen size={13} />
                  {t(lang, "addRepo")}
                </button>
                <button type="button" className="btn btn-icon btn-ghost" onClick={() => void loadWorkspace()} title={t(lang, "refresh")}>
                  <RefreshCw size={14} className={loading ? "spin" : ""} />
                </button>
              </div>
            </div>

            {repoOptions.length > 0 && (
              <select
                className="select"
                style={{ width: "100%" }}
                value={workspaceDir}
                onChange={(e) => onSelectWorkspace(e.target.value)}
              >
                {repoOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            )}

            {inventory && (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <GitBranch size={14} color="var(--cyan)" />
                <select
                  className="select"
                  style={{ flex: 1, minWidth: 0 }}
                  value={currentBranch}
                  onChange={(e) => void handleSwitchBranch(e.target.value)}
                >
                  {inventory.branches.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="tabs" style={{ flexWrap: "wrap" }}>
              <button type="button" className={`tab-btn ${tab === "changes" ? "active" : ""}`} onClick={() => setTab("changes")}>
                {t(lang, "tabChanges")} ({changes.length})
              </button>
              <button type="button" className={`tab-btn ${tab === "files" ? "active" : ""}`} onClick={() => setTab("files")}>
                {t(lang, "tabFiles")}
              </button>
              <button type="button" className={`tab-btn ${tab === "search" ? "active" : ""}`} onClick={() => setTab("search")}>
                {t(lang, "tabSearch")}
              </button>
              <button type="button" className={`tab-btn ${tab === "worktrees" ? "active" : ""}`} onClick={() => setTab("worktrees")}>
                {t(lang, "tabWorktrees")}
              </button>
              <button type="button" className={`tab-btn ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>
                {t(lang, "tabHistory")}
              </button>
            </div>
          </div>

          <div className="middle-list">
            {tab === "search" && workspaceDir ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    ref={globalSearchInputRef}
                    className="input"
                    placeholder={t(lang, "globalSearchPlaceholder")}
                    value={globalQuery}
                    onChange={(e) => setGlobalQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void runGlobalSearch()
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={searchingGlobal || !globalQuery.trim()}
                    onClick={() => void runGlobalSearch()}
                  >
                    {searchingGlobal ? <Loader2 size={13} className="spin" /> : <Search size={13} />}
                  </button>
                </div>
                {globalMatches.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--muted)", padding: 10 }}>{t(lang, "searchNoResults")}</div>
                ) : (
                  globalMatches.map((m, idx) => (
                    <button
                      key={`${m.file}:${m.line}:${idx}`}
                      type="button"
                      className="search-hit-row"
                      onClick={() => void openFileInEditor(m.file, m.line)}
                    >
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5, color: "var(--cyan)" }}>
                        {m.file}:{m.line}
                      </span>
                      <span
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: 11,
                          color: "var(--muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {m.preview}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : !workspaceDir || invError ? (
              <div className="empty-state" style={{ padding: 18 }}>
                <GitBranch size={28} opacity={0.4} />
                <div style={{ fontSize: 12 }}>{invError || t(lang, "gitNotEnabled")}</div>
                <button type="button" className="btn btn-primary btn-sm" onClick={onPickWorkspace}>
                  <FolderOpen size={13} />
                  {t(lang, "addRepo")}
                </button>
              </div>
            ) : tab === "changes" ? (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 10 }}>
                  <textarea
                    className="textarea"
                    rows={2}
                    placeholder={t(lang, "commitPlaceholder")}
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!commitMessage.trim() || stagedChanges.length === 0 || committing}
                    onClick={() => void handleCommit()}
                  >
                    <GitCommit size={13} />
                    {t(lang, "commitButton")} ({stagedChanges.length})
                  </button>
                </div>

                {changes.length === 0 ? (
                  <div className="empty-state" style={{ padding: 18 }}>
                    <Check size={24} color="var(--green)" />
                    <span>{t(lang, "noChanges")}</span>
                  </div>
                ) : (
                  <>
                    {stagedChanges.length > 0 && (
                      <>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--green)", padding: "4px 6px" }}>
                          {t(lang, "stagedChanges")} ({stagedChanges.length})
                        </div>
                        {stagedChanges.map((c) => (
                          <div
                            key={`s-${c.path}`}
                            role="button"
                            tabIndex={0}
                            className={`list-card ${selectedDiffTarget?.file === c.path && selectedDiffTarget.staged ? "active" : ""}`}
                            onClick={() => void openDiff(c.path, true)}
                            onKeyDown={(e) => e.key === "Enter" && void openDiff(c.path, true)}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                              <span className="list-card-path" style={{ color: "var(--text)" }}>
                                [{c.indexStatus}] {c.path}
                              </span>
                              <button
                                type="button"
                                className="btn btn-icon btn-ghost"
                                style={{ width: 22, height: 22 }}
                                title={t(lang, "unstage")}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  void handleStageToggle(c, "unstage")
                                }}
                              >
                                <Minus size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </>
                    )}

                    {unstagedChanges.length > 0 && (
                      <>
                        <div style={{ fontSize: 11, fontWeight: 700, color: "var(--amber)", padding: "8px 6px 4px" }}>
                          {t(lang, "unstagedChanges")} ({unstagedChanges.length})
                        </div>
                        {unstagedChanges.map((c) => (
                          <div
                            key={`u-${c.path}`}
                            role="button"
                            tabIndex={0}
                            className={`list-card ${selectedDiffTarget?.file === c.path && !selectedDiffTarget.staged ? "active" : ""}`}
                            onClick={() => void openDiff(c.path, false)}
                            onKeyDown={(e) => e.key === "Enter" && void openDiff(c.path, false)}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                              <span className="list-card-path" style={{ color: "var(--text)" }}>
                                [{c.status === "??" ? "?" : c.worktreeStatus}] {c.path}
                              </span>
                              <div style={{ display: "flex", gap: 2 }}>
                                <button
                                  type="button"
                                  className="btn btn-icon btn-ghost"
                                  style={{ width: 22, height: 22 }}
                                  title={t(lang, "editorTitle")}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void openFileInEditor(c.path)
                                  }}
                                >
                                  <FileCode2 size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-icon btn-ghost"
                                  style={{ width: 22, height: 22 }}
                                  title={t(lang, "stage")}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    void handleStageToggle(c, "stage")
                                  }}
                                >
                                  <Plus size={12} />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </>
                )}
              </>
            ) : tab === "files" ? (
              <>
                <div className="search-wrap" style={{ marginBottom: 6 }}>
                  <Search size={13} className="search-icon" />
                  <input
                    className="input"
                    placeholder={t(lang, "searchFiles")}
                    value={fileFilter}
                    onChange={(e) => setFileFilter(e.target.value)}
                  />
                </div>
                {fileTree.length === 0 ? (
                  <div className="empty-state" style={{ padding: 18 }}>
                    <span>{t(lang, "noFiles")}</span>
                  </div>
                ) : (
                  fileTree.map((node) => (
                    <FileTreeItem
                      key={node.path}
                      node={node}
                      depth={0}
                      selectedFile={activeEditorPath}
                      expanded={expandedDirs}
                      onToggleDir={toggleDir}
                      onSelectFile={(p) => void openFileInEditor(p)}
                    />
                  ))
                )}
              </>
            ) : tab === "worktrees" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <select
                    className="select"
                    style={{ width: "100%" }}
                    value={worktreeBaseBranch}
                    onChange={(e) => setWorktreeBaseBranch(e.target.value)}
                    aria-label={t(lang, "baseBranchLabel")}
                  >
                    <option value="">
                      {t(lang, "baseBranchLabel")}: HEAD ({currentBranch || "current"})
                    </option>
                    {(inventory?.branches || []).map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      className="input"
                      placeholder={t(lang, "newBranchPlaceholder")}
                      value={newWorktreeBranch}
                      onChange={(e) => setNewWorktreeBranch(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!newWorktreeBranch.trim() || creatingWorktree}
                      onClick={() => void handleCreateWorktree()}
                      title={t(lang, "worktreeCreate")}
                    >
                      {creatingWorktree ? <Loader2 size={13} className="spin" /> : <GitFork size={13} />}
                    </button>
                  </div>
                </div>
                {(inventory?.worktrees || []).map((wt) => {
                  const isCurrent = wt.path === inventory?.root
                  return (
                    <div key={wt.path} className={`list-card ${isCurrent ? "active" : ""}`}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                        <strong
                          style={{ fontSize: 12.5, cursor: "pointer" }}
                          onClick={() => onSelectWorkspace(wt.path)}
                        >
                          {wt.branch || wt.head?.slice(0, 7) || "detached"}
                        </strong>
                        {!isCurrent && (
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            style={{ width: 22, height: 22 }}
                            title={t(lang, "worktreeDeleteHint")}
                            onClick={() => void handleRemoveWorktree(wt.path)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                      <div className="list-card-path" title={wt.path}>
                        {wt.path}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    className="input"
                    placeholder={t(lang, "newBranchPlaceholder")}
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!newBranch.trim()}
                    onClick={() => void handleCreateBranch()}
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <pre className="mono-pre" style={{ color: "var(--muted)", padding: 6 }}>
                  {logText || "—"}
                </pre>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* Right Pane: Diff Viewer or Multi-tab Code Editor */}
      <section className="work-pane">
        <header className="work-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <div className="tabs" style={{ width: "auto" }}>
              <button
                type="button"
                className={`tab-btn ${rightMode === "diff" ? "active" : ""}`}
                onClick={() => setRightMode("diff")}
              >
                {t(lang, "diffTitle")}
              </button>
              <button
                type="button"
                className={`tab-btn ${rightMode === "editor" ? "active" : ""}`}
                onClick={() => setRightMode("editor")}
              >
                {t(lang, "editorTitle")} {openTabs.length > 0 ? `(${openTabs.length})` : ""}
              </button>
            </div>
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 12,
                color: "var(--muted)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {rightMode === "diff" ? selectedDiffTarget?.file || "" : activeTab?.path || ""}
            </span>
            {rightMode === "editor" && isDirty && <span className="badge badge-amber">{t(lang, "unsavedChanges")}</span>}
          </div>

          {rightMode === "editor" && activeTab && (
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setFindOpen(true)
                  setTimeout(() => findInputRef.current?.focus(), 20)
                }}
                title="Ctrl+F"
              >
                <Search size={13} />
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!isDirty || savingFile}
                onClick={() => void saveEditorFile()}
              >
                <Save size={13} />
                {t(lang, "save")}
              </button>
            </div>
          )}
        </header>

        {/* Multi-tab bar for open files */}
        {rightMode === "editor" && openTabs.length > 0 && (
          <div className="editor-tabs-bar">
            {openTabs.map((item) => {
              const tabDirty = item.text !== item.savedText
              const name = item.path.split("/").pop() || item.path
              return (
                <button
                  key={item.path}
                  type="button"
                  className={`editor-tab ${item.path === activeEditorPath ? "active" : ""}`}
                  onClick={() => setActiveEditorPath(item.path)}
                  title={item.path}
                >
                  {tabDirty && <span className="editor-dirty-dot" />}
                  <span>{name}</span>
                  <span
                    role="button"
                    tabIndex={-1}
                    onClick={(e) => closeEditorTab(item.path, e)}
                    style={{ display: "inline-flex", opacity: 0.7 }}
                  >
                    <X size={12} />
                  </span>
                </button>
              )
            })}
          </div>
        )}

        <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: 14, minHeight: 0 }}>
          {rightMode === "diff" ? (
            selectedDiffTarget ? (
              <DiffViewer diff={diffText} emptyLabel={t(lang, "emptyDiff")} />
            ) : (
              <div className="empty-state">
                <GitCommit size={32} opacity={0.35} />
                <span>{t(lang, "selectFileForDiff")}</span>
              </div>
            )
          ) : activeTab ? (
            <div className="code-editor-wrap">
              {findOpen && (
                <div className="editor-find-bar">
                  <Search size={13} color="var(--cyan)" />
                  <input
                    ref={findInputRef}
                    className="input"
                    style={{ maxWidth: 260, padding: "4px 8px" }}
                    placeholder={t(lang, "findInFilePlaceholder")}
                    value={findQuery}
                    onChange={(e) => {
                      setFindQuery(e.target.value)
                      setFindMatchIdx(0)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        jumpToMatch(e.shiftKey ? findMatchIdx - 1 : findMatchIdx + 1)
                      } else if (e.key === "Escape") {
                        setFindOpen(false)
                      }
                    }}
                  />
                  <span style={{ fontSize: 11.5, color: "var(--muted)", fontFamily: "var(--font-mono)" }}>
                    {findMatches.length > 0
                      ? t(lang, "matchesCount", { current: (findMatchIdx % findMatches.length) + 1, total: findMatches.length })
                      : "0 / 0"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ width: 24, height: 24 }}
                    onClick={() => jumpToMatch(findMatchIdx - 1)}
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ width: 24, height: 24 }}
                    onClick={() => jumpToMatch(findMatchIdx + 1)}
                  >
                    <ChevronDown size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    style={{ width: 24, height: 24, marginLeft: "auto" }}
                    onClick={() => setFindOpen(false)}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              <div className="editor-lined-body">
                <div ref={gutterRef} className="editor-line-gutter" aria-hidden="true">
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i}>{i + 1}</div>
                  ))}
                </div>
                <textarea
                  ref={editorRef}
                  className="code-editor-area"
                  spellCheck={false}
                  value={activeTab.text}
                  onChange={(e) => updateActiveTabText(e.target.value)}
                  onScroll={(e) => {
                    if (gutterRef.current) {
                      gutterRef.current.scrollTop = e.currentTarget.scrollTop
                    }
                  }}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                      e.preventDefault()
                      void saveEditorFile()
                    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
                      e.preventDefault()
                      setFindOpen(true)
                      setTimeout(() => findInputRef.current?.focus(), 20)
                    }
                  }}
                />
              </div>
            </div>
          ) : (
            <div className="empty-state">
              <FileCode2 size={32} opacity={0.35} />
              <span>{t(lang, "selectFileToEdit")}</span>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
