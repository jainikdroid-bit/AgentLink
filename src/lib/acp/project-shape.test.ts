import assert from "node:assert/strict"
import test from "node:test"
import { parseProject, projectPath } from "./project-shape.ts"

test("the project request uses an encoded bridge ID, never a project folder", () => {
  assert.equal(projectPath("run/a?b"), "/acp/run%2Fa%3Fb/project")
  assert.equal(projectPath("run", "docs/my note#1.md"), "/acp/run/project?file=docs%2Fmy%20note%231.md")
})

test("inventory and preview accept only the expected response; empty text is valid", () => {
  assert.deepEqual(parseProject(200, { ok: true, cwd: "/project", files: ["README", "README"], truncated: true }), {
    kind: "ok", value: { ok: true, cwd: "/project", files: ["README"], truncated: true },
  })
  assert.deepEqual(parseProject(200, { ok: true, cwd: "/project", files: [12], truncated: true }), { kind: "failed" })
  for (const unsafe of ["../outside", "/absolute", "C:/absolute", "windows\\path"]) {
    assert.deepEqual(parseProject(200, { ok: true, cwd: "/project", files: [unsafe], truncated: true }), { kind: "failed" })
  }
  assert.deepEqual(parseProject(200, { ok: true, cwd: "/project", file: "a", text: "" }, "a"), {
    kind: "ok", value: { ok: true, cwd: "/project", file: "a", text: "" },
  })
  assert.deepEqual(parseProject(200, { ok: true, cwd: "/project", file: "a", text: "" }, "b"), { kind: "failed" })
})

test("denied, stale, unsupported and non-text responses display safe status without raw server text", () => {
  const statuses = { 0: "offline", 400: "invalid", 401: "access", 403: "access", 404: "missing", 409: "changed", 413: "large", 415: "notText", 500: "failed" }
  for (const [status, kind] of Object.entries(statuses)) {
    assert.deepEqual(parseProject(Number(status), { error: "server details must not reach UI" }), { kind })
  }
})
