import {httpsEndpoint} from "./phone-agent-pure.ts"
export const MCP_REDIRECT="opencode://mcp-oauth"
export type OAuthSettings={resource:string;issuer:string;authorizationEndpoint:string;tokenEndpoint:string;clientId:string;scope:string}
export type OAuthPending=OAuthSettings&{connectorId:string;state:string;verifier:string;expires:number}
export type OAuthCredential={settings:OAuthSettings;accessToken:string;refreshToken?:string;expires?:number}
export function normalizeOAuthSettings(s:OAuthSettings):OAuthSettings{
 const resource=httpsEndpoint(s.resource),issuer=httpsEndpoint(s.issuer),authorizationEndpoint=httpsEndpoint(s.authorizationEndpoint),tokenEndpoint=httpsEndpoint(s.tokenEndpoint)
 if(!s.clientId.trim()||s.clientId.length>512||/[\x00\r\n]/.test(s.clientId)||s.scope.length>1024||/[\x00\r\n]/.test(s.scope))throw Error("Invalid OAuth client ID or scope")
 return {resource,issuer,authorizationEndpoint,tokenEndpoint,clientId:s.clientId.trim(),scope:s.scope.trim()}
}
export const base64Url=(s:string)=>s.replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/g,"")
export function metadataUrl(issuer:string):string{
 const url=new URL(httpsEndpoint(issuer))
 return url.origin+"/.well-known/oauth-authorization-server"+(url.pathname==="/"?"":url.pathname.replace(/\/$/,""))
}
export function protectedResourceUrl(resource:string):string{
 const url=new URL(httpsEndpoint(resource))
 return url.origin+"/.well-known/oauth-protected-resource"+(url.pathname==="/"?"":url.pathname)
}
export function authorizationUrl(p:OAuthPending,challenge:string):string{
 const url=new URL(p.authorizationEndpoint)
 for(const [key,value] of Object.entries({response_type:"code",client_id:p.clientId,redirect_uri:MCP_REDIRECT,code_challenge:challenge,code_challenge_method:"S256",state:p.state,resource:p.resource,scope:p.scope}))if(value)url.searchParams.set(key,value)
 return url.toString()
}
export function validateOAuthCallback(p:OAuthPending|null,params:{state?:unknown;code?:unknown;error?:unknown;iss?:unknown},now=Date.now()):string{
 if(!p||p.expires<=now||typeof params.state!=="string"||params.state!==p.state)throw Error("OAuth state invalid or expired")
 if(params.iss!==undefined&&(typeof params.iss!=="string"||httpsEndpoint(params.iss)!==p.issuer))throw Error("OAuth issuer mismatch")
 if(params.error!==undefined)throw Error("OAuth authorization declined or failed")
 if(typeof params.code!=="string"||!params.code||params.code.length>4096||/[\x00\r\n]/.test(params.code))throw Error("Invalid authorization code")
 return params.code
}
