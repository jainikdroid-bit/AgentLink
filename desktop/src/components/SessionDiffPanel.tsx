import React, { useEffect, useMemo, useState } from "react"
import { FileDiff, Loader2, RefreshCw, X } from "lucide-react"
import { t, type Lang } from "../i18n"
import { DiffViewer, type DiffViewMode } from "./DiffViewer"
import { getSessionDiff, type SessionDiffFile } from "../lib/opencode-client"

interface SessionDiffPanelProps {
  lang: Lang
  sessionId: string
  directory?: string
  onClose: () => void
  onNotify: (text: string, tone?: "info" | "success" | "error") => void
}

function buildDiffFromBeforeAfter(entry: SessionDiffFile): string {
  if (entry.diff && entry.diff.trim()) return entry.diff
  const beforeLines = (entry.before ?? "").split("\n")
  const afterLines = (entry.after ?? "").split("\n")
  if (!entry.before && !entry.after) return ""
  const out: string[] = [
    `--- a/${entry.file}`,
    `+++ b/${entry.file}`,
    `@@ -1,${beforeLines.length} +1,${afterLines.length} @@`,
  ]
  if (entry.before !== undefined) {
    for (const line of beforeLines) out.push(`-${line}`)
  }
  if (entry.after !== undefined) {
    for (const line of afterLines) out.push(`+${line}`)
  }
  return out.join("\n")
}

export const SessionDiffPanel: React.FC<SessionDiffPanelProps> = ({
  lang,
  sessionId,
  directory,
  onClose,
  onNotify,
}) => {
  const [files, setFiles] = useState<SessionDiffFile[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [diffMode, setDiffMode] = useState<DiffViewMode>("unified")

  const loadDiff = async () => {
    setLoading(true)
    try {
      const list = await getSessionDiff(sessionId, directory)
      setFiles(list)
      if (list.length > 0 && (!selectedFile || !list.some((f) => f.file === selectedFile))) {
        setSelectedFile(list[0].file)
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t(lang, "unknownError"), "error")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadDiff()
  }, [sessionId, directory])

  const active = useMemo(
    () => files.find((f) => f.file === selectedFile) ?? files[0] ?? null,
    [files, selectedFile],
  )

  const totals = useMemo(
    () =>
      files.reduce(
        (acc, f) => ({ add: acc.add + (f.additions || 0), del: acc.del + (f.deletions || 0) }),
        { add: 0, del: 0 },
      ),
    [files],
  )

  return (
    <aside className="session-diff-drawer">
      <div className="session-diff-head">
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <FileDiff size={15} color="var(--cyan)" />
          <strong style={{ fontSize: 13 }}>{t(lang, "sessionDiffTitle")}</strong>
          <span className="badge">{t(lang, "sessionDiffFilesCount", { count: files.length })}</span>
          {files.length > 0 && (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 11.5 }}>
              <span style={{ color: "var(--green)" }}>+{totals.add}</span>{" "}
              <span style={{ color: "var(--red)" }}>-{totals.del}</span>
            </span>
          )}
        </div>
        <div style={{ display: "flex", gap: 4 }}>
          <button type="button" className="btn btn-icon btn-ghost" onClick={() => void loadDiff()} title={t(lang, "refresh")}>
            <RefreshCw size={13} className={loading ? "spin" : ""} />
          </button>
          <button type="button" className="btn btn-icon btn-ghost" onClick={onClose} title={t(lang, "close")}>
            <X size={14} />
          </button>
        </div>
      </div>

      {loading && files.length === 0 ? (
        <div className="empty-state">
          <Loader2 size={22} className="spin" color="var(--cyan)" />
          <span>{t(lang, "loading")}</span>
        </div>
      ) : files.length === 0 ? (
        <div className="empty-state">
          <FileDiff size={28} opacity={0.35} />
          <span>{t(lang, "sessionDiffEmpty")}</span>
        </div>
      ) : (
        <div className="session-diff-body">
          <div className="session-diff-files">
            {files.map((item) => (
              <button
                key={item.file}
                type="button"
                className={`session-diff-file-btn ${active?.file === item.file ? "active" : ""}`}
                onClick={() => setSelectedFile(item.file)}
                title={item.file}
              >
                <span className="session-diff-filename">{item.file}</span>
                <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, flexShrink: 0 }}>
                  <span style={{ color: "var(--green)" }}>+{item.additions}</span>{" "}
                  <span style={{ color: "var(--red)" }}>-{item.deletions}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="session-diff-viewer-wrap">
            {active && (
              <DiffViewer
                diff={buildDiffFromBeforeAfter(active)}
                emptyLabel={t(lang, "emptyDiff")}
                mode={diffMode}
                onModeChange={setDiffMode}
              />
            )}
          </div>
        </div>
      )}
    </aside>
  )
}
