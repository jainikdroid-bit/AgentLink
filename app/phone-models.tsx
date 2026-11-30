import {useEffect,useRef,useState} from "react"
import {router} from "expo-router"
import AsyncStorage from "@react-native-async-storage/async-storage"
import {Alert,Linking,ScrollView,Text,TextInput,TouchableOpacity,View} from "react-native"
import {useTranslation} from "react-i18next"
import {useTheme} from "../src/theme/useTheme"
import {modelCatalog,modelReadme,phoneStats,localProgress,cancelLocal,inspectLocalModel,downloadModel,removeModel,generateLocal,vaultRead,vaultWrite,vaultRemove,type LocalMessage,type BackendPreference,type PhoneStats,type LocalProgress,type LocalModelState} from "../src/lib/native-local-models"
import {localPreset,appendBenchmark,validBenchmark,BENCHMARK_PROMPT,type LocalBenchmark,type LocalPreset} from "../src/lib/local-benchmark"
import {screenModelFit} from "../src/lib/local-model-fit"
import {modelFiles,restoreModelLibrary,searchLocalModels,localModelKey,type HfFile} from "../src/lib/phone-models"

const LIBRARY_KEY="agentlink-local-model-library-v1"
const BENCH_KEY="agentlink-local-benchmarks-v1"
const LAST_MODEL_KEY="agentlink-local-last-model-v1"
const LOCAL_QUERY_KEY="agentlink-local-library-query-v1"
const HF_QUERY_KEY="agentlink-local-hf-query-v1"
export default function PhoneModels(){
 const p=useTheme(),{t,i18n}=useTranslation(),w=(key:string)=>t("workspace."+key)
 const tr=(ru:string,en:string)=>i18n.language?.startsWith("ru")?ru:en
 const [details,setDetails]=useState<{task:string;architecture:string;license:string;tags:string[];languages:string[];downloads:number|null;likes:number|null;revision:string;unsupported:number}|null>(null)
 const [readme,setReadme]=useState(""),[readmeError,setReadmeError]=useState(""),[showReadme,setShowReadme]=useState(false)
 const scroll=useRef<ScrollView>(null)
 const top=()=>scroll.current?.scrollTo({y:0,animated:false})
 const [query,setQuery]=useState("Qwen GGUF"),[repos,setRepos]=useState<string[]>([]),[files,setFiles]=useState<HfFile[]>([])
 const [repo,setRepo]=useState(""),[chosen,setChosen]=useState<HfFile|null>(null),[stats,setStats]=useState<PhoneStats|null>(null)
 const [chat,setChat]=useState<LocalMessage[]>([]),[chatReady,setChatReady]=useState(false)
 const [prompt,setPrompt]=useState(""),[answer,setAnswer]=useState(""),[status,setStatus]=useState("")
 const [backend,setBackend]=useState<BackendPreference>("auto"),[actualBackend,setActualBackend]=useState("")
 const [preset,setPreset]=useState<LocalPreset>("balanced"),[limit,setLimit]=useState(256)
 const [benchmarks,setBenchmarks]=useState<LocalBenchmark[]>([])
 useEffect(()=>{let alive=true;void AsyncStorage.getItem(BENCH_KEY).then(raw=>{if(raw&&alive){const data=JSON.parse(raw);if(Array.isArray(data))setBenchmarks(data.filter(validBenchmark).slice(0,50))}}).catch(()=>{});return()=>{alive=false}},[])
 const [context,setContext]=useState(2048),[threads,setThreads]=useState(4),[rate,setRate]=useState<{promptPerSecond:number|null;generationPerSecond:number|null}|null>(null)
 const [busy,setBusy]=useState(false),lock=useRef(false)
 const [library,setLibrary]=useState<HfFile[]>([])
 const [libraryReady,setLibraryReady]=useState(false),[libraryStates,setLibraryStates]=useState<Record<string,LocalModelState>>({})
 const [localQuery,setLocalQuery]=useState(""),[lastModel,setLastModel]=useState<string|null>(null)
 const [libraryError,setLibraryError]=useState("")
 const inspect=async(m:HfFile):Promise<LocalModelState>=>{try{return await inspectLocalModel(m)}catch{return "unknown"}}
 const inspectLibrary=async(items:HfFile[])=>{
  const result:Record<string,LocalModelState>={}
  for(const m of items)result[localModelKey(m)]=await inspect(m)
  return result
 }
 useEffect(()=>{let alive=true;void (async()=>{
  try{
   const values=Object.fromEntries(await AsyncStorage.multiGet([LIBRARY_KEY,LAST_MODEL_KEY,LOCAL_QUERY_KEY,HF_QUERY_KEY]))
   let models:HfFile[]=[]
   if(values[LIBRARY_KEY])models=restoreModelLibrary(JSON.parse(values[LIBRARY_KEY]!))
   if(!alive)return
   setLibrary(models)
   const last=values[LAST_MODEL_KEY]
   setLastModel(last&&/^[a-f0-9]{64}$/i.test(last)?last.toLowerCase():null)
   setLocalQuery((values[LOCAL_QUERY_KEY]||"").slice(0,200))
   if(values[HF_QUERY_KEY]!==null&&values[HF_QUERY_KEY]!==undefined)setQuery(values[HF_QUERY_KEY]!.slice(0,200))
   const states=await inspectLibrary(models)
   if(alive)setLibraryStates(states)
  }catch(e){if(alive)setLibraryError(String(e))}
  finally{if(alive)setLibraryReady(true)}
 })();return()=>{alive=false}},[])
 useEffect(()=>{if(!libraryReady)return;const timer=setTimeout(()=>void AsyncStorage.setItem(LOCAL_QUERY_KEY,localQuery).catch(e=>setLibraryError(String(e))),300);return()=>clearTimeout(timer)},[localQuery,libraryReady])
 const saveLibrary=async(items:HfFile[])=>{const unique=restoreModelLibrary(items);await AsyncStorage.setItem(LIBRARY_KEY,JSON.stringify(unique));setLibrary(unique)}
 const rememberLast=async(m:HfFile)=>{const key=localModelKey(m);setLastModel(key);try{await AsyncStorage.setItem(LAST_MODEL_KEY,key)}catch(e){setLibraryError(String(e))}}
 const updateState=(m:HfFile,state:LocalModelState)=>setLibraryStates(prev=>({...prev,[localModelKey(m)]:state}))
 const filteredLibrary=searchLocalModels(library,localQuery,lastModel)
 const downloaded=filteredLibrary.filter(m=>libraryStates[localModelKey(m)]==="installed")
 const remaining=filteredLibrary.filter(m=>libraryStates[localModelKey(m)]!=="installed")
 const lastInstalled=library.find(m=>localModelKey(m)===lastModel&&libraryStates[localModelKey(m)]==="installed")
 const [progress,setProgress]=useState<LocalProgress|null>(null),[installed,setInstalled]=useState(false)
 useEffect(()=>{let alive=true;void phoneStats().then(s=>{if(alive){setStats(s);setThreads(Math.max(1,Math.min(4,s.cores)))}}).catch(e=>{if(alive)setStatus(String(e))});return()=>{alive=false}},[])
 useEffect(()=>{let alive=true;setInstalled(false);if(chosen)void inspect(chosen).then(state=>{if(!alive)return;setInstalled(state==="installed");updateState(chosen,state);if(state==="installed")void rememberLast(chosen)});return()=>{alive=false}},[chosen])
 useEffect(()=>{if(!busy)return;const timer=setInterval(()=>void localProgress().then(setProgress).catch(()=>{}),500);return()=>{clearInterval(timer);setProgress(null)}},[busy])
 const vaultName=(m:HfFile)=>"local_"+m.sha256.toLowerCase()
 useEffect(()=>{let alive=true;setChatReady(false);setChat([]);setAnswer("");setRate(null);if(chosen)void vaultRead<{history:LocalMessage[];context:number;threads:number;limit:number;preset:LocalPreset;backend?:BackendPreference}>(vaultName(chosen)).then(data=>{if(!alive)return;if(data){const h=data.history;if(Array.isArray(h)&&h.length<=100&&h.length%2===0&&h.every((m,i)=>m&&m.role===(i%2===0?"user":"assistant")&&typeof m.content==="string"&&m.content.length<=32000))setChat(h);else throw Error("Invalid encrypted conversation");if(data.backend&&["auto","cpu","gpu","npu"].includes(data.backend))setBackend(data.backend);if([1024,2048,4096].includes(data.context))setContext(data.context);if(Number.isInteger(data.threads)&&data.threads>=1&&data.threads<=8)setThreads(data.threads);if([128,256,512].includes(data.limit))setLimit(data.limit);if(["eco","balanced","quality"].includes(data.preset))setPreset(data.preset)}setChatReady(true)}).catch(e=>{if(alive)setStatus(String(e))});return()=>{alive=false}},[chosen])
 const saveChat=async(model:HfFile,history:LocalMessage[])=>{await vaultWrite(vaultName(model),{history,context,threads,limit,preset,backend});setChat(history)}
 const run=async(fn:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setStatus("");try{await fn()}catch(e){setStatus(e instanceof Error?e.message:String(e))}finally{lock.current=false;setBusy(false)}}
 const fetchJson=modelCatalog
 const search=()=>{if(!libraryReady)return;void run(async()=>{await AsyncStorage.setItem(HF_QUERY_KEY,query.trim().slice(0,200)).catch(e=>setLibraryError(String(e)));const raw=await fetchJson("https://huggingface.co/api/models?filter=gguf&limit=20&sort=downloads&search="+encodeURIComponent(query.trim()));setRepos(Array.isArray(raw)?raw.filter(x=>!x.private&&!x.gated&&typeof x.id==="string").map(x=>x.id):[]);setFiles([]);setChosen(null)})}
 const browse=(name:string)=>{if(lock.current||!libraryReady)return;if(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(name))return
 setRepo(name);setFiles([]);setChosen(null);setDetails(null);setReadme("");setReadmeError("");setShowReadme(false);top()
 void run(async()=>{
  const data=await fetchJson("https://huggingface.co/api/models/"+name+"?blobs=true")
  if(!data||typeof data!=="object"||Array.isArray(data))throw Error(tr("Некорректный ответ Hugging Face","Invalid Hugging Face response"))
  const d=data as Record<string,unknown>,obj=(x:unknown)=>x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:{},card=obj(d.cardData),gguf=obj(d.gguf),config=obj(d.config)
  const str=(v:unknown)=>typeof v==="string"?v.slice(0,300):"",arr=(v:unknown)=>(Array.isArray(v)?v:[v]).filter((s):s is string=>typeof s==="string").slice(0,40).map(s=>s.slice(0,120)),num=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:null
  const variants=modelFiles(name,data),siblings=Array.isArray(d.siblings)?d.siblings:[],revision=str(d.sha)
  setFiles(variants)
  setDetails({task:str(d.pipeline_tag)||str(card.pipeline_tag),architecture:str(gguf.architecture)||str(config.model_type)||arr(config.architectures).join(", "),license:str(card.license)||arr(d.tags).find(s=>s.startsWith("license:"))?.slice(8)||"",tags:arr(d.tags),languages:arr(card.language),downloads:num(d.downloads),likes:num(d.likes),revision,unsupported:Math.max(0,siblings.filter(f=>/\.gguf$/i.test(str(obj(f).rfilename))).length-variants.length)})
  if(/^[a-f0-9]{40}$/i.test(revision)){try{setReadme(await modelReadme(name,revision))}catch(e){setReadmeError(e instanceof Error?e.message:String(e))}}
 })
 }
 const probe=()=>void run(async()=>{const data=await phoneStats();setStats(data);setThreads(Math.max(1,Math.min(4,data.cores)))})
 const extra=(m:HfFile)=>Math.max(512*1024**2,Math.ceil(m.bytes*.15))
 const fit=(m:HfFile,device=stats)=>device?screenModelFit({...device,freeStorageBytes:libraryStates[localModelKey(m)]==="installed"?Number.MAX_SAFE_INTEGER:device.freeStorageBytes,fileBytes:m.bytes,estimatedRuntimeExtraBytes:extra(m)}):null
 const gib=(n:number)=>(n/1024**3).toFixed(2)+" GiB"
 const nonChatTask=!!details?.task&&!["text-generation","conversational"].includes(details.task)
 const fitLabel=(m:HfFile,device=stats)=>{
  if(m.bytes>64*1024**3)return tr("Файл превышает лимит загрузчика 64 GiB","File exceeds the 64 GiB downloader limit")
  if(device&&!device.engine)return w("engineUnavailable")
  if(nonChatTask)return tr("Тип задачи не подтверждён для локального текстового чата","Task type not confirmed for local text chat")
  const f=fit(m,device)
  if(f?.reason==="storage")return tr("Недостаточно места в памяти устройства","Insufficient storage")
  if(f?.reason==="memory")return tr("Недостаточно доступной RAM для запуска","Insufficient available RAM for inference")
  return f?.status==="fits-estimate"?w("fitEstimate"):f?.status==="tight"?w("fitTight"):w("fitUnknown")
 }
 const fitColor=(m:HfFile)=>m.bytes>64*1024**3||stats&&!stats.engine||fit(m)?.status==="too-large"?p.red:nonChatTask||fit(m)?.status==="tight"?p.amber:p.muted
 const download=()=>{if(!chosen)return;const model=chosen;void run(async()=>{
  let device:PhoneStats|null=null
  try{device=await phoneStats();setStats(device)}catch{}
  const assessment=fit(model,device),warning=!device||!device.engine||nonChatTask||assessment?.status!=="fits-estimate"
  if(model.bytes>64*1024**3)throw Error(tr("Максимальный размер файла — 64 GiB","Maximum file size is 64 GiB"))
  Alert.alert(w("download"),model.repo+" / "+model.file+" · "+gib(model.bytes)+"\n"+fitLabel(model,device)+"\n"+(warning?tr("Модель может не запуститься на этом телефоне. Скачать всё равно?","The model may not run on this phone. Download anyway?"):w("downloadBody")),[{text:t("common.cancel"),style:"cancel"},{text:warning?tr("Всё равно скачать","Download anyway"):w("confirm"),onPress:()=>void run(async()=>{await saveLibrary([model,...library.filter(m=>localModelKey(m)!==localModelKey(model))]);try{await downloadModel(model);setInstalled(true);updateState(model,"installed");await rememberLast(model);setStatus(w("done"))}catch(e){updateState(model,await inspect(model));throw e}})}])
 })}
 const applyPreset=(mode:LocalPreset)=>{if(!stats)return;const values=localPreset(mode,stats.cores,stats.availableRamBytes);setPreset(mode);setContext(values.context);setThreads(values.threads);setLimit(values.limit)}
 const bench=()=>{if(!chosen||!stats)return;const model=chosen,device=stats;Alert.alert(w("phoneBenchmark"),w("phoneBenchmarkHelp"),[{text:t("common.cancel"),style:"cancel"},{text:w("confirm"),onPress:()=>void run(async()=>{const start=Date.now();const result=await generateLocal(model,BENCHMARK_PROMPT,context,threads,128,backend);if(result.cancelled){setStatus(w("cancelled"));return}const sample={model:model.file,hash:model.sha256,at:Date.now(),soc:device.soc,context,threads,promptPerSecond:result.promptPerSecond,generationPerSecond:result.generationPerSecond,elapsedMs:Date.now()-start};const history=appendBenchmark(benchmarks,sample);setBenchmarks(history);await AsyncStorage.setItem(BENCH_KEY,JSON.stringify(history));setStatus(w("done"))})}])}
 const generate=()=>{if(!chosen||!chatReady||!prompt.trim())return;const model=chosen,user:LocalMessage={role:"user",content:prompt.trim()};void run(async()=>{setAnswer("");setProgress(null);setRate(null)
 const encoder=new TextEncoder()
 const recent=chat.slice(-30)
 while(recent.length&&encoder.encode(recent.map(m=>m.content).join("")+user.content).length>30000)recent.splice(0,2)
 const result=await generateLocal(model,[...recent,user],context,threads,limit,backend)
 setAnswer(result.text);setRate(result);setActualBackend(result.backend+(result.fallback?" (fallback)":""))
 if(result.cancelled){setStatus(w("cancelled"));return}
 if(!result.text.trim())throw Error(w("failed"))
 let history:LocalMessage[]=[...chat,user,{role:"assistant",content:result.text}].slice(-100) as LocalMessage[]
 while(history.length>2&&encoder.encode(JSON.stringify(history)).length>700000)history=history.slice(2)
 await saveChat(model,history);setPrompt("");setAnswer("")
 })}
 const remove=()=>{if(!chosen)return;const model=chosen;Alert.alert(w("remove"),model.file,[{text:t("common.cancel"),style:"cancel"},{text:w("remove"),style:"destructive",onPress:()=>void run(async()=>{await removeModel(model);setInstalled(false);updateState(model,"missing");await saveLibrary(library.filter(m=>localModelKey(m)!==localModelKey(model)));if(lastModel===localModelKey(model)){setLastModel(null);await AsyncStorage.removeItem(LAST_MODEL_KEY)}setStatus(w("done"))})}])}
 const text={color:p.text,fontSize:14} as const,title={color:p.cyan,fontSize:17,fontWeight:"700"} as const,box={backgroundColor:p.surface,borderColor:p.border,borderWidth:1,padding:12,borderRadius:12,gap:8} as const,input={color:p.text,backgroundColor:p.surface2,borderColor:p.border,borderWidth:1,padding:10,borderRadius:8} as const
 const openLocal=(m:HfFile)=>{setRepo("");setDetails(null);setReadme("");setReadmeError("");setShowReadme(false);setChosen(m);setStatus("");top()}
 const modelStateLabel=(m:HfFile)=>{switch(libraryStates[localModelKey(m)]){case "installed":return tr("Скачана","Downloaded");case "partial":return tr("Незавершённая загрузка","Partial download");case "missing":return tr("Файл отсутствует","File missing");case "invalid":return tr("Файл повреждён или неполный","Invalid or incomplete file");default:return tr("Состояние не проверено","Status unverified")}}
 const btn=(label:string,fn:()=>void,disabled=false)=><TouchableOpacity key={label} disabled={busy||disabled} onPress={fn} style={{borderColor:p.border,borderWidth:1,padding:10,borderRadius:8,opacity:busy||disabled?0.5:1}}><Text style={{color:p.cyan,fontWeight:"600"}}>{label}</Text></TouchableOpacity>
 const libraryRow=(m:HfFile)=><TouchableOpacity key={localModelKey(m)} disabled={busy||!libraryReady} onPress={()=>openLocal(m)} style={{padding:10,borderWidth:1,borderRadius:8,borderColor:p.border}}><Text style={text}>{m.file}</Text><Text style={{color:p.muted}}>{m.repo} · {gib(m.bytes)}</Text><Text style={{color:libraryStates[localModelKey(m)]==="installed"?p.cyan:p.amber}}>{modelStateLabel(m)}{lastModel===localModelKey(m)?" · "+tr("Последняя выбранная","Last selected"):""}</Text></TouchableOpacity>
 return <ScrollView ref={scroll} style={{backgroundColor:p.bg,flex:1}} contentContainerStyle={{padding:14,gap:12}} keyboardShouldPersistTaps="handled">
  {(repo||chosen)?<View style={box}>{btn(tr("← Назад","← Back"),()=>{if(chosen&&repo){setChosen(null)}else{setRepo("");setChosen(null);setFiles([]);setDetails(null);setReadme("");setReadmeError("")}setStatus("");top()})}<Text selectable style={title}>{repo||chosen?.repo}</Text>{btn(tr("Открыть на Hugging Face","Open on Hugging Face"),()=>void Linking.openURL("https://huggingface.co/"+(repo||chosen?.repo)).catch(e=>setStatus(String(e))))}{busy?<View style={{gap:6}}><Text style={text}>{w("working")}{progress&&progress.total>0?" · "+Math.floor(progress.bytes/progress.total*100)+"% · "+gib(progress.bytes)+" / "+gib(progress.total):""}</Text><TouchableOpacity onPress={()=>void cancelLocal().catch(e=>setStatus(String(e)))}><Text style={{color:p.amber,padding:8}}>{t("common.cancel")}</Text></TouchableOpacity></View>:null}{status?<Text selectable style={{color:p.amber}}>{status}</Text>:null}{repo&&!details&&!busy?btn(tr("Повторить запрос","Retry"),()=>browse(repo)):null}
  {details&&<><Text style={text}>{tr("Назначение","Task")}: {details.task||"—"} · {tr("Архитектура","Architecture")}: {details.architecture||"—"}</Text><Text style={text}>{tr("Лицензия","License")}: {details.license||"—"} · {tr("Языки","Languages")}: {details.languages.join(", ")||"—"}</Text><Text style={text}>{tr("Скачивания","Downloads")}: {details.downloads??"—"} · ♥ {details.likes??"—"}</Text>{details.tags.length>0&&<Text selectable style={{color:p.muted}}>{tr("Функции и теги автора (не проверены локально)","Author capabilities and tags (not verified locally)")}: {details.tags.join(" · ")}</Text>}{readme?<><Text selectable style={text}>{tr("Описание с Hugging Face","Description from Hugging Face")}:{"\n"}{readme.replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/,"").trim().slice(0,700)}</Text>{btn((showReadme?"− ":"+ ")+tr("Полное описание (README)","Full description (README)"),()=>setShowReadme(v=>!v))}</>:null}{showReadme&&<Text selectable style={text}>{readme.slice(0,40000)}{readme.length>40000?"\n…":""}</Text>}{readmeError?<Text selectable style={{color:p.muted}}>{tr("README недоступен","README unavailable")}: {readmeError}</Text>:null}</>}
  {stats&&<Text style={text}>{tr("Доступная / общая RAM","Available / total RAM")} {gib(stats.availableRamBytes)} / {gib(stats.totalRamBytes)} · {tr("Свободное место","Free storage")} {gib(stats.freeStorageBytes)} · {stats.soc} · {stats.backends?.join(" / ")||"—"}</Text>}
  {btn(tr("Обновить данные устройства","Refresh device information"),probe)}</View>:<>
  <View style={box}><Text style={title}>{w("phoneModels")}</Text><Text style={text}>{w("phoneHelp")}</Text>{stats&&!stats.engine?<Text style={{color:p.red}}>{w("engineUnavailable")}</Text>:null}{btn(w("probePhone"),probe)}{stats&&<Text style={text}>RAM {gib(stats.availableRamBytes)} / {gib(stats.totalRamBytes)} · SSD {(stats.freeStorageBytes/1024**3).toFixed(1)} GiB · CPU {stats.cores}× · {stats.soc} · {stats.abi} · {w("thermal")}: {stats.thermal<0?"—":stats.thermal}</Text>}</View>
  <View style={box}><Text style={title}>{w("library")}</Text>
   <TextInput value={localQuery} onChangeText={setLocalQuery} editable={libraryReady&&!busy} maxLength={200} style={input} placeholder={tr("Поиск скачанных моделей","Search downloaded models")} placeholderTextColor={p.muted} autoCapitalize="none" autoCorrect={false}/>
   {!!localQuery&&btn(tr("Очистить поиск","Clear search"),()=>setLocalQuery(""))}
   {lastInstalled&&btn(tr("Продолжить с последней моделью","Continue with last model")+": "+lastInstalled.file,()=>openLocal(lastInstalled),!libraryReady)}
   {btn(tr("Проверить локальные файлы","Refresh local files"),()=>void run(async()=>{setLibraryStates(await inspectLibrary(library))}),!libraryReady)}
   {libraryError?<Text selectable style={{color:p.amber}}>{libraryError}</Text>:null}
   {!libraryReady?<Text style={text}>{w("working")}</Text>:<><Text style={text}>{tr("Скачано","Downloaded")}: {downloaded.length} / {library.filter(m=>libraryStates[localModelKey(m)]==="installed").length}</Text>
   {downloaded.map(libraryRow)}
   {!downloaded.length?<Text style={{color:p.muted}}>{localQuery?tr("Нет скачанных моделей по запросу","No downloaded models match"):w("libraryEmpty")}</Text>:null}
   {remaining.length>0&&<><Text style={title}>{tr("Незавершённые и отсутствующие","Incomplete and missing")}</Text>{remaining.map(libraryRow)}</>}
   </>}</View>
  <View style={box}><Text style={title}>Hugging Face · GGUF</Text><TextInput value={query} onChangeText={setQuery} editable={!busy&&libraryReady} maxLength={200} style={input} autoCapitalize="none" onSubmitEditing={search}/>{btn(w("search"),search,!libraryReady)}{status?<Text selectable style={{color:p.amber}}>{status}</Text>:null}{repos.map(name=>btn(name,()=>browse(name)))}{!busy&&!repos.length?<Text style={{color:p.muted}}>{tr("Результаты поиска появятся здесь","Search results appear here")}</Text>:null}</View></>}
  {repo&&!chosen&&details&&<View style={box}><Text style={title}>{tr("Варианты GGUF и совместимость","GGUF variants and compatibility")}</Text><Text style={{color:p.muted}}>{tr("Оценка предварительная: зависит от архитектуры, контекста и свободной RAM. Выберите файл.","Preliminary estimate: depends on architecture, context and available RAM. Select a file.")}</Text>{!files.length?<Text style={{color:p.amber}}>{tr("Нет поддерживаемых одиночных GGUF с размером и SHA-256. Модель может быть другого формата или разбита на части.","No supported single-file GGUF with size and SHA-256. The model may use another format or split files.")}</Text>:null}{details.unsupported>0?<Text style={{color:p.muted}}>{tr("Неподдерживаемые GGUF-файлы","Unsupported GGUF files")}: {details.unsupported}</Text>:null}{files.map(m=><TouchableOpacity key={m.file+":"+m.sha256} disabled={busy} onPress={()=>{setChosen(m);top()}} style={{padding:10,borderWidth:1,borderRadius:8,borderColor:p.border}}><Text style={text}>{m.file} · {gib(m.bytes)}</Text><Text style={{color:fitColor(m)}}>{fitLabel(m)}</Text><Text style={{color:p.muted}}>{tr("Оценка RAM","Estimated RAM")}: {gib(m.bytes+extra(m)+768*1024**2)}</Text></TouchableOpacity>)}</View>}
  {chosen&&<View style={box}><Text style={title}>{chosen.file} · {gib(chosen.bytes)}</Text><Text style={{color:fitColor(chosen)}}>{fitLabel(chosen)}</Text><Text style={text}>{tr("Оценка необходимой RAM","Estimated required RAM")}: {gib(chosen.bytes+extra(chosen)+768*1024**2)}</Text><Text style={{color:p.muted}}>{w("downloadBody")}</Text>{btn(installed?w("downloaded"):libraryStates[localModelKey(chosen)]==="partial"?tr("Продолжить скачивание","Resume download"):w("download"),download,installed||chosen.bytes>64*1024**3||!libraryReady)}{btn(w("remove"),remove)}<Text style={text}>{w("backend")}: {stats?.backends?.join(" · ")||"—"}</Text><View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>{(["auto","cpu","gpu","npu"] as const).map(b=>btn((backend===b?"✓ ":"")+b.toUpperCase(),()=>setBackend(b),b!=="auto"&&!stats?.backends?.includes(b)))}</View>{actualBackend?<Text style={text}>{w("actualBackend")}: {actualBackend}</Text>:null}<Text style={text}>{w("performancePreset")}</Text><View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>{(["eco","balanced","quality"] as const).map(mode=>btn((mode===preset?"✓ ":"")+w("preset_"+mode),()=>applyPreset(mode),!stats))}</View><Text style={text}>{w("context")}: {context}</Text><View style={{flexDirection:"row",gap:8}}>{[1024,2048,4096].map(n=>btn(String(n),()=>setContext(n)))}</View><Text style={text}>{w("threads")}: {threads}</Text><View style={{flexDirection:"row",gap:8}}>{[1,2,4,8].map(n=>btn(String(n),()=>setThreads(n)))}</View>{chat.length>0&&<View style={{gap:10}}>{chat.map((m,i)=><View key={i} style={{padding:9,backgroundColor:m.role==="user"?p.surface2:p.bg,borderRadius:8}}><Text style={{color:p.muted}}>{m.role==="user"?w("you"):chosen.file}</Text><Text selectable style={text}>{m.content}</Text></View>)}</View>}
   <Text style={{color:p.muted}}>{w("localHistoryHelp")}</Text>{btn(w("saveProfile"),()=>void run(()=>saveChat(chosen,chat)),!chatReady)}{btn(w("clearHistory"),()=>Alert.alert(w("clearHistory"),w("clearHistoryHelp"),[{text:t("common.cancel"),style:"cancel"},{text:w("confirm"),style:"destructive",onPress:()=>void run(async()=>{await vaultRemove(vaultName(chosen));setChat([]);setChatReady(true);setAnswer("")})}]),!chatReady)}
   <TextInput editable={!busy} multiline style={[input,{minHeight:100}]} value={prompt} onChangeText={setPrompt} placeholder={w("prompt")} placeholderTextColor={p.muted} maxLength={8000}/>{btn(w("generate"),generate,!prompt.trim()||!installed||!stats?.engine||!chatReady)}{btn(tr("Агент на телефоне · Termux / MCP","Phone agent · Termux / MCP"),()=>router.push({pathname:"/phone-agent",params:{hash:localModelKey(chosen)}}),!installed)}{btn(w("remoteControl"),()=>router.push({pathname:"/remote-control",params:{hash:chosen.sha256}}),!installed)}{btn(w("phoneBenchmark"),bench,!installed||!stats?.engine)}{(busy&&progress?.operation==="generate"?progress.text:answer)?<Text selectable style={text}>{busy&&progress?.operation==="generate"?progress.text:answer}</Text>:null}{rate&&<Text style={text}>Prompt {rate.promptPerSecond?.toFixed(1)??"—"} t/s · Generation {rate.generationPerSecond?.toFixed(1)??"—"} t/s</Text>}</View>}
  <View style={box}><Text style={title}>{w("benchmarkHistory")}</Text>{benchmarks.length===0?<Text style={text}>{w("noBenchmarks")}</Text>:benchmarks.slice(0,15).map((b,i)=><View key={b.hash+":"+b.at+":"+i} style={{borderBottomWidth:1,borderColor:p.border,paddingVertical:8}}><Text style={text}>{b.model}</Text><Text style={{color:p.muted}}>{new Date(b.at).toLocaleString()} · {b.soc} · {b.context} ctx · {b.threads} CPU</Text><Text style={text}>Prompt {b.promptPerSecond?.toFixed(1)??"—"} t/s · Generation {b.generationPerSecond?.toFixed(1)??"—"} t/s · {(b.elapsedMs/1000).toFixed(1)} s</Text></View>)}{benchmarks.length>0&&btn(w("clearBenchmarks"),()=>Alert.alert(w("clearBenchmarks"),"",[{text:t("common.cancel"),style:"cancel"},{text:w("confirm"),onPress:()=>void run(async()=>{await AsyncStorage.removeItem(BENCH_KEY);setBenchmarks([])})}]))}</View>
  {busy&&<View style={box}><Text style={text}>{w("working")}{progress&&progress.total>0? " · "+Math.floor(progress.bytes/progress.total*100)+"%":""}</Text><TouchableOpacity onPress={()=>void cancelLocal().catch(e=>setStatus(String(e)))}><Text style={{color:p.amber,padding:10}}>{t("common.cancel")}</Text></TouchableOpacity></View>}{status?<Text selectable style={text}>{status}</Text>:null}
 </ScrollView>
}
