import {useEffect,useRef,useState} from "react"
import {Alert,ScrollView,Text,TextInput,TouchableOpacity,View} from "react-native"
import {router,useLocalSearchParams} from "expo-router"
import {useTranslation} from "react-i18next"
import {useTheme} from "../src/theme/useTheme"
import {discoverOAuth,beginMcpOAuth,completeMcpOAuth} from "../src/lib/mcp-oauth"
import {MCP_REDIRECT,type OAuthSettings} from "../src/lib/mcp-oauth-pure"
import {explainMcpError} from "../src/lib/mcp-diagnostics"
export default function McpOAuth(){
 const p=useTheme(),{i18n,t}=useTranslation(),ru=i18n.language.startsWith("ru"),tr=(r:string,e:string)=>ru?r:e
 const params=useLocalSearchParams<{connectorId?:string;resource?:string;name?:string;state?:string;code?:string;error?:string;iss?:string}>()
 const callback=params.state!==undefined||params.code!==undefined||params.error!==undefined
 const [settings,setSettings]=useState<OAuthSettings>({resource:typeof params.resource==="string"?params.resource:"",issuer:"",authorizationEndpoint:"",tokenEndpoint:"",clientId:"",scope:""})
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[status,setStatus]=useState("")
 const lock=useRef(false),handled=useRef("")
 const run=async(fn:()=>Promise<void>)=>{if(lock.current)return;lock.current=true;setBusy(true);setError("");setStatus("");try{await fn()}catch(e){setError(e instanceof Error?e.message:String(e))}finally{lock.current=false;setBusy(false)}}
 useEffect(()=>{
  if(!callback)return
  const fingerprint=String(params.state)+":"+String(params.code)
  if(handled.current===fingerprint)return
  handled.current=fingerprint
  void run(async()=>{await completeMcpOAuth({state:params.state,code:params.code,error:params.error,iss:params.iss});setStatus(tr("Вход завершён. Вернитесь к агенту и проверьте коннектор.","Signed in. Return to agent and test connector."))})
 },[params.state,params.code,params.error,params.iss,callback])
 const discover=()=>void run(async()=>{const found=await discoverOAuth(settings.resource);setSettings(old=>({...old,...found}));setStatus(tr("Найдены параметры OAuth. Проверьте адреса и введите зарегистрированный Client ID.","OAuth metadata found. Verify endpoints and enter registered client ID."))})
 const signIn=()=>{if(typeof params.connectorId!=="string")return;const id=params.connectorId,snapshot={...settings};Alert.alert(tr("Войти в MCP через браузер?","Sign in to MCP in browser?"),snapshot.resource+"\n"+snapshot.issuer+"\n"+snapshot.authorizationEndpoint+"\n"+snapshot.tokenEndpoint,[{text:t("common.cancel"),style:"cancel"},{text:t("common.ok"),onPress:()=>void run(async()=>{await beginMcpOAuth(id,snapshot);setStatus(tr("Завершите вход в браузере.","Finish sign-in in browser."))})}])}
 const box={backgroundColor:p.surface,borderWidth:1,borderColor:p.border,borderRadius:12,padding:12,gap:10} as const,txt={color:p.text,fontSize:14} as const,hint={color:p.muted,fontSize:13} as const
 const btn=(label:string,fn:()=>void,disabled=false)=><TouchableOpacity onPress={fn} disabled={busy||disabled} style={{padding:12,borderRadius:9,borderWidth:1,borderColor:p.border,opacity:busy||disabled?0.5:1}}><Text style={{color:p.cyan,fontWeight:"600"}}>{label}</Text></TouchableOpacity>
 const field=(key:keyof OAuthSettings,label:string)=><View><Text style={hint}>{label}</Text><TextInput value={settings[key]} onChangeText={value=>setSettings(old=>({...old,[key]:value}))} editable={!busy} maxLength={2048} autoCapitalize="none" autoCorrect={false} style={{color:p.text,backgroundColor:p.surface2,borderWidth:1,borderColor:p.border,borderRadius:8,padding:10}}/></View>
 return <ScrollView style={{backgroundColor:p.bg,flex:1}} contentContainerStyle={{padding:14,gap:12}}>
 <View style={box}><Text style={{...txt,fontSize:18,fontWeight:"700"}}>MCP · OAuth 2.1 / PKCE</Text>
 {!callback&&<><Text style={txt}>{params.name||settings.resource}</Text><Text selectable style={hint}>{settings.resource}</Text><Text style={hint}>{tr("Нужен публичный OAuth-клиент, зарегистрированный у поставщика с указанным redirect URI. Автоматическая регистрация клиентов не включена. Никогда не вводите client secret.","Requires a public OAuth client registered with the provider for this redirect URI. Automatic registration is not enabled. Never enter a client secret.")}</Text><Text selectable style={txt}>{MCP_REDIRECT}</Text>{btn(tr("Найти настройки OAuth","Discover OAuth settings"),discover,!settings.resource)}{field("issuer","Issuer")}{field("authorizationEndpoint","Authorization endpoint")}{field("tokenEndpoint","Token endpoint")}{field("clientId","Client ID")}{field("scope","Scope")}{btn(tr("Войти в браузере","Sign in in browser"),signIn,!settings.clientId||!settings.issuer||!settings.authorizationEndpoint||!settings.tokenEndpoint||!params.connectorId)}</>}
 {busy?<Text style={hint}>{tr("Обработка запроса…","Processing…")}</Text>:null}
 {status?<Text style={{color:p.green}}>{status}</Text>:null}
 {error?<><Text style={{color:p.red}}>{explainMcpError(error,ru).description}</Text><Text selectable style={hint}>{explainMcpError(error,ru).recommendation}</Text><Text selectable style={hint}>{error.slice(0,500)}</Text></>:null}
 {btn(tr("Вернуться к агенту","Return to agent"),()=>router.dismissTo("/phone-agent"))}
 </View></ScrollView>
}
