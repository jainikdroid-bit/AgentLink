import assert from "node:assert/strict"
import test from "node:test"
import { launcherNetworkState, networkScope } from "./network-map.ts"

test("the map honors the current chat's computer even when a different computer is selected", () => {
  assert.deepEqual(networkScope("work", "home", ["work", "home"]), { id: "work", isActive: false })
  assert.equal(networkScope("removed", "home", ["home"]), null)
  assert.deepEqual(networkScope(undefined, "home", ["home"]), { id: "home", isActive: true })
})

test("only successful launcher queries report online", () => {
  assert.equal(launcherNetworkState(200), "online")
  assert.equal(launcherNetworkState(401), "denied")
  assert.equal(launcherNetworkState(403), "denied")
  assert.equal(launcherNetworkState(404), "unsupported")
  assert.equal(launcherNetworkState(0), "offline")
  assert.equal(launcherNetworkState(500), "unknown")
})
