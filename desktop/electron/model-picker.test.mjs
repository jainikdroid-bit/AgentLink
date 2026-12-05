import { test } from "node:test"
import assert from "node:assert/strict"
import { desktopModelKey, groupDesktopModels } from "../src/lib/model-picker.ts"

const model = (providerID, providerName, modelID, name = modelID, providerLocal = undefined) =>
  ({ providerID, providerName, modelID, name, providerLocal })

test("provider sections preserve identity, put local first, then sort configured names", () => {
  const local1 = model("llama.cpp", "PC llama", "qwen-2")
  const local2 = model("custom", "Router model", "gpt-oss", "GPT OSS", true)
  const openRouter = model("openrouter", "OpenRouter", "qwen-2")
  const pro = model("proxy-3", "ProRoad", "alias")
  const ollamaCloud = model("ollama", "Ollama Cloud", "qwen-2", "Qwen 2", false)
  const result = groupDesktopModels([pro, openRouter, local2, local1, ollamaCloud, local1], "en")
  assert.deepEqual(result.map((g) => [g.id, g.local]), [
    ["llama.cpp", true], ["custom", true], ["ollama", false], ["openrouter", false], ["proxy-3", false],
  ])
  assert.equal(result[0].models.length, 1)
  assert.equal(desktopModelKey(openRouter), "openrouter::qwen-2")
  assert.equal(desktopModelKey(local1), "llama.cpp::qwen-2")
})

test("search scopes provider sections to matching names and IDs without mutating models", () => {
  const models = [
    model("proxy", "ProRoad", "org/alpha", "Alpha"),
    model("proxy", "ProRoad", "org/beta", "Beta"),
    model("local", "My models", "org/alpha", "Альфа"),
  ]
  assert.deepEqual(groupDesktopModels(models, "en", "  proRoad ALPHA ").flatMap((g) => g.models), [models[0]])
  assert.deepEqual(groupDesktopModels(models, "ru", "АЛЬФА").flatMap((g) => g.models), [models[2]])
  assert.equal(groupDesktopModels(models, "en")[1].models.length, 2)
  assert.deepEqual(groupDesktopModels(models, "en", "not present"), [])
})
