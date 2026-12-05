export const roles = ['orchestrator', 'worker'] as const
export const targets = ['local', 'remote'] as const
export const capabilities = ['browser', 'filesystem', 'terminal', 'model', 'computer-use', 'image'] as const
export type Role = typeof roles[number]
export type Target = typeof targets[number]
export type Capability = typeof capabilities[number]
export const connectorKinds = ['ssh', 'browser', 'folder', 'github', 'cloud', 'mcp', 'computer-use', 'image'] as const
export type FlowConnector = { id: string; kind: typeof connectorKinds[number]; label: string }
export type FlowNode = { id: string; name: string; profile: string; role: Role; target: Target; capabilities: Capability[]; connectorIds: string[]; x: number; y: number }
export type FlowEdge = { id: string; from: string; to: string }
export type FlowGraph = { nodes: FlowNode[]; edges: FlowEdge[]; connectors: FlowConnector[] }
export type FlowEvent = {
  runId: string; kind: 'node-start' | 'node-end' | 'edge-transfer' | 'node-error';
  nodeId?: string; edgeId?: string; output?: string; error?: string;
}
export const stage = { width: 900, height: 520, nodeWidth: 168, nodeHeight: 86 }
export const storageKey = 'agentlink.flowGraph.v1'
export const emptyGraph = (): FlowGraph => ({ nodes: [], edges: [], connectors: [] })

const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,70}$/.test(v)
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const credentialLike = /[\p{Cc}\p{Cf}\p{Cs}<>/\\@]|\b(?:secret|token|password|api[_-]?key)\s*[:=]|\b(?:ghp_|github_pat_|sk-)[a-zA-Z0-9_-]{8}/iu
export const nodeName = (name: string) => !credentialLike.test(name) ? name.trim().slice(0, 60) : ''
export const connectorLabel = (label: string) => /^[\p{L}\p{N}][\p{L}\p{N} _.\-]{0,39}$/u.test(label.trim()) && !credentialLike.test(label) ? label.trim() : ''
export function position(x: number, y: number) {
  return {
    x: Math.max(12, Math.min(stage.width - stage.nodeWidth - 12, Math.round(x))),
    y: Math.max(12, Math.min(stage.height - stage.nodeHeight - 12, Math.round(y))),
  }
}

export function linkIssue(graph: FlowGraph, from: string, to: string): 'missing' | 'self' | 'duplicate' | 'cycle' | null {
  if (!graph.nodes.some(n => n.id === from) || !graph.nodes.some(n => n.id === to)) return 'missing'
  if (from === to) return 'self'
  if (graph.edges.some(e => e.from === from && e.to === to)) return 'duplicate'
  const queue = [to], seen = new Set<string>()
  while (queue.length) {
    const next = queue.pop()!
    if (next === from) return 'cycle'
    if (seen.has(next)) continue
    seen.add(next)
    for (const e of graph.edges) if (e.from === next) queue.push(e.to)
  }
  return null
}

export function sanitizeGraph(value: unknown): FlowGraph {
  const clean = emptyGraph()
  if (!record(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return clean
  const isConnectorKind = (kind: unknown): kind is FlowConnector['kind'] => connectorKinds.some(k => k === kind)
  for (const c of (Array.isArray(value.connectors) ? value.connectors.slice(0, 24) : [])) {
    if (!record(c) || !validId(c.id) || clean.connectors.some(x => x.id === c.id)
      || !isConnectorKind(c.kind) || typeof c.label !== 'string') continue
    const label = connectorLabel(c.label)
    if (label) clean.connectors.push({ id: c.id, kind: c.kind, label })
  }
  for (const n of value.nodes.slice(0, 32)) {
    if (!record(n) || !validId(n.id) || clean.nodes.some(a => a.id === n.id)
      || typeof n.name !== 'string' || typeof n.x !== 'number' || typeof n.y !== 'number'
      || !Number.isFinite(n.x) || !Number.isFinite(n.y)) continue
    if (n.role !== 'worker' && n.role !== 'orchestrator') continue
    if (n.target !== 'local' && n.target !== 'remote') continue
    clean.nodes.push({ id: n.id, name: nodeName(n.name), profile: typeof n.profile === 'string' ? connectorLabel(n.profile) : '', role: n.role, target: n.target,
      capabilities: capabilities.filter(c => Array.isArray(n.capabilities) && n.capabilities.includes(c)),
      connectorIds: clean.connectors.map(c => c.id).filter(id => Array.isArray(n.connectorIds) && n.connectorIds.includes(id)),
      ...position(n.x, n.y) })
  }
  for (const e of value.edges.slice(0, 120)) {
    if (!record(e) || !validId(e.id) || !validId(e.from) || !validId(e.to)
      || clean.edges.some(a => a.id === e.id) || linkIssue(clean, e.from, e.to)) continue
    clean.edges.push({ id: e.id, from: e.from, to: e.to })
  }
  return clean
}

export function loadGraph(storage: Pick<Storage, 'getItem'>): FlowGraph {
  try { return sanitizeGraph(JSON.parse(storage.getItem(storageKey) ?? 'null')) } catch { return emptyGraph() }
}
export function saveGraph(storage: Pick<Storage, 'setItem'>, graph: FlowGraph): boolean {
  try { storage.setItem(storageKey, JSON.stringify(sanitizeGraph(graph))); return true } catch { return false }
}

export function runMark(events: readonly FlowEvent[]) {
  const runId = events.at(-1)?.runId
  const nodes = new Map<string, 'working' | 'finished' | 'failed'>()
  let transfer: { edgeId: string; key: string } | undefined
  const edges = new Map<string, string>()
  events.forEach((event, index) => {
    if (event.runId !== runId) return
    if (event.kind === 'edge-transfer' && event.edgeId) {
      transfer = { edgeId: event.edgeId, key: runId + ':' + index }
      edges.set(transfer.edgeId, transfer.key)
    }
    if (!event.nodeId) return
    if (event.kind === 'node-start') nodes.set(event.nodeId, 'working')
    if (event.kind === 'node-end') nodes.set(event.nodeId, 'finished')
    if (event.kind === 'node-error') nodes.set(event.nodeId, 'failed')
  })
  return { runId, nodes, edges, transfer }
}



export type ConnectorCompatibility = 'unsupported' | 'unverified' | 'compatible'
export type VerifyConnector = (connector: FlowConnector, profile: Pick<FlowNode, 'id' | 'profile' | 'target'>) => ConnectorCompatibility
export function connectorCompatibility(connector: FlowConnector, node: FlowNode, verify?: VerifyConnector): ConnectorCompatibility {
  if (!node.profile) return 'unverified'
  const result = verify?.(connector, { id: node.id, profile: node.profile, target: node.target })
  return result === 'compatible' || result === 'unsupported' ? result : 'unverified'
}

export function edgePath(a: Pick<FlowNode, 'x' | 'y'>, b: Pick<FlowNode, 'x' | 'y'>) {
  const horizontal = Math.abs(b.x - a.x) / stage.nodeWidth >= Math.abs(b.y - a.y) / stage.nodeHeight
  const gap = 6
  if (horizontal) {
    const dir = b.x >= a.x ? 1 : -1
    const x1 = a.x + (dir === 1 ? stage.nodeWidth : 0), x2 = b.x + (dir < 0 ? stage.nodeWidth : 0) - dir * gap
    const y1 = a.y + stage.nodeHeight / 2, y2 = b.y + stage.nodeHeight / 2
    const bend = Math.max(12, Math.abs(x2 - x1) / 2)
    return `M${x1} ${y1} C${x1 + dir * bend} ${y1} ${x2 - dir * bend} ${y2} ${x2} ${y2}`
  }
  const dir = b.y >= a.y ? 1 : -1
  const y1 = a.y + (dir === 1 ? stage.nodeHeight : 0), y2 = b.y + (dir < 0 ? stage.nodeHeight : 0) - dir * gap
  const x1 = a.x + stage.nodeWidth / 2, x2 = b.x + stage.nodeWidth / 2
  const bend = Math.max(12, Math.abs(y2 - y1) / 2)
  return `M${x1} ${y1} C${x1} ${y1 + dir * bend} ${x2} ${y2 - dir * bend} ${x2} ${y2}`
}
