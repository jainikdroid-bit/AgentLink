import { test } from "node:test"
import assert from "node:assert/strict"
import { createMcpConnector } from "../src/lib/mcp-connect.ts"

const input = { name:"sample-tool", url:"https://mcp.context7.com/mcp", directory:"C:/Project QA" }
function fixture() {
  let cfg = { mode:"local", workspaceDir:input.directory, localConnectDir:"C:/QA Bridge" }
  let now = 100
  let version = "1.19.6"
  let status = "connected"
  let failMutation = false
  let invisible = false
  let records = {}
  const requests = []
  const connector = createMcpConnector({
    getConfig:async () => ({ ...cfg }),
    now:() => now,
    nonce:() => "ba0123456789",
    api:async request => {
      requests.push(request)
      if (request.path === "/global/health") return { ok:true, status:200, data:{ healthy:true, version } }
      if (request.method === "GET") return { ok:true, status:200, data:{...records} }
      if (failMutation) throw new Error("untrusted response text")
      if (!invisible) records[request.body.name] = { status }
      return { ok:true, status:200, data:{...records} }
    },
  })
  return { ...connector, requests, records,
    config:(next) => { cfg = {...cfg,...next} },
    clock:(next) => { now = next },
    version:(next) => { version = next },
    status:(next) => { status = next },
    fail:()=>{failMutation=true},
    hide:()=>{invisible=true},
  }
}

test("prepare is read-only and explicit approved connect uses the tested POST body in only the reviewed directory", async () => {
  const x = fixture()
  const prepared = await x.prepareMcpConnection(input)
  assert.deepEqual(prepared, { name:"sample-tool-al-ba0123456789", requestedName:input.name, url:input.url, directory:input.directory, hostLabel:"localhost" })
  assert.ok(Object.isFrozen(prepared))
  assert.deepEqual(x.requests.map(r => [r.method,r.path]), [["GET","/global/health"],["GET","/mcp"]])
  await assert.rejects(x.connectPreparedMcp(prepared, {approved:false}), {code:"not-approved"})
  await assert.rejects(x.connectPreparedMcp({...prepared}, {approved:true}), {code:"invalid-prepared"})
  const outcome = await x.connectPreparedMcp(prepared,{approved:true})
  assert.deepEqual(outcome, { name:prepared.name, status:"connected", persistence:"runtime" })
  const post = x.requests.find(r=>r.method==="POST")
  assert.equal(post.path,"/mcp")
  assert.deepEqual(post.body, {name:prepared.name,config:{type:"remote",url:input.url,enabled:true,oauth:false}})
  assert.ok(x.requests.every(r => r.directory === input.directory && r.requireLocalLoopback === true && r.target === "server"))
  await assert.rejects(x.connectPreparedMcp(prepared,{approved:true}), {code:"invalid-prepared"})
})

test("name conflicts, older protocol, switched project and remote mode fail without mutation", async () => {
  let x=fixture()
  x.records["SAMPLE-TOOL"]={status:"disabled"}
  await assert.rejects(x.prepareMcpConnection(input),{code:"name-exists"})
  assert.equal(x.requests.filter(r=>r.method==="POST").length,0)
  x=fixture()
  x.version("2.0.0")
  await assert.rejects(x.prepareMcpConnection(input),{code:"unsupported-api"})
  x=fixture()
  x.config({mode:"remote"})
  await assert.rejects(x.prepareMcpConnection(input),{code:"remote-unsupported"})
  assert.equal(x.requests.length,0)
  x=fixture()
  const prepared=await x.prepareMcpConnection(input)
  x.config({localConnectDir:"C:/another server"})
  await assert.rejects(x.connectPreparedMcp(prepared,{approved:true}),{code:"changed-scope"})
  assert.equal(x.requests.filter(r=>r.method==="POST").length,0)
})

test("checks collisions after confirmation too; expiration and unsafe endpoints cannot connect", async () => {
  let x=fixture()
  const prepared=await x.prepareMcpConnection(input)
  x.records[prepared.name]={status:"connected"}
  await assert.rejects(x.connectPreparedMcp(prepared,{approved:true}),{code:"name-exists"})
  assert.equal(x.requests.filter(r=>r.method==="POST").length,0)
  x=fixture()
  const expired=await x.prepareMcpConnection(input)
  x.clock(600_000)
  await assert.rejects(x.connectPreparedMcp(expired,{approved:true}),{code:"invalid-prepared"})
  for(const url of [
    "http://mcp.context7.com/mcp","https://127.0.0.1/mcp","https://localhost/mcp","https://mcp.example/mcp",
    "https://[::1]/mcp","https://192.168.10.1/mcp","https://internal.lan/tool","https://site.local/path",
    "https://u:pw@mcp.context7.com/","https://mcp.context7.com/?token=s","https://mcp.context7.com:8443/mcp",
    "https://mcp.context7.com/ghp_abc123","https://mcp.context7.com/%20","https://mcp.context7.com/#{SECRET}",
  ]) await assert.rejects(x.prepareMcpConnection({...input,url}),{code:"invalid-url"})
  for(const directory of ["", "relative/path", "C:/Project/../Other", "\\\\Share\\Stuff"]) {
    await assert.rejects(x.prepareMcpConnection({...input,directory}),{code:"invalid-directory"})
  }
})

test("auth-needed remains explicit and failed verification never retries the mutation or turns OAuth on", async () => {
  let x=fixture()
  x.status("needs_auth")
  const prepared=await x.prepareMcpConnection(input)
  assert.equal((await x.connectPreparedMcp(prepared,{approved:true})).status,"needs_auth")
  assert.equal(x.requests.find(r=>r.method==="POST").body.config.oauth,false)
  for(const inject of [x=>x.fail(),x=>x.hide()]){
    const y=fixture()
    const candidate=await y.prepareMcpConnection(input)
    inject(y)
    await assert.rejects(y.connectPreparedMcp(candidate,{approved:true}),{code:"not-verified"})
    assert.equal(y.requests.filter(r=>r.method==="POST").length,1)
  }
})
