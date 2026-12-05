import assert from "node:assert/strict"
import { test } from "node:test"
import { parseHardwareSnapshot, usedCapacity } from "./hardware.ts"

const sample = {
  ok: true, cpu: { model: "CPU", logicalCores: 8, percent: 0 },
  memory: { totalBytes: 32, availableBytes: 24 },
  storage: { totalBytes: 128, availableBytes: 0 },
}

test("hardware reports zero readings rather than treating them as missing", () => {
  const parsed = parseHardwareSnapshot(sample)
  assert.ok(parsed)
  assert.equal(parsed.cpu.percent, 0)
  assert.deepEqual(usedCapacity(parsed.memory), { usedBytes: 8, percent: 25 })
  assert.ok(parsed.storage)
  assert.deepEqual(usedCapacity(parsed.storage), { usedBytes: 128, percent: 100 })
  assert.deepEqual(parsed.gpu, [])
})

test("hardware leaves invalid or unsupported metrics unavailable", () => {
  const parsed = parseHardwareSnapshot({
    ...sample, cpu: { ...sample.cpu, percent: 120 }, storage: { totalBytes: 10, availableBytes: 11 },
    gpu: [null, { name: " Card ", percent: null, memoryUsedMiB: 512, memoryTotalMiB: 1024, temperatureC: 52 },
      { name: "Unknown", percent: "8", memoryUsedMiB: 5, memoryTotalMiB: 4, temperatureC: Infinity }],
  })
  assert.ok(parsed)
  assert.equal(parsed.cpu.percent, null)
  assert.equal(parsed.storage, null)
  assert.deepEqual(parsed.gpu, [
    { name: "Card", percent: null, vram: { totalBytes: 1073741824, availableBytes: 536870912 }, temperatureC: 52 },
    { name: "Unknown", percent: null, vram: null, temperatureC: null },
  ])
  assert.equal(parseHardwareSnapshot({ ...sample, ok: 1 }), null)
  assert.equal(parseHardwareSnapshot({ ...sample, memory: null }), null)
  assert.equal(parseHardwareSnapshot({ ...sample, cpu: { logicalCores: 0 } }), null)
})
