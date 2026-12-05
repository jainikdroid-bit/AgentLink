import { sanitizeGraph, type FlowGraph } from "../../desktop/src/lib/flow-graph.ts"

export type WorkflowSnapshot = { revision: number; graph: FlowGraph }
export type WorkflowResult =
  | { kind: "ok" | "conflict"; value: WorkflowSnapshot }
  | { kind: "unauthorized" | "unsupported" | "offline" | "invalid" | "failed" }

export function parseWorkflowResult(status: number, body: unknown): WorkflowResult {
  if (status === 401 || status === 403) return { kind: "unauthorized" }
  if (status === 404 || status === 405) return { kind: "unsupported" }
  if (status === 413 || status === 422 || status === 400) return { kind: "invalid" }
  if ((status !== 200 && status !== 409) || !body || typeof body !== "object") return { kind: "failed" }
  const { ok, error, revision, graph } = body as {
    ok?: unknown; error?: unknown; revision?: unknown; graph?: Partial<FlowGraph> | null
  }
  if ((status === 200 && ok !== true) || (status === 409 && (ok !== false || error !== "conflict"))
    || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0
    || !graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(graph.connectors)) {
    return { kind: "failed" }
  }
  const clean = sanitizeGraph(graph)
  // Do not turn malformed remote entries into silent data loss on the next save.
  if (clean.nodes.length !== graph.nodes.length || clean.edges.length !== graph.edges.length
    || clean.connectors.length !== graph.connectors.length) return { kind: "failed" }
  return { kind: status === 409 ? "conflict" : "ok", value: { revision, graph: clean } }
}
