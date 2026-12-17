import { strict as assert } from "node:assert"
import { test } from "node:test"
import { classifyApkDownloadError, formatApkMegabytes, updateProgressPercent } from "./update-download-state.ts"

test("updateProgressPercent handles valid totals and clamps bounds", () => {
  assert.equal(updateProgressPercent(0, 0), null)
  assert.equal(updateProgressPercent(50, -1), null)
  assert.equal(updateProgressPercent(25, 100), 25)
  assert.equal(updateProgressPercent(150, 100), 100)
})

test("formatApkMegabytes formats sizes in MiB consistently", () => {
  assert.equal(formatApkMegabytes(0), "0.0 MiB")
  assert.equal(formatApkMegabytes(10 * 1024 * 1024), "10.0 MiB")
})

test("classifyApkDownloadError distinguishes resumable interruptions from cancellation and errors", () => {
  assert.equal(classifyApkDownloadError({ code: "download_interrupted" }), "interrupted")
  assert.equal(classifyApkDownloadError({ code: "cancelled" }), "cancelled")
  assert.equal(classifyApkDownloadError({ code: "checksum" }), "error")
  assert.equal(classifyApkDownloadError(new Error("boom")), "error")
})
