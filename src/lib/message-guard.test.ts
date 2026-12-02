import { test } from "node:test"
import assert from "node:assert/strict"
import {
  INITIAL_MESSAGE_LIMIT,
  MAX_TOOL_TEXT_CHARS,
  nextMessageWindowLimit,
  sanitizeMessageParts,
  sanitizePartForMemory,
  truncateToolText,
} from "./message-guard.ts"

test("INITIAL_MESSAGE_LIMIT is 50 and nextMessageWindowLimit grows in safe increments", () => {
  assert.equal(INITIAL_MESSAGE_LIMIT, 50)
  assert.equal(nextMessageWindowLimit(0), 50)
  assert.equal(nextMessageWindowLimit(50), 100)
  assert.equal(nextMessageWindowLimit(120), 170)
  assert.equal(nextMessageWindowLimit(-10), 50)
})

test("truncateToolText keeps short text intact and marks omitted count on huge text", () => {
  assert.equal(truncateToolText("hello", 10), "hello")
  const cut = truncateToolText("a".repeat(25), 10)
  assert.equal(cut, `${"a".repeat(10)}\n… [truncated 15 chars]`)
})

test("sanitizePartForMemory truncates giant tool output and input fields without mutating originals", () => {
  const huge = "x".repeat(MAX_TOOL_TEXT_CHARS + 500)
  const part = {
    id: "p1",
    messageID: "m1",
    type: "tool",
    tool: "bash",
    state: {
      status: "completed",
      input: { command: "cat big.log", content: huge },
      output: huge,
    },
  }
  const clean = sanitizePartForMemory(part)
  assert.notEqual(clean, part)
  assert.ok(typeof clean.state.output === "string")
  assert.ok(clean.state.output.includes("[truncated 500 chars]"))
  assert.ok(((clean.state.input as Record<string, string>).content).includes("[truncated 500 chars]"))
  assert.equal((part.state.output as string).length, MAX_TOOL_TEXT_CHARS + 500)
})

test("sanitizePartForMemory preserves references for small tool parts and non-tool parts", () => {
  const smallTool = { id: "p2", type: "tool", state: { output: "ok", input: { command: "ls" } } }
  const textPart = { id: "p3", type: "text", text: "y".repeat(50_000) }
  assert.equal(sanitizePartForMemory(smallTool), smallTool)
  assert.equal(sanitizePartForMemory(textPart), textPart)
  const list = [smallTool, textPart]
  assert.equal(sanitizeMessageParts(list), list)
})
