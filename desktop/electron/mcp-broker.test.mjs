import assert from "node:assert/strict"
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import { request } from "node:http"
import os from "node:os"
import path from "node:path"
import { PassThrough } from "node:stream"
import test from "node:test"
import { createMcpBroker } from "./mcp-broker.ts"
import { publicIpv4 } from "./mcp-network.ts"

const upstream = "https://mcp.vendor.com/v1/mcp"
const issuer = "https://auth.vendor.com"
const item = { id: "com.vendor/verified", title: "Test", url: upstream, transport: "streamable-http" }
const oauthMeta = "https://mcp.vendor.com/.well-known/oauth-protected-resource/v1/mcp"
const authMeta = issuer + "/.well-known/oauth-authorization-server"
const noCalls = async () => { throw new Error("unexpected outgoing connection") }

function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentlink-broker-test-"))
  const file = path.join(dir, "catalog.json")
  const browsers = []
  const instances = []
  const key = randomBytes(32)
  function encrypt(clear) {
    const iv = randomBytes(12)
    const cipher = createCipheriv("aes-256-gcm", key, iv)
    const body = Buffer.concat([cipher.update(clear), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64")
  }
  function decrypt(encoded) {
    const data = Buffer.from(encoded, "base64")
    const plain = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12))
    plain.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([plain.update(data.subarray(28)), plain.final()]).toString()
  }
  const opts = { encrypt, decrypt, openBrowser: async (url) => { browsers.push(url) },
    checkBrowserDestination: async () => {}, https: noCalls, ...options }
  function create(custom) {
    const active = createMcpBroker(file, { ...opts, ...custom })
    instances.push(active)
    return active
  }
  t.after(() => {
    for (const active of instances) active.close()
    // Clean up exact generated file; the directory contains no user data.
    fs.rmSync(file, { force: true })
    fs.rmdirSync(dir)
  })
  return { file, browsers, create }
}

function hit(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      const buf = []
      res.on("data", (chunk) => buf.push(chunk))
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(buf).toString() }))
    })
    req.setTimeout(3000, () => req.destroy(new Error("test timeout")))
    req.on("error", reject)
    req.end(body)
  })
}
function answer(data, statusCode = 200, headers = { "content-type": "application/json" }) {
  const body = new PassThrough()
  body.statusCode = statusCode
  body.headers = headers
  body.end(Buffer.from(JSON.stringify(data)))
  return body
}

test("proxy accepts only loopback authenticated scoped JSON-RPC, rejects cross-site and never forwards arbitrary paths, URLs or incoming authorization", async (t) => {
  const requests = []
  const { create } = fixture(t, { https: async (...args) => { requests.push(args); return answer({ jsonrpc: "2.0", result: {} }) } })
  const broker = create()
  assert.equal(broker.list().proxy.enabled, false)
  assert.equal(broker.install(item).ok, true)
  assert.equal(broker.install(item).error, "already-installed")
  assert.equal(broker.install({ id: "unsafe", url: "https://127.0.0.1/?target=example.com", transport: "streamable-http" }).error, "unsafe-endpoint")
  assert.equal(broker.install({ id: "stdio", transport: "stdio", command: "program.exe" }).error, "invalid-input")
  assert.equal(broker.connection(item.id).ok, false)
  assert.equal((await broker.setProxyEnabled(true)).ok, true)
  const { url, bearer } = broker.connection(item.id)
  assert.ok(url.startsWith("http://127.0.0.1:"))
  assert.equal((await hit(url)).status, 401)
  assert.equal((await hit(url, { headers: { Host: "attacker.example", Authorization: "Bearer " + bearer } })).status, 403)
  assert.equal((await hit(url, { headers: { Origin: "https://unrelated.example", Authorization: "Bearer " + bearer } })).status, 403)
  assert.equal((await hit(url + "?url=https://another-domain.com", { headers: { Authorization: "Bearer " + bearer } })).status, 404)
  assert.equal((await hit(url, { method: "PUT", headers: { Authorization: "Bearer " + bearer } })).status, 405)
  assert.equal((await hit(url, { method: "POST", headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" }, body: "{}" })).status, 400)
  const body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
  const result = await hit(url, { method: "POST", headers: { Authorization: "Bearer " + bearer, Cookie: "must-not-forward",
    "Content-Type": "application/json", "MCP-Protocol-Version": "2025-11-25" }, body })
  assert.equal(result.status, 200)
  assert.equal(requests.length, 1)
  assert.equal(requests[0][0], upstream)
  assert.equal(requests[0][1], "POST")
  assert.equal(requests[0][2]["mcp-protocol-version"], "2025-11-25")
  assert.equal(requests[0][2].Authorization, undefined)
  assert.equal(requests[0][2].Cookie, undefined)
  assert.equal(requests[0][3].toString(), body)
  assert.equal(broker.remove(item.id).ok, true)
  assert.equal((await hit(url, { headers: { Authorization: "Bearer " + bearer } })).status, 404)
  assert.equal((await broker.setProxyEnabled(false)).ok, true)
  assert.equal(broker.list().proxy.listening, false)
})

test("metadata/approval flow ties OAuth code to original server, callback state, S256 verifier and OS ciphertext; persists and recovers", async (t) => {
  let mcpCalled = 0, tokens = 0, verifyRegistration
  let time = Date.now()
  let browserChallenge
  const outbound = async (url, method, headers, body) => {
    if (url === oauthMeta) return answer({ resource: upstream, authorization_servers: [issuer] })
    if (url === authMeta) return answer({ issuer, code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
      authorization_endpoint: issuer + "/approve", token_endpoint: issuer + "/token", registration_endpoint: issuer + "/register" })
    if (url === issuer + "/register") {
      assert.equal(method, "POST")
      verifyRegistration = JSON.parse(body.toString()).redirect_uris[0]
      return answer({ client_id: "native-client", token_endpoint_auth_method: "none" }, 201)
    }
    if (url === issuer + "/token") {
      const args = new URLSearchParams(body.toString())
      assert.equal(method, "POST")
      assert.equal(args.get("resource"), upstream)
      assert.equal(args.get("client_id"), "native-client")
      tokens++
      if (args.get("grant_type") === "authorization_code") {
        assert.equal(args.get("redirect_uri"), verifyRegistration)
        assert.equal(args.get("code"), "known-code")
        assert.equal(createHash("sha256").update(args.get("code_verifier")).digest("base64url"), browserChallenge)
        return answer({ access_token: "access-original", refresh_token: "refresh-secret", expires_in: 60, token_type: "Bearer" })
      }
      assert.equal(args.get("grant_type"), "refresh_token")
      assert.equal(args.get("refresh_token"), "refresh-secret")
      return answer({ access_token: "access-rotated", expires_in: 60, token_type: "Bearer" })
    }
    assert.equal(url, upstream)
    assert.equal(headers.Authorization, "Bearer access-rotated")
    mcpCalled++
    return answer({ jsonrpc: "2.0", result: {} })
  }
  const { create, file, browsers } = fixture(t, { https: outbound, now: () => time })
  let broker = create()
  assert.equal(broker.install(item).ok, true)
  assert.equal(browsers.length, 0)
  assert.equal((await broker.authorize(item.id)).pendingAuthorization, true)
  assert.equal(broker.list().installed[0].authorization, "none")
  const auth = new URL(browsers[0])
  browserChallenge = auth.searchParams.get("code_challenge")
  assert.match(browserChallenge, /^[\w-]{43}$/)
  assert.equal(auth.searchParams.get("code_challenge_method"), "S256")
  assert.equal(auth.searchParams.get("resource"), upstream)
  assert.equal(auth.searchParams.get("code_verifier"), null)
  const state = auth.searchParams.get("state")
  const redirect = auth.searchParams.get("redirect_uri")
  const callback = redirect + "?code=known-code&iss=" + encodeURIComponent(issuer) + "&state="
  assert.equal((await hit(callback + "invalid")).status, 400)
  assert.equal(tokens, 0)
  assert.equal((await hit(callback + state)).status, 200)
  assert.equal(tokens, 1)
  assert.equal((await hit(callback + state)).status, 400)
  assert.equal(tokens, 1)
  assert.equal(broker.list().installed[0].authorization, "authorized")
  const stored = fs.readFileSync(file, "utf8")
  assert.equal(stored.includes("access-original"), false)
  assert.equal(stored.includes("refresh-secret"), false)
  assert.equal(JSON.stringify(broker.list()).includes("cipher"), false)
  broker.close()
  broker = create()
  assert.equal(broker.list().installed[0].authorization, "authorized")
  assert.equal(broker.list().proxy.enabled, false)
  time += 120_000
  assert.equal((await broker.setProxyEnabled(true)).ok, true)
  const details = broker.connection(item.id)
  assert.equal((await hit(details.url, { headers: { Authorization: "Bearer " + details.bearer } })).status, 200)
  assert.equal(mcpCalled, 1)
  assert.equal(tokens, 2)
  assert.equal(create({ decrypt: () => { throw new Error("key changed") } }).list().installed[0].authorization, "none")
  const moved = JSON.parse(fs.readFileSync(file, "utf8"))
  moved.installed[0].url = "https://different-vendor.com/mcp"
  fs.writeFileSync(file, JSON.stringify(moved))
  assert.equal(create().list().installed[0].authorization, "none")
})

test("credential storage unavailable, metadata mismatch and OAuth denial fail without token exchange", async (t) => {
  let exchanged = false
  const reponses = async (url) => {
    if (url === oauthMeta) return answer({ resource: upstream, authorization_servers: [issuer] })
    if (url === authMeta) return answer({ issuer, code_challenge_methods_supported: ["S256"], authorization_endpoint: issuer + "/approve",
      token_endpoint: issuer + "/token", registration_endpoint: issuer + "/register" })
    if (url === issuer + "/register") return answer({ client_id: "test" })
    exchanged = true
    return answer({}, 400)
  }
  const { browsers, create } = fixture(t, { https: reponses })
  const broker = create()
  broker.install(item)
  assert.equal((await create({ encrypt: () => { throw new Error("not available") }, https: noCalls }).authorize(item.id)).error, "credential-storage-unavailable")
  assert.equal((await create({ https: async () => answer({ resource: "https://other.example.net", authorization_servers: [issuer] }) })
    .authorize(item.id)).error, "oauth-unsupported")
  assert.equal(browsers.length, 0)
  assert.equal((await broker.authorize(item.id)).ok, true)
  const auth = new URL(browsers[0])
  const state = auth.searchParams.get("state")
  const redirect = auth.searchParams.get("redirect_uri")
  assert.equal((await hit(redirect + "?error=access_denied&state=" + state)).status, 400)
  assert.equal((await hit(redirect + "?code=retry&state=" + state)).status, 400)
  assert.equal(exchanged, false)
  assert.equal(broker.list().installed[0].authorization, "none")
})

test("local, multicast, CGNAT and special IPs are not routable by the upstream adapter", () => {
  for (const addr of ["127.0.0.1", "10.0.0.3", "172.16.0.1", "169.254.169.254", "192.168.1.1", "100.64.5.4", "224.1.2.3", "0.0.0.0", "198.18.2.1", "203.0.113.1", "1.1.1.256", "::1"]) {
    assert.equal(publicIpv4(addr), false, addr)
  }
  assert.equal(publicIpv4("1.1.1.1"), true)
})
