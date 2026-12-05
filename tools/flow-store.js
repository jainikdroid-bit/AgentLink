'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const BODY_LIMIT = 128 * 1024
const bounds = { nodes: 32, edges: 120, connectors: 24 }
const idPattern = /^[a-zA-Z0-9_-]{1,70}$/
const aliasPattern = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,39}$/u
const capability = new Set(['browser', 'filesystem', 'terminal', 'model', 'computer-use', 'image'])
const connectorKind = new Set(['ssh', 'browser', 'folder', 'github', 'cloud', 'mcp', 'computer-use', 'image'])
const emptyGraph = () => ({ nodes: [], edges: [], connectors: [] })

const exact = (obj, keys) => !!obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every((key) => Object.hasOwn(obj, key))
const id = (v) => typeof v === 'string' && idPattern.test(v)
const array = (v, max) => Array.isArray(v) && v.length <= max
const inRange = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
const alias = (v) => typeof v === 'string' && v === v.trim() && aliasPattern.test(v)
const revision = (v) => Number.isSafeInteger(v) && v >= 0
// Labels are plain display text, never interpreted. Reject obvious URLs, paths, multiline/control
// text, credential assignments and common token forms; this is not a DLP or secret detector.
const displayName = (v) => typeof v === 'string' && v.length <= 60 && v === v.trim() &&
  !/[\p{Cc}\p{Cf}\p{Cs}<>/\\@]|\b(?:secret|token|password|api[_-]?key)\s*[:=]|\b(?:ghp_|github_pat_|sk-)[a-zA-Z0-9_-]{8}/iu.test(v)

function validateGraph(graph) {
  if (!exact(graph, ['nodes', 'edges', 'connectors']) ||
    !array(graph.nodes, bounds.nodes) || !array(graph.edges, bounds.edges) ||
    !array(graph.connectors, bounds.connectors)) return false

  const connectorIds = new Set()
  for (const c of graph.connectors) {
    if (!exact(c, ['id', 'kind', 'label']) || !id(c.id) || connectorIds.has(c.id) ||
      !connectorKind.has(c.kind) || !alias(c.label) || !displayName(c.label)) return false
    connectorIds.add(c.id)
  }

  const links = new Map()
  const incoming = new Map()
  for (const n of graph.nodes) {
    if (!exact(n, ['id', 'name', 'profile', 'role', 'target', 'capabilities', 'connectorIds', 'x', 'y']) ||
      !id(n.id) || links.has(n.id) || !displayName(n.name) ||
      (n.profile !== '' && (!alias(n.profile) || !displayName(n.profile))) ||
      (n.role !== 'worker' && n.role !== 'orchestrator') ||
      (n.target !== 'local' && n.target !== 'remote') ||
      !inRange(n.x, 12, 720) || !inRange(n.y, 12, 422) ||
      !array(n.capabilities, capability.size) || !n.capabilities.every((c) => capability.has(c)) ||
      new Set(n.capabilities).size !== n.capabilities.length ||
      !array(n.connectorIds, bounds.connectors) || !n.connectorIds.every((c) => connectorIds.has(c)) ||
      new Set(n.connectorIds).size !== n.connectorIds.length) return false
    links.set(n.id, new Set())
    incoming.set(n.id, 0)
  }

  const edgeIds = new Set()
  for (const e of graph.edges) {
    if (!exact(e, ['id', 'from', 'to']) || !id(e.id) || edgeIds.has(e.id) ||
      !links.has(e.from) || !links.has(e.to) || e.from === e.to ||
      links.get(e.from).has(e.to)) return false
    edgeIds.add(e.id)
    links.get(e.from).add(e.to)
    incoming.set(e.to, incoming.get(e.to) + 1)
  }

  const ready = [...incoming].filter(([, count]) => count === 0).map(([key]) => key)
  let visited = 0
  while (ready.length) {
    const key = ready.pop()
    visited++
    for (const next of links.get(key)) {
      const remaining = incoming.get(next) - 1
      incoming.set(next, remaining)
      if (remaining === 0) ready.push(next)
    }
  }
  return visited === incoming.size
}

const isSnapshot = (value) => exact(value, ['revision', 'graph']) &&
  revision(value.revision) && validateGraph(value.graph)

/**
 * The launcher is the only writer to this fixed state path. Its request queue
 * serializes read/compare/write, including concurrent phones. Do not mount the
 * same state directory under multiple independent launcher processes.
 */
function createFlowStore({ dir, io = fs }) {
  const file = path.join(dir, 'workflow-graph.v1.json')
  let pending = Promise.resolve()

  async function get() {
    try {
      // A checked bounded read; corrupted or oversize contents aren't a new empty workflow.
      const info = await io.lstat(file)
      if (!info.isFile() || info.size > BODY_LIMIT) throw new Error('invalid workflow state file')
      const handle = await io.open(file, 'r')
      try {
        const buffer = Buffer.alloc(BODY_LIMIT + 1)
        let length = 0
        while (length < buffer.length) {
          const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
          if (!bytesRead) break
          length += bytesRead
        }
        if (length > BODY_LIMIT) throw new Error('invalid workflow state file')
        const snapshot = JSON.parse(buffer.toString('utf8', 0, length))
        if (!isSnapshot(snapshot)) throw new Error('invalid workflow state file')
        return snapshot
      } finally {
        await handle.close()
      }
    } catch (error) {
      if (error?.code === 'ENOENT') return { revision: 0, graph: emptyGraph() }
      throw error
    }
  }

  async function persist(snapshot) {
    const temporary = path.join(dir, '.workflow-graph-' + randomUUID() + '.tmp')
    let owned = false
    try {
      const handle = await io.open(temporary, 'wx', 0o600)
      owned = true
      try {
        await handle.writeFile(JSON.stringify(snapshot), 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await io.rename(temporary, file)
      owned = false
    } finally {
      if (owned) await io.unlink(temporary).catch(() => undefined)
    }
  }

  function put(input) {
    if (!isSnapshot(input)) return Promise.resolve({ status: 400, payload: { ok: false, error: 'invalid_graph' } })
    const operation = pending.then(async () => {
      const prior = await get()
      if (input.revision !== prior.revision) {
        return { status: 409, payload: { ok: false, error: 'conflict', ...prior } }
      }
      if (prior.revision === Number.MAX_SAFE_INTEGER) throw new Error('workflow revision exhausted')
      const snapshot = { revision: prior.revision + 1, graph: input.graph }
      await persist(snapshot)
      return { status: 200, payload: { ok: true, ...snapshot } }
    })
    pending = operation.catch(() => undefined)
    return operation
  }

  return { get, put }
}

module.exports = { BODY_LIMIT, bounds, emptyGraph, validateGraph, createFlowStore }
