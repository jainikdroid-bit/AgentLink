import React from "react"
import { HelpCircle, Loader2, ShieldAlert } from "lucide-react"
import { t, type Lang } from "../i18n"

export interface AttentionSessionItem {
  sessionId: string
  title: string
  busy: boolean
  pendingPermissions: number
  pendingQuestions: number
}

interface AttentionBarProps {
  lang: Lang
  items: AttentionSessionItem[]
  onSelectSession: (sessionId: string) => void
}

export const AttentionBar: React.FC<AttentionBarProps> = ({ lang, items, onSelectSession }) => {
  const active = items.filter((item) => item.busy || item.pendingPermissions > 0 || item.pendingQuestions > 0)
  if (active.length === 0) return null

  return (
    <div className="attention-bar" role="region" aria-label={t(lang, "missionControl")}>
      <span className="attention-label">{t(lang, "missionControl")}</span>
      <div className="attention-pills">
        {active.map((item) => {
          const needsAttention = item.pendingPermissions > 0 || item.pendingQuestions > 0
          return (
            <button
              key={item.sessionId}
              type="button"
              className={`attention-pill ${needsAttention ? "urgent" : "busy"}`}
              onClick={() => onSelectSession(item.sessionId)}
              title={item.title}
            >
              {item.pendingPermissions > 0 ? (
                <ShieldAlert size={12} color="var(--amber)" />
              ) : item.pendingQuestions > 0 ? (
                <HelpCircle size={12} color="var(--cyan)" />
              ) : (
                <Loader2 size={12} className="spin" color="var(--cyan)" />
              )}
              <span className="attention-pill-title">{item.title || t(lang, "untitledSession")}</span>
              {item.pendingPermissions > 0 && (
                <span className="badge badge-amber" style={{ padding: "0 5px", fontSize: 10 }}>
                  {item.pendingPermissions}
                </span>
              )}
              {item.pendingQuestions > 0 && (
                <span className="badge badge-cyan" style={{ padding: "0 5px", fontSize: 10 }}>
                  ?{item.pendingQuestions}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
