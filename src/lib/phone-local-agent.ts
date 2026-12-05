export type PhoneAction =
  | { tool: "git_status" }
  | { tool: "python_check"; source: string }
  | { tool: "ssh_uptime" }
  | { tool: "github_public_repo" }
  | { tool: "open_trusted_https" }
  | { tool: "mcp_bound_read" }

export type PhoneDecision = { answer: string } | { action: PhoneAction }

export const MAX_AGENT_REQUEST = 1800
export function validSshAlias(value: string) {
  return /^[a-z0-9][a-z0-9_.-]{0,62}$/i.test(value) && !value.endsWith(".")
}
export function phoneGrantKey(contentHash: string, tool: PhoneAction["tool"], sshAlias?:string): string {
  if (!/^[a-f0-9]{64}$/i.test(contentHash) || (tool !== "git_status" && tool !== "python_check" && tool !== "ssh_uptime") ||
      (tool === "ssh_uptime" && (!sshAlias || !validSshAlias(sshAlias)))) {
    throw new Error("Unknown model or tool")
  }
  return "agentlink-local-read-grant-v1:" + contentHash.toLowerCase() + ":" + tool + (tool === "ssh_uptime" ? ":" + sshAlias : "")
}
const MAX_SOURCE = 1200
const safeText = (value: string, limit: number) =>
  value.length <= limit && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value)

/** Untrusted generation: exact schema, no shell, path, host, MCP, or mail parameters. */
export function parsePhoneDecision(text: string): PhoneDecision | null {
  if (text.length > 4200) return null
  let obj: unknown
  try { obj = JSON.parse(text.trim()) } catch { return null }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null
  const record = obj as Record<string, unknown>
  const keys = Object.keys(record)
  if (keys.length === 1 && typeof record.answer === "string" && record.answer.trim() &&
      safeText(record.answer, 2800)) return { answer: record.answer }
  if (keys.length === 1 && record.tool === "git_status") return { action: { tool: "git_status" } }
  if (keys.length === 1 && record.tool === "ssh_uptime") return { action: { tool: "ssh_uptime" } }
  if (keys.length === 1 && record.tool === "github_public_repo") return { action: { tool: "github_public_repo" } }
  if (keys.length === 1 && record.tool === "open_trusted_https") return { action: { tool: "open_trusted_https" } }
  if (keys.length === 1 && record.tool === "mcp_bound_read") return { action: { tool: "mcp_bound_read" } }
  if (keys.length === 2 && record.tool === "python_check" && typeof record.source === "string" &&
      record.source.trim() && safeText(record.source, MAX_SOURCE)) {
    return { action: { tool: "python_check", source: record.source } }
  }
  return null
}

export function phoneAgentPrompt(request: string, hasSsh = false, hasGithub = false, hasBrowser = false, hasMcp = false): string {
  if (!request.trim() || !safeText(request, MAX_AGENT_REQUEST)) throw new Error("Invalid task")
  return [
    "You are a phone-local assistant. Respond in the user's language. Return exactly one plain JSON object, no Markdown.",
    'Possible objects: {"answer":"plain explanation"} or {"tool":"git_status"} or {"tool":"python_check","source":"Python source"}' +
      (hasSsh ? ' or {"tool":"ssh_uptime"}' : '') +
      (hasGithub ? ' or {"tool":"github_public_repo"}' : '') +
      (hasBrowser ? ' or {"tool":"open_trusted_https"}' : '') +
      (hasMcp ? ' or {"tool":"mcp_bound_read"}' : '') + '.',
    "git_status reads only ~/agentlink-workspace; python_check compiles supplied Python for syntax only and never runs it.",
    ...(hasSsh ? ["ssh_uptime reads uptime from the user's configured SSH profile. It cannot change settings or take a host or command."] : []),
    ...(hasGithub ? ["github_public_repo reads metadata for one public GitHub repository already selected by the user. It takes no parameters."] : []),
    ...(hasBrowser ? ["open_trusted_https opens the trusted web address already selected by the user in their browser. It takes no parameters."] : []),
    ...(hasMcp ? ["mcp_bound_read invokes the one MCP tool and endpoint already selected by the user. It takes no parameters."] : []),
    "No other tools are connected. If the task requires unavailable tools or actions, say so. The user must confirm any tool call.",
    JSON.stringify({ request }),
  ].join("\n")
}

const shellLiteral = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
const workspace = '"$HOME/agentlink-workspace"'

/** Map typed calls to fixed package binaries; the only variable is an inert stdin line. */
export function phoneActionCommand(action: PhoneAction, sshAlias?: string): string {
  if (action.tool === "git_status") {
    return 'cd ' + workspace + ' && test -d .git && unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE && GIT_OPTIONAL_LOCKS=0 git --no-pager -c core.fsmonitor=false -c core.hooksPath=/dev/null status --short --branch --ignore-submodules=all'
  }
  if (action.tool === "ssh_uptime") {
    if (!sshAlias || !validSshAlias(sshAlias)) throw new Error("No valid SSH profile selected")
    return "ssh -n -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=8" +
      " -o ClearAllForwardings=yes -o PermitLocalCommand=no -o RemoteCommand=none -- " + shellLiteral(sshAlias) + " uptime"
  }
  if (action.tool !== "python_check" || !safeText(action.source, MAX_SOURCE) || !action.source.trim()) {
    throw new Error("Invalid tool proposal")
  }
  return "printf '%s' " + shellLiteral(action.source) + " | python -I -S -c " +
    shellLiteral("import sys; compile(sys.stdin.read(), '<agentlink>', 'exec'); print('Syntax OK (not executed)')")
}
