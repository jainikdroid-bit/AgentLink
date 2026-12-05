import type { Lang } from "../i18n"
import type { ApiRequestOptions } from "../../shared/ipc-types"

export type PcStartMode = "auto" | "ask" | "always" | "manual"
export type ModelSelection = { providerID: string; modelID: string }

export interface PcIdlePolicy {
  idleMinutes: number | null
  activePolicyKnown: boolean
  activeIdleMinutes: number | null
}
export interface PcModelStatus extends Partial<PcIdlePolicy> {
  available: boolean
  startupConfigured?: boolean
  starting?: boolean
  models?: { id: string; state: string }[]
}
export interface PcHardware {
  at: number
  platform: string
  cpu: { model: string | null; logicalCores: number; percent: number | null }
  memory: { totalBytes: number; availableBytes: number }
  storage: { totalBytes: number; availableBytes: number } | null
  gpu: { name: string; percent: number | null; memoryUsedMiB: number | null; memoryTotalMiB: number | null; temperatureC: number | null }[] | null
}

const modeKey = "agentlink.pc-local-model-start"
export function getPcStartMode(): PcStartMode {
  try {
    const value = localStorage.getItem(modeKey)
    if (value === "auto" || value === "ask" || value === "always" || value === "manual") return value
  } catch { /* settings storage unavailable */ }
  return "ask"
}
export function setPcStartMode(mode: PcStartMode): boolean {
  try { localStorage.setItem(modeKey, mode); return true } catch { return false }
}
export function isLlamaModel(model: ModelSelection | null | undefined): model is ModelSelection {
  return typeof model?.providerID === "string" && model.providerID.toLowerCase() === "llama.cpp" && !!model.modelID
}

const en = {
  title: "PC resources",
  subtitle: "Live host activity and llama.cpp settings",
  hostOffline: "The PC launcher is offline.",
  loadUnavailable: "PC load is unavailable on this launcher.",
  updateLauncher: "Launcher 16 or newer is required for these controls.",
  runtimeStatus: "Local model server",
  statusReady: "Ready",
  statusStarting: "Starting…",
  statusStopped: "Stopped",
  statusUnknown: "Status unavailable",
  configured: "On-demand startup configured",
  notConfigured: "On-demand startup is not configured on the PC.",
  notConfiguredHelp: "The owner must add an llm-runtime.json profile to the PC launcher first.",
  startPolicy: "Start when sending to llama.cpp",
  startAuto: "Automatically on demand",
  startAsk: "Ask before starting",
  startAlways: "Always prepare the selected model",
  startManual: "Start manually",
  startNote: "Always prepares the local server when you open or return to its chat. Model weights can still sleep. Other providers are unaffected.",
  idleTitle: "Release model memory when idle",
  idleSave: "Save",
  idleSaving: "Saving…",
  idleKeep: "Keep in memory",
  idleMinutes: "After minutes of inactivity",
  idleNext: "The new setting takes effect on the next launcher-managed model server start.",
  idleActive: "Active policy",
  idleUnknown: "Active policy unknown (server may have been started outside AgentLink).",
  idleExplain: "llama.cpp releases model memory only while idle. The next request wakes it again.",
  idleInvalid: "Enter a whole number from 1 to 1440 minutes.",
  saved: "Saved",
  saveFailed: "Could not save setting.",
  cpu: "Processor",
  memory: "Memory",
  storage: "Storage",
  gpu: "Graphics",
  unavailable: "Unavailable",
  cancel: "Cancel",
  start: "Start",
  confirmStart: "Start llama.cpp on the PC to send this message?",
  manualStartRequired: "Start llama.cpp manually or change its launch mode in PC resources. The message was not sent.",
  preparing: "Preparing llama.cpp on the PC…",
  sessionChanged: "The chat changed during startup. The message was not sent.",
  genericStartError: "Could not prepare the local model.",
  modelLoaded: "Loaded",
  modelUnloaded: "Not loaded",
  modelLoading: "Loading",
  modelSleeping: "Sleeping",
} as const

const ru: Record<keyof typeof en, string> = {
  title: "Нагрузка ПК",
  subtitle: "Ресурсы компьютера и настройки llama.cpp",
  hostOffline: "Нет связи с лаунчером ПК.",
  loadUnavailable: "Этот лаунчер не отдаёт данные о нагрузке.",
  updateLauncher: "Для этих настроек нужен лаунчер v16 или новее.",
  runtimeStatus: "Локальный сервер моделей",
  statusReady: "Готов",
  statusStarting: "Запускается…",
  statusStopped: "Остановлен",
  statusUnknown: "Статус недоступен",
  configured: "Запуск по запросу настроен",
  notConfigured: "Запуск по запросу не настроен на ПК.",
  notConfiguredHelp: "Сначала добавь профиль llama.cpp в настройки лаунчера на ПК.",
  startPolicy: "Запуск при отправке запроса к llama.cpp",
  startAuto: "Автоматически по запросу",
  startAsk: "Спрашивать перед запуском",
  startAlways: "Всегда подготавливать выбранную модель",
  startManual: "Запускать вручную",
  startNote: "В режиме «Всегда» локальный сервер готовится при открытии чата или возврате к нему. Модель всё равно может засыпать. Другие провайдеры не затрагиваются.",
  idleTitle: "Освобождать память модели при простое",
  idleSave: "Сохранить",
  idleSaving: "Сохраняю…",
  idleKeep: "Оставлять в памяти",
  idleMinutes: "Через сколько минут простоя",
  idleNext: "Новое значение применится при следующем запуске сервера моделей из AgentLink.",
  idleActive: "Активная настройка",
  idleUnknown: "Активная настройка неизвестна: сервер мог быть запущен вне AgentLink.",
  idleExplain: "llama.cpp освобождает память только в простое. Следующий запрос снова загрузит модель.",
  idleInvalid: "Укажи целое число от 1 до 1440 минут.",
  saved: "Сохранено",
  saveFailed: "Не удалось сохранить настройку.",
  cpu: "Процессор",
  memory: "Оперативная память",
  storage: "Диск",
  gpu: "Видеокарта",
  unavailable: "Нет данных",
  cancel: "Отмена",
  start: "Запустить",
  confirmStart: "Запустить llama.cpp на ПК для этого сообщения?",
  manualStartRequired: "Запусти llama.cpp вручную или измени режим на вкладке «Нагрузка ПК». Сообщение не отправлено.",
  preparing: "Подготавливаю llama.cpp на ПК…",
  sessionChanged: "Чат сменился во время запуска. Сообщение не отправлено.",
  genericStartError: "Не удалось подготовить локальную модель.",
  modelLoaded: "Загружена",
  modelUnloaded: "Не загружена",
  modelLoading: "Загружается",
  modelSleeping: "Спит",
}

type PcKey = keyof typeof en
export const pcText = (lang: Lang, key: PcKey): string => (lang === "ru" ? ru : en)[key]

export class PcRuntimeError extends Error {
  constructor(public readonly status: number, message?: string) {
    super(message || "HTTP " + status)
    this.name = "PcRuntimeError"
  }
}

async function fromLauncher<T>(path: string, opts: Pick<ApiRequestOptions, "method" | "body" | "timeoutMs"> = {}): Promise<T> {
  const result = await window.agentLink.api<T & { ok?: boolean; error?: string }>({
    target: "launcher", path, timeoutMs: 6500, ...opts,
  })
  if (!result.ok || !result.data || result.data.ok === false) {
    throw new PcRuntimeError(result.status, result.data?.error || result.error)
  }
  return result.data
}

export const readPcHardware = () => fromLauncher<PcHardware>("/hardware")
export const readPcModelStatus = () => fromLauncher<PcModelStatus>("/llm")
export const writePcIdlePolicy = (idleMinutes: number | null) =>
  fromLauncher<PcIdlePolicy>("/llm/policy", { method: "POST", body: { idleMinutes } })
export const ensurePcModel = (model: string) =>
  fromLauncher<{ started: boolean }>("/llm/ensure", { method: "POST", body: { model }, timeoutMs: 60_000 })

export function describePcError(lang: Lang, error: unknown): string {
  if (error instanceof PcRuntimeError && (error.status === 404 || error.status === 503)) return pcText(lang, "updateLauncher")
  if (error instanceof Error && error.message === "local model startup is not configured on this computer") {
    return pcText(lang, "notConfiguredHelp")
  }
  return pcText(lang, "genericStartError") + (error instanceof PcRuntimeError && error.message ? " " + error.message : "")
}

export class PcStartCancelled extends Error {}

export async function preparePcModel(model: ModelSelection, lang: Lang): Promise<void> {
  if (!isLlamaModel(model)) return
  const mode = getPcStartMode()
  const status = await readPcModelStatus().catch(() => undefined)
  if (status?.available && status.models?.some(({ id }) => id === model.modelID)) return
  if (mode === "manual") throw new Error(pcText(lang, "manualStartRequired"))
  if (status?.startupConfigured === false && !status.available) throw new Error(pcText(lang, "notConfiguredHelp"))
  if (mode === "ask" && !window.confirm(pcText(lang, "confirmStart"))) throw new PcStartCancelled()
  try {
    await ensurePcModel(model.modelID)
  } catch (err) {
    throw new Error(describePcError(lang, err))
  }
}
