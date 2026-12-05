import {useEffect,useRef,useState} from "react"
import AsyncStorage from "@react-native-async-storage/async-storage"
import {Alert,Linking,ScrollView,Text,TextInput,TouchableOpacity,View} from "react-native"
import {useTranslation} from "react-i18next"
import PhoneCivitaiCatalog from "../src/components/PhoneCivitaiCatalog"
import {useTheme} from "../src/theme/useTheme"
import {phoneStats,localProgress,cancelLocal,installedModel,downloadModel,removeModel,generateLocal,generatePhoneChat,type PhoneStats,type LocalProgress} from "../src/lib/native-local-models"
import {localPreset,appendBenchmark,validBenchmark,BENCHMARK_PROMPT,type LocalBenchmark,type LocalPreset} from "../src/lib/local-benchmark"
import {MAX_PHONE_PROMPT_CHARS,phoneContext,recordPhoneTurn,type PhoneHistory} from "../src/lib/phone-chat"
import {assessPhoneModel,ggufQuantization,hubPopularity,mainGgufVariants,phoneCatalogue,pickPhoneVariant} from "../src/lib/phone-model-advisor"
import {modelFiles,validModel,type HfFile} from "../src/lib/phone-models"
import PhoneLocalAgent from "../src/components/PhoneLocalAgent"
import PhoneMcpSettings from "../src/components/PhoneMcpSettings"
import type {PhoneMcpBinding} from "../src/lib/phone-mcp"

const LIBRARY_KEY="agentlink-local-model-library-v1"
const BENCH_KEY="agentlink-local-benchmarks-v1"
export default function PhoneModels(){
 const p=useTheme(),{t,i18n}=useTranslation(),w=(key:string)=>t("workspace."+key)
 const [query,setQuery]=useState("Qwen GGUF"),[repos,setRepos]=useState<string[]>([]),[files,setFiles]=useState<HfFile[]>([])
 const [comparison,setComparison]=useState<Map<string,readonly HfFile[]|null>>(()=>new Map())
 const [popularity,setPopularity]=useState<Map<string,ReturnType<typeof hubPopularity>>>(()=>new Map())
 const [sort,setSort]=useState<"fit"|"likes"|"downloads">("fit")
 const [repo,setRepo]=useState(""),[chosen,setChosen]=useState<HfFile|null>(null),[stats,setStats]=useState<PhoneStats|null>(null)
 const [prompt,setPrompt]=useState(""),[status,setStatus]=useState("")
 const [mcpBinding,setMcpBinding]=useState<PhoneMcpBinding|null>(null)
 const [histories,setHistories]=useState<PhoneHistory>(()=>new Map())
 const [chatBusy,setChatBusy]=useState(false)
 const chatRunning=useRef(false)
 useEffect(()=>()=>{if(chatRunning.current)void cancelLocal().catch(()=>{})},[])
 const russian=(i18n.resolvedLanguage??i18n.language).startsWith("ru")
 const chat=russian?{hint:"Офлайн-чат. История хранится отдельно для каждой модели, пока открыт этот экран. В запрос попадут только недавние реплики, которые помещаются в контекст модели.",send:"Отправить",reset:"Очистить чат",user:"Ты",assistant:"Модель",empty:"Модель не вернула текст.",trimmed:"Часть ранних реплик не поместилась в запрос."}:{hint:"Offline chat. Each model keeps its own history while this screen is open. Only recent turns that fit the model context are sent to the model.",send:"Send",reset:"Clear chat",user:"You",assistant:"Model",empty:"The model returned no text.",trimmed:"Some earlier turns did not fit in the request."}
 const turns=(chosen?histories.get(chosen.sha256):null)??[]
 const clearChat=()=>{if(!chosen)return;const hash=chosen.sha256;setHistories(old=>{const next=new Map(old);next.delete(hash);return next});setRate(null);setStatus("")}
 const [preset,setPreset]=useState<LocalPreset>("balanced"),[limit,setLimit]=useState(256)
 const [benchmarks,setBenchmarks]=useState<LocalBenchmark[]>([])
 useEffect(()=>{let alive=true;void AsyncStorage.getItem(BENCH_KEY).then(raw=>{if(raw&&alive){const data=JSON.parse(raw);if(Array.isArray(data))setBenchmarks(data.filter(validBenchmark).slice(0,50))}}).catch(()=>{});return()=>{alive=false}},[])
 const [context,setContext]=useState(2048),[threads,setThreads]=useState(4),[rate,setRate]=useState<{promptPerSecond:number|null;generationPerSecond:number|null}|null>(null)
 const [busy,setBusy]=useState(false),lock=useRef(false)
 const [library,setLibrary]=useState<HfFile[]>([])
 useEffect(()=>{let alive=true;void AsyncStorage.getItem(LIBRARY_KEY).then(raw=>{if(!raw||!alive)return;const v=JSON.parse(raw);if(Array.isArray(v))setLibrary(v.filter(validModel))}).catch(()=>{});return()=>{alive=false}},[])
 const saveLibrary=async(items:HfFile[])=>{setLibrary(items);await AsyncStorage.setItem(LIBRARY_KEY,JSON.stringify(items))}
 const [progress,setProgress]=useState<LocalProgress|null>(null),[installed,setInstalled]=useState(false)
 useEffect(()=>{let alive=true;void phoneStats().then(s=>{if(alive){setStats(s);setThreads(Math.max(1,Math.min(4,s.cores)))}}).catch(e=>{if(alive)setStatus(String(e))});return()=>{alive=false}},[])
 useEffect(()=>{let alive=true;setInstalled(false);if(chosen)void installedModel(chosen).then(v=>{if(alive)setInstalled(v)}).catch(()=>{});return()=>{alive=false}},[chosen])
 useEffect(()=>{if(!busy)return;const timer=setInterval(()=>void localProgress().then(setProgress).catch(()=>{}),500);return()=>{clearInterval(timer);setProgress(null)}},[busy])
 const run=async(fn:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setStatus("");try{await fn()}catch(e){setStatus(e instanceof Error?e.message:String(e))}finally{lock.current=false;setBusy(false)}}
 const fetchJson=async(url:string)=>{const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);try{const r=await fetch(url,{signal:controller.signal});if(!r.ok)throw Error("HTTP "+r.status);return await r.json()}finally{clearTimeout(timer)}}
 const search=()=>void run(async()=>{const raw=await fetchJson("https://huggingface.co/api/models?filter=gguf&limit=20&sort=downloads&search="+encodeURIComponent(query.trim()));setRepos(Array.isArray(raw)?raw.filter(x=>!x.private&&!x.gated&&typeof x.id==="string").map(x=>x.id):[]);setFiles([]);setChosen(null)})
 const browse=(name:string)=>void run(async()=>{if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name))throw Error(w("failed"));const data=await fetchJson("https://huggingface.co/api/models/"+name+"?blobs=true");setRepo(name);setFiles(mainGgufVariants(modelFiles(name,data)));setChosen(null)})
 const probe=()=>void run(async()=>{const data=await phoneStats();setStats(data);setThreads(Math.max(1,Math.min(4,data.cores)))})
 const advisor=russian?{
  title:"Сравнение моделей",refresh:"Проверить файлы и память",choose:"Выбрать файл",source:"Описание автора",
  compact:"Компактная модель",chat:"Для переписки",agent:"Для экспериментов с агентами",uncensored:"Меньше встроенных ограничений",
  tool:"Вызов инструментов описан автором. Работа зависит от движка и разрешений.",style:"Так описывает модель автор. Это не оценка качества и не гарантия ответов.",
  fit:"По памяти подходит",tight:"Мало запаса ОЗУ",ram:"Не хватает ОЗУ",disk:"Не хватает места",hot:"Телефон перегрет",engine:"Движок недоступен",unknown:"Нет оценки",
  noFiles:"Нет совместимых файлов с контрольной суммой",fetchFailed:"Не удалось проверить файлы",
  help:"Оценка по доступной памяти и размеру файла, а не рейтинг качества. Совместимость и скорость проверяются после загрузки.",
 }:{
  title:"Compare models",refresh:"Check files and memory",choose:"Select file",source:"Publisher’s model card",
  compact:"Compact model",chat:"For conversation",agent:"For agent experiments",uncensored:"Fewer built-in restrictions",
  tool:"Tool calling is documented by the publisher. Actual tool use depends on the runtime and permissions.",style:"The publisher describes this behavior. It is not a quality score or a guarantee of how the model responds.",
  fit:"Likely fits in memory",tight:"Low RAM headroom",ram:"Not enough RAM",disk:"Not enough storage",hot:"Phone is too hot",engine:"Engine unavailable",unknown:"No estimate",
  noFiles:"No compatible files with checksums",fetchFailed:"Could not check files",
  help:"Estimates use current free memory and file size, not model quality. Compatibility and speed must be verified after download.",
 }
 const fitLabel=(file:HfFile,alreadyInstalled=false)=>{
  const fit=assessPhoneModel(file,stats,context,alreadyInstalled)
  return fit.status==="fits-estimate"?advisor.fit:fit.status==="tight"?advisor.tight:
   fit.reason==="storage"?advisor.disk:fit.reason==="memory"?advisor.ram:fit.reason==="thermal"?advisor.hot:fit.reason==="engine"?advisor.engine:advisor.unknown
 }
 const comparisonRefresh=()=>void run(async()=>{
  const results=await Promise.all(phoneCatalogue.map(async entry=>{
   try{
    const raw=await fetchJson("https://huggingface.co/api/models/"+entry.id+"?blobs=true")
    return {id:entry.id,files:mainGgufVariants(modelFiles(entry.id,raw)),pop:hubPopularity(raw)}
   }catch{return {id:entry.id,files:null,pop:hubPopularity(null)}}
  }))
  setComparison(new Map(results.map(item=>[item.id,item.files])))
  setPopularity(new Map(results.map(item=>[item.id,item.pop])))
  const latest=await phoneStats().catch(()=>null)
  if(latest)setStats(latest)
 })
 const pickVariant=(file:HfFile,variants:readonly HfFile[])=>{
  setChosen(file);setRepo(file.repo);setFiles([...variants]);setRate(null);setStatus("")
 }
 const fitOrder=(id:string)=>{
  const file=pickPhoneVariant(comparison.get(id)??[],stats,context)
  if(!file)return 4
  const result=assessPhoneModel(file,stats,context).status
  return result==="fits-estimate"?0:result==="tight"?1:result==="unknown"?2:3
 }
 const sortedCatalogue=[...phoneCatalogue].sort((a,b)=>sort==="fit"?fitOrder(a.id)-fitOrder(b.id):
  (popularity.get(b.id)?.[sort]??-1)-(popularity.get(a.id)?.[sort]??-1))
 const download=()=>{if(!chosen)return;const model=chosen;Alert.alert(w("download"),model.repo+" / "+model.file+" · "+(model.bytes/1024**3).toFixed(2)+" GiB\n"+w("downloadBody"),[{text:t("common.cancel"),style:"cancel"},{text:w("confirm"),onPress:()=>void run(async()=>{await saveLibrary([model,...library.filter(m=>m.sha256!==model.sha256)]);await downloadModel(model);setInstalled(true);setStatus(w("done"))})}])}
 const applyPreset=(mode:LocalPreset)=>{if(!stats)return;const values=localPreset(mode,stats.cores,stats.availableRamBytes);setPreset(mode);setContext(values.context);setThreads(values.threads);setLimit(values.limit)}
 const bench=()=>{if(!chosen||!stats)return;const model=chosen,device=stats;Alert.alert(w("phoneBenchmark"),w("phoneBenchmarkHelp"),[{text:t("common.cancel"),style:"cancel"},{text:w("confirm"),onPress:()=>void run(async()=>{const start=Date.now();const result=await generateLocal(model,BENCHMARK_PROMPT,context,threads,128);if(result.cancelled){setStatus(w("cancelled"));return}const sample={model:model.file,hash:model.sha256,at:Date.now(),soc:device.soc,context,threads,promptPerSecond:result.promptPerSecond,generationPerSecond:result.generationPerSecond,elapsedMs:Date.now()-start};const history=appendBenchmark(benchmarks,sample);setBenchmarks(history);await AsyncStorage.setItem(BENCH_KEY,JSON.stringify(history));setStatus(w("done"))})}])}
 const generate=()=>{
  if(!chosen||lock.current)return
  const model=chosen,user=prompt.trim()
  void run(async()=>{
   chatRunning.current=true;setChatBusy(true);setProgress(null);setRate(null)
   try{
    const result=await generatePhoneChat(model,phoneContext(turns,user),context,threads,limit)
    if(result.cancelled){setStatus(w("cancelled"));return}
    if(!result.text.trim()){setStatus(chat.empty);return}
    setHistories(old=>recordPhoneTurn(old,model.sha256,user,result.text))
    setPrompt("")
    setRate(result)
    if(result.historyPairsUsed!==null&&result.historyPairsUsed<turns.length)setStatus(chat.trimmed)
   }catch(error){
    if((error as {code?:string})?.code==="cancelled"){setStatus(w("cancelled"));return}
    throw error
   }finally{chatRunning.current=false;setChatBusy(false)}
  })
 }
 const remove=()=>{if(!chosen)return;const model=chosen;Alert.alert(w("remove"),model.file,[{text:t("common.cancel"),style:"cancel"},{text:w("remove"),style:"destructive",onPress:()=>void run(async()=>{await removeModel(model);setInstalled(false);setHistories(old=>{const next=new Map(old);next.delete(model.sha256);return next});setRate(null);await saveLibrary(library.filter(m=>m.sha256!==model.sha256));setStatus(w("done"))})}])}
 const text={color:p.text,fontSize:14} as const,title={color:p.cyan,fontSize:17,fontWeight:"700"} as const,box={backgroundColor:p.surface,borderColor:p.border,borderWidth:1,padding:12,borderRadius:12,gap:8} as const,input={color:p.text,backgroundColor:p.surface2,borderColor:p.border,borderWidth:1,padding:10,borderRadius:8} as const
 const btn=(label:string,fn:()=>void,disabled=false)=><TouchableOpacity key={label} disabled={busy||disabled} onPress={fn} style={{borderColor:p.border,borderWidth:1,padding:10,borderRadius:8,opacity:busy||disabled?0.5:1}}><Text style={{color:p.cyan,fontWeight:"600"}}>{label}</Text></TouchableOpacity>
 return <ScrollView style={{backgroundColor:p.bg,flex:1}} contentContainerStyle={{padding:14,gap:12}} keyboardShouldPersistTaps="handled">
  <View style={box}><Text style={title}>{w("phoneModels")}</Text><Text style={text}>{w("phoneHelp")}</Text>{stats&&!stats.engine?<Text style={{color:p.red}}>{w("engineUnavailable")}</Text>:null}{btn(w("probePhone"),probe)}{stats&&<Text style={text}>RAM {(stats.availableRamBytes/1024**3).toFixed(1)} GiB · SSD {(stats.freeStorageBytes/1024**3).toFixed(1)} GiB · CPU {stats.cores}× · {stats.soc} · {stats.abi} · {w("thermal")}: {stats.thermal<0?"—":stats.thermal}</Text>}</View>
  <View style={box}><Text style={title}>{w("library")}</Text>{library.length===0?<Text style={text}>{w("libraryEmpty")}</Text>:library.map(m=>btn(m.file,()=>{setChosen(m);setRate(null);setStatus("")}))}</View>
  <View style={box}>
   <Text style={title}>{advisor.title}</Text>
   <Text style={{color:p.muted}}>{advisor.help}</Text>
   {btn(advisor.refresh,comparisonRefresh)}
   <View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>
    {(["fit","likes","downloads"] as const).map(method=>btn(
     (sort===method?"✓ ":"")+(russian?{fit:"По железу",likes:"По отметкам «Нравится»",downloads:"По загрузкам"}:{fit:"By device fit",likes:"By likes",downloads:"By downloads"})[method],
     ()=>setSort(method),method!=="fit"&&!popularity.size))}
   </View>
   {sortedCatalogue.map(entry=>{
    const candidates=comparison.get(entry.id)
    const pick=candidates?pickPhoneVariant(candidates,stats,context):undefined
    const pop=popularity.get(entry.id)
    return <View key={entry.id} style={{borderTopWidth:1,borderColor:p.border,paddingVertical:8,gap:5}}>
     <Text style={title}>{entry.name}</Text>
     <Text style={text}>{advisor[entry.category]}</Text>
     <Text style={{color:p.muted}}>{russian?"Лицензия":"License"}: {entry.license}</Text>
     {pop&&(pop.likes!==null||pop.downloads!==null)?<Text style={{color:p.muted}}>
      Hugging Face: {pop.likes?.toLocaleString()??"—"} {russian?"отметок «Нравится»":"likes"} · {pop.downloads?.toLocaleString()??"—"} {russian?"загрузок":"downloads"}
     </Text>:null}
     {entry.tools==="documented"&&<Text style={{color:p.muted}}>{advisor.tool}</Text>}
     {entry.filterStyle==="publisher-uncensored"&&<Text style={{color:p.muted}}>{advisor.style}</Text>}
     <TouchableOpacity disabled={busy} onPress={()=>void Linking.openURL(entry.source).catch(()=>{})}>
      <Text style={{color:p.cyan}}>{advisor.source}</Text>
     </TouchableOpacity>
     {pick?<><Text style={text}>{ggufQuantization(pick.file)??pick.file} · {(pick.bytes/1024**3).toFixed(2)} GiB · {fitLabel(pick)}</Text>
      {btn(advisor.choose,()=>pickVariant(pick,candidates??[]))}</>:candidates===null?<Text style={{color:p.muted}}>{advisor.fetchFailed}</Text>:
      candidates?<Text style={{color:p.muted}}>{advisor.noFiles}</Text>:null}
    </View>
   })}
  </View>
  <View style={box}><Text style={title}>Hugging Face · GGUF</Text><TextInput value={query} onChangeText={setQuery} editable={!busy} style={input} autoCapitalize="none"/>{btn(w("search"),search)}{repos.map(name=>btn(name,()=>browse(name)))}{repo?<Text style={text}>{repo}</Text>:null}{files.map(m=><TouchableOpacity key={m.sha256} disabled={busy} onPress={()=>{setChosen(m);setRate(null);setStatus("")}} style={{padding:10,borderWidth:1,borderRadius:8,borderColor:chosen?.sha256===m.sha256?p.cyan:p.border}}><Text style={text}>{m.file} · {(m.bytes/1024**3).toFixed(2)} GiB</Text><Text style={{color:p.muted}}>{fitLabel(m)}</Text></TouchableOpacity>)}</View>
  <PhoneCivitaiCatalog />
  {chosen&&<View style={box}><Text style={title}>{chosen.file}</Text><Text style={{color:p.muted}}>{w("downloadBody")}</Text><Text style={text}>{fitLabel(chosen,installed)}</Text>{btn(installed?w("downloaded"):w("download"),download,installed)}{btn(w("remove"),remove)}<Text style={text}>{w("performancePreset")}</Text><View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>{(["eco","balanced","quality"] as const).map(mode=>btn((mode===preset?"✓ ":"")+w("preset_"+mode),()=>applyPreset(mode),!stats))}</View><Text style={text}>{w("context")}: {context}</Text><View style={{flexDirection:"row",gap:8}}>{[1024,2048,4096].map(n=>btn(String(n),()=>setContext(n)))}</View><Text style={text}>{w("threads")}: {threads}</Text><View style={{flexDirection:"row",gap:8}}>{[1,2,4,8].map(n=>btn(String(n),()=>setThreads(n)))}</View> <Text style={{color:p.muted}}>{chat.hint}</Text>
 {turns.length>0&&btn(chat.reset,()=>Alert.alert(chat.reset,"",[{text:t("common.cancel"),style:"cancel"},{text:chat.reset,style:"destructive",onPress:clearChat}]))}
 {turns.map((turn,index)=><View key={index} style={{borderTopWidth:1,borderColor:p.border,paddingVertical:8,gap:4}}>
  <Text style={title}>{chat.user}</Text><Text selectable style={text}>{turn.user}</Text>
  <Text style={title}>{chat.assistant}</Text><Text selectable style={text}>{turn.assistant}</Text>
 </View>)}
 {chatBusy&&progress?.operation==="generate"&&progress.text?<View>
  <Text style={title}>{chat.assistant}</Text><Text selectable style={text}>{progress.text}</Text>
 </View>:null}
 <TextInput editable={!busy} multiline style={[input,{minHeight:100}]} value={prompt} onChangeText={setPrompt} placeholder={w("prompt")} placeholderTextColor={p.muted} maxLength={MAX_PHONE_PROMPT_CHARS}/>
 {btn(chat.send,generate,!prompt.trim()||!installed||!stats?.engine)}
 {btn(w("phoneBenchmark"),bench,!installed||!stats?.engine)}{rate&&<Text style={text}>Prompt {rate.promptPerSecond?.toFixed(1)??"—"} t/s · Generation {rate.generationPerSecond?.toFixed(1)??"—"} t/s</Text>}
 {installed&&stats?.engine&&<PhoneLocalAgent model={chosen} context={context} threads={threads} busy={busy} runLocked={run} mcpBinding={mcpBinding}/>}</View>}
 <View style={box}><PhoneMcpSettings disabled={busy} onBinding={setMcpBinding}/></View>
  <View style={box}><Text style={title}>{w("benchmarkHistory")}</Text>{benchmarks.length===0?<Text style={text}>{w("noBenchmarks")}</Text>:benchmarks.slice(0,15).map((b,i)=><View key={b.hash+":"+b.at+":"+i} style={{borderBottomWidth:1,borderColor:p.border,paddingVertical:8}}><Text style={text}>{b.model}</Text><Text style={{color:p.muted}}>{new Date(b.at).toLocaleString()} · {b.soc} · {b.context} ctx · {b.threads} CPU</Text><Text style={text}>Prompt {b.promptPerSecond?.toFixed(1)??"—"} t/s · Generation {b.generationPerSecond?.toFixed(1)??"—"} t/s · {(b.elapsedMs/1000).toFixed(1)} s</Text></View>)}{benchmarks.length>0&&btn(w("clearBenchmarks"),()=>Alert.alert(w("clearBenchmarks"),"",[{text:t("common.cancel"),style:"cancel"},{text:w("confirm"),onPress:()=>void run(async()=>{await AsyncStorage.removeItem(BENCH_KEY);setBenchmarks([])})}]))}</View>
  {busy&&<View style={box}><Text style={text}>{w("working")}{progress&&progress.total>0? " · "+Math.floor(progress.bytes/progress.total*100)+"%":""}</Text><TouchableOpacity onPress={()=>void cancelLocal().catch(()=>{})}><Text style={{color:p.amber,padding:10}}>{t("common.cancel")}</Text></TouchableOpacity></View>}{status?<Text selectable style={text}>{status}</Text>:null}
 </ScrollView>
}
