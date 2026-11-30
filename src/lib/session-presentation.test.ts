import { test } from "node:test"
import assert from "node:assert/strict"
import { displaySessionTitle, isDefaultSessionTitle, readablePromptTitle, summarizeSession, sessionModelSearchText } from "./session-presentation.ts"
import type { MessageWithParts, Session } from "./sdk"
const session: Pick<Session,"time"|"revert"> = {time:{created:1,updated:10}}
const user = (id:string,text:string,modelID="qwen"):MessageWithParts => ({info:{id,sessionID:"s",role:"user",time:{created:Number(id)},model:{providerID:"local",modelID}},parts:[{id:"p"+id,messageID:id,type:"text",text}]})
const assistant=(id:string,providerID:string,modelID:string):MessageWithParts=>({info:{id,sessionID:"s",role:"assistant",time:{created:Number(id)},providerID,modelID},parts:[]})
test("stock timestamp names become readable; manual titles remain untouched",()=>{
 assert.ok(isDefaultSessionTitle("New session - 2026-11-25T17:33:09.541Z"))
 assert.equal(isDefaultSessionTitle("New session for work"),false)
 const summary=summarizeSession(session,[user("1","  # Проверить загрузку модели"),assistant("2","local","qwen")])
 assert.equal(displaySessionTitle("New session - 2026-11-25T17:33:09.541Z",summary,"Untitled"),"Проверить загрузку модели")
 assert.equal(displaySessionTitle("Мой проект",summary,"Untitled"),"Мой проект")
 assert.ok(Array.from(readablePromptTitle("длинное название ".repeat(20))!).length<=72)
})
test("actual assistant model takes precedence over requested model",()=>{
 const summary=summarizeSession(session,[user("1","Fix bug"),assistant("2","anthropic","claude"),assistant("3","openai","gpt"),user("4","Continue","different")])
 assert.deepEqual(summary.model,{providerID:"openai",modelID:"gpt"})
 assert.equal(summary.requestedOnly,false)
 assert.deepEqual(summary.otherModels,[{providerID:"anthropic",modelID:"claude"}])
 assert.match(sessionModelSearchText(summary),/claude/)
 assert.equal(summarizeSession(session,[user("1","Hello")]).requestedOnly,true)
})
test("reverted and empty histories do not invent model attribution",()=>{
 assert.equal(summarizeSession(session,[]).model,undefined)
 const summary=summarizeSession({...session,revert:{messageID:"2"}},[user("1","Hello"),assistant("2","openai","gpt")])
 assert.equal(summary.model?.modelID,"qwen")
 assert.equal(summary.requestedOnly,true)
})
