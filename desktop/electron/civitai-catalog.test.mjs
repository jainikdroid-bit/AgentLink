import { test } from "node:test"
import assert from "node:assert/strict"
import { createCivitaiSearch, parseCivitaiItems } from "./civitai-catalog.ts"
import { civitaiModelTypes } from "../shared/ipc-types.ts"

const item = (id, type = "Checkpoint", extra = {}) => ({ id, type, name: "Example " + id, nsfw: false, ...extra })
const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })

test("strict SFW projection strips HTML, media, downloads, arbitrary URLs and adult or unknown ratings", () => {
  const clean = item(11, "LORA", {
    name: "  demo\nname  ",
    nsfwLevel: 3,
    creator: { username: "test", image: "https://example.test/a.jpg" },
    description: "<img src='http://example.test/leak'/>",
    modelVersions: [{ baseModel: "SDXL", files:[{name:"sample.gguf"},{name:"sample.safetensors",metadata:{format:"SafeTensor"}}], images: [{ url: "https://example.test/img" }], downloadUrl: "https://example.test/file" }],
    url: "https://example.test/alternate",
  })
  const inputs = [
    null, clean, clean, item(12, "Checkpoint"), item(13, "LORA", { nsfw: true }),
    item(14, "LORA", { nsfw: null }), item(15, "LORA", { nsfwLevel: 7 }),
    item(16, "LORA", { nsfwLevel: "1" }), item(17, "LORA", { mode: "TakenDown" }),
    item(18, "LORA", { availability: "Private" }), item("//example.test", "LORA"),
  ]
  assert.deepEqual(parseCivitaiItems({ items: inputs }, "LORA"), [
    { id:11, type:"LORA", name:"demo name", creator:"test", baseModel:"SDXL", formats:["GGUF","SafeTensor"] },
  ])
  assert.equal(parseCivitaiItems({ items: "not-an-array" }, "all"), null)
})

test("all sends no type filter, preserves LLM and unknown publisher labels, explicit filter keeps exact matching types", async () => {
  assert.ok(civitaiModelTypes.includes("LLM"))
  assert.ok(civitaiModelTypes.includes("VisionLanguage"))
  assert.ok(civitaiModelTypes.includes("ComfyWorkflows"))
  const seen = []
  const search = createCivitaiSearch(async (url, opts) => {
    seen.push(url)
    assert.equal(opts.redirect, "error")
    assert.equal(opts.credentials, "omit")
    assert.equal(opts.method, "GET")
    assert.ok(opts.signal)
    assert.equal(opts.headers.Accept, "application/json")
    return json({ items: [item(1, "LLM"), item(2, "FutureType"), item(3, "LoRA")] })
  })
  const all = await search({ query: "  Qwen & nsfw=true  ", type: "all", endpoint: "https://example.test/" })
  assert.equal(seen[0].origin + seen[0].pathname, "https://civitai.com/api/v1/models")
  assert.equal(seen[0].searchParams.get("nsfw"), "false")
  assert.equal(seen[0].searchParams.get("query"), "Qwen & nsfw=true")
  assert.equal(seen[0].searchParams.get("types"), null)
  assert.deepEqual(all.models.map(model => model.type), ["LLM", "FutureType", "LoRA"])
  assert.deepEqual((await search({ query: "Qwen", type: "LLM" })).models.map(model => model.type), ["LLM"])
  assert.equal(seen[1].searchParams.get("types"), "LLM")
})

test("invalid inputs, API failure, rate limiting and network errors are distinct from an empty successful page", async () => {
  const run = (response) => createCivitaiSearch(async () => response)({ query: "", type: "all" })
  const err = async (status, code) => assert.deepEqual(await run(new Response("", { status })), { ok: false, code })
  await err(401, "not-public")
  await err(403, "not-public")
  await err(429, "rate-limit")
  await err(502, "service")
  await err(200, "response")
  assert.deepEqual(await run(json({ invalid: true })), { ok: false, code: "response" })
  assert.deepEqual(await run(json({ items: [] })), { ok:true,models:[] })
  const network = createCivitaiSearch(async () => { throw Error("local detail must not leak") })
  assert.deepEqual(await network({ query: "", type:"all" }), { ok:false,code:"network" })
  assert.deepEqual(await network({ query: "", type:"unsupported" }), { ok:false,code:"invalid" })
  assert.deepEqual(await network({ query: "x".repeat(81), type:"all" }), { ok:false,code:"invalid" })
})

test("calls serialize and enforce a bounded response size and bounded metadata count", async () => {
  let resolve
  const search = createCivitaiSearch(() => new Promise(ok => { resolve = ok }))
  const first = search({ query:"", type:"all" })
  assert.deepEqual(await search({ query:"", type:"LORA" }), { ok:false,code:"busy" })
  resolve(new Response(JSON.stringify({ items: [] }), {
    headers: { "content-type":"application/json", "content-length":"3000000" },
  }))
  assert.deepEqual(await first, { ok:false,code:"response" })
  assert.equal(parseCivitaiItems({ items:Array.from({ length: 60 }, (_, i) => item(i+1)) }, "all").length, 12)
})
