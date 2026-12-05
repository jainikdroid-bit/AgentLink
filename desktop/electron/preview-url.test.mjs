import test from "node:test"
import assert from "node:assert/strict"
import { previewUrl } from "../src/lib/preview-url.ts"

test("browser dock opens only a manually supplied HTTP(S) page", () => {
  assert.equal(previewUrl(" example.com/test "), "https://example.com/test")
  assert.equal(previewUrl("localhost:3000"), "http://localhost:3000/")
  assert.equal(previewUrl("127.0.0.1:1234/x"), "http://127.0.0.1:1234/x")
  assert.equal(previewUrl("[::1]:3000"), "http://[::1]:3000/")
  for (const value of ["", "file:///test", "data:text/html,test", "javascript:test", "https://user:pass@example.com/", "https://localhost\\@example.com", "//example.com", "https://example.com/\npath"]) {
    assert.equal(previewUrl(value), null)
  }
  assert.equal(previewUrl("http://localhost:5173/", "http://localhost:5173"), null)
})
