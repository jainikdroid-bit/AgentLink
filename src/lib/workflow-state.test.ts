import assert from "node:assert/strict"
import test from "node:test"
import { parseWorkflowResult } from "./workflow-state.ts"

const empty = { nodes: [], edges: [], connectors: [] }

test("start on revision zero and surface stale edits with the current revision", () => {
  assert.deepEqual(parseWorkflowResult(200, { ok: true, revision: 0, graph: empty }),
    { kind: "ok", value: { revision: 0, graph: empty } })
  assert.deepEqual(parseWorkflowResult(409, { ok: false, error: "conflict", revision: 7, graph: empty }),
    { kind: "conflict", value: { revision: 7, graph: empty } })
})

test("do not treat malformed server data or a dangling edge as a new empty workflow", () => {
  assert.deepEqual(parseWorkflowResult(200, { ok: true, revision: -1, graph: empty }), { kind: "failed" })
  assert.deepEqual(parseWorkflowResult(409, { ok: false, error: "other", revision: 0, graph: empty }), { kind: "failed" })
  assert.deepEqual(parseWorkflowResult(200, { ok: true, revision: 0, graph: { ...empty,
    edges: [{ id: "edge", from: "absent", to: "other" }],
  } }), { kind: "failed" })
})

test("allowlisted graph fields and connector types roundtrip without extra data", () => {
  const graph = {
    nodes: [{ id: "node", name: "Codex", profile: "Studio", role: "worker", target: "local", x: 12, y: 12,
      capabilities: ["computer-use", "image"], connectorIds: ["camera"], extraValue: "ignored" }],
    connectors: [{ id: "camera", label: "Desktop", kind: "computer-use", extraValue: "ignored" }],
    edges: [],
    extraValue: "ignored",
  }
  const result = parseWorkflowResult(200, { ok: true, revision: 1, graph })
  assert.equal(result.kind, "ok")
  assert.doesNotMatch(JSON.stringify(result), /extraValue/)
  if (result.kind === "ok") {
    assert.deepEqual(result.value.graph.nodes[0].capabilities, ["computer-use", "image"])
    assert.deepEqual(result.value.graph.nodes[0].connectorIds, ["camera"])
  }
})
