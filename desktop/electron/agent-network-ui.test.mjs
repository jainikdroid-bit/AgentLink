import { test } from "node:test"
import assert from "node:assert/strict"
import { endpointHost, localMcpEndpoint, searchCandidates } from "../src/lib/agent-network-ui.ts"

test("registry preview uses only public static streamable HTTPS and keeps ports in the host label", () => {
  const valid = "https://mcp.example.com:8443/mcp"
  assert.equal(endpointHost(valid), "mcp.example.com:8443")
  const bad = [
    "http://mcp.example.com", "https://localhost/mcp", "https://foo.local/mcp", "https://127.0.0.1/mcp",
    "https://[::1]/mcp", "https://u:pw@example.com/mcp", "https://mcp.example.com?token=secret",
    "https://mcp.example.com/mcp#fragment", "https://mcp.example.com/sk-secret", "https://mcp.example.com/{variable}",
  ]
  for (const url of bad) assert.equal(endpointHost(url), null, url)
  const rows = searchCandidates([
    {id:"public/demo",title:"Supported",remotes:[
      {type:"streamable-http",url:valid,requiresConfiguration:false},
      {type:"streamable-http",url:valid,requiresConfiguration:false},
      {type:"sse",url:"https://mcp.example.com/sse",requiresConfiguration:false},
      {type:"streamable-http",url:"https://mcp.example.com/templated",requiresConfiguration:true},
    ]},
    {id:"private/demo",title:"Not installed",remotes:[{type:"streamable-http",url:bad[3],requiresConfiguration:false}]},
  ])
  assert.equal(rows.length,2)
  assert.equal(rows[0].url,valid)
  assert.equal(rows[1].url,"")
})

test("local connection details appear only for a valid listening loopback port and preserve provider ID as path data", () => {
  const state={proxy:{enabled:true,listening:true,port:50123},installed:[]}
  assert.equal(localMcpEndpoint(state,"publisher/test"),"http://127.0.0.1:50123/mcp/publisher%2Ftest")
  assert.equal(localMcpEndpoint({ ...state, proxy:{...state.proxy,listening:false} },"x"),null)
  assert.equal(localMcpEndpoint({ ...state, proxy:{...state.proxy,port:70000} },"x"),null)
  assert.equal(localMcpEndpoint(null,"x"),null)
})
