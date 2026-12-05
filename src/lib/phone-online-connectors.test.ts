import {test} from "node:test"
import assert from "node:assert/strict"
import {publicRepoName,readPublicGithubRepo,trustedBrowserUrl} from "./phone-online-connectors.ts"

const url="https://api.github.com/repos/octocat/Hello-World"
const signal=new AbortController().signal
const publicData={full_name:"octocat/Hello-World",private:false,visibility:"public",description:"Useful\u202Estuff",language:"TypeScript",
 default_branch:"main",stargazers_count:54,forks_count:0,archived:false,license:{spdx_id:"MIT"},html_url:"https://bad.example/"}
const mock = (body:BodyInit, options?:ResponseInit, props:{url?:string;redirected?:boolean}={}) => {
 const response=new Response(body,options)
 Object.defineProperties(response,{url:{value:props.url??url},redirected:{value:props.redirected??false}})
 return response
}

test("only operator-entered trusted HTTPS destinations are accepted",()=>{
 assert.equal(trustedBrowserUrl("https://docs.github.com/en"),"https://docs.github.com/en")
 assert.equal(trustedBrowserUrl("https://github.com"),"https://github.com/")
 for(const invalid of ["http://github.com","https://github.com:443/a","https://www.github.com/a","https://github.com.evil.example",
  "https://github.com@evil.example/","https://localhost/a","https://127.0.0.1/","https://github.com/a?redirect=x",
  "https://github.com/a#x","https://github.com/a/../x","https://github.com//x","https://github.com/%2Fx","https://github.com/\\x"]){
  assert.equal(trustedBrowserUrl(invalid),null,invalid)
 }
})

test("reads only one exact GitHub public repository, without cookies, credentials, or redirects",async()=>{
 const found=await readPublicGithubRepo(" octocat/hello-world ",signal,async(input,init)=>{
  assert.equal(input,"https://api.github.com/repos/octocat/hello-world")
  assert.equal(init.method,"GET")
  assert.equal(init.credentials,"omit")
  assert.equal(init.redirect,"error")
  assert.equal(init.signal,signal)
  assert.deepEqual(init.headers,{Accept:"application/vnd.github+json"})
  return mock(JSON.stringify(publicData))
 })
 assert.deepEqual(found,{name:"octocat/Hello-World",url:"https://github.com/octocat/Hello-World",description:"Useful stuff",language:"TypeScript",
  defaultBranch:"main",stars:54,forks:0,archived:false,license:"MIT"})
 for(const input of ["a/..", "a/.","a/b%2Fc","-bad/repo","a/b?token=very-private","a/b/c","https://github.com/a/b"]){
  assert.equal(publicRepoName(input),null,input)
  await assert.rejects(readPublicGithubRepo(input,signal,async()=>assert.fail("invalid inputs do not fetch")),/Invalid/)
 }
})

test("rejects foreign, redirected, private, missing, or oversized responses",async()=>{
 const github=(res:Response)=>readPublicGithubRepo("octocat/Hello-World",signal,async()=>res)
 await assert.rejects(github(mock("{}",{}, {url:"https://bad.example/a"})),/redirected/)
 await assert.rejects(github(mock("{}",{}, {redirected:true})),/redirected/)
 await assert.rejects(github(mock(JSON.stringify({...publicData,private:true}))),/public/)
 await assert.rejects(github(mock(JSON.stringify({...publicData,full_name:"someone/else"}))),/exact/)
 await assert.rejects(github(mock("{}",{status:404})),/not found/)
 await assert.rejects(github(mock("{}",{headers:{"content-length":"65537"}})),/oversized/)
 await assert.rejects(github(mock("x".repeat(65537))),/size limit/)
})
