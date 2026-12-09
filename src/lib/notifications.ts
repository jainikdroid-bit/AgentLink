import * as Notifications from "expo-notifications"
import i18n from "./i18n/config"
import { ACTION_ALLOW, ACTION_DENY, PERMISSION_CATEGORY_ID, replyFromAction, type PermissionReply } from "./permission-reply"
import * as Device from "expo-device"
import { Platform, AppState } from "react-native"
import { useConnections } from "../stores/connections"
import { useAuth } from "../stores/auth"
import { notificationDetailsAllowed, privateNotificationFields } from "./notification-privacy"

// ---------------------------------------------------------------------------
// Categories — every notification belongs to exactly one
// ---------------------------------------------------------------------------

export const categories = ["permissions", "questions", "completed", "errors", "connection"] as const
export type Category = (typeof categories)[number]

// Per-category metadata used by both the notification module and the settings UI.
// label/description are i18next keys (not display strings) — this module loads
// before i18next is guaranteed to be ready, so callers (e.g. settings.tsx) resolve
// them with t() at render time instead of reading literal text here.
export const categoryMeta: Record<Category, { labelKey: string; descriptionKey: string; icon: string }> = {
  permissions: {
    labelKey: "notifications.categories.permissions.label",
    descriptionKey: "notifications.categories.permissions.description",
    icon: "shield-checkmark",
  },
  questions: {
    labelKey: "notifications.categories.questions.label",
    descriptionKey: "notifications.categories.questions.description",
    icon: "help-circle",
  },
  completed: {
    labelKey: "notifications.categories.completed.label",
    descriptionKey: "notifications.categories.completed.description",
    icon: "checkmark-circle",
  },
  errors: {
    labelKey: "notifications.categories.errors.label",
    descriptionKey: "notifications.categories.errors.description",
    icon: "alert-circle",
  },
  connection: {
    labelKey: "notifications.categories.connection.label",
    descriptionKey: "notifications.categories.connection.description",
    icon: "wifi",
  },
}

// Default state — permissions and questions on (they block work), the rest off
export const defaultPreferences: Record<Category, boolean> = {
  permissions: true,
  questions: true,
  completed: false,
  errors: true,
  connection: true,
}

// ---------------------------------------------------------------------------
// Notification payload — what callers pass in
// ---------------------------------------------------------------------------

export interface Payload {
  category: Category
  title: string
  body: string
  sessionId: string
  /** set for permission requests: adds Allow / Deny buttons to the notification */
  requestId?: string
  dedupeKey?: string
  dedupeCooldownMs?: number
}

// Data embedded in the notification for tap handling
interface NotificationData {
  category: Category
  sessionId: string
  requestId?: string
  eventId?: string
  connectionId?: string
  privateNotice?: true
}

// ---------------------------------------------------------------------------
// Preferences accessor — injected to avoid circular imports with the store
// ---------------------------------------------------------------------------

type PreferencesAccessor = () => Record<Category, boolean>

let preferences: PreferencesAccessor = () => defaultPreferences
const dedupeSentAt = new Map<string, number>()

export function configure(accessor: PreferencesAccessor) {
  preferences = accessor
}

// ---------------------------------------------------------------------------
// Setup & permissions
// ---------------------------------------------------------------------------

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

export async function setup(): Promise<boolean> {
  if (!Device.isDevice) return false

  const { status: existing } = await Notifications.getPermissionsAsync()
  if (existing === "granted") {
    await ensureChannel()
    return true
  }

  const { status } = await Notifications.requestPermissionsAsync()
  if (status !== "granted") return false

  await ensureChannel()
  return true
}

/** Native FCM token for a self-hosted sender on the paired computer. */
export async function getAndroidPushToken(): Promise<string> {
  if (Platform.OS !== "android" || !(await setup())) throw new Error("notifications unavailable")
  const token = await Notifications.getDevicePushTokenAsync()
  if (typeof token.data !== "string" || !token.data) throw new Error("FCM token unavailable")
  return token.data
}

export async function granted(): Promise<boolean> {
  const { status } = await Notifications.getPermissionsAsync()
  return status === "granted"
}

async function ensureActionCategory() {
  await Notifications.setNotificationCategoryAsync(PERMISSION_CATEGORY_ID, [
    { identifier: ACTION_DENY, buttonTitle: i18n.t("chat.permissionPrompt.deny"), options: { opensAppToForeground: false, isDestructive: true } },
    { identifier: ACTION_ALLOW, buttonTitle: i18n.t("chat.permissionPrompt.allow"), options: { opensAppToForeground: false } },
  ]).catch(() => {})
}

async function ensureChannel() {
  await ensureActionCategory()
  if (Platform.OS !== "android") return
  await Notifications.setNotificationChannelAsync("prompts", {
    name: "Session Prompts & Updates",
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 250, 250],
    sound: "default",
  })
}

// ---------------------------------------------------------------------------
// Send — single entry point, decides whether to fire
// ---------------------------------------------------------------------------

export async function send(payload: Payload) {
  const host=useConnections.getState().activeConnection
  const prefs = preferences()
  if (!prefs[payload.category]) return
  if (AppState.currentState === "active") return
  if (!(await granted())) return
  if(useConnections.getState().activeConnection?.id!==host?.id || useConnections.getState().activeConnection?.url!==host?.url)return

  if (payload.dedupeKey) {
    const now = Date.now()
    const lastSent = dedupeSentAt.get(payload.dedupeKey) || 0
    const cooldown = payload.dedupeCooldownMs ?? 30_000
    if (now - lastSent < cooldown) return
    dedupeSentAt.set(payload.dedupeKey, now)
  }

  const detailed = notificationDetailsAllowed(useAuth.getState())
  const fields = detailed
    ? {
        title: payload.title,
        body: payload.body,
        data: {
          category: payload.category,
          sessionId: payload.sessionId,
          connectionId: host?.id,
          ...(payload.requestId ? { requestId: payload.requestId } : {}),
        },
        ...(payload.requestId ? { categoryIdentifier: PERMISSION_CATEGORY_ID } : {}),
      }
    : privateNotificationFields(payload.category, i18n.t(categoryMeta[payload.category].labelKey))
  await Notifications.scheduleNotificationAsync({
    content: {
      ...fields,
      sound: "default",
      ...(Platform.OS === "android" ? { channelId: "prompts" } : {}),
    },
    trigger: null,
  })
}

// ---------------------------------------------------------------------------
// Tap handler — returns cleanup function
// ---------------------------------------------------------------------------

export function onTap(handler: (data: NotificationData) => void) {
  let active = true
  const handle = (response: Notifications.NotificationResponse) => {
    if (!active) return
    if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return // a button press, handled by onAction
    const raw = response.notification.request.content.data
    const data = raw as unknown as NotificationData | undefined
    if (!data) return
    const sessionId = typeof data.sessionId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(data.sessionId)
    // EN: A generic notice opens the app without exposing a session route to the operating system.
    // RU: Общее уведомление открывает приложение, не передавая системе маршрут конкретной сессии.
    if (data.privateNotice === true && categories.includes(data.category)) {
      void Notifications.clearLastNotificationResponseAsync().catch(() => {})
      handler({ category: data.category, sessionId: "" })
      return
    }
    if (sessionId || data.category === "connection" || typeof data.eventId === "string") {
      void Notifications.clearLastNotificationResponseAsync().catch(() => {})
      const sameHost=!!data.connectionId&&data.connectionId===useConnections.getState().activeConnection?.id
      handler({ ...data, sessionId: sessionId&&sameHost ? data.sessionId : "" })
    }
  }
  const subscription = Notifications.addNotificationResponseReceivedListener(handle)
  const last = Notifications.getLastNotificationResponse()
  if (last) queueMicrotask(() => handle(last))
  return () => {
    active = false
    subscription.remove()
  }
}

/** Allow / Deny pressed on a permission notification (the app stays in the background). */
export function onAction(handler: (reply: PermissionReply, sessionId: string, requestId: string) => void) {
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    // EN: Old notifications can remain visible after the app lock has been enabled.
    // RU: Старые уведомления могут остаться видимыми после включения блокировки приложения.
    if (!notificationDetailsAllowed(useAuth.getState())) return
    const reply = replyFromAction(response.actionIdentifier)
    const data = response.notification.request.content.data as unknown as NotificationData | undefined
    if (reply && data?.sessionId && data.requestId && data.connectionId && data.connectionId === useConnections.getState().activeConnection?.id) handler(reply, data.sessionId, data.requestId)
  })
  return () => subscription.remove()
}
