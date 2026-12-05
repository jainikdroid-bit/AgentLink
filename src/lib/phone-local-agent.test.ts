import { strict as assert } from "node:assert"
import { test } from "node:test"
import { parsePhoneDecision, phoneActionCommand, phoneAgentPrompt, phoneGrantKey } from "./phone-local-agent.ts"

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

test("the prompt advertises only the two actually supported tools", () => {
  assert.match(phoneAgentPrompt("Check Python syntax"), /never runs it/)
  assert.throws(() => phoneAgentPrompt("x".repeat(1801)))
})

test("saved authorization scope depends on the exact model and exact supported tool", () => {
  assert.notEqual(phoneGrantKey("a".repeat(64), "git_status"), phoneGrantKey("b".repeat(64), "git_status"))
  assert.notEqual(phoneGrantKey("a".repeat(64), "git_status"), phoneGrantKey("a".repeat(64), "python_check"))
  assert.throws(() => phoneGrantKey("publisher/name", "git_status"))
  assert.throws(() => phoneGrantKey("a".repeat(64), "shell" as never))
})
