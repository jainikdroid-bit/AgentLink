type Advice={code:string;description:string;recommendation:string}
const HTTP:Record<number,[string,string,string,string]> = {
 400:["Некорректный запрос","Проверьте URL, JSON и версию MCP.","Bad request","Check URL, JSON and MCP version."],
 401:["Требуется авторизация","Проверьте токен, срок действия и способ входа.","Authentication required","Check token, expiration and login method."],
 403:["Доступ запрещён","Проверьте права токена, доступ к репозиторию, правила организации и endpoint. Код не раскрывает точную причину.","Access forbidden","Check token scopes, repository access, organization policies and endpoint. The exact cause is not known."],
 404:["Ресурс или endpoint не найден","Проверьте адрес MCP и версию сервера; для потерянной сессии подключитесь заново.","Resource or endpoint not found","Check MCP URL and server version; reconnect if the session expired."],
 405:["HTTP-метод не поддерживается","Проверьте тип транспорта: Streamable HTTP или старый SSE.","Method not allowed","Check transport: Streamable HTTP or legacy SSE."],
 406:["Формат ответа не поддерживается","Проверьте заголовок Accept и версию MCP.","Not acceptable","Check Accept header and MCP version."],
 408:["Истекло время ожидания","Проверьте сеть и повторите безопасный запрос.","Request timeout","Check connectivity and retry a safe request."],
 409:["Конфликт состояния","Обновите список коннекторов; проверьте дубликаты.","State conflict","Refresh connectors and check duplicates."],
 413:["Слишком большой запрос","Уменьшите объём данных.","Payload too large","Reduce request size."],
 415:["Неподдерживаемый тип данных","Проверьте Content-Type и транспорт.","Unsupported media type","Check Content-Type and transport."],
 422:["Запрос не прошёл проверку","Проверьте обязательные поля, схему аргументов и длину поиска.","Validation failed","Check required fields, argument schema and search length."],
 429:["Превышен лимит запросов","Дождитесь сброса лимита или Retry-After; не повторяйте действия автоматически.","Rate limit exceeded","Wait for reset or Retry-After; do not automatically repeat actions."],
 500:["Внутренняя ошибка сервера","Проверьте журнал MCP-сервера и его состояние.","Internal server error","Check MCP server logs and health."],
 502:["Ошибка шлюза","Проверьте прокси и доступность upstream-сервера.","Bad gateway","Check proxy and upstream health."],
 503:["Сервис недоступен","Проверьте запущен ли MCP и повторите позже.","Service unavailable","Check whether MCP is running and retry later."],
 504:["Шлюз не дождался ответа","Проверьте сеть и состояние сервера; уточните результат перед повтором действия.","Gateway timeout","Check network and server; verify the outcome before repeating a call."]
}
const RPC:Record<number,[string,string,string,string]>={
 [-32700]:["Ошибка разбора JSON","Проверьте корректность JSON и транспорт.","Parse error","Check JSON and transport."],
 [-32600]:["Некорректный JSON-RPC запрос","Проверьте структуру сообщения и версию протокола.","Invalid request","Check message structure and protocol version."],
 [-32601]:["Метод не найден","Обновите список инструментов и проверьте поддержку метода.","Method not found","Refresh tools and check method support."],
 [-32602]:["Неверные параметры","Сверьте аргументы со схемой инструмента.","Invalid params","Check tool argument schema."],
 [-32603]:["Внутренняя ошибка JSON-RPC","Проверьте журнал сервера.","Internal RPC error","Check server logs."]
}
export function explainMcpError(raw:string,ru=false,connector=""):Advice {
 const rpc=raw.match(/(?:^|\D)(-32\d{3})(?!\d)/)
 const http=raw.match(/(?:HTTP(?: error)?\s*[:=]?\s*|status(?: code)?\s*[:=]?\s*|\()([45]\d{2})(?!\d)/i)
 const code=rpc?Number(rpc[1]):http?Number(http[1]):/^[45]\d{2}$/.test(raw.trim())?Number(raw.trim()):null
 const pair=code===null?undefined:code<0?RPC[code]:HTTP[code]
 let recommendation=pair?.[ru?1:3]??(ru?"Проверьте сеть, адрес, права и журнал сервера. Не повторяйте изменяющие операции без проверки результата.":"Check connectivity, URL, permissions and server logs. Verify outcomes before retrying mutations.")
 if(code===403&&/github/i.test(connector))recommendation+=ru?" Для GitHub проверьте PAT/OAuth, SSO и официальный адрес https://api.githubcopilot.com/mcp/ (или /mcp/readonly).":" For GitHub check PAT/OAuth, SSO and the official https://api.githubcopilot.com/mcp/ (or /mcp/readonly)."
 if(code===null&&/timeout|abort|timed out/i.test(raw))return {code:"TIMEOUT",description:ru?"Истекло время ожидания":"Request timed out",recommendation}
 if(code===null&&/network|fetch|dns|tls|certificate|ssl/i.test(raw))return {code:"NETWORK",description:ru?"Ошибка сети или TLS":"Network or TLS failure",recommendation}
 return {code:code===null?"UNKNOWN":String(code),description:pair?.[ru?0:2]??(ru?"Не удалось точно определить причину":"Exact cause unknown"),recommendation}
}
