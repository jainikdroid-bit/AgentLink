'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { llmStatus, llmAction } = require('./llm-control.js')

function fakeServer(state = { 'qwen36-free': 'loaded' }) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push([init.method, url, init.body])
    const json = (obj, status = 200) => ({ status, text: async () => JSON.stringify(obj) })
    if (url.endsWith('/v1/models')) return json({ data: Object.entries(state).map(([id, value]) => ({ id, status: { value } })) })
    const m = /\/models\/(load|unload)$/.exec(url)
    if (m) {
      const { model } = JSON.parse(init.body)
      state[model] = m[1] === 'load' ? 'loaded' : 'unloaded'
      return json({ success: true })
    }
    return json({}, 404)
  }
  return { fetchImpl, calls, state }
}

test('status lists the models and whether they are in memory', async () => {
  const { fetchImpl } = fakeServer({ a: 'loaded', b: 'unloaded' })
  assert.deepEqual(await llmStatus({ fetchImpl, base: 'http://x' }), { available: true, models: [{ id: 'a', state: 'loaded' }, { id: 'b', state: 'unloaded' }] })
})

test('no model server means unavailable, not an error', async () => {
  const fetchImpl = async () => { throw new Error('ECONNREFUSED') }
  assert.deepEqual(await llmStatus({ fetchImpl, base: 'http://x' }), { available: false })
})

test('unload then load a known model', async () => {
  const server = fakeServer()
  assert.deepEqual(await llmAction('unload', 'qwen36-free', { fetchImpl: server.fetchImpl, base: 'http://x' }), { ok: true })
  assert.equal(server.state['qwen36-free'], 'unloaded')
  assert.deepEqual(await llmAction('load', 'qwen36-free', { fetchImpl: server.fetchImpl, base: 'http://x' }), { ok: true })
  assert.equal(server.state['qwen36-free'], 'loaded')
})

test('unknown models and actions are refused before reaching the server', async () => {
  const server = fakeServer()
  assert.equal((await llmAction('unload', 'other', { fetchImpl: server.fetchImpl, base: 'http://x' })).ok, false)
  assert.equal((await llmAction('delete', 'qwen36-free', { fetchImpl: server.fetchImpl, base: 'http://x' })).ok, false)
  assert.ok(!server.calls.some(([method]) => method === 'POST'))
})

const { EventEmitter } = require('node:events')
const { createLlmStartup } = require('./llm-control.js')

const spec = { executable: 'C:/Models/llama-server.exe', args: ['--models-preset', 'C:/Models/models with space.ini'] }
const configured = (extra = {}) => ({ dir: 'C:/AgentLink', platform: 'win32', readConfig: () => spec, ...extra })
const alive = (id = 'chat-model') => ({ available: true, models: [{ id, state: 'unloaded' }] })
const offline = { available: false }

function stubChild() {
  const child = new EventEmitter()
  child.unref = () => {}
  child.kill = () => { child.killed = true }
  return child
}

test('reuses an existing exact model without spawning or requiring a config', async () => {
  const startup = createLlmStartup(configured({
    readConfig: () => { throw Error('missing') }, status: async () => alive(),
    launch: () => assert.fail('must not launch'),
  }))
  assert.deepEqual(startup.state(), { startupConfigured: false, starting: false, idleMinutes: 30, activePolicyKnown: false, activeIdleMinutes: null })
  assert.deepEqual(await startup.ensure('chat-model'), { ok: true, started: false })
  assert.deepEqual(await startup.ensure('unknown'), { ok: false, error: 'unknown model' })
})

test('starts a single hidden loopback child, preserves arguments, and waits for exact model', async () => {
  let checked = 0
  let started = 0
  const startup = createLlmStartup(configured({
    status: async ({ base }) => { assert.equal(base, 'http://127.0.0.1:8080'); return ++checked >= 3 ? alive() : offline },
    launch: (file, args, opts) => {
      started++
      assert.equal(file, spec.executable)
      assert.deepEqual(args, [...spec.args, '--host', '127.0.0.1', '--port', '8080', '--sleep-idle-seconds', '1800'])
      assert.equal(opts.shell, false)
      assert.equal(opts.windowsHide, true)
      assert.equal(opts.env.OPENCODE_SERVER_PASSWORD, undefined)
      return stubChild()
    },
    sleep: async () => {},
  }))
  const first = startup.ensure('chat-model')
  assert.equal(first, startup.ensure('chat-model'))
  assert.deepEqual(startup.state(), { startupConfigured: true, starting: true, idleMinutes: 30, activePolicyKnown: false, activeIdleMinutes: null })
  assert.deepEqual(await startup.ensure('another-model'), { ok: false, error: 'another local model is starting' })
  assert.deepEqual(await first, { ok: true, started: true })
  assert.equal(started, 1)
  assert.equal(checked, 3)
  assert.equal(startup.state().starting, false)
})

test('malformed/non-loopback configs and invalid model IDs do not launch anything', async () => {
  const endpoint = createLlmStartup(configured({
    base: 'http://example.test:8080', status: () => assert.fail('must not probe'),
    launch: () => assert.fail('must not launch'),
  }))
  assert.equal(endpoint.state().startupConfigured, false)
  assert.match((await endpoint.ensure('x')).error, /loopback/)
  assert.match((await endpoint.ensure('\n')).error, /invalid/)
  for (const invalid of [
    { ...spec, executable: '\\\\nas\\share\\llama-server.exe' },
    { ...spec, executable: 'C:/Models/cmd.exe' },
    { ...spec, executable: './llama-server.exe' },
    { ...spec, args: ['--host=0.0.0.0'] },
    { ...spec, args: ['--port', '8765'] },
  ]) {
    const startup = createLlmStartup(configured({ readConfig: () => invalid, status: async () => offline, launch: () => assert.fail('must not launch') }))
    assert.equal(startup.state().startupConfigured, false)
    assert.match((await startup.ensure('x')).error, /not configured/)
  }
})

test('timeouts kill only the owned child; exit errors are reported without a private command', async () => {
  let now = 0
  const child = stubChild()
  const common = { timeoutMs: 200, clock: () => now, status: async () => offline }
  const startup = createLlmStartup(configured({ ...common, sleep: async ms => { now += ms }, launch: () => child }))
  assert.match((await startup.ensure('chat-model')).error, /did not become ready/)
  assert.equal(child.killed, true)
  assert.equal(startup.state().starting, false)

  const broken = stubChild()
  const errors = createLlmStartup(configured({
    ...common, sleep: async () => { broken.emit('exit', 42) }, launch: () => broken,
  }))
  assert.deepEqual(await errors.ensure('chat-model'), { ok: false, error: 'llama.cpp exited before it became ready (code 42)' })
  assert.equal(broken.killed, undefined)
})

test('native idle policy defaults to 30 minutes and changes apply only on next launch', async () => {
  let stored
  let launches = 0
  let online = false
  let argv
  let child
  const startup = createLlmStartup(configured({
    status: async () => online ? alive() : offline,
    readPolicy: () => stored,
    savePolicy: (file, value) => { assert.match(file, /llm-idle-policy\.json$/); stored = value },
    launch: (file, args) => { launches++; online = true; argv = args; child = stubChild(); return child },
  }))
  assert.deepEqual(startup.policy(), { idleMinutes: 30, activePolicyKnown: false, activeIdleMinutes: null })
  assert.equal((await startup.ensure('chat-model')).ok, true)
  assert.deepEqual(argv.slice(-2), ['--sleep-idle-seconds', '1800'])
  assert.deepEqual(startup.setPolicy(null), { ok: true, idleMinutes: null, activePolicyKnown: true, activeIdleMinutes: 30 })
  assert.equal(startup.setPolicy(0).ok, false)
  assert.equal(startup.setPolicy(1441).ok, false)
  assert.equal(startup.setPolicy(1.5).ok, false)
  assert.equal((await startup.ensure('chat-model')).started, false)
  assert.equal(launches, 1)
  assert.equal(child.killed, undefined)
  online = false
  child.emit('exit', 0)
  assert.equal(startup.policy().activePolicyKnown, false)
  assert.equal((await startup.ensure('chat-model')).ok, true)
  assert.deepEqual(argv.slice(-2), ['--sleep-idle-seconds', '-1'])
  assert.deepEqual(startup.policy(), { idleMinutes: null, activePolicyKnown: true, activeIdleMinutes: null })
})
