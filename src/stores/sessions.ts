import { create } from "zustand"
import { ApiError, type Session, type Message, type Part, type Event, type MessageWithParts, type Client } from "../lib/sdk"
import { useConnections } from "./connections"
import { useSettings } from "./settings"
import i18n, { deviceLocaleTags } from "../lib/i18n/config"
import { resolveLocale } from "../lib/i18n/locale-resolve"
import { replyLanguageInstruction } from "../lib/reply-language"
import { classifyFailure, failureMessageKey } from "../lib/failure-kind"
import { extractPromptFromParts, type PromptFromParts } from "../lib/prompt-from-parts"
import { mergeIncomingMessage } from "../lib/message-merge"
import { isColdSessionLoad, isLiveEventForSession } from "../lib/session-load-reconcile"
import { INITIAL_MESSAGE_LIMIT, nextMessageWindowLimit, sanitizeMessageParts, sanitizePartForMemory } from "../lib/message-guard"
import { applySessionUpdated, mergeSessionListPreservingActive } from "../lib/session-list"

// Helper to convert API response to our internal format
// EN: Separate message metadata from parts for UI updates without persisting the conversation in this store.
// RU: Разделяем метаданные сообщений и их части для обновления интерфейса. Этот стор не сохраняет переписку на диск.
function parseMessages(response: MessageWithParts[]): { messages: Message[]; parts: Record<string, Part[]> } {
  const messages: Message[] = []
  const parts: Record<string, Part[]> = {}

  for (const item of response || []) {
    messages.push(item.info)
    parts[item.info.id] = sanitizeMessageParts(item.parts || [])
  }

  return { messages, parts }
}

/** A message that says what went wrong (unreachable, timeout, wrong password, server error) in the app's language. */
// EN: Map errors to the app’s localized failure classes rather than displaying a raw server response.
// RU: Показываем локализованную категорию ошибки, а не необработанный ответ сервера.
function failureText(error: unknown, scope: "load" | "send"): string {
  const detail = error instanceof Error ? error.message : String(error)
  return i18n.t(failureMessageKey(classifyFailure(error), scope), { detail })
}

function initialMessageLimit(): number {
  return Math.max(INITIAL_MESSAGE_LIMIT, useSettings.getState().pageSize || INITIAL_MESSAGE_LIMIT)
}

interface SessionsState {
  sessions: Session[]
  currentSession: Session | null
  messages: Message[]
  parts: Record<string, Part[]>
  isLoading: boolean
  // Per-session optimistic sending flag — bridging gap between user tap and SSE busy
  sending: Record<string, boolean>
  loadingMore: boolean
  hasMore: boolean
  error: string | null

  // Actions
  loadSessions: () => Promise<void>
  selectSession: (sessionID: string, directory?: string) => Promise<void>
  loadOlderMessages: () => Promise<void>
  createSession: (title?: string) => Promise<Session | null>
  deleteSession: (sessionID: string) => Promise<void>
  sendMessage: (
    text: string,
    model?: { providerID: string; modelID: string },
    agent?: string,
    files?: Array<{ uri: string; mime: string; filename?: string; base64?: string }>,
    variant?: string,
  ) => Promise<void>
  abortSession: () => Promise<void>
  refreshMessages: () => Promise<void>

  // Revert (edit sent message) / unrevert (undo the pending revert)
  revertToMessage: (messageID: string) => Promise<RevertResult>
  unrevertSession: () => Promise<void>

  // Event handling
  handleEvent: (event: Event) => void
}

export type RevertResult = ({ ok: true } & PromptFromParts) | { ok: false; reason: "unsupported" | "auth" | "error" }

// Sessions the user aborted since they last went busy. Mirrors events.ts's
// erroredSessions: SessionStatus has no "aborted" variant — an aborted run
// still ends with a busy -> idle transition — so without this mark a
// user-cancelled run would count as response_received in analytics and as a
// success toward the store review prompt. events.ts (which already imports
// this module) clears entries on busy and checks them on busy -> idle.
export const abortedSessions = new Set<string>()

// Monotonic token guarding selectSession against out-of-order resolution: a
// slow fetch for a session the user has already navigated away from must not
// overwrite the messages/currentSession of a newer selection. Each call takes
// the next value and only commits its result if still the latest.
let selectSeq = 0

// Get the right client for a session's directory
// EN: A scoped client changes the directory, not the backend. Server authorization remains separate from this routing choice.
// RU: Клиент для каталога меняет область запроса, но не сервер. Права доступа проверяются на сервере отдельно.
function clientFor(directory?: string): Client | null {
  const connState = useConnections.getState()
  if (!directory) return connState.client
  const connDir = connState.activeConnection?.directory
  if (directory !== connDir) return connState.clientForDirectory(directory)
  return connState.client
}

// EN: Keep the current session, message window and live updates in memory. The server owns canonical session state.
// RU: Храним текущую сессию, загруженные сообщения и обновления в памяти. Основное состояние сессии хранит сервер.
export const useSessions = create<SessionsState>((set, get) => ({
  sessions: [],
  currentSession: null,
  messages: [],
  parts: {},
  isLoading: false,
  sending: {},
  loadingMore: false,
  hasMore: false,
  error: null,

  // EN: List across projects on the active server. Per-session requests use the directory carried by the selected row.
  // RU: Получаем список проектов активного сервера. Запрос к конкретной сессии использует её каталог из списка.
  loadSessions: async () => {
    const connState = useConnections.getState()
    // Use a directory-less client so the server returns sessions from ALL projects,
    // not just the one matching the active connection's directory header.
    const client = connState.clientForDirectory(undefined) || connState.client
    if (!client) {
      set({ error: "No active connection" })
      return
    }

    try {
      set({ isLoading: true, error: null })
      // A directory-less list includes sessions across projects. Each row carries
      // its own directory into the session route so subsequent operations stay scoped.
      const sessions = await client.session.list({ roots: true, limit: 50 })
      set((state) => ({
        sessions: mergeSessionListPreservingActive(state.sessions, sessions, state.currentSession),
        isLoading: false,
      }))
    } catch (error) {
      set({ error: failureText(error, "load"), isLoading: false })
    }
  },

  // EN: Stamp each selection so a slower request from an earlier selection cannot overwrite the latest view.
  // RU: Помечаем каждый выбор сессии, чтобы запоздавший ответ по предыдущей сессии не перезаписал текущий экран.
  selectSession: async (sessionID, directory) => {
    // Use directory-specific client if the session belongs to a different project
    const connState = useConnections.getState()
    const client = directory ? connState.clientForDirectory(directory) : connState.client
    if (!client) {
      set({ error: "No active connection" })
      return
    }

    const seq = ++selectSeq
    // Re-selecting the session already shown on screen (e.g. #121's
    // useFocusEffect resync firing again on re-entry) is a background
    // refresh, not a cold load: the screen already has this session's
    // messages, and live SSE updates keep flowing to them the whole time.
    // Forcing isLoading back to true here would hide the entire
    // conversation — including anything streaming in live right now —
    // behind a spinner for as long as this redundant fetch takes, and if it
    // stalls (flaky network), the screen looks permanently stuck "loading"
    // until the user backs out and re-enters (issue #150). Only a
    // genuinely new/different session needs the blocking spinner.
    const isColdLoad = isColdSessionLoad(get().currentSession?.id, sessionID)
    try {
      // Reset optimistic sending — SSE sessionStatus is the source of truth
      set((state) => ({
        isLoading: isColdLoad ? true : state.isLoading,
        error: null,
        hasMore: false,
        loadingMore: false,
        sending: { ...state.sending, [sessionID]: false },
      }))

      const limit = initialMessageLimit()
      const [session, messagesResponse] = await Promise.all([
        client.session.get(sessionID),
        client.session.messages(sessionID, { limit }),
      ])

      // A newer selectSession started while we were fetching — discard this
      // stale result so it can't clobber the newer selection.
      if (seq !== selectSeq) return

      // Parse the API response format: array of { info, parts }
      const { messages, parts } = parseMessages(messagesResponse)

      set({
        currentSession: session,
        messages,
        parts,
        isLoading: false,
        // If we got at least `limit` messages, older history is likely available
        hasMore: messagesResponse.length >= limit,
      })
    } catch (err) {
      if (seq !== selectSeq) return
      console.error("Failed to load session")
      set({ error: "Failed to load session", isLoading: false })
    }
  },

  // EN: Grow the recent-message window in bounded steps and preserve temporary user messages until the server catches up.
  // RU: Расширяем окно сообщений порциями и сохраняем временные сообщения пользователя, пока сервер их не подтвердит.
  loadOlderMessages: async () => {
    const client = clientFor(get().currentSession?.directory)
    const session = get().currentSession
    if (!client || !session) return
    if (get().loadingMore || !get().hasMore) return

    try {
      set({ loadingMore: true })

      const existing = get().messages
      const loadedServerCount = existing.filter((m) => !m.id.startsWith("temp-")).length
      const nextLimit = nextMessageWindowLimit(loadedServerCount, INITIAL_MESSAGE_LIMIT)

      // Incrementally expand the message window instead of loading an unbounded
      // session in one shot (prevents OOM on thousand-message threads).
      const response = await client.session.messages(session.id, { limit: nextLimit })
      if (get().currentSession?.id !== session.id) {
        set({ loadingMore: false })
        return
      }
      const { messages: older, parts: olderParts } = parseMessages(response)

      // Keep any temp/optimistic messages at the end
      const temp = get().messages.filter((m) => m.id.startsWith("temp-"))
      const merged = [...older, ...temp]

      set({
        messages: merged,
        parts: { ...olderParts, ...Object.fromEntries(temp.map((m) => [m.id, get().parts[m.id] || []])) },
        loadingMore: false,
        hasMore: response.length >= nextLimit && response.length > loadedServerCount,
      })
    } catch (error) {
      console.error("Failed to load older messages")
      set({ loadingMore: false })
    }
  },

  createSession: async (title) => {
    const connState = useConnections.getState()
    const client = connState.client
    if (!client) {
      set({ error: "No active connection" })
      return null
    }

    try {
      const created = await client.session.create({ title })
      // Don't optimistically add to sessions list — let loadSessions() handle it
      // to avoid duplicate key errors from race conditions
      set({
        currentSession: created,
        messages: [],
        parts: {},
        hasMore: false,
        loadingMore: false,
      })
      return created
    } catch (error) {
      set({ error: "Failed to create session" })
      return null
    }
  },

  // EN: Remove local state only after the server confirms the deletion. Clear the message pane if that session was selected.
  // RU: Удаляем запись из интерфейса после подтверждения сервера. Если сессия была выбрана, очищаем окно сообщений.
  deleteSession: async (sessionID) => {
    const session = get().sessions.find((s) => s.id === sessionID)
    const client = clientFor(session?.directory)
    if (!client) {
      set({ error: "No active connection" })
      return
    }

    try {
      await client.session.delete(sessionID)
      set((state) => ({
        sessions: state.sessions.filter((s) => s.id !== sessionID),
        currentSession: state.currentSession?.id === sessionID ? null : state.currentSession,
        messages: state.currentSession?.id === sessionID ? [] : state.messages,
        parts: state.currentSession?.id === sessionID ? {} : state.parts,
      }))
    } catch (error) {
      set({ error: "Failed to delete session" })
    }
  },

  // EN: Show a temporary copy immediately, then let server events reconcile delivery and sending state.
  // RU: Сразу показываем временную копию. Доставку и состояние отправки затем сверяем с событиями сервера.
  sendMessage: async (text, model, agent, files, variant) => {
    const client = clientFor(get().currentSession?.directory)
    const session = get().currentSession
    if (!client || !session) {
      set({ error: "No active session" })
      return
    }

    try {
      set((state) => ({ sending: { ...state.sending, [session.id]: true }, error: null }))

      // Add user message optimistically
      const ts = Date.now()
      const userMessage: Message = {
        id: `temp-${ts}`,
        sessionID: session.id,
        role: "user",
        time: { created: ts },
        model,
        agent,
      }
      const optimisticParts: Part[] = []
      if (text) {
        optimisticParts.push({
          id: `temp-part-text-${ts}`,
          messageID: userMessage.id,
          type: "text",
          text,
        })
      }
      if (files) {
        for (let i = 0; i < files.length; i++) {
          const f = files[i]
          optimisticParts.push({
            id: `temp-part-file-${ts}-${i}`,
            messageID: userMessage.id,
            type: "file",
            mime: f.mime,
            url: f.uri,
            filename: f.filename,
          })
        }
      }

      set((state) => ({
        messages: [...state.messages, userMessage],
        parts: { ...state.parts, [userMessage.id]: optimisticParts },
      }))

      // Build prompt parts - images are already converted to JPEG with base64 by toJpeg()
      const promptParts: Array<
        { type: "text"; text: string } | { type: "file"; mime: string; url: string; filename?: string }
      > = []
      if (text) {
        promptParts.push({ type: "text", text })
      }
      if (files) {
        for (const f of files) {
          const url = f.base64 ? `data:${f.mime};base64,${f.base64}` : f.uri
          promptParts.push({ type: "file", mime: f.mime, url, filename: f.filename })
        }
      }

      // Await submission (POST to /prompt_async resolves fast, well before the
      // streamed response) so a failure here can propagate to the caller — SSE
      // events still update messages/parts/status in real-time on success.
      // The language request rides along as a system instruction, never in the optimistic copy above.
      const settings = useSettings.getState()
      const system = replyLanguageInstruction(resolveLocale(settings.locale, deviceLocaleTags()), settings.replyInMyLanguage)
      await client.session.prompt(session.id, { parts: promptParts, model, agent, variant, ...(system ? { system } : {}) })
    } catch (err) {
      console.error("[sendMessage] error")
      const stillCurrent = get().currentSession?.id === session.id
      set((state) => ({
        ...(stillCurrent ? { error: failureText(err, "send") } : {}),
        sending: { ...state.sending, [session.id]: false },
      }))
      if (stillCurrent) get().refreshMessages()
      throw err
    }
  },

  abortSession: async () => {
    const client = clientFor(get().currentSession?.directory)
    const session = get().currentSession
    if (!client || !session) return

    try {
      await client.session.abort(session.id)
      // Mark only after the abort request succeeded — if it failed, the run
      // continues and any eventual completion is a genuine response.
      abortedSessions.add(session.id)
      set((state) => ({ sending: { ...state.sending, [session.id]: false } }))
    } catch {
      set({ error: "Failed to abort session" })
    }
  },

  refreshMessages: async () => {
    const client = clientFor(get().currentSession?.directory)
    const session = get().currentSession
    if (!client || !session) return

    try {
      const limit = Math.max(initialMessageLimit(), get().messages.filter((m) => !m.id.startsWith("temp-")).length)
      const response = await client.session.messages(session.id, { limit })
      if (get().currentSession?.id !== session.id) return
      const { messages, parts } = parseMessages(response)
      set({ messages, parts })
    } catch (error) {
      set({ error: "Failed to refresh messages" })
    }
  },

  // Marks messageID (and everything after it) as pending revert, so the
  // user can re-edit and resend it. The server keeps the underlying
  // messages until the next prompt runs cleanup, or unrevertSession() below
  // undoes it — so this only flips session.revert, it doesn't delete
  // anything itself. Returns the reverted message's text/files so the
  // caller can prefill the composer.
  // EN: Stage a server-side revert and restore editable content for the composer; this step does not delete history.
  // RU: Отмечаем откат на сервере и возвращаем редактируемое содержимое в поле ввода. На этом шаге история не удаляется.
  revertToMessage: async (messageID) => {
    const client = clientFor(get().currentSession?.directory)
    const session = get().currentSession
    if (!client || !session) return { ok: false, reason: "error" }

    try {
      const updated = await client.session.revert(session.id, messageID)
      set((state) => ({
        currentSession: state.currentSession?.id === session.id ? updated : state.currentSession,
      }))
      return { ok: true, ...extractPromptFromParts(get().parts[messageID]) }
    } catch (err) {
      if (err instanceof ApiError) {
        // Older servers (pre session.revert) 404 on this route — degrade
        // gracefully instead of surfacing a generic error.
        if (err.status === 404) return { ok: false, reason: "unsupported" }
        // Expired/invalid credentials — distinct from a generic failure so
        // the caller can point the user at reconnecting rather than "retry".
        if (err.status === 401 || err.status === 403) return { ok: false, reason: "auth" }
      }
      console.error("Failed to revert message")
      set({ error: "Failed to revert message" })
      return { ok: false, reason: "error" }
    }
  },

  unrevertSession: async () => {
    const client = clientFor(get().currentSession?.directory)
    const session = get().currentSession
    if (!client || !session) return

    try {
      const updated = await client.session.unrevert(session.id)
      set((state) => ({
        currentSession: state.currentSession?.id === session.id ? updated : state.currentSession,
      }))
    } catch (err) {
      console.error("Failed to unrevert session")
      set({ error: "Failed to restore reverted messages" })
    }
  },

  // EN: Apply live session events to the in-memory view without making them a new storage source.
  // RU: Применяем события сессии к интерфейсу в памяти, не делая их отдельным источником хранения.
  handleEvent: (event) => {
    const { currentSession } = get()
    const props = (event as any).properties || {}

    if (event.type === "session.updated") {
      const session = (props.info || props) as Session | undefined
      if (!session?.id) return

      set((state) => ({
        sessions: applySessionUpdated(state.sessions, session),
        currentSession: state.currentSession?.id === session.id ? session : state.currentSession,
        isLoading: isLiveEventForSession(session.id, state.currentSession?.id) ? false : state.isLoading,
      }))
      return
    }

    if (!currentSession) return

    switch (event.type) {
      case "message.updated": {
        const message = (props.info || props.message) as Message | undefined
        if (!message || !isLiveEventForSession(message.sessionID, currentSession.id)) return

        set((state) => ({
          messages: mergeIncomingMessage(state.messages, message),
          // A live update for the session on screen is proof it has content
          // to show — clear any stuck spinner even if the initial (or a
          // redundant re-focus) GET hasn't resolved yet, or never does
          // (issue #150). Only ever clears, never sets it back to true.
          isLoading: false,
        }))
        break
      }

      case "message.part.updated": {
        const rawPart = props.part as Part | undefined
        if (!rawPart) return
        // Only handle parts for current session
        if (rawPart.sessionID && rawPart.sessionID !== currentSession.id) return
        const part = sanitizePartForMemory(rawPart)

        set((state) => {
          const messageParts = state.parts[part.messageID] || []
          const exists = messageParts.some((p) => p.id === part.id)
          return {
            parts: {
              ...state.parts,
              [part.messageID]: exists
                ? messageParts.map((p) => (p.id === part.id ? part : p))
                : [...messageParts, part],
            },
            // See message.updated above — a live part update is just as
            // much proof of life as a message update.
            isLoading: false,
          }
        })
        break
      }

      case "message.removed": {
        const messageID = props.messageID as string
        if (!messageID) return
        set((state) => ({
          messages: state.messages.filter((m) => m.id !== messageID),
          parts: Object.fromEntries(Object.entries(state.parts).filter(([k]) => k !== messageID)),
        }))
        break
      }
    }
  },
}))
