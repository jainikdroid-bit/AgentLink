import {test} from "node:test"
import assert from "node:assert/strict"
import {restoreModelLibrary,searchLocalModels,localModelKey,type HfFile} from "./phone-models.ts"
const model=(repo:string,file:string,hash:string):HfFile=>({repo,file,revision:"a".repeat(40),sha256:hash.repeat(64),bytes:1024})
const qwen=model("Qwen/Qwen-2.5","Qwen-2.5-Q4_K_M.gguf","b")
const deep=model("DeepSeek/DeepSeek-R1","DeepSeek-R1-Q5_K_M.gguf","c")
test("restore rejects invalid metadata and deduplicates checksum case",()=>{
 assert.deepEqual(restoreModelLibrary(null),[])
 assert.deepEqual(restoreModelLibrary([qwen,{...qwen,sha256:qwen.sha256.toUpperCase()},null,{...deep,bytes:0},deep]),[qwen,deep])
})
test("local search matches repository, filename, quantization and case",()=>{
 assert.deepEqual(searchLocalModels([qwen,deep],"DEEP seek Q5",null),[deep])
 assert.deepEqual(searchLocalModels([qwen,deep],"qwen q4_k_m",null),[qwen])
 assert.deepEqual(searchLocalModels([qwen,deep],"unknown",null),[])
 assert.deepEqual(searchLocalModels([qwen,deep],"   ",localModelKey(deep)),[deep,qwen])
 assert.deepEqual(searchLocalModels([qwen,deep],"qwen",localModelKey(deep)),[qwen])
})
