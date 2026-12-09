import { useTheme, useThemedStyles } from "../src/theme/useTheme"
import { useState } from "react"
import { View, Text, TouchableOpacity, StyleSheet, useColorScheme, ActivityIndicator, Alert } from "react-native"
import { router, useLocalSearchParams } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { useConnections } from "../src/stores/connections"
import { buildPairing } from "../src/lib/pairing"
import { Mascot } from "../src/components/Mascot"
import { useTailnet } from "../src/stores/tailnet"
import { tailnetTarget } from "../src/lib/tailnet-host"
import { setLanRoutes } from "../src/lib/tailnet"

const TAILNET_SIGN_IN_WAIT_MS = 5 * 60_000

// EN: Pairing links may come from any app or page. Preview the destination and wait for confirmation before contacting or saving it.
// RU: Ссылку привязки может открыть любое приложение или страница. Показываем адрес и ждём подтверждения перед подключением или сохранением.
export default function ConnectScreen() {
  const palette = useTheme()
  const styles = useThemedStyles(baseStyles)
  const isDark = useColorScheme() === "dark"
  const { t } = useTranslation()
  const params = useLocalSearchParams<{ url?: string; password?: string; name?: string; launcher?: string; topic?: string; lan?: string }>()
  const { addConnection, testConnection, setActiveConnection } = useConnections()
  const [busy, setBusy] = useState(false)
  const [waitingTailnet, setWaitingTailnet] = useState(false)

  const pairing = buildPairing(params.url, params.password, params.name, params.launcher, params.topic, params.lan)

  const close = () => (router.canGoBack() ? router.back() : router.replace("/"))

  const handleConnect = async () => {
    if (!pairing || busy) return
    setBusy(true)
    // EN: Use a temporary routing slot while testing this pairing. Its cleanup must not remove routes for the saved connection.
    // RU: На время проверки используем отдельный временный маршрут. Его очистка не должна затрагивать сохранённое подключение.
    const remote = /^http:\/\/([^/:?#\s]+)(?::(\d+))?/i.exec(pairing.url)
    if (pairing.lanHost && pairing.password && remote) {
      setLanRoutes(
        [{ remoteHost: remote[1], lanHost: pairing.lanHost, launcherPort: pairing.launcherPort ?? Number(remote[2] || 80) - 1, password: pairing.password }],
        "pairing",
      )
    }
    try {
      await connectPaired()
    } finally {
      setLanRoutes([], "pairing")
    }
  }

  const connectPaired = async () => {
    if (!pairing) return
    const result = await testConnection(
      { id: "", name: pairing.name, type: "local", url: pairing.url },
      "onboarding",
      pairing.password,
    )
    if (!result.ok) {
      setBusy(false)
      if (result.authFailed) {
        Alert.alert(t("status.auth-failed.title"), t("status.auth-failed.body"), [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("guide.title"), onPress: () => router.push("/guide") },
          { text: t("scan.button"), onPress: () => router.replace("/scan") },
        ])
        return
      }
      const tailnet = useTailnet.getState()
      // EN: Offer the built-in Tailscale client only for a tailnet address when that client is available but not ready.
      // RU: Предлагаем встроенный Tailscale только для адреса в tailnet, если встроенный клиент доступен, но ещё не готов.
      if (tailnetTarget(pairing.url) && tailnet.available && !tailnet.status?.ready) {
        Alert.alert(t("connection.pair.failedTitle"), `${pairing.url}\n${t("tailnet.offer")}`, [
          { text: t("common.cancel"), style: "cancel" },
          { text: t("tailnet.useBuiltIn"), onPress: () => void connectThroughTailnet() },
        ])
        return
      }
      Alert.alert(t("connection.pair.failedTitle"), `${pairing.url}\n${result.error ?? ""}`.trim())
      return
    }
    try {
      const details = {
        name: pairing.name,
        type: "local" as const,
        url: pairing.url,
        ...(pairing.password ? { username: "opencode" } : {}),
        api: result.api,
        serverVersion: result.serverVersion,
        launcherPort: pairing.launcherPort,
        tunnelTopic: pairing.tunnelTopic,
        lanHost: pairing.lanHost,
      }
      // EN: Refresh an existing record for the same URL instead of creating a duplicate.
      // RU: Обновляем существующую запись с тем же адресом вместо создания дубликата.
      const existing = useConnections.getState().connections.find((c) => c.url.replace(/\/+$/, "") === pairing.url)
      if (existing) await useConnections.getState().updateConnection(existing.id, details, pairing.password)
      else await addConnection(details, pairing.password)
      // EN: Activate the newly paired destination explicitly: adding a connection only activates it when it is the first.
      // RU: Явно переключаемся на привязанный компьютер: добавление само активирует только первое подключение.
      const target = existing ?? useConnections.getState().connections.at(-1)
      if (target) await setActiveConnection(target.id)
      router.replace("/")
    } catch {
      setBusy(false)
      Alert.alert(t("connection.shared.alerts.saveFailedTitle"), t("connection.shared.alerts.saveFailedMessage"))
    }
  }

  const connectThroughTailnet = async () => {
    setWaitingTailnet(true)
    const tailnet = useTailnet.getState()
    await tailnet.setEnabled(true)
    const ready = await tailnet.waitReady(TAILNET_SIGN_IN_WAIT_MS)
    setWaitingTailnet(false)
    if (!ready) {
      Alert.alert(t("connection.pair.failedTitle"), t("tailnet.notConnected"))
      return
    }
    await handleConnect()
  }

  if (waitingTailnet) {
    return (
      <View style={[styles.container, isDark && styles.containerDark]} testID="connect-tailnet-wait">
        <ActivityIndicator size="large" color={palette.cyan} />
        <Text style={[styles.title, isDark && styles.textDark]}>{t("tailnet.waitTitle")}</Text>
        <Text style={[styles.body, isDark && styles.hintDark]}>{t("tailnet.waitBody")}</Text>
        <TouchableOpacity style={styles.secondary} onPress={() => void useTailnet.getState().signIn()}>
          <Text style={[styles.secondaryText, isDark && styles.textDark]}>{t("tailnet.signIn")}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.secondary} onPress={() => void useTailnet.getState().setEnabled(false)}>
          <Text style={[styles.secondaryText, isDark && styles.textDark]}>{t("common.cancel")}</Text>
        </TouchableOpacity>
      </View>
    )
  }

  if (!pairing) {
    return (
      <View style={[styles.container, isDark && styles.containerDark]}>
        <Ionicons name="alert-circle-outline" size={48} color="#ff4d6d" />
        <Text style={[styles.title, isDark && styles.textDark]}>{t("connection.pair.invalidTitle")}</Text>
        <Text style={[styles.body, isDark && styles.hintDark]}>{t("connection.pair.invalidMessage")}</Text>
        <TouchableOpacity style={styles.secondary} onPress={close}>
          <Text style={[styles.secondaryText, isDark && styles.textDark]}>{t("common.cancel")}</Text>
        </TouchableOpacity>
      </View>
    )
  }

  return (
    <View style={[styles.container, isDark && styles.containerDark]} testID="connect-screen">
      <Mascot state="idle" size={96} interactive />
      <Text style={[styles.title, isDark && styles.textDark]}>{t("connection.pair.confirmText")}</Text>
      <View style={[styles.card, isDark && styles.cardDark]}>
        <Text style={[styles.name, isDark && styles.textDark]}>{pairing.name}</Text>
        <Text style={[styles.url, isDark && styles.hintDark]}>{pairing.url}</Text>
      </View>
      <Text style={[styles.body, isDark && styles.hintDark]}>{t("connection.pair.confirmWarning")}</Text>
      <TouchableOpacity style={styles.primary} onPress={handleConnect} disabled={busy} testID="connect-confirm">
        {busy ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><ActivityIndicator color="#ffffff" /><Text style={styles.primaryText}>{t("connection.pair.connecting")}</Text></View>
        ) : (
          <Text style={styles.primaryText}>{t("connection.pair.connect")}</Text>
        )}
      </TouchableOpacity>
      <TouchableOpacity style={styles.secondary} onPress={close} disabled={busy} testID="connect-cancel">
        <Text style={[styles.secondaryText, isDark && styles.textDark]}>{t("common.cancel")}</Text>
      </TouchableOpacity>
    </View>
  )
}

const baseStyles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16, backgroundColor: "#ffffff" },
  containerDark: { backgroundColor: "#07080c" },
  title: { fontSize: 20, fontWeight: "700", textAlign: "center", color: "#0a0d14" },
  textDark: { color: "#ffffff" },
  body: { fontSize: 14, textAlign: "center", color: "#8a93a8" },
  hintDark: { color: "#8a93a8" },
  card: { width: "100%", padding: 16, borderRadius: 12, backgroundColor: "#141926", gap: 4 },
  cardDark: { backgroundColor: "#0d1018" },
  name: { fontSize: 17, fontWeight: "600", color: "#0a0d14" },
  url: { fontSize: 14, color: "#8a93a8" },
  primary: { width: "100%", height: 52, borderRadius: 12, backgroundColor: "#0891b2", alignItems: "center", justifyContent: "center" },
  primaryText: { fontSize: 17, fontWeight: "600", color: "#ffffff" },
  secondary: { paddingVertical: 12, paddingHorizontal: 24 },
  secondaryText: { fontSize: 16, color: "#0a0d14" },
})
