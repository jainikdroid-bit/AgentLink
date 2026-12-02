import React, { useCallback, useEffect, useMemo, useState } from "react"
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommit,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
} from "lucide-react"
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
  onSelectWorkspace: (dir: string) => void
  onPickWorkspace: () => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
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
  onSelectWorkspace,
  onPickWorkspace,
  onNotify,
}) => {
  const [tab, setTab] = useState<"changes" | "files" | "history">("changes")
  const [inventory, setInventory] = useState<GitInventoryResponse | null>(null)
  const [invError, setInvError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Changes & Diff
  const [selectedDiffTarget, setSelectedDiffTarget] = useState<{ file: string; staged: boolean } | null>(null)
  const [diffText, setDiffText] = useState("")
  const [commitMessage, setCommitMessage] = useState("")
  const [committing, setCommitting] = useState(false)
  const [newBranch, setNewBranch] = useState("")

  // Files & Editor
  const [files, setFiles] = useState<string[]>([])
  const [fileFilter, setFileFilter] = useState("")
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set())
  const [editorFile, setEditorFile] = useState<string | null>(null)
  const [editorText, setEditorText] = useState("")
  const [editorSavedText, setEditorSavedText] = useState("")
  const [editorRevision, setEditorRevision] = useState("")
  const [savingFile, setSavingFile] = useState(false)

  // Commit log
  const [logText, setLogText] = useState("")

  // Right panel mode
  const [rightMode, setRightMode] = useState<"diff" | "editor">("diff")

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

  const openFileInEditor = async (relPath: string) => {
    if (!inventory) return
    try {
      const res = await readGitFile(inventory.root, relPath)
      setEditorFile(relPath)
      setEditorText(res.text)
      setEditorSavedText(res.text)
      setEditorRevision(res.revision)
      setRightMode("editor")
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    }
  }

  const saveEditorFile = async () => {
    if (!inventory || !editorFile || !editorRevision || savingFile) return
    setSavingFile(true)
    try {
      const res = await writeGitFile(inventory.root, editorFile, editorText, editorRevision)
      setEditorRevision(res.revision)
      setEditorSavedText(editorText)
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

  const isDirty = editorFile !== null && editorText !== editorSavedText

  return (
    <div className="split-view">
      {/* Left Workspace / Git Panel */}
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

          <div className="tabs">
            <button type="button" className={`tab-btn ${tab === "changes" ? "active" : ""}`} onClick={() => setTab("changes")}>
              {t(lang, "tabChanges")} ({changes.length})
            </button>
            <button type="button" className={`tab-btn ${tab === "files" ? "active" : ""}`} onClick={() => setTab("files")}>
              {t(lang, "tabFiles")}
            </button>
            <button type="button" className={`tab-btn ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>
              {t(lang, "tabHistory")}
            </button>
          </div>
        </div>

        <div className="middle-list">
          {!workspaceDir || invError ? (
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
              {/* Commit Box */}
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
                    selectedFile={editorFile}
                    expanded={expandedDirs}
                    onToggleDir={toggleDir}
                    onSelectFile={(p) => void openFileInEditor(p)}
                  />
                ))
              )}
            </>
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

      {/* Right Pane: Diff Viewer or Code Editor */}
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
                {t(lang, "editorTitle")}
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
              {rightMode === "diff" ? selectedDiffTarget?.file || "" : editorFile || ""}
            </span>
            {rightMode === "editor" && isDirty && <span className="badge badge-amber">{t(lang, "unsavedChanges")}</span>}
          </div>

          {rightMode === "editor" && editorFile && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!isDirty || savingFile}
              onClick={() => void saveEditorFile()}
            >
              <Save size={13} />
              {t(lang, "save")}
            </button>
          )}
        </header>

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
          ) : editorFile ? (
            <div className="code-editor-wrap">
              <textarea
                className="code-editor-area"
                spellCheck={false}
                value={editorText}
                onChange={(e) => setEditorText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                    e.preventDefault()
                    void saveEditorFile()
                  }
                }}
              />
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
