import { useCallback, useEffect, useState } from "react"
import { View, Text, Switch, StyleSheet, ActivityIndicator, TouchableOpacity } from "react-native"
import { router } from "expo-router"
import { explainMcpError } from "../lib/mcp-diagnostics"
import { useTranslation } from "react-i18next"
import { useConnections } from "../stores/connections"
import { toMcpRows, isOn, type McpRow } from "../lib/mcp-status"

// Lists the active server's MCP connectors (mail, browser, phone, ...) with an
// on/off switch each, so they can be enabled from the phone instead of editing
// the server's config. Uses GET /mcp and POST /mcp/{name}/connect|disconnect.
export function McpConnectors({ isDark }: { isDark: boolean }) {
  const { t,i18n } = useTranslation()
  const ru=i18n.language.startsWith("ru")
  const client = useConnections((s) => s.client)
  const [rows, setRows] = useState<McpRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (!client) {
      setRows([])
      return
    }
    try {
      setRows(toMcpRows(await client.mcp.status()))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setRows((current) => current ?? [])
    }
  }, [client])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const toggle = async (row: McpRow, on: boolean) => {
    if (!client || busy) return
    setBusy(row.name)
    try {
      if (on) await client.mcp.connect(row.name)
      else await client.mcp.disconnect(row.name)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    await refresh()
    setBusy(null)
  }

  const label = (row: McpRow) => t(`settings.mcp.state.${row.state}`)
  const text = [styles.name, isDark && styles.textDark]
  const hint = [styles.hint, isDark && styles.hintDark]

  return (
    <View testID="mcp-connectors">
      <Text style={hint}>{t("settings.mcp.description")}</Text>
      <TouchableOpacity onPress={()=>router.push("/mcp-catalog")} style={styles.refresh}><Text style={styles.refreshText}>{ru?"Каталог MCP · ПК и телефон":"MCP catalog · PC and phone"}</Text></TouchableOpacity>
      {rows === null ? <ActivityIndicator style={styles.spinner} /> : null}
      {rows !== null && rows.length === 0 ? <Text style={hint}>{t("settings.mcp.empty")}</Text> : null}
      {(rows ?? []).map((row) => (
        <View key={row.name} style={styles.row}>
          <View style={styles.rowText}>
            <Text style={text}>{row.name}</Text>
            <Text style={[hint, row.state === "failed" && styles.failed]}>
              {label(row)}
              {row.state === "failed" && row.error ? `: ${explainMcpError(row.error,ru,row.name).code} · ${explainMcpError(row.error,ru,row.name).description}` : ""}
            </Text>
            {row.state==="failed"&&row.error?<><Text selectable style={hint}>{explainMcpError(row.error,ru,row.name).recommendation}</Text><Text selectable style={hint}>{row.error.slice(0,500)}</Text></>:null}
          </View>
          {busy === row.name ? (
            <ActivityIndicator />
          ) : (
            <Switch
              value={isOn(row.state)}
              onValueChange={(on) => void toggle(row, on)}
              trackColor={{ false: "#767577", true: "#34f5a5" }}
            />
          )}
        </View>
      ))}
      {error ? <><Text style={[hint,styles.failed]}>{explainMcpError(error,ru).description}</Text><Text selectable style={hint}>{explainMcpError(error,ru).recommendation}</Text><Text selectable style={hint}>{error.slice(0,500)}</Text></> : null}
      <TouchableOpacity onPress={() => void refresh()} style={styles.refresh}>
        <Text style={[styles.refreshText, isDark && styles.textDark]}>{t("settings.mcp.refresh")}</Text>
      </TouchableOpacity>
    </View>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingVertical: 8 },
  rowText: { flex: 1, paddingRight: 12 },
  name: { fontSize: 16, fontWeight: "600", color: "#0a0d14" },
  textDark: { color: "#ffffff" },
  hint: { fontSize: 13, color: "#8a93a8", paddingVertical: 2 },
  hintDark: { color: "#8a93a8" },
  failed: { color: "#ff4d6d" },
  spinner: { paddingVertical: 12 },
  refresh: { paddingVertical: 10, alignItems: "flex-start" },
  refreshText: { fontSize: 14, color: "#0891b2", fontWeight: "600" },
})
