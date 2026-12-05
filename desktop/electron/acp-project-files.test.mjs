import { test } from "node:test"
import assert from "node:assert/strict"
import { listAcpProject, readAcpProjectFile } from "../src/lib/acp-project-files.ts"

const scope = { id:"bridge-1", cwd:"C:\\Work\\Project" }
const ok = (payload) => ({ ok:true, status:200, data:{ ok:true, ...payload } })
const cwd = "c:/work/project/"

test("project list uses GET scoped by bridge ID, not global config or direct filesystem", async () => {
  const calls = []
  const result = await listAcpProject(async params => {
    calls.push(params)
    return ok({ cwd, files:["src/b.ts","README.md","README.md","../other.txt","/absolute","safe/../unsafe","C:\\outside","x\u0000"] })
  }, scope)
  assert.deepEqual(result, { cwd, files:["src/b.ts","README.md"], truncated:false })
  assert.deepEqual(calls, [{ target:"launcher", method:"GET", path:"/acp/bridge-1/project", timeoutMs:8500 }])
  await assert.rejects(listAcpProject(async () => { throw Error("not called") }, { ...scope, id:".." }), { code:"invalid" })
})

test("file read only accepts files presented by the scoped listing and verifies returned cwd and relative path", async () => {
  const project = { cwd, files:["src/a.ts","folder with space/b.ts"], truncated:false }
  const calls = []
  const api = async params => { calls.push(params); return ok({ cwd:"C:\\WORK\\Project", file:"folder with space/b.ts", text:"fixture" }) }
  const preview = await readAcpProjectFile(api, scope, project, "folder with space/b.ts")
  assert.equal(preview.text, "fixture")
  assert.deepEqual(calls, [{ target:"launcher", method:"GET", path:"/acp/bridge-1/project", query:{file:"folder with space/b.ts"}, timeoutMs:8500 }])
  await assert.rejects(readAcpProjectFile(api, scope, project, "unlisted.ts"), { code:"invalid" })
  await assert.rejects(readAcpProjectFile(api, scope, project, "src/a.ts"), { code:"invalid" })
  await assert.rejects(readAcpProjectFile(async () => ok({cwd:"C:/Other",file:"src/a.ts",text:"must not show"}), scope, project, "src/a.ts"), { code:"invalid" })
})

test("POSIX cwd is case-sensitive and transport errors remain distinct", async () => {
  const linux = { id:"agent-linux", cwd:"/home/alex/project" }
  await assert.rejects(listAcpProject(async () => ok({ cwd:"/home/alex/Project", files:["file"] }), linux), { code:"invalid" })
  assert.deepEqual((await listAcpProject(async () => ok({ cwd:linux.cwd,files:["file"] }), linux)).files, ["file"])
  await assert.rejects(listAcpProject(async () => ({ status:403,ok:false }), scope), { code:"denied" })
  await assert.rejects(listAcpProject(async () => ({ status:404,ok:false }), scope), { code:"unsupported" })
  await assert.rejects(listAcpProject(async () => ({ status:409,ok:false }), scope), { code:"missing" })
  await assert.rejects(listAcpProject(async () => { throw Error("local detail") }, scope), { code:"network" })
})

test("renderer bounds file list and preview independently", async () => {
  const project = await listAcpProject(async () => ok({ cwd, files:Array.from({length:3500}, (_,i)=>"f"+i) }), scope)
  assert.equal(project.files.length, 3000)
  assert.equal(project.truncated, true)
  const file = await readAcpProjectFile(async () => ok({cwd,file:"f0",text:"x".repeat(300_000)}), scope, project, "f0")
  assert.equal(file.text.length, 256*1024)
  assert.equal(file.truncated, true)
})
