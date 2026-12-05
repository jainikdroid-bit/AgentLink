import type { LocalModel } from "./local-model.ts"

export type PcModelStartupMode = "ask" | "onDemand" | "always"
export const PC_MODEL_STARTUP_MODES = ["ask", "onDemand", "always"] as const

export function resolvePcModelStartupMode(value: unknown): PcModelStartupMode {
  return value === "onDemand" || value === "always" ? value : "ask"
}

export function isManagedPcModel(
  model: { providerID: string; modelID: string } | null,
  providerLocal: boolean | undefined,
): boolean {
  return !!model?.modelID && /^llama[._-]?cpp$/i.test(model.providerID) && providerLocal !== false
}

export type PcModelStartupResult = { kind: "ready" | "cancelled" } | { kind: "failed"; error?: string }

export async function preparePcModel(
  model: string,
  mode: PcModelStartupMode,
  ops: {
    read: () => Promise<LocalModel[] | null>
    confirm: () => Promise<boolean>
    ensure: () => Promise<{ ok: boolean; error?: string }>
    stillCurrent: () => boolean
  },
): Promise<PcModelStartupResult> {
  const snapshot = await ops.read()
  if (!ops.stillCurrent()) return { kind: "cancelled" }
  // An already running router wakes sleeping/unloaded models on inference.
  if (snapshot?.some((entry) => entry.id === model)) return { kind: "ready" }
  if (mode === "ask" && !(await ops.confirm())) return { kind: "cancelled" }
  if (!ops.stillCurrent()) return { kind: "cancelled" }
  const result = await ops.ensure()
  if (!ops.stillCurrent()) return { kind: "cancelled" }
  return result.ok ? { kind: "ready" } : { kind: "failed", error: result.error }
}
