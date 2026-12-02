'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {inventory,inside,gitAction}=require('./git-workspace.js')
test('path boundaries reject siblings',()=>{const root=path.resolve('project');assert.ok(inside(root,path.join(root,'src')));assert.equal(inside(root,root+'-other'),false)})
test('Git inventory refuses disabled roots and escaping projects',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentlink-git-'))
 try{
 const root=path.join(dir,'root'),other=path.join(dir,'other');await fs.mkdir(root);await fs.mkdir(other)
 await assert.rejects(inventory(root,{roots:[]}),{status:403})
 await assert.rejects(inventory(other,{roots:[root]}),{status:403})
 await assert.rejects(inventory(root,{roots:[root],execute:async()=>other}),{status:403})
 }finally{await fs.rm(dir,{recursive:true,force:true})}
})
test('gitAction maps maxBuffer to 413 and timeouts to 504',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentlink-git-err-'))
 try{
  const repo=path.join(dir,'repo'),gitDir=path.join(repo,'.git')
  await fs.mkdir(gitDir,{recursive:true})
  const base=(fn)=>async(cwd,args)=>{
   if(args[0]==='rev-parse'&&args[1]==='--show-toplevel')return repo+'\n'
   if(args[0]==='rev-parse'&&args[2]==='--git-common-dir')return gitDir+'\n'
   return fn(cwd,args)
  }
  await assert.rejects(
   gitAction(repo,{action:'diff'},{roots:[dir],execute:base(()=>{throw Object.assign(new Error('stdout maxBuffer length exceeded'),{code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'})})}),
   {status:413},
  )
  await assert.rejects(
   gitAction(repo,{action:'diff'},{roots:[dir],execute:base(()=>{throw Object.assign(new Error('Command failed'),{killed:true,signal:'SIGTERM'})})}),
   {status:504},
  )
  await assert.rejects(
   gitAction(repo,{action:'log'},{roots:[dir],execute:base(()=>{throw Object.assign(new Error('ETIMEDOUT'),{code:'ETIMEDOUT'})})}),
   {status:504},
  )
 }finally{await fs.rm(dir,{recursive:true,force:true})}
})
test('read-only diff/log/files actions run in parallel without 409 while mutations stay exclusive',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentlink-git-par-'))
 try{
  const repo=path.join(dir,'repo'),gitDir=path.join(repo,'.git')
  await fs.mkdir(gitDir,{recursive:true})
  let releaseDiff,diffRunning=0,maxConcurrentDiff=0
  const gate=new Promise((r)=>{releaseDiff=r})
  const execute=async(cwd,args)=>{
   if(args[0]==='rev-parse'&&args[1]==='--show-toplevel')return repo+'\n'
   if(args[0]==='rev-parse'&&args[2]==='--git-common-dir')return gitDir+'\n'
   if(args.includes('diff')){
    diffRunning++;maxConcurrentDiff=Math.max(maxConcurrentDiff,diffRunning)
    if(diffRunning===2)releaseDiff()
    await gate
    diffRunning--
    return 'diff-ok'
   }
   if(args[0]==='log')return 'abc init'
   if(args[0]==='ls-files')return 'a.ts\0'
   if(args.includes('add')){await new Promise((r)=>setTimeout(r,40));return ''}
   return ''
  }
  const [d1,d2,log,files]=await Promise.all([
   gitAction(repo,{action:'diff'},{roots:[dir],execute}),
   gitAction(repo,{action:'diff',staged:true},{roots:[dir],execute}),
   gitAction(repo,{action:'log'},{roots:[dir],execute}),
   gitAction(repo,{action:'files'},{roots:[dir],execute}),
  ])
  assert.equal(maxConcurrentDiff,2)
  assert.equal(d1.text,'diff-ok')
  assert.equal(d2.text,'diff-ok')
  assert.equal(log.text,'abc init')
  assert.deepEqual(files,{files:['a.ts'],truncated:false})
  const m1=gitAction(repo,{action:'stage',file:'a.ts'},{roots:[dir],execute})
  const m2=gitAction(repo,{action:'stage',file:'a.ts'},{roots:[dir],execute})
  const settled=await Promise.allSettled([m1,m2])
  assert.equal(settled.filter((s)=>s.status==='fulfilled').length,1)
  assert.equal(settled.filter((s)=>s.status==='rejected'&&s.reason?.status===409).length,1)
 }finally{await fs.rm(dir,{recursive:true,force:true})}
})
test('worktree supports optional validated baseBranch and defaults to HEAD',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'agentlink-git-wt-'))
 try{
  const repo=path.join(dir,'repo'),gitDir=path.join(repo,'.git')
  await fs.mkdir(gitDir,{recursive:true})
  const calls=[]
  const execute=async(cwd,args)=>{
   calls.push(args)
   if(args[0]==='rev-parse'&&args[1]==='--show-toplevel')return repo+'\n'
   if(args[0]==='rev-parse'&&args[2]==='--git-common-dir')return gitDir+'\n'
   if(args[0]==='for-each-ref')return 'main\nrelease/0.27\norigin/main\n'
   return ''
  }
  const withBase=await gitAction(repo,{action:'worktree',branch:'feat/from-release',baseBranch:'release/0.27'},{roots:[dir],execute})
  assert.equal(withBase.branch,'feat/from-release')
  assert.equal(withBase.baseBranch,'release/0.27')
  const wtAdd=calls.find((a)=>a[0]==='worktree'&&a[1]==='add')
  assert.equal(wtAdd[5],'release/0.27')

  const defaultBase=await gitAction(repo,{action:'worktree',branch:'feat/default'},{roots:[dir],execute})
  assert.equal(defaultBase.baseBranch,'HEAD')
  const wtAddDefault=calls.filter((a)=>a[0]==='worktree'&&a[1]==='add').at(-1)
  assert.equal(wtAddDefault[5],'HEAD')

  await assert.rejects(gitAction(repo,{action:'worktree',branch:'feat/bad',baseBranch:'../escape'},{roots:[dir],execute}),{status:400})
  await assert.rejects(gitAction(repo,{action:'worktree',branch:'feat/missing',baseBranch:'no-such-branch'},{roots:[dir],execute}),{status:404})
 }finally{await fs.rm(dir,{recursive:true,force:true})}
})
