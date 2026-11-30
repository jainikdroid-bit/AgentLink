import {useState,useRef} from "react"
import {Alert,ScrollView,Text,TextInput,TouchableOpacity,View} from "react-native"
import {router} from "expo-router"
import * as Clipboard from "expo-clipboard"
import {useTranslation} from "react-i18next"
import {useTheme} from "../src/theme/useTheme"
import {useConnections} from "../src/stores/connections"
import {MCP_PRESETS,searchMcpRegistry,type CatalogEntry} from "../src/lib/mcp-catalog"
import {httpsEndpoint} from "../src/lib/phone-agent-pure"
import {explainMcpError} from "../src/lib/mcp-diagnostics"
export default function McpCatalog(){
 const p=useTheme(),{i18n,t}=useTranslation(),ru=i18n.language.startsWith("ru"),tr=(r:string,e:string)=>ru?r:e
 const client=useConnections(s=>s.client),connection=useConnections(s=>s.activeConnection)
 const [query,setQuery]=useState(""),[entries,setEntries]=useState<CatalogEntry[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[status,setStatus]=useState("")
 const [selected,setSelected]=useState<CatalogEntry|null>(null),[name,setName]=useState(""),[url,setUrl]=useState("")
 const lock=useRef(false)
 const run=async(fn:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setError("");setStatus("");try{await fn()}catch(e){setError(e instanceof Error?e.message:String(e))}finally{lock.current=false;setBusy(false)}}
 const choose=(entry:CatalogEntry)=>{setSelected(entry);setName(entry.name.replace(/[^a-zA-Z0-9_-]/g,"-").slice(0,80));setUrl(entry.url||"");setError("");setStatus("")}
 const search=()=>void run(async()=>setEntries(await searchMcpRegistry(query)))
 const installPhone=()=>{try{const endpoint=httpsEndpoint(url);if(!name.trim())throw Error("Name required");router.push({pathname:"/phone-agent",params:{mcpName:name,mcpUrl:endpoint}})}catch(e){setError(String(e))}}
 const installPC=()=>{if(!client||!connection)return;let endpoint:string;try{endpoint=httpsEndpoint(url);if(!/^[a-zA-Z0-9_-]{1,80}$/.test(name))throw Error("Use 1–80 letters, digits, _ or -")}catch(e){setError(String(e));return}
 const host=connection.id
 Alert.alert(tr("Добавить MCP на ПК?","Add MCP to PC?"),connection.name+"\n"+name+"\n"+endpoint+"\n"+tr("Сервер будет подключён до перезапуска OpenCode. Авторизация выполняется на ПК. Не передавайте секреты через незашифрованное соединение.","Runtime connection until OpenCode restarts. Authenticate on PC. Do not send secrets over unencrypted connections."),[{text:t("common.cancel"),style:"cancel"},{text:t("common.ok"),onPress:()=>void run(async()=>{
  if(useConnections.getState().activeConnection?.id!==host)throw Error("PC connection changed")
  const before=await client.mcp.status()
  if(Object.prototype.hasOwnProperty.call(before,name))throw Error("HTTP 409: connector already exists")
  if(useConnections.getState().activeConnection?.id!==host)throw Error("PC connection changed")
  await client.mcp.add(name,{type:"remote",url:endpoint})
  const after=await client.mcp.status()
  const state=after[name]
  if(!state)throw Error("Registration was not confirmed by PC")
  if(state.status!=="connected"){setError(state.error||String(state.status));return}
  setStatus(tr("Подключён на ПК до перезапуска OpenCode","Connected on PC until OpenCode restarts"))
 })}])
 }
 const copyInstall=()=>void run(async()=>{
  const endpoint=httpsEndpoint(url)
  // Strict URL alphabet and identifier keep a copied command safe in both PowerShell and POSIX shells.
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(name)||!/^[a-zA-Z0-9:/._%~-]+$/.test(endpoint))throw Error("Use a simple HTTPS URL and alphanumeric connector name")
  await Clipboard.setStringAsync('opencode mcp add '+name+' --global --url "'+endpoint+'"')
  setStatus(tr("Команда постоянной установки скопирована. Выполните в терминале ПК с актуальным OpenCode.","Permanent installation command copied. Run in the PC terminal with current OpenCode."))
 })
 const box={backgroundColor:p.surface,borderWidth:1,borderColor:p.border,borderRadius:12,padding:12,gap:8} as const,txt={color:p.text,fontSize:14} as const,hint={color:p.muted,fontSize:13} as const
 const btn=(label:string,fn:()=>void,disabled=false)=><TouchableOpacity disabled={busy||disabled} onPress={fn} style={{padding:11,borderWidth:1,borderColor:p.border,borderRadius:9,opacity:busy||disabled?0.5:1}}><Text style={{color:p.cyan,fontWeight:"600"}}>{label}</Text></TouchableOpacity>
 const field=(value:string,onChangeText:(v:string)=>void,placeholder:string)=><TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={p.muted} editable={!busy} maxLength={2048} autoCapitalize="none" autoCorrect={false} style={{backgroundColor:p.surface2,color:p.text,borderColor:p.border,borderWidth:1,borderRadius:8,padding:11}}/>
 const all=[...MCP_PRESETS.filter(x=>(x.name+" "+x.description).toLowerCase().includes(query.toLowerCase().trim())),...entries]
 const advice=error?explainMcpError(error,ru,name):null
 return <ScrollView style={{backgroundColor:p.bg,flex:1}} contentContainerStyle={{padding:14,gap:10}} keyboardShouldPersistTaps="handled">
 <View style={box}><Text style={{...txt,fontSize:18,fontWeight:"700"}}>{tr("Каталог MCP","MCP catalog")}</Text><Text style={hint}>{tr("Поиск по официальному MCP Registry. Записи сообщества не означают, что сервер проверен. Автоматически подключаются только HTTPS Streamable HTTP; пакеты и команды не запускаются.","Search official MCP Registry. Community entries are not verified for safety. Only HTTPS Streamable HTTP is connected automatically; packages and commands are not executed.")}</Text>{field(query,setQuery,tr("Поиск: github, filesystem…","Search: github, filesystem…"))}{btn(tr("Найти в реестре","Search registry"),search)}{btn(tr("Добавить вручную","Add manually"),()=>choose({name:"",description:"",source:"curated"}))}</View>
 {selected&&<View style={box}><Text style={txt}>{selected.name||tr("Новый коннектор","New connector")}</Text>{field(name,setName,tr("Имя коннектора","Connector name"))}{field(url,setUrl,"https://…/mcp")}{btn(tr("На телефон","On phone"),installPhone,!name||!url)}{btn(tr("На ПК: ","On PC: ")+(connection?.name||"—"),installPC,!client||!connection||!name||!url)}{btn(tr("Копировать команду постоянной установки на ПК","Copy permanent PC install command"),copyInstall,!name||!url)}<Text style={hint}>{tr("На телефоне — сохранение в защищённом хранилище после подтверждения. На ПК — временная регистрация через OpenCode.","Phone: encrypted storage after confirmation. PC: runtime registration through OpenCode.")}</Text>{btn(t("common.close"),()=>setSelected(null))}</View>}
 {error&&advice?<View style={box}><Text style={{color:p.red,fontWeight:"700"}}>{advice.code} · {advice.description}</Text><Text selectable style={hint}>{advice.recommendation}</Text><Text selectable style={hint}>{error.slice(0,500)}</Text></View>:null}
 {status?<Text style={{color:p.green}}>{status}</Text>:null}
 {all.map((entry,i)=><View key={entry.name+":"+entry.url+":"+i} style={box}><Text style={{...txt,fontWeight:"600"}}>{entry.name}</Text><Text style={hint}>{entry.description}</Text><Text style={hint}>{entry.source==="registry"?"MCP Registry":"AgentLink"} {entry.version||""} · {entry.url?"HTTPS":tr("Нет поддерживаемого endpoint","No supported endpoint")}</Text>{entry.notes?<Text style={hint}>{entry.notes}</Text>:null}{entry.url?<Text selectable style={hint}>{entry.url}</Text>:null}{btn(tr("Настроить","Configure"),()=>choose(entry),!entry.url)}</View>)}
 </ScrollView>
}
