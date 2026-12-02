// Pure OOM-protection helpers for long sessions and giant tool outputs (opencode-mobile#331).
// No React Native / Expo imports so it runs directly under `node --test`.

export const INITIAL_MESSAGE_LIMIT = 50
export const MAX_TOOL_TEXT_CHARS = 16_000
export const MAX_TOOL_OBJECT_JSON_CHARS = 32_000

const LARGE_INPUT_KEYS = ["content", "patch", "oldString", "newString", "command", "prompt", "text"] as const

export function nextMessageWindowLimit(currentCount: number, step = INITIAL_MESSAGE_LIMIT): number {
  const safeCurrent = Number.isFinite(currentCount) && currentCount > 0 ? Math.floor(currentCount) : 0
  const safeStep = Number.isFinite(step) && step > 0 ? Math.floor(step) : INITIAL_MESSAGE_LIMIT
  return Math.max(safeStep, safeCurrent + safeStep)
}

export function truncateToolText(text: string, maxChars = MAX_TOOL_TEXT_CHARS): string {
  if (typeof text !== "string" || maxChars <= 0 || text.length <= maxChars) return text
  const omitted = text.length - maxChars
  return `${text.slice(0, maxChars)}\n… [truncated ${omitted} chars]`
}

function sanitizeToolInput(input: unknown, maxChars: number): unknown {
  if (typeof input === "string") return truncateToolText(input, maxChars)
  if (!input || typeof input !== "object" || Array.isArray(input)) return input
  const obj = input as Record<string, unknown>
  let changed = false
  const copy: Record<string, unknown> = { ...obj }
  for (const key of LARGE_INPUT_KEYS) {
    const val = obj[key]
    if (typeof val === "string" && val.length > maxChars) {
      copy[key] = truncateToolText(val, maxChars)
      changed = true
    }
  }
  return changed ? copy : input
}

function sanitizeToolOutput(output: unknown, maxChars: number): unknown {
  if (typeof output === "string") return truncateToolText(output, maxChars)
  if (output !== null && output !== undefined && typeof output === "object") {
    try {
      const json = JSON.stringify(output)
      if (json.length > Math.max(maxChars, MAX_TOOL_OBJECT_JSON_CHARS)) {
        return truncateToolText(json, maxChars)
      }
    } catch {
      return output
    }
  }
  return output
}

/**
 * Safely caps oversized tool outputs/inputs in memory so a single giant bash/grep/file
 * dump cannot OOM the JS heap or crash Android Text layout. Returns the original object
 * reference when nothing needs truncation.
 */
export function sanitizePartForMemory<T extends { type?: string; text?: string; state?: { input?: unknown; output?: unknown; [k: string]: unknown } }>(
  part: T,
  maxChars = MAX_TOOL_TEXT_CHARS,
): T {
  if (!part || typeof part !== "object") return part
  if (part.type === "tool" && part.state && typeof part.state === "object") {
    const nextInput = sanitizeToolInput(part.state.input, maxChars)
    const nextOutput = sanitizeToolOutput(part.state.output, maxChars)
    if (nextInput === part.state.input && nextOutput === part.state.output) return part
    return {
      ...part,
      state: {
        ...part.state,
        input: nextInput,
        output: nextOutput,
      },
    }
  }
  return part
}

export function sanitizeMessageParts<T extends { type?: string; text?: string; state?: { input?: unknown; output?: unknown; [k: string]: unknown } }>(
  parts: readonly T[],
  maxChars = MAX_TOOL_TEXT_CHARS,
): T[] {
  let changed = false
  const out = parts.map((p) => {
    const next = sanitizePartForMemory(p, maxChars)
    if (next !== p) changed = true
    return next
  })
  return changed ? out : (parts as T[])
}
