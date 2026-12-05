import { strict as assert } from "node:assert"
import { test } from "node:test"
import { parsePhoneDecision, phoneActionCommand, phoneAgentPrompt, phoneGrantKey, hasPhoneToolGrant, rememberPhoneToolGrant, revokePhoneToolGrants, runApprovedPhoneTool } from "./phone-local-agent.ts"

test("the model can propose a single typed local action or a plain answer", () => {
  assert.deepEqual(parsePhoneDecision('{"tool":"git_status"}'), { action: { tool: "git_status" } })
  assert.deepEqual(parsePhoneDecision('{"answer":"Not available"}'), { answer: "Not available" })
  assert.deepEqual(parsePhoneDecision('{"tool":"python_check","source":"print(42)"}'),
    { action: { tool: "python_check", source: "print(42)" } })
})

test("raw shells, remote destinations, unknown arguments, and arbitrary code execution are not dispatchable", () => {
  for (const value of [
    'echo hello', '{"tool":"shell","command":"echo hello"}', '{"tool":"git_status","cwd":"/"}',
    '{"tool":"python_exec","source":"print(42)"}', '{"tool":"git_status","host":"router"}',
    '{"tool":"git_status"} {"tool":"git_status"}', '[{"tool":"git_status"}]',
    JSON.stringify({tool:"python_check",source:"a".repeat(1201)}),
    JSON.stringify({tool:"python_check",source:"a\u202eb"}),
  ]) assert.equal(parsePhoneDecision(value), null, value)
})

test("the workspace is fixed and compile-only passes source as escaped stdin, not an argv program", () => {
  const command = phoneActionCommand({tool:"git_status"})
  assert.match(command, /"\$HOME\/agentlink-workspace"/)
  assert.match(command, /core\.fsmonitor=false/)
  const payload = "print('x'); # $(echo do-not-run)"
  const check = phoneActionCommand({tool:"python_check",source:payload})
  assert.ok(check.startsWith("printf '%s' 'print('\\''x'\\''); # $(echo do-not-run)' | python -I -S -c "))
  assert.match(check, /compile\(sys.stdin.read\(\),/)
  assert.doesNotMatch(check, /sys\.stdin\.read\(\)\s*\)\s*;\s*exec/)
})

test("the prompt advertises SSH only after a profile is selected", () => {
  assert.match(phoneAgentPrompt("Check Python syntax"), /never runs it/)
  assert.doesNotMatch(phoneAgentPrompt("Uptime?"), /ssh_uptime/)
  assert.match(phoneAgentPrompt("Uptime?",true), /ssh_uptime/)
  assert.throws(() => phoneAgentPrompt("x".repeat(1801)))
})

test("MCP is opt-in and the model cannot choose the endpoint or tool name", () => {
  assert.doesNotMatch(phoneAgentPrompt("Check endpoint"), /mcp_bound_read/)
  assert.match(phoneAgentPrompt("Check endpoint",false,false,false,true), /mcp_bound_read/)
  assert.deepEqual(parsePhoneDecision('{"tool":"mcp_bound_read"}'),{action:{tool:"mcp_bound_read"}})
  assert.equal(parsePhoneDecision('{"tool":"mcp_bound_read","name":"write","endpoint":"https://example.test/mcp"}'),null)
  assert.throws(()=>phoneGrantKey("a".repeat(64),"mcp_bound_read"))
})

test("saved authorization scope depends on the exact model and exact supported tool", () => {
  assert.notEqual(phoneGrantKey("a".repeat(64), "git_status"), phoneGrantKey("b".repeat(64), "git_status"))
  assert.notEqual(phoneGrantKey("a".repeat(64), "git_status"), phoneGrantKey("a".repeat(64), "python_check"))
  assert.throws(() => phoneGrantKey("publisher/name", "git_status"))
  assert.throws(() => phoneGrantKey("a".repeat(64), "shell" as never))
  assert.notEqual(phoneGrantKey("a".repeat(64), "ssh_uptime", "router-a"),phoneGrantKey("a".repeat(64), "ssh_uptime", "router-b"))
})

test("SSH destination is user-configured and SSH performs only a strict host-key checked uptime", () => {
  assert.deepEqual(parsePhoneDecision('{"tool":"ssh_uptime"}'), {action:{tool:"ssh_uptime"}})
  assert.equal(parsePhoneDecision('{"tool":"ssh_uptime","host":"router"}'), null)
  assert.equal(parsePhoneDecision('{"tool":"ssh_uptime","command":"reboot"}'), null)
  assert.throws(() => phoneActionCommand({tool:"ssh_uptime"}))
  for (const alias of ["-V","root@router","router; reboot","router\nother","$(echo router)"]) {
    assert.throws(() => phoneActionCommand({tool:"ssh_uptime"}, alias))
  }
  const command=phoneActionCommand({tool:"ssh_uptime"},"myrouter")
  assert.match(command,/StrictHostKeyChecking=yes/)
  assert.match(command,/RemoteCommand=none -- 'myrouter' uptime$/)
})

test("online tools never accept a model-supplied target and cannot save an always grant", () => {
  for (const tool of ["github_public_repo","open_trusted_https"] as const) {
    assert.deepEqual(parsePhoneDecision(JSON.stringify({tool})), {action:{tool}})
    assert.equal(parsePhoneDecision(JSON.stringify({tool,url:"https://github.com"})), null)
    assert.equal(parsePhoneDecision(JSON.stringify({tool,repo:"octocat/Hello-World"})), null)
    assert.throws(() => phoneGrantKey("a".repeat(64),tool))
    assert.throws(() => phoneActionCommand({tool}))
  }
  assert.doesNotMatch(phoneAgentPrompt("open site"),/github_public_repo|open_trusted_https/)
  assert.match(phoneAgentPrompt("open site",false,true,true),/github_public_repo.*open_trusted_https/)
})

test("only fixed local tools can persist a grant and revocation is exact to the model", async () => {
  const sha = "a".repeat(64), other = "b".repeat(64)
  const otherKey = phoneGrantKey(other, "git_status")
  const legacy = phoneGrantKey(sha, "ssh_uptime", "old-target")
  const data = new Map([[otherKey, "allow"], [legacy, "allow"]])
  const store = {
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => { data.set(key, value) },
    getAllKeys: async () => [...data.keys()],
    multiRemove: async (keys: string[]) => { for (const key of keys) data.delete(key) },
  }
  assert.equal(await hasPhoneToolGrant(store, sha, "ssh_uptime"), false)
  await assert.rejects(rememberPhoneToolGrant(store, sha, "ssh_uptime"), /requires approval/)
  await assert.rejects(rememberPhoneToolGrant(store, sha, "open_trusted_https"), /requires approval/)
  await rememberPhoneToolGrant(store, sha, "git_status")
  assert.equal(await hasPhoneToolGrant(store, sha, "git_status"), true)
  assert.equal(await hasPhoneToolGrant(store, sha, "python_check"), false)
  const broken = { getItem: async () => { throw new Error("storage unavailable") } }
  assert.equal(await hasPhoneToolGrant(broken, sha, "git_status"), false)
  await revokePhoneToolGrants(store, sha)
  assert.equal(await hasPhoneToolGrant(store, sha, "git_status"), false)
  assert.equal(data.has(legacy), false)
  assert.equal(await hasPhoneToolGrant(store, other, "git_status"), true)
})

test("approved Termux actions call one bridge only while foreground and ready", async () => {
  const action = { tool: "python_check", source: "print(42)" } as const
  const calls: unknown[][] = []
  let active = true
  const run = async (...args: unknown[]) => { calls.push(args); return "syntax ok" }
  const interrupted = await runApprovedPhoneTool(action, "", () => active, {
    status: async () => { active = false; return "ready" }, run,
  })
  assert.deepEqual(interrupted, { kind: "inactive" })
  active = true
  assert.deepEqual(await runApprovedPhoneTool(action, "", () => active, {
    status: async () => "no-permission", run,
  }), { kind: "not-ready", state: "no-permission" })
  assert.equal(calls.length, 0)
  assert.deepEqual(await runApprovedPhoneTool(action, "", () => active, {
    status: async () => "ready", run,
  }), { kind: "result", result: "syntax ok" })
  assert.deepEqual(calls, [[phoneActionCommand(action), "", "15"]])
})
