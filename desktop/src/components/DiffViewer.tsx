import React, { useMemo, useState } from "react"
import { parseUnifiedDiff, type DiffLine } from "../lib/git-parse"

export type DiffViewMode = "unified" | "split"

interface DiffViewerProps {
  diff: string
  emptyLabel: string
  mode?: DiffViewMode
  onModeChange?: (mode: DiffViewMode) => void
  showModeToggle?: boolean
}

interface SplitRow {
  kind: "meta" | "hunk" | "pair"
  text?: string
  left?: { num?: number; text: string; type: "del" | "context" | "empty" }
  right?: { num?: number; text: string; type: "add" | "context" | "empty" }
}

function buildSplitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = []
  let i = 0
  while (i < lines.length) {
    const cur = lines[i]
    if (cur.type === "meta" || cur.type === "hunk") {
      rows.push({ kind: cur.type, text: cur.text })
      i++
      continue
    }
    if (cur.type === "context") {
      rows.push({
        kind: "pair",
        left: { num: cur.oldNum, text: cur.text.startsWith(" ") ? cur.text.slice(1) : cur.text, type: "context" },
        right: { num: cur.newNum, text: cur.text.startsWith(" ") ? cur.text.slice(1) : cur.text, type: "context" },
      })
      i++
      continue
    }
    const dels: DiffLine[] = []
    const adds: DiffLine[] = []
    while (i < lines.length && lines[i].type === "del") dels.push(lines[i++])
    while (i < lines.length && lines[i].type === "add") adds.push(lines[i++])
    const max = Math.max(dels.length, adds.length)
    for (let k = 0; k < max; k++) {
      const d = dels[k]
      const a = adds[k]
      rows.push({
        kind: "pair",
        left: d ? { num: d.oldNum, text: d.text.slice(1), type: "del" } : { text: "", type: "empty" },
        right: a ? { num: a.newNum, text: a.text.slice(1), type: "add" } : { text: "", type: "empty" },
      })
    }
  }
  return rows
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diff,
  emptyLabel,
  mode: controlledMode,
  onModeChange,
  showModeToggle = true,
}) => {
  const [internalMode, setInternalMode] = useState<DiffViewMode>("unified")
  const mode = controlledMode ?? internalMode
  const setMode = (next: DiffViewMode) => {
    if (onModeChange) onModeChange(next)
    else setInternalMode(next)
  }

  const lines = useMemo(() => parseUnifiedDiff(diff), [diff])
  const splitRows = useMemo(() => (mode === "split" ? buildSplitRows(lines) : []), [lines, mode])

  if (lines.length === 0) {
    return (
      <div className="empty-state" style={{ padding: 24 }}>
        <span>{emptyLabel}</span>
      </div>
    )
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, gap: 6 }}>
      {showModeToggle && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <div className="tabs" style={{ width: "auto" }}>
            <button
              type="button"
              className={`tab-btn ${mode === "unified" ? "active" : ""}`}
              onClick={() => setMode("unified")}
            >
              Unified
            </button>
            <button
              type="button"
              className={`tab-btn ${mode === "split" ? "active" : ""}`}
              onClick={() => setMode("split")}
            >
              Side-by-Side
            </button>
          </div>
        </div>
      )}

      <div className="diff-viewer">
        {mode === "unified"
          ? lines.map((line, idx) => (
              <div key={idx} className={`diff-line ${line.type}`}>
                <span className="diff-gutter">{line.oldNum ?? ""}</span>
                <span className="diff-gutter">{line.newNum ?? ""}</span>
                <span className="diff-code">{line.text || " "}</span>
              </div>
            ))
          : splitRows.map((row, idx) => {
              if (row.kind === "meta" || row.kind === "hunk") {
                return (
                  <div key={idx} className={`diff-line ${row.kind}`}>
                    <span className="diff-code">{row.text}</span>
                  </div>
                )
              }
              return (
                <div key={idx} className="diff-split-row">
                  <div className={`diff-split-cell ${row.left?.type ?? "empty"}`}>
                    <span className="diff-gutter">{row.left?.num ?? ""}</span>
                    <span className="diff-code">{row.left?.text || " "}</span>
                  </div>
                  <div className={`diff-split-cell ${row.right?.type ?? "empty"}`}>
                    <span className="diff-gutter">{row.right?.num ?? ""}</span>
                    <span className="diff-code">{row.right?.text || " "}</span>
                  </div>
                </div>
              )
            })}
      </div>
    </div>
  )
}
