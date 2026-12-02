import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import type {
  AutomationItem,
  AutomationRunEvent,
  AutomationRunRecord,
  AutomationSaveInput,
  AutomationSchedule,
} from "../shared/ipc-types.ts"
import { sanitizeText } from "./security.ts"

const MAX_RUNS_PER_ITEM = 10
const TICK_INTERVAL_MS = 15_000

export function normalizeSchedule(schedule: AutomationSchedule): AutomationSchedule {
  if (schedule?.kind === "interval") {
    const mins = Math.round(Number(schedule.intervalMinutes) || 60)
    return { kind: "interval", intervalMinutes: Math.min(Math.max(mins, 1), 10_080) }
  }
  if (schedule?.kind === "daily") {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(schedule.time || "").trim())
    const hh = m ? m[1].padStart(2, "0") : "09"
    const mm = m ? m[2].padStart(2, "0") : "00"
    return { kind: "daily", time: `${hh}:${mm}` }
  }
  const runAt = Number(schedule?.kind === "once" ? schedule.runAt : Date.now() + 60_000)
  return { kind: "once", runAt: Number.isFinite(runAt) ? Math.round(runAt) : Date.now() + 60_000 }
}

/**
 * Pure next-run calculation for interval, daily (local HH:MM), and one-shot schedules.
 * Returns null if disabled or if a one-shot timestamp is already in the past.
 */
export function computeNextRunAt(
  schedule: AutomationSchedule,
  now = Date.now(),
  lastRunAt?: number,
): number | null {
  const normalized = normalizeSchedule(schedule)
  if (normalized.kind === "interval") {
    const stepMs = normalized.intervalMinutes * 60_000
    if (typeof lastRunAt === "number" && Number.isFinite(lastRunAt) && lastRunAt > 0) {
      const candidate = lastRunAt + stepMs
      return candidate > now ? candidate : now + stepMs
    }
    return now + stepMs
  }

  if (normalized.kind === "daily") {
    const [hh, mm] = normalized.time.split(":").map((n) => Number.parseInt(n, 10))
    const target = new Date(now)
    target.setHours(hh, mm, 0, 0)
    if (target.getTime() <= now) {
      target.setDate(target.getDate() + 1)
      target.setHours(hh, mm, 0, 0)
    }
    return target.getTime()
  }

  // kind === "once"
  return normalized.runAt > now ? normalized.runAt : null
}

export interface ExecuteAutomationResult {
  ok: boolean
  sessionId?: string
  summary?: string
  error?: string
}

export interface AutomationSchedulerOptions {
  userDataDir: string
  execute: (item: AutomationItem) => Promise<ExecuteAutomationResult>
  onRun?: (event: AutomationRunEvent) => void
  now?: () => number
  tickMs?: number
}

export class AutomationScheduler {
  private readonly filePath: string
  private readonly executeFn: (item: AutomationItem) => Promise<ExecuteAutomationResult>
  private readonly onRunCb?: (event: AutomationRunEvent) => void
  private readonly nowFn: () => number
  private readonly tickMs: number
  private items: AutomationItem[] = []
  private readonly runningIds = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null

  constructor(options: AutomationSchedulerOptions) {
    this.filePath = path.join(options.userDataDir, "automations.json")
    this.executeFn = options.execute
    this.onRunCb = options.onRun
    this.nowFn = options.now ?? Date.now
    this.tickMs = options.tickMs ?? TICK_INTERVAL_MS
    this.items = this.loadFromDisk()
  }

  private loadFromDisk(): AutomationItem[] {
    try {
      if (!fs.existsSync(this.filePath)) return []
      const raw = fs.readFileSync(this.filePath, "utf8")
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return []
      const now = this.nowFn()
      return parsed
        .filter((x): x is AutomationItem => Boolean(x && typeof x === "object" && typeof x.id === "string"))
        .map((x) => {
          const schedule = normalizeSchedule(x.schedule)
          const enabled = Boolean(x.enabled)
          const existingNext = typeof x.nextRunAt === "number" && Number.isFinite(x.nextRunAt) ? x.nextRunAt : null
          const nextRunAt = enabled
            ? existingNext !== null
              ? existingNext
              : computeNextRunAt(schedule, now, x.lastRunAt)
            : null
          return {
            id: x.id,
            name: String(x.name || "Automation").slice(0, 120),
            prompt: String(x.prompt || ""),
            directory: String(x.directory || ""),
            enabled,
            schedule,
            createdAt: Number(x.createdAt) || now,
            updatedAt: Number(x.updatedAt) || now,
            ...(typeof x.lastRunAt === "number" ? { lastRunAt: x.lastRunAt } : {}),
            ...(x.lastStatus === "ok" || x.lastStatus === "error" ? { lastStatus: x.lastStatus } : {}),
            ...(typeof x.lastSessionId === "string" ? { lastSessionId: x.lastSessionId } : {}),
            nextRunAt,
            runs: Array.isArray(x.runs) ? x.runs.slice(0, MAX_RUNS_PER_ITEM) : [],
          }
        })
    } catch {
      return []
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    fs.writeFileSync(this.filePath, JSON.stringify(this.items, null, 2), "utf8")
  }

  list(): AutomationItem[] {
    return this.items.map((item) => ({ ...item, runs: [...item.runs] }))
  }

  save(input: AutomationSaveInput): AutomationItem {
    const now = this.nowFn()
    const schedule = normalizeSchedule(input.schedule)
    const enabled = Boolean(input.enabled)
    const existingIdx = input.id ? this.items.findIndex((x) => x.id === input.id) : -1
    const prev = existingIdx >= 0 ? this.items[existingIdx] : null

    const item: AutomationItem = {
      id: prev ? prev.id : `auto-${crypto.randomBytes(6).toString("hex")}`,
      name: String(input.name || "Automation").trim().slice(0, 120) || "Automation",
      prompt: String(input.prompt || "").trim().slice(0, 20_000),
      directory: String(input.directory || "").trim(),
      enabled,
      schedule,
      createdAt: prev ? prev.createdAt : now,
      updatedAt: now,
      ...(prev?.lastRunAt !== undefined ? { lastRunAt: prev.lastRunAt } : {}),
      ...(prev?.lastStatus !== undefined ? { lastStatus: prev.lastStatus } : {}),
      ...(prev?.lastSessionId !== undefined ? { lastSessionId: prev.lastSessionId } : {}),
      nextRunAt: enabled ? computeNextRunAt(schedule, now) : null,
      runs: prev ? prev.runs : [],
    }

    if (existingIdx >= 0) {
      this.items[existingIdx] = item
    } else {
      this.items.unshift(item)
    }
    this.persist()
    return { ...item, runs: [...item.runs] }
  }

  remove(id: string): { ok: boolean } {
    const before = this.items.length
    this.items = this.items.filter((x) => x.id !== id)
    if (this.items.length !== before) {
      this.persist()
    }
    return { ok: this.items.length !== before }
  }

  async runNow(id: string): Promise<AutomationRunRecord> {
    const item = this.items.find((x) => x.id === id)
    if (!item) {
      throw new Error(`Automation not found: ${id}`)
    }
    if (this.runningIds.has(id)) {
      throw new Error(`Automation is already running: ${item.name}`)
    }

    this.runningIds.add(id)
    const startedAt = this.nowFn()
    let execRes: ExecuteAutomationResult
    try {
      execRes = await this.executeFn({ ...item, runs: [...item.runs] })
    } catch (error) {
      execRes = {
        ok: false,
        error: sanitizeText(error instanceof Error ? error.message : String(error)),
      }
    } finally {
      this.runningIds.delete(id)
    }

    const finishedAt = this.nowFn()
    const run: AutomationRunRecord = {
      id: `run-${crypto.randomBytes(5).toString("hex")}`,
      automationId: item.id,
      startedAt,
      finishedAt,
      ok: Boolean(execRes.ok),
      ...(execRes.sessionId ? { sessionId: execRes.sessionId } : {}),
      ...(execRes.summary ? { summary: sanitizeText(execRes.summary).slice(0, 300) } : {}),
      ...(execRes.error ? { error: sanitizeText(execRes.error).slice(0, 300) } : {}),
    }

    // Re-fetch in case item was updated/removed while running.
    const live = this.items.find((x) => x.id === id)
    if (live) {
      live.lastRunAt = finishedAt
      live.lastStatus = run.ok ? "ok" : "error"
      if (run.sessionId) live.lastSessionId = run.sessionId
      live.runs = [run, ...live.runs].slice(0, MAX_RUNS_PER_ITEM)
      if (live.schedule.kind === "once") {
        live.enabled = false
        live.nextRunAt = null
      } else if (live.enabled) {
        live.nextRunAt = computeNextRunAt(live.schedule, finishedAt, finishedAt)
      } else {
        live.nextRunAt = null
      }
      live.updatedAt = finishedAt
      this.persist()
      this.onRunCb?.({ automation: { ...live, runs: [...live.runs] }, run })
    }

    return run
  }

  async tick(): Promise<void> {
    const now = this.nowFn()
    const due = this.items.filter(
      (item) =>
        item.enabled &&
        item.nextRunAt !== null &&
        item.nextRunAt <= now &&
        !this.runningIds.has(item.id),
    )
    for (const item of due) {
      // Advance nextRunAt immediately so overlapping ticks don't re-trigger.
      item.nextRunAt = item.schedule.kind === "once" ? null : computeNextRunAt(item.schedule, now, now)
      this.persist()
      await this.runNow(item.id).catch(() => {})
    }
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      void this.tick()
    }, this.tickMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
