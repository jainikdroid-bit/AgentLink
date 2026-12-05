import { test } from "node:test"
import assert from "node:assert/strict"
import { DEFAULT_MASCOT, MASCOT_KINDS, allowsFloatingMascot, floatingCharacter, isMascotKind, resolveMascot, resolveStoredMascot } from "./mascot-choice.ts"

test("Cheri is the default mascot", () => {
  assert.equal(DEFAULT_MASCOT, "cheri")
  assert.ok(MASCOT_KINDS.includes(DEFAULT_MASCOT))
})

test("RIG stays selectable", () => {
  assert.ok(isMascotKind("rig"))
  assert.equal(resolveMascot("rig"), "rig")
})

test("unknown or missing stored values fall back to the default", () => {
  for (const value of [undefined, null, "", "robot", 3, {}]) {
    assert.equal(isMascotKind(value), false)
    assert.equal(resolveMascot(value), DEFAULT_MASCOT)
  }
})

test("Byte and Orbit are selectable without changing the default", () => {
  for (const kind of ["byte", "orbit"] as const) {
    assert.ok(isMascotKind(kind))
    assert.equal(resolveMascot(kind), kind)
  }
  assert.equal(resolveMascot(undefined), "cheri")
})

test("migrates the two old character choices to one", () => {
  assert.equal(resolveStoredMascot("cheri", "byte"), "byte")
  assert.equal(resolveStoredMascot("rig", "cheri"), "rig")
  assert.equal(resolveStoredMascot("orbit", undefined), "orbit")
  assert.equal(resolveStoredMascot(undefined, "invalid"), "cheri")
})

test("each 3D mascot replaces the floating character, while RIG has no 3D overlay", () => {
  for (const kind of ["cheri", "byte", "orbit"] as const) assert.equal(floatingCharacter(kind), kind)
  assert.equal(floatingCharacter("rig"), null)
})

test("connection setup and the camera stay clear while chat and workspace keep the user's mascot", () => {
  for (const route of ["/settings", "/pair-code", "/scan", "/connect", "/connection", "/connection/add", "/connection/fixture"]) {
    assert.equal(allowsFloatingMascot(route), false, route)
  }
  for (const route of ["/", "/connections", "/session/fixture", "/workspace"]) {
    assert.equal(allowsFloatingMascot(route), true, route)
  }
})
