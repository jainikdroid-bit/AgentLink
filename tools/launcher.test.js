'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { createLauncher, passwordMatches, parseBasic } = require('./launcher.js')

const PASSWORD = 'correct-horse-battery-1234'
const basic = (user, pw) => 'Basic ' + Buffer.from(`${user}:${pw}`).toString('base64')

function fakeDeps(overrides = {}) {
  const calls = { start: 0, stop: 0 }
  let healthy = false
  const deps = {
    readPassword: () => PASSWORD,
    readState: () => ({ port: 4096 }),
    health: async () => healthy,
    startServer: () => { calls.start++; setTimeout(() => { healthy = true }, 20) },
    stopServer: async () => { calls.stop++; healthy = false },
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    ...overrides,
  }
  return { deps, calls, setHealthy: (v) => { healthy = v } }
}

async function withServer(deps, fn) {
  const launcher = createLauncher(deps)
  const server = http.createServer((req, res) => { launcher.handle(req, res) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  const call = (method, route, auth, body) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: auth ? { Authorization: auth } : {} }, (res) => {
        let body = ''
        res.on('data', (c) => { body += c })
        res.on('end', () => resolve({ status: res.statusCode, json: body ? JSON.parse(body) : null }))
      })
      req.on('error', reject)
      req.end(body === undefined ? undefined : JSON.stringify(body))
    })
  try { await fn(call) } finally { server.close() }
}

test('password comparison is exact and handles empty values', () => {
  assert.equal(passwordMatches(PASSWORD, PASSWORD), true)
  assert.equal(passwordMatches('wrong', PASSWORD), false)
  assert.equal(passwordMatches(PASSWORD, ''), false)
  assert.equal(passwordMatches('', ''), false)
})

test('basic auth header parsing', () => {
  assert.deepEqual(parseBasic(basic('opencode', 'a:b')), { user: 'opencode', password: 'a:b' })
  assert.equal(parseBasic('Bearer x'), null)
  assert.equal(parseBasic(undefined), null)
})

test('requests without the right credentials are refused', async () => {
  const { deps } = fakeDeps()
  await withServer(deps, async (call) => {
    assert.equal((await call('GET', '/status')).status, 401)
    assert.equal((await call('GET', '/status', basic('opencode', 'nope'))).status, 401)
    assert.equal((await call('GET', '/status', basic('root', PASSWORD))).status, 401)
    assert.equal((await call('POST', '/start', basic('opencode', 'nope'))).status, 401)
  })
})

test('repeated wrong passwords get rate limited', async () => {
  const { deps } = fakeDeps()
  await withServer(deps, async (call) => {
    for (let i = 0; i < 6; i++) assert.equal((await call('GET', '/status', basic('opencode', 'bad'))).status, 401)
    assert.equal((await call('GET', '/status', basic('opencode', 'bad'))).status, 429)
  })
})

test('valid password still succeeds from loopback after rate limit is triggered by wrong attempts', async () => {
  const { deps } = fakeDeps()
  await withServer(deps, async (call) => {
    for (let i = 0; i < 6; i++) assert.equal((await call('GET', '/status', basic('opencode', 'bad'))).status, 401)
    assert.equal((await call('GET', '/status', basic('opencode', 'still-bad'))).status, 429)
    assert.equal((await call('GET', '/status', basic('opencode', PASSWORD))).status, 200)
  })
})

test('status reports a stopped server, start brings it up, start again is a no-op', async () => {
  const { deps, calls } = fakeDeps()
  await withServer(deps, async (call) => {
    const auth = basic('opencode', PASSWORD)
    const before = await call('GET', '/status', auth)
    assert.equal(before.status, 200)
    assert.equal(before.json.server.running, false)

    const started = await call('POST', '/start', auth)
    assert.equal(started.status, 200)
    assert.equal(started.json.server.running, true)
    assert.equal(calls.start, 1)

    const again = await call('POST', '/start', auth)
    assert.equal(again.json.server.running, true)
    assert.equal(calls.start, 1, 'does not start a second server')
  })
})

test('stop and restart', async () => {
  const { deps, calls, setHealthy } = fakeDeps()
  setHealthy(true)
  await withServer(deps, async (call) => {
    const auth = basic('opencode', PASSWORD)
    const stopped = await call('POST', '/stop', auth)
    assert.equal(stopped.json.server.running, false)
    assert.equal(calls.stop, 1)
    const restarted = await call('POST', '/restart', auth)
    assert.equal(restarted.json.server.running, true)
    assert.equal(calls.stop, 2)
    assert.equal(calls.start, 1)
  })
})

test('only fixed actions exist; wrong methods and unknown paths are rejected', async () => {
  const { deps } = fakeDeps()
  await withServer(deps, async (call) => {
    const auth = basic('opencode', PASSWORD)
    assert.equal((await call('GET', '/start', auth)).status, 405)
    assert.equal((await call('POST', '/exec', auth)).status, 404)
    assert.equal((await call('GET', '/../etc/passwd', auth)).status, 404)
  })
})

test('start without a saved password explains what to do', async () => {
  const { deps } = fakeDeps({ readPassword: () => '' })
  // no password at all: nobody can authenticate, so the launcher stays closed
  await withServer(deps, async (call) => {
    assert.equal((await call('POST', '/start', basic('opencode', ''))).status, 401)
  })
})

test('a server that never becomes healthy is reported as an error', async () => {
  const { deps } = fakeDeps({ startServer: () => {} })
  await withServer(deps, async (call) => {
    const res = await call('POST', '/start', basic('opencode', PASSWORD))
    assert.equal(res.status, 500)
    assert.equal(res.json.ok, false)
  })
})

function pairDeps(pair) {
  const box = { pair }
  const { deps } = fakeDeps({
    readState: () => ({ port: 4096, launcherPort: 4095, name: 'My PC' }),
    readPair: () => box.pair,
    writePair: (next) => { box.pair = next },
  })
  return { deps, box }
}
const liveCode = () => ({ code: '482913', expires: Date.now() + 60_000, fails: 0 })

test('pairing is off unless the installer left a code', async () => {
  const { deps } = fakeDeps()
  await withServer(deps, async (call) => {
    assert.equal((await call('GET', '/pair')).status, 404)
    assert.equal((await call('POST', '/pair', undefined, { code: '000000' })).status, 404)
  })
  const expired = pairDeps({ code: '482913', expires: Date.now() - 1, fails: 0 })
  await withServer(expired.deps, async (call) => {
    assert.equal((await call('POST', '/pair', undefined, { code: '482913' })).status, 404)
  })
})

test('the right code gives the connection details exactly once', async () => {
  const { deps, box } = pairDeps(liveCode())
  await withServer(deps, async (call) => {
    const seen = await call('GET', '/pair')
    assert.deepEqual(seen.json, { ok: true, pairing: true, name: 'My PC' })
    const ok = await call('POST', '/pair', undefined, { code: '482 913' })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.json, { ok: true, name: 'My PC', password: PASSWORD, port: 4096, launcherPort: 4095 })
    assert.equal(box.pair, null)
    assert.equal((await call('POST', '/pair', undefined, { code: '482913' })).status, 404)
  })
})

test('wrong codes never reveal the password and burn the code after five tries', async () => {
  const { deps, box } = pairDeps(liveCode())
  await withServer(deps, async (call) => {
    for (let left = 4; left >= 0; left--) {
      const bad = await call('POST', '/pair', undefined, { code: '111111' })
      assert.equal(bad.status, 403)
      assert.equal(bad.json.left, left)
      assert.equal(bad.json.password, undefined)
    }
    assert.equal(box.pair, null)
    assert.equal((await call('POST', '/pair', undefined, { code: '482913' })).status, 404)
  })
})

test('pairing route does not open the other routes', async () => {
  const { deps } = pairDeps(liveCode())
  await withServer(deps, async (call) => {
    assert.equal((await call('GET', '/status')).status, 401)
    assert.equal((await call('PUT', '/pair')).status, 405)
  })
})


test('pairing does not succeed or consume the code without saved credentials', async () => {
  const { deps, box } = pairDeps(liveCode())
  let password = ''
  deps.readPassword = () => password
  await withServer(deps, async (call) => {
    const missing = await call('POST', '/pair', undefined, { code: '482913' })
    assert.equal(missing.status, 503)
    assert.equal(missing.json.ok, false)
    assert.equal(missing.json.password, undefined)
    assert.ok(box.pair)
    password = PASSWORD
    const restored = await call('POST', '/pair', undefined, { code: '482913' })
    assert.equal(restored.status, 200)
    assert.equal(restored.json.password, PASSWORD)
    assert.equal(box.pair, null)
  })
})

test('hardware route uses existing authentication', async () => {
 const {deps}=fakeDeps({hardware:async()=>({at:123,cpu:{percent:25},gpu:null})})
 await withServer(deps,async call=>{
  assert.equal((await call('GET','/hardware')).status,401)
  const result=await call('GET','/hardware',basic('opencode',PASSWORD))
  assert.equal(result.status,200)
  assert.equal(result.json.cpu.percent,25)
  assert.equal(result.json.gpu,null)
  assert.equal((await call('POST','/hardware',basic('opencode',PASSWORD))).status,404)
 })
})
test('host CPU uses deltas and leaves unsupported sensors unknown',async()=>{
 const {createHardwareSampler}=require('./launcher.js')
 let idle=50,user=50,at=1000
 const system={cpus:()=>[{model:'fake',times:{idle,user}}],totalmem:()=>1000,freemem:()=>300,platform:()=> 'linux',arch:()=> 'x64',uptime:()=>20}
 const sample=createHardwareSampler({system,clock:()=>at,disk:async()=>({blocks:100,bavail:40,bsize:4096})})
 assert.equal((await sample()).cpu.percent,null)
 idle+=75;user+=25;at+=1000
 const value=await sample()
 assert.equal(value.cpu.percent,25)
 assert.equal(value.memory.availableBytes,300)
 assert.equal(value.storage.availableBytes,163840)
 assert.equal(value.temperatureC,null)
})

// ----- request bodies: UTF-8 across chunks, 413 over the limit, JSON null -----
async function withRawServer(deps, fn) {
  const launcher = createLauncher(deps)
  const server = http.createServer((req, res) => { launcher.handle(req, res) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  /** Sends `pieces` (Buffers) as separate writes, 20 ms apart, and resolves with the status and parsed JSON. */
  const post = (route, pieces) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: route, method: 'POST', headers: { Authorization: basic('opencode', PASSWORD) } }, (res) => {
      let text = ''
      res.on('data', (c) => { text += c })
      res.on('end', () => resolve({ status: res.statusCode, json: text ? JSON.parse(text) : null }))
    })
    req.on('error', reject)
    let i = 0
    const next = () => { if (i < pieces.length - 1) { req.write(pieces[i++]); setTimeout(next, 20) } else req.end(pieces[i]) }
    next()
  })
  try { await fn(post) } finally { server.close() }
}

test('a multi-byte character split across two request chunks arrives intact', async () => {
  const seen = []
  const { deps } = fakeDeps({ llm: { llmAction: async (action, model) => { seen.push([action, model]); return { ok: true } } } })
  await withRawServer(deps, async (post) => {
    const model = 'модель-qwen-🙂'
    const body = Buffer.from(JSON.stringify({ model }), 'utf8')
    // cut inside the first Cyrillic letter and inside the 4-byte emoji
    const first = body.indexOf(Buffer.from('м', 'utf8')) + 1
    const emoji = body.indexOf(Buffer.from('🙂', 'utf8')) + 2
    const result = await post('/llm/load', [body.subarray(0, first), body.subarray(first, emoji), body.subarray(emoji)])
    assert.equal(result.status, 200)
    assert.deepEqual(seen, [['load', model]])
  })
})

test('a request body over the limit gets 413 and is not acted on', async () => {
  let calls = 0
  const { deps } = fakeDeps({ llm: { llmAction: async () => { calls++; return { ok: true } } } })
  await withRawServer(deps, async (post) => {
    const big = Buffer.from(JSON.stringify({ model: 'x'.repeat(20_000) }))
    const result = await post('/llm/load', [big.subarray(0, 5000), big.subarray(5000)])
    assert.equal(result.status, 413)
    assert.equal(result.json.ok, false)
    assert.equal(calls, 0)
    const pair = await post('/pair', [Buffer.from(JSON.stringify({ code: '1'.repeat(5000) }))])
    assert.equal(pair.status, 413, 'the unauthenticated pairing route has the same limit')
  })
})

test('a JSON null, a non-object or an empty body is treated as an empty object', async () => {
  const seen = []
  const { deps } = fakeDeps({ llm: {
    llmAction: async (action, model) => { seen.push(['action', action, model]); return { ok: false, error: 'unknown model' } },
    benchmark: async (engine, model) => { seen.push(['benchmark', engine, model]); return { ok: false, error: 'invalid model' } },
  } })
  await withRawServer(deps, async (post) => {
    for (const text of ['null', '[1,2]', '"text"', '', '{broken']) {
      assert.equal((await post('/llm/benchmark', [Buffer.from(text)])).status, 400, `benchmark with ${JSON.stringify(text)}`)
      assert.equal((await post('/llm/unload', [Buffer.from(text)])).status, 400)
    }
    assert.ok(seen.filter((s) => s[0] === 'benchmark').every((s) => s[1] === undefined && s[2] === undefined))
    assert.ok(seen.filter((s) => s[0] === 'action').every((s) => s[2] === ''))
  })
})

test('local model startup is authenticated, uses a model ID only, and reports running state', async () => {
  const seen = []
  const { deps } = fakeDeps({
    llm: { llmStatus: async () => ({ available: false }) },
    llmStartup: {
      state: () => ({ startupConfigured: true, starting: false }),
      ensure: async (model) => { seen.push(model); return { ok: true, started: true } },
    },
  })
  await withServer(deps, async (call) => {
    const auth = basic('opencode', PASSWORD)
    assert.equal((await call('POST', '/llm/ensure', undefined, { model: 'chat' })).status, 401)
    assert.equal((await call('GET', '/llm/ensure', auth)).status, 405)
    assert.deepEqual((await call('GET', '/llm', auth)).json, { ok: true, available: false, startupConfigured: true, starting: false })
    const response = await call('POST', '/llm/ensure', auth, { model: 'chat', executable: 'untrusted' })
    assert.deepEqual(response, { status: 200, json: { ok: true, started: true } })
  })
  assert.deepEqual(seen, ['chat'])
})

test('model idle policy requires authentication and supports an explicit null', async () => {
  const values = []
  const policy = { idleMinutes: 30, activePolicyKnown: false, activeIdleMinutes: null }
  const { deps } = fakeDeps({ llmStartup: {
    policy: () => policy,
    setPolicy: (idleMinutes) => {
      values.push(idleMinutes)
      return idleMinutes === null ? { ok: true, ...policy, idleMinutes } : { ok: false }
    },
  } })
  await withServer(deps, async (call) => {
    const auth = basic('opencode', PASSWORD)
    assert.equal((await call('POST', '/llm/policy', undefined, { idleMinutes: null })).status, 401)
    assert.deepEqual((await call('GET', '/llm/policy', auth)).json, { ok: true, ...policy })
    assert.deepEqual((await call('POST', '/llm/policy', auth, { idleMinutes: null })).json, { ok: true, ...policy, idleMinutes: null })
    assert.equal((await call('POST', '/llm/policy', auth, {})).status, 400)
  })
  assert.deepEqual(values, [null, undefined])
})
