import https from "node:https"
import { lookup } from "node:dns/promises"
import type { IncomingMessage, OutgoingHttpHeaders } from "node:http"
import { normalizePublicMcpEndpoint } from "./mcp-registry.ts"

export type OpenMcpHttps = (url: string, method: "GET" | "POST" | "DELETE", headers?: OutgoingHttpHeaders, body?: Buffer) => Promise<IncomingMessage>

/** Reject local, unroutable and special-purpose ranges. No IPv6 fallback is attempted. */
export function publicIpv4(input: string): boolean {
  const values = input.split(".")
  if (values.length !== 4 || values.some((s) => !/^(?:0|[1-9]\d{0,2})$/.test(s) || Number(s) > 255)) return false
  const [a, b, c] = values.map(Number)
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    a === 100 && b >= 64 && b < 128 || a === 169 && b === 254 ||
    a === 172 && b >= 16 && b < 32 || a === 192 && (b === 168 || b === 0 && (c === 0 || c === 2) || b === 88 && c === 99) ||
    a === 198 && (b === 18 || b === 19 || b === 51 && c === 100) || a === 203 && b === 0 && c === 113)
}
export async function resolveMcpHost(url: string): Promise<{ url: URL; address: string }> {
  const normalized = normalizePublicMcpEndpoint(url)
  if (!normalized) throw new Error("unsafe-endpoint")
  const destination = new URL(normalized)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const results = await Promise.race([
      lookup(destination.hostname, { all: true, family: 4 }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("dns-timeout")), 4000)
        timer.unref()
      }),
    ])
    if (!results.length || results.some(({ address }) => !publicIpv4(address))) throw new Error("unsafe-destination")
    return { url: destination, address: results[0].address }
  } finally { if (timer) clearTimeout(timer) }
}
export const openMcpHttps: OpenMcpHttps = async (target, method, headers = {}, body) => {
  const { url, address } = await resolveMcpHost(target)
  return new Promise((resolve, reject) => {
    const abort = AbortSignal.timeout(90_000)
    const req = https.request(url, {
      method, headers, agent: false, family: 4, signal: abort,
      lookup(_host, _opts, done) { done(null, address, 4) },
      timeout: 15_000,
    }, (response) => {
      if ((response.statusCode || 0) >= 300 && (response.statusCode || 0) < 400) {
        response.destroy()
        reject(new Error("redirect-disallowed"))
        return
      }
      resolve(response)
    })
    req.on("timeout", () => req.destroy(new Error("upstream-timeout")))
    req.on("error", reject)
    req.end(body)
  })
}
export async function readMcpBytes(stream: IncomingMessage, max: number): Promise<Buffer> {
  const length = Number(stream.headers["content-length"])
  if (length > max) throw new Error("body-limit")
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of stream) {
    const value = Buffer.isBuffer(chunk) ? chunk as Buffer : Buffer.from(chunk as Uint8Array)
    bytes += value.length
    if (bytes > max || chunks.length >= 16_384) throw new Error("body-limit")
    chunks.push(value)
  }
  return Buffer.concat(chunks, bytes)
}
