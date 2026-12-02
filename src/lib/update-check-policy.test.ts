import { test } from "node:test"
import assert from "node:assert/strict"
import {
  AUTO_UPDATE_ATTEMPT_KEY,
  AUTO_UPDATE_COOLDOWN_MS,
  CHECK_INTERVAL_MS,
  compareVersions,
  isNewer,
  parseAutoUpdateAttempt,
  parseVersion,
  shouldAttemptAutoUpdate,
  shouldCheck,
  shouldPrompt,
  resolveUpdate,
  releaseApks,
  runAutoUpdate,
  selectUpdateApk,
  LAST_CHECK_KEY,
  LATEST_KEY,
  DISMISSED_KEY,
  type AvailableUpdate,
} from "./update-check-policy.ts"

test("selects a verified GitHub APK for the device ABI, with a universal fallback", () => {
  const version = "0.26.0"
  const tag = "v" + version
  const url = "https://github.com/jainikdroid-bit/AgentLink/releases/download/" + tag + "/"
  const digest = "sha256:" + "a".repeat(64)
  const universal = "AgentLink-0.26.0.apk"
  const arm = "AgentLink-0.26.0-arm64-v8a.apk"
  const apks = releaseApks(version, tag, [
    { name: universal, browser_download_url: url + universal, digest },
    { name: arm, browser_download_url: url + arm, digest },
    { name: "AgentLink-0.26.0-x86.apk", browser_download_url: "https://example.com/app.apk", digest },
    { name: "AgentLink-0.26.0-x86_64.apk", browser_download_url: url + "AgentLink-0.26.0-x86_64.apk" },
  ])
  assert.equal(apks.length, 2)
  assert.equal(selectUpdateApk({ version, url, apks }, ["arm64-v8a"])?.name, arm)
  assert.equal(selectUpdateApk({ version, url, apks }, ["x86"])?.name, universal)
  assert.equal(selectUpdateApk({ version, url, apks: [{ ...apks[0]!, url: "https://example.com/app.apk" }] }, ["x86"]), undefined)
})

test("parseVersion accepts the shapes our releases actually use", () => {
  assert.deepEqual(parseVersion("0.4.10"), [0, 4, 10])
  assert.deepEqual(parseVersion("v0.4.10"), [0, 4, 10])
  assert.deepEqual(parseVersion(" v0.4.14 "), [0, 4, 14])
  assert.deepEqual(parseVersion("0.4.14-rc.1"), [0, 4, 14])
  assert.deepEqual(parseVersion("1.0"), [1, 0])
})

test("parseVersion rejects anything it cannot compare", () => {
  assert.equal(parseVersion("unknown"), null)
  assert.equal(parseVersion(""), null)
  assert.equal(parseVersion(null), null)
  assert.equal(parseVersion(undefined), null)
  assert.equal(parseVersion("nightly"), null)
  assert.equal(parseVersion("0.4.x"), null)
})

test("0.4.9 is older than 0.4.10 — the comparison a string sort gets backwards", () => {
  // Not a hypothetical: v0.4.10 held 64% of the 30d-active base on 2026-08-14.
  // A lexicographic compare would have told that exact cohort it was current.
  assert.equal(compareVersions("0.4.9", "0.4.10"), -1)
  assert.equal(compareVersions("0.4.10", "0.4.9"), 1)
  assert.equal(isNewer("0.4.10", "0.4.9"), true)
  assert.equal(isNewer("0.4.9", "0.4.10"), false)
})

test("compareVersions handles equality and differing segment counts", () => {
  assert.equal(compareVersions("0.4.14", "0.4.14"), 0)
  assert.equal(compareVersions("0.4", "0.4.0"), 0)
  assert.equal(compareVersions("0.5", "0.4.99"), 1)
  assert.equal(compareVersions("1.0.0", "0.9.9"), 1)
})

test("unknown versions never count as newer", () => {
  assert.equal(isNewer("unknown", "0.4.10"), false)
  assert.equal(isNewer("0.4.15", "unknown"), false)
  assert.equal(isNewer(null, "0.4.10"), false)
  assert.equal(isNewer("0.4.15", null), false)
})

test("shouldCheck throttles to one check per interval", () => {
  const now = 1_786_723_000_000
  assert.equal(shouldCheck({ lastCheckedAt: null, now }), true)
  assert.equal(shouldCheck({ lastCheckedAt: now - CHECK_INTERVAL_MS, now }), true)
  assert.equal(shouldCheck({ lastCheckedAt: now - CHECK_INTERVAL_MS + 1, now }), false)
  assert.equal(shouldCheck({ lastCheckedAt: now, now }), false)
})

test("shouldCheck recovers from a clock that moved backwards", () => {
  const now = 1_786_723_000_000
  // Restored backup / NTP correction: a future timestamp must not disable
  // update checks until real time catches up.
  assert.equal(shouldCheck({ lastCheckedAt: now + CHECK_INTERVAL_MS * 30, now }), true)
  assert.equal(shouldCheck({ lastCheckedAt: Number.NaN, now }), true)
})

test("shouldCheck honours a custom interval", () => {
  const now = 1_786_723_000_000
  assert.equal(shouldCheck({ lastCheckedAt: now - 1000, now, intervalMs: 500 }), true)
  assert.equal(shouldCheck({ lastCheckedAt: now - 100, now, intervalMs: 500 }), false)
})

test("prompts only for a strictly newer version", () => {
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.10", latestVersion: "0.4.14", dismissedVersion: null }),
    true,
  )
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.14", latestVersion: "0.4.14", dismissedVersion: null }),
    false,
  )
  // A mirror or a stale CDN reporting an older tag must never trigger a prompt.
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.14", latestVersion: "0.4.10", dismissedVersion: null }),
    false,
  )
})

test("a dismissal sticks for that version but not for the next one", () => {
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.10", latestVersion: "0.4.14", dismissedVersion: "0.4.14" }),
    false,
  )
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.10", latestVersion: "0.4.15", dismissedVersion: "0.4.14" }),
    true,
  )
  // Older-than-dismissed stays dismissed.
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.9", latestVersion: "0.4.12", dismissedVersion: "0.4.14" }),
    false,
  )
})

test("never prompts when the running version is unknown", () => {
  assert.equal(
    shouldPrompt({ currentVersion: "unknown", latestVersion: "0.4.14", dismissedVersion: null }),
    false,
  )
  assert.equal(
    shouldPrompt({ currentVersion: "0.4.10", latestVersion: null, dismissedVersion: null }),
    false,
  )
})

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

const NOW = 1_786_723_000_000

test("resolveUpdate: fetches, caches and reports a newer release", async () => {
  const storage = memoryStorage()
  let calls = 0
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.10",
    now: NOW,
    fetchLatest: async () => {
      calls++
      return { version: "0.4.14", url: "https://example.test/v0.4.14" }
    },
  })

  assert.deepEqual(update, { version: "0.4.14", url: "https://example.test/v0.4.14" })
  assert.equal(calls, 1)
  assert.equal(storage.data.get(LAST_CHECK_KEY), String(NOW))
  assert.deepEqual(JSON.parse(storage.data.get(LATEST_KEY) as string), {
    version: "0.4.14",
    url: "https://example.test/v0.4.14",
  })
})

test("resolveUpdate: within the interval it serves the cache without a network call", async () => {
  const storage = memoryStorage({
    [LAST_CHECK_KEY]: String(NOW - 1000),
    [LATEST_KEY]: JSON.stringify({ version: "0.4.14", url: "https://example.test/v0.4.14" }),
  })
  let calls = 0
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.10",
    now: NOW,
    fetchLatest: async () => {
      calls++
      return { version: "0.4.15", url: "https://example.test/v0.4.15" }
    },
  })

  assert.equal(calls, 0)
  assert.equal(update?.version, "0.4.14")
})

test("resolveUpdate: a failed fetch is silent and does not consume the interval", async () => {
  const storage = memoryStorage()
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.10",
    now: NOW,
    fetchLatest: async () => {
      throw new Error("offline")
    },
  })

  assert.equal(update, null)
  // No timestamp written: the next launch with network must try again.
  assert.equal(storage.data.get(LAST_CHECK_KEY), undefined)
})

test("resolveUpdate: garbage from the network or the cache is ignored", async () => {
  const storage = memoryStorage({ [LATEST_KEY]: "not json" })
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.10",
    now: NOW,
    fetchLatest: async () => ({ version: "nightly", url: "https://example.test/nightly" }),
  })

  assert.equal(update, null)
  assert.equal(storage.data.get(LAST_CHECK_KEY), undefined)
})

test("resolveUpdate: a dismissed version stays dismissed even though it is cached", async () => {
  const storage = memoryStorage({
    [LAST_CHECK_KEY]: String(NOW - 1000),
    [LATEST_KEY]: JSON.stringify({ version: "0.4.14", url: "https://example.test/v0.4.14" }),
    [DISMISSED_KEY]: "0.4.14",
  })
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.10",
    now: NOW,
    fetchLatest: async () => null,
  })

  assert.equal(update, null)
})

test("resolveUpdate: already on the newest build -> nothing to show", async () => {
  const storage = memoryStorage()
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.14",
    now: NOW,
    fetchLatest: async () => ({ version: "0.4.14", url: "https://example.test/v0.4.14" }),
  })

  assert.equal(update, null)
  // The check still counted — it succeeded, it just had nothing to report.
  assert.equal(storage.data.get(LAST_CHECK_KEY), String(NOW))
})

test("resolveUpdate: a broken store never throws at the caller", async () => {
  const update = await resolveUpdate({
    storage: {
      getItem: async () => {
        throw new Error("keystore locked")
      },
      setItem: async () => undefined,
    },
    currentVersion: "0.4.10",
    now: NOW,
    fetchLatest: async () => ({ version: "0.4.14", url: "https://example.test/v0.4.14" }),
  })

  assert.equal(update, null)
})

test("resolveUpdate: ignoreDismissed still reports a dismissed version (Settings row)", async () => {
  const storage = memoryStorage({
    [LAST_CHECK_KEY]: String(NOW - 1000),
    [LATEST_KEY]: JSON.stringify({ version: "0.4.14", url: "https://example.test/v0.4.14" }),
    [DISMISSED_KEY]: "0.4.14",
  })
  const update = await resolveUpdate({
    storage,
    currentVersion: "0.4.10",
    now: NOW,
    ignoreDismissed: true,
    fetchLatest: async () => null,
  })

  assert.equal(update?.version, "0.4.14")
})

function sampleUpdate(version: string): AvailableUpdate {
  const tag = "v" + version
  const base = "https://github.com/jainikdroid-bit/AgentLink/releases/download/" + tag + "/"
  const name = "AgentLink-" + version + "-arm64-v8a.apk"
  return {
    version,
    url: "https://github.com/jainikdroid-bit/AgentLink/releases/latest",
    apks: [{ name, url: base + name, sha256: "b".repeat(64) }],
  }
}

test("parseAutoUpdateAttempt rejects malformed or unparseable entries", () => {
  assert.equal(parseAutoUpdateAttempt(null), null)
  assert.equal(parseAutoUpdateAttempt("not json"), null)
  assert.equal(parseAutoUpdateAttempt(JSON.stringify({ version: "nightly", at: NOW })), null)
  assert.equal(parseAutoUpdateAttempt(JSON.stringify({ version: "0.27.3", at: "bad" })), null)
  assert.deepEqual(parseAutoUpdateAttempt(JSON.stringify({ version: "0.27.3", at: NOW })), { version: "0.27.3", at: NOW })
})

test("shouldAttemptAutoUpdate enforces 24h cooldown per version and allows newer versions immediately", () => {
  assert.equal(shouldAttemptAutoUpdate({ version: "0.27.3", lastAttempt: null, now: NOW }), true)
  assert.equal(
    shouldAttemptAutoUpdate({ version: "0.27.3", lastAttempt: { version: "0.27.3", at: NOW - AUTO_UPDATE_COOLDOWN_MS + 1 }, now: NOW }),
    false,
  )
  assert.equal(
    shouldAttemptAutoUpdate({ version: "0.27.3", lastAttempt: { version: "0.27.3", at: NOW - AUTO_UPDATE_COOLDOWN_MS }, now: NOW }),
    true,
  )
  // Newer release bypasses the old version's cooldown; older release does not.
  assert.equal(
    shouldAttemptAutoUpdate({ version: "0.27.4", lastAttempt: { version: "0.27.3", at: NOW - 1000 }, now: NOW }),
    true,
  )
  assert.equal(
    shouldAttemptAutoUpdate({ version: "0.27.2", lastAttempt: { version: "0.27.3", at: NOW - AUTO_UPDATE_COOLDOWN_MS * 2 }, now: NOW }),
    false,
  )
  // Clock moved backwards does not lock out updates indefinitely.
  assert.equal(
    shouldAttemptAutoUpdate({ version: "0.27.3", lastAttempt: { version: "0.27.3", at: NOW + 60_000 }, now: NOW }),
    true,
  )
})

test("runAutoUpdate persists {version, at} after launching installer and suppresses re-download within 24h", async () => {
  const storage = memoryStorage()
  const update = sampleUpdate("0.27.3")
  let downloads = 0
  let installs = 0

  const first = await runAutoUpdate({
    storage,
    update,
    now: NOW,
    canInstallNow: () => true,
    canInstallApps: async () => true,
    deviceAbis: async () => ["arm64-v8a"],
    downloadApk: async () => {
      downloads++
      return "/cache/AgentLink-0.27.3-arm64-v8a.apk"
    },
    installApk: async () => {
      installs++
      return true
    },
  })

  assert.equal(first, "prompted")
  assert.equal(downloads, 1)
  assert.equal(installs, 1)
  assert.deepEqual(JSON.parse(storage.data.get(AUTO_UPDATE_ATTEMPT_KEY) as string), { version: "0.27.3", at: NOW })

  // Cold start 1 hour later after user cancelled system dialog -> no re-download, no re-prompt.
  const second = await runAutoUpdate({
    storage,
    update,
    now: NOW + 3_600_000,
    canInstallNow: () => true,
    canInstallApps: async () => true,
    deviceAbis: async () => ["arm64-v8a"],
    downloadApk: async () => {
      downloads++
      return "/cache/AgentLink-0.27.3-arm64-v8a.apk"
    },
    installApk: async () => {
      installs++
      return true
    },
  })

  assert.equal(second, "cooldown")
  assert.equal(downloads, 1)
  assert.equal(installs, 1)

  // After 24h, one more attempt is allowed.
  const third = await runAutoUpdate({
    storage,
    update,
    now: NOW + AUTO_UPDATE_COOLDOWN_MS,
    canInstallNow: () => true,
    canInstallApps: async () => true,
    deviceAbis: async () => ["arm64-v8a"],
    downloadApk: async () => {
      downloads++
      return "/cache/AgentLink-0.27.3-arm64-v8a.apk"
    },
    installApk: async () => {
      installs++
      return true
    },
  })

  assert.equal(third, "prompted")
  assert.equal(downloads, 2)
  assert.equal(installs, 2)
})

test("runAutoUpdate does not consume cooldown when download fails or screen becomes busy", async () => {
  const storage = memoryStorage()
  const update = sampleUpdate("0.27.3")
  let downloads = 0

  const failed = await runAutoUpdate({
    storage,
    update,
    now: NOW,
    canInstallNow: () => true,
    canInstallApps: async () => true,
    deviceAbis: async () => ["arm64-v8a"],
    downloadApk: async () => {
      downloads++
      throw new Error("network dropped")
    },
    installApk: async () => true,
  })

  assert.equal(failed, "failed")
  assert.equal(storage.data.get(AUTO_UPDATE_ATTEMPT_KEY), undefined)

  // User navigated away while downloading -> skipped, still not recorded.
  let idle = true
  const skipped = await runAutoUpdate({
    storage,
    update,
    now: NOW + 10_000,
    canInstallNow: () => idle,
    canInstallApps: async () => true,
    deviceAbis: async () => ["arm64-v8a"],
    downloadApk: async () => {
      downloads++
      idle = false
      return "/cache/AgentLink-0.27.3-arm64-v8a.apk"
    },
    installApk: async () => true,
  })

  assert.equal(skipped, "skipped")
  assert.equal(storage.data.get(AUTO_UPDATE_ATTEMPT_KEY), undefined)

  // Subsequent attempt succeeds once network/screen is ready.
  const ok = await runAutoUpdate({
    storage,
    update,
    now: NOW + 20_000,
    canInstallNow: () => true,
    canInstallApps: async () => true,
    deviceAbis: async () => ["arm64-v8a"],
    downloadApk: async () => {
      downloads++
      return "/cache/AgentLink-0.27.3-arm64-v8a.apk"
    },
    installApk: async () => true,
  })

  assert.equal(ok, "prompted")
  assert.equal(downloads, 3)
  assert.deepEqual(JSON.parse(storage.data.get(AUTO_UPDATE_ATTEMPT_KEY) as string), { version: "0.27.3", at: NOW + 20_000 })
})
