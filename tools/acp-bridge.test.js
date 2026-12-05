'use strict'
// The ACP bridge, against a small fake ACP agent (a node script that speaks JSON-RPC lines on stdio).
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { createAcpBridge, AGENTS, withPhoneMcp } = require('./acp-bridge.js')

const FAKE_AGENT = `
const rl = require('node:readline').createInterface({ input: process.stdin })
const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
rl.on('line', (line) => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') return out({ id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } })
  if (m.method === 'session/new') return out({ id: m.id, result: { sessionId: 's1', mcpServers: m.params.mcpServers } })
  if (m.method === 'session/prompt') {
    process.stdout.write('banner that is not JSON\\n')
    out({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } } } })
    out({ id: 900, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 't1' }, options: [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }] } })
    globalThis.promptId = m.id
    return
  }
  if (m.id === 900) return out({ id: globalThis.promptId, result: { stopReason: 'end_turn' } })
  if (m.method === 'die') process.exit(3)
})
`

function setup(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-test-'))
  const script = path.join(dir, 'agent.js')
  fs.writeFileSync(script, FAKE_AGENT)
  const bridge = createAcpBridge({
    agents: [{ id: 'fake', name: 'Fake agent', bin: 'fake', cmd: process.execPath, args: [script], direct: true }, { id: 'absent', name: 'Absent', bin: 'absent', cmd: 'absent', args: [] }],
    detect: (agent) => agent.id === 'fake',
    ...extra,
  })
  const server = http.createServer((req, res) => { bridge.handle(req, res, (req.url || '/').split('?')[0]) })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port
    const call = (method, route, body) => new Promise((ok, fail) => {
      const req = http.request({ host: '127.0.0.1', port, path: route, method }, (res) => {
        let text = ''
        res.on('data', (c) => { text += c })
        res.on('end', () => ok({ status: res.statusCode, json: text ? JSON.parse(text) : null }))
      })
      req.on('error', fail)
      req.end(body === undefined ? undefined : JSON.stringify(body))
    })
    /** Read the event stream until `until(events)` is true; returns the events as { event, id, data }. */
    const stream = (route, until) => new Promise((ok, fail) => {
      const events = []
      const req = http.get({ host: '127.0.0.1', port, path: route }, (res) => {
        let buffer = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          buffer += chunk
          let at
          while ((at = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, at)
            buffer = buffer.slice(at + 2)
            if (block.startsWith(':')) continue
            const e = { event: 'message', id: null, data: null }
            for (const line of block.split('\n')) {
              if (line.startsWith('event: ')) e.event = line.slice(7)
              else if (line.startsWith('id: ')) e.id = Number(line.slice(4))
              else if (line.startsWith('data: ')) e.data = JSON.parse(line.slice(6))
            }
            events.push(e)
            if (until(events)) { req.destroy(); ok(events); return }
          }
        })
        res.on('end', () => ok(events))
      })
      req.on('error', (e) => (e.code === 'ECONNRESET' ? ok(events) : fail(e)))
    })
    resolve({ call, stream, bridge, port, close() { bridge.stopAll(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) } })
  }))
}

const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params })

test('only installed agents can start; folders must exist; the table is fixed', async () => {
  const t = await setup()
  try {
    const list = await t.call('GET', '/acp/agents')
    assert.deepEqual(list.json.agents.map((a) => [a.id, a.installed]), [['fake', true], ['absent', false]])
    assert.equal((await t.call('POST', '/acp/start', { agent: 'absent' })).status, 404)
    assert.equal((await t.call('POST', '/acp/start', { agent: 'rm -rf /' })).status, 400)
    assert.equal((await t.call('POST', '/acp/start', { agent: 'fake', cwd: 'relative/dir' })).status, 400)
    assert.equal((await t.call('POST', '/acp/start', { agent: 'fake', cwd: path.join(os.tmpdir(), 'no-such-folder-xyz') })).status, 400)
    assert.equal((await t.call('GET', '/acp/zzzzzzzz/events')).status, 404)
  } finally { t.close() }
})

test('a chat round trip: handshake, a permission request, and the answer', async () => {
  const t = await setup()
  try {
    const started = await t.call('POST', '/acp/start', { agent: 'fake', cwd: os.tmpdir() })
    assert.equal(started.status, 200)
    const id = started.json.id
    assert.equal((await t.call('POST', `/acp/${id}/send`, rpc(1, 'initialize', { protocolVersion: 1 }))).status, 200)
    assert.equal((await t.call('POST', `/acp/${id}/send`, rpc(2, 'session/new', { cwd: os.tmpdir(), mcpServers: [] }))).status, 200)
    assert.equal((await t.call('POST', `/acp/${id}/send`, rpc(3, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'hi' }] }))).status, 200)
    const first = await t.stream(`/acp/${id}/events`, (e) => e.some((x) => x.data && x.data.method === 'session/request_permission'))
    const kinds = first.map((e) => e.event)
    assert.ok(kinds.includes('sent'), 'what the phone sent is echoed, so a replay can rebuild the chat')
    assert.ok(first.some((e) => e.data && e.data.result && e.data.id === 2 && e.data.result.sessionId === 's1'))
    assert.ok(first.some((e) => e.data && e.data.params && e.data.params.update && e.data.params.update.content.text === 'Hello'))
    assert.ok(!JSON.stringify(first).includes('banner'), 'stray non-JSON output is not forwarded')
    // answer the permission request, then watch the turn end
    const live = t.stream(`/acp/${id}/events?from=${first.at(-1).id + 1}`, (e) => e.some((x) => x.data && x.data.result && x.data.result.stopReason === 'end_turn'))
    await new Promise((r) => setTimeout(r, 100))
    await t.call('POST', `/acp/${id}/send`, { jsonrpc: '2.0', id: 900, result: { outcome: { outcome: 'selected', optionId: 'ok' } } })
    assert.ok((await live).some((x) => x.data && x.data.result && x.data.result.stopReason === 'end_turn'))
    // a reconnect from the start replays the chat, without the request that was already answered
    const replay = await t.stream(`/acp/${id}/events`, (e) => e.some((x) => x.event === 'live'))
    assert.ok(!replay.some((e) => e.data && e.data.method === 'session/request_permission'))
    assert.ok(replay.some((e) => e.data && e.data.result && e.data.result.stopReason === 'end_turn'))
  } finally { t.close() }
})

test('the phone may only send JSON-RPC messages', async () => {
  const t = await setup()
  try {
    const { json } = await t.call('POST', '/acp/start', { agent: 'fake' })
    assert.equal((await t.call('POST', `/acp/${json.id}/send`, { hello: 'world' })).status, 400)
    assert.equal((await t.call('POST', `/acp/${json.id}/send`, { jsonrpc: '2.0', method: 7 })).status, 400)
  } finally { t.close() }
})

test('an agent that exits is reported with its exit code, and cannot be written to', async () => {
  const t = await setup()
  try {
    const { json } = await t.call('POST', '/acp/start', { agent: 'fake' })
    await t.call('POST', `/acp/${json.id}/send`, rpc(1, 'die', {}))
    const events = await t.stream(`/acp/${json.id}/events`, (e) => e.some((x) => x.event === 'exit'))
    assert.equal(events.find((e) => e.event === 'exit').data.code, 3)
    assert.equal((await t.call('POST', `/acp/${json.id}/send`, rpc(2, 'initialize', {}))).status, 409)
    assert.equal((await t.call('GET', '/acp/agents')).json.running[0].exited, true)
  } finally { t.close() }
})

test('stopping works, and the known-agents table pins the adapters', async () => {
  const t = await setup()
  try {
    const { json } = await t.call('POST', '/acp/start', { agent: 'fake' })
    assert.equal((await t.call('POST', `/acp/${json.id}/stop`)).status, 200)
    const events = await t.stream(`/acp/${json.id}/events`, (e) => e.some((x) => x.event === 'exit'))
    assert.ok(events.some((e) => e.event === 'exit'))
  } finally { t.close() }
  for (const agent of AGENTS.filter((a) => a.cmd === 'npx')) assert.match(agent.args.join(' '), /@\d+\.\d+\.\d+$/, `${agent.id} must be pinned to a version`)
})

test('the known-agents table covers the popular ACP agents, each once, with fixed arguments', () => {
  const ids = AGENTS.map((a) => a.id)
  for (const id of ['opencode', 'claude', 'codex', 'gemini', 'antigravity', 'goose', 'qwen', 'copilot', 'cursor', 'kimi', 'vibe', 'auggie', 'droid', 'kiro']) {
    assert.ok(ids.includes(id), `${id} missing`)
  }
  assert.equal(new Set(ids).size, ids.length, 'ids must be unique')
  for (const agent of AGENTS) {
    assert.ok(agent.name && agent.bin && agent.cmd && Array.isArray(agent.args), agent.id)
    assert.ok(!/[\s;&|<>`$]/.test(agent.cmd), `${agent.id}: command must be a bare program name`)
  }
})

test('the phone MCP server is handed to the agent on session/new, once, and only when phone tools are on', async () => {
  const phone = { script: path.join(os.tmpdir(), 'phone-mcp.js'), dir: os.tmpdir() }
  const on = await setup({ phoneMcp: () => phone })
  try {
    const { json } = await on.call('POST', '/acp/start', { agent: 'fake', cwd: os.tmpdir() })
    await on.call('POST', `/acp/${json.id}/send`, rpc(1, 'session/new', { cwd: os.tmpdir(), mcpServers: [{ name: 'other', command: 'x', args: [], env: [] }] }))
    const events = await on.stream(`/acp/${json.id}/events`, (e) => e.some((x) => x.data && x.data.id === 1 && x.data.result))
    const reply = events.find((x) => x.data && x.data.id === 1 && x.data.result).data.result
    assert.deepEqual(reply.mcpServers.map((m) => m.name), ['other', 'phone'])
    assert.equal(reply.mcpServers[1].command, process.execPath)
    assert.deepEqual(reply.mcpServers[1].args, [phone.script])
    const echoed = events.find((x) => x.event === 'sent' && x.data.method === 'session/new').data
    assert.equal(echoed.params.mcpServers.length, 1, 'the replay log keeps what the phone sent')
  } finally { on.close() }
  const off = await setup({ phoneMcp: () => null })
  try {
    const { json } = await off.call('POST', '/acp/start', { agent: 'fake', cwd: os.tmpdir() })
    await off.call('POST', `/acp/${json.id}/send`, rpc(1, 'session/new', { cwd: os.tmpdir(), mcpServers: [] }))
    const events = await off.stream(`/acp/${json.id}/events`, (e) => e.some((x) => x.data && x.data.id === 1 && x.data.result))
    assert.deepEqual(events.find((x) => x.data && x.data.id === 1 && x.data.result).data.result.mcpServers, [])
  } finally { off.close() }
})

test('withPhoneMcp covers session/load, adds missing mcpServers, never duplicates and leaves other methods alone', () => {
  const phone = { script: '/p/phone-mcp.js', dir: '/p' }
  const load = withPhoneMcp(rpc(2, 'session/load', { sessionId: 's', cwd: '/', mcpServers: [] }), phone)
  assert.deepEqual(load.params.mcpServers.map((m) => m.name), ['phone'])
  assert.deepEqual(withPhoneMcp(rpc(3, 'session/new', { cwd: '/' }), phone).params.mcpServers.map((m) => m.name), ['phone'])
  const twice = withPhoneMcp(withPhoneMcp(rpc(4, 'session/new', { cwd: '/', mcpServers: [] }), phone), phone)
  assert.equal(twice.params.mcpServers.length, 1)
  const prompt = rpc(5, 'session/prompt', { sessionId: 's', prompt: [] })
  assert.equal(withPhoneMcp(prompt, phone), prompt)
  const unchanged = rpc(6, 'session/new', { cwd: '/', mcpServers: [] })
  assert.equal(withPhoneMcp(unchanged, null), unchanged)
})

test('session metadata survives launcher restart, and duplicate RPC IDs are not dispatched',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-saved-'))
  const catalogFile=path.join(dir,'saved.json')
  const t=await setup({catalogFile})
  try{
    const started=await t.call('POST','/acp/start',{agent:'fake',cwd:os.tmpdir()})
    const id=started.json.id
    const msg=rpc(2,'session/new',{cwd:os.tmpdir(),mcpServers:[]})
    await t.call('POST',`/acp/${id}/send`,rpc(1,'initialize',{protocolVersion:1}))
    await t.call('POST',`/acp/${id}/send`,msg)
    assert.equal((await t.call('POST',`/acp/${id}/send`,msg)).json.duplicate,true)
    assert.equal((await t.call('POST',`/acp/${id}/send`,rpc(2,'session/new',{cwd:'other'}))).status,409)
    const events=await t.stream(`/acp/${id}/events`,es=>es.some(e=>e.data?.result?.sessionId==='s1'))
    assert.equal(events.filter(e=>e.event==='sent'&&e.data?.id===2).length,1)
    const saved=(await t.call('GET','/acp/saved')).json.sessions
    assert.equal(saved[0].sessionId,'s1')
    assert.equal(saved[0].loadSession,false)
    const second=await setup({catalogFile})
    try{assert.deepEqual((await second.call('GET','/acp/saved')).json.sessions,saved)}finally{second.close()}
  }finally{t.close();fs.rmSync(dir,{recursive:true,force:true})}
})

test('host queue drains on success, pauses on cancellation and deduplicates submitted items',async()=>{
 const t=await setup()
 try{
  const started=await t.call('POST','/acp/start',{agent:'fake',cwd:os.tmpdir()})
  const id=started.json.id,base='/acp/'+id
  await t.call('POST',base+'/send',rpc(1,'initialize',{protocolVersion:1}))
  await t.call('POST',base+'/send',rpc(2,'session/new',{cwd:os.tmpdir(),mcpServers:[]}))
  await t.stream(base+'/events',events=>events.some(e=>e.data?.result?.sessionId==='s1'))
  await t.call('POST',base+'/send',rpc(3,'session/prompt',{sessionId:'s1',prompt:[{type:'text',text:'first'}]}))
  await t.stream(base+'/events',events=>events.some(e=>e.data?.method==='session/request_permission'))
  const item={action:'enqueue',id:'12345678-1234-1234-1234-123456789012',text:'second'}
  assert.equal((await t.call('POST',base+'/queue',item)).json.items.length,1)
  assert.equal((await t.call('POST',base+'/queue',item)).json.duplicate,true)
  assert.equal((await t.call('GET',base+'/queue')).json.items.length,1)
  const running=(await t.call('GET','/acp/agents')).json.running[0]
  assert.equal(running.busy,true);assert.equal(running.pendingPermissions,1)
  await t.call('POST',base+'/queue',{action:'pause'})
  await t.call('POST',base+'/send',{jsonrpc:'2.0',id:900,result:{outcome:{outcome:'selected',optionId:'ok'}}})
  await t.stream(base+'/events',events=>events.some(e=>e.data?.result?.stopReason==='end_turn'))
  assert.equal((await t.call('GET',base+'/queue')).json.items.length,1)
  assert.equal((await t.call('POST',base+'/queue',{action:'resume'})).json.items.length,0)
  await t.stream(base+'/events',events=>events.some(e=>e.event==='sent'&&e.data?.id==='agentlink-queue-'+item.id))
 }finally{t.close()}
})

// ----- PATH lookup without child processes -----
test('onPath scans PATH without spawning a process', () => {
  const childProcess = require('node:child_process')
  const { onPath } = require('./acp-bridge.js')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-path-'))
  const real = childProcess.spawnSync
  childProcess.spawnSync = () => { throw new Error('onPath must not spawn') }
  try {
    const exe = process.platform === 'win32' ? 'fakeagent.cmd' : 'fakeagent'
    fs.writeFileSync(path.join(dir, exe), '', { mode: 0o755 })
    fs.writeFileSync(path.join(dir, 'plainfile'), '', { mode: 0o644 })
    fs.mkdirSync(path.join(dir, 'adir'))
    const env = process.platform === 'win32' ? { Path: `${path.join(dir, 'missing')};${dir}`, PATHEXT: '.COM;.EXE;.CMD' } : { PATH: `${path.join(dir, 'missing')}:${dir}` }
    assert.equal(onPath('fakeagent', { env }), true)
    assert.equal(onPath('nothere', { env }), false)
    assert.equal(onPath('adir', { env }), false, 'a folder is not a program')
    if (process.platform !== 'win32') assert.equal(onPath('plainfile', { env }), false, 'not executable')
    assert.equal(onPath('bad name; rm -rf', { env }), false)
    assert.equal(onPath('fakeagent', { env: {} }), false)
  } finally {
    childProcess.spawnSync = real
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('onPath follows PATHEXT on Windows and the executable bit elsewhere', () => {
  const { onPath } = require('./acp-bridge.js')
  const files = new Map([
    ['C:\\tools\\claude.CMD', { isFile: () => true, mode: 0o666 }],
    ['C:\\tools\\script', { isFile: () => true, mode: 0o666 }],
  ])
  const statFile = (file) => files.get(file.split('/').join('\\'))
  const win = { env: { PATH: 'C:\\missing;C:\\tools', PATHEXT: '.EXE;.CMD' }, platform: 'win32', statFile }
  // path.join follows the host, so only the Windows host can compare real separators
  if (process.platform === 'win32') {
    assert.equal(onPath('claude', win), true)
    assert.equal(onPath('script', win), false, 'a bare script name has no executable extension')
    assert.equal(onPath('claude', { ...win, env: { PATH: 'C:\\tools', PATHEXT: '.EXE' } }), false)
  }
  const unix = { env: { PATH: '/a:/b' }, platform: 'linux', statFile: (file) => (file.endsWith('x-run') ? { isFile: () => true, mode: 0o755 } : file.endsWith('x-text') ? { isFile: () => true, mode: 0o644 } : undefined) }
  assert.equal(onPath('x-run', unix), true)
  assert.equal(onPath('x-text', unix), false)
})

// ----- stuck sessions: failed writes and the idle sweep -----
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')

/** A stand-in for the agent process: stdin writes can be made to fail, stdout lines are fed by `say`. */
function fakeChild() {
  const child = new EventEmitter()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.written = []
  child.failWrites = false
  child.exitCode = null
  child.signalCode = null
  child.stdin = {
    destroyed: false,
    on() {},
    write(data, callback) {
      child.written.push(data)
      if (typeof callback === 'function') setImmediate(() => callback(child.failWrites ? new Error('EPIPE') : null))
      return true
    },
  }
  child.say = async (message) => { child.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n'); await tick() }
  return child
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 30))

async function readyFake(extra = {}) {
  const child = fakeChild()
  const killed = []
  const clock = { at: 1_000_000 }
  const t = await setup({ spawn: () => child, kill: (c) => killed.push(c), now: () => clock.at, ...extra })
  const started = await t.call('POST', '/acp/start', { agent: 'fake', cwd: os.tmpdir() })
  assert.equal(started.status, 200)
  const id = started.json.id
  await t.call('POST', `/acp/${id}/send`, rpc(1, 'initialize', { protocolVersion: 1 }))
  await t.call('POST', `/acp/${id}/send`, rpc(2, 'session/new', { cwd: os.tmpdir(), mcpServers: [] }))
  await child.say({ id: 2, result: { sessionId: 's1' } })
  const running = async () => (await t.call('GET', '/acp/agents')).json.running[0]
  return { t, child, killed, clock, id, running }
}

test('a queued prompt that cannot be written does not leave the session busy for good', async () => {
  const { t, child, id, running } = await readyFake()
  try {
    assert.equal((await running()).sessionId, 's1')
    child.failWrites = true
    const queued = await t.call('POST', `/acp/${id}/queue`, { action: 'enqueue', id: crypto.randomUUID(), text: 'next question' })
    assert.equal(queued.status, 200)
    await tick()
    assert.equal((await running()).busy, false, 'the failed turn never started')
    assert.equal((await t.call('GET', `/acp/${id}/queue`)).json.paused, true, 'the queue pauses instead of retrying')
    child.failWrites = false
    const prompt = await t.call('POST', `/acp/${id}/send`, rpc(3, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'hi' }] }))
    assert.equal(prompt.status, 200, 'not "agent busy"')
  } finally { t.close() }
})

test('a prompt from the phone that cannot be written is forgotten too', async () => {
  const { t, child, id, running } = await readyFake()
  try {
    child.failWrites = true
    assert.equal((await t.call('POST', `/acp/${id}/send`, rpc(3, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'hi' }] }))).status, 200)
    await tick()
    assert.equal((await running()).busy, false)
    child.failWrites = false
    assert.equal((await t.call('POST', `/acp/${id}/send`, rpc(4, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'again' }] }))).status, 200)
  } finally { t.close() }
})

test('idle sweep stops a stuck agent nobody is attached to, even with an open prompt and permission request', async () => {
  const { t, child, killed, clock, id } = await readyFake()
  try {
    await t.call('POST', `/acp/${id}/send`, rpc(3, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'go' }] }))
    await child.say({ id: 900, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 't1' }, options: [] } })
    const s = t.bridge.list()[0]
    assert.ok(s.prompts.size > 0 && s.pending.size > 0, 'the session is stuck on a turn and a question')
    t.bridge.sweepIdle()
    assert.equal(killed.length, 0, 'not idle yet')
    clock.at += 6 * 3600_000 - 1
    t.bridge.sweepIdle()
    assert.equal(killed.length, 0, 'just under the limit')
    clock.at += 2
    t.bridge.sweepIdle()
    assert.deepEqual(killed, [child])
  } finally { t.close() }
})

test('idle sweep leaves an attached session alone and forgets finished ones after a while', async () => {
  const { t, child, killed, clock, id } = await readyFake()
  try {
    const watcher = http.get({ host: '127.0.0.1', port: t.port, path: `/acp/${id}/events` }, (res) => res.resume())
    watcher.on('error', () => {})
    await tick()
    assert.equal(t.bridge.list()[0].clients.size, 1)
    clock.at += 7 * 3600_000
    t.bridge.sweepIdle()
    assert.equal(killed.length, 0, 'a phone is watching')
    watcher.destroy()
    await tick()
    child.emit('close', 0, null)
    assert.ok(t.bridge.list()[0].exited)
    clock.at += 31 * 60_000
    t.bridge.sweepIdle()
    assert.equal(t.bridge.list().length, 0)
  } finally { t.close() }
})

test('run.failed and error stopReason notify errors and pause the queue instead of emitting completed', async () => {
  const pushed = []
  const { t, child, id } = await readyFake({ push: { enabled: true, send: (e) => pushed.push(e.category) } })
  try {
    await t.call('POST', `/acp/${id}/send`, rpc(3, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'go' }] }))
    await t.call('POST', `/acp/${id}/queue`, { action: 'enqueue', id: crypto.randomUUID(), text: 'queued follow-up' })
    await child.say({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'run.failed', message: 'rate limit' } } })
    // Even if the agent still closes the RPC with stopReason: 'end_turn', it must NOT report 'completed' or drain the queue.
    await child.say({ id: 3, result: { stopReason: 'end_turn' } })
    assert.deepEqual(pushed, ['errors'])
    const q = (await t.call('GET', `/acp/${id}/queue`)).json
    assert.equal(q.paused, true)
    assert.equal(q.items.length, 1)

    // Direct error stopReason on session/prompt also records an error, never completed.
    await t.call('POST', `/acp/${id}/queue`, { action: 'remove', id: q.items[0].id })
    await t.call('POST', `/acp/${id}/send`, rpc(4, 'session/prompt', { sessionId: 's1', prompt: [{ type: 'text', text: 'retry' }] }))
    await child.say({ id: 4, result: { stopReason: 'failed', error: { message: 'boom' } } })
    assert.deepEqual(pushed, ['errors', 'errors'])
  } finally { t.close() }
})


test('known saved open uses the original folder, never creates a substitute session, and reuses a live bridge', async () => {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'agentlink-saved-project-'))
  const cwd=path.join(temp,'original'), other=path.join(temp,'other')
  fs.mkdirSync(cwd); fs.mkdirSync(other)
  const catalogFile=path.join(temp,'sessions.json')
  fs.writeFileSync(catalogFile,JSON.stringify([{agent:'fake',cwd,sessionId:'saved-known',at:10,loadSession:true}]))
  const t=await setup({catalogFile,projectRoots:()=>[cwd]})
  try {
    assert.equal((await t.call('GET','/acp/saved')).json.resumeStartSupported,true)
    assert.equal((await t.call('POST','/acp/start',{agent:'fake',cwd:other,savedSessionId:'saved-known'})).status,404)
    assert.equal((await t.call('POST','/acp/start',{agent:'fake',cwd,savedSessionId:'unknown'})).status,404)
    const result=await t.call('POST','/acp/start',{agent:'fake',cwd,savedSessionId:'saved-known'})
    const {id}=result.json
    assert.deepEqual(result.json,{ok:true,id,agent:'fake',name:'Fake agent',cwd:fs.realpathSync(cwd),savedSessionId:'saved-known',reused:false})
    const duplicate=await t.call('POST','/acp/start',{agent:'fake',cwd,savedSessionId:'saved-known'})
    assert.equal(duplicate.json.id,id)
    assert.equal(duplicate.json.reused,true)
    const send=(msg)=>t.call('POST','/acp/'+id+'/send',msg)
    assert.equal((await send(rpc(1,'session/new',{cwd,mcpServers:[]}))).status,409)
    assert.equal((await send(rpc(1,'session/prompt',{sessionId:'saved-known',prompt:[]}))).status,409)
    assert.equal((await send(rpc(1,'session/load',{cwd,sessionId:'different',mcpServers:[]}))).status,409)
    assert.equal((await send(rpc(1,'session/load',{cwd:other,sessionId:'saved-known',mcpServers:[]}))).status,409)
    assert.equal((await send(rpc(1,'session/load',{cwd,sessionId:'saved-known',mcpServers:[]}))).status,200)
  } finally { t.close(); fs.rmSync(temp,{recursive:true,force:true}) }
})
