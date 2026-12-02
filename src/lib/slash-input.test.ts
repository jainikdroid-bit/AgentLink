import { test } from "node:test"
import assert from "node:assert/strict"
import { filterSlashCommands, isSlashPopoverActive, resolveSlashEnter, type SlashCandidate } from "./slash-input.ts"

const COMMANDS: SlashCandidate[] = [
  { trigger: "review", title: "review", description: "Review diff", icon: "code-slash-outline", type: "custom" },
  { trigger: "model", title: "Model", description: "Switch model", icon: "hardware-chip-outline", type: "builtin" },
  { trigger: "new", title: "New Session", description: "Start fresh", icon: "add-circle-outline", type: "builtin" },
]

test("isSlashPopoverActive is true only for single-token slash prefixes", () => {
  assert.equal(isSlashPopoverActive("/"), true)
  assert.equal(isSlashPopoverActive("/mod"), true)
  assert.equal(isSlashPopoverActive("/review file.ts"), false)
  assert.equal(isSlashPopoverActive("hello"), false)
  assert.equal(isSlashPopoverActive("/review\nnext"), false)
})

test("resolveSlashEnter picks the first matching command while popover is open", () => {
  const res = resolveSlashEnter("/mod", COMMANDS)
  assert.equal(res.action, "select")
  if (res.action === "select") assert.equal(res.command.trigger, "model")
})

test("resolveSlashEnter runs exact custom command or command with args on Enter", () => {
  assert.deepEqual(resolveSlashEnter("/review", COMMANDS), { action: "send", text: "/review" })
  assert.deepEqual(resolveSlashEnter("/review\n", COMMANDS), { action: "send", text: "/review" })
  assert.deepEqual(resolveSlashEnter("/review src/app.ts\n", COMMANDS), { action: "send", text: "/review src/app.ts" })
})

test("resolveSlashEnter leaves regular text and multiline messages alone", () => {
  assert.deepEqual(resolveSlashEnter("hello world", COMMANDS), { action: "none" })
  assert.deepEqual(resolveSlashEnter("/review line1\nline2\n", COMMANDS), { action: "none" })
  assert.equal(filterSlashCommands(COMMANDS, "rev").length, 1)
})
