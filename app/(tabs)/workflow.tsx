import { useCallback, useMemo, useRef, useState } from "react"
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native"
import { useFocusEffect } from "expo-router"
import { useTranslation } from "react-i18next"
import * as Crypto from "expo-crypto"
import Svg, { Defs, G, Line, Marker, Path, Rect, Text as SvgText } from "react-native-svg"
import { capabilities, connectorCompatibility, connectorKinds, connectorLabel, linkIssue, nodeName, position, roles, stage, targets, type FlowConnector, type FlowGraph } from "../../desktop/src/lib/flow-graph"
import { workflowCopy } from "../../src/i18n/workflow"
import type { LauncherTarget } from "../../src/lib/launcher-api"
import { syncWorkflow, type WorkflowSnapshot } from "../../src/lib/workflow-sync"
import { useConnections } from "../../src/stores/connections"
import { cyber } from "../../src/theme/cyber"
import { useTheme, useThemedStyles } from "../../src/theme/useTheme"

const REFRESH_MS = 15_000
type Copy = ReturnType<typeof workflowCopy>

function Chip({ label, press, selected, disabled, hint }: {
  label: string; press: () => void; selected?: boolean; disabled?: boolean; hint?: string
}) {
  const s = useThemedStyles(base)
  return <Pressable onPress={press} disabled={disabled} accessibilityRole="button"
    accessibilityState={{ disabled, selected }} accessibilityHint={hint}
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

function MapPreview({ graph, select, selected, title }: { graph: FlowGraph; select: (id: string) => void; selected: string; title: string }) {
  const palette = useTheme()
  return <Svg width="100%" height={190} viewBox={`0 0 ${stage.width} ${stage.height}`} accessibilityLabel={title}>
    <Defs>
      <Marker id="workflow-arrow" viewBox="0 0 10 10" refX={8} refY={5} markerWidth={6} markerHeight={6} orient="auto">
        <Path d="M 0 0 L 10 5 L 0 10 z" fill={palette.muted} />
      </Marker>
    </Defs>
    {graph.edges.map(({ id, from, to }) => {
      const a = graph.nodes.find(n => n.id === from)
      const b = graph.nodes.find(n => n.id === to)
      if (!a || !b) return null
      const dir = b.x >= a.x ? 1 : -1
      return <Line key={id} x1={a.x + (dir === 1 ? stage.nodeWidth : 0)} y1={a.y + stage.nodeHeight / 2}
        x2={b.x + (dir === -1 ? stage.nodeWidth : 0)} y2={b.y + stage.nodeHeight / 2}
        markerEnd="url(#workflow-arrow)" stroke={palette.muted} strokeWidth={4} />
    })}
    {graph.nodes.map(n => <G key={n.id} onPress={() => select(n.id)} accessibilityLabel={n.name}>
      <Rect x={n.x} y={n.y} width={stage.nodeWidth} height={stage.nodeHeight} rx={14}
        stroke={n.id === selected || n.role === "orchestrator" ? palette.cyan : palette.border}
        strokeWidth={n.id === selected ? 5 : 3} fill={palette.surface2} />
      <SvgText x={n.x + 12} y={n.y + 52} fill={palette.text} fontSize={22} fontWeight="bold">{n.name.slice(0, 10)}</SvgText>
    </G>)}
  </Svg>
}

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
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [kind, setKind] = useState<FlowConnector["kind"]>("ssh")
  const [label, setLabel] = useState("")
  const [formError, setFormError] = useState<"badLink" | "badLabel" | null>(null)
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
  const switchHelp = (next: typeof help) => setHelp(help === next ? null : next)
  const toggle = <T,>(set: T[], value: T): T[] => set.includes(value) ? set.filter(item => item !== value) : [...set, value]

  return <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" testID="workflow-screen">
    <Text style={s.title}>{c.title}</Text>
    <Text style={s.muted}>{c.subtitle}</Text>
    <View style={s.row}>
      <Chip label={c.refresh} press={() => void load()} disabled={!!busy || !!draft} hint={c.syncHelp}/>
      <Chip label={c.save} press={() => { if (snapshot && draft) void load(false, { revision: snapshot.revision, graph: draft }) }}
        disabled={!draft || badFields || !!busy || status === "conflict"} hint={c.syncHelp}/>
      <Chip label="ⓘ" press={() => switchHelp("syncHelp")} hint={c.syncHelp}/>
    </View>
    {help === "syncHelp" && <Text style={s.muted}>{c.syncHelp}</Text>}
    {snapshot && <Text style={s.muted}>{draft ? c.dirty : `${c.saved} ${snapshot.revision}`}</Text>}
    {busy && !graph && <ActivityIndicator color={palette.cyan} accessibilityLabel={c.loading}/>}
    {status && <Text accessibilityLiveRegion="polite" style={s.notice}>{c[status]}</Text>}
    {!!draft && <Chip label={c.discard} press={() => void load(true)} disabled={!!busy} hint={c.syncHelp}/>}

    {graph && <>
      <View style={s.card}>
        <View style={s.row}><Text style={s.section}>{c.agents}</Text>
          <Chip label="ⓘ" press={() => switchHelp("agentsHelp")} hint={c.agentsHelp}/></View>
        {help === "agentsHelp" && <Text style={s.muted}>{c.agentsHelp}</Text>}
        {graph.nodes.length > 0 ? <MapPreview graph={graph} select={setSelected} selected={selected} title={c.title}/> : <Text style={s.muted}>{c.empty}</Text>}
        <View style={s.row}>
          {graph.nodes.map(n => <Chip key={n.id} label={n.name || c.agent} selected={selected === n.id} press={() => setSelected(n.id)}/>)}
          <Chip label={c.addAgent} disabled={blocked || graph.nodes.length >= 32} press={() => {
            const id = Crypto.randomUUID()
            const index = graph.nodes.length
            edit({ ...graph, nodes: [...graph.nodes, { id, name: `${c.agent} ${index + 1}`, profile: "", role: index ? "worker" : "orchestrator",
              target: "local", capabilities: [], connectorIds: [], ...position(24 + (index % 4) * 186, 28 + Math.floor(index / 4) * 98) }] })
            setSelected(id)
          }}/>
        </View>
        {node && (() => {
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
            <View style={s.row}><Text style={s.label}>{c.assignment}</Text><Chip label="ⓘ" press={() => switchHelp("accessHelp")} hint={c.accessHelp}/></View>
            {help === "accessHelp" && <Text style={s.muted}>{c.accessHelp}</Text>}
            {graph.connectors.map(connector => {
              const assigned = node.connectorIds.includes(connector.id)
              const support = connectorCompatibility(connector, node)
              return <View key={connector.id} style={s.row}>
                <Text style={s.muted}>{connector.label} · {support === "unsupported" ? c.unsupportedBinding : support === "unverified" ? c.unverified : c.compatible}</Text>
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
            <View style={s.row}>{([["↑", 0, -22], ["↓", 0, 22], ["←", -22, 0], ["→", 22, 0]] as const).map(([arrow, dx, dy]) =>
              <Chip key={arrow} label={arrow} hint={c.move} press={() => patch(position(node.x + dx, node.y + dy))}/>)}</View>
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
        <View style={s.row}><Text style={s.section}>{c.edges}</Text><Chip label="ⓘ" press={() => switchHelp("edgesHelp")} hint={c.edgesHelp}/></View>
        {help === "edgesHelp" && <Text style={s.muted}>{c.edgesHelp}</Text>}
        {graph.edges.map(edge => <View key={edge.id} style={s.row}>
          <Text style={s.label}>{nameOf(edge.from)} → {nameOf(edge.to)}</Text>
          <Chip label={c.remove} disabled={blocked} press={() => edit({ ...graph, edges: graph.edges.filter(e => e.id !== edge.id) })}/>
        </View>)}
        {graph.nodes.length >= 2 && <>
          <Text style={s.muted}>{c.from}</Text>
          <View style={s.row}>{graph.nodes.map(n => <Chip key={n.id} label={n.name || c.agent} selected={from === n.id} press={() => setFrom(n.id)}/>)}</View>
          <Text style={s.muted}>{c.to}</Text>
          <View style={s.row}>{graph.nodes.map(n => <Chip key={n.id} label={n.name || c.agent} selected={to === n.id} press={() => setTo(n.id)}/>)}</View>
          {formError === "badLink" && <Text style={s.notice}>{c.badLink}</Text>}
          <Chip label={c.link} disabled={blocked || !from || !to || graph.edges.length >= 120} press={() => {
            if (linkIssue(graph, from, to)) return setFormError("badLink")
            edit({ ...graph, edges: [...graph.edges, { id: Crypto.randomUUID(), from, to }] })
            setFormError(null)
          }}/>
        </>}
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
  input: { padding: 10, borderWidth: 1, borderColor: cyber.border, borderRadius: 10, color: cyber.text, backgroundColor: cyber.surface2 },
  chip: { paddingHorizontal: 10, justifyContent: "center", minHeight: 44, borderRadius: 10, borderColor: cyber.border,
    borderWidth: 1, backgroundColor: cyber.surface2, alignSelf: "flex-start" },
  selected: { borderColor: cyber.cyan },
  disabled: { opacity: 0.45 },
})
