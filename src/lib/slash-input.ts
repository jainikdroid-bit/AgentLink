// Pure slash-command filtering and Enter-key resolution (opencode#67835).
// No React Native / Expo imports so it runs under `node --test`.

export interface SlashCandidate {
  trigger: string
  title: string
  description?: string
  icon: string
  type: "builtin" | "custom"
}

export function isSlashPopoverActive(input: string): boolean {
  return input.startsWith("/") && !input.includes(" ") && !input.includes("\n")
}

export function filterSlashCommands<T extends Pick<SlashCandidate, "trigger" | "title">>(
  commands: readonly T[],
  query: string,
): T[] {
  const q = query.toLowerCase()
  return commands.filter((c) => c.trigger.toLowerCase().startsWith(q) || c.title.toLowerCase().includes(q))
}

export type SlashEnterResolution<T> =
  | { action: "none" }
  | { action: "select"; command: T }
  | { action: "send"; text: string }

/**
 * Resolves pressing Enter in a multiline composer while typing a slash command:
 * - When the slash popover is active (`/<query>` without spaces): selects the exact
 *   trigger match or the first filtered command so Enter never breaks `/cmd` with a newline.
 * - When the user has already typed `/cmd ...` (single-line slash command): sends the
 *   trimmed command immediately instead of inserting a line break.
 */
export function resolveSlashEnter<T extends Pick<SlashCandidate, "trigger" | "title" | "type">>(
  input: string,
  commands: readonly T[],
): SlashEnterResolution<T> {
  if (!input.startsWith("/")) return { action: "none" }
  const clean = input.replace(/\r?\n$/, "")
  if (clean.includes("\n")) return { action: "none" }
  if (isSlashPopoverActive(clean)) {
    const query = clean.slice(1)
    const filtered = filterSlashCommands(commands, query)
    if (filtered.length === 0) return clean.trim().length > 1 ? { action: "send", text: clean.trim() } : { action: "none" }
    const exact = filtered.find((c) => c.trigger.toLowerCase() === query.toLowerCase())
    const chosen = exact ?? filtered[0]
    if (exact && exact.type === "custom") return { action: "send", text: `/${exact.trigger}` }
    return { action: "select", command: chosen }
  }
  const trimmed = clean.trim()
  return trimmed.length > 1 ? { action: "send", text: trimmed } : { action: "none" }
}
