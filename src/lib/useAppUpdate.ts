import AsyncStorage from "@react-native-async-storage/async-storage"
import { canInstallApps, deviceAbis, downloadVerifiedApk, installAppUpdate, installerAvailable } from "./termux-installer"
import { runAutoUpdate, type AvailableUpdate, type UpdateStorage } from "./update-check-policy"
import { isUpdateDownloadActive, useAppUpdateStore } from "../stores/app-update"

let autoUpdateRunning = false
let fallbackAttempt: string | null = null

const attemptStorage: UpdateStorage = {
  getItem: async (key) => {
    try {
      const value = await AsyncStorage.getItem(key)
      return value ?? fallbackAttempt
    } catch {
      return fallbackAttempt
    }
  },
  setItem: async (key, value) => {
    fallbackAttempt = value
    try {
      await AsyncStorage.setItem(key, value)
    } catch {
      // Keep the in-memory fallback for this session even if AsyncStorage fails.
    }
  },
}

export async function tryAutomaticUpdate(update: AvailableUpdate, canInstallNow: () => boolean) {
  if (!installerAvailable || autoUpdateRunning || isUpdateDownloadActive() || !canInstallNow()) return
  autoUpdateRunning = true
  try {
    await runAutoUpdate({
      storage: attemptStorage,
      update,
      canInstallNow,
      canInstallApps,
      deviceAbis,
      downloadApk: (apk) => downloadVerifiedApk(apk.url, apk.sha256, apk.name),
      installApk: installAppUpdate,
    })
  } finally {
    autoUpdateRunning = false
  }
}

// EN: Expose unified update controls so Banner and Settings both open the resumable progress overlay.
// RU: Единый хук для баннера и Настроек: всегда открывает окно прогресса и докачки.
export function useAppUpdate() {
  const status = useAppUpdateStore((s) => s.status)
  const startOrExpandUpdate = useAppUpdateStore((s) => s.startOrExpandUpdate)
  const busy = status === "downloading" || status === "verifying"
  return {
    openUpdate: (update: AvailableUpdate) => startOrExpandUpdate(update),
    busy,
  }
}
