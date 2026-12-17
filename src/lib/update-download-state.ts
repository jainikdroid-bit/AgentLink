// EN: Pure state formatting and progress helpers for the minimizable APK updater overlay.
// RU: Чистая логика форматирования прогресса и состояний для сворачиваемого окна обновления.

export type UpdateDownloadStatus =
  | "idle"
  | "downloading"
  | "verifying"
  | "ready"
  | "interrupted"
  | "error"

export function updateProgressPercent(received: number, total: number): number | null {
  if (!Number.isFinite(received) || !Number.isFinite(total) || total <= 0) return null
  return Math.min(100, Math.max(0, Math.floor((received / total) * 100)))
}

export function formatApkMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0.0 MiB"
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

// EN: Classify native rejection codes so transient network drops offer Resume cleanly.
// RU: Различаем сетевой обрыв (докачка возможна) от отмены или иной ошибки загрузки.
export function classifyApkDownloadError(error: unknown): "cancelled" | "interrupted" | "error" {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined
  if (code === "cancelled") return "cancelled"
  if (code === "download_interrupted") return "interrupted"
  return "error"
}
