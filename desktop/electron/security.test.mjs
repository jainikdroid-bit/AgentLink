import assert from "node:assert/strict"
import crypto from "node:crypto"
import { describe, it } from "node:test"
import {
  buildBasicAuthHeader,
  buildPairingLink,
  buildProxyHeaders,
  buildTargetUrl,
  compareSemver,
  computeHelloProof,
  deriveLauncherUrl,
  getTitleBarOverlay,
  isAllowedExternalUrl,
  normalizeProxyPath,
  redactConfigForRenderer,
  sanitizeLogs,
  sanitizeText,
} from "./security.ts"

describe("security: secret sanitization", () => {
  it("redacts known runtime password in raw, encoded, and Basic Base64 forms", () => {
    const secret = "S3cr3t!Pass/With+Chars"
    const basicB64 = Buffer.from(`opencode:${secret}`, "utf8").toString("base64")
    const line = [
      `raw=${secret}`,
      `url=opencode://connect?url=http%3A%2F%2F100.1.2.3%3A4096&password=${encodeURIComponent(secret)}&name=pc`,
      `Authorization: Basic ${basicB64}`,
    ].join(" | ")

    const clean = sanitizeText(line, [secret])
    assert.ok(!clean.includes(secret), "raw password must be redacted")
    assert.ok(!clean.includes(encodeURIComponent(secret)), "encoded password must be redacted")
    assert.ok(!clean.includes(basicB64), "base64 basic token must be redacted")
    assert.ok(clean.includes("[REDACTED]"))
  })

  it("redacts Bearer tokens, GitHub tokens, URL credentials, and env assignments", () => {
    const lines = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      "OPENCODE_SERVER_PASSWORD=myTopSecretValue123",
      "Connecting to http://opencode:hiddenPass@127.0.0.1:4096/session",
      '{"password": "jsonSecretValue", "token": "tok_999999"}',
      "token=ghp_1234567890abcdef1234567890abcdef",
      "github_pat_11ABCDEFGH0123456789_xyz987654321",
    ]
    const cleaned = sanitizeLogs(lines)
    const joined = cleaned.join("\n")

    for (const leaked of [
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "myTopSecretValue123",
      "hiddenPass",
      "jsonSecretValue",
      "tok_999999",
      "ghp_1234567890abcdef1234567890abcdef",
      "github_pat_11ABCDEFGH0123456789_xyz987654321",
    ]) {
      assert.ok(!joined.includes(leaked), `expected ${leaked} to be redacted`)
    }
  })
})

describe("security: config projection never leaks passwords", () => {
  it("omits encrypted or plaintext passwords and exposes only hasRemotePassword", () => {
    const stored = {
      theme: "aurora",
      language: "en",
      mode: "remote",
      remoteServerUrl: "http://100.64.0.1:4096",
      remoteLauncherPort: 4095,
      remoteUsername: "opencode",
      remotePasswordEncrypted: "ZW5jcnlwdGVkX2J5dGVz",
      remotePassword: "SHOULD_NEVER_APPEAR",
      workspaceDir: "C:\\work\\repo",
      recentWorkspaces: ["C:\\work\\repo", ""],
      minimizeToTray: false,
      launchAtLogin: true,
    }

    const dto = redactConfigForRenderer(stored, "0.27.3")
    const serialized = JSON.stringify(dto)

    assert.equal(dto.theme, "aurora")
    assert.equal(dto.language, "en")
    assert.equal(dto.mode, "remote")
    assert.equal(dto.hasRemotePassword, true)
    assert.equal(dto.appVersion, "0.27.3")
    assert.deepEqual(dto.recentWorkspaces, ["C:\\work\\repo"])
    assert.ok(!serialized.includes("ZW5jcnlwdGVkX2J5dGVz"))
    assert.ok(!serialized.includes("SHOULD_NEVER_APPEAR"))
    assert.ok(!("remotePassword" in dto))
    assert.ok(!("remotePasswordEncrypted" in dto))
  })

  it("provides titleBarOverlay config for all four supported themes", () => {
    for (const theme of ["cyber", "aurora", "nebula", "ember"]) {
      const overlay = getTitleBarOverlay(theme)
      assert.ok(overlay.symbolColor.startsWith("#"))
      assert.ok(overlay.windowBg.startsWith("#"))
      assert.equal(overlay.height, 40)
    }
  })
})

describe("security: URL, headers, pairing link, and hello proof", () => {
  it("builds Basic Auth header and verifies hello proof matching tools/launcher.js", () => {
    const header = buildBasicAuthHeader("opencode", "demo-pass-123")
    assert.equal(header, `Basic ${Buffer.from("opencode:demo-pass-123").toString("base64")}`)

    const nonce = "a1b2c3d4e5f6g7h8i9j0"
    const expected = crypto.createHash("sha256").update(`${nonce}:demo-pass-123`).digest("hex")
    assert.equal(computeHelloProof(nonce, "demo-pass-123"), expected)
    assert.throws(() => computeHelloProof("short", "demo-pass-123"))
    assert.throws(() => computeHelloProof(nonce, ""))
  })

  it("builds opencode://connect pairing links cleanly", () => {
    const link = buildPairingLink({
      url: "http://100.92.64.0:4096",
      password: "pass+word/1",
      name: "My PC",
      launcherPort: 4095,
      lan: "192.168.1.10",
    })
    assert.ok(link.startsWith("opencode://connect?"))
    const parsed = new URL(link)
    assert.equal(parsed.searchParams.get("url"), "http://100.92.64.0:4096")
    assert.equal(parsed.searchParams.get("password"), "pass+word/1")
    assert.equal(parsed.searchParams.get("name"), "My PC")
    assert.equal(parsed.searchParams.get("launcher"), "4095")
    assert.equal(parsed.searchParams.get("lan"), "192.168.1.10")
  })

  it("builds proxy URLs and headers safely while blocking header spoofing", () => {
    assert.equal(
      buildTargetUrl("http://127.0.0.1:4096/", "/session?limit=20", { directory: "C:\\proj", active: true }),
      "http://127.0.0.1:4096/session?limit=20&directory=C%3A%5Cproj&active=true",
    )
    assert.throws(() => normalizeProxyPath("//evil.example/steal"))
    assert.throws(() => normalizeProxyPath("relative/path"))

    assert.equal(deriveLauncherUrl("http://100.92.64.0:4096", 4095), "http://100.92.64.0:4095")
    assert.equal(
      deriveLauncherUrl("http://100.92.64.0:4096", 4095, "https://custom.host/launcher/"),
      "https://custom.host/launcher",
    )

    const headers = buildProxyHeaders({
      username: "opencode",
      password: "real-password",
      directory: "C:\\II\\repo",
      headers: {
        Authorization: "Basic spoofed",
        Host: "evil.com",
        "X-Custom": "ok",
      },
      hasBody: true,
    })
    assert.equal(headers["Authorization"], buildBasicAuthHeader("opencode", "real-password"))
    assert.equal(headers["x-opencode-directory"], "C:\\II\\repo")
    assert.equal(headers["Content-Type"], "application/json")
    assert.equal(headers["X-Custom"], "ok")
    assert.equal(headers["Host"], undefined)
  })

  it("validates allowed external URLs and compares semver versions", () => {
    assert.equal(isAllowedExternalUrl("https://github.com/jainikdroid-bit/AgentLink"), true)
    assert.equal(isAllowedExternalUrl("http://127.0.0.1:4096"), true)
    assert.equal(isAllowedExternalUrl("file:///C:/Windows/System32/calc.exe"), false)
    assert.equal(isAllowedExternalUrl("javascript:alert(1)"), false)

    assert.equal(compareSemver("v0.28.0", "0.27.3"), 1)
    assert.equal(compareSemver("0.27.3", "0.27.3"), 0)
    assert.equal(compareSemver("0.27.2", "0.27.3"), -1)
  })
})
