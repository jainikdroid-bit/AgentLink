import { test } from "node:test"
import assert from "node:assert/strict"
import { createFlowRunner } from "../src/lib/flow-execution.ts"

const alpha = { id: "alpha", agentId: "testAgent", prompt: "Do the first step", target: "local" }
const beta = { id: "beta", agentId: "testAgent", prompt: "Do the second step", target: "local" }
const link = { id: "link", from: "alpha", to: "beta" }
const cwd = "C:\\work"
const opts = { confirmed: true }

function fixture(options = {}) {
  const ops = [], sessions = new Map(), sendResults = []
  let counter = 0
  const transport = {
    async list() { ops.push(["list"]); return [{ id: "testAgent", name: "Test", installed: true }, { id: "missing", name: "Test", installed: false }] },
    async start(agent, dir) { const id = "ACP" + ++counter; ops.push(["start", id, agent, dir]); return { id, cwd: dir } },
    async stop(id) { ops.push(["stop", id]); sessions.delete(id) },
    subscribe(id, receive) {
      sessions.set(id, receive)
      queueMicrotask(() => receive({ kind: "live" }))
      return () => ops.push(["unsubscribe", id])
    },
    async send(id, message) {
      ops.push(["send", id, message])
      const sessionId = `session-${id}`
      const receive = sessions.get(id)
      const out = (body) => receive({ kind: "out", seq: 1, msg: body })
      const reply = (result) => out({ id: message.id, result })
      const update = (sessionId, text) => out({ method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } })
      switch (message.method) {
        case "initialize": return reply({ protocolVersion: 1 })
        case "session/new": return reply({ sessionId, modes: options.modes })
        case "session/set_mode": return reply({})
        case "session/prompt":
          sendResults.push(message.params.prompt[0].text)
          if (options.stall) return
          if (options.permission) return out({ id: 8, method: "session/request_permission" })
          update("foreign", "NOT AN OWNED SESSION")
          update(sessionId, options.long ? "x".repeat(8001) : `output-${id}`)
          return reply({ stopReason: options.stopReason ?? "end_turn" })
      }
    },
  }
  return { transport, ops, sendResults }
}

test("runs a manual DAG topologically and emits events only for real work", async () => {
  const { transport, ops, sendResults } = fixture()
  const run = createFlowRunner(transport)
  const events = []
  const result = await run({ nodes: [beta, alpha], edges: [link] }, cwd, { ...opts, onEvent: e => events.push(e) })
  assert.deepEqual([...result.outputs], [["alpha", "output-ACP1"], ["beta", "output-ACP2"]])
  assert.match(sendResults[1], /output-ACP1/)
  assert.doesNotMatch(sendResults[1], /NOT AN OWNED SESSION/)
  assert.deepEqual(events.map(e => [e.kind, e.nodeId || e.edgeId]), [
    ["node-start", "alpha"], ["node-end", "alpha"], ["node-start", "beta"], ["edge-transfer", "link"], ["node-end", "beta"],
  ])
  assert.equal(new Set(events.map(e => e.runId)).size, 1)
  assert.deepEqual(ops.filter(e => e[0] === "stop"), [["stop", "ACP1"], ["stop", "ACP2"]])
  const sessionNews = ops.filter(e => e[2]?.method === "session/new")
  assert.equal(sessionNews.length, 2)
  assert.deepEqual(sessionNews[0][2].params, { cwd, mcpServers: [] })
  const init = ops.find(e => e[2]?.method === "initialize")[2]
  assert.deepEqual(init.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false })
})

test("validates the full graph before starting agents and fails closed on bindings", async () => {
  const { transport, ops } = fixture()
  const run = createFlowRunner(transport)
  await assert.rejects(run({ nodes: [alpha], edges: [] }, cwd, { confirmed: false }), /Confirm/)
  await assert.rejects(run({ nodes: [alpha], edges: [] }, "relative", opts), /absolute/)
  await assert.rejects(run({ nodes: [alpha, beta], edges: [link, { id: "back", from: "beta", to: "alpha" }] }, cwd, opts), /cycle/)
  await assert.rejects(run({ nodes: [{ ...alpha, connectorIds: ["private"] }], edges: [] }, cwd, opts), /cannot isolate/)
  await assert.rejects(run({ nodes: [{ ...alpha, target: "remote" }], edges: [] }, cwd, opts), /Remote/)
  assert.deepEqual(ops, [])
  await assert.rejects(run({ nodes: [alpha, { ...beta, agentId: "missing" }], edges: [] }, cwd, opts), /not installed/)
  assert.deepEqual(ops, [["list"]])
})

test("cancels a permission request without granting and stops only the owned session", async () => {
  const { transport, ops } = fixture({ permission: true })
  const events = []
  await assert.rejects(createFlowRunner(transport)({ nodes: [alpha, beta], edges: [link] }, cwd,
    { ...opts, onEvent: e => events.push(e) }), /did not approve/)
  assert.deepEqual(ops.find(e => e[2]?.id === 8)[2].result, { outcome: { outcome: "cancelled" } })
  assert.deepEqual(ops.filter(e => e[0] === "stop"), [["stop", "ACP1"]])
  assert.deepEqual(events.map(e => e.kind), ["node-start", "node-error"])
})

test("rejects known unsafe mode unless a reviewable mode is accepted", async () => {
  const bad = fixture({ modes: { currentModeId: "yolo" } })
  await assert.rejects(createFlowRunner(bad.transport)({ nodes: [alpha], edges: [] }, cwd, opts), /reviewable/)
  assert.equal(bad.sendResults.length, 0)
  const safe = fixture({ modes: { currentModeId: "yolo", availableModes: [{ id: "read-only" }] } })
  await createFlowRunner(safe.transport)({ nodes: [alpha], edges: [] }, cwd, opts)
  assert.ok(safe.ops.some(e => e[2]?.method === "session/set_mode" && e[2].params.modeId === "read-only"))
})

test("rejects partial, oversized, or abnormal agent results", async () => {
  for (const [options, match] of [[{ long: true }, /exceeded/], [{ stopReason: "max_tokens" }, /did not complete/]]) {
    const { transport, sendResults } = fixture(options)
    await assert.rejects(createFlowRunner(transport)({ nodes: [alpha, beta], edges: [link] }, cwd, opts), match)
    assert.equal(sendResults.length, 1)
  }
})

test("cancel aborts a pending node and a concurrent run does not take over", async () => {
  const { transport, ops } = fixture({ stall: true })
  const run = createFlowRunner(transport)
  const controller = new AbortController()
  const graph = { nodes: [alpha, beta], edges: [link] }
  const first = run(graph, cwd, { ...opts, signal: controller.signal })
  await assert.rejects(run(graph, cwd, opts), /already running/)
  await new Promise(resolve => setImmediate(resolve))
  controller.abort(new Error("Cancelled by user"))
  await assert.rejects(first, /Cancelled by user/)
  assert.ok(ops.some(e => e[2]?.method === "session/cancel"))
  assert.deepEqual(ops.filter(e => e[0] === "stop"), [["stop", "ACP1"]])
})

test("late start responses after cancellation still stop the session they create", async () => {
  const { transport, ops } = fixture()
  let completeStart
  let enterStart
  const started = new Promise(resolve => { enterStart = resolve })
  transport.start = async () => {
    enterStart()
    return new Promise(resolve => { completeStart = resolve })
  }
  const controller = new AbortController()
  const run = createFlowRunner(transport)({ nodes: [alpha], edges: [] }, cwd, { ...opts, signal: controller.signal })
  await started
  controller.abort(new Error("Cancelled before initialization"))
  await assert.rejects(run, /Cancelled before/)
  completeStart({ id: "lateOwned", cwd })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(ops, [["list"], ["stop", "lateOwned"]])
})
