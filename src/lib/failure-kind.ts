// EN: Map failures to recovery categories without importing the React Native SDK. Prefer a structured status; only then read known message formats.
// RU: Классифицируем ошибки, не импортируя SDK React Native. Сначала берём статус из объекта и только затем распознаём известные форматы сообщений.

export type FailureKind = "unauthorized" | "timeout" | "unreachable" | "server-error" | "unknown"

const STATUS_IN_MESSAGE = /(?:API Error|HTTP|Failed to send message): (\d{3})\b/i

export function classifyFailure(error: unknown): FailureKind {
  const meta = (error ?? {}) as { status?: unknown; name?: unknown }
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  const fromMessage = Number(STATUS_IN_MESSAGE.exec(message)?.[1])
  const status = typeof meta.status === "number" ? meta.status : fromMessage
  if (meta.name === "ApiAuthError" || status === 401 || status === 403) return "unauthorized"
  if (/timed out|timeout|aborted/i.test(message)) return "timeout"
  if (/network request failed|failed to fetch|network error|unreachable|ENOTFOUND|ECONN|EHOSTUNREACH|ENETUNREACH|offline/i.test(message)) return "unreachable"
  if (Number.isFinite(status) && status >= 500) return "server-error"
  return "unknown"
}

// EN: Keep separate translation keys for loading and sending so the UI can explain which action failed.
// RU: Ключи переводов для загрузки и отправки раздельные, чтобы интерфейс пояснял, какое действие не удалось.
export function failureMessageKey(kind: FailureKind, scope: "load" | "send"): string {
  return `errors.${scope}.${kind}`
}
