import {test} from "node:test"
import assert from "node:assert/strict"
import {civitaiModelPage,civitaiTypes,parseCivitaiPage,searchCivitaiMobile} from "./civitai-mobile.ts"

const sample={id:123,name:"A\u202e model",type:"LLM",nsfw:false,nsfwLevel:1,availability:"Public",
 creator:{username:"test"},description:"<script>ignore</script>",modelVersions:[{baseModel:"Qwen",
  images:[{url:"https://image.civitai.com/hidden"}],files:[{name:"model.gguf",downloadUrl:"https://other.invalid/file",metadata:{format:"GGUF"}}]}]}

test("all ignores only invalid or restricted listings, not future model types",()=>{
 const data={items:[sample,{...sample,id:56,type:"NewModelType"},{...sample,id:123},
  {...sample,id:3,nsfw:true},{...sample,id:4,nsfwLevel:8},{...sample,id:5,availability:"Private"},
  {...sample,id:6,mode:"Archived"},{...sample,id:7,nsfw:undefined}],metadata:{nextCursor:"5|190|429",nextPage:"https://untrusted.invalid"}}
 const result=parseCivitaiPage(data,"all")
 assert.deepEqual(result?.models,[
  {id:123,name:"A  model",type:"LLM",creator:"test",baseModel:"Qwen",formats:["GGUF"]},
  {id:56,name:"A  model",type:"NewModelType",creator:"test",baseModel:"Qwen",formats:["GGUF"]},
 ])
 assert.equal(result?.nextCursor,"5|190|429")
 assert.equal(parseCivitaiPage(data,"LLM")?.models.length,1)
 assert.equal(parseCivitaiPage({}, "all"),null)
 assert.equal(parseCivitaiPage({...data,metadata:{nextCursor:"https://evil.invalid?a=1"}}, "all")?.nextCursor,null)
 assert.equal(civitaiModelPage(123),"https://civitai.com/models/123")
 for(const value of [0, -1, 9999999999999999, "42", "https://evil.invalid"])assert.equal(civitaiModelPage(value),null)
})

test("sends a bounded public metadata GET with exact type and safe page cursor",async()=>{
 assert.ok(civitaiTypes.includes("LLM"))
 const signal=new AbortController().signal
 for(const filter of ["all","LLM"] as const){
  const found=await searchCivitaiMobile({query:"a & b",filter,cursor:"a|x"},signal,async(url,init)=>{
   const params=new URL(url)
   assert.equal(params.origin,"https://civitai.com")
   assert.equal(params.pathname,"/api/v1/models")
   assert.equal(params.searchParams.get("nsfw"),"false")
   assert.equal(params.searchParams.get("query"),"a & b")
   assert.equal(params.searchParams.get("types"),filter==="all"?null:filter)
   assert.equal(params.searchParams.get("cursor"),"a|x")
   assert.deepEqual(init,{method:"GET",credentials:"omit",redirect:"error",headers:{Accept:"application/json"},signal})
   const response=new Response(JSON.stringify({items:[sample],metadata:{nextCursor:"a|x"}}),{headers:{"content-type":"application/json"}})
   Object.defineProperty(response,"url",{value:url})
   return response
  })
  assert.ok(found.ok)
  assert.equal(found.page.nextCursor,null)
  assert.equal(found.page.models.length,1)
 }
})

test("bad network and malformed payloads map to bounded generic errors",async()=>{
 const signal=new AbortController().signal
 const run=(status:number,body:string,contentType="application/json",expectedOrigin=true)=>
  searchCivitaiMobile({query:"",filter:"all"},signal,async (url)=>{
   const response=new Response(body,{status,headers:{"content-type":contentType}})
   Object.defineProperty(response,"url",{value:expectedOrigin?url:"https://foreign.invalid"})
   return response
  })
 assert.deepEqual(await run(401,"{}"),{ok:false,code:"private"})
 assert.deepEqual(await run(429,"{}"),{ok:false,code:"rate"})
 assert.deepEqual(await run(500,"{}"),{ok:false,code:"service"})
 assert.deepEqual(await run(200,"{}","text/html"),{ok:false,code:"response"})
 assert.deepEqual(await run(200,"{}","application/json",false),{ok:false,code:"response"})
 assert.deepEqual(await run(200,"x".repeat(2*1024*1024+1)),{ok:false,code:"response"})
 assert.deepEqual(await searchCivitaiMobile({query:"",filter:"LLM",cursor:"http://foreign.invalid?x=y"},signal,async()=>assert.fail()),{ok:false,code:"invalid"})
})
