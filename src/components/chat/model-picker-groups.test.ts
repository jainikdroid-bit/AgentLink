import assert from "node:assert/strict"
import test from "node:test"
import { modelSections, selectedModel } from "./model-picker-groups.ts"

const providers = [
  { id: "proroad", name: "ProRoad", models: [{ id: "catalog/first", name: "First" }, { id: "catalog/second", name: "Second" }] },
  { id: "llama", name: "My local models", local: true, models: [{ id: "catalog/first", name: "Local first" }] },
]

test("local first, providers collapsed, selection independent", () => {
  const sections = modelSections(providers, "all", "", new Set())
  assert.deepEqual(sections.map(s => [s.key, s.count, s.data.length]), [["llama", 1, 0], ["proroad", 2, 0]])
  assert.deepEqual(selectedModel(providers, { providerID: "proroad", modelID: "catalog/first" }), {
    providerID: "proroad", providerName: "ProRoad", modelID: "catalog/first", modelName: "First",
  })
})

test("expansion only opens the requested provider and retains exact model IDs", () => {
  const sections = modelSections(providers, "all", "", new Set(["proroad"]))
  assert.deepEqual(sections[0].data, [])
  assert.deepEqual(sections[1].data.map(m => m.modelID), ["catalog/first", "catalog/second"])
})

test("search stays grouped by provider and honors source filters", () => {
  assert.deepEqual(modelSections(providers, "all", " first ", new Set()).map(s => [s.key, s.data[0]?.modelName]),
    [["llama", "Local first"], ["proroad", "First"]])
  assert.deepEqual(modelSections(providers, "local", "ProRoad", new Set()), [])
})
