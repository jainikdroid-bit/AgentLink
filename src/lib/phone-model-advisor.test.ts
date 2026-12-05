import {test} from "node:test"
import assert from "node:assert/strict"
import {assessPhoneModel, ggufQuantization, mainGgufVariants, phoneCatalogue, pickPhoneVariant} from "./phone-model-advisor.ts"
import type {HfFile} from "./phone-models.ts"

const MiB=1024**2
const file=(name:string,size:number):HfFile=>({repo:"owner/gguf",revision:"0".repeat(40),sha256:"1".repeat(64),file:name,bytes:size*MiB})
const device={engine:true,thermal:0,availableRamBytes:3200*MiB,freeStorageBytes:8000*MiB}

test("classifies real sizes against storage, RAM, thermal and ABI separately",()=>{
 const model=file("small-Q4_K_M.gguf",750)
 assert.equal(assessPhoneModel(model,device,2048).status,"fits-estimate")
 assert.equal(assessPhoneModel(model,{...device,freeStorageBytes:850*MiB},2048).reason,"storage")
 assert.equal(assessPhoneModel(model,{...device,freeStorageBytes:850*MiB},2048,true).status,"fits-estimate")
 assert.equal(assessPhoneModel(model,{...device,availableRamBytes:1000*MiB},2048).reason,"memory")
 assert.equal(assessPhoneModel(model,{...device,thermal:3},2048).reason,"thermal")
 assert.equal(assessPhoneModel(model,{...device,engine:false},2048).reason,"engine")
 assert.equal(assessPhoneModel(model,{...device,freeStorageBytes:NaN},2048).status,"unknown")
 assert.equal(assessPhoneModel(model,null,2048).status,"unknown")
})

test("suggests an ordinary Q4 only where there is headroom, never sidecar GGUFs",()=>{
 const small=file("f-Q2_K.gguf",300),q4=file("f-Q4_K_M.gguf",1300)
 const projector=file("mmproj-F16.gguf",50),mtp=file("qwen-MTP-Q4_K_M.gguf",60)
 assert.deepEqual(mainGgufVariants([projector, small,mtp,q4,file("huge-Q8_0.gguf",65537)]),[small,q4])
 assert.equal(ggufQuantization("f-q4_k_m.gguf"),"Q4_K_M")
 assert.equal(ggufQuantization("f-IQ3_XXS.gguf"),"IQ3_XXS")
 assert.equal(ggufQuantization("weights.gguf"),null)
 assert.equal(pickPhoneVariant([projector,q4,small],device,2048),q4)
 assert.equal(pickPhoneVariant([q4,small],{...device,availableRamBytes:1900*MiB},2048),small)
 assert.equal(pickPhoneVariant([q4,small],null,2048),small)
})

test("curated catalog distinguishes tool documentation from publisher-described restrictions",()=>{
 assert.ok(phoneCatalogue.some(m=>m.category==="agent"&&m.tools==="documented"))
 assert.ok(phoneCatalogue.some(m=>m.category==="uncensored"&&m.filterStyle==="publisher-uncensored"))
 assert.equal(new Set(phoneCatalogue.map(m=>m.id)).size,phoneCatalogue.length)
 assert.ok(phoneCatalogue.every(m=>m.source.startsWith("https://huggingface.co/")))
})
