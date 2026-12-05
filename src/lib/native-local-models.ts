import {NativeModules,Platform} from "react-native"
import type {HfFile} from "./phone-models"
import {validModel} from "./phone-models"
export interface PhoneStats {engine:boolean;availableRamBytes:number;totalRamBytes:number;freeStorageBytes:number;cores:number;abi:string;soc:string;thermal:number}
export interface LocalProgress {busy:boolean;operation:string;bytes:number;total:number;text:string}
type Result={text:string;metrics:string}
interface LocalNative {
 stats():Promise<PhoneStats>
 progress():Promise<LocalProgress>
 cancel():Promise<void>
 download(repo:string,revision:string,name:string,hash:string,size:number):Promise<string>
 remove(hash:string):Promise<void>
 installed(hash:string):Promise<boolean>
 generate(hash:string,prompt:string,context:number,threads:number,limit:number):Promise<Result>
 generateChat?(hash:string,messages:string[],context:number,threads:number,limit:number):Promise<Result>
}
function engine():LocalNative {
 const n=Platform.OS==="android"?NativeModules.AgentLinkLocalModels as LocalNative|undefined:undefined
 if(!n)throw Error("Native local-model module is unavailable in this build")
 return n
}
export const phoneStats=async ()=>engine().stats()
export const localProgress=async ()=>engine().progress()
export const cancelLocal=async ()=>engine().cancel()
export const installedModel=async (m:HfFile)=>engine().installed(m.sha256)
export async function downloadModel(m:HfFile){if(!validModel(m))throw Error("Invalid GGUF metadata");return engine().download(m.repo,m.revision,m.file,m.sha256,m.bytes)}
export const removeModel=async (m:HfFile)=>engine().remove(m.sha256)
export async function generateLocal(m:HfFile,prompt:string,context:number,threads:number,limit=256){
 if(!validModel(m))throw Error("Invalid GGUF metadata")
 return generationResult(await engine().generate(m.sha256,prompt,context,threads,limit))
}
export async function generatePhoneChat(m:HfFile,messages:string[],context:number,threads:number,limit=256){
 if(!validModel(m))throw Error("Invalid GGUF metadata")
 const native=engine()
 if(!native.generateChat)throw Error("Update AgentLink to use on-device chat.")
 return generationResult(await native.generateChat(m.sha256,messages,context,threads,limit))
}
function generationResult(result:Result){
 const raw=JSON.parse(result.metrics)
 const rate=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null
 return {text:result.text,promptPerSecond:rate(raw.promptPerSecond),generationPerSecond:rate(raw.generationPerSecond),cancelled:raw.cancelled===true,historyPairsUsed:Number.isInteger(raw.historyPairsUsed)?raw.historyPairsUsed as number:null}
}
