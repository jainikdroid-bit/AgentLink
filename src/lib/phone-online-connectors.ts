export type PhoneOnlineAction =
 | { tool:"github_public_repo"; repo:string }
 | { tool:"open_trusted_https"; url:string }

const GITHUB_PATTERN = /^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_.-]{1,100}$/i
export const trustedBrowserHosts = ["github.com", "huggingface.co", "docs.github.com", "developer.android.com", "developer.mozilla.org", "docs.python.org", "openwrt.org"] as const
const BROWSER_HOSTS = new Set<string>(trustedBrowserHosts)
const BAD_TEXT = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g

export function publicRepoName(value:string):string|null {
 const name=value.trim()
 return GITHUB_PATTERN.test(name)&&![".",".."].includes(name.split("/")[1])?name:null
}

/** User-entered destinations only; no localhost, IPs, redirects encoded in queries, URL credentials, or guessed hosts. */
export function trustedBrowserUrl(value:string):string|null {
 const raw=value.trim()
 if(raw.length>512||!/^https:\/\/[a-z.]+(?:\/[a-z0-9._~/-]*)?$/i.test(raw))return null
 try{
  const url = new URL(raw)
  if(!BROWSER_HOSTS.has(url.hostname)||raw.split("/").some(part=>part==="."||part==="..")||url.pathname.startsWith("//"))return null
  return url.href
 }catch{return null}
}

export type PublicRepoMetadata = {
 name:string; url:string; description:string; defaultBranch:string; language:string;
 stars:number|null; forks:number|null; archived:boolean; license:string
}

function clean(value:unknown, length:number):string {
 return typeof value==="string"?value.replace(BAD_TEXT," ").trim().slice(0,length):""
}
const asCount = (value:unknown):number|null => typeof value==="number"&&Number.isSafeInteger(value)&&value>=0?value:null
const API_HOST = "https://api.github.com"
const MAX_BYTES = 64*1024
type GithubResponse = Pick<Response,"url"|"redirected"|"ok"|"status"|"headers"|"body">
type GithubFetch = (url:string, init:{method:"GET";headers:Record<string,string>;redirect:"error";credentials:"omit";signal:AbortSignal})=>Promise<GithubResponse>

async function githubBody(response:GithubResponse):Promise<string> {
 if(Number(response.headers.get("content-length"))>MAX_BYTES||!response.body){
  void response.body?.cancel().catch(()=>{})
  throw new Error("Missing or oversized GitHub response.")
 }
 const reader=response.body.getReader()
 const chunks:Uint8Array[]=[]
 let size=0
 try {
  for (;;) {
   const {done,value}=await reader.read()
   if(done)break
   size+=value.byteLength
   if(size>MAX_BYTES){void reader.cancel().catch(()=>{});throw new Error("GitHub response exceeded the size limit.")}
   chunks.push(value)
  }
 } finally { reader.releaseLock() }
 const bytes=new Uint8Array(size)
 let offset=0
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return new TextDecoder().decode(bytes)
}

/** Fixed GitHub API and a single public repository. Does not read code, secrets or private metadata. */
export async function readPublicGithubRepo(repo:string, signal:AbortSignal, request:GithubFetch=fetch):Promise<PublicRepoMetadata> {
 const name=publicRepoName(repo)
 if(!name)throw new Error("Invalid public GitHub repository.")
 const url=API_HOST+"/repos/"+name
 const response=await request(url,{method:"GET",headers:{Accept:"application/vnd.github+json"},redirect:"error",credentials:"omit",signal})
 if(response.url.toLowerCase()!==url.toLowerCase()||response.redirected){
  void response.body?.cancel().catch(()=>{})
  throw new Error("GitHub redirected this request. Enter the current repository name.")
 }
 if(!response.ok){
  void response.body?.cancel().catch(()=>{})
  throw new Error(response.status===404?"Public repository not found.":response.status===403||response.status===429?"GitHub temporarily refused this public request.":`GitHub returned HTTP ${response.status}.`)
 }
 const data=JSON.parse(await githubBody(response))
 const canonical=typeof data?.full_name==="string"?publicRepoName(data.full_name):null
 if(!canonical||canonical.toLowerCase()!==name.toLowerCase()||data.private!==false||data.visibility&&data.visibility!=="public"){
  throw new Error("GitHub did not return this exact public repository.")
 }
 return {name:canonical,url:"https://github.com/"+canonical,description:clean(data.description,280),
  defaultBranch:clean(data.default_branch,100),language:clean(data.language,40),stars:asCount(data.stargazers_count),
  forks:asCount(data.forks_count),archived:data.archived===true,license:clean(data.license?.spdx_id,40)}
}
