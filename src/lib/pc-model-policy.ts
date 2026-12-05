export interface PcModelPolicy {
  idleMinutes: number | null
  activePolicyKnown: boolean
  activeIdleMinutes: number | null
}

export function validIdleMinutes(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1440)
}

export function parsePcModelPolicy(status: number, body: unknown): PcModelPolicy | null {
  if (status !== 200 || !body || typeof body !== "object") return null
  const p = body as Record<string, unknown>
  if (p.ok !== true || !validIdleMinutes(p.idleMinutes)) return null
  const activePolicyKnown = p.activePolicyKnown === true && validIdleMinutes(p.activeIdleMinutes)
  return {
    idleMinutes: p.idleMinutes,
    activePolicyKnown,
    activeIdleMinutes: activePolicyKnown ? p.activeIdleMinutes as number | null : null,
  }
}

export function stepIdleMinutes(minutes: number, step: number): number {
  return Math.max(1, Math.min(1440, minutes + step))
}
