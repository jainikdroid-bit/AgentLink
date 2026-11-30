import type { MessageWithParts, Session } from "./sdk"

export type SessionModel = { providerID?: string; modelID: string }
export type SessionPresentation = {
  updated: number
  title?: string
  model?: SessionModel
  requestedOnly: boolean
  otherModels: SessionModel[]
}

// Do not replace custom/server-generated titles; only recognize stock names.
export function isDefaultSessionTitle(title: string | null | undefined): boolean {
  const value = (title ?? "").trim()
  return !value || /^(?:new session|new child session|новая сессия)(?:\s*[-–—]\s*\d{4}-\d{2}-\d{2}(?:T[^\s]+)?)?$/i.test(value)
}

export function readablePromptTitle(text: string): string | undefined {
  const clean = text.slice(0, 4096)
    .replace(/^\s*(?:#{1,6}\s+|[-*]\s+|>\s+|\d+\.\s+)/gm, "")
    .replace(/\s+/g, " ").trim()
  if (!clean) return undefined
  const chars = Array.from(clean)
  if (chars.length <= 72) return clean
  const prefix = chars.slice(0, 69).join("")
  const boundary = prefix.lastIndexOf(" ")
  return (boundary >= 42 ? prefix.slice(0, boundary) : prefix).trimEnd() + "…"
}

function modelKey(m: SessionModel): string {
  return JSON.stringify([m.providerID ?? "", m.modelID])
}

export function summarizeSession(session: Pick<Session, "time" | "revert">, messages: MessageWithParts[], previous?: SessionPresentation): SessionPresentation {
  const ordered = messages.slice().sort((a,b) => a.info.time.created - b.info.time.created)
  const boundary = session.revert?.messageID
  const index = boundary ? ordered.findIndex(m => m.info.id === boundary) : -1
  const visible = index >= 0 ? ordered.slice(0, index) : ordered
  const actual = new Map<string, SessionModel>()
  let lastActual: SessionModel | undefined
  let lastRequested: SessionModel | undefined
  let title = boundary ? undefined : previous?.title
  for (const {info, parts} of visible) {
    if (info.role === "user") {
      if (info.model?.modelID) lastRequested = {providerID: info.model.providerID, modelID: info.model.modelID}
      if (!title) {
        const text = (parts ?? []).filter(p => p.type === "text" && !(p as {synthetic?: boolean}).synthetic && typeof p.text === "string")
          .map(p => p.text!.slice(0, 4096)).join(" ")
        title = readablePromptTitle(text)
      }
    } else if (info.role === "assistant" && info.modelID) {
      lastActual = {providerID: info.providerID, modelID: info.modelID}
      actual.set(modelKey(lastActual), lastActual)
    }
  }
  const model = lastActual ?? lastRequested
  return {updated: session.time.updated, title, model, requestedOnly: !!model && !lastActual,
    otherModels: lastActual ? [...actual.values()].filter(m => modelKey(m) !== modelKey(lastActual!)) : []}
}

export function displaySessionTitle(title: string | null | undefined, presentation: SessionPresentation | undefined, fallback: string): string {
  return isDefaultSessionTitle(title) ? presentation?.title || fallback : title!.trim()
}

export function sessionModelSearchText(presentation?: SessionPresentation): string {
  if (!presentation?.model) return ""
  return [presentation.model, ...presentation.otherModels].map(m => [m.providerID, m.modelID].filter(Boolean).join(" ")).join(" ")
}
