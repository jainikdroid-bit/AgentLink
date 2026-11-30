import {useEffect,useRef,useState} from "react"
import {Alert,ScrollView,Text,TextInput,TouchableOpacity,View,Switch} from "react-native"
import {router,useLocalSearchParams} from "expo-router"
import {useTranslation} from "react-i18next"
import AsyncStorage from "@react-native-async-storage/async-storage"
import * as Crypto from "expo-crypto"
import {useTheme} from "../src/theme/useTheme"
import {restoreModelLibrary,localModelKey,type HfFile} from "../src/lib/phone-models"
import {inspectLocalModel,generateLocal,cancelLocal,vaultRead,vaultWrite} from "../src/lib/native-local-models"
import {termuxState,runInTermux,type TermuxState} from "../src/lib/termux"
import {httpsEndpoint,connectorValid,parsePhoneProposal,phoneAgentPrompt,type PhoneConnector,type PhoneTool,type PhoneCloud,type PhoneProposal} from "../src/lib/phone-agent-pure"
import {explainMcpError} from "../src/lib/mcp-diagnostics"
import {mcpOAuthToken,clearMcpOAuth} from "../src/lib/mcp-oauth"
import {TermuxMcpClient} from "../src/lib/termux-mcp"
import {validStdioArgv,FILESYSTEM_INSTALL,FILESYSTEM_ARGV} from "../src/lib/termux-mcp-pure"
import {PhoneMcpClient,cloudPhoneGenerate} from "../src/lib/phone-agent-network"

const KEY="phone_agent_config_v1"
const LIBRARY="agentlink-local-model-library-v1"
const EMPTY_CLOUD:PhoneCloud={url:"https://api.openai.com/v1/chat/completions",model:"",token:""}
type Config={connectors:PhoneConnector[];cloud:PhoneCloud;mode:"local"|"cloud";hash:string}
const EMPTY:Config={connectors:[],cloud:EMPTY_CLOUD,mode:"local",hash:""}
function readConfig(raw:unknown):Config{
 const v=raw as Partial<Config>|null
 if(!v||typeof v!=="object")return EMPTY
 const c=v.cloud
 const cloud=c&&typeof c.url==="string"&&typeof c.model==="string"&&typeof c.token==="string"?{url:c.url.slice(0,2048),model:c.model.slice(0,200),token:c.token.slice(0,4096)}:EMPTY_CLOUD
 return {connectors:Array.isArray(v.connectors)?v.connectors.filter(connectorValid).slice(0,12):[],cloud,mode:v.mode==="cloud"?"cloud":"local",hash:typeof v.hash==="string"?v.hash:""}
}
export default function PhoneAgent(){
 const p=useTheme(),{i18n,t}=useTranslation(),tr=(ru:string,en:string)=>i18n.language.startsWith("ru")?ru:en
 const params=useLocalSearchParams<{hash?:string;mcpName?:string;mcpUrl?:string;stdio?:string}>()
 const [config,setConfig]=useState<Config>(EMPTY),[cloudDraft,setCloudDraft]=useState<PhoneCloud>(EMPTY_CLOUD)
 const [models,setModels]=useState<HfFile[]>([]),[ready,setReady]=useState(false),[busy,setBusy]=useState(false),[status,setStatus]=useState("")
 const [termux,setTermux]=useState<TermuxState>("unavailable"),[termuxEnabled,setTermuxEnabled]=useState(false)
 const [catalog,setCatalog]=useState<Record<string,PhoneTool[]>>({}),[errors,setErrors]=useState<Record<string,string>>({})
 const clients=useRef(new Map<string,PhoneMcpClient|TermuxMcpClient>()),lock=useRef(false),alive=useRef(true)
 const [task,setTask]=useState(""),[results,setResults]=useState<string[]>([]),[proposal,setProposal]=useState<PhoneProposal|null>(null),[answer,setAnswer]=useState("")
 const [editId,setEditId]=useState(""),[name,setName]=useState(""),[url,setUrl]=useState(""),[token,setToken]=useState(""),[protocol,setProtocol]=useState<PhoneConnector["protocol"]>("2025-06-18")
 const oauthTokens=useRef(new Map<string,string>())
 const [transport,setTransport]=useState<"http"|"stdio">("http"),[argvText,setArgvText]=useState("")
 const model=models.find(m=>localModelKey(m)===config.hash)
 const invalidate=()=>{setProposal(null);setResults([]);setAnswer("")}
 useEffect(()=>{alive.current=true;void (async()=>{
  try{
   const saved=readConfig(await vaultRead<Config>(KEY))
   const raw=await AsyncStorage.getItem(LIBRARY)
   const all=restoreModelLibrary(raw?JSON.parse(raw):[]),installed:HfFile[]=[]
   for(const m of all)if(await inspectLocalModel(m).catch(()=> "unknown")==="installed")installed.push(m)
   if(!alive.current)return
   const hash=params.hash&&installed.some(m=>localModelKey(m)===params.hash)?params.hash:saved.hash
   setModels(installed);setConfig({...saved,hash:installed.some(m=>localModelKey(m)===hash)?hash:installed[0]?localModelKey(installed[0]):"",mode:params.hash?"local":saved.mode});setCloudDraft(saved.cloud);setTermux(await termuxState().catch(():TermuxState=> "unavailable"));setReady(true)
   if(typeof params.mcpName==="string"&&typeof params.mcpUrl==="string"){setName(params.mcpName.slice(0,80));setUrl(params.mcpUrl.slice(0,2048));setToken("");setEditId("");setTransport("http")}
   if(params.stdio==="filesystem"){setName("Filesystem");setTransport("stdio");setArgvText(JSON.stringify(FILESYSTEM_ARGV));setEditId("")}
  }catch(e){if(alive.current)setStatus(String(e))}
 })();return()=>{alive.current=false;void cancelLocal().catch(()=>{})}},[params.hash,params.mcpName,params.mcpUrl,params.stdio])
 const run=async(fn:()=>Promise<void>)=>{if(lock.current||!ready)return;lock.current=true;setBusy(true);setStatus("");try{await fn()}catch(e){if(alive.current)setStatus(e instanceof Error?e.message:String(e))}finally{lock.current=false;if(alive.current)setBusy(false)}}
 const persist=async(next:Config)=>{await vaultWrite(KEY,next);if(alive.current)setConfig(next)}
 const changeConfig=(next:Config)=>void run(async()=>{await persist(next);invalidate()})
 const resetConnectorForm=()=>{setEditId("");setName("");setUrl("");setToken("");setProtocol("2025-06-18");setTransport("http");setArgvText("")}
 const saveConnector=()=>void run(async()=>{
  const existing=config.connectors.find(c=>c.id===editId)
  const argv:unknown=transport==="stdio"?JSON.parse(argvText):undefined
  if(transport==="stdio"&&!validStdioArgv(argv))throw Error("Expected JSON argv array, e.g. [\"python\",\"server.py\"]")
  const c:PhoneConnector={id:existing?.id||Crypto.randomUUID(),name:name.trim(),url:transport==="stdio"?"":httpsEndpoint(url),token:transport==="stdio"?"":token.trim(),enabled:false,protocol:transport==="stdio"?"2025-06-18":protocol,...(validStdioArgv(argv)?{argv}:{})}
  if(!connectorValid(c)||!existing&&config.connectors.length>=12)throw Error(tr("Проверьте имя, URL и токен. Максимум 12 коннекторов.","Check name, URL and token. Maximum 12 connectors."))
  if(existing){await clearMcpOAuth(existing.id);oauthTokens.current.delete(existing.id)}
  await persist({...config,connectors:[...config.connectors.filter(x=>x.id!==c.id),c]})
  clients.current.delete(c.id);setCatalog(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==c.id)));setErrors(old=>({...old,[c.id]:""}));invalidate();resetConnectorForm()
 })
 const refreshConnector=async(c:PhoneConnector)=>{
  if(!c.enabled)throw Error(tr("Сначала включите коннектор.","Enable connector first."))
  try{if(c.argv){const approved=await new Promise<boolean>(resolve=>Alert.alert(tr("Запустить локальный MCP?","Launch local MCP?"),JSON.stringify(c.argv)+"\n"+tr("Процесс получает права Termux. Используйте только доверенное ПО.","Process has Termux permissions. Use only trusted software."),[{text:t("common.cancel"),style:"cancel",onPress:()=>resolve(false)},{text:t("common.ok"),onPress:()=>resolve(true)}],{cancelable:true,onDismiss:()=>resolve(false)}));if(!approved)return}
  const oauthToken=!c.argv?await mcpOAuthToken(c.id,c.url):null
  if(oauthToken)oauthTokens.current.set(c.id,oauthToken);else oauthTokens.current.delete(c.id)
  const client=c.argv?new TermuxMcpClient(c.argv):new PhoneMcpClient({...c,token:oauthToken||c.token}),tools=await client.listTools();clients.current.set(c.id,client);setCatalog(old=>({...old,[c.id]:tools}));setErrors(old=>({...old,[c.id]:""}))}
  catch(e){clients.current.delete(c.id);setCatalog(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==c.id)));setErrors(old=>({...old,[c.id]:e instanceof Error?e.message:String(e)}))}
 }
 const toggleConnector=(c:PhoneConnector,on:boolean)=>void run(async()=>{
  const next={...c,enabled:on}
  await persist({...config,connectors:config.connectors.map(x=>x.id===c.id?next:x)})
  clients.current.delete(c.id);setCatalog(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==c.id)));invalidate()
  if(on)await refreshConnector(next)
 })
 const selectEdit=(c:PhoneConnector)=>{setEditId(c.id);setName(c.name);setUrl(c.url);setToken(c.token);setProtocol(c.protocol);setTransport(c.argv?"stdio":"http");setArgvText(c.argv?JSON.stringify(c.argv):"")}
 const installFilesystem=()=>Alert.alert(tr("Установить Filesystem MCP в Termux?","Install Filesystem MCP in Termux?"),FILESYSTEM_INSTALL+"\n"+tr("Требуются Python, Node.js 24+ и npm. Будет скачан сторонний npm-пакет.","Requires Python, Node.js 24+ and npm. Downloads a third-party npm package."),[{text:t("common.cancel"),style:"cancel"},{text:t("common.ok"),onPress:()=>void run(async()=>{if(await termuxState()!=="ready")throw Error("Termux not authorized");const r=await runInTermux(FILESYSTEM_INSTALL,"","240");if(r.error||r.exitCode!==0)throw Error(r.error||r.stderr||"Install failed; check Python, Node.js 24+ and npm");setName("Filesystem");setTransport("stdio");setArgvText(JSON.stringify(FILESYSTEM_ARGV));setEditId("");setStatus(tr("Пакет установлен. Сохраните коннектор и включите его.","Package installed. Save connector and enable it."))})}])
 const removeConnector=(c:PhoneConnector)=>Alert.alert(tr("Удалить коннектор?","Remove connector?"),c.name,[{text:t("common.cancel"),style:"cancel"},{text:t("common.delete"),style:"destructive",onPress:()=>void run(async()=>{await clearMcpOAuth(c.id);oauthTokens.current.delete(c.id);await persist({...config,connectors:config.connectors.filter(x=>x.id!==c.id)});clients.current.delete(c.id);setCatalog(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==c.id)));invalidate();resetConnectorForm()})}])
 const saveCloud=()=>void run(async()=>{
  const cloud={url:httpsEndpoint(cloudDraft.url),model:cloudDraft.model.trim(),token:cloudDraft.token.trim()}
  if(!cloud.model||cloud.model.length>200||!cloud.token||cloud.token.length>4096||/[\r\n]/.test(cloud.token))throw Error(tr("Укажите модель и API-ключ.","Enter model ID and API key."))
  await persist({...config,cloud});invalidate()
 })
 const enabledCatalog=()=>Object.fromEntries(config.connectors.filter(c=>c.enabled&&catalog[c.id]).map(c=>[c.id,catalog[c.id]]))
 const propose=()=>void run(async()=>{
  if(!task.trim()||proposal||results.length>=8)throw Error(tr("Начните новую задачу или завершите текущую.","Start a new task or finish the current one."))
  const available=enabledCatalog(),useTermux=termuxEnabled&&await termuxState()==="ready"
  const prompt=phoneAgentPrompt(task,useTermux,available,results)
  let raw:string
  if(config.mode==="local"){
   if(!model||await inspectLocalModel(model)!=="installed")throw Error(tr("Выберите скачанную модель.","Select a downloaded model."))
   const result=await generateLocal(model,prompt,4096,4,512,"auto");if(result.cancelled)return;raw=result.text
  }else raw=await cloudPhoneGenerate(config.cloud,prompt)
  const parsed=parsePhoneProposal(raw)
  if(!parsed){setAnswer(raw);throw Error(tr("Модель не вернула корректное предложение. Ничего не выполнено.","Model returned an invalid proposal. Nothing was executed."))}
  if(parsed.action==="final"){setAnswer(parsed.text);return}
  if(parsed.action==="termux"&&!useTermux)throw Error(tr("Termux не разрешён или не готов.","Termux is not enabled or ready."))
  if(parsed.action==="mcp"&&!available[parsed.connector]?.some(t=>t.name===parsed.tool))throw Error(tr("Инструмент не разрешён или не найден.","Tool is not enabled or listed."))
  setProposal(parsed);setAnswer("")
 })
 const execute=()=>{if(!proposal||proposal.action==="final")return;const action=proposal;void run(async()=>{
  // The only path to execution is this explicit approval button.
  setProposal(null)
  let result:unknown
  if(action.action==="termux"){
   if(!termuxEnabled||await termuxState()!=="ready")throw Error("Termux not authorized")
   result=await runInTermux(action.command,action.cwd||"",String(action.timeoutSec??60))
  }else{
   const connector=config.connectors.find(c=>c.id===action.connector&&c.enabled),client=clients.current.get(action.connector)
   if(!connector||!client||!catalog[connector.id]?.some(t=>t.name===action.tool))throw Error("MCP connector or tool no longer enabled")
   result=await client.callTool(action.tool,action.arguments)
  }
  const redact=(s:string)=>[config.cloud.token,...config.connectors.map(c=>c.token),...oauthTokens.current.values()].filter(Boolean).reduce((out,secret)=>out.split(secret).join("[REDACTED]"),s)
  setResults(old=>[...old,redact(JSON.stringify({action,result})).slice(0,12000)])
 })}
 const startProposal=()=>{
  if(config.mode==="cloud")Alert.alert(tr("Отправить данные облачной модели?","Send data to cloud model?"),tr("Запрос, список инструментов и часть результатов предыдущих действий будут отправлены на ","Your task, tool catalog and part of previous tool results will be sent to ")+config.cloud.url,[{text:t("common.cancel"),style:"cancel"},{text:t("common.ok"),onPress:propose}])
  else propose()
 }
 const box={backgroundColor:p.surface,borderColor:p.border,borderWidth:1,borderRadius:14,padding:12,gap:9} as const
 const title={color:p.text,fontSize:17,fontWeight:"700"} as const,txt={color:p.text,fontSize:14} as const,hint={color:p.muted,fontSize:13} as const
 const btn=(label:string,fn:()=>void,disabled=false)=><TouchableOpacity disabled={busy||disabled} onPress={fn} style={{padding:12,borderWidth:1,borderColor:p.border,borderRadius:10,opacity:busy||disabled?0.5:1}}><Text style={{color:p.cyan,fontWeight:"600"}}>{label}</Text></TouchableOpacity>
 const field=(value:string,onChangeText:(v:string)=>void,placeholder:string,secret=false,multiline=false,maxLength=2048)=><TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={p.muted} editable={ready&&!busy} autoCorrect={false} autoCapitalize="none" secureTextEntry={secret} multiline={multiline} maxLength={maxLength} style={{color:p.text,backgroundColor:p.surface2,borderColor:p.border,borderWidth:1,borderRadius:9,padding:11,minHeight:multiline?100:44}}/>
 return <ScrollView style={{flex:1,backgroundColor:p.bg}} contentContainerStyle={{padding:14,gap:12,paddingBottom:40}} keyboardShouldPersistTaps="handled">
  <View style={box}><Text style={title}>{tr("Агент на телефоне","Phone agent")}</Text><Text style={hint}>{tr("ПК не требуется. Локальный режим работает без сети; облачный режим и удалённые MCP требуют интернет.","No PC required. Local mode works offline; cloud mode and remote MCP need internet.")}</Text>
   {!ready?<Text style={hint}>{tr("Загрузка защищённых настроек…","Loading secure settings…")}</Text>:null}
   <View style={{flexDirection:"row",gap:8}}>{btn((config.mode==="local"?"✓ ":"")+tr("Локальная модель","Local model"),()=>changeConfig({...config,mode:"local"}),!ready)}{btn((config.mode==="cloud"?"✓ ":"")+tr("Облачная модель","Cloud model"),()=>changeConfig({...config,mode:"cloud"}),!ready)}</View>
   {config.mode==="local"?<>{models.map(m=><View key={localModelKey(m)}>{btn((model===m?"✓ ":"")+m.file,()=>changeConfig({...config,hash:localModelKey(m)}))}</View>)}{btn(tr("Библиотека моделей","Model library"),()=>router.push("/phone-models"))}</>:<>
   <Text style={hint}>{tr("OpenAI-совместимый API. Нужен отдельный API-ключ, подписка ChatGPT не является API-ключом.","OpenAI-compatible API. A separate API key is required; ChatGPT subscription is not an API key.")}</Text>
   {field(cloudDraft.url,v=>setCloudDraft(old=>({...old,url:v})),"HTTPS /chat/completions")}{field(cloudDraft.model,v=>setCloudDraft(old=>({...old,model:v})),tr("ID модели","Model ID"),false,false,200)}{field(cloudDraft.token,v=>setCloudDraft(old=>({...old,token:v})),"API key",true,false,4096)}{btn(t("common.save"),saveCloud,!ready)}</>}
  </View>
  <View style={box}><Text style={title}>Termux · Android</Text><Text style={hint}>{t("phone.termux."+termux)}</Text>
   <View style={{flexDirection:"row",alignItems:"center",gap:8}}><Text style={[txt,{flex:1}]}>{tr("Разрешить агенту предлагать команды","Allow agent to propose commands")}</Text><Switch disabled={!ready||busy||termux!=="ready"} value={termuxEnabled} onValueChange={v=>{setTermuxEnabled(v);setProposal(null)}}/></View>
   <Text style={hint}>{tr("Каждая команда требует отдельного подтверждения. Окружение — Termux на этом телефоне, с его обычными правами.","Every command requires separate approval. Environment: Termux on this phone, with its normal permissions.")}</Text>
   {btn(tr("Проверить Termux","Check Termux"),()=>void run(async()=>setTermux(await termuxState())),!ready)}{btn(tr("Настройка Termux","Set up Termux"),()=>router.push("/termux-setup"))}
  </View>
  <View style={box}><Text style={title}>{tr("MCP на телефоне","MCP on phone")}</Text>{btn(tr("Каталог MCP","MCP catalog"),()=>router.push("/mcp-catalog"))}<Text style={hint}>{tr("Собственные HTTPS Streamable HTTP коннекторы. Токены хранятся зашифрованными и не передаются модели.","Your HTTPS Streamable HTTP connectors. Tokens are encrypted and never included in the model prompt.")}</Text>
  {config.connectors.map(c=><View key={c.id} style={{padding:10,borderWidth:1,borderColor:p.border,borderRadius:10,gap:6}}>
   <View style={{flexDirection:"row",alignItems:"center"}}><Text style={[txt,{flex:1}]}>{c.name}</Text><Switch disabled={busy} value={c.enabled} onValueChange={v=>toggleConnector(c,v)}/></View>
   <Text selectable style={hint}>{c.argv?JSON.stringify(c.argv):c.url} · {c.argv?"stdio":c.protocol}</Text><Text style={hint}>{!c.enabled?tr("Выключен","Disabled"):catalog[c.id]?tr("Инструментов: ","Tools: ")+catalog[c.id].length:tr("Не проверен","Not tested")}</Text>
   {errors[c.id]?<View style={{gap:4}}><Text selectable style={{color:p.red}}>{explainMcpError(errors[c.id],i18n.language.startsWith("ru"),c.name).code} · {explainMcpError(errors[c.id],i18n.language.startsWith("ru"),c.name).description}</Text><Text selectable style={hint}>{explainMcpError(errors[c.id],i18n.language.startsWith("ru"),c.name).recommendation}</Text><Text selectable style={hint}>{errors[c.id].slice(0,500)}</Text></View>:null}
   {catalog[c.id]?.length?<Text selectable style={hint}>{catalog[c.id].map(x=>x.name).join(" · ")}</Text>:null}
   {btn(tr("Подключить / проверить","Connect / test"),()=>void run(()=>refreshConnector(c)),!c.enabled)}{!c.argv&&btn(tr("Войти через OAuth","Sign in with OAuth"),()=>router.push({pathname:"/mcp-oauth",params:{connectorId:c.id,resource:c.url,name:c.name}}))}{!c.argv&&btn(tr("Удалить OAuth-токен с телефона","Clear OAuth token from phone"),()=>void run(async()=>{await clearMcpOAuth(c.id);oauthTokens.current.delete(c.id);clients.current.delete(c.id);setCatalog(old=>Object.fromEntries(Object.entries(old).filter(([id])=>id!==c.id)));invalidate()}))}{btn(tr("Редактировать","Edit"),()=>selectEdit(c))}{btn(t("common.delete"),()=>removeConnector(c))}
  </View>)}
  <Text style={title}>{editId?tr("Изменить коннектор","Edit connector"):tr("Добавить коннектор","Add connector")}</Text>
  {btn(tr("Шаблон GitHub MCP (только чтение)","GitHub MCP preset (read-only)"),()=>{resetConnectorForm();setName("GitHub");setUrl("https://api.githubcopilot.com/mcp/readonly")},!ready)}
  {field(name,setName,tr("Название","Name"),false,false,80)}{btn("Transport: "+(transport==="stdio"?"Termux stdio":"HTTPS"),()=>setTransport(v=>v==="http"?"stdio":"http"),!ready)}
  {transport==="stdio"?<>{field(argvText,setArgvText,'["python","server.py"]',false,true,6000)}<Text style={hint}>{tr("Массив аргументов установленной программы, без shell. Для stdio нужен Python в Termux. Не вводите секреты в аргументы.","JSON argv of installed program, no shell. Requires Python in Termux. Do not put secrets in arguments.")}</Text>{btn(tr("Установить Filesystem MCP (npm)","Install Filesystem MCP (npm)"),installFilesystem,termux!=="ready")}</>:<>{field(url,setUrl,"https://…/mcp")}{field(token,setToken,tr("Bearer-токен (если нужен)","Bearer token (optional)"),true,false,4096)}</>}
  {transport==="http"&&btn("MCP "+protocol,()=>setProtocol(old=>old==="2025-06-18"?"2026-07-28":"2025-06-18"),!ready)}{btn(t("common.save"),saveConnector,!ready||!name.trim()||!(transport==="stdio"?argvText.trim():url.trim()))}{editId?btn(t("common.cancel"),resetConnectorForm):null}
  </View>
  <View style={box}><Text style={title}>{tr("Задача агента","Agent task")}</Text>{field(task,v=>{setTask(v);invalidate()},tr("Например: проверь версию Python в Termux","For example: check Python version in Termux"),false,true,4000)}
   {btn(results.length?tr("Следующий шаг","Next step"):tr("Запустить агента","Run agent"),startProposal,!ready||!task.trim()||!!proposal||results.length>=8||(config.mode==="local"?!model:!config.cloud.token))}
   {proposal&&<View style={{padding:10,borderWidth:1,borderColor:p.amber,borderRadius:9,gap:8}}><Text style={{color:p.amber}}>{tr("Предложенное действие — ещё не выполнено","Proposed action — not executed")}</Text><Text selectable style={[txt,{fontFamily:p.mono}]}>{JSON.stringify(proposal,null,2)}</Text>{btn(tr("Разрешить и выполнить","Approve and execute"),execute)}{btn(t("common.cancel"),()=>setProposal(null))}</View>}
   {answer?<Text selectable style={txt}>{answer}</Text>:null}{results.map((r,i)=><Text key={i} selectable style={hint}>{r}</Text>)}{btn(tr("Очистить задачу","Clear task"),()=>{setTask("");invalidate()})}
   {busy&&config.mode==="local"?<TouchableOpacity onPress={()=>void cancelLocal().catch(()=>{})}><Text style={{color:p.amber}}>{tr("Отменить генерацию","Cancel generation")}</Text></TouchableOpacity>:null}
   {status?<Text selectable style={{color:p.amber}}>{status}</Text>:null}
  </View>
 </ScrollView>
}
