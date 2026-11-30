import {runInTermux,termuxState} from "./termux"
import {validStdioArgv,shellQuote} from "./termux-mcp-pure"
import type {PhoneTool} from "./phone-agent-pure"

// No listening socket, no server access from other apps. Each operation opens
// a fresh stdio session, so process-local state does not persist across calls.
const BRIDGE = String.raw`
import json, os, sys, subprocess, selectors, time, signal
request = json.loads(sys.argv[1])
argv = [os.path.expanduser(v) for v in request["argv"]]
deadline = time.monotonic() + 40
p = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                     stderr=subprocess.DEVNULL, start_new_session=True)
sel = selectors.DefaultSelector()
sel.register(p.stdout, selectors.EVENT_READ)
pending = bytearray()
total = 0
def send(msg):
    p.stdin.write((json.dumps(msg, ensure_ascii=True) + "\n").encode())
    p.stdin.flush()
def rpc(ident, method, params):
    global total
    send({"jsonrpc":"2.0","id":ident,"method":method,"params":params})
    while True:
        while b"\n" in pending:
            line, _, rest = pending.partition(b"\n")
            pending[:] = rest
            if not line.strip(): continue
            obj = json.loads(line)
            if not isinstance(obj, dict): continue
            if obj.get("id") != ident:
                if "method" in obj and "id" in obj:
                    send({"jsonrpc":"2.0","id":obj["id"],"error":{"code":-32601,"message":"Unsupported client method"}})
                continue
            if obj.get("jsonrpc") != "2.0": raise RuntimeError("Invalid MCP JSON-RPC response")
            if obj.get("error"): raise RuntimeError("MCP error " + str(obj["error"].get("code","unknown")))
            if not isinstance(obj.get("result"),dict): raise RuntimeError("Missing MCP result")
            return obj["result"]
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not sel.select(remaining): raise TimeoutError("MCP timeout")
        chunk = os.read(p.stdout.fileno(), 4096)
        if not chunk: raise RuntimeError("MCP stdio process exited")
        total += len(chunk)
        if total > 262144: raise RuntimeError("MCP response exceeds 256 KiB")
        pending.extend(chunk)
try:
    init = rpc(1,"initialize",{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"AgentLink","version":"1.0"}})
    if init.get("protocolVersion") not in ["2024-11-05","2025-03-26","2025-06-18","2025-11-25"]:
        raise RuntimeError("Unsupported MCP protocol")
    send({"jsonrpc":"2.0","method":"notifications/initialized"})
    result = rpc(2,request["method"],request["params"])
    encoded = json.dumps(result,ensure_ascii=True,separators=(",",":"))
    if len(encoded)>14000: raise RuntimeError("MCP result exceeds Termux output limit")
    print(encoded)
finally:
    sel.close()
    try: os.killpg(p.pid,signal.SIGKILL)
    except ProcessLookupError: pass
    p.wait(timeout=2)
`
export class TermuxMcpClient {
 constructor(private readonly argv:string[]) {
  if(!validStdioArgv(argv))throw Error("Invalid stdio argv")
 }
 private async rpc(method:"tools/list"|"tools/call",params:Record<string,unknown>){
  if(await termuxState()!=="ready")throw Error("Termux not authorized")
  const request=JSON.stringify({argv:this.argv,method,params})
  if(request.length>16000)throw Error("MCP request exceeds limit")
  const result=await runInTermux("python -c "+shellQuote(BRIDGE)+" "+shellQuote(request),"","50")
  if(result.error||result.exitCode!==0)throw Error((result.error||result.stderr||"MCP stdio failed").slice(-500))
  const parsed=JSON.parse(result.stdout) as Record<string,unknown>
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw Error("Invalid MCP stdio result")
  return parsed
 }
 async listTools():Promise<PhoneTool[]>{
  const result=await this.rpc("tools/list",{})
  if(!Array.isArray(result.tools))throw Error("Invalid tools list")
  return result.tools.slice(0,100).flatMap(t=>t&&typeof t.name==="string"&&t.name.length<=160&&t.name.length>0?[{name:t.name,description:typeof t.description==="string"?t.description.slice(0,600):undefined,inputSchema:t.inputSchema}]:[])
 }
 async callTool(name:string,args:Record<string,unknown>){return this.rpc("tools/call",{name,arguments:args})}
}
