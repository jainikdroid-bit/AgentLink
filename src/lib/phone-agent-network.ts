import { fetch as expoFetch } from "expo/fetch"
import { httpsEndpoint, mcpHttpHint, type PhoneCloud, type PhoneConnector, type PhoneTool } from "./phone-agent-pure"

const MAX_BYTES = 512 * 1024
type Json = Record<string, unknown>
const obj = (v:unknown):Json => v && typeof v === "object" && !Array.isArray(v) ? v as Json : {}
const clientInfo = { name: "AgentLink", version: "1.0" }
const headersFor = (token:string):Record<string,string> => {
  if (token.length>4096 || /[\r\n]/.test(token)) throw Error("Invalid bearer token")
  return { "Content-Type":"application/json", Accept:"application/json, text/event-stream", ...(token?{Authorization:"Bearer "+token}:{}) }
}

// Read only up to the reply matching our RPC ID. Never hold an unbounded SSE stream.
async function post(url:string, headers:Record<string,string>, body:unknown, id?:number):Promise<{value:unknown;session:string|null}> {
  const controller = new AbortController()
  const timer = setTimeout(()=>controller.abort(), 45000)
  try {
    const response = await expoFetch(httpsEndpoint(url), {method:"POST",headers,body:JSON.stringify(body),redirect:"error",signal:controller.signal})
    if (!response.ok) throw Error(mcpHttpHint(response.status))
    const session = response.headers.get("mcp-session-id")
    if (response.status===202 || response.status===204) return {value:null,session}
    if (!response.body) throw Error("Empty response")
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    const isSse = (response.headers.get("content-type")||"").toLowerCase().includes("text/event-stream")
    let bytes=0, pending=""
    const parseEvent=(event:string):unknown=>{
      const data=event.split(/\r?\n/).filter(l=>l.startsWith("data:")).map(l=>l.slice(5).trimStart()).join("\n")
      if(!data)return undefined
      try {const value=JSON.parse(data);if(obj(value).id===id)return value}catch{}
      return undefined
    }
    try {
      while(true){
        const {done,value}=await reader.read()
        if(done)break
        bytes+=value.byteLength
        if(bytes>MAX_BYTES)throw Error("Response exceeds 512 KiB limit")
        pending+=decoder.decode(value,{stream:true})
        if(isSse){
          let match:RegExpExecArray|null
          while((match=/\r?\n\r?\n/.exec(pending))){
            const event=pending.slice(0,match.index);pending=pending.slice(match.index+match[0].length)
            const parsed=parseEvent(event)
            if(parsed!==undefined)return {value:parsed,session}
          }
        }
      }
      pending+=decoder.decode()
      if(isSse){const parsed=parseEvent(pending);if(parsed!==undefined)return {value:parsed,session};throw Error("MCP stream ended without matching response")}
      return {value:JSON.parse(pending),session}
    } finally {controller.abort();void reader.cancel().catch(()=>{})}
  } finally {clearTimeout(timer);controller.abort()}
}
function rpcResult(value:unknown,id:number):Json {
  const r=obj(value)
  if(r.id!==id||r.jsonrpc!=="2.0")throw Error("Invalid MCP JSON-RPC response")
  if(r.error)throw Error("MCP error "+String(obj(r.error).code??"unknown"))
  const result=obj(r.result)
  if(result.resultType==="input_required")throw Error("MCP server requests an interactive continuation (not supported)")
  if(!r.result||typeof r.result!=="object")throw Error("Missing MCP result")
  return result
}
export class PhoneMcpClient {
  private id=0
  private session:string|null=null
  private version:string
  private initialized=false
  constructor(private readonly connector:PhoneConnector){this.version=connector.protocol}
  private headers(method:string, name?:string) {
    return {...headersFor(this.connector.token),"MCP-Protocol-Version":this.version,...(this.session?{"Mcp-Session-Id":this.session}:{}),...(this.version==="2026-07-28"?{"Mcp-Method":method,...(name?{"Mcp-Name":name}:{})}:{})}
  }
  private async init(){
    if(this.initialized)return
    if(this.version==="2026-07-28"){this.initialized=true;return}
    const id=++this.id
    const reply=await post(this.connector.url,headersFor(this.connector.token),{jsonrpc:"2.0",id,method:"initialize",params:{protocolVersion:this.version,capabilities:{},clientInfo}},id)
    const result=rpcResult(reply.value,id)
    if(!["2024-11-05","2025-03-26","2025-06-18","2025-11-25"].includes(String(result.protocolVersion)))throw Error("Unsupported negotiated MCP version")
    this.version=String(result.protocolVersion);this.session=reply.session
    await post(this.connector.url,this.headers("notifications/initialized"),{jsonrpc:"2.0",method:"notifications/initialized"})
    this.initialized=true
  }
  private async rpc(method:string,params:Json={}){
    await this.init()
    const id=++this.id
    const body={jsonrpc:"2.0",id,method,params:{...params,...(this.version==="2026-07-28"?{_meta:{"io.modelcontextprotocol/clientInfo":clientInfo}}:{})}}
    const reply=await post(this.connector.url,this.headers(method,typeof params.name==="string"?params.name:undefined),body,id)
    return rpcResult(reply.value,id)
  }
  async listTools():Promise<PhoneTool[]>{
    const tools:PhoneTool[]=[];let cursor:string|undefined
    for(let page=0;page<4;page++){
      const data=await this.rpc("tools/list",cursor?{cursor}:{})
      if(!Array.isArray(data.tools))throw Error("Invalid MCP tools list")
      for(const entry of data.tools){
        const t=obj(entry)
        if(typeof t.name==="string"&&t.name.length<=160&&t.name.length>0&& !tools.some(x=>x.name===t.name))tools.push({name:t.name,description:typeof t.description==="string"?t.description.slice(0,600):undefined,inputSchema:t.inputSchema})
        if(tools.length>=100)return tools
      }
      cursor=typeof data.nextCursor==="string"&&data.nextCursor.length<4096?data.nextCursor:undefined
      if(!cursor)break
    }
    return tools
  }
  async callTool(name:string,args:Json):Promise<Json>{return this.rpc("tools/call",{name,arguments:args})}
}
export async function cloudPhoneGenerate(config:PhoneCloud,prompt:string):Promise<string>{
  if(!config.model.trim()||config.model.length>200||!config.token.trim())throw Error("Cloud model ID and API key required")
  const reply=await post(config.url,{...headersFor(config.token),Accept:"application/json"},{model:config.model,messages:[{role:"user",content:prompt}],stream:false})
  const choices=obj(reply.value).choices
  const content=Array.isArray(choices)?obj(obj(choices[0]).message).content:null
  if(typeof content!=="string"||!content.trim())throw Error("Cloud model returned no text")
  return content.slice(0,12000)
}
