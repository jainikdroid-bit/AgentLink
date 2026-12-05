import { useCallback, useMemo, useRef, useState } from "react"
import { ActivityIndicator, Alert, StyleSheet, Switch, Text, TouchableOpacity, View } from "react-native"
import { useFocusEffect } from "expo-router"
import { useTranslation } from "react-i18next"
import { useConnections } from "../stores/connections"
import { useTheme } from "../theme/useTheme"
import { getPcModelPolicy, setPcModelPolicy } from "../lib/launcher-api"
import { stepIdleMinutes, type PcModelPolicy } from "../lib/pc-model-policy"

export function PcModelRetention() {
  const { t } = useTranslation()
  const palette = useTheme()
  const connection = useConnections((s) => s.activeConnection)
  const auth = useConnections((s) => s.clientBase?.auth)
  const target = useMemo(() => connection?.launcherPort ? {
    serverUrl: connection.url,
    launcherPort: connection.launcherPort,
    auth,
    tunnel: !!connection.tunnelTopic,
  } : null, [connection, auth])
  const [snapshot, setSnapshot] = useState<PcModelPolicy | null | undefined>(undefined)
  const [keep, setKeep] = useState(false)
  const [minutes, setMinutes] = useState(30)
  const [saving, setSaving] = useState(false)
  const generation = useRef(0)

  const acceptSnapshot = useCallback((value: PcModelPolicy | null) => {
    setSnapshot(value)
    if (value) {
      setKeep(value.idleMinutes === null)
      setMinutes(value.idleMinutes ?? 30)
    }
  }, [])

  useFocusEffect(useCallback(() => {
    const current = ++generation.current
    setSaving(false)
    setSnapshot(undefined)
    if (target) {
      void getPcModelPolicy(target).then((value) => {
        if (generation.current === current) acceptSnapshot(value)
      })
    } else acceptSnapshot(null)
    return () => { generation.current++ }
  }, [acceptSnapshot, target]))

  const saved = keep ? null : minutes
  const save = async () => {
    if (!target || !snapshot || saving) return
    const current = generation.current
    setSaving(true)
    const actual = await setPcModelPolicy(target, saved)
    if (current !== generation.current) return
    setSaving(false)
    if (!actual || actual.idleMinutes !== saved) {
      Alert.alert(t("pcModelStartup.errorTitle"), t("pcModelStartup.retention.saveFailed"))
      return
    }
    acceptSnapshot(actual)
  }

  return (
    <View style={styles.wrap} testID="pc-model-retention">
      <Text style={{ color: palette.text, fontWeight: "600" }}>{t("pcModelStartup.retention.title")}</Text>
      {snapshot === undefined ? <ActivityIndicator size="small" color={palette.cyan} /> : null}
      {snapshot === null ? <Text style={{ color: palette.muted }}>{t("pcModelStartup.retention.unavailable")}</Text> : null}
      {snapshot && <>
        <View style={styles.row}>
          <Text style={{ flex: 1, color: palette.text }}>{t("pcModelStartup.retention.keep")}</Text>
          <Switch accessibilityLabel={t("pcModelStartup.retention.keep")} value={keep} disabled={saving} onValueChange={setKeep} />
        </View>
        {!keep && <View style={styles.row}>
          <Text style={{ flex: 1, color: palette.text }}>{t("pcModelStartup.retention.minutes", { count: minutes })}</Text>
          {([-5, 5] as const).map((step) => <TouchableOpacity
            key={step}
            disabled={saving || stepIdleMinutes(minutes, step) === minutes}
            onPress={() => setMinutes((value) => stepIdleMinutes(value, step))}
            style={[styles.step, { borderColor: palette.border }]}
            accessibilityRole="button"
            accessibilityLabel={t(step < 0 ? "pcModelStartup.retention.less" : "pcModelStartup.retention.more")}
          >
            <Text style={{ color: palette.cyan, fontSize: 17 }}>{step < 0 ? "−" : "+"}</Text>
          </TouchableOpacity>)}
        </View>}
        <Text style={{ color: palette.muted }}>{t("pcModelStartup.retention.nextLaunch")}</Text>
        {snapshot.activePolicyKnown && <Text style={{ color: palette.muted }}>
          {snapshot.activeIdleMinutes === null
            ? t("pcModelStartup.retention.activeKeep")
            : t("pcModelStartup.retention.activeMinutes", { count: snapshot.activeIdleMinutes })}
        </Text>}
        {snapshot.idleMinutes !== saved && <TouchableOpacity
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void save()}
          style={styles.step}
          testID="save-pc-model-retention"
        >
          {saving ? <ActivityIndicator size="small" color={palette.cyan} /> : <Text style={{ color: palette.cyan }}>{t("pcModelStartup.retention.save")}</Text>}
        </TouchableOpacity>}
      </>}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: 8, padding: 14 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  step: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5, alignItems: "center" },
})
