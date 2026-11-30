import {fetch as expoFetch} from "expo/fetch"
import {httpsEndpoint} from "./phone-agent-pure"
export type CatalogEntry={name:string;description:string;url?:string;version?:string;source:"curated"|"registry";notes?:string;localPackage?:"filesystem"}
export const MCP_PRESETS:CatalogEntry[]=[
 {name:"Filesystem",description:"File tools in an explicitly selected workspace",version:"2.4.0",source:"curated",localPackage:"filesystem",notes:"npm · Node.js 24+ · stdio"},
 {name:"GitHub",description:"Repositories, issues and pull requests",url:"https://api.githubcopilot.com/mcp/readonly",source:"curated",notes:"Read-only · PAT/OAuth"},
 {name:"Context7",description:"Current library documentation",url:"https://mcp.context7.com/mcp",source:"curated",notes:"May require API key"},
]
export function registryEntries(raw:unknown):CatalogEntry[]{
 const envelope=raw as {servers?:unknown[]}
 if(!Array.isArray(envelope?.servers))return []
 return envelope.servers.slice(0,50).flatMap(item=>{
  const entry=item as {server?:{name?:unknown;description?:unknown;version?:unknown;remotes?:unknown[]};_meta?:Record<string,{status?:string}>}
  const s=entry?.server
  if(!s||typeof s.name!=="string"||s.name.length>200)return []
  const status=entry._meta?.["io.modelcontextprotocol.registry/official"]?.status
  if(status&&status!=="active")return []
  const remotes=Array.isArray(s.remotes)?s.remotes:[]
  const urls=remotes.flatMap(r=>{
   const remote=r as {type?:string;url?:string;headers?:unknown[];variables?:unknown}
   if(remote?.type!=="streamable-http"||typeof remote.url!=="string"||/[{}]/.test(remote.url)||remote.variables||remote.headers?.length)return []
   try{return [httpsEndpoint(remote.url)]}catch{return []}
  })
  const base={name:s.name,description:typeof s.description==="string"?s.description.slice(0,600):"",version:typeof s.version==="string"?s.version.slice(0,80):undefined,source:"registry" as const}
  return urls.length?[...new Set(urls)].slice(0,3).map(url=>({...base,url})): [base]
 })
}
export async function searchMcpRegistry(query:string):Promise<CatalogEntry[]>{
 const q=query.trim()
 if(q&&Array.from(q).length<3)throw Error("HTTP 422: search must contain at least three characters")
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000)
 try{
  const response=await expoFetch("https://registry.modelcontextprotocol.io/v0.1/servers?version=latest&limit=50"+(q?"&search="+encodeURIComponent(q):""),{signal:controller.signal,redirect:"error",headers:{Accept:"application/json"}})
  if(!response.ok)throw Error("HTTP "+response.status)
  if(!response.body)throw Error("Empty registry response")
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,raw=""
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>1024*1024)throw Error("Registry response exceeds 1 MiB");raw+=decoder.decode(value,{stream:true})}return registryEntries(JSON.parse(raw+decoder.decode()))}
  finally{controller.abort();void reader.cancel().catch(()=>{})}
 }finally{clearTimeout(timer);controller.abort()}
}
