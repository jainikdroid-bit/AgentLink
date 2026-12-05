import assert from 'node:assert/strict'
import { test } from 'node:test'
import { connectorCompatibility, edgePath, linkIssue, loadGraph, runMark, sanitizeGraph, saveGraph, storageKey } from '../src/lib/flow-graph.ts'
const n = (id, fields = {}) => ({ id, name: id, profile: '', role: 'worker', target: 'local', capabilities: [], connectorIds: [], x: 20, y: 30, ...fields })
const e = (from, to) => ({ id: from + to, from, to })
const graph = { nodes: ['a','b','c','d'].map(id => n(id)), edges: [e('a','b'), e('b','c')], connectors: [] }
test('DAG links allow independent branches but reject cycles, self-links, duplicates and missing nodes', () => {
  assert.equal(linkIssue(graph, 'c','a'), 'cycle')
  assert.equal(linkIssue(graph, 'a','a'), 'self')
  assert.equal(linkIssue(graph, 'a','b'), 'duplicate')
  assert.equal(linkIssue(graph, 'a','fake'), 'missing')
  assert.equal(linkIssue(graph, 'b','d'), null)
})
test('metadata serialization strips execution inputs, credentials, unlisted connectors and invalid edges', () => {
  const clean = sanitizeGraph({ ...graph,
    connectors: [{ id:'dev', kind:'ssh', label:'test-lab', key:'INJECTED' }, { id:'bad', kind:'browser', label:'https://example/SECRET' }],
    nodes: [n('a', { profile:'lab profile', capabilities:['browser','bogus'], connectorIds:['dev','bad','missing'], command:'INJECTED', prompt:'INJECTED' }), n('b'), n('c')],
    edges: [...graph.edges, e('c','a'), e('a','fake')],
  })
  let raw
  assert.ok(saveGraph({ setItem(k, v) { assert.equal(k, storageKey); raw = v } }, clean))
  assert.doesNotMatch(raw, /INJECTED|SECRET|bogus|fake|missing|"key"/)
  assert.deepEqual(loadGraph({ getItem: () => raw }), clean)
  assert.deepEqual(clean.connectors, [{ id:'dev', kind:'ssh', label:'test-lab' }])
  assert.deepEqual(clean.nodes[0].connectorIds, ['dev'])
  assert.equal(clean.nodes[0].profile, 'lab profile')
  assert.deepEqual(clean.edges, graph.edges)
  assert.equal(saveGraph({ setItem() { throw new Error('denied') } }, clean), false)
})
test('only latest run events drive node state and edge pulse', () => {
  assert.equal(runMark([]).transfer, undefined)
  const marks = runMark([
    { runId: 'old', kind:'edge-transfer', edgeId:'ghost' },
    { runId: 'now', kind:'node-start', nodeId:'a' },
    { runId: 'now', kind:'edge-transfer', edgeId:'ab' },
    { runId: 'now', kind:'node-end', nodeId:'a' },
    { runId: 'now', kind:'node-error', nodeId:'b' },
  ])
  assert.equal(marks.transfer.edgeId, 'ab')
  assert.deepEqual([...marks.nodes], [['a','finished'],['b','failed']])
})

test('connector compatibility is bound to the explicit profile and never assumed from role or agent name', () => {
  const c = { id: 'my-ssh', kind: 'ssh', label: 'lab' }
  assert.equal(connectorCompatibility(c, n('a', { name:'Codex', profile: 'review' })), 'unverified')
  assert.equal(connectorCompatibility(c, n('a'), () => 'compatible'), 'unverified')
  const verify = (connector, profile) => connector.id === 'my-ssh' && profile.id === 'a' && profile.profile === 'approved' ? 'compatible' : 'unsupported'
  assert.equal(connectorCompatibility(c, n('a', { profile:'approved' }), verify), 'compatible')
  assert.equal(connectorCompatibility(c, n('b', { profile:'approved' }), verify), 'unsupported')
})

test('all observed handoffs stay marked and previous runs do not contaminate the latest run', () => {
  const marked = runMark([
    { runId:'previous', kind:'edge-transfer', edgeId:'cd' },
    { runId:'latest', kind:'edge-transfer', edgeId:'ab' },
    { runId:'latest', kind:'edge-transfer', edgeId:'bc' },
    { runId:'latest', kind:'node-end', nodeId:'c' },
  ])
  assert.deepEqual([...marked.edges], [['ab','latest:1'], ['bc','latest:2']])
  assert.equal(marked.runId, 'latest')
  assert.equal(runMark([{ runId:'latest', kind:'node-end', nodeId:'a' }]).edges.size, 0)
})

test('handoff paths use vertical ports in columns and horizontal ports in rows', () => {
  assert.match(edgePath({ x:24, y:24 }, { x:24, y:160 }), /^M108 110 C108 .* 108 154$/)
  assert.match(edgePath({ x:24, y:24 }, { x:230, y:24 }), /^M192 67 C.* 224 67$/)
})
