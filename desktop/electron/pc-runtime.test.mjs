import assert from "node:assert/strict"
import { test, afterEach } from "node:test"
import { readFile } from "node:fs/promises"
import { stripTypeScriptTypes } from "node:module"

const source = await readFile(new URL("../src/lib/pc-runtime.ts", import.meta.url), "utf8")
const compiled = stripTypeScriptTypes(source, { mode: "transform" })
const { getPcStartMode, isLlamaModel, PcStartCancelled, preparePcModel, writePcIdlePolicy } =
  await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"))

afterEach(() => {
  delete globalThis.window
  delete globalThis.localStorage
})

const model = { providerID: "llama.cpp", modelID: "test-model" }
const setup = (mode, ready, accepted) => {
  const calls = []
  globalThis.localStorage = { getItem: () => mode }
  globalThis.window = {
    confirm: () => { calls.push("confirm"); return accepted },
    agentLink: { api: async (req) => {
      assert.equal(req.target, "launcher")
      calls.push(req.path)
      if (req.path === "/llm") return { ok: true, data: { available: ready, startupConfigured: true, models: ready ? [{ id: model.modelID }] : [] } }
      if (req.path === "/llm/ensure") assert.deepEqual(req.body, { model: model.modelID })
      if (req.path === "/llm/policy") assert.deepEqual(req.body, { idleMinutes: null })
      return { ok: true, data: { ok: true } }
    } },
  }
  return calls
}

test("Desktop reuses a ready model, never touching launcher for cloud providers", async () => {
  const calls = setup(null, true, false)
  assert.equal(getPcStartMode(), "ask")
  await preparePcModel(model, "en")
  assert.equal(isLlamaModel({ ...model, providerID: "remote" }), false)
  await preparePcModel({ ...model, providerID: "remote" }, "en")
  assert.deepEqual(calls, ["/llm"])
})

test("Desktop ask mode does not start on decline; always mode can start", async () => {
  const calls = setup("ask", false, false)
  await assert.rejects(preparePcModel(model, "en"), PcStartCancelled)
  assert.deepEqual(calls, ["/llm", "confirm"])
  const automatic = setup("always", false, false)
  assert.equal(getPcStartMode(), "always")
  await preparePcModel(model, "en")
  await writePcIdlePolicy(null)
  assert.deepEqual(automatic, ["/llm", "/llm/ensure", "/llm/policy"])
})
