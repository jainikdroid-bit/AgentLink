import { useCallback, useMemo, useState } from "react"
import { ActivityIndicator, AppState, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect } from "expo-router"
import { useTranslation } from "react-i18next"
import { useConnections } from "../../src/stores/connections"
import { useTheme, useThemedStyles } from "../../src/theme/useTheme"
import { cyber } from "../../src/theme/cyber"
import { usedCapacity, type HardwareCapacity } from "../../src/lib/hardware"
import { getHardware, type HardwareResult } from "../../src/lib/hardware-api"
import type { LauncherTarget } from "../../src/lib/launcher-api"

const REFRESH_MS = 6_000

function Gauge({ value }: { value: number | null }) {
  const { t, i18n } = useTranslation()
  const styles = useThemedStyles(base)
  const format = (n: number) => new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: 0 }).format(n / 100)
  return value === null
    ? <Text style={styles.muted}>{t("hardware.unavailable")}</Text>
    : <View style={styles.gaugeRow}>
        <View style={styles.gauge} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(value) }}>
          <View style={[styles.fill, { width: `${value}%` }]} />
        </View>
        <Text style={styles.number}>{format(value)}</Text>
      </View>
}

function Capacity({ label, value }: { label: string; value: HardwareCapacity | null }) {
  const { t, i18n } = useTranslation()
  const styles = useThemedStyles(base)
  const gb = (bytes: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(bytes / 1073741824)
  const used = value ? usedCapacity(value) : null
  return <View style={styles.metric}>
    <Text style={styles.label}>{label}</Text>
    <Gauge value={used?.percent ?? null} />
    {value && used && <Text style={styles.muted}>{t("hardware.usedCapacity", { used: gb(used.usedBytes), total: gb(value.totalBytes) })}</Text>}
  </View>
}

export default function HardwareScreen() {
  const { t, i18n } = useTranslation()
  const palette = useTheme()
  const styles = useThemedStyles(base)
  const connection = useConnections(s => s.activeConnection)
  const username = useConnections(s => s.clientBase?.auth?.username)
  const password = useConnections(s => s.clientBase?.auth?.password)
  const url = connection?.url
  const launcherPort = connection?.launcherPort
  const id = connection?.id
  const tunnel = !!connection?.tunnelTopic
  const target = useMemo<LauncherTarget | null>(() =>
    url && launcherPort ? {
      serverUrl: url, launcherPort, tunnel,
      auth: username !== undefined && password !== undefined ? { username, password } : undefined,
    } : null,
    [url, launcherPort, tunnel, username, password, id],
  )
  const [sample, setSample] = useState<{ target: LauncherTarget; result: HardwareResult } | null>(null)

  useFocusEffect(useCallback(() => {
    if (!target) return
    let disposed = false
    let request: AbortController | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const pause = () => {
      if (timer !== null) clearTimeout(timer)
      timer = null
      request?.abort()
      request = null
    }
    const tick = async () => {
      timer = null
      if (disposed || AppState.currentState !== "active" || request) return
      const current = new AbortController()
      request = current
      const result = await getHardware(target, current.signal)
      if (request !== current || disposed || current.signal.aborted) return
      request = null
      setSample({ target, result })
      if (target.auth && result.kind !== "unauthorized" && result.kind !== "unsupported" && AppState.currentState === "active") {
        timer = setTimeout(() => void tick(), REFRESH_MS)
      }
    }
    setSample(null)
    const subscription = AppState.addEventListener("change", (status) => {
      if (status !== "active") pause()
      else if (timer === null && !request) void tick()
    })
    void tick()
    return () => {
      disposed = true
      subscription.remove()
      pause()
    }
  }, [target]))

  const result = sample?.target === target ? sample.result : null
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} testID="hardware-screen">
    <Text style={styles.title}>{connection?.name || t("hardware.tab")}</Text>
    {target === null ? <Text style={styles.muted}>{t("hardware.noConnection")}</Text>
      : result === null ? <ActivityIndicator color={palette.cyan} accessibilityLabel={t("hardware.sampling")} />
      : result.kind !== "ok" ? <Text style={styles.muted}>{t(`hardware.${result.kind}`)}</Text>
      : <>
        <View style={styles.card}>
          <View style={styles.metric}>
            <Text style={styles.label}>{t("hardware.cpu")}</Text>
            <Text style={styles.muted}>{t("hardware.logicalCores", { count: result.value.cpu.logicalCores })}</Text>
            {!!result.value.cpu.model && <Text style={styles.muted}>{result.value.cpu.model}</Text>}
            {result.value.cpu.percent === null
              ? <Text style={styles.muted}>{t("hardware.sampling")}</Text>
              : <Gauge value={result.value.cpu.percent} />}
          </View>
          <Capacity label={t("hardware.memory")} value={result.value.memory} />
          <Capacity label={t("hardware.storage")} value={result.value.storage} />
        </View>
        <View style={styles.card}>
          <Text style={styles.label}>{t("hardware.gpu")}</Text>
          {!result.value.gpu.length && <Text style={styles.muted}>{t("hardware.gpuUnavailable")}</Text>}
          {result.value.gpu.map((gpu, index) => <View key={`${gpu.name}-${index}`} style={styles.metric}>
            <Text style={styles.label}>{gpu.name}</Text>
            <Gauge value={gpu.percent} />
            <Capacity label={t("hardware.videoMemory")} value={gpu.vram} />
            {gpu.temperatureC !== null && <Text style={styles.muted}>{new Intl.NumberFormat(i18n.language).format(gpu.temperatureC)} °C</Text>}
          </View>)}
        </View>
      </>}
  </ScrollView>
}

const base = StyleSheet.create({
  screen: { flex: 1, backgroundColor: cyber.bg },
  content: { padding: 16, gap: 14 },
  title: { color: cyber.text, fontSize: 20, fontWeight: "700" },
  card: { backgroundColor: cyber.surface, borderColor: cyber.border, borderWidth: 1, borderRadius: 12, padding: 14, gap: 16 },
  metric: { gap: 5 },
  label: { color: cyber.text, fontSize: 15, fontWeight: "600" },
  muted: { color: cyber.muted, fontSize: 13 },
  number: { color: cyber.cyan, fontWeight: "700", minWidth: 42, textAlign: "right" },
  gaugeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  gauge: { flex: 1, height: 7, borderRadius: 9, overflow: "hidden", backgroundColor: cyber.surface2 },
  fill: { height: "100%", backgroundColor: cyber.cyan },
})
