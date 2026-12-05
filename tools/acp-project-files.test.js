'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { readSessionProject } = require('./acp-project-files.js')

test('a session project is exactly its selected real directory and an explicit allowlisted root', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'agentlink-project-'))
  try {
    const dir = path.join(temp,'work')
    const sibling = path.join(temp,'other')
    await fs.mkdir(dir)
    await fs.mkdir(sibling)
    const cwd = await fs.realpath(dir)
    const { dev, ino } = await fs.lstat(cwd)
    const scope = { cwd, dev, ino }
    await fs.writeFile(path.join(dir,'sample.txt'),'unicode: Привет')
    await fs.writeFile(path.join(dir,'image.bin'),Buffer.from([1, 0, 3]))
    await fs.writeFile(path.join(dir,'malformed.txt'),Buffer.from([255]))
    await fs.writeFile(path.join(dir,'.env'),'omitted')
    await fs.writeFile(path.join(dir,'id_ed25519'),'omitted')
    await fs.writeFile(path.join(dir,'oversized.txt'),Buffer.alloc(262145))
    await fs.writeFile(path.join(sibling,'outside.txt'),'omitted')
    await fs.mkdir(path.join(dir,'nested'))
    await fs.writeFile(path.join(dir,'nested','file.txt'),'inside local child')
    await fs.link(path.join(sibling,'outside.txt'),path.join(dir,'hardlink.txt'))
    await fs.symlink(sibling,path.join(dir,'link'),process.platform === 'win32' ? 'junction' : 'dir')
    const listing = await readSessionProject(scope,null,[temp])
    assert.deepEqual(listing.files,['hardlink.txt','image.bin','malformed.txt','nested/file.txt','oversized.txt','sample.txt'])
    assert.equal((await readSessionProject(scope,'sample.txt',[temp])).text,'unicode: Привет')
    assert.equal((await readSessionProject(scope,'nested/file.txt',[temp])).text,'inside local child')
    for (const [file,code] of [['../other/outside.txt',400],['.env',403],['id_ed25519',403],['link/outside.txt',403],['hardlink.txt',403],['image.bin',415],['malformed.txt',415],['oversized.txt',413]]) {
      await assert.rejects(readSessionProject(scope,file,[temp]),{code})
    }
    await assert.rejects(readSessionProject(null,null,[temp]),{code:403})
    await assert.rejects(readSessionProject(scope,null,[sibling]),{code:403})
    await fs.rename(dir,path.join(temp,'old-work'))
    await fs.mkdir(dir)
    await assert.rejects(readSessionProject(scope,null,[temp]),{code:409})
  } finally { await fs.rm(temp,{recursive:true,force:true}) }
})