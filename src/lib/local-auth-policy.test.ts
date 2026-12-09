import assert from "node:assert/strict"
import { test } from "node:test"
import { localAuthAction, readAuthSettings } from "./local-auth-policy.ts"

test("only an absent record opts a fresh install out by default", () => {
  assert.deepEqual(readAuthSettings(null), { requireBiometric: false, requireBiometricForMessages: false })
  for (const raw of ["", "null", "[]", "{}", '{"requireBiometric":"false"}', '{"requireBiometric":true,"requireBiometricForMessages":0}']) {
    assert.throws(() => readAuthSettings(raw))
  }
  assert.deepEqual(readAuthSettings('{"requireBiometric":true}'), { requireBiometric: true, requireBiometricForMessages: false })
})

test("unread preferences never authorize content or message sending", () => {
  for (const unlocked of [false, true]) {
    assert.equal(localAuthAction(null, unlocked, "app"), "deny")
    assert.equal(localAuthAction(null, unlocked, "message"), "deny")
  }
})

test("a configured app lock requires OS verification before opening protected content", () => {
  const settings = { requireBiometric: true, requireBiometricForMessages: true }
  assert.equal(localAuthAction(settings, false, "app"), "prompt")
  assert.equal(localAuthAction(settings, false, "message"), "deny")
  assert.equal(localAuthAction(settings, true, "app"), "allow")
  assert.equal(localAuthAction(settings, true, "message"), "prompt")
})

test("turning off a confirmed app lock also disables its subordinate message prompt", () => {
  const settings = { requireBiometric: false, requireBiometricForMessages: true }
  assert.equal(localAuthAction(settings, false, "app"), "allow")
  assert.equal(localAuthAction(settings, true, "message"), "allow")
})
