/** Pure parser for the paired computer's authenticated launcher snapshot. */
export interface HardwareCapacity {
  totalBytes: number
  availableBytes: number
}

export interface HardwareGpu {
  name: string
  percent: number | null
  vram: HardwareCapacity | null
  temperatureC: number | null
}

export interface HardwareSnapshot {
  cpu: { model: string | null; logicalCores: number; percent: number | null }
  memory: HardwareCapacity
  storage: HardwareCapacity | null
  gpu: HardwareGpu[]
}

const object = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim().slice(0, 160) : null
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null

function percent(value: unknown): number | null {
  const num = finite(value)
  return num !== null && num >= 0 && num <= 100 ? num : null
}

function capacity(total: unknown, available: unknown): HardwareCapacity | null {
  const totalBytes = finite(total)
  const availableBytes = finite(available)
  return totalBytes !== null && totalBytes > 0 && availableBytes !== null && availableBytes >= 0 && availableBytes <= totalBytes
    ? { totalBytes, availableBytes }
    : null
}

export function parseHardwareSnapshot(value: unknown): HardwareSnapshot | null {
  const root = object(value)
  const cpu = object(root?.cpu)
  const mem = object(root?.memory)
  const disk = object(root?.storage)
  const logicalCores = finite(cpu?.logicalCores)
  const memory = capacity(mem?.totalBytes, mem?.availableBytes)
  if (root?.ok !== true || !cpu || logicalCores === null || !Number.isInteger(logicalCores) || logicalCores < 1 || !memory) return null
  const gpu: HardwareGpu[] = []
  if (Array.isArray(root.gpu)) {
    for (const raw of root.gpu.slice(0, 16)) {
      const row = object(raw)
      const name = text(row?.name)
      if (!name || !row) continue
      const used = finite(row.memoryUsedMiB)
      const total = finite(row.memoryTotalMiB)
      const temperature = finite(row.temperatureC)
      gpu.push({
        name,
        percent: percent(row.percent),
        vram: used !== null && total !== null ? capacity(total * 1048576, (total - used) * 1048576) : null,
        temperatureC: temperature !== null && temperature >= -40 && temperature <= 180 ? temperature : null,
      })
    }
  }
  return {
    cpu: { model: text(cpu.model), logicalCores, percent: percent(cpu.percent) },
    memory,
    storage: capacity(disk?.totalBytes, disk?.availableBytes),
    gpu,
  }
}

export function usedCapacity(value: HardwareCapacity): { usedBytes: number; percent: number } {
  const usedBytes = value.totalBytes - value.availableBytes
  return { usedBytes, percent: usedBytes / value.totalBytes * 100 }
}
