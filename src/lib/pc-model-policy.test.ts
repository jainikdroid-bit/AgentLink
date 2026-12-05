import { test } from "node:test"
import assert from "node:assert/strict"
import { parsePcModelPolicy, stepIdleMinutes } from "./pc-model-policy.ts"

test("distinguishes default, keep-loaded, active and absent idle policies", () => {
  assert.equal(parsePcModelPolicy(404, {}), null)
  assert.equal(parsePcModelPolicy(200, { ok: true, idleMinutes: 0 }), null)
  assert.deepEqual(parsePcModelPolicy(200, {
    ok: true, idleMinutes: null, activePolicyKnown: true, activeIdleMinutes: 30,
  }), { idleMinutes: null, activePolicyKnown: true, activeIdleMinutes: 30 })
  assert.deepEqual(parsePcModelPolicy(200, {
    ok: true, idleMinutes: 30, activePolicyKnown: false, activeIdleMinutes: null,
  }), { idleMinutes: 30, activePolicyKnown: false, activeIdleMinutes: null })
})

test("steps are bounded to the launcher policy range", () => {
  assert.equal(stepIdleMinutes(30, 5), 35)
  assert.equal(stepIdleMinutes(3, -5), 1)
  assert.equal(stepIdleMinutes(1438, 5), 1440)
})
