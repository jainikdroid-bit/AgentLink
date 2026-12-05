import { test } from "node:test"
import assert from "node:assert/strict"
import { isManagedPcModel, preparePcModel, resolvePcModelStartupMode } from "./pc-model-startup.ts"

test("default is Ask; cloud and other runtimes never trigger the PC llama launcher", () => {
  assert.equal(resolvePcModelStartupMode("garbage"), "ask")
  assert.equal(resolvePcModelStartupMode("onDemand"), "onDemand")
  assert.ok(isManagedPcModel({ providerID: "llama.cpp", modelID: "local" }, true))
  assert.ok(!isManagedPcModel({ providerID: "llama.cpp", modelID: "remote" }, false))
  assert.ok(!isManagedPcModel({ providerID: "openai", modelID: "cloud" }, false))
  assert.ok(!isManagedPcModel({ providerID: "ollama", modelID: "other" }, true))
})

test("running router skips startup and approval even if the model is unloaded", async () => {
  for (const state of ["loaded", "unloaded"] as const) {
    assert.deepEqual(await preparePcModel("local", "ask", {
      read: async () => [{ id: "local", state }],
      confirm: async () => assert.fail(),
      ensure: async () => assert.fail(),
      stillCurrent: () => true,
    }), { kind: "ready" })
  }
})

test("declining or leaving the session before confirmation skips startup", async () => {
  for (const accept of [false, true]) {
    let current = true
    assert.deepEqual(await preparePcModel("local", "ask", {
      read: async () => null,
      confirm: async () => { if (accept) current = false; return accept },
      ensure: async () => assert.fail(),
      stillCurrent: () => current,
    }), { kind: "cancelled" })
  }
})

test("automatic mode waits for launcher readiness and returns its error", async () => {
  for (const mode of ["always", "onDemand"] as const) {
    assert.deepEqual(await preparePcModel("local", mode, {
      read: async () => null,
      confirm: async () => assert.fail(),
      ensure: async () => ({ ok: false, error: "timeout" }),
      stillCurrent: () => true,
    }), { kind: "failed", error: "timeout" })
  }
})
