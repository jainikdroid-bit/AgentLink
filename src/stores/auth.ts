// EN: Manage the local app lock and optional per-message confirmation. This is separate from authentication to a remote OpenCode server.
// RU: Управляем локальной блокировкой и необязательным подтверждением отправки. Это не авторизация на удалённом сервере OpenCode.
import { create } from "zustand"
import * as LocalAuthentication from "expo-local-authentication"
import * as SecureStore from "expo-secure-store"
import { DEFAULT_AUTH_SETTINGS, localAuthAction, readAuthSettings, type AuthSettings } from "../lib/local-auth-policy"

const AUTH_SETTINGS_KEY = "opencode_auth_settings"

interface AuthState {
  preferencesLoaded: boolean
  isAuthenticated: boolean
  isLoading: boolean
  hasBiometrics: boolean
  biometricType: LocalAuthentication.AuthenticationType | null
  settings: AuthSettings
  error: string | null

  // EN: UI actions can restore saved lock preferences or ask the operating system to verify the user.
  // RU: Интерфейс может восстановить настройки блокировки или запросить проверку пользователя у операционной системы.
  initialize: (retry?: boolean) => Promise<void>
  authenticate: () => Promise<boolean>
  authenticateForMessage: () => Promise<boolean>
  updateSettings: (settings: Partial<AuthSettings>) => Promise<void>
  lock: () => void
}

let lockEpoch = 0

export const useAuth = create<AuthState>((set, get) => ({
  preferencesLoaded: false,
  isAuthenticated: false,
  isLoading: true,
  hasBiometrics: false,
  biometricType: null,
  settings: DEFAULT_AUTH_SETTINGS,
  error: null,

  initialize: async (retry = false) => {
    try {
      set({ isLoading: !retry, error: null, preferencesLoaded: false, isAuthenticated: false })

      // EN: Biometric hardware is usable only when the user has enrolled a biometric method.
      // RU: Биометрия доступна, только если устройство её поддерживает и пользователь настроил способ проверки.
      const hasHardware = await LocalAuthentication.hasHardwareAsync().catch(() => false)
      const isEnrolled = await LocalAuthentication.isEnrolledAsync().catch(() => false)
      const hasBiometrics = hasHardware && isEnrolled

      let biometricType: LocalAuthentication.AuthenticationType | null = null
      if (hasBiometrics) {
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync().catch(() => [])
        biometricType = types[0] || null
      }

      // EN: Keep the lock preferences in operating-system protected storage.
      // RU: Храним настройки блокировки в защищённом хранилище операционной системы.
      const stored = await SecureStore.getItemAsync(AUTH_SETTINGS_KEY)
      const settings = readAuthSettings(stored)

      // EN: When the app lock is off, opening the app does not need an OS authentication prompt.
      // RU: Если блокировка отключена, при открытии приложения системное подтверждение не требуется.
      const isAuthenticated = !settings.requireBiometric

      set({
        preferencesLoaded: true,
        hasBiometrics,
        biometricType,
        settings,
        isAuthenticated,
        isLoading: false,
      })
    } catch (error) {
      set({
        preferencesLoaded: false,
        error: "Failed to initialize authentication",
        isLoading: false,
        isAuthenticated: false,
      })
    }
  },

  authenticate: async () => {
    if (!get().preferencesLoaded && !get().isLoading) await get().initialize(true)
    const { preferencesLoaded, settings, isAuthenticated } = get()
    const action = localAuthAction(preferencesLoaded ? settings : null, isAuthenticated, "app")
    if (action !== "prompt") return action === "allow"
    const epoch = lockEpoch

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Authenticate to access OpenCode",
        fallbackLabel: "Use passcode",
        disableDeviceFallback: false,
      })

      // EN: A prompt started before a background lock cannot unlock the new foreground session.
      // RU: Диалог, открытый до блокировки в фоне, не может разблокировать новую сессию приложения.
      if (result.success && epoch === lockEpoch) {
        set({ isAuthenticated: true, error: null })
        return true
      }

      if (epoch === lockEpoch && !result.success) set({ error: result.error || "Authentication failed" })
      return false
    } catch (error) {
      set({ error: "Authentication error" })
      return false
    }
  },

  authenticateForMessage: async () => {
    const { preferencesLoaded, settings, isAuthenticated } = get()
    // EN: The message prompt is subordinate to the app lock. Turning the parent setting off also disables the prompt, even if its preference remains enabled.
    // RU: Подтверждение отправки зависит от общей блокировки. Если общая настройка выключена, запрос не появляется, даже когда его собственная настройка осталась включённой.
    const action = localAuthAction(preferencesLoaded ? settings : null, isAuthenticated, "message")
    if (action !== "prompt") return action === "allow"
    const epoch = lockEpoch

    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: "Authenticate to send message",
        fallbackLabel: "Use passcode",
        disableDeviceFallback: false,
      })

      return result.success && epoch === lockEpoch && get().isAuthenticated
    } catch {
      return false
    }
  },

  updateSettings: async (updates) => {
    if (!get().preferencesLoaded || !get().isAuthenticated) return
    const settings = { ...get().settings, ...updates }
    // EN: Persist the change before showing it as saved in the UI.
    // RU: Сначала сохраняем изменение, затем отражаем его в интерфейсе.
    await SecureStore.setItemAsync(AUTH_SETTINGS_KEY, JSON.stringify(settings))
    set({ settings })
  },

  lock: () => {
    lockEpoch += 1
    set({ isAuthenticated: false })
  },
}))
