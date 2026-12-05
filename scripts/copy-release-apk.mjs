import { spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createReadStream } from "node:fs"
import { lstat } from "node:fs/promises"
import { basename, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { productionApk } from "./verify-release-artifacts.mjs"

const apkName = /^AgentLink-(\d+\.\d+\.\d+)(?:-(arm64-v8a|armeabi-v7a|x86_64))?\.apk$/
const hex = /^[a-f0-9]{64}$/i
const deviceSerial = /^[a-zA-Z0-9._:-]{1,120}$/
const empty = (data) => !String(data ?? "").trim()
// Independently published reference: AgentLink 0.27.6 ARM64 on GitHub.
const pinnedReferenceSha256 = "838e9800b517be0b29ace4e86442b2b3b55123a3bffad91620be651fff60168d"
export function verifyDownloadApk(name, candidate, reference) {
  const match=apkName.exec(name)
  if (!match || match[1] !== candidate.versionName || !candidate.signers.length ||
    JSON.stringify(candidate.signers) !== JSON.stringify(reference.signers) ||
    (match[2] ? candidate.abis.length !== 1 || candidate.abis[0] !== match[2] : !candidate.abis.includes("arm64-v8a"))) {
    throw Error("APK signature, architecture, or version does not match the production release")
  }
}

export function prepareDownload(options, devices, product, abiList) {
  const name = basename(options.apk)
  const match = apkName.exec(name)
  if (!match || !hex.test(options.sha256)) throw Error("expected a versioned Android release APK and its published SHA-256")
  if (!deviceSerial.test(options.serial) || /^emulator-/i.test(options.serial) || !empty(product?.qemu) && String(product.qemu).trim() !== "0" || /^sdk_gphone/i.test(String(product?.model ?? ""))) {
    throw Error("choose one physical Android device; emulator is not eligible")
  }
  const eligible = String(devices).split(/\r?\n/).some(line => {
    const [serial, status] = line.trim().split(/\s+/)
    return serial === options.serial && status === "device"
  })
  if (!eligible || !String(abiList).trim()) throw Error("physical device is not connected and authorized")
  if (match[2] && !String(abiList).trim().split(",").includes(match[2])) throw Error("APK CPU architecture does not match the device")
  return { name, target: "/sdcard/Download/" + name, sha256: options.sha256.toLowerCase() }
}

function exec(exe, args, wait = 10000) {
  return new Promise((ok, fail) => {
    const child = spawn(exe, args, { windowsHide:true, stdio:["ignore","pipe","pipe"] })
    let stdout = ""
    const timer = setTimeout(()=> { child.kill(); fail(Error("ADB timed out")) },wait)
    child.stdout.on("data", data=>{ if(stdout.length < 16384)stdout += data.toString() })
    child.stderr.resume()
    child.once("error",error=>{clearTimeout(timer);fail(error)})
    child.once("close",code=>{clearTimeout(timer);ok({code,stdout})})
  })
}

async function hashFile(path) {
  const stat=await lstat(path)
  if(!stat.isFile() || stat.size<1024 || stat.size>512*1024*1024)throw Error("APK is not an eligible regular file")
  const hash=createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest("hex")
}
async function pushReleaseApk(options) {
  if (await hashFile(options.apk) !== options.sha256.toLowerCase()) throw Error("local APK checksum differs from the verified release")
  if (await hashFile(options.reference) !== pinnedReferenceSha256) throw Error("trusted production reference APK checksum mismatch")
  const buildTools = { "android-build-tools": options.androidBuildTools }
  verifyDownloadApk(basename(options.apk),productionApk(options.apk,buildTools),productionApk(options.reference,buildTools))
  if (!deviceSerial.test(options.serial) || options.serial.startsWith("emulator-")) throw Error("physical Android serial required")
  const run = (args, ms) => exec(options.adb, ["-s",options.serial,...args],ms)
  const devices = await exec(options.adb,["devices","-l"])
  const [qemu1,qemu2,model,abi] = await Promise.all(["ro.kernel.qemu","ro.boot.qemu","ro.product.model","ro.product.cpu.abilist"].map(key=>run(["shell","getprop",key])))
  if ([devices,qemu1,qemu2,model,abi].some(result=>result.code!==0))throw Error("ADB could not read the selected device")
  if ([qemu1.stdout,qemu2.stdout].some(v=>!empty(v)&&v.trim()!=="0"))throw Error("emulated Android device refused")
  const {name,target,sha256}=prepareDownload(options,devices.stdout,{qemu:qemu1.stdout,model:model.stdout.trim()},abi.stdout)
  const verified = async file => {
    const h=await run(["shell","sha256sum",file],45000)
    return h.code===0 && h.stdout.trim().split(/\s+/)[0]?.toLowerCase() === sha256
  }
  const existing = await run(["shell","test","-e",target])
  if(existing.code===0) {
    if(await verified(target))return {file:name, alreadyThere:true}
    throw Error("a different file with that release name is already in Downloads")
  }
  if(existing.code!==1)throw Error("cannot check Download directory")
  const staged = target + ".agentlink-" + randomUUID() + ".part"
  try {
    const transfer = await run(["push",options.apk,staged],180000)
    if(transfer.code!==0 || !await verified(staged))throw Error("the uploaded APK could not be verified")
    const move = await run(["shell","mv","-n",staged,target])
    if(move.code!==0 || !await verified(target))throw Error("the final APK in Downloads could not be verified")
    return {file:name, alreadyThere:false}
  } finally { await run(["shell","rm","-f",staged]).catch(()=>{}) }
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const [adb,serial,apk,sha256,androidBuildTools,reference]=process.argv.slice(2)
    if (process.argv.length!==8 || !adb || !serial || !apk || !sha256 || !androidBuildTools || !reference || !hex.test(sha256)) {
      throw Error("usage: node scripts/copy-release-apk.mjs <adb-path> <physical-serial> <release-APK> <release-SHA256> <Android-build-tools> <trusted-0.27.6-arm64-APK>")
    }
    const result=await pushReleaseApk({adb,serial,apk:resolve(apk),sha256,androidBuildTools:resolve(androidBuildTools),reference:resolve(reference)})
    console.log(JSON.stringify({ok:true,deviceFolder:"Download",installed:false,...result}))
  } catch(e) { console.error(e instanceof Error ? e.message : "APK transfer not verified"); process.exitCode=1 }
}
