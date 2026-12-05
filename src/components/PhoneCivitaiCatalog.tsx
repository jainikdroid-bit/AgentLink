import {useEffect,useRef,useState} from "react"
import {Alert,Linking,Text,TextInput,TouchableOpacity,View} from "react-native"
import {fetch as expoFetch} from "expo/fetch"
import {useTranslation} from "react-i18next"
import {useTheme} from "../theme/useTheme"
import {civitaiModelPage,civitaiTypes,searchCivitaiMobile,type CivitaiFilter,type CivitaiMobileModel,type CivitaiMobileResult} from "../lib/civitai-mobile"

type ErrorCode=Extract<CivitaiMobileResult,{ok:false}>["code"]
const MAX_PAGES=8

export default function PhoneCivitaiCatalog(){
 const p=useTheme(),{i18n}=useTranslation()
 const ru=(i18n.resolvedLanguage??i18n.language).startsWith("ru")
 const l=(r:string,en:string)=>ru?r:en
 const [visible,setVisible]=useState(false),[filters,setFilters]=useState(false)
 const [query,setQuery]=useState(""),[filter,setFilter]=useState<CivitaiFilter>("all")
 const [models,setModels]=useState<CivitaiMobileModel[]>([])
 const [error,setError]=useState<ErrorCode|null>(null),[done,setDone]=useState(false),[busy,setBusy]=useState(false)
 const [cursor,setCursor]=useState<string|null>(null),[pages,setPages]=useState(0)
 const active=useRef<AbortController|null>(null)
 const filtersLabel=(v:CivitaiFilter)=>v==="all"?l("Все типы","All types"):v
 const reset=()=>{
  active.current?.abort();active.current=null;setBusy(false);setDone(false);setError(null);setModels([]);setCursor(null);setPages(0)
 }
 useEffect(()=>()=>{active.current?.abort();active.current=null},[])
 const search=(append=false)=>{
  if(active.current||(append&&(!cursor||pages>=MAX_PAGES)))return
  const controller=new AbortController()
  active.current=controller
  const timer=setTimeout(()=>controller.abort(),10_000)
  setBusy(true);setError(null)
  if(!append){setModels([]);setCursor(null);setPages(0);setDone(false)}
  void searchCivitaiMobile({query,filter,...(append&&cursor?{cursor}:{})},controller.signal,expoFetch).then(result=>{
   if(active.current!==controller)return
   if(!result.ok){setError(result.code);return}
   setModels(old=>append?[...old,...result.page.models.filter(n=>!old.some(o=>o.id===n.id))]:result.page.models)
   setCursor(result.page.nextCursor);setPages(n=>n+1);setDone(true)
  }).finally(()=>{
   clearTimeout(timer)
   if(active.current===controller){active.current=null;setBusy(false)}
  })
 }
 const open=(id:number)=>{
  const url=civitaiModelPage(id)
  if(!url)return
  Alert.alert(l("Открыть Civitai в браузере?","Open Civitai in the browser?"),url,[
   {text:l("Отмена","Cancel"),style:"cancel"},
   {text:l("Открыть","Open"),onPress:()=>void Linking.openURL(url).catch(()=>Alert.alert(l("Браузер не открылся.","The browser could not be opened.")))},
  ])
 }
 const messages:Record<ErrorCode,string>={
  invalid:l("Введите поисковый запрос до 80 символов.","Enter a query of up to 80 characters."),
  private:l("Публичный доступ к каталогу сейчас ограничен. Вход не запрашиваем.","The public catalogue is currently restricted. No sign-in is requested."),
  rate:l("Civitai ограничил число запросов. Попробуй позже.","Civitai limited requests. Try again later."),
  service:l("Каталог Civitai временно недоступен.","The Civitai catalogue is temporarily unavailable."),
  response:l("Civitai вернул неожиданный ответ.","Civitai returned an unexpected response."),
  network:l("Не удалось связаться с Civitai. Проверь интернет и повтори.","Could not reach Civitai. Check your connection and retry."),
 }
 const button=(label:string,action:()=>void,disabled=false,key=label)=><TouchableOpacity key={key} accessibilityRole="button"
  accessibilityState={{disabled}} disabled={disabled} onPress={action} style={{padding:8,borderRadius:6,borderColor:p.border,borderWidth:1,opacity:disabled ? 0.5 : 1}}>
  <Text style={{color:p.cyan,fontWeight:"600"}}>{label}</Text>
 </TouchableOpacity>
 return <View style={{backgroundColor:p.surface,borderColor:p.border,borderWidth:1,padding:12,borderRadius:12,gap:8}} testID="phone-civitai-catalog">
  <Text style={{color:p.cyan,fontSize:17,fontWeight:"700"}}>{l("Каталог Civitai","Civitai catalogue")}</Text>
  <Text style={{color:p.muted}}>{l("Публичные карточки моделей всех типов, включая LLM. Здесь нет загрузки или запуска файлов.","Public listings for every type, including LLM. No files are downloaded or run here.")}</Text>
  {button(visible?l("Свернуть Civitai","Collapse Civitai"):l("Открыть каталог Civitai","Browse Civitai catalogue"),()=>{if(visible){reset();setFilters(false)}setVisible(!visible)})}
  {visible&&<>
   <TextInput value={query} onChangeText={value=>{reset();setQuery(value)}} style={{color:p.text,borderColor:p.border,borderWidth:1,padding:8,borderRadius:6}}
    placeholder={l("Название модели","Model name")} placeholderTextColor={p.muted} accessibilityLabel={l("Поиск по названию модели Civitai","Search Civitai by model name")}
    maxLength={80} onSubmitEditing={()=>search()} returnKeyType="search" autoCapitalize="none" autoCorrect={false} />
   {button(l("Тип: ","Type: ")+filtersLabel(filter),()=>setFilters(!filters),busy)}
   {filters&&<View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>
    {(["all",...civitaiTypes] as const).map(type=>button(filtersLabel(type),()=>{reset();setFilter(type);setFilters(false)},busy,type))}
   </View>}
   {button(busy?l("Ищу в Civitai…","Searching Civitai…"):l("Искать в Civitai","Search Civitai"),()=>search(),busy)}
   {error&&<Text accessibilityRole="alert" style={{color:p.red}}>{messages[error]}</Text>}
   {done&&models.length===0&&<Text accessibilityLiveRegion="polite" style={{color:p.muted}}>
    {l("На просмотренных страницах нет подходящих публичных карточек.","No matching public listings on the pages checked.")}
   </Text>}
   {models.map(m=><View key={m.id} style={{borderTopWidth:1,borderColor:p.border,paddingVertical:8,gap:4}}>
    <Text selectable style={{color:p.text,fontWeight:"700"}}>{m.name}</Text>
    <Text style={{color:p.muted}}>{[m.type,m.creator,m.baseModel,...m.formats].filter(Boolean).join(" · ")}</Text>
    {button(l("Карточка Civitai","Civitai listing"),()=>open(m.id))}
   </View>)}
   {cursor&&pages<MAX_PAGES&&button(l("Следующая страница","Next page"),()=>search(true),busy)}
  </>}
 </View>
}
