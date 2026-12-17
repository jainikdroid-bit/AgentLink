import type { Classification } from "./diagnostics-classify.ts"

// EN: Map connection diagnostics to localized beginner-friendly guidance keys.
// RU: Преобразует диагноз сбоя подключения в локализованные ключи понятных подсказок.
export type FailureAdviceKey =
  | "authFailed"
  | "timeout"
  | "unreachable"
  | "noInternet"
  | "tlsError"
  | "healthFailed"
  | "malformedUrl"
  | "unknown"

const CLASSIFICATION_TO_KEY: Record<Classification, FailureAdviceKey> = {
  "ok": "unknown",
  "auth-failed": "authFailed",
  "timeout": "timeout",
  "server-unreachable": "unreachable",
  "no-internet": "noInternet",
  "tls-error": "tlsError",
  "health-failed": "healthFailed",
  "malformed-url": "malformedUrl",
  "unknown": "unknown",
}

export function connectionFailureAdviceKey(classification: Classification): FailureAdviceKey {
  return CLASSIFICATION_TO_KEY[classification] ?? "unknown"
}
