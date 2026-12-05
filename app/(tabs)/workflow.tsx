import { useCallback, useMemo, useRef, useState } from "react"
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"
import { useFocusEffect } from "expo-router"
import { useTranslation } from "react-i18next"
import * as Crypto from "expo-crypto"
import Svg, { Defs, Line, Marker, Path } from "react-native-svg"
import { capabilities, connectorCompatibility, connectorKinds, connectorLabel, nodeName, position, roles, stage, targets, type FlowConnector, type FlowGraph, type FlowNode } from "../../desktop/src/lib/flow-graph"
import { workflowCopy } from "../../src/i18n/workflow"
import type { LauncherTarget } from "../../src/lib/launcher-api"
import { syncWorkflow, type WorkflowSnapshot } from "../../src/lib/workflow-sync"
import { chooseLinkNode, mapLinkLine, mapNodeBounds } from "../../src/lib/workflow-link"
import { useConnections } from "../../src/stores/connections"
import { cyber } from "../../src/theme/cyber"
import { useTheme, useThemedStyles } from "../../src/theme/useTheme"

const REFRESH_MS = 15_000
type Copy = ReturnType<typeof workflowCopy>

function Chip({ label, press, selected, disabled, hint, spoken }: {
  label: string; press: () => void; selected?: boolean; disabled?: boolean; hint?: string; spoken?: string
}) {
  const s = useThemedStyles(base)
  return <Pressable onPress={press} disabled={disabled} accessibilityRole="button"
    accessibilityState={{ disabled, selected }} accessibilityHint={hint} accessibilityLabel={spoken}
    style={[s.chip, selected && s.selected, disabled && s.disabled]}>
    <Text style={s.label}>{label}</Text>
  </Pressable>
}

function Field({ label, value, change, limit }: {label: string; value: string; change: (value: string) => void; limit: number}) {
  const s = useThemedStyles(base)
  return <View style={s.field}>
    <Text style={s.muted}>{label}</Text>
    <TextInput value={value} onChangeText={change} maxLength={limit} autoCorrect={false} accessibilityLabel={label} style={s.input} />
  </View>
}

function MapPreview({ graph, select, selected, source, hint, c, disabled }: {
  graph: FlowGraph; select: (id: string) => void; selected: string; source?: string; hint: string; c: Copy; disabled: boolean
}) {
  const palette = useTheme()
  const s = useThemedStyles(base)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  return <View style={s.map} onLayout={({ nativeEvent: { layout: { width, height } } }) => setDimensions({ width, height })}>
    <Svg width="100%" height="100%" viewBox={`0 0 ${stage.width} ${stage.height}`} preserveAspectRatio="xMidYMid meet"
      importantForAccessibility="no-hide-descendants" accessibilityElementsHidden pointerEvents="none">
    <Defs>
      <Marker id="workflow-arrow" viewBox="0 0 10 10" refX={8} refY={5} markerWidth={6} markerHeight={6} orient="auto">
        <Path d="M 0 0 L 10 5 L 0 10 z" fill={palette.muted} />
      </Marker>
    </Defs>
    {graph.edges.map(({ id, from, to }) => {
      const a = graph.nodes.find(n => n.id === from)
      const b = graph.nodes.find(n => n.id === to)
      if (!a || !b) return null
      const line = mapLinkLine(a, b)
      return line && <Line key={id} {...line} markerEnd="url(#workflow-arrow)" stroke={palette.muted} strokeWidth={3} />
    })}
    </Svg>
    {graph.nodes.map(n => {
      const bounds = mapNodeBounds(dimensions.width, dimensions.height, n.x, n.y)
      if (!bounds) return null
      const { hitSlop, ...box } = bounds
      const active = source ? source === n.id : selected === n.id
      return <Pressable key={n.id} testID={`workflow-map-node-${n.id}`} onPress={() => select(n.id)} accessibilityRole="button"
        accessibilityLabel={workflowNodeLabel(n, c)} accessibilityHint={hint} disabled={disabled}
        accessibilityState={{ selected: active, disabled }} hitSlop={hitSlop}
        style={[s.mapNode, n.role === "orchestrator" && s.mapCoordinator, active && s.mapActive, box]}>
        <Text style={s.mapLabel} numberOfLines={1} allowFontScaling={false}>{n.name || c.agent}</Text>
      </Pressable>
    })}
  </View>
}

const workflowNodeLabel = (node: FlowNode, c: Copy) => `${node.name || c.agent}, ${c[node.role]}, ${c[node.target]}`
const linkFeedback = { missing: "missingLink", self: "selfLink", duplicate: "duplicateLink", cycle: "cycleLink", full: "fullLinks" } as const

export default function WorkflowScreen() {
  const { i18n } = useTranslation()
  const c = workflowCopy(i18n.language)
  const s = useThemedStyles(base)
  const connection = useConnections(store => store.activeConnection)
  const username = useConnections(store => store.clientBase?.auth?.username)
  const password = useConnections(store => store.clientBase?.auth?.password)
  const url = connection?.url
  const port = connection?.launcherPort
  const id = connection?.id
  const tunnel = Boolean(connection?.tunnelTopic)
  const target = useMemo<LauncherTarget | null>(() =>
    url && port ? { serverUrl: url, launcherPort: port, tunnel,
      auth: username !== undefined && password !== undefined ? { username, password } : undefined } : null,
    [url, port, tunnel, id, username, password],
  )
  return target ? <Editor key={JSON.stringify([id, url, port, tunnel, username])} target={target} c={c} />
    : <View style={[s.screen, s.content]}><Text style={s.title}>{c.title}</Text><Text style={s.muted}>{c.connect}</Text></View>
}

function Editor({ target, c }: {target: LauncherTarget; c: Copy}) {
  const s = useThemedStyles(base)
  const palette = useTheme()
  const [snapshot, setSnapshot] = useState<WorkflowSnapshot | null>(null)
  const [draft, setDraft] = useState<FlowGraph | null>(null)
  const draftRef = useRef<FlowGraph | null>(null)
  const [status, setStatus] = useState<"conflict" | "unauthorized" | "unsupported" | "offline" | "invalid" | "failed" | null>(null)
  const [busy, setBusy] = useState<"get" | "put" | null>(null)
  const request = useRef<AbortController | null>(null)
  const [selected, setSelected] = useState("")
  const [linkMode, setLinkMode] = useState<{ from: string } | null>(null)
  const [linkNotice, setLinkNotice] = useState<keyof Copy | null>(null)
  const [kind, setKind] = useState<FlowConnector["kind"]>("ssh")
  const [label, setLabel] = useState("")
  const [formError, setFormError] = useState<"badLabel" | null>(null)
  const [help, setHelp] = useState<"syncHelp" | "agentsHelp" | "edgesHelp" | "accessHelp" | null>(null)
  const [pendingRequest, setPendingRequest] = useState<{ nodeId: string; profile: string; target: string; connectorId: string } | null>(null)

  const changeDraft = (next: FlowGraph | null) => { draftRef.current = next; setDraft(next) }
  const load = useCallback(async (discard = false, update?: WorkflowSnapshot) => {
    if (request.current || (!discard && !update && draftRef.current)) return
    const active = new AbortController()
    request.current = active
    setBusy(update ? "put" : "get")
    try {
      const result = await syncWorkflow(target, active.signal, update)
      if (active.signal.aborted || request.current !== active) return
      if (result.kind === "ok") {
        // A refresh in flight must not replace a newer phone edit.
        if (discard || update || !draftRef.current) {
          setSnapshot(result.value)
          changeDraft(null)
          setStatus(null)
        }
      } else setStatus(result.kind)
    } finally {
      if (request.current === active) {
        request.current = null
        setBusy(null)
      }
    }
  }, [target])

  useFocusEffect(useCallback(() => {
    setBusy(null)
    const readIfActive = () => { if (AppState.currentState === "active") void load() }
    readIfActive()
    const timer = setInterval(readIfActive, REFRESH_MS)
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") readIfActive()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
      request.current?.abort()
      request.current = null
    }
  }, [load]))

  const graph = draft ?? snapshot?.graph
  const node = graph?.nodes.find(n => n.id === selected)
  const nameOf = (id: string) => graph?.nodes.find(n => n.id === id)?.name || c.agent
  const blocked = busy === "put"
  const badFields = (draft?.nodes ?? []).some(n => (!!n.name.trim() && !nodeName(n.name))
    || (!!n.profile.trim() && !connectorLabel(n.profile)))
  const edit = (next: FlowGraph) => { if (!blocked) changeDraft(next) }
  const pickNode = (id: string) => {
    if (!graph || blocked) return
    if (!linkMode) {
      setSelected(id)
      setPendingRequest(null)
      return
    }
    const step = chooseLinkNode(graph, linkMode.from, id)
    if (step.kind === "invalid") {
      setLinkNotice(linkFeedback[step.issue])
      if (step.issue === "missing") setLinkMode({ from: "" })
      return
    }
    if (step.kind === "source") {
      setLinkNotice(null)
      setLinkMode({ from: step.from })
      return
    }
    edit({ ...graph, edges: [...graph.edges, { id: Crypto.randomUUID(), from: step.from, to: step.to }] })
    setLinkNotice("linked")
    setLinkMode(null)
  }
  const linkHint = linkMode ? linkMode.from ? c.chooseDestination : c.chooseSource : c.chooseAgent
  const switchHelp = (next: typeof help) => setHelp(help === next ? null : next)
  const toggle = <T,>(set: T[], value: T): T[] => set.includes(value) ? set.filter(item => item !== value) : [...set, value]

  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" testID="workflow-screen">
    <Text style={s.title}>{c.title}</Text>
    <Text style={s.muted}>{c.subtitle}</Text>
    <View style={s.row}>
      <Chip label={c.refresh} press={() => void load()} disabled={!!busy || !!draft} hint={c.syncHelp}/>
      <Chip label={c.save} press={() => { if (snapshot && draft) void load(false, { revision: snapshot.revision, graph: draft }) }}
        disabled={!draft || badFields || !!busy || status === "conflict"} hint={c.syncHelp}/>
      <Chip label="ⓘ" spoken={c.help} press={() => switchHelp("syncHelp")} hint={c.syncHelp}/>
    </View>
    {help === "syncHelp" && <Text style={s.muted}>{c.syncHelp}</Text>}
    {snapshot && <Text style={s.muted}>{draft ? c.dirty : `${c.saved} ${snapshot.revision}`}</Text>}
    {busy && !graph && <ActivityIndicator color={palette.cyan} accessibilityLabel={c.loading}/>}
    {status && <Text accessibilityLiveRegion="polite" style={s.notice}>{c[status]}</Text>}
    {!!draft && <Chip label={c.discard} press={() => void load(true)} disabled={!!busy} hint={c.syncHelp}/>}

    {graph && <>
      <View style={s.card}>
        <View style={s.row}><Text style={s.section}>{c.agents}</Text>
          <Chip label="ⓘ" spoken={c.help} press={() => switchHelp("agentsHelp")} hint={c.agentsHelp}/></View>
        {help === "agentsHelp" && <Text style={s.muted}>{c.agentsHelp}</Text>}
        <View style={s.row}>
          <Chip label={linkMode ? c.cancel : c.linkAgents} disabled={blocked || (!linkMode && (graph.nodes.length < 2 || graph.edges.length >= 120))}
            press={() => { setLinkMode(linkMode ? null : { from: "" }); setLinkNotice(null); setPendingRequest(null) }}
            hint={c.edgesHelp}/>
          <Chip label={c.addAgent} disabled={blocked || !!linkMode || graph.nodes.length >= 32} press={() => {
            const id = Crypto.randomUUID()
            const index = graph.nodes.length
            edit({ ...graph, nodes: [...graph.nodes, { id, name: `${c.agent} ${index + 1}`, profile: "", role: index ? "worker" : "orchestrator",
              target: "local", capabilities: [], connectorIds: [], ...position(24 + (index % 4) * 186, 28 + Math.floor(index / 4) * 98) }] })
            setSelected(id)
          }}/>
        </View>
        {linkMode && <Text accessibilityLiveRegion="polite" style={s.label}>{linkMode.from ? `${c.from}: ${nameOf(linkMode.from)}. ` : ""}{linkHint}</Text>}
        {linkNotice && <Text accessibilityLiveRegion="polite" style={linkNotice === "linked" ? s.muted : s.notice}>{c[linkNotice]}</Text>}
        {graph.nodes.length > 0 ? <>
          <MapPreview graph={graph} select={pickNode} selected={linkMode ? "" : selected} source={linkMode?.from} hint={linkHint} c={c} disabled={blocked}/>
          <Text style={s.muted}>{c.agentsList}</Text>
          <View style={s.row}>
            {graph.nodes.map(n => <Chip key={n.id} label={n.name || c.agent} spoken={workflowNodeLabel(n, c)} hint={linkHint}
              disabled={blocked} selected={linkMode ? linkMode.from === n.id : selected === n.id} press={() => pickNode(n.id)}/>)}
          </View>
        </> : <Text style={s.muted}>{c.empty}</Text>}
        {node && !linkMode && (() => {
          const patch = (change: Partial<typeof node>) => edit({ ...graph, nodes: graph.nodes.map(n => n.id === node.id ? { ...n, ...change } : n) })
          return <View style={s.editor} pointerEvents={blocked ? "none" : "auto"}>
            <Field label={c.name} value={node.name} change={name => patch({ name })} limit={60}/>
            {!!node.name.trim() && !nodeName(node.name) && <Text style={s.notice}>{c.invalid}</Text>}
            <Field label={c.profile} value={node.profile} change={profile => patch({ profile, connectorIds: profile === node.profile ? node.connectorIds : [] })} limit={40}/>
            {node.profile.length > 0 && !connectorLabel(node.profile) && <Text style={s.notice}>{c.badLabel}</Text>}
            <View style={s.row}>{roles.map(role => <Chip key={role} label={c[role]} selected={node.role === role} press={() => patch({ role })}/>)}</View>
            <View style={s.row}>{targets.map(target => <Chip key={target} label={c[target]} selected={node.target === target} press={() => patch({ target, connectorIds: node.target === target ? node.connectorIds : [] })}/>)}</View>
            <Text style={s.label}>{c.capabilities}</Text>
            <View style={s.row}>{capabilities.map(capability => <Chip key={capability} label={c[capability]} selected={node.capabilities.includes(capability)}
              press={() => patch({ capabilities: toggle(node.capabilities, capability) })} hint={c.connectorNote}/>)}</View>
            <View style={s.row}><Text style={s.label}>{c.assignment}</Text><Chip label="ⓘ" spoken={c.help} press={() => switchHelp("accessHelp")} hint={c.accessHelp}/></View>
            {help === "accessHelp" && <Text style={s.muted}>{c.accessHelp}</Text>}
            {graph.connectors.map(connector => {
              const assigned = node.connectorIds.includes(connector.id)
              const support = connectorCompatibility(connector, node)
              return <View key={connector.id} style={s.field}>
                <Text style={s.label}>{connector.label} · {support === "unsupported" ? c.unsupportedBinding : support === "unverified" ? c.unverified : c.compatible}</Text>
                {support === "unverified" && <Text style={s.muted}>{node.profile.trim() ? c.noAttestation : c.noProfile}</Text>}
                {assigned && <Text style={s.muted}>{c.requested}</Text>}
                <Chip label={assigned ? c.remove : support === "unverified" ? c.request : c.assign} disabled={!assigned && support === "unsupported"} hint={c.accessHelp}
                  press={() => {
                    if (assigned || support === "compatible") patch({ connectorIds: toggle(node.connectorIds, connector.id) })
                    else if (support === "unverified") setPendingRequest({ nodeId: node.id, profile: node.profile, target: node.target, connectorId: connector.id })
                  }}/>
                {!assigned && support === "unverified" && pendingRequest?.nodeId === node.id && pendingRequest.profile === node.profile
                  && pendingRequest.target === node.target && pendingRequest.connectorId === connector.id && <View style={s.editor}>
                    <Text style={s.notice}>{c.unverifiedRequest}</Text>
                    <View style={s.row}>
                      <Chip label={c.confirmRequest} press={() => {
                        patch({ connectorIds: [...node.connectorIds, connector.id] })
                        setPendingRequest(null)
                      }}/>
                      <Chip label={c.cancel} press={() => setPendingRequest(null)}/>
                    </View>
                  </View>}
              </View>
            })}
            <Text style={s.muted}>{c.move}</Text>
            <View style={s.row}>{([["↑", "north", 0, -22], ["↓", "south", 0, 22], ["←", "west", -22, 0], ["→", "east", 22, 0]] as const).map(([arrow, direction, dx, dy]) =>
              <Chip key={direction} label={arrow} spoken={c[direction]} hint={c.move} press={() => patch(position(node.x + dx, node.y + dy))}/>)}</View>
            <Chip label={c.delete} press={() => {
              edit({ ...graph, nodes: graph.nodes.filter(n => n.id !== node.id), edges: graph.edges.filter(e => e.from !== node.id && e.to !== node.id) })
              setSelected("")
            }}/>
          </View>
        })()}
      </View>
      <View style={s.card}>
        <Text style={s.section}>{c.connectors}</Text>
        <Text style={s.muted}>{c.connectorNote}</Text>
        {graph.connectors.map(connector => <View key={connector.id} style={s.row}>
          <Text style={s.label}>{c[connector.kind]} · {connector.label}</Text>
          <Chip label={c.remove} disabled={blocked} press={() => edit({ ...graph,
            connectors: graph.connectors.filter(item => item.id !== connector.id),
            nodes: graph.nodes.map(n => ({ ...n, connectorIds: n.connectorIds.filter(id => id !== connector.id) })),
          })}/>
        </View>)}
        <View style={s.row}>{connectorKinds.map(k => <Chip key={k} label={c[k]} selected={k === kind} press={() => setKind(k)}/>)}</View>
        <Field label={c.connectorLabel} value={label} change={setLabel} limit={40}/>
        {formError === "badLabel" && <Text style={s.notice}>{c.badLabel}</Text>}
        <Chip label={c.addConnector} disabled={blocked || !label.trim() || graph.connectors.length >= 24} press={() => {
          if (!connectorLabel(label)) return setFormError("badLabel")
          edit({ ...graph, connectors: [...graph.connectors, { id: Crypto.randomUUID(), kind, label: connectorLabel(label) }] })
          setLabel("")
          setFormError(null)
        }}/>
      </View>
      <View style={s.card}>
        <View style={s.row}><Text style={s.section}>{c.edges}</Text><Chip label="ⓘ" spoken={c.help} press={() => switchHelp("edgesHelp")} hint={c.edgesHelp}/></View>
        {help === "edgesHelp" && <Text style={s.muted}>{c.edgesHelp}</Text>}
        {graph.edges.map(edge => <View key={edge.id} style={s.row}>
          <Text style={s.label}>{nameOf(edge.from)} → {nameOf(edge.to)}</Text>
          <Chip label={c.remove} spoken={`${c.remove}: ${c.from} ${nameOf(edge.from)}, ${c.to} ${nameOf(edge.to)}`} disabled={blocked || !!linkMode}
            press={() => edit({ ...graph, edges: graph.edges.filter(e => e.id !== edge.id) })}/>
        </View>)}
      </View>
    </>}
  </ScrollView>
}

const base = StyleSheet.create({
  screen: { flex: 1, backgroundColor: cyber.bg },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { backgroundColor: cyber.surface, borderColor: cyber.border, borderWidth: 1, borderRadius: 16, padding: 14, gap: 12 },
  title: { color: cyber.text, fontSize: 24, fontWeight: "700" },
  section: { color: cyber.text, fontSize: 18, fontWeight: "700" },
  label: { color: cyber.text, fontSize: 14, fontWeight: "600" },
  muted: { color: cyber.muted, fontSize: 13 },
  notice: { color: cyber.amber, fontSize: 14 },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  editor: { borderTopWidth: 1, borderColor: cyber.border, paddingTop: 12, gap: 12 },
  field: { gap: 4 },
  map: { height: 190, position: "relative", borderRadius: 12, backgroundColor: cyber.bg },
  mapNode: { position: "absolute", backgroundColor: cyber.surface2, borderWidth: 1, borderColor: cyber.border,
    borderRadius: 6, justifyContent: "center", paddingHorizontal: 3 },
  mapCoordinator: { borderColor: cyber.cyan },
  mapActive: { borderWidth: 2, borderColor: cyber.cyan, backgroundColor: cyber.surface },
  mapLabel: { color: cyber.text, fontSize: 10, fontWeight: "700" },
  input: { padding: 10, borderWidth: 1, borderColor: cyber.border, borderRadius: 10, color: cyber.text, backgroundColor: cyber.surface2 },
  chip: { paddingHorizontal: 10, justifyContent: "center", minHeight: 44, minWidth: 44, borderRadius: 10, borderColor: cyber.border,
    borderWidth: 1, backgroundColor: cyber.surface2, alignSelf: "flex-start" },
  selected: { borderColor: cyber.cyan },
  disabled: { opacity: 0.45 },
})
