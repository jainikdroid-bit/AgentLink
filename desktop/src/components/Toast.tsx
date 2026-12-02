import React from "react"

export interface ToastItem {
  id: number
  text: string
  tone?: "info" | "success" | "error"
}

interface ToastStackProps {
  toasts: ToastItem[]
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts }) => {
  if (toasts.length === 0) return null
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((item) => (
        <div key={item.id} className={`toast ${item.tone ?? "info"}`}>
          <span>{item.text}</span>
        </div>
      ))}
    </div>
  )
}
