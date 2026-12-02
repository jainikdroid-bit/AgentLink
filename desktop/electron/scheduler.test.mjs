import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, describe, it } from "node:test"
import { AutomationScheduler, computeNextRunAt } from "./scheduler.ts"

const tempDirs = []
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentlink-sched-"))
  tempDirs.push(dir)
  return dir
}

after(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe("scheduler: computeNextRunAt", () => {
  it("computes next run for interval schedules", () => {
    const now = 1_700_000_000_000
    assert.equal(
      computeNextRunAt({ kind: "interval", intervalMinutes: 15 }, now),
      now + 15 * 60_000,
    )
    assert.equal(
      computeNextRunAt({ kind: "interval", intervalMinutes: 30 }, now, now - 10 * 60_000),
      now + 20 * 60_000,
    )
  })

  it("computes next run for daily HH:MM schedules (today vs tomorrow)", () => {
    // Local 10:30:00
    const morning = new Date(2026, 4, 10, 10, 30, 0, 0).getTime()
    const laterToday = computeNextRunAt({ kind: "daily", time: "14:15" }, morning)
    const d1 = new Date(laterToday)
    assert.equal(d1.getFullYear(), 2026)
    assert.equal(d1.getMonth(), 4)
    assert.equal(d1.getDate(), 10)
    assert.equal(d1.getHours(), 14)
    assert.equal(d1.getMinutes(), 15)

    const nextDay = computeNextRunAt({ kind: "daily", time: "09:00" }, morning)
    const d2 = new Date(nextDay)
    assert.equal(d2.getFullYear(), 2026)
    assert.equal(d2.getMonth(), 4)
    assert.equal(d2.getDate(), 11)
    assert.equal(d2.getHours(), 9)
    assert.equal(d2.getMinutes(), 0)
  })

  it("computes next run for one-shot timers", () => {
    const now = 1_700_000_000_000
    assert.equal(computeNextRunAt({ kind: "once", runAt: now + 60_000 }, now), now + 60_000)
    assert.equal(computeNextRunAt({ kind: "once", runAt: now - 1_000 }, now), null)
  })
})

describe("scheduler: AutomationScheduler persistence and execution", () => {
  it("persists items, triggers due automations in tick(), and disables one-shot after run", async () => {
    const dir = makeTempDir()
    let clock = 1_700_000_000_000
    const runEvents = []

    const sched = new AutomationScheduler({
      userDataDir: dir,
      now: () => clock,
      execute: async (item) => ({
        ok: true,
        sessionId: `sess_${item.id}`,
        summary: `Ran ${item.name}`,
      }),
      onRun: (ev) => runEvents.push(ev),
    })

    const created = sched.save({
      name: "Nightly Audit",
      prompt: "Check repo health",
      directory: "C:\\work\\repo",
      enabled: true,
      schedule: { kind: "once", runAt: clock + 5_000 },
    })

    assert.equal(created.enabled, true)
    assert.equal(created.nextRunAt, clock + 5_000)
    assert.equal(sched.list().length, 1)

    // Before due time: should not run.
    await sched.tick()
    assert.equal(runEvents.length, 0)

    // Advance past due time: should execute once and disable.
    clock += 10_000
    await sched.tick()
    assert.equal(runEvents.length, 1)
    assert.equal(runEvents[0].run.ok, true)
    assert.equal(runEvents[0].run.sessionId, `sess_${created.id}`)

    const reloaded = new AutomationScheduler({
      userDataDir: dir,
      now: () => clock,
      execute: async () => ({ ok: true }),
    })
    const items = reloaded.list()
    assert.equal(items.length, 1)
    assert.equal(items[0].enabled, false)
    assert.equal(items[0].nextRunAt, null)
    assert.equal(items[0].lastStatus, "ok")
    assert.equal(items[0].runs.length, 1)

    const removed = reloaded.remove(created.id)
    assert.equal(removed.ok, true)
    assert.equal(reloaded.list().length, 0)
  })
})
