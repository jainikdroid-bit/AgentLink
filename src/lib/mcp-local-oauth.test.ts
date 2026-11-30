import {test} from "node:test"
import assert from "node:assert/strict"
import {validStdioArgv,shellQuote,FILESYSTEM_ARGV} from "./termux-mcp-pure.ts"
import {connectorValid} from "./phone-agent-pure.ts"
import {authorizationUrl,normalizeOAuthSettings,metadataUrl,protectedResourceUrl,validateOAuthCallback,MCP_REDIRECT,type OAuthPending} from "./mcp-oauth-pure.ts"
test("stdio argv is structured and bounded; no shell interpolation",()=>{
 assert.ok(validStdioArgv(FILESYSTEM_ARGV))
 assert.equal(validStdioArgv("npm install evil"),false)
 assert.equal(validStdioArgv(["python","bad\narg"]),false)
 assert.equal(validStdioArgv([""]),false)
 assert.equal(shellQuote("x'y"),"'x'\\''y'")
 const c={id:"test",name:"local",url:"",token:"",enabled:false,protocol:"2025-06-18",argv:["python","server.py"]}
 assert.ok(connectorValid(c))
 assert.equal(connectorValid({...c,token:"secret"}),false)
 assert.equal(connectorValid({...c,argv:[]}),false)
})
const settings=normalizeOAuthSettings({resource:"https://mcp.example.com/mcp",issuer:"https://auth.example.com/tenant",authorizationEndpoint:"https://auth.example.com/authorize",tokenEndpoint:"https://auth.example.com/token",clientId:"native",scope:"read"})
test("oauth authorization is resource bound and uses PKCE",()=>{
 const pending:OAuthPending={...settings,connectorId:"test",state:"expected",verifier:"verifier",expires:1000}
 const url=new URL(authorizationUrl(pending,"challenge"))
 assert.equal(url.searchParams.get("redirect_uri"),MCP_REDIRECT)
 assert.equal(url.searchParams.get("resource"),settings.resource)
 assert.equal(url.searchParams.get("code_challenge_method"),"S256")
 assert.equal(url.searchParams.has("code_verifier"),false)
 assert.equal(metadataUrl(settings.issuer),"https://auth.example.com/.well-known/oauth-authorization-server/tenant")
 assert.equal(protectedResourceUrl(settings.resource),"https://mcp.example.com/.well-known/oauth-protected-resource/mcp")
 assert.equal(validateOAuthCallback(pending,{state:"expected",code:"auth-code",iss:settings.issuer},999),"auth-code")
 assert.throws(()=>validateOAuthCallback(pending,{state:"wrong",code:"auth-code"},999))
 assert.throws(()=>validateOAuthCallback(pending,{state:"expected",code:"auth-code"},1000))
 assert.throws(()=>validateOAuthCallback(pending,{state:"expected",code:"auth-code",iss:"https://other.example.com"},999))
 assert.throws(()=>normalizeOAuthSettings({...settings,tokenEndpoint:"http://auth.example.com/token"}))
})
