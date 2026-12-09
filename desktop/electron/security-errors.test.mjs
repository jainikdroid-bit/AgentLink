import assert from "node:assert/strict"
import { test } from "node:test"
import { buildPtyWebSocketUrl, buildTargetUrl, deriveLauncherUrl, normalizeProxyPath } from "./security.ts"

test("desktop validation errors contain only a fixed description", () => {
  const cases = [
    [() => normalizeProxyPath("relative-draft"), "Invalid proxy path"],
    [() => buildTargetUrl("invalid-draft", "/session"), "Invalid target base URL"],
    [() => deriveLauncherUrl("invalid-draft"), "Invalid server URL"],
    [() => deriveLauncherUrl("https://example.invalid", 4095, "invalid-override"), "Invalid launcher URL"],
    [() => buildPtyWebSocketUrl("invalid-draft", "fixture"), "Invalid PTY base URL"],
    [() => buildPtyWebSocketUrl("https://example.invalid", "fixture", { apiPrefix: "relative-prefix" }), "Invalid PTY apiPrefix"],
  ]
  for (const [run, message] of cases) assert.throws(run, { name: "Error", message })
})

test("desktop URL parser errors do not retain the supplied input", () => {
  const malformed = "https://[bad-host]"
  for (const [run, message] of [
    [() => buildTargetUrl(malformed, "/session"), "Invalid target base URL"],
    [() => deriveLauncherUrl(malformed), "Invalid server URL"],
    [() => buildPtyWebSocketUrl(malformed, "fixture"), "Invalid PTY base URL"],
  ]) {
    assert.throws(run, (error) => error.message === message && !("input" in error) && !("cause" in error))
  }
})
