import React from "react"
import { parseUnifiedDiff } from "../lib/git-parse"

interface DiffViewerProps {
  diff: string
  emptyLabel: string
}

export const DiffViewer: React.FC<DiffViewerProps> = ({ diff, emptyLabel }) => {
  const lines = React.useMemo(() => parseUnifiedDiff(diff), [diff])

  if (lines.length === 0) {
    return (
      <div className="empty-state" style={{ padding: 24 }}>
        <span>{emptyLabel}</span>
      </div>
    )
  }

  return (
    <div className="diff-viewer">
      {lines.map((line, idx) => (
        <div key={idx} className={`diff-line ${line.type}`}>
          <span className="diff-gutter">{line.oldNum ?? ""}</span>
          <span className="diff-gutter">{line.newNum ?? ""}</span>
          <span className="diff-code">{line.text || " "}</span>
        </div>
      ))}
    </div>
  )
}
