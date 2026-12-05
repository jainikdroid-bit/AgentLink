import { test } from "node:test"
import assert from "node:assert/strict"
import { catalogHardware, estimateFit, modelCategories, offlineModels } from "../src/lib/offline-model-catalog.ts"

const gib = 1024 ** 3
const pc = (values = {}) => ({
 at: 1, platform: "win32", cpu: { model: null, logicalCores: 4, percent: null },
 memory: { availableBytes: 16 * gib, totalBytes: 32 * gib },
 storage: { availableBytes: 100 * gib, totalBytes: 200 * gib },
 gpu: [
  { name: "One", percent: null, memoryUsedMiB: 4096, memoryTotalMiB: 12288, temperatureC: null },
  { name: "Two", percent: null, memoryUsedMiB: 512, memoryTotalMiB: 5120, temperatureC: null },
 ],
 ...values,
})

test("catalog hardware shows free resources, not total, and takes the best single GPU", () => {
 assert.deepEqual(catalogHardware(pc()), { ram:16, vram:8, disk:100 })
 assert.deepEqual(catalogHardware(null), { ram:null, vram:null, disk:null })
 assert.deepEqual(catalogHardware(pc({ gpu: [{ memoryUsedMiB: null, memoryTotalMiB: 0 }], storage: null })), { ram:16, vram:null, disk:null })
 assert.equal(catalogHardware(pc({gpu:[{memoryUsedMiB: 4097, memoryTotalMiB: 4096}]})).vram, 0)
})

test("models cover each category and source links are static HTTPS publisher file/catalog pages", () => {
 assert.deepEqual([...new Set(offlineModels.map(model => model.category))], modelCategories)
 assert.equal(new Set(offlineModels.map(model => model.id)).size, offlineModels.length)
 for (const model of offlineModels) {
  assert.ok(model.license.trim())
  assert.ok(model.ram > 0 && model.vram > 0 && model.disk > 0)
  assert.ok(model.source.startsWith("https://"))
  assert.ok(model.files.startsWith("https://"))
  if (model.runtime === "ComfyUI") assert.ok(model.setup.startsWith("https://"))
 }
})

test("fit catches known shortfalls, handles unknown hardware and never requires a GPU for GGUF", () => {
 const chat = offlineModels.find(model => model.id === "qwen3-4")
 const video = offlineModels.find(model => model.id === "wan-13")
 assert.equal(estimateFit(chat, { ram:16, vram:null, disk:30 }), "cpu")
 assert.equal(estimateFit(chat, { ram:16, vram:0, disk:30 }), "cpu")
 assert.equal(estimateFit(chat, { ram:16, vram:8, disk:30 }), "estimated")
 assert.equal(estimateFit(chat, { ram:5, vram:8, disk:30 }), "tight")
 assert.equal(estimateFit(chat, { ram:null, vram:null, disk:1 }), "low")
 assert.equal(estimateFit(video, { ram:16, vram:null, disk:30 }), "unknown")
 assert.equal(estimateFit(video, { ram:16, vram:8, disk:30 }), "low")
 assert.equal(estimateFit(video, { ram:24, vram:16, disk:30 }), "estimated")
})
