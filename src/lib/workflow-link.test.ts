import assert from "node:assert/strict"
import test from "node:test"
import type { FlowGraph } from "../../desktop/src/lib/flow-graph.ts"
import { chooseLinkNode, mapLinkLine, mapNodeBounds } from "./workflow-link.ts"

const graph: FlowGraph = {
  nodes: ["a", "b", "c"].map((id, i) => ({
    id, name: id, profile: "", role: "worker", target: "local", capabilities: [], connectorIds: [], x: 30 + i * 120, y: 30,
  })),
  edges: [{ id: "ab", from: "a", to: "b" }, { id: "bc", from: "b", to: "c" }],
  connectors: [],
}

test("the first tap selects a sender, the second makes a directed candidate", () => {
  assert.deepEqual(chooseLinkNode(graph, "", "a"), { kind: "source", from: "a" })
  assert.deepEqual(chooseLinkNode(graph, "a", "c"), { kind: "link", from: "a", to: "c" })
  assert.equal(graph.edges.length, 2)
})

test("missing endpoints, duplicates, self links, cycles and the edge budget are blocked", () => {
  assert.deepEqual(chooseLinkNode(graph, "", "z"), { kind: "invalid", issue: "missing" })
  assert.deepEqual(chooseLinkNode(graph, "z", "a"), { kind: "invalid", issue: "missing" })
  assert.deepEqual(chooseLinkNode(graph, "a", "b"), { kind: "invalid", issue: "duplicate" })
  assert.deepEqual(chooseLinkNode(graph, "a", "a"), { kind: "invalid", issue: "self" })
  assert.deepEqual(chooseLinkNode(graph, "c", "a"), { kind: "invalid", issue: "cycle" })
  assert.deepEqual(chooseLinkNode({ ...graph, edges: Array(120).fill(graph.edges[0]) }, "", "a"), {
    kind: "invalid", issue: "full",
  })
})

test("touch box follows the SVG letterboxing and expands to at least 44 units", () => {
  assert.equal(mapNodeBounds(0, 190, 12, 12), null)
  const b = mapNodeBounds(300, 190, 30, 30)!
  assert.equal(b.left, 10)
  assert.ok(Math.abs(b.top - 18.3333) < 0.001)
  assert.equal(b.width + b.hitSlop.left + b.hitSlop.right, 56)
  assert.equal(b.height + b.hitSlop.top + b.hitSlop.bottom, 44)
})

test("vertical and horizontal links touch the proper borders", () => {
  assert.deepEqual(mapLinkLine({ x: 20, y: 30 }, { x: 20, y: 250 }), { x1: 104, y1: 116, x2: 104, y2: 250 })
  assert.deepEqual(mapLinkLine({ x: 250, y: 30 }, { x: 20, y: 30 }), { x1: 250, y1: 73, x2: 188, y2: 73 })
  assert.equal(mapLinkLine({ x: 20, y: 30 }, { x: 21, y: 30 }), null)
})
