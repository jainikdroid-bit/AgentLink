import assert from "node:assert/strict"
import { test } from "node:test"
import { developmentRendererUrl, isTrustedRendererNavigation } from "./renderer-navigation.ts"

const packaged = new URL("file:///C:/AgentLink%20Desktop/dist/index.html")
const dev = "http://localhost:5173/"

test("packaged windows load only the shipped entry and allow in-app fragments", () => {
  assert.equal(isTrustedRendererNavigation(packaged.href, packaged), true)
  assert.equal(isTrustedRendererNavigation(packaged.href + "#settings", packaged), true)
  assert.equal(isTrustedRendererNavigation("file:///C:/Documents/help.html", packaged), false)
  assert.equal(isTrustedRendererNavigation("https://docs.example.invalid/", packaged), false)
})

test("development accepts same-origin routes but never another service", () => {
  assert.equal(isTrustedRendererNavigation(dev + "workspace", packaged, dev), true)
  assert.equal(isTrustedRendererNavigation("http://localhost:5174/workspace", packaged, dev), false)
  assert.equal(isTrustedRendererNavigation("https://example.invalid/", packaged, dev), false)
  assert.equal(isTrustedRendererNavigation(packaged.href, packaged, dev), false)
})

test("development and invalid startup settings do not change a packaged window", () => {
  assert.equal(developmentRendererUrl(dev, true), undefined)
  assert.equal(developmentRendererUrl("file:///C:/Documents/help.html", false), undefined)
  assert.equal(developmentRendererUrl("not a URL", false), undefined)
  assert.equal(developmentRendererUrl(dev, false), dev)
})
