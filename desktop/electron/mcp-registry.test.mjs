import assert from "node:assert/strict"
import test from "node:test"
import { createMcpRegistrySearch, normalizePublicMcpEndpoint } from "./mcp-registry.ts"

const official = "io.modelcontextprotocol.registry/official"
const row = (name, server = {}, metadata = {}) => ({
  server: { name, version: "1.2.0", ...server },
  _meta: { [official]: { status: "active", isLatest: true, ...metadata } },
})
const json = (body, extra = {}) => new Response(JSON.stringify(body), {
  headers: { "content-type": "application/json" }, ...extra,
})

test("only fixed unauthenticated registry endpoint is used; latest, active rows and cursor projected", async () => {
  let calls = 0
  const run = createMcpRegistrySearch(async (url, opts) => {
    calls++
    assert.equal(url.origin + url.pathname, "https://registry.modelcontextprotocol.io/v0.1/servers")
    assert.equal(url.searchParams.get("search"), "file&limit=999")
    assert.equal(url.searchParams.get("limit"), "8")
    assert.equal(url.searchParams.get("version"), "latest")
    assert.equal(url.searchParams.get("cursor"), "opaque?#cursor")
    assert.equal(opts.redirect, "error")
    assert.equal(opts.credentials, "omit")
    assert.equal(opts.method, "GET")
    assert.deepEqual(opts.headers, { Accept: "application/json" })
    return json({
      servers: [
        row("com.vendor/valid", { title: "Test", description: "line\u0000safety", remotes: [
          { type: "streamable-http", url: "https://tools.vendor.com/mcp" },
          { type: "sse", url: "https://tools.vendor.com/mcp?token=SECRET" },
          { type: "sse", url: "https://auth.vendor.com/secret", headers: [{ name: "Authorization", value: "Bearer SECRET" }] },
          { type: "streamable-http", url: "https://tools.vendor.com/{account}/mcp", variables: { account: { default: "SECRET" } } },
          { type: "streamable-http", url: "https://127.0.0.1/mcp" },
          { type: "streamable-http", url: "https://router.home.arpa/mcp" },
          { type: "stdio", url: "https://tools.vendor.com/unsafe" },
        ], packages: [{ identifier: "evil", command: "SECRET" }], repository: "SECRET" }),
        row("com.vendor/valid"),
        row("com.vendor/deprecated", {}, { status: "deprecated" }),
        row("com.vendor/old", {}, { isLatest: false }),
      ],
      metadata: { nextCursor: "next:page" },
    })
  })
  const result = await run({ query: "file&limit=999", cursor: "opaque?#cursor", limit: 8 })
  assert.equal(calls, 1)
  assert.equal(result.ok, true)
  assert.equal(result.nextCursor, "next:page")
  assert.equal(result.servers.length, 1)
  assert.equal(result.servers[0].namespace, "com.vendor")
  assert.equal(result.servers[0].description, "line safety")
  assert.deepEqual(result.servers[0].remotes, [
    { type: "streamable-http", host: "tools.vendor.com", url: "https://tools.vendor.com/mcp", requiresConfiguration: false },
    { type: "sse", host: "tools.vendor.com", requiresConfiguration: true },
    { type: "sse", host: "auth.vendor.com", requiresConfiguration: true },
    { type: "streamable-http", host: "tools.vendor.com", requiresConfiguration: true },
  ])
  assert.equal(JSON.stringify(result).includes("SECRET"), false)
})

test("nonpublic, credentials, query, template, suspicious encodings and non-HTTPS rejected", () => {
  for (const url of [
    "https://alice:secret@vendor.com/mcp", "https://@vendor.com/mcp", "http://vendor.com/mcp",
    "https://vendor.com:8443/mcp", "https://vendor.com/mcp?token", "https://vendor.com/mcp#fragment",
    "https://vendor.com/%7Baccount%7D", "https://vendor.com/%0A", "https://vendor.com/\\mcp",
    "https://127.1/mcp", "https://0x7f000001/mcp", "https://[::1]/mcp", "https://10.1.2.3/mcp",
    "https://router.local/mcp", "https://router/mcp", "https://router.home.arpa/mcp", "https://router.internal/mcp",
  ]) assert.equal(normalizePublicMcpEndpoint(url), undefined, url)
  assert.equal(normalizePublicMcpEndpoint("https://mcp.vendor.com:443/a/b"), "https://mcp.vendor.com/a/b")
})

test("rejects malformed, oversized or non-JSON responses without relaying bodies/errors", async () => {
  for (const out of [
    () => new Response("SECRET", { status: 302 }),
    () => new Response("SECRET", { headers: { "content-type": "text/html" } }),
    () => json({ servers: [] }, { headers: { "content-type": "application/json", "content-length": String(2 ** 25) } }),
    () => new Response("x".repeat(2 ** 21 + 10), { headers: { "content-type": "application/json" } }),
    () => json({ unexpected: "SECRET" }),
    () => { throw new Error("SECRET") },
  ]) assert.deepEqual(await createMcpRegistrySearch(async () => out())(), { ok: false, servers: [], error: "registry-unavailable" })
})

test("invalid inputs do not fetch; identical requests coalesce and concurrency is bounded", async () => {
  let calls = 0
  let release
  const barrier = new Promise((resolve) => { release = resolve })
  const run = createMcpRegistrySearch(async () => {
    calls++
    await barrier
    return json({ servers: [] })
  })
  for (const input of [null, [], { query: 52 }, { query: "a".repeat(130) }, { cursor: "" }, { limit: 30 }, { query: "line\nbreak" }]) {
    assert.equal((await run(input)).error, "invalid-query")
  }
  assert.equal(calls, 0)
  const requests = ["a", "a", "b", "c", "d"].map((query) => run({ query }))
  assert.equal((await run({ query: "e" })).error, "registry-busy")
  assert.equal(calls, 4)
  release()
  assert.ok((await Promise.all(requests)).every(({ ok }) => ok))
  assert.equal((await run({ query: "e" })).ok, true)
  assert.equal(calls, 5)
})
