// Minimal, foreground-only MCP client. The user, never the model, binds the endpoint and tool.
export type PhoneMcpBinding = Readonly<{ endpoint: string; tool: string }>
const VERSION = "2025-11-25"
const VERSIONS = new Set([VERSION,"2025-06-18","2025-03-26"])
const MAX_REPLY = 256 * 1024
type RecordValue = Record<string, unknown>
type McpResponse = Pick<Response,"url"|"redirected"|"ok"|"status"|"headers"|"body">
type McpFetch = (url:string, init:{method:"POST";headers:Record<string,string>;redirect:"error";credentials:"omit";signal:AbortSignal;body:string})=>Promise<McpResponse>
const record = (value: unknown): RecordValue | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null

export function phoneMcpBinding(endpoint: string, tool: string): PhoneMcpBinding {
  const raw = endpoint.trim()
  // Use a narrow grammar in addition to URL checks: older Android RN URL parsing is permissive.
  if (raw.length > 300 || !/^https:\/\/[a-z\d][a-z\d.-]*(?::[1-9]\d{0,4})?\/[a-z\d][a-z\d._~/-]*$/i.test(raw)) {
    throw new Error("Specify an HTTPS MCP endpoint without query or credentials, and one tool name.")
  }
  const parsed = new URL(raw)
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash ||
      parsed.pathname === "/" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(tool.trim())) {
    throw new Error("Specify an HTTPS MCP endpoint without query or credentials, and one tool name.")
  }
  return { endpoint: parsed.href, tool: tool.trim() }
}

/**
 * Validate and execute one manually bound no-argument tool. The annotation is a filter, not evidence
 * that a server is trustworthy; explicit approval must happen before making any request here.
 * The server response is shown to the user, never reinterpreted as instructions.
 */
export async function callPhoneMcpTool(input: PhoneMcpBinding, transport: McpFetch = fetch): Promise<string> {
  const binding = phoneMcpBinding(input.endpoint,input.tool)
  let version = ""
  let session = ""
  let requestId = 0
  const lifetime = new AbortController()
  const timer = setTimeout(() => lifetime.abort(), 15_000)
  const request = async (method: string, params?: object, notify = false): Promise<unknown> => {
    const id = notify ? undefined : ++requestId
    const headers: Record<string,string> = { "Content-Type":"application/json","Accept":"application/json, text/event-stream" }
    if (version) headers["MCP-Protocol-Version"] = version
    if (session) headers["Mcp-Session-Id"] = session
    const res = await transport(binding.endpoint,{
      method:"POST",headers,redirect:"error",credentials:"omit",signal:lifetime.signal,
      body:JSON.stringify({jsonrpc:"2.0",method,id,params}),
    })
    if (!res.ok) throw new Error("MCP HTTP "+res.status)
    if (res.redirected || (res.url && res.url !== binding.endpoint)) throw new Error("MCP endpoint redirected.")
    if (method === "initialize") {
      session = res.headers.get("Mcp-Session-Id") ?? ""
      if (session.length > 256 || !/^[\x21-\x7e]*$/.test(session)) throw new Error("Invalid MCP session identifier.")
    }
    if (notify) {
      if (res.status !== 202) throw new Error("MCP initialization was not accepted.")
      return
    }
    if (res.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new Error("This build supports MCP JSON responses only, not event streams.")
    }
    if (Number(res.headers.get("Content-Length")) > MAX_REPLY) throw new Error("MCP reply is too large.")
    if (!res.body) throw new Error("Missing MCP response body.")
    const reader=res.body.getReader()
    const chunks:Uint8Array[]=[]
    let size=0
    try {
      for (;;) {
        const {done,value}=await reader.read()
        if(done)break
        size+=value.byteLength
        if(size>MAX_REPLY){void reader.cancel().catch(()=>{});throw new Error("MCP reply is too large.")}
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const bytes=new Uint8Array(size)
    let offset=0
    for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.byteLength }
    const obj = record(JSON.parse(new TextDecoder().decode(bytes)))
    if (!obj || obj.jsonrpc !== "2.0" || obj.id !== id || obj.error || !("result" in obj)) {
      throw new Error("The MCP server returned an invalid response or error.")
    }
    return obj.result
  }
  try {
    const init = record(await request("initialize",{protocolVersion:VERSION,capabilities:{},clientInfo:{name:"AgentLink Android",version:"1"}}))
    if (!init || typeof init.protocolVersion !== "string" || !VERSIONS.has(init.protocolVersion) ||
        !record(record(init.capabilities)?.tools)) throw new Error("MCP tools are not available with the supported protocol.")
    version=init.protocolVersion
    await request("notifications/initialized",undefined,true)
    const listed = record(await request("tools/list",{}))
    const matching = Array.isArray(listed?.tools)
      ? listed.tools.map(record).filter(tool => tool?.name === binding.tool) : []
    const tool = matching.length===1 ? matching[0] : null
    const schema = record(tool?.inputSchema)
    if (!schema || schema.type !== "object" || record(tool?.annotations)?.readOnlyHint !== true ||
        (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.length !== 0))) {
      throw new Error("Choose one tool declared read-only and callable without required arguments.")
    }
    const out = record(await request("tools/call",{name:binding.tool,arguments:{}}))
    if (!out || out.isError === true || !Array.isArray(out.content)) throw new Error("The MCP tool did not return a successful result.")
    const content = out.content.map(record).filter(part => part?.type==="text" && typeof part.text==="string")
      .map(part => part!.text as string).join("\n").slice(0,8000)
    return content || "No text result."
  } finally { clearTimeout(timer) }
}
