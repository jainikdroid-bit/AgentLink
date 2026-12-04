#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DESKTOP_DIR = path.resolve(__dirname, "..")
const SOURCE_PNG = path.resolve(DESKTOP_DIR, "..", "assets", "icon.png")
const BUILD_DIR = path.join(DESKTOP_DIR, "build")
const OUT_ICO = path.join(BUILD_DIR, "icon.ico")
const OUT_TRAY = path.join(BUILD_DIR, "tray.png")

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function decodePng(buffer) {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error("Invalid PNG signature")
  }
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks = []

  let offset = 8
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("ascii", offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buffer.length) break
    const data = buffer.subarray(dataStart, dataEnd)
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === "IDAT") {
      idatChunks.push(data)
    } else if (type === "IEND") {
      break
    }
    offset = dataEnd + 4
  }

  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: ${width}x${height} depth=${bitDepth} colorType=${colorType}`)
  }

  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const inflated = zlib.inflateSync(Buffer.concat(idatChunks))
  const raw = Buffer.alloc(height * stride)

  let inPos = 0
  for (let y = 0; y < height; y++) {
    const filter = inflated[inPos++]
    const rowStart = y * stride
    const prevRowStart = (y - 1) * stride
    for (let x = 0; x < stride; x++) {
      const filt = inflated[inPos++]
      const a = x >= bpp ? raw[rowStart + x - bpp] : 0
      const b = y > 0 ? raw[prevRowStart + x] : 0
      const c = (x >= bpp && y > 0) ? raw[prevRowStart + x - bpp] : 0
      let recon
      if (filter === 0) recon = filt
      else if (filter === 1) recon = (filt + a) & 0xff
      else if (filter === 2) recon = (filt + b) & 0xff
      else if (filter === 3) recon = (filt + ((a + b) >> 1)) & 0xff
      else if (filter === 4) recon = (filt + paethPredictor(a, b, c)) & 0xff
      else throw new Error(`Unsupported PNG filter: ${filter}`)
      raw[rowStart + x] = recon
    }
  }

  const rgba = Buffer.alloc(width * height * 4)
  if (bpp === 4) {
    raw.copy(rgba)
  } else {
    for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
      rgba[j] = raw[i]
      rgba[j + 1] = raw[i + 1]
      rgba[j + 2] = raw[i + 2]
      rgba[j + 3] = 255
    }
  }
  return { width, height, rgba }
}

/** High-quality area-averaged downscale for square/rectangular RGBA images. */
function resizeRgba(src, targetW, targetH) {
  const dst = Buffer.alloc(targetW * targetH * 4)
  const scaleX = src.width / targetW
  const scaleY = src.height / targetH

  for (let ty = 0; ty < targetH; ty++) {
    const y0 = ty * scaleY
    const y1 = (ty + 1) * scaleY
    const iy0 = Math.floor(y0)
    const iy1 = Math.min(src.height - 1, Math.ceil(y1) - 1)

    for (let tx = 0; tx < targetW; tx++) {
      const x0 = tx * scaleX
      const x1 = (tx + 1) * scaleX
      const ix0 = Math.floor(x0)
      const ix1 = Math.min(src.width - 1, Math.ceil(x1) - 1)

      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let weightSum = 0

      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0)
        if (wy <= 0) continue
        const rowBase = sy * src.width * 4
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0)
          if (wx <= 0) continue
          const w = wx * wy
          const idx = rowBase + sx * 4
          const sa = src.rgba[idx + 3]
          r += src.rgba[idx] * sa * w
          g += src.rgba[idx + 1] * sa * w
          b += src.rgba[idx + 2] * sa * w
          a += sa * w
          weightSum += w
        }
      }

      const outIdx = (ty * targetW + tx) * 4
      if (a > 0 && weightSum > 0) {
        dst[outIdx] = Math.round(r / a)
        dst[outIdx + 1] = Math.round(g / a)
        dst[outIdx + 2] = Math.round(b / a)
        dst[outIdx + 3] = Math.round(a / weightSum)
      }
    }
  }
  return { width: targetW, height: targetH, rgba: dst }
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii")
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function encodePng(image) {
  const { width, height, rgba } = image
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowStride = width * 4
  const scanlines = Buffer.alloc(height * (1 + rowStride))
  for (let y = 0; y < height; y++) {
    const outRow = y * (1 + rowStride)
    scanlines[outRow] = 0 // filter: None
    rgba.copy(scanlines, outRow + 1, y * rowStride, (y + 1) * rowStride)
  }

  const compressed = zlib.deflateSync(scanlines, { level: 9 })
  return Buffer.concat([
    PNG_SIG,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

/** 32-bit BGRA DIB entry (standard Windows ICO format for <= 128px, compatible with NSIS). */
function encodeIcoDib(image) {
  const { width, height, rgba } = image
  const headerSize = 40
  const xorSize = width * height * 4
  const maskRowStride = Math.ceil(width / 32) * 4
  const andSize = maskRowStride * height
  const out = Buffer.alloc(headerSize + xorSize + andSize)

  out.writeUInt32LE(headerSize, 0)
  out.writeInt32LE(width, 4)
  out.writeInt32LE(height * 2, 8) // XOR + AND masks combined
  out.writeUInt16LE(1, 12) // color planes
  out.writeUInt16LE(32, 14) // bits per pixel
  out.writeUInt32LE(0, 16) // BI_RGB
  out.writeUInt32LE(xorSize + andSize, 20)

  let pos = headerSize
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4
      out[pos++] = rgba[idx + 2] // B
      out[pos++] = rgba[idx + 1] // G
      out[pos++] = rgba[idx]     // R
      out[pos++] = rgba[idx + 3] // A
    }
  }

  const andBase = headerSize + xorSize
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y
    for (let x = 0; x < width; x++) {
      const alpha = rgba[(srcY * width + x) * 4 + 3]
      if (alpha < 16) {
        const byteIdx = andBase + y * maskRowStride + (x >> 3)
        out[byteIdx] |= 0x80 >> (x & 7)
      }
    }
  }

  return out
}

function encodeIco(entries) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: ICO
  header.writeUInt16LE(entries.length, 4)

  const dirSize = entries.length * 16
  let offset = 6 + dirSize
  const dirEntries = []

  for (const entry of entries) {
    const dir = Buffer.alloc(16)
    dir[0] = entry.size >= 256 ? 0 : entry.size
    dir[1] = entry.size >= 256 ? 0 : entry.size
    dir[2] = 0 // palette
    dir[3] = 0 // reserved
    dir.writeUInt16LE(1, 4) // color planes
    dir.writeUInt16LE(32, 6) // bpp
    dir.writeUInt32LE(entry.data.length, 8)
    dir.writeUInt32LE(offset, 12)
    dirEntries.push(dir)
    offset += entry.data.length
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)])
}

function main() {
  if (!fs.existsSync(SOURCE_PNG)) {
    throw new Error(`Source icon not found: ${SOURCE_PNG}`)
  }
  const src = decodePng(fs.readFileSync(SOURCE_PNG))
  fs.mkdirSync(BUILD_DIR, { recursive: true })

  const sizes = [16, 32, 48, 64, 128, 256]
  const icoEntries = sizes.map((size) => {
    const resized = resizeRgba(src, size, size)
    const data = size >= 256 ? encodePng(resized) : encodeIcoDib(resized)
    return { size, data }
  })

  const icoBuffer = encodeIco(icoEntries)
  fs.writeFileSync(OUT_ICO, icoBuffer)
  fs.writeFileSync(path.join(BUILD_DIR, "app-icon.png"), encodePng(resizeRgba(src, 512, 512)))

  const trayImg = resizeRgba(src, 32, 32)
  const trayPng = encodePng(trayImg)
  fs.writeFileSync(OUT_TRAY, trayPng)

  console.log(
    `Generated ${path.relative(DESKTOP_DIR, OUT_ICO)} (${icoBuffer.length} bytes, sizes: ${sizes.join(",")}) and ${path.relative(DESKTOP_DIR, OUT_TRAY)} (${trayPng.length} bytes)`,
  )
}

main()
