import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apkBadging, checksums, productionSigners, verifyAbis, verifyNsisListing, verifyWindowsVersion, verifyRelease } from './verify-release-artifacts.mjs'

const shaA = 'a'.repeat(64)
const shaB = 'b'.repeat(64)
const signature = 'Verified using v2 scheme (APK Signature Scheme v2): true\n'
const signer = (i, sha) => 'Signer #' + i + ' certificate SHA-256 digest: ' + sha + '\n'
const badging = "package: name='cc.agentlabs.opencode' versionCode='95' versionName='0.27.7' platformBuildVersionName='16'\nnative-code: 'arm64-v8a'\n"

test('checksum parser rejects paths, trailing data, missing digests and case-variant duplicate filenames', () => {
  assert.deepEqual([...checksums(shaA + ' *accept.apk\r\n' + shaB + '  next.cjs\n').values()], [
    { name: 'accept.apk', sha256: shaA }, { name: 'next.cjs', sha256: shaB },
  ])
  for (const invalid of ['invalid', shaA + '  ../bad', shaA + '  sub/bad', shaA + '  C:bad', shaA + '  good more', shaA + '  first\n' + shaB + '  FIRST']) {
    assert.throws(() => checksums(invalid), /Invalid checksum/)
  }
})

test('apksigner parser requires v2/v3 and complete signer list, order independent', () => {
  assert.deepEqual(productionSigners(signature + 'Number of signers: 2\n' + signer(1, shaB) + signer(2, shaA)), [shaA, shaB])
  assert.throws(() => productionSigners('Number of signers: 1\n' + signer(1, shaA)), /complete/)
  assert.throws(() => productionSigners(signature + 'Number of signers: 2\n' + signer(1, shaA)), /complete/)
  assert.throws(() => productionSigners(signature + 'Number of signers: 2\n' + signer(1, shaA) + signer(1, shaB)), /complete/)
  assert.throws(() => productionSigners(signature + 'Number of signers: 2\n' + signer(1, shaA) + signer(2, shaA)), /duplicate/)
})

test('APK metadata rejects non-AgentLink and Android debuggable variants', () => {
  assert.deepEqual(apkBadging(badging), { versionCode: '95', versionName: '0.27.7', abis: ['arm64-v8a'] })
  assert.throws(() => apkBadging(badging + 'application-debuggable\n'), /debuggable/)
  assert.throws(() => apkBadging(badging.replace('cc.agentlabs.opencode', 'other.app')), /package/)
})

test('Windows inspection requires the actual archive type, x64 payload and product version', () => {
  assert.doesNotThrow(() => verifyNsisListing('Type = Nsis\r\nPath = $PLUGINSDIR\\app-64.7z\r\n'))
  assert.throws(() => verifyNsisListing('Type = zip\nPath = $PLUGINSDIR\\app-64.7z\n'), /not NSIS/)
  assert.throws(() => verifyNsisListing('Type = Nsis\nPath = $PLUGINSDIR\\app-32.7z\n'), /x64/)
  assert.doesNotThrow(() => verifyWindowsVersion('ProductName: AgentLink\r\nProductVersion: 0.27.7.0\r\nProductVersion: 0.27.7\r\n', '0.27.7'))
  assert.throws(() => verifyWindowsVersion('ProductName: AgentLink\nProductVersion: 0.27.6\n', '0.27.7'), /version mismatch/)
})

test('bad candidate digest aborts before use of any external checker', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agentlink-release-fixture-'))
  try {
    const names = ['AgentLink-0.27.7-arm64-v8a.apk', 'AgentLink-0.27.7-armeabi-v7a.apk',
      'AgentLink-Desktop-0.27.7-win-x64-setup.exe', 'AgentLink-launcher-17.cjs']
    await writeFile(join(dir, 'SHA256SUMS-0.27.7'), names.map((name) => shaA + '  ' + name).join('\n'))
    for (const name of names) await writeFile(join(dir, name), 'fixture')
    await assert.rejects(verifyRelease({ dir, version: '0.27.7', 'version-code': '95', 'launcher-version': '17',
      'reference-apk': join(dir, names[0]), 'reference-sha256': shaB, 'android-build-tools': dir, 'seven-zip': 'must-not-run' }), /SHA256 mismatch/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('universal ABI requires both ARM splits and x86_64; preserves optional legacy x86 support', () => {
  const expected = ['arm64-v8a', 'armeabi-v7a', 'x86_64']
  assert.equal(verifyAbis(expected, expected, true), true)
  assert.equal(verifyAbis(['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'], expected, true), true)
  assert.equal(verifyAbis(['armeabi-v7a', 'x86', 'x86_64'], expected, true), false)
  assert.equal(verifyAbis(['arm64-v8a', 'x86'], ['arm64-v8a']), false)
})
