// EN: Separate reachability, authentication and service health so a generic mobile network error has an actionable explanation.
// RU: Разделяем доступность, авторизацию и состояние сервиса, чтобы за общей сетевой ошибкой было понятно, что проверить.
import { Platform, Share } from "react-native"
import * as Clipboard from "expo-clipboard"
import * as Device from "expo-device"
import appJson from "../../app.json"
import { log } from "./logbuffer"
import { type Classification, type ProbeAttempt, type ParsedUrl, parseUrl, classify } from "./diagnostics-classify"
import { formatReport } from "./diagnostics-share"
import { routeUrl } from "./tailnet"

export type { Classification, ProbeAttempt } from "./diagnostics-classify"

const PROBE_TIMEOUT_MS = 8_000
// EN: The public check measures internet reachability separately. Never pass the server's credentials to it.
// RU: Общедоступный адрес проверяет интернет отдельно. Никогда не передаём ему учётные данные сервера.
const INTERNET_CHECK_URL = "https://www.gstatic.com/generate_204"

// EN: This is the internal report. External recipients must get the allowlisted formatter output, not this object.
// RU: Это внутренний отчёт. За пределы приложения передаём только разрешённые поля, а не весь объект.
export interface DiagnosticReport {
  classification: Classification
  summary: string
  url: string
  scheme?: string
  host?: string
  port?: string
  isHostname: boolean
  attempts: ProbeAttempt[]
  device: {
    platform: string
    osVersion: string
    model: string
    appVersion: string
  }
  timestamp: string
}

// EN: The health probe needs a successful HTTP status. The root probe may count any HTTP response as evidence of reachability, not of authorization.
// RU: Проверка состояния требует успешного HTTP-статуса. Для корневого адреса любой HTTP-ответ может подтвердить доступность, но не авторизацию.
async function timedFetch(name: string, target: string, init?: RequestInit, opts?: { requireOk?: boolean }): Promise<ProbeAttempt> {
  const requireOk = opts?.requireOk ?? true
  const start = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
  try {
    const res = await fetch(await routeUrl(target), { ...init, signal: controller.signal })
    return { name, target, ok: requireOk ? res.ok : true, status: res.status, durationMs: Date.now() - start }
  } catch (error: unknown) {
    const err = error as { name?: string; message?: string; cause?: unknown }
    const aborted = err?.name === "AbortError"
    return {
      name,
      target,
      ok: false,
      durationMs: Date.now() - start,
      error: aborted ? `timeout after ${PROBE_TIMEOUT_MS}ms` : err?.message || String(error),
      errorCause: err?.cause != null ? String((err.cause as { message?: string })?.message ?? err.cause) : undefined,
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function probeConnection(url: string, auth?: { username: string; password: string }): Promise<DiagnosticReport> {
  const parsed = parseUrl(url)
  log.info("diag", "probe start", parsed.valid ? "valid URL" : "invalid URL")

  const headers: Record<string, string> = {}
  if (auth) headers["Authorization"] = `Basic ${btoa(`${auth.username}:${auth.password}`)}`

  let health: ProbeAttempt
  let root: ProbeAttempt
  let internet: ProbeAttempt

  if (parsed.valid) {
    const base = `${parsed.scheme}://${parsed.host}:${parsed.port}`
    ;[health, root, internet] = await Promise.all([
      timedFetch("health", `${base}/global/health`, { headers }),
      timedFetch("server-root", `${base}/`, { headers }, { requireOk: false }),
      timedFetch("internet", INTERNET_CHECK_URL),
    ])
  } else {
    const skipped: ProbeAttempt = { name: "health", target: url, ok: false, durationMs: 0, error: "skipped: malformed url" }
    health = skipped
    root = { ...skipped, name: "server-root" }
    internet = await timedFetch("internet", INTERNET_CHECK_URL)
  }

  const { classification, summary } = classify(parsed, health, internet, root)

  const report: DiagnosticReport = {
    classification,
    summary,
    url,
    scheme: parsed.scheme,
    host: parsed.host,
    port: parsed.port,
    isHostname: parsed.isHostname,
    attempts: [health, root, internet],
    device: {
      platform: Platform.OS,
      osVersion: String(Platform.Version),
      model: Device.modelName || "unknown",
      appVersion: (appJson as { expo?: { version?: string } }).expo?.version || "unknown",
    },
    timestamp: new Date().toISOString(),
  }

  // EN: The UI summary may include a private server address; log only the fixed result category.
  // RU: Подсказка на экране может содержать частный адрес сервера. В журнал пишем только категорию результата.
  log.info("diag", "probe result", classification)
  return report
}

// EN: Represent a runtime failure with the same report type as a connection failure. The UI can use the same sharing flow without exporting the error or stack.
// RU: Представляем сбой выполнения тем же типом отчёта, что и сбой подключения. Интерфейс использует то же меню отправки, не раскрывая ошибку или стек.
export function buildCrashReport(error: unknown, source: "react-boundary" | "global" = "global"): DiagnosticReport {
  const err = error instanceof Error ? error : new Error(typeof error === "string" ? error : JSON.stringify(error))
  const stackHead = (err.stack ?? "").split("\n").slice(0, 3).join(" | ")
  const attempt: ProbeAttempt = {
    name: source === "react-boundary" ? "react-render" : "runtime",
    target: "app",
    ok: false,
    durationMs: 0,
    error: err.message,
    errorCause: stackHead || undefined,
  }
  return {
    classification: "unknown",
    summary: `App crashed (${source}): ${err.message}`,
    url: "",
    isHostname: false,
    attempts: [attempt],
    device: {
      platform: Platform.OS,
      osVersion: String(Platform.Version),
      model: Device.modelName || "unknown",
      appVersion: (appJson as { expo?: { version?: string } }).expo?.version || "unknown",
    },
    timestamp: new Date().toISOString(),
  }
}

// EN: Copy the filtered report and open the system share sheet. The user
// chooses the recipient; this function sends nothing automatically.
// RU: Копируем отчёт без личных данных и открываем системное меню отправки.
// Получателя выбирает пользователь: автоматически ничего не отправляем.
export async function shareReport(report: DiagnosticReport): Promise<void> {
  const text = formatReport(report)
  try {
    await Clipboard.setStringAsync(text)
  } catch {
    // EN: Clipboard access is optional and must not prevent the share sheet from opening.
    // RU: Доступ к буферу обмена необязателен: его сбой не должен мешать открыть меню отправки.
  }
  try {
    await Share.share({ title: "OpenCode connection diagnostic", message: text })
  } catch {
    log.warn("diag", "share failed")
  }
}
