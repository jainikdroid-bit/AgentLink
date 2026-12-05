import assert from "node:assert/strict"
import { test } from "node:test"
import { hardwareText } from "./hardware.ts"

const placeholders = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort()

test("hardware status and display strings are present in each supported locale", () => {
  const keys = Object.keys(hardwareText.en) as (keyof typeof hardwareText.en)[]
  assert.equal(Object.keys(hardwareText).length, 11)
  for (const [locale, strings] of Object.entries(hardwareText)) {
    assert.deepEqual(Object.keys(strings).sort(), [...keys].sort(), locale)
    for (const key of keys) {
      assert.ok(strings[key].trim(), `${locale}.${key}`)
      assert.deepEqual(placeholders(strings[key]), placeholders(hardwareText.en[key]), `${locale}.${key}`)
    }
  }
})
