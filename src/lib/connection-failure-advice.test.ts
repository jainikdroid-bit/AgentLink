import { strict as assert } from "node:assert"
import { test } from "node:test"
import { connectionFailureAdviceKey } from "./connection-failure-advice.ts"

test("connectionFailureAdviceKey maps every probe classification to clear beginner guidance", () => {
  assert.equal(connectionFailureAdviceKey("auth-failed"), "authFailed")
  assert.equal(connectionFailureAdviceKey("timeout"), "timeout")
  assert.equal(connectionFailureAdviceKey("server-unreachable"), "unreachable")
  assert.equal(connectionFailureAdviceKey("no-internet"), "noInternet")
  assert.equal(connectionFailureAdviceKey("tls-error"), "tlsError")
  assert.equal(connectionFailureAdviceKey("health-failed"), "healthFailed")
  assert.equal(connectionFailureAdviceKey("malformed-url"), "malformedUrl")
  assert.equal(connectionFailureAdviceKey("unknown"), "unknown")
})
