'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { createLauncher } = require('./launcher.js')
const { createAcpBridge } = require('./acp-bridge.js')

const agentScript = String.raw`
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
const sessionId = 'shared-fixture-session'
let promptId, prompts = 0, approvals = 0
const chunk = (text) => send({ method:'session/update', params:{
  sessionId, update:{ sessionUpdate:'agent_message_chunk', content:{ type:'text', text } },
} })
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line)
  if (m.method === 'initialize') send({ id:m.id, result:{ protocolVersion:1, agentCapabilities:{}, authMethods:[] } })
  if (m.method === 'session/new') send({ id:m.id, result:{ sessionId } })
  if (m.method === 'session/prompt') {
    prompts++; promptId = m.id
    chunk('Waiting for review. ')
    send({ id:'fixture-permission', method:'session/request_permission', params:{
      sessionId, toolCall:{ toolCallId:'fixture-tool' },
      options:[{ optionId:'once', name:'Allow once', kind:'allow_once' }],
    } })
  }
  if (m.id === 'fixture-permission') {
    approvals++
    if (m.result?.outcome?.optionId !== 'once') throw new Error('expected single approval')
    chunk('Final response.')
    send({ id:promptId, result:{ stopReason:'end_turn' } })
  }
  if (m.method === 'fixture/counts') send({ id:m.id, result:{ prompts, approvals } })
})
`

function client(port, password) {
  const agent = new http.Agent({ keepAlive: true })
  const headers = password ? { Authorization: 'Basic ' + Buffer.from('opencode:' + password).toString('base64') } : {}
  const call = (method, route, payload) => new Promise((resolve, reject) => {
    const req = http.request({ host:'127.0.0.1', port, agent, method, path:route, headers, signal:AbortSignal.timeout(3000) }, async res => {
      try {
        let chunks = ''
        for await (const chunk of res) chunks += chunk
        resolve({ status:res.statusCode, body:JSON.parse(chunks) })
      } catch (error) { reject(error) }
    })
    req.on('error', reject)
    req.end(payload === undefined ? undefined : JSON.stringify(payload))
  })
  const stream = (route, until, last) => new Promise((resolve, reject) => {
    const req = http.get({ host:'127.0.0.1', port, agent, path:route, signal:AbortSignal.timeout(3000),
      headers:{ ...headers, ...(last ? { 'Last-Event-ID':String(last) } : {}) },
    }, res => {
      if (res.statusCode !== 200 || !res.headers['content-type']?.startsWith('text/event-stream')) {
        res.resume()
        reject(new Error('wrong SSE response: ' + res.statusCode))
        return
      }
      const events = []
      let buffer = ''
      res.setEncoding('utf8')
      res.on('data', chunk => {
        buffer += chunk
        while (buffer.includes('\n\n')) {
          const at = buffer.indexOf('\n\n')
          const frame = buffer.slice(0, at)
          buffer = buffer.slice(at + 2)
          if (frame.startsWith(':')) continue
          const item = {}
          for (const line of frame.split('\n')) {
            if (line.startsWith('event: ')) item.kind = line.slice(7)
            if (line.startsWith('data: ')) item.data = JSON.parse(line.slice(6))
            if (line.startsWith('id: ')) item.id = Number(line.slice(4))
          }
          events.push(item)
          if (until(item)) { resolve(events); req.destroy(); return }
        }
      })
      res.on('end', () => reject(new Error('SSE closed before expected event')))
      res.on('error', reject)
    })
    req.on('error', reject)
  })
  return { call, stream, close: () => agent.destroy() }
}
const rpc = (id, method, params) => ({ jsonrpc:'2.0', id, method, params })
const messageText = events => events.filter(e => e.data?.method === 'session/update').map(e => e.data.params.update.content.text).join('')

test('paired launcher: two clients share an ACP turn, resume by cursor, and deliver approval exactly once', { timeout: 10000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acp-cross-client-'))
  const script = path.join(root, 'fixture.cjs')
  const project = path.join(root, 'worktree')
  await fs.mkdir(project)
  await fs.writeFile(path.join(project, 'README.md'), 'Project fixture, no real data.')
  await fs.writeFile(path.join(project, '.env'), 'omitted')
  await fs.writeFile(path.join(root, 'not-in-project.txt'), 'omitted')
  const password = randomUUID()
  const protocolSession = 'shared-fixture-session'
  await fs.writeFile(script, agentScript)
  const acp = createAcpBridge({
    agents:[{ id:'fixture', name:'Session fixture', bin:'fixture', cmd:process.execPath, args:[script], direct:true }],
    detect:() => true, catalogFile:path.join(root, 'sessions.json'), projectRoots:() => [root],
  })
  const launcher = createLauncher({ readPassword:() => password, readState:() => ({}), acp })
  const server = http.createServer((req, res) => void launcher.handle(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const desktop = client(server.address().port, password)
  const phone = client(server.address().port, password)
  const unauthenticated = client(server.address().port)
  try {
    assert.equal((await unauthenticated.call('GET', '/acp/agents')).status, 401)
    const start = await desktop.call('POST', '/acp/start', { agent:'fixture', cwd:project })
    assert.equal(start.status, 200)
    const id = start.body.id
    const base = '/acp/' + id
    const send = (c, data) => c.call('POST', base + '/send', data)
    assert.equal((await unauthenticated.call('GET', base+'/project')).status, 401)
    const scoped = await phone.call('GET', base+'/project')
    assert.deepEqual(scoped, {status:200, body:{ok:true,cwd:await fs.realpath(project),files:['README.md'],truncated:false}})
    assert.equal((await desktop.call('GET', base+'/project?file=README.md')).body.text, 'Project fixture, no real data.')
    assert.equal((await desktop.call('GET', base+'/project?cwd='+encodeURIComponent(root))).status, 400)
    assert.equal((await desktop.call('GET', base+'/project?file='+encodeURIComponent('../not-in-project.txt'))).status, 400)
    assert.equal((await phone.call('GET', base+'/project?file=.env')).status, 403)
    assert.equal((await phone.call('PUT', base+'/project', {file:'README.md'})).status, 405)
    assert.equal((await send(phone, rpc('wrong-root', 'session/new', {cwd:root}))).status, 409)
    assert.equal((await send(desktop, rpc('d-init', 'initialize', { protocolVersion:1 }))).status, 200)
    assert.equal((await send(desktop, rpc('d-session', 'session/new', { cwd:project, mcpServers:[] }))).status, 200)
    const opened = await desktop.stream(base+'/events', e => e.data?.result?.sessionId === protocolSession)
    const sessionCursor = opened.at(-1).id
    const discovered = await phone.call('GET', '/acp/agents')
    assert.deepEqual(discovered.body.running.map(s => [s.id, s.sessionId]), [[id, protocolSession]])

    const prompt = rpc('d-turn', 'session/prompt', { sessionId:protocolSession, prompt:[{ type:'text', text:'Test one turn' }] })
    assert.equal((await send(desktop, prompt)).status, 200)
    const needApproval = e => e.data?.method === 'session/request_permission'
    const desktopFirst = await desktop.stream(base+'/events', needApproval, sessionCursor)
    const phoneFirst = await phone.stream(base+'/events', needApproval)
    assert.equal(desktopFirst.at(-1).id, phoneFirst.at(-1).id, 'same host cursor for both clients')
    assert.equal(phoneFirst.at(-1).data.params.sessionId, protocolSession)
    assert.equal(messageText(desktopFirst), 'Waiting for review. ')
    assert.equal(messageText(phoneFirst), messageText(desktopFirst))

    const done = e => e.data?.id === 'd-turn' && e.data?.result?.stopReason === 'end_turn'
    const desktopAgain = desktop.stream(base+'/events', done, desktopFirst.at(-1).id)
    const phoneAgain = phone.stream(base+'/events', done, phoneFirst.at(-1).id)
    const approval = { jsonrpc:'2.0', id:'fixture-permission', result:{ outcome:{ outcome:'selected', optionId:'once' } } }
    const concurrent = await Promise.all([
      send(phone, prompt), send(phone, approval), send(desktop, approval),
    ])
    assert.deepEqual(concurrent[0].body, { ok:true, duplicate:true })
    assert.deepEqual(concurrent.slice(1).map(r => !!r.body.duplicate).sort(), [false,true])
    assert.deepEqual(concurrent.map(r => r.status), [200,200,200])

    const replayEveryone = await Promise.all([desktopAgain, phoneAgain])
    for (const replay of replayEveryone) {
      assert.ok(replay.every(e => !e.id || e.id > desktopFirst.at(-1).id))
      assert.equal(messageText(replay), 'Final response.')
      assert.ok(!replay.some(needApproval), 'answered request is not shown again')
    }

    const aFreshView = await phone.stream(base+'/events', e => e.kind === 'live')
    assert.equal(messageText(aFreshView), 'Waiting for review. Final response.')
    assert.ok(!aFreshView.some(needApproval))
    assert.equal(aFreshView.filter(e => e.kind === 'sent' && e.data.method === 'session/prompt').length, 1)
    assert.equal((await send(desktop, rpc('d-counts','fixture/counts',{}))).status, 200)
    const countResult = await phone.stream(base+'/events', e => e.data?.id === 'd-counts' && !!e.data.result)
    assert.deepEqual(countResult.at(-1).data.result, { prompts:1, approvals:1 })
    const after = await phone.call('GET','/acp/agents')
    assert.equal(after.body.running[0].sessionId, protocolSession)
    assert.equal(after.body.running[0].busy, false)
    assert.equal(after.body.running[0].pendingPermissions, 0)
  } finally {
    desktop.close(); phone.close(); unauthenticated.close()
    acp.stopAll()
    await new Promise(resolve => server.close(resolve))
    await fs.rm(root, { recursive:true, force:true })
  }
})
