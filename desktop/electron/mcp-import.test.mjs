import test from "node:test"
import assert from "node:assert/strict"
import { exportMcpPreview, previewMcpImport } from "../src/lib/mcp-import.ts"

test("portable Codex and Claude MCP JSON can be previewed without reading dependencies or copying passwords", () => {
  const view=previewMcpImport(JSON.stringify({
    $schema:"https://example.test/mcp-schema",
    hooks:{Stop:[{command:"never execute"}]},
    mcpServers:{
      docs:{type:"streamable-http",url:"https://docs.example.com/mcp"},
      login:{type:"http",url:"https://api.example.com/mcp",headers:{Authorization:"raw-secret-example"}},
      local:{command:"node",args:["${CLAUDE_PLUGIN_ROOT}/run.js"],env:{TOKEN:"secret-two-example"}},
      events:{type:"sse",url:"https://api.example.com/events"}
    }
  }),"json")
  assert.equal(view.recipes[0].url,"https://docs.example.com/mcp")
  assert.deepEqual(view.recipes.map(x=>x.issue),[undefined,"configure-auth","local-review","legacy-sse"])
  assert.doesNotMatch(JSON.stringify(view), /raw-secret|secret-two|run\.js|never execute/)
  assert.deepEqual(JSON.parse(exportMcpPreview(view.recipes,new Set(["0","1","2","3"]))).mcp,{docs:{type:"remote",url:"https://docs.example.com/mcp",enabled:false}})
  assert.deepEqual(JSON.parse(exportMcpPreview(view.recipes,new Set(["0"]),"v2")).mcp,{servers:{docs:{type:"remote",url:"https://docs.example.com/mcp",disabled:true}}})
})

test("Codex TOML imports quoted keys and detects auth without retaining its secret name or value", () => {
  const raw=`
[unrelated]
token = "must-not-copy"
[mcp_servers."remote-docs"]
url="https://docs.example.com/mcp"
[mcp_servers.credentialed]
url="https://auth.example.com/mcp"
bearer_token_env_var = "EXAMPLE_AUTH_SECRET_NAME"
[mcp_servers.local]
command="npx"
args=["foo", "--token", "do-not-export"]
`
  const v=previewMcpImport(raw,"toml")
  assert.equal(v.recipes[0].name,"remote-docs")
  assert.deepEqual(v.recipes.map(x=>x.kind),["remote","remote","local"])
  assert.doesNotMatch(JSON.stringify(v),/EXAMPLE_AUTH|must-not|do-not-export/)
  assert.equal(v.recipes[1].issue,"configure-auth")
})

test("referenced plugin manifests never follow paths, unsafe endpoints and names cannot be exported", () => {
  assert.equal(previewMcpImport('{"mcpServers":"../../.mcp.json"}',"json").manifestOnly,true)
  const v=previewMcpImport('{"mcpServers":{"__proto__":{"url":"https://safe.example.com"},"mine":{"url":"https://local:credential@some.example.com/mcp"},"loopback":{"url":"https://127.0.0.1/mcp"},"templ":{"url":"https://some.example.com/${TOKEN}"},"query":{"url":"https://some.example.com/mcp?token=literal-key"}}}',"json")
  assert.deepEqual(v.recipes.map(x=>x.issue),["invalid-name","manual-address","manual-address","manual-address","manual-address"])
  assert.doesNotMatch(JSON.stringify(v),/literal-key|credential|TOKEN/)
  assert.deepEqual(JSON.parse(exportMcpPreview(v.recipes,new Set(v.recipes.map(x=>x.id)))).mcp,{})
  assert.throws(()=>previewMcpImport("{","json"),/syntax/)
  assert.throws(()=>previewMcpImport(" ".repeat(128*1024+1),"toml"),/size/)
})
