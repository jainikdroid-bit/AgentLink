import {fetch as expoFetch} from "expo/fetch"
import * as Crypto from "expo-crypto"
import {Linking} from "react-native"
import {vaultRead,vaultWrite,vaultRemove} from "./native-local-models"
import {httpsEndpoint} from "./phone-agent-pure"
import {MCP_REDIRECT,normalizeOAuthSettings,base64Url,metadataUrl,protectedResourceUrl,authorizationUrl,validateOAuthCallback,type OAuthSettings,type OAuthPending,type OAuthCredential} from "./mcp-oauth-pure"
const PENDING="mcp_oauth_pending_v1"
const key=(id:string)=>{if(!/^[a-z0-9_-]{1,70}$/.test(id))throw Error("Invalid connector ID");return "mcp_oauth_"+id}
const random=async()=>Array.from(await Crypto.getRandomBytesAsync(32)).map(x=>x.toString(16).padStart(2,"0")).join("")
async function json(url:string,form?:Record<string,string>):Promise<Record<string,unknown>>{
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),20000)
 try{
  const response=await expoFetch(httpsEndpoint(url),{method:form?"POST":"GET",redirect:"error",signal:ctrl.signal,headers:{Accept:"application/json",...(form?{"Content-Type":"application/x-www-form-urlencoded"}:{})},...(form?{body:new URLSearchParams(form).toString()}:{})})
  if(!response.ok)throw Error("HTTP "+response.status+" OAuth")
  if(!response.body)throw Error("Empty OAuth response")
  const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0,raw=""
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>128*1024)throw Error("OAuth response too large");raw+=decoder.decode(value,{stream:true})}
   const value=JSON.parse(raw+decoder.decode());if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid OAuth response");return value
  }finally{ctrl.abort();void reader.cancel().catch(()=>{})}
 }finally{clearTimeout(timer);ctrl.abort()}
}
export async function discoverOAuth(resource:string):Promise<Pick<OAuthSettings,"resource"|"issuer"|"authorizationEndpoint"|"tokenEndpoint"|"scope">>{
 resource=httpsEndpoint(resource)
 const meta=await json(protectedResourceUrl(resource))
 if(typeof meta.resource!=="string"||httpsEndpoint(meta.resource)!==resource)throw Error("OAuth protected resource mismatch")
 if(!Array.isArray(meta.authorization_servers)||typeof meta.authorization_servers[0]!=="string")throw Error("No advertised authorization server")
 const issuer=httpsEndpoint(meta.authorization_servers[0]),server=await json(metadataUrl(issuer))
 if(typeof server.issuer!=="string"||httpsEndpoint(server.issuer)!==issuer)throw Error("OAuth issuer mismatch")
 if(!Array.isArray(server.code_challenge_methods_supported)||!server.code_challenge_methods_supported.includes("S256"))throw Error("OAuth server does not advertise S256")
 if(typeof server.authorization_endpoint!=="string"||typeof server.token_endpoint!=="string")throw Error("Missing OAuth endpoints")
 return {resource,issuer,authorizationEndpoint:httpsEndpoint(server.authorization_endpoint),tokenEndpoint:httpsEndpoint(server.token_endpoint),scope:""}
}
export async function beginMcpOAuth(connectorId:string,settings:OAuthSettings){
 key(connectorId)
 const validated=normalizeOAuthSettings(settings),state=await random(),verifier=await random()
 const challenge=base64Url(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,verifier,{encoding:Crypto.CryptoEncoding.BASE64}))
 const pending:OAuthPending={...validated,connectorId,state,verifier,expires:Date.now()+10*60*1000}
 await vaultWrite(PENDING,pending)
 try{await Linking.openURL(authorizationUrl(pending,challenge))}catch(e){await vaultRemove(PENDING);throw e}
}
function tokenResult(settings:OAuthSettings,raw:Record<string,unknown>,old?:OAuthCredential):OAuthCredential{
 if(typeof raw.access_token!=="string"||!raw.access_token||raw.access_token.length>4096||/[\x00\r\n]/.test(raw.access_token)||String(raw.token_type).toLowerCase()!=="bearer")throw Error("Invalid OAuth bearer token")
 const refresh=typeof raw.refresh_token==="string"&&raw.refresh_token.length<=8192&&!/[\x00\r\n]/.test(raw.refresh_token)?raw.refresh_token:old?.refreshToken
 const expires=typeof raw.expires_in==="number"&&Number.isFinite(raw.expires_in)?Date.now()+Math.max(0,Math.min(raw.expires_in,31536000))*1000:undefined
 return {settings,accessToken:raw.access_token,refreshToken:refresh,expires}
}
let completing=false
export async function completeMcpOAuth(params:{state?:unknown;code?:unknown;error?:unknown;iss?:unknown}){
 if(completing)throw Error("OAuth callback already being handled")
 completing=true
 try{
  const p=await vaultRead<OAuthPending>(PENDING)
  const code=validateOAuthCallback(p,params)
  if(!p)throw Error("Missing OAuth state")
  const settings=normalizeOAuthSettings(p)
  await vaultRemove(PENDING)
  const raw=await json(settings.tokenEndpoint,{grant_type:"authorization_code",code,client_id:settings.clientId,redirect_uri:MCP_REDIRECT,code_verifier:p.verifier,resource:settings.resource})
  await vaultWrite(key(p.connectorId),tokenResult(settings,raw))
  return p.connectorId
 }finally{completing=false}
}
export async function clearMcpOAuth(id:string){await vaultRemove(key(id))}
export async function mcpOAuthToken(id:string,resource:string):Promise<string|null>{
 const saved=await vaultRead<OAuthCredential>(key(id))
 if(!saved||saved.settings.resource!==httpsEndpoint(resource))return null
 if(saved.expires===undefined||saved.expires>Date.now()+60000)return saved.accessToken
 if(!saved.refreshToken)throw Error("HTTP 401 OAuth token expired; sign in again")
 const s=normalizeOAuthSettings(saved.settings)
 const raw=await json(s.tokenEndpoint,{grant_type:"refresh_token",client_id:s.clientId,refresh_token:saved.refreshToken,resource:s.resource})
 const updated=tokenResult(s,raw,saved);await vaultWrite(key(id),updated);return updated.accessToken
}
