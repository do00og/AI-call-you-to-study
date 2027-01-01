import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDefaultState, startSession, ensureTodayBucket, completeSession, recordActivityFootprint } from '../../focus-guard-src/shared/store.mjs';
import { studyReport } from '../../focus-guard-src/shared/report.mjs';
import { FocusGuardDaemon } from '../../focus-guard-src/daemon/server.mjs';
import { planFocusInterventions, executeAndRecordInterventions } from '../../focus-guard-src/daemon/intervention.mjs';
import { classifyPcActivity, applyFocusAccounting } from '../../focus-guard-src/daemon/focus-accounting.mjs';

const base = new Date(2026, 9, 10, 14).getTime();

test('纸笔模式保留已有设置，显式 false 清除', () => {
  const s = createDefaultState();
  s.focus.paperMode = true;
  startSession(s, {}, base);
  assert.equal(s.focus.paperMode, true);
  completeSession(s, s.focus.endsAt);
  startSession(s, {paper_mode:false}, base + 3600000);
  assert.equal(s.focus.paperMode, false);
});

test('六分钟学习、四分钟离开只计六分钟，零有效时间不回退到计划时长', () => {
  const s = createDefaultState();
  for (const [index, study] of [360, 0].entries()) {
    const start = base + index * 600000;
    startSession(s, {duration_minutes:10}, start);
    for (const [dtSec, isAway] of [[study,false],[600-study,true]]) {
      applyFocusAccounting(s,{dtSec,classification:{isAway},now:start});
      recordActivityFootprint(s,'private title',dtSec,start);
    }
    completeSession(s,s.focus.endsAt);
    const last = ensureTodayBucket(s,base).sessionHistory.at(-1);
    assert.equal(last.focusSeconds,study);
    assert.equal(last.awaySeconds,600-study);
    assert.equal(last.plannedSeconds,600);
  }
  assert.equal(ensureTodayBucket(s,base).focusSeconds,360);
});

test('监督分级，后台提醒不升级，其他设备的警告不跳过游戏首次提醒', () => {
  for (const mode of ['normal','companion','strict']) {
    const s = startSession(createDefaultState(),{},base);
    s.rules.supervision = mode;
    let lastGameWarningAt = 0;
    const run = (proc,sec,phone={}) => {
      const classification = classifyPcActivity({proc,runningProcesses:['steam.exe'],gameProcesses:s.rules.gameProcesses});
      const plan = planFocusInterventions(s,{now:base+sec*1000,classification,idleSec:0,phone,dtSec:4,lastGameWarningAt});
      lastGameWarningAt = plan.nextGameWarningAt;
      return plan;
    };
    const first = run('code.exe',0);
    assert.equal(Boolean(first.desktopNotice),mode !== 'companion');
    assert.equal(run('code.exe',16).processToStop,mode === 'strict' ? 'steam.exe' : null);
    if (mode !== 'strict') assert.equal(s.focus.strikeLevel,0);
    s.focus.strikeLevel = 2;
    assert.equal(run('cs2.exe',32).processToStop,null);
    assert.equal(run('cs2.exe',48).processToStop,mode === 'companion' ? null : 'cs2.exe');
    const phone = run('code.exe',64,{connected:true,screenOn:true,shouldIntervene:true});
    assert.equal(Boolean(phone.adbIntervention),mode !== 'companion');
  }
});

test('汇总不含标题或截图，成长读取历史，推荐只参考近 28 天完整轮次', () => {
  const s = createDefaultState();
  const old = ensureTodayBucket(s,base-35*86400000);
  old.focusSeconds = 3600;
  assert.equal(studyReport(s,base).minutes,25);
  const today = ensureTodayBucket(s,base);
  today.snapshots.push({path:'private'});
  for (let i=0;i<3;i++) {
    const start = base - (2-i)*86400000;
    startSession(s,{duration_minutes:50,subject:'private'},start);
    applyFocusAccounting(s,{dtSec:3000,classification:{},now:start});
    completeSession(s,s.focus.endsAt);
  }
  const report = studyReport(s,base+3000000);
  assert.equal(report.minutes,90);
  assert.equal(report.rest,15);
  assert.equal(report.level,4);
  assert.equal(report.recentSeconds,9000);
  assert.equal(report.hour,14);
  assert.doesNotMatch(JSON.stringify(report),/private/);
});

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'guard-test-'));
  const platform = {
    pollActivity:async()=>({processName:'code.exe',hwnd:'123',title:'lesson',idleSeconds:0}),
    notifyDesktop:async()=>true,dispose(){}
  };
  const daemon = new FocusGuardDaemon(dir,{port:0,tickMs:0,platform,adb:{checkStatus:async()=>({connected:false})}});
  await daemon.start();
  t.after(async()=>{await daemon.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const request = (route,body) => fetch('http://127.0.0.1:'+daemon.port+'/ctrl/'+route,{
    method:'POST',headers:{authorization:'Bearer '+daemon.keys.token},body:JSON.stringify(body)
  });
  const post = (route,body) => request(route,body).then(r=>r.json());
  return {daemon,platform,state:daemon.store.getState(),post,request};
}

test('自由专注跨午夜手动结束，补齐末段，不重复计时或参与时长推荐', async t => {
  const {daemon,state,post} = await fixture(t);
  const midnight = new Date(2026,9,11).getTime();
  let now = midnight - 58000;
  t.mock.method(Date, 'now', () => now);
  daemon.lastTickWallAt = now;
  const result = await post('start-focus', {open_ended:true,subject:'阅读'});
  assert.equal(result.ok,true);
  assert.equal(result.duration,null);
  assert.equal(state.focus.endsAt,null);
  assert.equal(state.focus.startedAt,now);
  const started_at = now;
  now = midnight + 1000;
  await daemon.tick(now);
  assert.equal(state.focus.focusedSec,59);
  assert.equal(state.focus.active,true);
  now += 2000;
  const finished = await post('finish-focus',{started_at});
  assert.equal(finished.focusSeconds,61);
  assert.equal(state.focus.active,false);
  await daemon.tick(now + 4000);
  assert.equal(ensureTodayBucket(state,midnight-1).focusSeconds,58);
  const day = ensureTodayBucket(state,midnight);
  assert.equal(day.focusSeconds,3);
  assert.equal(day.completedSessions,1);
  assert.equal(day.sessionHistory.length,1);
  const session = day.sessionHistory[0];
  assert.equal(session.completed,true);
  assert.equal(session.openEnded,true);
  assert.equal(session.plannedSeconds,null);
  assert.equal(session.focusSeconds,61);
  assert.equal(session.endedAt,now);
  const report = studyReport(state,now);
  assert.equal(report.xp,1);
  assert.equal(report.sampleSize,0);
});

test('自由专注拒绝重复开始、重复完成、过期请求和手动完成倒计时', async t => {
  const {state,post,request} = await fixture(t);
  let now = base;
  t.mock.method(Date, 'now', () => now);
  async function conflict(route,body) {
    const response = await request(route,body);
    assert.equal(response.status,409);
    assert.equal((await response.json()).ok,false);
  }
  const free = {open_ended:true,subject:'阅读'};
  await post('start-focus',free);
  await conflict('start-focus',{subject:'新任务'});
  assert.equal(state.focus.subject,'阅读');
  now += 2000;
  const first = {started_at:base};
  assert.equal((await post('finish-focus',first)).ok,true);
  await conflict('finish-focus',first);
  await post('start-focus',free);
  await conflict('finish-focus',first);
  assert.equal(state.focus.active,true);
  assert.equal(state.focus.startedAt,now);
  assert.equal(ensureTodayBucket(state,now).completedSessions,1);
  const second = {started_at:now};
  now += 2000;
  assert.equal((await post('finish-focus',second)).ok,true);
  await post('start-focus',{duration_minutes:25});
  await conflict('finish-focus',{started_at:now});
  await conflict('start-focus',free);
  assert.equal(state.focus.active,true);
  assert.equal(state.focus.endsAt,now+25*60000);
  assert.equal(ensureTodayBucket(state,now).sessionHistory.length,2);
});

test('自由专注末段从已记账时间起算，前台游戏和离开不计入有效专注', async t => {
  const {daemon,state,post,platform} = await fixture(t);
  let now = base;
  t.mock.method(Date, 'now', () => now);
  const game = {processName:'cs2.exe',idleSeconds:0};
  state.rules.gameProcesses = [game.processName];
  platform.pollActivity = async () => game;
  daemon.lastTickWallAt = base;
  state.daemon.lastTickAt = base;
  state.daemon.accountedUntil = base+1000;
  await post('start-focus',{open_ended:true});
  state.live.pcProcessName = game.processName;
  now += 3000;
  await post('finish-focus',{started_at:base});
  const day = ensureTodayBucket(state,now);
  assert.equal(day.sessionHistory[0].distractionSeconds,2);
  now += 1000;
  await daemon.tick(now);
  assert.equal(day.distractionSeconds,3);
  await post('start-focus',{open_ended:true});
  state.live.pcProcessName = 'code.exe';
  state.live.pcIdleSeconds = 120;
  now += 3000;
  await post('finish-focus',{started_at:base+4000});
  assert.equal(day.sessionHistory[1].awaySeconds,3);
  assert.equal(day.focusSeconds,0);
});

test('跨午夜分桶，结束 tick 只计截止时间之前的秒数',async t=>{
  const {daemon,state} = await fixture(t);
  const midnight = new Date(2026,9,11).getTime();
  startSession(state,{},midnight-2000);
  state.focus.endsAt = midnight+2000;
  daemon.lastTickWallAt = midnight-3000;
  await daemon.tick(midnight+4000);
  const today = ensureTodayBucket(state,midnight);
  assert.equal(ensureTodayBucket(state,midnight-1).focusSeconds,2);
  assert.equal(today.focusSeconds,2);
  assert.equal(today.sessionHistory[0].focusSeconds,4);
  assert.equal(today.completedSessions,1);
  assert.equal(state.focus.active,false);
});

test('窗口快照默认关闭，排除、暂停、恢复、清空和在途取消均生效',async t=>{
  const {daemon,state,post,platform} = await fixture(t);
  const prefs = (action,value)=>post('preferences',{action,value});
  let calls = 0;
  const now = Date.now();
  const capture = async id=>{
    calls++;
    const claim = await post('claim-snapshot',{id});
    assert.equal(claim.hwnd,'123');
    assert.equal((await post('claim-snapshot',{id})).ok,false);
    return {ok:true,jpeg:Buffer.from([255,216,255,217]).toString('base64')};
  };
  platform.captureSnapshot = capture;
  await daemon.tick(now);
  assert.equal(calls,0);
  assert.equal((await prefs('mode','invalid')).ok,false);
  await prefs('mode','companion');
  assert.equal(state.rules.supervision,'companion');
  await prefs('capture','on');
  await prefs('exclude','Code, WECHAT.EXE');
  await daemon.tick(now+4000);
  assert.equal(calls,0);
  await prefs('exclude','');
  await prefs('capture','pause');
  await daemon.tick(now+8000);
  assert.equal(calls,0);
  await prefs('capture','on');
  await daemon.tick(now+12000);
  const file = state.live.lastSnapshotPath;
  assert.equal(fs.existsSync(file),true);
  platform.captureSnapshot = async id=>{
    const result = await capture(id);
    await prefs('clear','confirm');
    return result;
  };
  await daemon.tick(now+130000);
  assert.equal(calls,2);
  assert.equal(fs.existsSync(file),false);
  assert.equal(state.live.lastSnapshotPath,'');
  assert.equal(Object.values(state.daily).flatMap(d=>d.snapshots).length,0);
});

test('普通模式执行前重新核对前台 PID，同名窗口切换后取消操作', async t => {
  const {daemon,state,platform} = await fixture(t);
  startSession(state, {});
  let stopped;
  platform.stopProcess = async (name,pid) => { stopped = [name,pid]; return true; };
  const run = async pid => {
    platform.pollActivity = async () => ({ processName: 'steam.exe', pid });
    await executeAndRecordInterventions({
      store: daemon.store, platform, plan: { processToStop:'steam.exe', foregroundPid:123 }
    });
  };
  await run(456);
  assert.equal(stopped, undefined);
  await run(123);
  assert.deepEqual(stopped, ['steam.exe',123]);
});

test('采集超时后可返回兜底结果并清理挂起请求', {timeout:1500}, async () => {
  const { Win32PlatformAdapter } = await import('../../focus-guard-src/daemon/platform/win32.mjs');
  const adapter = new Win32PlatformAdapter();
  adapter.worker = {stdin:{ writable:true, write(){} },kill(){}};
  assert.equal(await adapter.sendWorkerCmd('POLL', 15, 'timeout'), 'timeout');
  assert.equal(adapter.pendingResolve,null);
  assert.equal(adapter.worker,null);
});

test('B 站游戏分区内的学习白噪音/环境音自动放行，但游戏实况仍被拦截', async () => {
  const { evaluateBilibiliPage } = await import('../../focus-guard-src/shared/rules.mjs');
  const ambient = evaluateBilibiliPage({
    url: 'https://www.bilibili.com/video/BV1outerwilds',
    title: '《星际拓荒Outer Wilds》白噪音/环境音：篝火声| 风雨声| 雷声| 鸟鸣声| 乐器声',
    zone: '游戏轻剪辑',
    focusSubject: '自选科目'
  });
  assert.equal(ambient.decision, 'allow');

  const gameplay = evaluateBilibiliPage({
    url: 'https://www.bilibili.com/video/BV1gameplay01',
    title: '《星际拓荒Outer Wilds》实况解说 雨声环境音太棒了',
    zone: '单机游戏',
    focusSubject: '自选科目'
  });
  assert.equal(gameplay.decision, 'block');
});
