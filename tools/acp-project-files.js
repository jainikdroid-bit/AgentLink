'use strict'
// Explicit launcher scope, bound to the ACP process that opened this directory.
// This is a read-only viewer for trusted projects, not a sandbox for the agent.
const fs = require('node:fs/promises')
const path = require('node:path')
const { constants } = require('node:fs')
const { inside, safeRelative } = require('./git-workspace.js')
const { homedir } = require('node:os')
const maxBytes = 256 * 1024
const ignored = /^(?:node_modules|vendor|dist|build|target|coverage|__pycache__|venv|secrets?|credentials?|private[-_]?keys?|keystore|id_(?:rsa|ed25519|ecdsa|dsa))(?:\.|$)/i
const privateSuffix = /\.(?:pem|pfx|p12|key|keystore|jks|kdbx|kubeconfig|sqlite[0-9]?|db)$/i
const allowedRoots = () => String(process.env.AGENTLINK_GIT_ROOTS || '').split(path.delimiter).filter(r => path.isAbsolute(r))
const err = (code, message) => Object.assign(new Error(message), { code })
const same = (a,b) => a.dev === b.dev && a.ino === b.ino
function visible(part) { return !part.startsWith('.') && !/[\u202a-\u202e\u2066-\u2069]/u.test(part) && !ignored.test(part) && !privateSuffix.test(part) }
function validRelative(file) {
  try { if (typeof file !== 'string' || Buffer.byteLength(file) > 1024) throw Error(); return safeRelative(file) } catch { throw err(400, 'invalid relative project path') }
}
async function resolve(scope, roots) {
  if (!scope?.cwd || !roots.length) throw err(403, 'project files require an explicit folder inside launcher-configured roots')
  const cwd = await fs.realpath(scope.cwd).catch(() => { throw err(409, 'project folder changed') })
  const info = await fs.lstat(cwd).catch(() => { throw err(409, 'project folder changed') })
  if (cwd !== scope.cwd || !info.isDirectory() || !same(info,scope)) throw err(409, 'project folder changed')
  const home = await fs.realpath(homedir()).catch(() => '')
  if (cwd === path.parse(cwd).root || (home && inside(cwd, home))) throw err(403, 'select a project folder, not a home or system root')
  const permitted = (await Promise.all(roots.map(r => fs.realpath(r).catch(() => null)))).filter(Boolean)
  if (!permitted.some(r => inside(r,cwd))) throw err(403, 'project folder outside configured roots')
  return cwd
}
async function list(cwd) {
  const files = []
  const pending = ['']
  let inspected = 0, directories = 0, truncated = false
  while (pending.length && !truncated) {
    const rel = pending.shift()
    if (++directories > 120) { truncated = true; break }
    const dir = path.join(cwd, rel)
    try {
      if ((await fs.realpath(dir)) !== dir) continue
      const entries = await fs.opendir(dir)
      for await (const entry of entries) {
        if (++inspected > 4000 || files.length >= 400) { truncated = true; break }
        if (!visible(entry.name)) continue
        const child = rel ? rel + '/' + entry.name : entry.name
        try { validRelative(child) } catch { continue }
        if (entry.isDirectory()) {
          if (child.split('/').length < 10 && pending.length < 120) pending.push(child)
          else truncated = true
        } else if (entry.isFile()) files.push(child)
      }
    } catch (e) {
      if (!rel) throw err(409, 'project folder is no longer available')
      if (!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(e?.code)) throw e
    }
  }
  return { files: files.sort((a,b) => a.localeCompare(b)), truncated }
}
async function read(cwd, file) {
  validRelative(file)
  const parts = file.split('/')
  if (parts.length > 10 || !parts.every(visible)) throw err(403, 'this path is not available in the project viewer')
  let current = cwd
  let info
  for (const [i, part] of parts.entries()) {
    current = path.join(current,part)
    info = await fs.lstat(current).catch(() => { throw err(404, 'project file not found') })
    if (info.isSymbolicLink() || (i < parts.length - 1 && !info.isDirectory())) throw err(403, 'linked paths are not available in the project viewer')
  }
  const normalized = await fs.realpath(current).catch(() => { throw err(404, 'project file not found') })
  if (normalized !== current || !inside(cwd,normalized) || !info.isFile() || info.nlink !== 1) throw err(403, 'linked or non-regular files are not available in the project viewer')
  if (info.size > maxBytes) throw err(413, 'project file exceeds the preview limit')
  let handle
  try {
    handle = await fs.open(current, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    const after = await handle.stat()
    if (!same(info, after) || !after.isFile() || after.nlink !== 1 ||
        await fs.realpath(current) !== current) throw err(409, 'project file changed while opening')
    const data = Buffer.alloc(maxBytes + 1)
    let offset = 0
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > maxBytes) throw err(413, 'project file exceeds the preview limit')
    const content = data.subarray(0,offset)
    if (content.includes(0)) throw err(415, 'file is not UTF-8 text')
    try { return new TextDecoder('utf-8',{fatal:true}).decode(content) }
    catch { throw err(415, 'file is not UTF-8 text') }
  } catch (e) {
    if (Number.isInteger(e?.code)) throw e
    throw err(409, 'project file changed while opening')
  } finally { await handle?.close() }
}
async function readSessionProject(scope, file, roots = allowedRoots()) {
  const cwd = await resolve(scope,roots)
  const result = file === null ? await list(cwd) : { file, text: await read(cwd,file) }
  // Reject a project root swap before returning any result.
  await resolve(scope, roots)
  return { cwd, ...result }
}
module.exports = { readSessionProject }
