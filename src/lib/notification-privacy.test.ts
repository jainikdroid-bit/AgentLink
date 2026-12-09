import assert from "node:assert/strict"
import { test } from "node:test"
import { notificationDetailsAllowed, privateNotificationFields } from "./notification-privacy.ts"

test("locked and unread settings disallow detailed notifications and inline actions", () => {
  assert.equal(notificationDetailsAllowed({ preferencesLoaded: true, settings: { requireBiometric: true } }), false)
  assert.equal(notificationDetailsAllowed({ preferencesLoaded: false, settings: { requireBiometric: false } }), false)
  assert.equal(notificationDetailsAllowed({ preferencesLoaded: true, settings: { requireBiometric: false } }), true)
})

test("private notifications carry only a generic label and no session, request or connection ID", () => {
  assert.deepEqual(privateNotificationFields("permissions", "Permission request"), {
    title: "AgentLink", body: "Permission request", data: { category: "permissions", privateNotice: true },
  })
})
