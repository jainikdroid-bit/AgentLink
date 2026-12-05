import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, Alert, AppState, StyleSheet, Text, TouchableOpacity, View } from "react-native"
import { useFocusEffect } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import { useTranslation } from "react-i18next"
import { useWorkspaceTheme } from "../theme/workspace"
import { useConnections } from "../stores/connections"
import { getLocalModels, setLocalModel, type LauncherTarget } from "../lib/launcher-api"
import { modelLabel, waitForLocalModelState, type LocalModel } from "../lib/local-model"

const REFRESH_MS = 15_000

/**
 * The local model on the computer (llama.cpp behind the launcher): is it in memory, and a button to load
 * it or free the memory. Hidden when the computer has no local model server or an older launcher.
 */
export function LocalModelBar() {
  const { t } = useTranslation()
  const palette = useWorkspaceTheme()
  const activeConnection = useConnections((state) => state.activeConnection)
  const serverUrl = activeConnection?.url
  const launcherPort = activeConnection?.launcherPort
  const tunnel = !!activeConnection?.tunnelTopic
  const username = useConnections((state) => state.clientBase?.auth?.username)
  const password = useConnections((state) => state.clientBase?.auth?.password)
  const target = useMemo<LauncherTarget | null>(
    () =>
      serverUrl && launcherPort
        ? { serverUrl, launcherPort, auth: username !== undefined && password !== undefined ? { username, password } : undefined, tunnel }
        : null,
    [serverUrl, launcherPort, tunnel, username, password],
  )
  const [models, setModels] = useState<LocalModel[] | null | undefined>(undefined)
  const [busy, setBusy] = useState<{ id: string; action: "load" | "unload" } | null>(null)
  const active = useRef<AbortController | null>(null)
  const refreshVersion = useRef(0)

  useEffect(() => {
    setModels(target ? undefined : null)
    setBusy(null)
    return () => {
      refreshVersion.current += 1
      active.current?.abort()
      active.current = null
    }
  }, [target])

  const refresh = useCallback(async () => {
    if (!target || active.current) return
    const version = ++refreshVersion.current
    const snapshot = await getLocalModels(target)
    if (version === refreshVersion.current) setModels(snapshot)
  }, [target])

  useFocusEffect(
    useCallback(() => {
      void refresh()
      const timer = setInterval(() => void refresh(), REFRESH_MS)
      return () => clearInterval(timer)
    }, [refresh]),
  )
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && void refresh())
    return () => sub.remove()
  }, [refresh])

  const toggle = async (m: LocalModel) => {
    if (!target || active.current) return
    const operation = new AbortController()
    active.current = operation
    refreshVersion.current += 1
    const action = m.state === "loaded" ? "unload" : "load"
    setBusy({ id: m.id, action })
    let confirmed = false
    try {
      const result = await setLocalModel(target, action, m.id)
      if (operation.signal.aborted) return
      if (!result.ok) {
        Alert.alert(t("localModel.failed"), result.error)
        return
      }
      const expected = action === "unload" ? "unloaded" : "loaded"
      const snapshot = await waitForLocalModelState(() => getLocalModels(target), m.id, expected, operation.signal)
      if (operation.signal.aborted) return
      if (!snapshot) {
        Alert.alert(t("localModel.failed"), t("localModel.unconfirmed"))
        return
      }
      confirmed = true
      setModels(snapshot)
    } finally {
      if (active.current === operation) {
        active.current = null
        setBusy(null)
        if (!confirmed) void refresh()
      }
    }
  }

  if (!activeConnection) return null
  return (
    <View style={[s.wrap, { borderColor: palette.border, backgroundColor: palette.surface }]} testID="local-model-bar">
      <View style={s.headingRow}>
        <Ionicons name="hardware-chip-outline" size={18} color={palette.cyan} />
        <Text accessibilityRole="header" style={[s.heading, { color: palette.text }]}>{t("localModel.title")}</Text>
        {models === undefined ? <ActivityIndicator size="small" color={palette.cyan} /> : null}
      </View>
      {models?.length ? null : models === undefined ? null : <Text style={[s.hint, { color: palette.muted }]}>{t("localModel.unavailable")}</Text>}
      {models?.map((m) => {
        const action = busy?.id === m.id ? busy.action : null
        const state = action === "unload" ? "unloading" : action === "load" ? "loading" : m.state
        const loaded = state === "loaded"
        const working = state === "loading" || state === "unloading"
        return (
          <View key={m.id} style={[s.row, { borderTopColor: palette.border }]}>
            <View style={[s.dot, { backgroundColor: loaded ? palette.green : palette.muted }]} />
            <View style={s.text}>
              <Text style={[s.name, { color: palette.text }]} numberOfLines={1}>
                {modelLabel(m.id)}
              </Text>
              <Text accessibilityLiveRegion="polite" style={[s.state, { color: loaded ? palette.green : palette.muted }]}>{t(`localModel.state.${state}`)}</Text>
            </View>
            {working ? (
              <ActivityIndicator size="small" color={palette.cyan} />
            ) : (
              <TouchableOpacity style={[s.button, { borderColor: palette.border, backgroundColor: palette.surface2 }, busy && s.disabled]} accessibilityRole="button" disabled={!!busy} onPress={() => void toggle(m)} testID={`local-model-${loaded ? "unload" : "load"}`}>
                <Text style={[s.buttonText, { color: loaded ? palette.amber : palette.cyan }]}>{t(loaded ? "localModel.unload" : "localModel.load")}</Text>
              </TouchableOpacity>
            )}
          </View>
        )
      })}
    </View>
  )
}

const s = StyleSheet.create({
  wrap: { marginHorizontal: 20, marginTop: 12, borderRadius: 12, borderWidth: 1, overflow: "hidden" },
  headingRow: { flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 13, minHeight: 44 },
  heading: { flex: 1, fontSize: 13, fontWeight: "700" },
  hint: { fontSize: 12, paddingHorizontal: 13, paddingBottom: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 13, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth },
  dot: { width: 7, height: 7, borderRadius: 4 },
  text: { flex: 1 },
  name: { fontSize: 14, fontWeight: "600" },
  state: { fontSize: 12, marginTop: 2 },
  button: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 8, borderWidth: 1 },
  disabled: { opacity: 0.5 },
  buttonText: { fontSize: 12, fontWeight: "700" },
})
