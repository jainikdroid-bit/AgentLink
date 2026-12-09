import type { Classification, ProbeAttempt } from "./diagnostics-classify.ts"

// EN: Explicit allowlists keep future or unexpected names from becoming public output without review.
// RU: Явные списки разрешённых значений не дают новым или неожиданным именам попасть в отчёт без проверки.
const results = new Set<string>([
  "ok", "malformed-url", "no-internet", "server-unreachable", "auth-failed",
  "health-failed", "tls-error", "timeout", "unknown",
] satisfies Classification[])
const probes = new Set(["health", "server-root", "internet", "react-render", "runtime"])

interface ShareableDiagnostic {
  classification: Classification
  scheme?: string
  attempts: readonly Pick<ProbeAttempt, "name" | "ok" | "status" | "durationMs">[]
  device: { appVersion: string }
}

// EN: Clipboard and sharing hand data to other apps. Include only explicitly
// permitted fields; arbitrary errors and logs are never copied.
// RU: Буфер обмена и меню отправки передают данные за пределы приложения.
// Включаем только разрешённые поля, без исходных ошибок и журналов.
export function formatReport(report: ShareableDiagnostic): string {
  const result = results.has(report.classification) ? report.classification : "unknown"
  const lines = ["=== AgentLink - Connection Diagnostic ===", "Result: " + result.toUpperCase()]
  if (report.scheme === "https" || report.scheme === "http") lines.push("Transport: " + report.scheme.toUpperCase())
  if (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(report.device.appVersion)) lines.push("App: " + report.device.appVersion)
  lines.push("", "Probes:")
  for (const attempt of report.attempts) {
    if (!probes.has(attempt.name)) continue
    const status = attempt.status
    const duration = attempt.durationMs
    // EN: Structured input can still be malformed at runtime; only print values of the expected type and range.
    // RU: Даже структурированные данные могут оказаться некорректными. Выводим только значения ожидаемого типа и диапазона.
    const statusLabel = typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599 ? " HTTP " + status : ""
    const durationLabel = Number.isSafeInteger(duration) && duration >= 0 ? " (" + duration + "ms)" : ""
    lines.push("  " + attempt.name + ": " + (attempt.ok === true ? "OK" : "FAIL") + statusLabel + durationLabel)
  }
  return lines.join("\n")
}
