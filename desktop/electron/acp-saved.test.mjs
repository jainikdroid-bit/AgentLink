import { test } from "node:test"
import assert from "node:assert/strict"
import { desktopAcpHostKey, desktopAcpHostLabel, findLiveSavedAcp, listDesktopSavedAcp, startDesktopSavedAcp } from "../src/lib/acp-saved.ts"
import { initialAcpState, nextHandshakeStep, reduceAcp } from "../src/lib/acp-protocol.ts"

const saved = { agent:"codex", cwd:"C:/Projects/A", sessionId:"saved-123", at:1234, loadSession:true }
const reply = (data) => ({ ok:true, status:200, data })

test("saved listing rejects legacy launcher before any process starts", async () => {
  const calls = []
  const api = async request => { calls.push(request); return reply({sessions:[saved]}) }
  await assert.rejects(listDesktopSavedAcp(api), {code:"unsupported"})
  assert.deepEqual(calls, [{target:"launcher", path:"/acp/saved", method:"GET", timeoutMs:8000}])
  assert.deepEqual(await listDesktopSavedAcp(async () => reply({resumeStartSupported:true,sessions:[saved,{},saved,{...saved,cwd:"relative"}]})), [saved])
})

test("uses saved folder and ID, and authorizes cleanup only for explicitly fresh bridge IDs", async () => {
  const calls = []
  const api = async request => {
    calls.push(request)
    return reply({id:"bridge-9", name:"Codex", cwd:"c:\\projects\\a", savedSessionId:saved.sessionId, reused:false})
  }
  assert.equal((await startDesktopSavedAcp(api, saved)).id, "bridge-9")
  assert.deepEqual(calls[0], {target:"launcher",path:"/acp/start",method:"POST",timeoutMs:30_000,
    body:{agent:"codex",cwd:"C:/Projects/A",savedSessionId:"saved-123"}})
  await assert.rejects(startDesktopSavedAcp(async () => reply({id:"new-id",cwd:saved.cwd}), saved),
    error => error.code === "invalid" && error.freshBridgeId === undefined)
  await assert.rejects(startDesktopSavedAcp(async () => reply({reused:false,id:"fresh-id",cwd:"C:/Other",savedSessionId:saved.sessionId}), saved),
    error => error.code === "invalid" && error.freshBridgeId === "fresh-id")
})

test("reuse requires same backend agent, saved ID and canonical path while running", () => {
  const common = { agent:"codex", sessionId:saved.sessionId, cwd:saved.cwd, exited:false }
  const dead = {...common, id:"done",exited:true}
  const wrong = {...common,id:"wrong",cwd:"C:/Projects/B"}
  const otherAgent = {...common,id:"other",agent:"antigravity"}
  const otherChat = {...common,id:"other-chat",sessionId:"different"}
  const exact = {...common,id:"exact",cwd:"c:\\projects\\a"}
  assert.equal(findLiveSavedAcp([dead,wrong,otherAgent,otherChat,exact],saved), exact)
  assert.equal(findLiveSavedAcp([dead,wrong,otherAgent,otherChat],saved), undefined)
})

test("host identity ignores global workspace but rejects changed launcher and avoids credential labels", () => {
  const cfg = { mode:"remote",localConnectDir:"",remoteLauncherUrl:"http://user:pass@example.org:4095",remoteServerUrl:"http://example.org:4096",remoteLauncherPort:4095,remoteUsername:"demo",workspaceDir:"a" }
  assert.equal(desktopAcpHostKey(cfg), desktopAcpHostKey({...cfg,workspaceDir:"b"}))
  assert.notEqual(desktopAcpHostKey(cfg), desktopAcpHostKey({...cfg,remoteLauncherUrl:"https://another.example"}))
  assert.equal(desktopAcpHostLabel(cfg), "example.org:4095")
})

test("native resume waits for live, replays both participants and never silently falls back to session/new", () => {
  let state = {...initialAcpState,handshake:"initialized",loadSession:true}
  assert.equal(nextHandshakeStep(state,saved.cwd,undefined,saved.sessionId),null)
  state=reduceAcp(state,{kind:"live"})
  assert.equal(nextHandshakeStep({...state,loadSession:false},saved.cwd,undefined,saved.sessionId),null)
  const request = nextHandshakeStep(state,saved.cwd,undefined,saved.sessionId)
  assert.equal(request.method,"session/load")
  assert.deepEqual(request.params,{sessionId:saved.sessionId,cwd:saved.cwd,mcpServers:[]})
  state=reduceAcp(state,{kind:"sent",msg:request})
  for (const [sessionUpdate,text] of [["user_message_chunk","My old question"],["agent_message_chunk","Old answer"]]) {
    state=reduceAcp(state,{kind:"out",msg:{jsonrpc:"2.0",method:"session/update",params:{sessionId:saved.sessionId,update:{sessionUpdate,content:{type:"text",text}}}}})
  }
  state=reduceAcp(state,{kind:"out",msg:{jsonrpc:"2.0",id:request.id,result:{}}})
  assert.equal(state.handshake,"done")
  assert.equal(state.sessionId,saved.sessionId)
  assert.deepEqual(state.items.map(x=>[x.type,x.text]),[["user","My old question"],["agent","Old answer"]])
  assert.equal(nextHandshakeStep({...initialAcpState,replaying:false,streamGap:true},"C:/A"),null)
  assert.equal(nextHandshakeStep({...initialAcpState,replaying:false,handshake:"initialized"},"C:/A").method,"session/new")
})
