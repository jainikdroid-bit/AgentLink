import assert from "node:assert/strict"
import fs from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"
import { after, describe, it } from "node:test"
import {
  generateLocalPairing,
  probeLocalServices,
  readLocalSupervisorLogs,
  runLocalServerAction,
} from "./local-control.ts"
import { buildBasicAuthHeader } from "./security.ts"

const tempDirs = []
function makeTempConnectDir(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentlink-desktop-test-"))
  tempDirs.push(dir)
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, "utf8")
  }
  return dir
}

after(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore cleanup issues
    }
  }
})

describe("local-control: pairing code and QR generation", () => {
  it("writes 6-digit pair.json and generates QR without exposing password to renderer", async () => {
    const secret = "TestLocalPwd_987654"
    const dir = makeTempConnectDir({
      password: secret,
      "state.json": JSON.stringify({
        port: 4096,
        launcherPort: 4095,
        launcherHost: "127.0.0.1",
        linkHost: "100.92.64.10",
        mode: "tailscale",
        name: "workstation",
        lanForward: true,
      }),
    })

    let capturedQrLink = ""
    const fixedNow = 1_700_000_000_000
    const res = await generateLocalPairing({
      overrideDir: dir,
      now: () => fixedNow,
      codeGenerator: () => "042819",
      qrToDataUrl: async (text) => {
        capturedQrLink = text
        return "data:image/png;base64,MOCK_QR_DATA"
      },
    })

    assert.equal(res.ok, true)
    assert.equal(res.code, "042819")
    assert.equal(res.codeFormatted, "042 819")
    assert.equal(res.pairAddress, "100.92.64.10")
    assert.equal(res.qrDataUrl, "data:image/png;base64,MOCK_QR_DATA")
    assert.equal(res.expiresAt, fixedNow + 10 * 60_000)
    assert.equal(res.computerName, "workstation")

    // Verify password is in QR payload (inside main process) but NEVER in returned DTO.
    assert.ok(capturedQrLink.startsWith("opencode://connect?"))
    assert.equal(new URL(capturedQrLink).searchParams.get("password"), secret)
    assert.ok(!JSON.stringify(res).includes(secret), "pairing DTO must never contain password")

    // Verify pair.json on disk matches tools/launcher.js format.
    const pairOnDisk = JSON.parse(fs.readFileSync(path.join(dir, "pair.json"), "utf8"))
    assert.deepEqual(pairOnDisk, { code: "042819", expires: fixedNow + 10 * 60_000, fails: 0 })
  })

  it("renders a real PNG data URL using qrcode library", async () => {
    const dir = makeTempConnectDir({
      password: "RealQrTestPassword42",
      "state.json": JSON.stringify({ port: 4096, launcherPort: 4095, linkHost: "100.64.1.5", name: "devbox" }),
    })
    const res = await generateLocalPairing({ overrideDir: dir })
    assert.equal(res.ok, true)
    assert.match(res.code || "", /^\d{6}$/)
    assert.ok(res.qrDataUrl?.startsWith("data:image/png;base64,iVBOR"))
    assert.ok(!JSON.stringify(res).includes("RealQrTestPassword42"))
  })
})

describe("local-control: supervisor logs sanitization", () => {
  it("tails lines and redacts local password and auth tokens", () => {
    const secret = "LocalLogSecret_555"
    const b64 = Buffer.from(`opencode:${secret}`).toString("base64")
    const dir = makeTempConnectDir({
      password: secret,
      "supervisor.log": [
        "2026-01-01T00:00:01Z line 1",
        "2026-01-01T00:00:02Z line 2",
        `2026-01-01T00:00:03Z leaked ${secret} and Authorization: Basic ${b64}`,
        "2026-01-01T00:00:04Z Bearer secretToken1234567890",
      ].join("\n"),
    })

    const logs = readLocalSupervisorLogs(3, dir)
    assert.equal(logs.ok, true)
    assert.equal(logs.truncated, true)
    assert.equal(logs.lines.length, 3)
    const text = logs.lines.join("\n")
    assert.ok(!text.includes(secret))
    assert.ok(!text.includes(b64))
    assert.ok(!text.includes("secretToken1234567890"))
    assert.ok(text.includes("[REDACTED]"))
  })
})

describe("local-control: probe and actions against mock launcher & server", () => {
  it("authenticates with Basic Auth to probe status and run restart action", async () => {
    const secret = "MockServerPassword_777"
    const expectedAuth = buildBasicAuthHeader("opencode", secret)
    const seenActions = []

    const opencodeServer = http.createServer((req, res) => {
      if (req.url === "/global/health" && req.headers.authorization === expectedAuth) {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ healthy: true }))
        return
      }
      res.writeHead(401)
      res.end()
    })

    let serverPort = 0
    const launcherServer = http.createServer((req, res) => {
      if (req.headers.authorization !== expectedAuth) {
        res.writeHead(401, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: false, error: "unauthorized" }))
        return
      }
      if (req.url === "/status" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            ok: true,
            launcher: 13,
            acp: true,
            server: { running: true, healthy: true, port: serverPort },
            host: "100.92.64.99",
          }),
        )
        return
      }
      if (req.url === "/restart" && req.method === "POST") {
        seenActions.push("restart")
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: true, launcher: 13, server: { running: true, healthy: true, port: serverPort } }))
        return
      }
      res.writeHead(404)
      res.end()
    })

    await new Promise((r) => opencodeServer.listen(0, "127.0.0.1", r))
    await new Promise((r) => launcherServer.listen(0, "127.0.0.1", r))

    try {
      serverPort = opencodeServer.address().port
      const launcherPort = launcherServer.address().port

      const dir = makeTempConnectDir({
        password: secret,
        "state.json": JSON.stringify({
          port: serverPort,
          launcherPort,
          launcherHost: "127.0.0.1",
          linkHost: "100.92.64.99",
          mode: "tailscale",
          name: "mock-pc",
        }),
      })

      const probe = await probeLocalServices(dir)
      assert.equal(probe.hasPassword, true)
      assert.equal(probe.launcherListening, true)
      assert.equal(probe.launcherHealthy, true)
      assert.equal(probe.serverListening, true)
      assert.equal(probe.serverHealthy, true)
      assert.equal(probe.launcherVersion, 13)
      assert.equal(probe.acpAvailable, true)
      assert.equal(probe.tailscaleHost, "100.92.64.99")
      assert.ok(!JSON.stringify(probe).includes(secret))

      const act = await runLocalServerAction("restart", dir)
      assert.equal(act.ok, true)
      assert.equal(act.action, "restart")
      assert.equal(act.running, true)
      assert.equal(act.healthy, true)
      assert.deepEqual(seenActions, ["restart"])
      assert.ok(!JSON.stringify(act).includes(secret))
    } finally {
      opencodeServer.close()
      launcherServer.close()
    }
  })
})
