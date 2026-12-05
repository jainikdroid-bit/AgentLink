import { strict as assert } from "node:assert"
import { test } from "node:test"
import { callPhoneMcpTool, phoneMcpBinding } from "./phone-mcp.ts"

const ENDPOINT="https://tools.example.test/mcp"
const TOOL="health_status"
function server(options: {readOnly?: boolean; required?:string[]; wrongID?:boolean; eventStream?:boolean}={}) {
  const methods:string[]=[]
  const transport: typeof fetch = async (url, init) => {
    assert.equal(url,ENDPOINT)
    assert.equal(init?.credentials,"omit")
    assert.equal(init?.redirect,"error")
    const body=JSON.parse(init?.body as string)
    const headers=new Headers(init?.headers)
    methods.push(body.method)
    if(body.method!=="initialize"){
      assert.equal(headers.get("Mcp-Session-Id"),"fixture")
      assert.equal(headers.get("MCP-Protocol-Version"),"2025-11-25")
    }
    if(body.method==="notifications/initialized"){
      assert.equal(body.id,undefined)
      return new Response(null,{status:202})
    }
    const result = body.method==="initialize"?{protocolVersion:"2025-11-25",capabilities:{tools:{}}}:
      body.method==="tools/list"?{tools:[{name:TOOL,annotations:{readOnlyHint:options.readOnly??true},inputSchema:{type:"object",required:options.required??[]}}]}:
      {content:[{type:"text",text:"Fixture health OK"}]}
    if(body.method==="tools/call") assert.deepEqual(body.params,{name:TOOL,arguments:{}})
    return new Response(JSON.stringify({jsonrpc:"2.0",id:options.wrongID?999:body.id,result}),{
      headers:{"Content-Type":options.eventStream?"text/event-stream":"application/json","Mcp-Session-Id":"fixture"},
    })
  }
  return {methods,transport}
}

test("user-bound MCP executes one explicit no-argument call after initialization and discovery", async () => {
  const s=server()
  assert.equal(await callPhoneMcpTool(phoneMcpBinding(ENDPOINT,TOOL),s.transport),"Fixture health OK")
  assert.deepEqual(s.methods,["initialize","notifications/initialized","tools/list","tools/call"])
})

test("unknown tool name, write hint, or required model arguments never dispatch tools/call",async()=>{
  for(const [name,opts] of [["unknown",{}],[TOOL,{readOnly:false}],[TOOL,{required:["path"]}]] as const){
    const s=server({...opts,...("required" in opts?{required:[...opts.required]}:{})})
    await assert.rejects(callPhoneMcpTool(phoneMcpBinding(ENDPOINT,name),s.transport),/read-only/)
    assert.equal(s.methods.includes("tools/call"),false)
  }
})

test("rejects malformed or non-JSON responses without further requests",async()=>{
  for(const options of [{wrongID:true},{eventStream:true}]){
    const s=server(options)
    await assert.rejects(callPhoneMcpTool(phoneMcpBinding(ENDPOINT,TOOL),s.transport))
    assert.deepEqual(s.methods,["initialize"])
  }
})

test("rejects unsafe endpoints, embedded secrets, and arbitrary tool names",()=>{
  for(const url of ["http://tools.example.test/mcp","file:///tmp/mcp","https://u:pw@test.test/mcp","https://test.test/mcp?token=secret","https://test.test/mcp#fragment"]){
    assert.throws(()=>phoneMcpBinding(url,TOOL))
  }
  assert.throws(()=>phoneMcpBinding(ENDPOINT,"../something"))
})
