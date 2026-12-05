import { screenModelFit, type ModelFit } from "./local-model-fit.ts"
import type { HfFile } from "./phone-models.ts"

const MiB=1024**2
export type PhoneCatalogueEntry = {
 id:string; name:string; category:"compact"|"chat"|"agent"|"uncensored";
 tools:"documented"|"not-assessed"; filterStyle:"publisher-uncensored"|"not-assessed";
 source:string; license:string
}
export const phoneCatalogue = [
 {id:"ggml-org/Qwen3-0.6B-GGUF",name:"Qwen3 0.6B",category:"compact",tools:"documented",filterStyle:"not-assessed",source:"https://huggingface.co/Qwen/Qwen3-0.6B",license:"Apache-2.0"},
 {id:"ggml-org/gemma-3-1b-it-GGUF",name:"Gemma 3 1B IT",category:"chat",tools:"not-assessed",filterStyle:"not-assessed",source:"https://huggingface.co/ggml-org/gemma-3-1b-it-GGUF",license:"Gemma"},
 {id:"ggml-org/Qwen3-1.7B-GGUF",name:"Qwen3 1.7B",category:"agent",tools:"documented",filterStyle:"not-assessed",source:"https://huggingface.co/Qwen/Qwen3-1.7B",license:"Apache-2.0"},
 {id:"bartowski/Dolphin3.0-Llama3.2-3B-GGUF",name:"Dolphin 3.0 Llama 3.2 3B",category:"uncensored",tools:"not-assessed",filterStyle:"publisher-uncensored",source:"https://huggingface.co/dphn/Dolphin3.0-Llama3.2-3B",license:"Llama 3.2"},
] as const satisfies readonly PhoneCatalogueEntry[]

export function hubPopularity(raw:unknown) {
 const data=raw&&typeof raw==="object"?raw as Record<string,unknown>:{}
 const read=(key:string)=>typeof data[key]==="number"&&Number.isSafeInteger(data[key])&&(data[key] as number)>=0?data[key] as number:null
 return {downloads:read("downloads"),likes:read("likes")}
}

export type AdviserDevice = {engine:boolean;availableRamBytes:number;freeStorageBytes:number;thermal:number}
export type AdviserFit = ModelFit | {status:"unknown";reason:"engine"|"thermal"}

/** Conservative estimates from exact GGUF bytes and current device stats; architecture-specific overhead is known only at load time. */
export function assessPhoneModel(file:HfFile, device:AdviserDevice|null, context:number, installed=false):AdviserFit {
 if(!device)return {status:"unknown",reason:"missing"}
 if(!device.engine)return {status:"unknown",reason:"engine"}
 const minimumStorage=file.bytes+128*MiB
 if(!installed&&Number.isFinite(device.freeStorageBytes)&&device.freeStorageBytes>=0&&device.freeStorageBytes<minimumStorage){
  return {status:"too-large",reason:"storage"}
 }
 if(device.thermal>=3)return {status:"unknown",reason:"thermal"}
 const extra=Math.max(128*MiB,Math.ceil(file.bytes*.15*Math.min(2,Math.max(.5,context/2048))))
 // inferencing memory reserve matches the conservative native floor; disk only needs download headroom above.
 return screenModelFit({fileBytes:file.bytes,availableRamBytes:device.availableRamBytes,freeStorageBytes:installed||Number.isFinite(device.freeStorageBytes)&&device.freeStorageBytes>=0?Number.MAX_SAFE_INTEGER:device.freeStorageBytes,estimatedRuntimeExtraBytes:extra})
}

export function ggufQuantization(name:string):string|null {
 const quant=name.match(/(?:^|[-_.])((?:IQ|Q)\d+(?:_[A-Z0-9]+)*|BF16|F16|F32)(?=\.gguf$)/i)
 return quant?.[1].toUpperCase()??null
}
export function mainGgufVariants(files: readonly HfFile[]):HfFile[] {
 return files.filter(file=>file.bytes<=64*1024**3&&!/(?:^|[/_.-])(?:mmproj|projector|mtp|adapter)(?=[_.-]|$)/i.test(file.file))
}
export function pickPhoneVariant(files:readonly HfFile[],device:AdviserDevice|null,context:number):HfFile|undefined {
 const variants=mainGgufVariants(files).sort((a,b)=>a.bytes-b.bytes)
 const viable=variants.filter(f=>["fits-estimate","tight"].includes(assessPhoneModel(f,device,context).status))
 // Prefer common Q4_K_M only among files whose current fit is better or equal; otherwise choose smallest.
 const fitted=viable.filter(f=>assessPhoneModel(f,device,context).status==="fits-estimate")
 const best=fitted.length?fitted:viable
 return best.find(f=>ggufQuantization(f.file)==="Q4_K_M")??best[0]??variants[0]
}
