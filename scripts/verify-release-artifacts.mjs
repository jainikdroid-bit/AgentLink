#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createReadStream, lstatSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const PACKAGE = 'cc.agentlabs.opencode'
const DIGEST = /^[a-f0-9]{64}$/i
const VERSION = /^\d+\.\d+\.\d+$/
const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64']
function requireThat(condition, message) { if (!condition) throw new Error(message) }

export function checksums(text) {
  const sums = new Map()
  for (const line of text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)) {
    const row = /^([a-f0-9]{64})[ \t]+(?:\*)?([a-z0-9][a-z0-9._-]{0,127})$/i.exec(line)
    requireThat(row && !sums.has(row[2].toLowerCase()), 'Invalid checksum manifest line or duplicate name')
    sums.set(row[2].toLowerCase(), { name: row[2], sha256: row[1].toLowerCase() })
  }
  return sums
}

export function productionSigners(stdout) {
  const modern = /^Verified using v[23](?:\.\d+)? scheme[^:\r\n]*: true\r?$/m.test(stdout)
  const listed = [...stdout.matchAll(/^Signer #(\d+) certificate SHA-256 digest: ([0-9a-f]{64})\r?$/gim)]
  const declared = /^Number of signers: ([1-9]\d*)\r?$/m.exec(stdout)
  requireThat(modern && declared && Number(declared[1]) === listed.length &&
    new Set(listed.map((signer) => signer[1])).size === listed.length, 'APK signing verification did not provide a complete v2/v3 signer set')
  const result = listed.map((row) => row[2].toLowerCase()).sort()
  requireThat(new Set(result).size === result.length, 'APK signing verification returned duplicate certificates')
  return result
}

export function apkBadging(stdout) {
  const pkg = /^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'/m.exec(stdout)
  const nativeCode = /^native-code:\s*([^\r\n]+)/m.exec(stdout)
  requireThat(pkg && pkg[1] === PACKAGE && !/^application-debuggable(?:\r?$|:|\s)/m.test(stdout),
    'APK package mismatch or debuggable build')
  return { versionCode: pkg[2], versionName: pkg[3], abis: [...(nativeCode?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).sort() }
}

export function verifyAbis(actual, expected, universal = false) {
  const required = [...expected].sort()
  const optionalX86 = [...required, 'x86'].sort()
  return JSON.stringify(actual) === JSON.stringify(required) ||
    (universal && JSON.stringify(actual) === JSON.stringify(optionalX86))
}

export function verifyNsisListing(stdout) {
  requireThat(/^Type = Nsis\r?$/m.test(stdout) && /^Path = \$PLUGINSDIR[\\/]app-64\.7z\r?$/m.test(stdout),
    'Windows setup is not NSIS with an x64 app payload')
}

export function verifyWindowsVersion(stdout, version) {
  const versions = [...stdout.matchAll(/^ProductVersion: (\d+\.\d+\.\d+(?:\.\d+)?)\r?$/gm)].map((m) => m[1])
  requireThat(/^ProductName: AgentLink\r?$/m.test(stdout) && versions.length && versions.every((v) =>
    v === version || v === version + '.0'), 'Windows setup product name or version mismatch')
}

function regular(file, max = 1024 * 1024 * 1024) {
  const info = lstatSync(file)
  requireThat(info.isFile() && info.size > 0 && info.size <= max, 'Invalid artifact: ' + basename(file))
  return info
}
async function sha256(file) {
  regular(file)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
function exec(binary, args, label) {
  const result = spawnSync(binary, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024 })
  requireThat(!result.error && result.status === 0, label + ' failed' + (result.error?.code ? ' (' + result.error.code + ')' : ''))
  return result.stdout
}

export function productionApk(file, opts) {
  const tools = opts['android-build-tools']
  const aapt = join(tools, process.platform === 'win32' ? 'aapt.exe' : 'aapt')
  const apksigner = join(tools, 'lib', 'apksigner.jar')
  const signatures = exec(opts.java ?? 'java', ['-jar', apksigner, 'verify', '--verbose', '--print-certs', file], basename(file) + ' signature verification')
  return {
    ...apkBadging(exec(aapt, ['dump', 'badging', file], basename(file) + ' manifest inspection')),
    signers: productionSigners(signatures),
  }
}

export async function verifyRelease(opts) {
  const version = opts.version
  const launcher = opts['launcher-version']
  const code = opts['version-code']
  requireThat(VERSION.test(version ?? '') && /^[1-9]\d*$/.test(code ?? '') && /^[1-9]\d*$/.test(launcher ?? '') &&
    Number.isSafeInteger(Number(code)) && Number.isSafeInteger(Number(launcher)), 'Invalid release version, version code or launcher version')
  requireThat(opts.dir && opts['reference-apk'] && DIGEST.test(opts['reference-sha256'] ?? '') &&
    opts['android-build-tools'] && opts['seven-zip'], 'Specify the release dir, pinned reference APK/SHA256, Android Build Tools and 7-Zip')
  const dir = resolve(opts.dir)
  const manifest = join(dir, 'SHA256SUMS-' + version)
  regular(manifest, 16 * 1024)
  const rows = checksums(readFileSync(manifest, 'utf8'))
  const android = new Map(ABIS.map((abi) => ['AgentLink-' + version + '-' + abi + '.apk', [abi]]))
  android.set('AgentLink-' + version + '.apk', [...ABIS].sort())
  const windowsName = 'AgentLink-Desktop-' + version + '-win-x64-setup.exe'
  const launcherName = 'AgentLink-launcher-' + launcher + '.cjs'
  const allowed = new Set([...android.keys(), windowsName, launcherName])
  for (const name of [windowsName, launcherName, ...[...android.keys()].slice(0, 2)]) {
    requireThat(rows.get(name.toLowerCase())?.name === name, 'Missing checksum: ' + name)
  }
  for (const row of rows.values()) {
    requireThat(allowed.has(row.name), 'Unexpected checksum entry: ' + row.name)
    requireThat(await sha256(join(dir, row.name)) === row.sha256, 'SHA256 mismatch: ' + row.name)
  }

  const ref = resolve(opts['reference-apk'])
  requireThat(await sha256(ref) === opts['reference-sha256'].toLowerCase(), 'Production APK SHA256 mismatch')
  const known = productionApk(ref, opts)
  requireThat(Number(known.versionCode) < Number(code) || (opts.rehearsal && known.versionCode === code && known.versionName === version),
    'Reference must be an earlier release or the same version with --rehearsal')
  for (const [name, abis] of android) {
    if (!rows.has(name.toLowerCase())) continue
    const metadata = productionApk(join(dir, name), opts)
    requireThat(metadata.versionCode === code && metadata.versionName === version, 'APK version mismatch: ' + name)
    requireThat(verifyAbis(metadata.abis, abis, name === 'AgentLink-' + version + '.apk'), 'APK ABI mismatch: ' + name)
    requireThat(JSON.stringify(metadata.signers) === JSON.stringify(known.signers), 'Production signing certificate mismatch: ' + name)
  }

  const installer = join(dir, windowsName)
  verifyNsisListing(exec(opts['seven-zip'], ['l', '-slt', '--', installer], 'NSIS header inspection'))
  verifyWindowsVersion(exec(opts['seven-zip'], ['l', '-tPE', '-slt', '--', installer], 'Windows product metadata'), version)
  exec(opts['seven-zip'], ['t', '--', installer], 'NSIS archive integrity check')
  const launcherFile = join(dir, launcherName)
  regular(launcherFile, 4 * 1024 * 1024)
  const declarations = [...readFileSync(launcherFile, 'utf8').matchAll(/^\s*(?:const|let|var) VERSION = (\d+);?\s*$/gm)]
  requireThat(declarations.length === 1 && declarations[0][1] === launcher, 'Bundled launcher VERSION declaration not found')
  exec(process.execPath, ['--check', launcherFile], 'Launcher syntax check')
  return { version, versionCode: Number(code), launcherVersion: Number(launcher), artifacts: [...rows.values()], androidProductionSignature: 'matches reference', windows: 'NSIS x64 payload, archive integrity checked; Authenticode not assessed' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = Object.fromEntries(['dir', 'version', 'version-code', 'launcher-version', 'reference-apk', 'reference-sha256',
    'android-build-tools', 'seven-zip', 'java'].map((name) => [name, { type: 'string' }]))
  options.rehearsal = { type: 'boolean' }
  try {
    const { values } = parseArgs({ options })
    console.log(JSON.stringify(await verifyRelease(values), null, 2))
  } catch (error) {
    console.error('Release verification failed: ' + error.message)
    process.exitCode = 1
  }
}
