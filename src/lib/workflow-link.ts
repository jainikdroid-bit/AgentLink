import { linkIssue, stage, type FlowGraph } from "../../desktop/src/lib/flow-graph.ts"

export type LinkStep =
  | { kind: "source"; from: string }
  | { kind: "link"; from: string; to: string }
  | { kind: "invalid"; issue: NonNullable<ReturnType<typeof linkIssue>> | "full" }

/** Two taps, with the same structural checks as the desktop before creating a draft edge. */
export function chooseLinkNode(graph: FlowGraph, from: string, tapped: string): LinkStep {
  if (!graph.nodes.some(node => node.id === tapped)) return { kind: "invalid", issue: "missing" }
  if (graph.edges.length >= 120) return { kind: "invalid", issue: "full" }
  if (!from) return { kind: "source", from: tapped }
  const issue = linkIssue(graph, from, tapped)
  return issue ? { kind: "invalid", issue } : { kind: "link", from, to: tapped }
}

/** Match SVG xMidYMid meet and give the native controls a comfortable minimum touch area. */
export function mapNodeBounds(width: number, height: number, x: number, y: number) {
  if (width <= 0 || height <= 0) return null
  const scale = Math.min(width / stage.width, height / stage.height)
  const nodeWidth = stage.nodeWidth * scale
  const nodeHeight = stage.nodeHeight * scale
  return {
    left: (width - stage.width * scale) / 2 + x * scale,
    top: (height - stage.height * scale) / 2 + y * scale,
    width: nodeWidth,
    height: nodeHeight,
    hitSlop: {
      left: Math.max(0, (44 - nodeWidth) / 2), right: Math.max(0, (44 - nodeWidth) / 2),
      top: Math.max(0, (44 - nodeHeight) / 2), bottom: Math.max(0, (44 - nodeHeight) / 2),
    },
  }
}

/** Clip a center-to-center link at the two node boxes, including vertical links. */
export function mapLinkLine(from: { x: number; y: number }, to: { x: number; y: number }) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const halfWidth = stage.nodeWidth / 2
  const halfHeight = stage.nodeHeight / 2
  const clip = Math.min(halfWidth / Math.abs(dx), halfHeight / Math.abs(dy))
  if (!Number.isFinite(clip) || clip >= 0.5) return null
  return {
    x1: from.x + halfWidth + dx * clip, y1: from.y + halfHeight + dy * clip,
    x2: to.x + halfWidth - dx * clip, y2: to.y + halfHeight - dy * clip,
  }
}
