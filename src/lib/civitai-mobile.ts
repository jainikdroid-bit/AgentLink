/** Public ModelType values from Civitai /api/v1/enums; "all" omits the filter rather than enumerating a subset. */
export const civitaiTypes = [
 "Checkpoint","LORA","LLM","VisionLanguage","VAE","Controlnet","Upscaler","TextualInversion",
 "Hypernetwork","AestheticGradient","LoCon","DoRA","MotionModule","TextEncoder","UNet","CLIPVision",
 "Poses","Wildcards","Workflows","ComfyWorkflows","Detection","CLIP","Other",
] as const
export type CivitaiFilter = typeof civitaiTypes[number] | "all"
export type CivitaiMobileModel = {id:number;name:string;type:string;creator:string;baseModel:string;formats:string[]}
export type CivitaiPage = {models:CivitaiMobileModel[];nextCursor:string|null}
export type CivitaiMobileResult = {ok:true;page:CivitaiPage} | {
 ok:false;code:"invalid"|"private"|"rate"|"service"|"response"|"network"
}
const SITE="https://civitai.com"
const PATH="/api/v1/models"
const MAX_BYTES=2*1024*1024
const unsafeText=/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g

const record=(o:unknown):Record<string,unknown>|null=>typeof o==="object"&&o!==null&&!Array.isArray(o)?o as Record<string,unknown>:null
const clean=(o:unknown,max:number)=>typeof o==="string"?o.replace(unsafeText," ").trim().slice(0,max):""
const validId=(id:unknown):id is number=>typeof id==="number"&&Number.isSafeInteger(id)&&id>0
const validCursor=(o:unknown):o is string=>typeof o==="string"&&/^[a-z0-9._~|:+/=-]{1,250}$/i.test(o)
const validFilter=(filter:unknown):filter is CivitaiFilter=>filter==="all"||civitaiTypes.some(v=>v===filter)

export function civitaiModelPage(id:unknown):string|null {
 return validId(id)?SITE+"/models/"+id:null
}

/** Discard all descriptions, media and download URLs; render only short public metadata. */
export function parseCivitaiPage(body:unknown,filter:CivitaiFilter):CivitaiPage|null {
 const root=record(body)
 if(!Array.isArray(root?.items))return null
 const models:CivitaiMobileModel[]=[]
 const ids=new Set<number>()
 for(const raw of root.items.slice(0,24)){
  const item=record(raw)
  if(!item||item.nsfw!==false||item.mode||(item.availability!==undefined&&item.availability!=="Public"))continue
  if(item.nsfwLevel!==undefined&&(typeof item.nsfwLevel!=="number"||!Number.isInteger(item.nsfwLevel)||item.nsfwLevel<0||item.nsfwLevel>3))continue
  const {id}=item
  const type=clean(item.type,60),name=clean(item.name,140)
  if(!validId(id)||ids.has(id)||!name||!type||(filter!=="all"&&filter.toLowerCase()!==type.toLowerCase()))continue
  const version=Array.isArray(item.modelVersions)?record(item.modelVersions[0]):null
  const formats=new Set<string>()
  for(const rawFile of Array.isArray(version?.files)?version.files.slice(0,24):[]){
   const file=record(rawFile)
   const kind=clean(record(file?.metadata)?.format,24)
   if(typeof file?.name==="string"&&/\.gguf$/i.test(file.name))formats.add("GGUF")
   if(/^[a-z0-9][a-z0-9 _.+-]*$/i.test(kind)&&kind.toUpperCase()!=="GGUF")formats.add(kind)
  }
  models.push({id,name,type,creator:clean(record(item.creator)?.username,60),baseModel:clean(version?.baseModel,70),formats:[...formats].slice(0,5)})
  ids.add(id)
 }
 const cursor=record(root.metadata)?.nextCursor
 return {models,nextCursor:validCursor(cursor)?cursor:null}
}

type CivitaiResponse=Pick<Response,"headers"|"body"|"url"|"status"|"ok"|"redirected">
type CivitaiFetch=(url:string,init:{method:"GET";headers:Record<string,string>;credentials:"omit";redirect:"error";signal:AbortSignal})=>Promise<CivitaiResponse>
async function readCatalogue(response:CivitaiResponse):Promise<unknown>{
 const reader=response.body?.getReader()
 if(!reader)throw new Error("Missing response")
 const chunks:Uint8Array[]=[]
 let bytes=0
 try{
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   bytes+=value.byteLength
   if(bytes>MAX_BYTES){void reader.cancel().catch(()=>{});throw new Error("Response too large")}
   chunks.push(value)
  }
 }finally{reader.releaseLock()}
 const joined=new Uint8Array(bytes)
 let offset=0
 for(const chunk of chunks){joined.set(chunk,offset);offset+=chunk.byteLength}
 return JSON.parse(new TextDecoder().decode(joined))
}

export async function searchCivitaiMobile(input:{query:string;filter:CivitaiFilter;cursor?:string},signal:AbortSignal,request:CivitaiFetch=fetch):Promise<CivitaiMobileResult>{
 const {filter,cursor}=input
 const query=typeof input.query==="string"?input.query.trim():null
 if(!validFilter(filter)||query===null||query.length>80||/[\x00-\x1f\x7f]/.test(query)||(cursor!==undefined&&!validCursor(cursor)))return {ok:false,code:"invalid"}
 const url=SITE+PATH+"?"+new URLSearchParams({nsfw:"false",limit:"24",...(filter!=="all"?{types:filter}:{}),...(query?{query}:{}),...(cursor?{cursor}:{})})
 try{
  const response=await request(url,{method:"GET",credentials:"omit",redirect:"error",headers:{Accept:"application/json"},signal})
  const close=()=>void response.body?.cancel().catch(()=>{})
  if(response.url!==url||response.redirected){close();return {ok:false,code:"response"}}
  if(response.status===401||response.status===403){close();return {ok:false,code:"private"}}
  if(response.status===429){close();return {ok:false,code:"rate"}}
  if(!response.ok){close();return {ok:false,code:"service"}}
  if(Number(response.headers.get("content-length"))>MAX_BYTES||!/^application\/json\b/i.test(response.headers.get("content-type")??"")){
   close();return {ok:false,code:"response"}
  }
  try{
   const page=parseCivitaiPage(await readCatalogue(response),filter)
   if(page&&page.nextCursor===cursor)page.nextCursor=null
   return page?{ok:true,page}:{ok:false,code:"response"}
  }catch{return {ok:false,code:signal.aborted?"network":"response"}}
 }catch{return {ok:false,code:"network"}}
}
