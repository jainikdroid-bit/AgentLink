import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import test from "node:test"
import { createClientSupervisor } from "./client-supervisor.ts"

const image = { exe: "trusted-app.exe", args: [], owned: true }
const packageActivator = { exe: "explorer.exe", args: ["shell:AppsFolder\\vendor"], owned: false }
const backend = { exe: "opencode.exe", args: ["serve", "--hostname", "127.0.0.1", "--port", "4096"], owned: true }

function fixture() {
  const snapshot = {
    known: true,
    clients: {
      opencode: { gui: image, guiRunning: false, cliInstalled: true, cliRunning: false },
      codex: { gui: packageActivator, guiRunning: false, cliInstalled: true, cliRunning: false },
      claude: { gui: packageActivator, guiRunning: true, cliInstalled: true, cliRunning: false },
      antigravity: { gui: image, guiRunning: false, cliInstalled: false, cliRunning: false },
    },
    openCode: { available: true, occupied: false, healthy: false, target: backend, makeHealthCheck: async () => true },
  }
  const starts = [], stops = [], children = new Map()
  const service = createClientSupervisor(() => "", {
    platform: "win32",
    inventory: async () => snapshot,
    spawn: (target, mode) => {
      starts.push([target, mode])
      const child = new EventEmitter()
      child.pid = 100 + starts.length
      children.set(child.pid, child)
      child.unref = () => {}
      child.kill = () => { stops.push(child.pid); child.emit("exit", 0); return true }
      queueMicrotask(() => child.emit("spawn"))
      return child
    },
    closeWindow: async (pid, exe) => {
      stops.push([pid, exe])
      children.get(pid).emit("exit", 0)
      return true
    },
  })
  return { snapshot, starts, stops, service }
}

test("inventory reports installed, unsupported CLI, and external GUI distinctly without startup", async () => {
  const { starts, service } = fixture()
  const entries = Object.fromEntries((await service.list()).map(({ id, ...modes }) => [id, modes]))
  assert.equal(entries.opencode.cli.canStart, true)
  assert.equal(entries.codex.cli.reason, "cli-on-demand")
  assert.equal(entries.claude.gui.running, "external")
  assert.equal(entries.claude.gui.canStop, false)
  assert.equal(entries.antigravity.cli.installed, false)
  assert.deepEqual(starts, [])
})

test("explicit valid actions start a backend and stop only the owned child; duplicate start is serialized", async () => {
  const { starts, stops, service } = fixture()
  const first = service.action("opencode", "cli", "start")
  assert.deepEqual(await service.action("opencode", "cli", "start"), { ok: false, error: "busy" })
  assert.deepEqual(await first, { ok: true })
  assert.deepEqual(starts, [[backend, "cli"]])
  assert.equal((await service.list()).find((x) => x.id === "opencode").cli.running, "owned")
  assert.deepEqual(await service.action("opencode", "cli", "stop"), { ok: true })
  assert.deepEqual(stops, [101])
})

test("external/packaged applications are never stopped and unsupported targets never execute", async () => {
  const { snapshot, starts, stops, service } = fixture()
  assert.deepEqual(await service.action("claude", "gui", "stop"), { ok: false, error: "external" })
  assert.deepEqual(await service.action("claude", "cli", "start"), { ok: false, error: "cli-on-demand" })
  assert.deepEqual(await service.action("..\\app", "gui", "start"), { ok: false, error: "invalid-action" })
  snapshot.openCode.occupied = true
  assert.deepEqual(await service.action("opencode", "cli", "start"), { ok: false, error: "launcher-unavailable" })
  assert.deepEqual(await service.action("codex", "gui", "start"), { ok: true })
  assert.deepEqual(starts, [[packageActivator, "gui"]])
  assert.deepEqual(await service.action("codex", "gui", "stop"), { ok: false, error: "external" })
  assert.deepEqual(stops, [])
})

test("known GUI is started visibly and closed only via its owned PID and executable", async () => {
  const { starts, stops, service } = fixture()
  assert.deepEqual(await service.action("antigravity", "gui", "start"), { ok: true })
  assert.deepEqual(starts, [[image, "gui"]])
  assert.deepEqual(await service.action("antigravity", "gui", "stop"), { ok: true })
  assert.deepEqual(stops, [[101, image.exe]])
})

test("unsupported hosts never query Windows inventory", async () => {
  const service = createClientSupervisor(() => "", { platform: "linux", inventory: async () => assert.fail() })
  const values = await service.list()
  assert.equal(values.length, 4)
  assert.equal(values[0].gui.reason, "unsupported-platform")
  assert.deepEqual(await service.action("opencode", "cli", "start"), { ok: false, error: "unsupported-platform" })
})
