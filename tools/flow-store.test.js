'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createFlowStore, validateGraph, BODY_LIMIT, emptyGraph } = require('./flow-store.js')
const { createLauncher } = require('./launcher.js')

const sample = () => ({
  nodes: [
    { id: 'planner', name: 'Планировщик: QA', role: 'orchestrator', target: 'local', profile: 'Маяк',
      connectorIds: ['design'], capabilities: ['model', 'image'], x: 12, y: 12 },
    { id: 'reviewer', name: 'Ревью', role: 'worker', target: 'remote', profile: '',
      connectorIds: [], capabilities: ['browser', 'computer-use'], x: 720, y: 422 },
  ],
  edges: [{ id: 'link_1', from: 'planner', to: 'reviewer' }],
  connectors: [{ id: 'design', label: 'Макет', kind: 'image' }],
})

async function withProfile(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agentlink-workflow-test-'))
  try { await fn(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

test('graph validates only recognized declarative fields, references, bounds and acyclic links', () => {
  assert.equal(validateGraph(sample()), true)
  assert.equal(validateGraph(emptyGraph()), true)
  const rejected = [
    null, {}, [], { ...sample(), prompt: 'use this' }, { ...sample(), nodes: Array(33).fill(null) },
    { ...sample(), edges: Array(121).fill(null) }, { ...sample(), connectors: Array(25).fill(null) },
  ]
  for (const mutate of [
    (g) => Object.assign(g.nodes[0], { prompt: 'ignored?', agentId: 'live' }),
    (g) => { g.nodes[0].name = 'password=cleartext' },
    (g) => { g.nodes[0].name = 'https://example.test' },
    (g) => { g.nodes[0].name = 'a\u202eb' },
    (g) => { g.nodes[0].x = 9999 },
    (g) => { g.nodes[0].x = 32.3 },
    (g) => { g.nodes[0].profile = '../private' },
    (g) => { g.nodes[0].capabilities.push('launch-command') },
    (g) => { g.nodes[0].capabilities.push('image') },
    (g) => { g.nodes[0].connectorIds.push('missing') },
    (g) => { g.nodes[0].connectorIds.push('design') },
    (g) => { g.nodes[1].id = g.nodes[0].id },
    (g) => { g.edges[0].to = 'missing' },
    (g) => { g.edges[0].to = g.edges[0].from },
    (g) => { g.edges.push({ id: 'duplicate', from: 'planner', to: 'reviewer' }) },
    (g) => { g.edges.push({ id: 'return', from: 'reviewer', to: 'planner' }) },
    (g) => Object.assign(g.connectors[0], { password: 'bad' }),
    (g) => { g.connectors[0].label = 'user@host' },
    (g) => { g.connectors[0].label = 'ghp_abcdefghij' },
  ]) {
    const graph = sample()
    mutate(graph)
    rejected.push(graph)
  }
  for (const graph of rejected) assert.equal(validateGraph(graph), false, JSON.stringify(graph))
})

test('optimistic write serializes concurrent clients and reloads a persisted graph', async () => withProfile(async (dir) => {
  const store = createFlowStore({ dir })
  assert.deepEqual(await store.get(), { revision: 0, graph: emptyGraph() })
  const graph = sample()
  const [changed, conflict] = await Promise.all([
    store.put({ revision: 0, graph }),
    store.put({ revision: 0, graph: emptyGraph() }),
  ])
  assert.deepEqual(changed, { status: 200, payload: { ok: true, revision: 1, graph } })
  assert.deepEqual(conflict, { status: 409, payload: { ok: false, error: 'conflict', revision: 1, graph } })
  const reloaded = createFlowStore({ dir })
  assert.deepEqual(await reloaded.get(), { revision: 1, graph })
  assert.equal((await reloaded.put({ revision: 1, graph: emptyGraph() })).status, 200)
  assert.deepEqual(await reloaded.get(), { revision: 2, graph: emptyGraph() })
  assert.deepEqual(await fs.readdir(dir), ['workflow-graph.v1.json'])
}))

test('failed atomic write keeps the previous revision and cleans its temp file', async () => withProfile(async (dir) => {
  const store = createFlowStore({ dir })
  const graph = sample()
  await store.put({ revision: 0, graph })
  const failRename = createFlowStore({ dir, io: { ...fs, rename: async () => { throw new Error('injected disk error') } } })
  await assert.rejects(failRename.put({ revision: 1, graph: emptyGraph() }), /injected disk error/)
  assert.deepEqual(await store.get(), { revision: 1, graph })
  assert.deepEqual(await fs.readdir(dir), ['workflow-graph.v1.json'])
}))

test('corrupt on-disk state fails closed and cannot be overwritten by a revision-zero write', async () => withProfile(async (dir) => {
  const file = path.join(dir, 'workflow-graph.v1.json')
  await fs.writeFile(file, '{broken}')
  const store = createFlowStore({ dir })
  await assert.rejects(store.get())
  await assert.rejects(store.put({ revision: 0, graph: sample() }))
  assert.equal(await fs.readFile(file, 'utf8'), '{broken}')
  await fs.writeFile(file, ' '.repeat(BODY_LIMIT + 1))
  await assert.rejects(store.get())
}))

test('HTTP graph routes authenticate before reading/writing and report only safe errors', async () => withProfile(async (dir) => {
  const password = 'fixture-password'
  const launch = createLauncher({ readPassword: () => password, flowStore: createFlowStore({ dir }) })
  const server = http.createServer(launch.handle)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/workflow/graph'
    const auth = { Authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') }
    const graph = sample()
    const body = JSON.stringify({ revision: 0, graph })
    const fetchHttp = async (method, headers, payload) => {
      const res = await fetch(url, { method, headers, body: payload })
      assert.equal(res.headers.get('cache-control'), 'no-store')
      return { status: res.status, data: await res.json() }
    }
    assert.equal((await fetchHttp('GET')).status, 401)
    assert.equal((await fetchHttp('PUT', {}, body)).status, 401)
    assert.equal((await fetchHttp('POST', auth)).status, 405)
    assert.equal((await fetchHttp('PUT', auth, 'null')).status, 400)
    assert.equal((await fetchHttp('PUT', auth, 'a'.repeat(BODY_LIMIT + 1))).status, 413)
    assert.deepEqual(await fetchHttp('GET', auth), { status: 200, data: { ok: true, revision: 0, graph: emptyGraph() } })
    assert.deepEqual(await fetchHttp('PUT', auth, body), { status: 200, data: { ok: true, revision: 1, graph } })
    assert.deepEqual(await fetchHttp('PUT', auth, body), { status: 409, data: { ok: false, error: 'conflict', revision: 1, graph } })
    assert.deepEqual(await fetchHttp('GET', auth), { status: 200, data: { ok: true, revision: 1, graph } })
    await fs.writeFile(path.join(dir, 'workflow-graph.v1.json'), 'malformed')
    assert.deepEqual(await fetchHttp('GET', auth), { status: 503, data: { ok: false, error: 'workflow_graph_unavailable' } })
  } finally { await new Promise((resolve) => server.close(resolve)) }
}))
