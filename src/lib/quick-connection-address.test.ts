import { strict as assert } from "node:assert"
import { test } from "node:test"
import { parseQuickConnectionAddress } from "./quick-connection-address.ts"

test("quick connection accepts a PC address or pasted full URL in one field", () => {
  const cases = [
    [" 192.168.1.100 ", "http://192.168.1.100:4096"],
    ["studio.tailnet.ts.net", "http://studio.tailnet.ts.net:4096"],
    ["studio:8181", "http://studio:8181"],
    ["HTTP://studio:4096/global/health", "http://studio:4096"],
    ["http://studio", "http://studio"],
    ["https://studio.example.com", "https://studio.example.com"],
    ["https://studio.example.com:8443/path?key=redacted#section", "https://studio.example.com:8443"],
    ["studio:04096?key=redacted", "http://studio:4096"],
  ]
  for (const [input, expected] of cases) assert.equal(parseQuickConnectionAddress(input), expected, input)
})

test("quick connection rejects invalid ports, unintended host aliases and embedded credentials", () => {
  for (const input of [
    "", " ", "http://", "ftp://studio", "https:/studio", "//studio", "studio:port",
    "studio:0", "studio:65536", "a..b", "studio :4096", "studio-\u0000", "studio\\@other",
    "https://user:password@studio", "https://studio%40foo", "192.168.1.256", "127.1", "0x7f000001",
    "0177.0.0.1",
  ]) assert.equal(parseQuickConnectionAddress(input), null, JSON.stringify(input))
})
