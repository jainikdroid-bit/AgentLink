import {test} from "node:test"
import assert from "node:assert/strict"
import {explainMcpError} from "./mcp-diagnostics.ts"
test("recognizes the GitHub SSE 403 from the app",()=>{
 const a=explainMcpError("SSE error: Non-200 status code (403)",true,"github")
 assert.equal(a.code,"403")
 assert.match(a.description,/Доступ запрещён/)
 assert.match(a.recommendation,/PAT\/OAuth/)
})
test("classifies common HTTP and JSON-RPC failures",()=>{
 for(const code of [400,401,404,405,406,408,409,413,415,422,429,500,502,503,504])assert.equal(explainMcpError("HTTP "+code).code,String(code))
 for(const code of [-32700,-32600,-32601,-32602,-32603])assert.equal(explainMcpError("MCP error "+code).code,String(code))
 assert.equal(explainMcpError("network request failed").code,"NETWORK")
 assert.equal(explainMcpError("request timeout").code,"TIMEOUT")
 assert.equal(explainMcpError("unknown").code,"UNKNOWN")
})
