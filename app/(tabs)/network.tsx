import { useCallback, useEffect, useState, type ReactNode } from "react"
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { router, useFocusEffect, useLocalSearchParams } from "expo-router"
import { Ionicons } from "@expo/vector-icons"
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withRepeat, withTiming, cancelAnimation } from "react-native-reanimated"
import { useTranslation } from "react-i18next"
import { getConnectionTarget, useConnections } from "../../src/stores/connections"
import { AcpApiError, listAgents } from "../../src/lib/acp/api"
import { toMcpRows } from "../../src/lib/mcp-status"
import { useOverallStatus } from "../../src/lib/useOverallStatus"
import { useTheme, useThemedStyles } from "../../src/theme/useTheme"
import { cyber } from "../../src/theme/cyber"
import { launcherNetworkState, networkMapCopy, networkScope } from "../../src/lib/network-map"

type IconName = React.ComponentProps<typeof Ionicons>["name"]
type Tone = "ok" | "fail" | "unknown"

function MapNode({ icon, label, status, tone }: { icon: IconName; label: string; status: string; tone: Tone }) {
  const palette = useTheme()
  const s = useThemedStyles(styles)
  return (
    <View style={s.node} accessible accessibilityLabel={`${label}: ${status}`}>
      <View style={s.icon}><Ionicons name={icon} size={19} color={tone === "ok" ? palette.cyan : tone === "fail" ? palette.red : palette.muted} /></View>
      <View style={s.nodeText}>
        <Text style={s.name}>{label}</Text>
        <Text style={s.status}>{status}</Text>
      </View>
    </View>
  )
}

function Route({ live, children }: { live: boolean; children: ReactNode }) {
  const s = useThemedStyles(styles)
  const progress = useSharedValue(0)
  useFocusEffect(useCallback(() => {
    if (live) progress.value = withRepeat(withTiming(14, { duration: 1000, easing: Easing.linear, reduceMotion: ReduceMotion.System }), -1, false, undefined, ReduceMotion.System)
    return () => { cancelAnimation(progress); progress.value = 0 }
  }, [live, progress]))
  const signal = useAnimatedStyle(() => ({ transform: [{ translateX: progress.value }] }))
  return (
    <View style={s.route}>
      <View style={s.line} accessible={false} pointerEvents="none">
        {live && <Animated.View style={[s.signal, signal]} />}
      </View>
      <View style={s.branch}>{children}</View>
    </View>
  )
}

export default function NetworkScreen() {
  const { t, i18n } = useTranslation()
  const copy = networkMapCopy(i18n.resolvedLanguage ?? i18n.language)
  const { connectionId } = useLocalSearchParams<{ connectionId?: string }>()
  const palette = useTheme()
  const s = useThemedStyles(styles)
  const { activeConnection, connections, client } = useConnections()
  const { links, info } = useOverallStatus()
  const scope = networkScope(connectionId, activeConnection?.id, connections.map(c => c.id))
  const host = connections.find(c => c.id === scope?.id)
  const key = host && JSON.stringify([host.id, host.url, host.launcherPort, host.tunnelTopic, host.username])
  const [binding, setBinding] = useState<{ host: NonNullable<typeof host>; target: Parameters<typeof listAgents>[0] | null } | null>(null)
  useEffect(() => {
    let active = true
    if (host && key) void getConnectionTarget(host.id).then(
      target => { if (active) setBinding({ host, target }) }, () => { if (active) setBinding({ host, target: null }) },
    )
    return () => { active = false }
  }, [host, key])
  const target = binding && binding.host === host ? binding.target : null

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content} testID="network-screen">
      <Text style={s.description}>{t("network.legend")}</Text>
      <MapNode icon="phone-portrait-outline" label="AgentLink" status={t("status.chain.phone")} tone="ok" />
      {host && scope ? (
        <>
          <MapNode icon="desktop-outline" label={host.name} status={scope.isActive ? t(`status.link.${links.computer}`) : t("status.link.unknown")}
            tone={scope.isActive ? links.computer : "unknown"} />
          <NetworkBranches key={key} client={scope.isActive ? client : null} target={target} server={scope.isActive ? links.server : "unknown"}
            expectsLauncher={!!host.launcherPort} pairingMissing={!!host.launcherPort && binding?.host === host && !target}
            unreachable={scope.isActive && info.status === "computer-unreachable"} activeHost={scope.isActive} />
        </>
      ) : (
        connectionId ? <Text style={s.description}>{copy.sessionHostMissing}</Text> : null
      )}
      <Pressable accessibilityRole="button" style={s.action} onPress={() => router.navigate("/(tabs)/connections")}>
        <Ionicons name="server-outline" size={16} color={palette.cyan} />
        <Text style={s.actionText}>{copy.pair}</Text>
      </Pressable>
      {!!connectionId && <Pressable accessibilityRole="button" style={s.action} onPress={() => router.setParams({ connectionId: "" })}>
        <Text style={s.actionText}>{copy.current}</Text>
      </Pressable>}
    </ScrollView>
  )
}

function NetworkBranches({ client, target, server, unreachable, expectsLauncher, pairingMissing, activeHost }: {
  client: ReturnType<typeof useConnections.getState>["client"]
  target: Parameters<typeof listAgents>[0] | null
  server: Tone
  unreachable: boolean
  expectsLauncher: boolean
  pairingMissing: boolean
  activeHost: boolean
}) {
  const { t, i18n } = useTranslation()
  const copy = networkMapCopy(i18n.resolvedLanguage ?? i18n.language)
  const palette = useTheme()
  const s = useThemedStyles(styles)
  const [acp, setAcp] = useState<Awaited<ReturnType<typeof listAgents>> | null>(null)
  const [launcherState, setLauncherState] = useState<ReturnType<typeof launcherNetworkState>>("unknown")
  const [mcp, setMcp] = useState<ReturnType<typeof toMcpRows> | null>(null)

  useFocusEffect(useCallback(() => {
    let active = true
    let ticking = false
    let timer: ReturnType<typeof setTimeout> | undefined
    setAcp(null)
    setLauncherState("unknown")
    setMcp(null)
    async function refresh() {
      if (!active || ticking || AppState.currentState !== "active") return
      ticking = true
      await Promise.all([
        target ? listAgents(target).then(result => {
          if (!active) return
          setAcp(result)
          setLauncherState(launcherNetworkState(200))
        }, error => {
          if (!active) return
          setAcp(null)
          setLauncherState(launcherNetworkState(error instanceof AcpApiError ? error.status : 500))
        }) : null,
        client && server === "ok" ? client.mcp.status().then(v => { if (active) setMcp(toMcpRows(v)) }, () => { if (active) setMcp(null) }) : null,
      ])
      ticking = false
      if (active && AppState.currentState === "active" && (target || (client && server === "ok"))) timer = setTimeout(refresh, 15000)
    }
    const subscription = AppState.addEventListener("change", state => {
      clearTimeout(timer)
      if (state === "active") void refresh()
    })
    void refresh()
    return () => { active = false; clearTimeout(timer); subscription.remove() }
  }, [client, server, target, unreachable]))

  const agents = target ? acp?.agents.filter(agent => agent.installed) : undefined
  const missing = target ? acp?.agents.filter(agent => !agent.installed) : undefined
  const connectors = server === "ok" ? mcp : null
  const observed = target ? launcherState : "unknown"
  const launcher: Tone = observed === "online" ? "ok" : observed === "offline" || unreachable ? "fail" : "unknown"
  const launcherLabel = pairingMissing || observed === "denied" ? copy.denied
    : observed === "unsupported" ? copy.unsupported : t(`status.link.${launcher}`)
  return (
    <View style={s.tree}>
      <Route live={server === "ok"}>
        <MapNode icon="server-outline" label="OpenCode" status={t(`status.link.${server}`)} tone={server} />
        <View style={s.group}>
          {activeHost && <Pressable accessibilityRole="button" style={s.action} onPress={() => router.navigate("/(tabs)/settings")}>
            <Ionicons name="link-outline" size={16} color={palette.cyan} />
            <Text style={s.actionText}>{t("settings.sections.mcp")}</Text>
          </Pressable>}
          {connectors?.map(row => <MapNode key={row.name} icon="link-outline" label={row.name} status={t(`settings.mcp.state.${row.state}`)}
            tone={row.state === "connected" ? "ok" : row.state === "failed" ? "fail" : "unknown"} />)}
          {!connectors?.length && <Text style={s.status}>{t(connectors ? "settings.mcp.empty" : "status.link.unknown")}</Text>}
        </View>
      </Route>
      {expectsLauncher && (
        <Route live={launcher === "ok"}>
          <MapNode icon="git-network-outline" label={t("network.launcher")} status={launcherLabel} tone={launcher} />
          <View style={s.group}>
            {activeHost && <Pressable accessibilityRole="button" style={s.action} onPress={() => router.push("/agents")}>
              <Ionicons name="hardware-chip-outline" size={16} color={palette.cyan} />
              <Text style={s.actionText}>ACP</Text>
            </Pressable>}
            {agents?.map(agent => {
              const running = acp?.running.some(run => run.agent === agent.id && !run.exited)
              return <MapNode key={agent.id} icon="hardware-chip-outline" label={agent.name} status={t(running ? "acp.running" : "acp.installed")} tone={running ? "ok" : "unknown"} />
            })}
            {!agents?.length && <Text style={s.status}>{t(agents ? "acp.none" : "status.link.unknown")}</Text>}
            {!!missing?.length && <View style={s.group}>
              <Text style={s.name} accessibilityRole="header">{copy.catalog}</Text>
              <Text style={s.description}>{copy.installNote}</Text>
              {missing.map(agent => <Text style={s.status} key={agent.id}>{agent.name}</Text>)}
            </View>}
          </View>
        </Route>
      )}
      <View style={s.proxy} testID="network-windows-proxy">
        <MapNode icon="lock-closed-outline" label={copy.proxy} status={copy.ownerOnly} tone="unknown" />
        <Text style={s.description}>{copy.proxyNote}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: cyber.bg },
  content: { padding: 18, gap: 12, paddingBottom: 30 },
  description: { color: cyber.muted, fontSize: 13, lineHeight: 19, marginBottom: 4 },
  node: { flexDirection: "row", alignItems: "center", gap: 11, padding: 11, backgroundColor: cyber.surface, borderRadius: 12, borderWidth: 1, borderColor: cyber.border },
  nodeText: { flex: 1 },
  icon: { width: 35, height: 35, alignItems: "center", justifyContent: "center", borderRadius: 9, backgroundColor: cyber.bg },
  name: { color: cyber.text, fontSize: 15, fontWeight: "600" },
  status: { color: cyber.muted, fontSize: 12, marginTop: 2 },
  tree: { borderLeftWidth: 1, borderColor: cyber.border, marginLeft: 17, gap: 16 },
  route: { flexDirection: "row", alignItems: "flex-start" },
  line: { width: 25, height: 2, marginTop: 28, backgroundColor: cyber.border, overflow: "hidden" },
  signal: { width: 11, height: 2, backgroundColor: cyber.cyan },
  branch: { flex: 1 },
  group: { marginLeft: 15, paddingLeft: 12, borderLeftWidth: 1, borderColor: cyber.border, gap: 7, marginTop: 6 },
  action: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 44, alignSelf: "flex-start" },
  actionText: { color: cyber.cyan, fontWeight: "600", flexShrink: 1 },
  proxy: { marginLeft: 25, gap: 7 },
})
