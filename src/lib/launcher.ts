// EN: Translate server addresses and launcher replies for the phone's remote-start UI. Network requests live in launcher-api.ts.
// RU: Преобразуем адреса и ответы лаунчера для экрана удалённого запуска с телефона. Сетевые запросы выполняет launcher-api.ts.

// EN: Use the launcher port for a direct connection and the designated launcher path for a tunnel. Invalid inputs return null.
// RU: При прямом подключении используем порт лаунчера, а в туннеле его выделенный путь. Для некорректных входных данных возвращаем null.
export function launcherUrl(serverUrl: string, launcherPort: number, tunnel = false): string | null {
  const m = /^(https?:\/\/)(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::\d{1,5})?\/?$/.exec(serverUrl.trim())
  if (!m || !Number.isInteger(launcherPort) || launcherPort < 1 || launcherPort > 65535) return null
  return tunnel ? `${serverUrl.trim().replace(/\/+$/, "")}/__oc/launcher` : `${m[1]}${m[2]}:${launcherPort}`
}

export type StartOutcome =
  | { kind: "started" }
  | { kind: "failed"; reason: "unreachable" | "unauthorized" | "no-server" | "timeout" | "error"; detail?: string }

// EN: A successful HTTP response alone is not enough: report success only once the launcher confirms server health.
// RU: Успешного HTTP-ответа недостаточно: сообщаем об успешном запуске только после подтверждения работоспособности сервера.
export function interpretStart(status: number, body: unknown): StartOutcome {
  const b = (body ?? {}) as { ok?: boolean; error?: string; server?: { running?: boolean; healthy?: boolean } }
  if (status === 401 || status === 403) return { kind: "failed", reason: "unauthorized" }
  if (status === 429) return { kind: "failed", reason: "error", detail: "too many attempts, wait a minute" }
  if (status >= 200 && status < 300 && b.ok && b.server?.healthy) return { kind: "started" }
  if (status === 500 && typeof b.error === "string" && /did not become healthy/i.test(b.error)) return { kind: "failed", reason: "timeout", detail: b.error }
  if (status === 500 && typeof b.error === "string" && /no password/i.test(b.error)) return { kind: "failed", reason: "no-server", detail: b.error }
  return { kind: "failed", reason: "error", detail: typeof b.error === "string" ? b.error : `HTTP ${status}` }
}

// EN: Decide whether to show the action based on a configured port, not on whether the launcher is currently reachable.
// RU: Показываем действие по наличию настроенного порта, а не по текущей доступности лаунчера.
export function canStartFromPhone(conn: { launcherPort?: number } | null | undefined): boolean {
  return !!conn && Number.isInteger(conn.launcherPort) && (conn.launcherPort as number) > 0
}

// EN: Distinguish a responsive launcher from a healthy OpenCode server behind it: the two can be in different states.
// RU: Отличаем доступность лаунчера от работоспособности OpenCode: их состояние может различаться.
export type LauncherProbe =
  | { kind: "answers"; serverUp: boolean }
  | { kind: "unauthorized" }
  | { kind: "unreachable" }

export function interpretLauncherStatus(status: number, body: unknown): LauncherProbe {
  if (status === 401 || status === 403) return { kind: "unauthorized" }
  const b = (body ?? {}) as { ok?: boolean; server?: { running?: boolean; healthy?: boolean } }
  if (status >= 200 && status < 300 && b.ok) return { kind: "answers", serverUp: !!(b.server?.running && b.server?.healthy) }
  return { kind: "unreachable" }
}
