import test from "node:test"
import assert from "node:assert/strict"
import { prepareDownload, verifyDownloadApk } from "./copy-release-apk.mjs"
const opt={apk:"AgentLink-0.27.7-arm64-v8a.apk",serial:"qa-physical-01",sha256:"a".repeat(64)}
const listing="List of devices attached\r\nqa-physical-01 device product:fixture\r\nemulator-5554 device product:emulator"
test("versioned physical-device copy plan has fixed Download destination",()=>{
 assert.equal(prepareDownload(opt,listing,{qemu:"0",model:"Fixture"}, "arm64-v8a,armeabi-v7a").target,"/sdcard/Download/AgentLink-0.27.7-arm64-v8a.apk")
})
test("rejects emulator, unauthorized phone, and mismatched CPU without changing a file",()=>{
 assert.throws(()=>prepareDownload({...opt,serial:"emulator-5554"},listing,{qemu:"1"}, "x86_64"),/physical/)
 assert.throws(()=>prepareDownload(opt,listing.replace("qa-physical-01 device","qa-physical-01 unauthorized"),{}, "arm64-v8a"),/authorized/)
 assert.throws(()=>prepareDownload(opt,listing,{}, "x86_64"),/architecture/)
})
test("does not accept debug or unknown hashes",()=>{
 assert.throws(()=>prepareDownload({...opt,apk:"app-arm64-v8a-debug.apk"},listing,{}, "arm64-v8a"),/release/)
 assert.throws(()=>prepareDownload({...opt,sha256:"none"},listing,{}, "arm64-v8a"),/SHA-256/)
})

test("signed asset must match pinned production signer, release version and exact ABI",()=>{
 const ref={signers:["production"]}
 const apk={signers:["production"],abis:["arm64-v8a"],versionName:"0.27.7"}
 assert.doesNotThrow(()=>verifyDownloadApk(opt.apk,apk,ref))
 for(const wrong of [{...apk,signers:["debug"]},{...apk,abis:["x86_64"]},{...apk,versionName:"0.27.6"}]) {
   assert.throws(()=>verifyDownloadApk(opt.apk,wrong,ref),/does not match/)
 }
})
