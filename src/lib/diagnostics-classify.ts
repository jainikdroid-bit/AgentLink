// EN: Parse connection URLs and classify probe outcomes without native dependencies.
// RU: Разбираем адреса и определяем причину сбоя без зависимостей от нативных модулей.

export type Classification =
  | "ok"
  | "malformed-url"
  | "no-internet"
  | "server-unreachable"
  | "auth-failed"
  | "health-failed"
  | "tls-error"
  | "timeout"
  | "unknown"

export interface ProbeAttempt {
  name: string
  target: string
  ok: boolean
  status?: number
  durationMs: number
  error?: string
  errorCause?: string
}

export interface ParsedUrl {
  valid: boolean
  scheme?: string
  host?: string
  port?: string
  isHostname: boolean
}

// EN: Read only the HTTP(S) host and port; Hermes URL support is inconsistent.
// RU: Читаем только хост и порт HTTP(S): реализация URL в Hermes работает не везде одинаково.
export function parseUrl(url: string): ParsedUrl {
  const m = url.trim().match(/^(https?):\/\/([^/:?#]+)(?::(\d+))?/i)
  if (!m) return { valid: false, isHostname: false }
  const scheme = m[1].toLowerCase()
  const host = m[2]
  const port = m[3] || (scheme === "https" ? "443" : "80")
  const isHostname = !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)
  return { valid: true, scheme, host, port, isHostname }
}

export function classify(
  parsed: ParsedUrl,
  health: ProbeAttempt,
  internet: ProbeAttempt,
  root: ProbeAttempt,
): { classification: Classification; summary: string } {
  if (!parsed.valid) {
    return { classification: "malformed-url", summary: "The server URL could not be parsed. Check for typos or extra characters." }
  }
  if (health.ok) {
    return { classification: "ok", summary: "Health endpoint responded — connection actually works now." }
  }

  // EN: 401/403 proves reachability, not success. Prompt for credentials, not network fixes.
  // RU: Ответ 401/403 подтверждает доступность сервера, но не вход. Нужно проверить учётные данные, а не сеть.
  if (health.status === 401 || health.status === 403) {
    return {
      classification: "auth-failed",
      summary:
        `The server rejected your credentials (HTTP ${health.status}). ` +
        `Check the password, and the username if you set OPENCODE_SERVER_USERNAME on the server ` +
        `(it defaults to "opencode"). The server itself is running and reachable.`,
    }
  }

  const txt = `${health.error ?? ""} ${health.errorCause ?? ""}`.toLowerCase()
  const isTls = /ssl|tls|certificate|trust|handshake/.test(txt)
  const isTimeout = /timeout|timed out/.test(txt)

  if (isTls) {
    return { classification: "tls-error", summary: "TLS verification failed. Check that the server certificate is valid, trusted by this device, and matches the HTTPS hostname. Keep using HTTPS." }
  }
  // EN: A response from the paired server outranks a failed public internet probe.
  // RU: Ответ своего сервера важнее сбоя проверки интернета: локальная сеть может работать без внешнего доступа.
  if (root.ok) {
    return { classification: "health-failed", summary: `Server is reachable but /global/health failed (HTTP ${health.status ?? "error"}). Likely a wrong path or an old server version.` }
  }
  if (!internet.ok) {
    return { classification: "no-internet", summary: "The device has no working internet/network at all (public check also failed). Check Wi-Fi/data and Tailscale (VPN) status." }
  }
  // EN: Only now distinguish target timeouts from other unreachable-server cases.
  // RU: Только здесь отличаем тайм-аут целевого сервера от других причин недоступности.
  if (isTimeout) {
    return { classification: "timeout", summary: "Connection to the server timed out (dropped, not refused). Likely a firewall, wrong port, or Tailscale ACL blocking the device." }
  }
  return {
    classification: "server-unreachable",
    summary:
      `Internet works, but the server at ${parsed.host}:${parsed.port} is unreachable. ` +
      (parsed.isHostname
        ? "Hostname may not resolve from this device (MagicDNS off?). Try the raw Tailscale IP. "
        : "") +
      "Confirm the opencode server is running, the device is on the same tailnet, and the port is correct.",
  }
}
