// Local model control for the launcher: is the llama.cpp server (router mode) up, which models does it
// know, which are loaded in memory, and load/unload one. The phone calls the launcher (password checked
// there); this module only talks to the model server on the computer itself.
//   GET  <base>/v1/models          -> { data: [{ id, status: { value: "loaded" | "unloaded" | "loading" } }] }
//   POST <base>/models/load|unload -> { success: true }
'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')

const DEFAULT_BASE = process.env.OPENCODE_CONNECT_LLM_URL || 'http://127.0.0.1:8080'
const STATUS_TIMEOUT_MS = 3000
const ACTION_TIMEOUT_MS = 120_000 // loading a big model from disk can take a minute

async function call(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { ...init, redirect:'error', signal: controller.signal })
    const text = await response.text()
    let body = null
    try { body = text ? JSON.parse(text) : null } catch { /* not JSON */ }
    return { status: response.status, body }
  } finally {
    clearTimeout(timer)
  }
}

/** { available: false } when no model server answers; otherwise the models and their memory state. */
async function llmStatus({ fetchImpl = fetch, base = DEFAULT_BASE } = {}) {
  try {
    const { status, body } = await call(fetchImpl, `${base}/v1/models`, { method: 'GET' }, STATUS_TIMEOUT_MS)
    if (status !== 200 || !body || !Array.isArray(body.data)) return { available: false }
    const models = body.data
      .filter((m) => m && typeof m.id === 'string')
      .map((m) => ({ id: m.id, state: m.status && typeof m.status.value === 'string' ? m.status.value : 'unknown' }))
    return { available: true, models }
  } catch {
    return { available: false }
  }
}

/** Loads or unloads one model. Only ids the server itself reports are accepted. */
async function llmAction(action, model, { fetchImpl = fetch, base = DEFAULT_BASE } = {}) {
  if (action !== 'load' && action !== 'unload') return { ok: false, error: 'unknown action' }
  const current = await llmStatus({ fetchImpl, base })
  if (!current.available) return { ok: false, error: 'no model server' }
  if (!current.models.some((m) => m.id === model)) return { ok: false, error: 'unknown model' }
  try {
    const { status, body } = await call(fetchImpl, `${base}/models/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model }) }, ACTION_TIMEOUT_MS)
    if (status >= 200 && status < 300 && (!body || body.success !== false)) return { ok: true }
    return { ok: false, error: (body && (body.error && (body.error.message || body.error))) || `model server answered ${status}` }
  } catch (error) {
    return { ok: false, error: error && error.name === 'AbortError' ? 'timeout' : String(error && error.message || error) }
  }
}

const OLLAMA_BASE=process.env.AGENTLINK_OLLAMA_URL||'http://127.0.0.1:11434'
function rate(n,ms,scale){return typeof n==='number'&&Number.isFinite(n)&&n>=0&&typeof ms==='number'&&Number.isFinite(ms)&&ms>0?n*scale/ms:null}
async function benchmarkModels({fetchImpl=fetch,base=DEFAULT_BASE,ollama=OLLAMA_BASE}={}){
 const result=[]
 const llama=await llmStatus({fetchImpl,base})
 if(llama.available)for(const model of llama.models)result.push({engine:'llama.cpp',id:model.id,state:model.state})
 try{
  const {status,body}=await call(fetchImpl,ollama+'/api/tags',{method:'GET'},STATUS_TIMEOUT_MS)
  if(status===200&&Array.isArray(body?.models))for(const model of body.models)if(typeof model.name==='string')result.push({engine:'ollama',id:model.name,state:'unknown'})
 }catch{}
 return result
}
let benchmarking=false
async function benchmark(engine,model,{fetchImpl=fetch,base=DEFAULT_BASE,ollama=OLLAMA_BASE}={}){
 if(benchmarking)return {ok:false,error:'benchmark already running'}
 if(!['llama.cpp','ollama'].includes(engine)||typeof model!=='string'||model.length>300)return {ok:false,error:'invalid model'}
 benchmarking=true
 try{
  const models=await benchmarkModels({fetchImpl,base,ollama})
  if(!models.some(m=>m.engine===engine&&m.id===model))return {ok:false,error:'unknown model'}
  const prompt='Explain in plain words why testing small functions helps software quality. Continue with examples.'
  const init=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  const start=Date.now()
  const {status,body}=engine==='ollama'
    ?await call(fetchImpl,ollama+'/api/generate',init({model,prompt,stream:false,options:{num_predict:64,temperature:0}}),120000)
    :await call(fetchImpl,base+'/completion',init({model,prompt,n_predict:64,stream:false,temperature:0}),120000)
  if(status!==200||!body)return {ok:false,error:'model benchmark failed (HTTP '+status+')'}
  const t=body.timings||{}
  return {ok:true,engine,model,at:Date.now(),elapsedMs:Date.now()-start,
   promptPerSecond:engine==='ollama'?rate(body.prompt_eval_count,body.prompt_eval_duration,1e9):(typeof t.prompt_per_second==='number'&&Number.isFinite(t.prompt_per_second)?t.prompt_per_second:rate(t.prompt_n,t.prompt_ms,1000)),
   generationPerSecond:engine==='ollama'?rate(body.eval_count,body.eval_duration,1e9):(typeof t.predicted_per_second==='number'&&Number.isFinite(t.predicted_per_second)?t.predicted_per_second:rate(t.predicted_n,t.predicted_ms,1000))}
 }catch{return {ok:false,error:'model benchmark unavailable or timed out'}}finally{benchmarking=false}
}

// The owner configures this at the computer; paired devices may request an ID,
// but never provide an executable, arguments, or URL to the launcher.
function startupEndpoint(base) {
  try {
    const url = new URL(base)
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    const port = Number(url.port || 80)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null
    return { base: 'http://127.0.0.1:' + port, port }
  } catch { return null }
}

function startupSpec(input) {
  if (!input || typeof input.executable !== 'string' || input.executable.length > 1024 ||
    !/^[a-z]:[\\/][^:*?"<>|\u0000-\u001f]+$/i.test(input.executable) ||
    path.win32.basename(input.executable).toLowerCase() !== 'llama-server.exe' ||
    !Array.isArray(input.args) || input.args.length > 96 ||
    input.args.some(arg => typeof arg !== 'string' || arg.length > 4096 ||
      /[\u0000-\u001f]/.test(arg) || /^--(?:host|port|sleep-idle-seconds)(?:=|$)/i.test(arg))) return null
  return { executable: input.executable, args: [...input.args] }
}

function createLlmStartup({
  dir,
  base = DEFAULT_BASE,
  platform = process.platform,
  readConfig = (file) => {
    if (fs.statSync(file).size > 32_768) return null
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  },
  readPolicy = file => JSON.parse(fs.readFileSync(file, 'utf8')),
  savePolicy = (file, policy) => {
    const temp = file + '.' + crypto.randomUUID() + '.tmp'
    try {
      fs.writeFileSync(temp, JSON.stringify(policy) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      fs.renameSync(temp, file)
    } finally { fs.rmSync(temp, { force: true }) }
  },
  launch = spawn,
  status = options => llmStatus(options),
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  clock = () => performance.now(),
  timeoutMs = 45_000,
} = {}) {
  const endpoint = startupEndpoint(base)
  let pending = null
  let active = null
  const policyFile = dir ? path.join(dir, 'llm-idle-policy.json') : ''
  const validIdle = value => value === null || (Number.isInteger(value) && value >= 1 && value <= 1440)
  function idleMinutes() {
    try {
      const value = readPolicy(policyFile)?.idleMinutes
      return validIdle(value) ? value : 30
    } catch { return 30 }
  }
  function policy() {
    return { idleMinutes: idleMinutes(), activePolicyKnown: !!active, activeIdleMinutes: active?.idleMinutes ?? null }
  }
  function setPolicy(value) {
    if (!validIdle(value)) return { ok: false, error: 'idleMinutes must be null or a whole number from 1 to 1440' }
    if (!policyFile || platform !== 'win32') return { ok: false, error: 'idle policy is only supported for Windows model startup' }
    try {
      savePolicy(policyFile, { idleMinutes: value })
      return { ok: true, ...policy() }
    } catch {
      return { ok: false, error: 'could not save the model idle policy' }
    }
  }

  function spec() {
    if (platform !== 'win32' || !dir || !endpoint) return null
    try { return startupSpec(readConfig(path.join(dir, 'llm-runtime.json'))) } catch { return null }
  }

  const state = () => ({ startupConfigured: !!spec(), starting: !!pending, ...policy() })

  function ensure(model) {
    if (typeof model !== 'string' || model.length < 1 || model.length > 300 ||
      /[\u0000-\u001f]/.test(model)) return Promise.resolve({ ok: false, error: 'invalid model' })
    if (!endpoint) return Promise.resolve({ ok: false, error: 'on-demand startup requires a loopback model server' })
    if (pending) {
      return model === pending.model ? pending.promise :
        Promise.resolve({ ok: false, error: 'another local model is starting' })
    }

    async function run() {
      const match = list => list.models?.some(item => item.id === model)
      const current = await status({ base: endpoint.base })
      if (current.available) return match(current) ? { ok: true, started: false } : { ok: false, error: 'unknown model' }
      const config = spec()
      if (!config) return { ok: false, error: 'local model startup is not configured on this computer' }
      const idle = idleMinutes()
      const args = [...config.args, '--host', '127.0.0.1', '--port', String(endpoint.port), '--sleep-idle-seconds', idle === null ? '-1' : String(60 * idle)]
      let child
      try {
        const env = { ...process.env }
        delete env.OPENCODE_SERVER_PASSWORD
        child = launch(config.executable, args, {
          cwd: path.win32.dirname(config.executable),
          env, shell: false, windowsHide: true, stdio: 'ignore',
        })
      } catch {
        return { ok: false, error: 'could not start llama.cpp' }
      }
      let done = false
      let code = null
      const clearActive = () => { if (active?.child === child) active = null }
      child.once('error', () => { done = true; clearActive() })
      child.once('exit', value => { done = true; code = value; clearActive() })
      child.unref()
      const deadline = clock() + timeoutMs
      while (!done && clock() < deadline) {
        const live = await status({ base: endpoint.base })
        if (!done && live.available) {
          active = { child, idleMinutes: idle }
          return match(live) ? { ok: true, started: true } : { ok: false, error: 'unknown model' }
        }
        if (!done && clock() < deadline) await sleep(350)
      }
      if (!done) {
        try { child.kill() } catch { /* it may have just exited; never stop an unrelated process */ }
        return { ok: false, error: 'llama.cpp did not become ready in time' }
      }
      return { ok: false, error: 'llama.cpp exited before it became ready' + (Number.isInteger(code) ? ' (code ' + code + ')' : '') }
    }

    const request = { model, promise: null }
    pending = request
    request.promise = Promise.resolve().then(run).catch(() => ({ ok: false, error: 'could not check local model startup' }))
      .finally(() => { if (pending === request) pending = null })
    return request.promise
  }
  return { state, ensure, policy, setPolicy }
}

module.exports = { llmStatus, llmAction, DEFAULT_BASE, benchmarkModels, benchmark, createLlmStartup }
