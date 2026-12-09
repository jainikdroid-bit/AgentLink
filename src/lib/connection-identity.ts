// EN: Keep connection state bound to the saved endpoint; only whitespace and trailing slashes are considered equivalent.
// RU: Привязываем состояние подключения к сохранённому адресу; при сравнении игнорируем только крайние пробелы и завершающие косые черты.
export function sameEndpoint(a: string, b: string): boolean {
  return a.trim().replace(/\/+$/, "") === b.trim().replace(/\/+$/, "")
}
export function endpointChanged(previous: {url:string}, updates: {url?:string}): boolean {
  return updates.url !== undefined && !sameEndpoint(previous.url, updates.url)
}
// EN: A changed address invalidates discovered routes and cached server state. Keep a project directory or username only when explicitly supplied with the change.
// RU: При смене адреса сбрасываем найденные маршруты и состояние старого сервера. Папку проекта или имя пользователя сохраняем, только если они явно переданы вместе с новым адресом.
export function clearOldRoute<T extends {url:string; api?:unknown; serverVersion?:string; lanHost?:string; launcherPort?:number; tunnelTopic?:string; lastConnected?:number; directory?:string; username?:string}>(previous:T, updates:Partial<T>):T {
  const merged={...previous,...updates}
  if(!endpointChanged(previous,updates))return merged
  return {...merged,api:undefined,serverVersion:undefined,lanHost:undefined,launcherPort:undefined,tunnelTopic:undefined,lastConnected:undefined,directory:updates.directory,username:updates.username}
}
