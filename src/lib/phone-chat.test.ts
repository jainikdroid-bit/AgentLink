import { test } from "node:test"
import assert from "node:assert/strict"
import { phoneContext,recordPhoneTurn } from "./phone-chat.ts"

const turn = (n: number) => ({user:"hello "+n,assistant:"reply "+n})

test("passes alternating complete turns to the native model template, followed by the new prompt",()=>{
 assert.deepEqual(phoneContext([turn(1),turn(2)]," next "),["hello 1","reply 1","hello 2","reply 2","next"])
 assert.deepEqual(phoneContext([],"привет"),["привет"])
})

test("retains the newest complete turns within bounded payload size, never clipping the last prompt",()=>{
 const many=Array.from({length:20},(_,i)=>turn(i))
 assert.equal(phoneContext(many,"current").length,17)
 assert.deepEqual(phoneContext(many,"current").slice(0,2), ["hello 12","reply 12"])
 const oversized={user:"a".repeat(8000),assistant:"b".repeat(8000)}
 const bounded=phoneContext([turn(1),oversized,oversized], "z".repeat(8000))
 assert.equal(bounded.length,3)
 assert.equal(bounded.join("").length,24000)
 assert.equal(bounded.at(-1), "z".repeat(8000))
 assert.throws(()=>phoneContext([], " ".repeat(20)),/Invalid prompt/)
 assert.throws(()=>phoneContext([], "z".repeat(8001)),/Invalid prompt/)
 assert.throws(()=>phoneContext([], "hi\0"),/Invalid prompt/)
})

test("keeps memory chat isolated per model and bounds the retained turns and models",()=>{
 const first=recordPhoneTurn(new Map(),"a","secret A","A reply")
 const both=recordPhoneTurn(first,"b","question B","B reply")
 assert.equal(first.size,1)
 assert.deepEqual(phoneContext(both.get("b")!,"second"),["question B","B reply","second"])
 let history=both
 for(let n=0;n<16;n++) history=recordPhoneTurn(history,"b","Q"+n,"a".repeat(8100)+"\0")
 assert.equal(history.get("b")?.length,12)
 assert.equal(history.get("b")?.at(-1)?.assistant.length,8000)
 for(let n=0;n<9;n++)history=recordPhoneTurn(history,"model"+n,"Q","A")
 assert.equal(history.size,8)
 assert.equal(history.has("a"),false)
})
