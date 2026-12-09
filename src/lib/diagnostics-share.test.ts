import { test } from "node:test"
import assert from "node:assert/strict"
import { formatReport } from "./diagnostics-share.ts"

test("sharing keeps useful status but omits free text, URLs, network IDs and device model", () => {
  const report = {
    classification: "auth-failed" as const,
    scheme: "https",
    timestamp: "private-time",
    url: "https://local-fixture.invalid",
    host: "local-fixture.invalid",
    summary: "private-summary",
    attempts: [{
      name: "health", ok: false, status: 401, durationMs: 120,
      target: "private-target", error: "private-error", errorCause: "private-stack",
    }],
    device: { appVersion: "0.29.1", model: "private-model" },
  }
  assert.equal(formatReport(report), [
    "=== AgentLink - Connection Diagnostic ===", "Result: AUTH-FAILED", "Transport: HTTPS",
    "App: 0.29.1", "", "Probes:", "  health: FAIL HTTP 401 (120ms)",
  ].join("\n"))
})

test("sharing ignores unknown labels and invalid numeric metadata", () => {
  assert.equal(formatReport({
    classification: "unknown", scheme: "unexpected",
    attempts: [
      { name: "unexpected", ok: true, status: 200, durationMs: 100 },
      { name: "runtime", ok: false, status: 900, durationMs: Infinity },
    ],
    device: { appVersion: "unexpected" },
  }), "=== AgentLink - Connection Diagnostic ===\nResult: UNKNOWN\n\nProbes:\n  runtime: FAIL")
})
