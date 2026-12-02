import { useRef, useState } from "react"
import { Alert, Linking } from "react-native"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { useTranslation } from "react-i18next"
import { canInstallApps, deviceAbis, downloadVerifiedApk, installAppUpdate, installerAvailable, openInstallSettings } from "./termux-installer"
import { runAutoUpdate, selectUpdateApk, type AvailableUpdate, type UpdateStorage } from "./update-check-policy"

let updateInProgress = false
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
  if (!installerAvailable || updateInProgress || !canInstallNow()) return
  updateInProgress = true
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
    updateInProgress = false
  }
}

export function useAppUpdate() {
  const { t } = useTranslation()
  const active = useRef(false)
  const [busy, setBusy] = useState(false)
  async function openUpdate(update: AvailableUpdate) {
    if (active.current || updateInProgress) return
    active.current = true
    updateInProgress = true
    setBusy(true)
    try {
      const apk = installerAvailable ? selectUpdateApk(update, await deviceAbis()) : undefined
      if (!apk) {
        await Linking.openURL("https://github.com/jainikdroid-bit/AgentLink/releases/latest")
        return
      }
      if (!(await canInstallApps())) {
        Alert.alert(t("update.permission"), t("update.retry"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("update.settings"), onPress: () => { void openInstallSettings().catch(() => Alert.alert(t("update.failed"))) } },
        ])
        return
      }
      const path = await downloadVerifiedApk(apk.url, apk.sha256, apk.name)
      if (!(await installAppUpdate(path))) throw new Error("Android installer unavailable")
    } catch {
      Alert.alert(t("update.failed"))
    } finally {
      active.current = false
      updateInProgress = false
      setBusy(false)
    }
  }
  return { openUpdate, busy }
}
