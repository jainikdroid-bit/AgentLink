import { useEffect, useRef, useState } from "react"
import { Alert, AppState, Text, TextInput, TouchableOpacity, View } from "react-native"
import { fetch as expoFetch } from "expo/fetch"
import AsyncStorage from "@react-native-async-storage/async-storage"
import { useTranslation } from "react-i18next"
import { useTheme } from "../theme/useTheme"
import { callPhoneMcpTool, phoneMcpBinding, type PhoneMcpBinding } from "../lib/phone-mcp"

export const PHONE_MCP_BINDING_KEY = "agentlink-phone-mcp-binding-v1"

export default function PhoneMcpSettings({ disabled = false, onBinding }: {
  disabled?: boolean; onBinding: (binding: PhoneMcpBinding | null) => void
}) {
  const p=useTheme(),{i18n}=useTranslation()
  const ru=(i18n.resolvedLanguage??i18n.language).startsWith("ru")
  const text=(rus:string,en:string)=>ru?rus:en
  const [endpoint,setEndpoint]=useState(""),[tool,setTool]=useState(""),[output,setOutput]=useState("")
  const [busy,setBusy]=useState(false)
  const locked=useRef(false),mounted=useRef(true)
  useEffect(()=>{
    mounted.current=true
    void AsyncStorage.getItem(PHONE_MCP_BINDING_KEY).then(raw=>{
      if(!raw||!mounted.current)return
      const saved=JSON.parse(raw)
      const binding=phoneMcpBinding(saved.endpoint,saved.tool)
      setEndpoint(binding.endpoint);setTool(binding.tool)
      onBinding(binding)
    }).catch(()=>{})
    return ()=>{mounted.current=false}
  },[])
  const run=()=>{
    if(locked.current||disabled)return
    try {
      const binding=phoneMcpBinding(endpoint,tool)
      Alert.alert(text("Вызвать инструмент MCP?","Call this MCP tool?"),
        binding.tool+"\n"+binding.endpoint+"\n"+text("Продолжай только для сервера, которому доверяешь.","Continue only for a server you trust."),
        [{text:text("Отмена","Cancel"),style:"cancel"},{text:text("Разрешить один раз","Allow once"),onPress:()=>{
          if(locked.current||!mounted.current||AppState.currentState!=="active")return
          locked.current=true;setBusy(true);setOutput("")
          void AsyncStorage.setItem(PHONE_MCP_BINDING_KEY,JSON.stringify(binding)).then(()=>{
            if(!mounted.current||AppState.currentState!=="active") throw new Error("Open AgentLink before running a tool.")
            return callPhoneMcpTool(binding,expoFetch)
          }).then(result=>{if(mounted.current){onBinding(binding);setOutput(result)}},error=>{
            if(mounted.current){onBinding(null);setOutput(String(error))}
            void AsyncStorage.removeItem(PHONE_MCP_BINDING_KEY).catch(()=>{})
          })
            .finally(()=>{locked.current=false;if(mounted.current)setBusy(false)})
        }}],{cancelable:true})
    }catch(error){setOutput(String(error))}
  }
  const forget=()=>{
    onBinding(null);setEndpoint("");setTool("");setOutput("")
    void AsyncStorage.removeItem(PHONE_MCP_BINDING_KEY).catch(error=>{if(mounted.current)setOutput(String(error))})
  }
  const input={color:p.text,padding:8,borderWidth:1,borderColor:p.border,borderRadius:6} as const
  return <View style={{gap:8,borderTopWidth:1,borderColor:p.border,paddingTop:12}} testID="phone-mcp-settings">
    <Text style={{color:p.cyan,fontWeight:"700"}}>{text("Инструмент MCP","MCP tool")}</Text>
    <Text style={{color:p.muted}}>{text("Ручная проверка: доверенный HTTPS-сервер с ответами JSON, один инструмент без обязательных параметров, без токенов.",
      "Manual check: a trusted HTTPS server with JSON responses, one tool with no required parameters, no tokens.")}</Text>
    <TextInput value={endpoint} onChangeText={setEndpoint} editable={!busy&&!disabled} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={300}
      accessibilityLabel={text("Адрес MCP","MCP address")} placeholder="https://tools.example.test/mcp" placeholderTextColor={p.muted} style={input} />
    <TextInput value={tool} onChangeText={setTool} editable={!busy&&!disabled} autoCapitalize="none" autoCorrect={false} maxLength={128}
      accessibilityLabel={text("Имя инструмента MCP","MCP tool name")} placeholder="health_status" placeholderTextColor={p.muted} style={input} />
    <TouchableOpacity disabled={disabled||busy||!endpoint.trim()||!tool.trim()} accessibilityRole="button" onPress={run}
      style={{padding:8,borderRadius:6,borderColor:p.border,borderWidth:1,opacity:busy||disabled?0.5:1}}>
      <Text style={{color:p.cyan}}>{busy?text("Выполняется…","Running…"):text("Проверить инструмент","Test tool")}</Text>
    </TouchableOpacity>
    <TouchableOpacity disabled={disabled||busy} accessibilityRole="button" onPress={forget} style={{padding:8}}>
      <Text style={{color:p.cyan}}>{text("Удалить подключение","Remove binding")}</Text>
    </TouchableOpacity>
    {output?<Text selectable style={{color:p.text}}>{output}</Text>:null}
  </View>
}
