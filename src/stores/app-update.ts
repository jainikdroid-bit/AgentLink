import { create } from "zustand"
import { Alert, Linking } from "react-native"
import i18n from "../lib/i18n/config"
import {
  cancelDownload,
  canInstallApps,
  deviceAbis,
  downloadVerifiedApk,
  getApkDownloadState,
  installAppUpdate,
  installerAvailable,
  openInstallSettings,
  subscribeApkDownloadProgress,
  type DownloadProgress,
} from "../lib/termux-installer"
import { classifyApkDownloadError, type UpdateDownloadStatus } from "../lib/update-download-state"
import { selectUpdateApk, type AvailableUpdate, type UpdateApk } from "../lib/update-check-policy"

// EN: Shared store so any screen's Update button opens, tracks, resumes, or expands the same download.
// RU: Общее хранилище обновления: любая кнопка «Обновить» открывает, докачивает или разворачивает ту же загрузку.
interface AppUpdateState {
  status: UpdateDownloadStatus
  update: AvailableUpdate | null
  apk: UpdateApk | null
  received: number
  total: number
  minimized: boolean
  filePath: string | null
  errorMessage: string | null
  startOrExpandUpdate: (update: AvailableUpdate) => Promise<void>
  resumeUpdate: () => Promise<void>
  minimize: () => void
  expand: () => void
  cancelUpdate: () => Promise<void>
  installReadyUpdate: () => Promise<void>
  dismiss: () => void
}

let activeRun = false

async function runDownload(apk: UpdateApk, update: AvailableUpdate): Promise<void> {
  if (activeRun) return
  activeRun = true
  useAppUpdateStore.setState({
    status: "downloading",
    update,
    apk,
    errorMessage: null,
    filePath: null,
  })
  const sub = subscribeApkDownloadProgress((p: DownloadProgress) => {
    const phase = p.phase === "verifying" ? "verifying" : p.phase === "ready" ? "ready" : p.phase === "interrupted" ? "interrupted" : "downloading"
    useAppUpdateStore.setState((prev) => ({
      status: prev.status === "idle" ? "idle" : phase,
      received: p.received,
      total: p.total > 0 ? p.total : prev.total,
    }))
  })
  try {
    const path = await downloadVerifiedApk(apk.url, apk.sha256, apk.name)
    useAppUpdateStore.setState({ status: "ready", filePath: path, errorMessage: null })
    // EN: Hand straight to Android's package installer when verified; keep the Ready card if declined/delayed.
    // RU: После проверки SHA-256 сразу открываем установщик Android; если отложено — остаётся кнопка «Установить».
    await installAppUpdate(path).catch(() => false)
  } catch (err) {
    const kind = classifyApkDownloadError(err)
    if (kind === "cancelled") {
      useAppUpdateStore.setState({ status: "idle", received: 0, total: 0, minimized: false, filePath: null, errorMessage: null })
    } else if (kind === "interrupted") {
      const state = await getApkDownloadState(apk.name).catch(() => ({ partialBytes: 0, completedPath: null, busy: false }))
      useAppUpdateStore.setState((prev) => ({
        status: "interrupted",
        received: state.partialBytes > 0 ? state.partialBytes : prev.received,
        errorMessage: null,
      }))
    } else {
      useAppUpdateStore.setState({
        status: "error",
        errorMessage: err instanceof Error ? err.message : String(err),
      })
    }
  } finally {
    sub.remove()
    activeRun = false
  }
}

export const useAppUpdateStore = create<AppUpdateState>((set, get) => ({
  status: "idle",
  update: null,
  apk: null,
  received: 0,
  total: 0,
  minimized: false,
  filePath: null,
  errorMessage: null,

  minimize: () => set({ minimized: true }),
  expand: () => set({ minimized: false }),
  dismiss: () => set({ status: "idle", minimized: false, errorMessage: null }),

  cancelUpdate: async () => {
    await cancelDownload().catch(() => false)
    activeRun = false
    set({ status: "idle", received: 0, total: 0, minimized: false, filePath: null, errorMessage: null })
  },

  installReadyUpdate: async () => {
    const { filePath } = get()
    if (!filePath) return
    try {
      const ok = await installAppUpdate(filePath)
      if (!ok) Alert.alert(i18n.t("update.failed"))
    } catch (err) {
      Alert.alert(i18n.t("update.failed"), err instanceof Error ? err.message : String(err))
    }
  },

  resumeUpdate: async () => {
    const { apk, update } = get()
    if (!apk || !update) return
    set({ minimized: false })
    await runDownload(apk, update)
  },

  startOrExpandUpdate: async (update: AvailableUpdate) => {
    const current = get()
    // EN: If the same version is already active or ready, reveal its progress window instead of doing nothing.
    // RU: Если эта же версия уже качается или готова — разворачиваем окно вместо молчаливого игнора.
    if (
      current.update?.version === update.version &&
      (current.status === "downloading" || current.status === "verifying" || current.status === "ready")
    ) {
      set({ minimized: false })
      if (current.status === "ready" && current.filePath) {
        await installAppUpdate(current.filePath).catch(() => false)
      }
      return
    }
    if (activeRun) {
      set({ minimized: false })
      return
    }
    try {
      const apk = installerAvailable ? selectUpdateApk(update, await deviceAbis()) : undefined
      if (!apk) {
        const targetUrl = update.url || "https://github.com/jainikdroid-bit/AgentLink/releases/latest"
        await Linking.openURL(targetUrl)
        return
      }
      if (!(await canInstallApps())) {
        Alert.alert(i18n.t("update.permission"), i18n.t("update.retry"), [
          { text: i18n.t("common.cancel"), style: "cancel" },
          {
            text: i18n.t("update.settings"),
            onPress: () => {
              void openInstallSettings().catch(() => Alert.alert(i18n.t("update.failed")))
            },
          },
        ])
        return
      }
      const existing = await getApkDownloadState(apk.name).catch(() => ({ partialBytes: 0, completedPath: null, busy: false }))
      set({
        update,
        apk,
        received: existing.partialBytes,
        total: 0,
        minimized: false,
        filePath: null,
        errorMessage: null,
      })
      await runDownload(apk, update)
    } catch (err) {
      Alert.alert(i18n.t("update.failed"), err instanceof Error ? err.message : undefined)
    }
  },
}))

export function isUpdateDownloadActive(): boolean {
  return activeRun
}
