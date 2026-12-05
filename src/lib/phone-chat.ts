export const MAX_PHONE_PROMPT_CHARS = 8000
const MAX_CONTEXT_CHARS = 24000
const MAX_CONTEXT_PAIRS = 8
const MAX_HISTORY_PAIRS = 12
const MAX_PHONE_CHATS = 8

export type PhoneTurn = { user: string; assistant: string }
export type PhoneHistory = ReadonlyMap<string, readonly PhoneTurn[]>

/** Preserve full user/assistant pairs. JNI uses the model template and drops more pairs if exact token counts require it. */
export function phoneContext(history: readonly PhoneTurn[], draft: string): string[] {
  const prompt = draft.trim()
  if (!prompt || prompt.length > MAX_PHONE_PROMPT_CHARS || prompt.includes("\0")) {
    throw new Error("Invalid prompt")
  }
  let remaining = MAX_CONTEXT_CHARS - prompt.length
  const pairs: PhoneTurn[] = []
  for (let i = history.length - 1; i >= 0 && pairs.length < MAX_CONTEXT_PAIRS; i--) {
    const turn = history[i]
    const chars = turn.user.length + turn.assistant.length
    if (!turn.user.trim() || !turn.assistant.trim() || turn.user.length > MAX_PHONE_PROMPT_CHARS ||
        turn.assistant.length > MAX_PHONE_PROMPT_CHARS || turn.user.includes("\0") || turn.assistant.includes("\0") ||
        chars > remaining) break
    remaining -= chars
    pairs.unshift(turn)
  }
  return [...pairs.flatMap(({ user, assistant }) => [user, assistant]), prompt]
}

/** Keep recent sessions in memory only; model output is not written to persistent storage. */
export function recordPhoneTurn(history: PhoneHistory, hash: string, user: string, assistant: string): PhoneHistory {
  const next = new Map(history)
  const turns = history.get(hash) ?? []
  next.delete(hash)
  next.set(hash, [...turns.slice(1 - MAX_HISTORY_PAIRS), { user, assistant: assistant.replaceAll("\0", "").slice(0, MAX_PHONE_PROMPT_CHARS).replace(/[\uD800-\uDBFF]$/, "") }])
  while (next.size > MAX_PHONE_CHATS) next.delete(next.keys().next().value!)
  return next
}
