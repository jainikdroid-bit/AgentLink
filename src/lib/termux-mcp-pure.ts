// No command comes from registry metadata or the language model. Only the user's
// saved argv or an explicit curated preset is launched inside Termux.
export function validStdioArgv(value:unknown):value is string[]{
 return Array.isArray(value)&&value.length>=1&&value.length<=24&&value.every(v=>typeof v==="string"&&v.length>0&&v.length<=1024&&!/[\x00\r\n]/.test(v))&&JSON.stringify(value).length<=6000
}
export function shellQuote(value:string):string{return "'"+value.replace(/'/g,"'\\''")+"'"}
export const FILESYSTEM_PACKAGE="@modelcontextprotocol/server-filesystem@2.4.0"
export const FILESYSTEM_INSTALL='command -v python >/dev/null && node -e "if (+process.versions.node.split(\'.\')[0] < 24) process.exit(1)" && mkdir -p "$HOME/.agentlink/mcp-filesystem" "$HOME/agentlink-workspace" && npm install --prefix "$HOME/.agentlink/mcp-filesystem" --ignore-scripts --no-audit --no-fund --save-exact '+FILESYSTEM_PACKAGE
export const FILESYSTEM_ARGV=["node","~/.agentlink/mcp-filesystem/node_modules/@modelcontextprotocol/server-filesystem/dist/index.js","~/agentlink-workspace"]
