import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { once } from 'node:events';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { chatBudget, localHeaders } from '../focus-guard-src/shared/local-auth.mjs';
import { SnapshotManager, removeManagedSnapshot } from '../focus-guard-src/daemon/snapshot-manager.mjs';
import { createDefaultState, ensureTodayBucket } from '../focus-guard-src/shared/store.mjs';
import { createWhaleGuardDaemon } from '../src/whale-guard-entry.mjs';

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-check-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  return dir;
}

test('控制和状态要求进程令牌，扩展仅能调用指定接口，CLI 自动读取本次启动令牌', async t => {
  const dir = temp(t);
  const guard = createWhaleGuardDaemon({dataDir:dir, port:0, tickMs:0, platform:{dispose(){}}});
  await guard.start();
  const base = 'http://127.0.0.1:' + guard.port;
  const auth = {...localHeaders('guard',guard.port,dir),connection:'close'};
  const env = {...process.env, WHALE_DATA_DIR:dir, WHALE_GUARD_PORT:String(guard.port)};
  const cli = async (...args) => (await promisify(execFile)(process.execPath,['src/whale-cli.mjs',...args],{env})).stdout;
  try {
    guard.keys.extension = 'fixture-extension';
    const ext = {connection:'close',authorization:'Bearer fixture-extension',origin:'chrome-extension://'+'a'.repeat(32)};
    assert.equal((await fetch(base+'/status',{headers:{connection:'close'}})).status,403);
    assert.equal((await fetch(base+'/status',{headers:ext})).status,403);
    assert.equal((await fetch(base+'/status',{headers:auth})).status,200);
    const post = (route,headers)=>fetch(base+route,{method:'POST',headers:{...headers,connection:'close'},body:'{}'});
    assert.equal((await post('/ctrl/start-focus',{})).status,403);
    assert.equal((await post('/ctrl/start-focus',{...auth,origin:'https://example.org'})).status,403);
    assert.equal(guard.store.getState().focus.active,false);
    assert.equal((await post('/ext/heartbeat',ext)).status,200);
    assert.deepEqual(JSON.parse(await cli('status','--brief')), {
      guard:'online', petService:'not_started_or_wrong_directory', petWindow:null,
      focusActive:false, extensionConnected:true
    });
    assert.equal((await post('/ext/heartbeat',{...ext,authorization:''})).status,403);
    const beforeDashboard = structuredClone(guard.store.getState().live);
    const panel = await (await fetch(base+'/ext/dashboard',{headers:ext})).json();
    assert.equal(panel.days.length,7);
    assert.equal(panel.state,undefined);
    assert.deepEqual(guard.store.getState().live,beforeDashboard);
    assert.equal((await fetch(base+'/ext/dashboard')).status,403);
    assert.deepEqual(JSON.parse(await cli('subjects','list')), []);
    await cli('subjects','save','阅读','精读，泛读,精读');
    await cli('subjects','rename','阅读','每日阅读');
    assert.deepEqual(JSON.parse(await cli('subjects','list')), [{name:'每日阅读',keywords:['精读','泛读']}]);
    await cli('start','每日阅读','25');
    const verdict = guard.evaluateFromExtension({url:'https://www.bilibili.com/video/BV1reading',title:'精读'});
    assert.equal(verdict.decision,'allow');
    await cli('mode','companion');
    await cli('rules','add_whitelist_domain','docs.example.org');
    assert.equal(guard.store.getState().rules.supervision,'companion');
    assert.ok(guard.store.getState().rules.whitelistDomains.includes('docs.example.org'));
    assert.match(await cli('snapshots','retry'), /重试/);
  } finally { await guard.stop(); }
  await guard.start();
  try {
    assert.notEqual(guard.keys.token, auth.authorization.slice(7));
    assert.equal((await fetch(base+'/status',{headers:auth})).status,403);
    assert.equal(JSON.parse(await cli('report')).level,1);
    assert.equal(JSON.parse(await cli('subjects','list'))[0].name,'每日阅读');
    assert.deepEqual(JSON.parse(await cli('subjects','delete','每日阅读')),[]);
    assert.equal(guard.store.getState().focus.subject,'每日阅读');
    assert.equal(guard.evaluateFromExtension({url:'https://www.bilibili.com/video/BV1reading',title:'精读'}).decision,'pending_review');
  } finally { await guard.stop(); }
});

test('无窗口桌宠进程与 CLI 通过独立令牌通信', {timeout:20000}, async t => {
  const dir = temp(t);
  const server = net.createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port = server.address().port;
  await new Promise(resolve=>server.close(resolve));
  const env = {...process.env,WHALE_DATA_DIR:dir,WHALE_PET_PORT:String(port)};
  const child = spawn(process.execPath,['src/whale-pet-daemon.mjs'],{env,windowsHide:true,stdio:'ignore'});
  try {
    for (let i=0;i<120 && !fs.existsSync(path.join(dir,'pet-'+port+'.token'));i++) {
      assert.equal(child.exitCode,null);
      await sleep(50);
    }
    const base = 'http://127.0.0.1:'+port;
    assert.equal((await fetch(base+'/ctrl/status')).status,403);
    const headers = localHeaders('pet',port,dir);
    assert.equal((await fetch(base+'/ctrl/status',{headers})).status,200);
    const {stdout} = await promisify(execFile)(process.execPath,['src/whale-cli.mjs','look','deepseek'],{env});
    assert.equal(JSON.parse(stdout).skin.scheme,'deepseek');
    const brief = await promisify(execFile)(process.execPath,['src/whale-cli.mjs','status','--brief'],{env});
    assert.deepEqual(JSON.parse(brief.stdout), {
      guard:'not_started_or_wrong_directory', petService:'online', petWindow:false,
      focusActive:null, extensionConnected:null
    });
  } finally {
    if (child.exitCode === null) { const done = once(child,'exit'); child.kill(); await done; }
  }
});

test('聊天在滚动一分钟内最多六次',()=>{
  const canSend = chatBudget();
  for (let i=0;i<6;i++) assert.equal(canSend(i),true);
  assert.equal(canSend(59999),false);
  assert.equal(canSend(60000),true);
});

test('清理失效快照，保留权限失败记录，重试不会删除后来新增的照片',t=>{
  const dir = temp(t);
  const manager = new SnapshotManager(dir);
  const state = createDefaultState();
  const day = ensureTodayBucket(state);
  const store = {mutate:fn=>fn(state),getState:()=>state};
  const folder = path.join(dir,'snapshots','2026-10-01');
  fs.mkdirSync(folder,{recursive:true});
  const file = path.join(folder,'snap_121212_interval.jpg');
  const other = path.join(dir,'outside.jpg');
  const missing = path.join(folder,'snap_000000_switch.jpg');
  fs.writeFileSync(other,'untouched');
  fs.writeFileSync(file,'old');
  day.snapshots = [other,missing,file].map(path=>({path,at:1}));
  const deny = {lstatSync:fs.lstatSync,unlinkSync(){throw Object.assign(Error(),{code:'EACCES'});}};
  manager.remove = p => removeManagedSnapshot(dir,p,deny);
  assert.equal(manager.clear(store),1);
  assert.equal(day.snapshots.length,1);
  assert.equal(day.snapshots[0].deletePending,true);
  day.snapshots.push({path:missing,at:3});
  fs.writeFileSync(missing,'new');
  delete manager.remove;
  assert.equal(manager.clear(store,true),0);
  assert.equal(fs.existsSync(file),false);
  assert.equal(fs.readFileSync(missing,'utf8'),'new');
  assert.equal(fs.readFileSync(other,'utf8'),'untouched');
  day.snapshots.push({path:other,at:1});
  manager.maybePruneExpired(store);
  assert.equal(day.snapshots.length,0);
  assert.equal(fs.readFileSync(other,'utf8'),'untouched');
});
import {request} from '../console/client.mjs';

test('扩展按申请编号跟踪，批准仅放行原目标，驳回和过期不会返回', async t => {
  let guard;
  t.after(async () => { if (guard) await guard.stop(); });
  const dir = temp(t);
  guard = createWhaleGuardDaemon({dataDir:dir, port:0, tickMs:0, platform:{dispose(){}}});
  await guard.start();
  guard.keys.extension = 'fixture-extension';
  const headers = {authorization:'Bearer fixture-extension',origin:'chrome-extension://'+'a'.repeat(32)};
  const base = 'http://127.0.0.1:' + guard.port + '/ext/';
  const check = async (id, status) => {
    const res = await fetch(base+'review-status?id='+encodeURIComponent(id),{headers});
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{status});
  };
  const evaluate = async url => (await fetch(base+'evaluate',{
    method:'POST', headers, body:JSON.stringify({url,title:'沿途随拍'})
  })).json();
  const call = (name,args) => request(guard.port,name,args,dir);
  await call('start_focus',{duration_minutes:25,subject:'阅读'});
  const web = 'https://example.org/reading';
  const bili = 'https://www.bilibili.com/video/BV1GrayTest';
  const a = await evaluate(web);
  const b = await evaluate(bili);
  assert.equal(a.decision,'pending_review');
  assert.equal(b.decision,'pending_review');
  assert.notEqual(a.reviewId,b.reviewId);
  assert.equal((await evaluate(web)).reviewId,a.reviewId);
  assert.equal((await fetch(base+'review-status?id='+a.reviewId)).status,403);
  assert.equal((await fetch(base+'review-status',{headers})).status,400);
  await check(a.reviewId,'pending');
  await call('review_pending_request',{review_id:a.reviewId,decision:'approve',allow_minutes:25});
  await check(a.reviewId,'approved');
  await check(b.reviewId,'pending');
  assert.equal((await evaluate(web)).decision,'allow');
  await call('review_pending_request',{review_id:b.reviewId,decision:'reject'});
  await check(b.reviewId,'closed');
  assert.equal(guard.store.getState().pendingReviews.length,0);
  const c = await evaluate(bili);
  assert.equal(c.decision,'pending_review');
  guard.store.mutate(s => {
    s.tempPasses[0].expiresAt = Date.now()-1;
    s.pendingReviews[0].requestedAt -= 16*60000;
  });
  await check(c.reviewId,'closed');
  await check(a.reviewId,'closed');
  await assert.rejects(call('review_pending_request',{review_id:c.reviewId,decision:'approve'}), /已过期/);
  assert.notEqual((await evaluate(bili)).reviewId,c.reviewId);
});

test('桌面控制台读取统计并操作隔离的专注会话',async t=>{
 const dir=temp(t);
 const guard=createWhaleGuardDaemon({dataDir:dir, port:0, tickMs:0,platform:{dispose(){}}});
 await guard.start();
 const call=(name,args)=>request(guard.port,name,args,dir);
 try{
 const state=await call('app_poll_state');assert.equal(state.days.length,28);
 assert.equal(state.daily,undefined);
 await assert.rejects(call('unknown'));
 const saved=await call('app_preferences',{action:'subject-save',value:'示例'});
 assert.equal(saved.rules.subjects[0].name,'示例');
 const focus=await call('start_focus',{duration_minutes:25,subject:'示例'});
 assert.ok(focus.focus.remainingSeconds>1400);
 assert.ok((await call('toggle_paper_mode',{enabled:true})).focus.paperMode);
 assert.ok((await call('request_early_exit',{action:'begin'})).unlockFlow.active);
 assert.equal((await call('request_early_exit',{action:'cancel'})).unlockFlow.active,false);
 }finally{await guard.stop()}
});
