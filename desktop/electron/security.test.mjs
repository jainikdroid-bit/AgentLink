import assert from "node:assert/strict"
import crypto from "node:crypto"
import path from "node:path"
import { describe, it } from "node:test"
import { paletteFor, THEME_IDS } from "../shared/theme-colors.ts"
import {
  buildAttachmentFromBuffer,
  buildBasicAuthHeader,
  buildPairingLink,
  buildProxyHeaders,
  buildPtyHeaders,
  buildPtyWebSocketUrl,
  buildTargetUrl,
  compareSemver,
  computeHelloProof,
  deriveLauncherUrl,
  detectAttachmentMime,
  getTitleBarOverlay,
  isAllowedExternalUrl,
  MAX_ATTACHMENT_BYTES,
  normalizeProxyPath,
  redactConfigForRenderer,
  sanitizeLogs,
  sanitizeNotificationPayload,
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
    assert.deepEqual(dto.autoApprove, { read: false, edit: false, safeCommands: false })
    assert.deepEqual(dto.recentWorkspaces, ["C:\\work\\repo"])
    assert.ok(!serialized.includes("ZW5jcnlwdGVkX2J5dGVz"))
    assert.ok(!serialized.includes("SHOULD_NEVER_APPEAR"))
    assert.ok(!("remotePassword" in dto))
    assert.ok(!("remotePasswordEncrypted" in dto))
  })

  it("provides titleBarOverlay config for all supported themes", () => {
    for (const theme of THEME_IDS) {
      const overlay = getTitleBarOverlay(theme)
      assert.ok(overlay.symbolColor.startsWith("#"))
      assert.ok(overlay.windowBg.startsWith("#"))
      assert.equal(overlay.height, 40)
    }
  })
})

describe("workspace appearance", () => {
  const ratio = (a, b) => {
    const lum = hex => [1,3,5].map(i => parseInt(hex.slice(i,i+2),16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((n, value, i) => n + value * [.2126,.7152,.0722][i], 0)
    const [high, low] = [lum(a), lum(b)].sort((x,y) => y-x)
    return (high + .05) / (low + .05)
  }
  it("uses system only for unset/invalid preferences, preserving every legacy selection", () => {
    assert.equal(redactConfigForRenderer({}, "fixture").theme, "system")
    assert.equal(redactConfigForRenderer({ theme: "invalid" }, "fixture").theme, "system")
    for (const id of THEME_IDS) assert.equal(redactConfigForRenderer({ theme: id }, "fixture").theme, id)
    assert.equal(paletteFor("system", true).id, "cyber")
    assert.equal(paletteFor("system", false).id, "paper")
    assert.equal(getTitleBarOverlay("system", false).windowBg, paletteFor("paper", false).bg)
    assert.equal(getTitleBarOverlay("cyber", false).windowBg, paletteFor("cyber", true).bg)
  })
  it("keeps normal text, secondary text and primary action labels at 4.5:1 or above", () => {
    for (const id of THEME_IDS) {
      const p = paletteFor(id, true)
      for (const surface of [p.bg, p.surface, p.surface2]) {
        assert.ok(ratio(p.text, surface) >= 4.5, id + " foreground")
        assert.ok(ratio(p.muted, surface) >= 4.5, id + " muted foreground")
        assert.ok(ratio(p.cyan, surface) >= 4.5, id + " accent foreground")
      }
      assert.ok(ratio(p.onAccent, p.cyan) >= 4.5, id + " primary action")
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

describe("security: PTY WebSocket URL & headers, attachments, and notifications", () => {
  it("converts http/https to ws/wss, encodes ptyId and directory, and supports apiPrefix", () => {
    assert.equal(
      buildPtyWebSocketUrl("http://127.0.0.1:4096/", "pty_abc/1", { directory: "C:\\II\\repo" }),
      "ws://127.0.0.1:4096/pty/pty_abc%2F1/connect?directory=C%3A%5CII%5Crepo",
    )
    assert.equal(
      buildPtyWebSocketUrl("https://my-host.ts.net:4096", "pty_42", { apiPrefix: "/api", directory: "/work" }),
      "wss://my-host.ts.net:4096/api/pty/pty_42/connect?directory=%2Fwork",
    )
    assert.equal(
      buildPtyWebSocketUrl("http://127.0.0.1:4096", "pty_plain"),
      "ws://127.0.0.1:4096/pty/pty_plain/connect",
    )
    assert.throws(() => buildPtyWebSocketUrl("ftp://bad:4096", "pty_1"))
    assert.throws(() => buildPtyWebSocketUrl("http://127.0.0.1:4096", ""))
    assert.throws(() => buildPtyWebSocketUrl("http://127.0.0.1:4096", "pty_1", { apiPrefix: "//evil.com" }))

    const headers = buildPtyHeaders({
      username: "opencode",
      password: "pty-secret-password",
      directory: "C:\\II\\proj",
    })
    assert.equal(headers["Authorization"], buildBasicAuthHeader("opencode", "pty-secret-password"))
    assert.equal(headers["x-opencode-directory"], "C:\\II\\proj")
    assert.equal(headers["Content-Type"], undefined)
  })

  it("enforces the 10 MiB attachment limit and encodes MIME data URLs", () => {
    assert.equal(MAX_ATTACHMENT_BYTES, 10 * 1024 * 1024)
    assert.equal(detectAttachmentMime("C:\\dir\\screen.PNG"), "image/png")
    assert.equal(detectAttachmentMime("app.tsx"), "text/typescript")
    assert.equal(detectAttachmentMime("unknown.bin"), "application/octet-stream")

    const buf = Buffer.from("hello world", "utf8")
    const att = buildAttachmentFromBuffer(path.join("tmp", "notes.md"), buf)
    assert.equal(att.name, "notes.md")
    assert.equal(att.mime, "text/markdown")
    assert.equal(att.size, buf.length)
    assert.equal(att.dataUrl, `data:text/markdown;base64,${buf.toString("base64")}`)

    const oversized = Buffer.alloc(1024)
    assert.throws(() => buildAttachmentFromBuffer("big.png", oversized, 512), /limit/i)
  })

  it("sanitizes notification title/body against secrets and control chars", () => {
    const secret = "NotifySecret_ABC999"
    const payload = sanitizeNotificationPayload(
      {
        title: `Done\nfor ${secret}\tnow`,
        body: `Authorization: Bearer superToken1234567890 password=${secret}`,
        sessionId: "sess_123\r\n",
      },
      [secret],
    )
    assert.ok(!payload.title.includes(secret))
    assert.ok(!payload.title.includes("\n"))
    assert.ok(!payload.body.includes(secret))
    assert.ok(!payload.body.includes("superToken1234567890"))
    assert.equal(payload.sessionId, "sess_123")

    const fallback = sanitizeNotificationPayload({ title: "   ", body: "ok" })
    assert.equal(fallback.title, "AgentLink Desktop")
    assert.equal(fallback.body, "ok")
  })
})
