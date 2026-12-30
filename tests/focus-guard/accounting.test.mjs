import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultState, ensureTodayBucket } from '../../focus-guard-src/shared/store.mjs';
import {
  applyFocusAccounting,
  classifyPcActivity,
  computeElapsedSeconds
} from '../../focus-guard-src/daemon/focus-accounting.mjs';

test('computeElapsedSeconds 基于真实时间差补偿跳 tick 并防止休眠暴增', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(computeElapsedSeconds(0, t0, 4), 4);
  assert.equal(computeElapsedSeconds(t0, t0 + 4_200, 4), 4);
  assert.equal(computeElapsedSeconds(t0, t0 + 12_000, 4), 12, '跳过两轮 tick 应准确补偿为 12 秒');
  assert.equal(computeElapsedSeconds(t0, t0 + 3_600_000, 4, 60), 60, '休眠唤醒应夹断到上限 60 秒');
});

test('专注期前台学习 + 后台挂着 steam.exe 不误判为分心', () => {
  const state = createDefaultState();
  state.focus.active = true;

  const cls = classifyPcActivity({
    proc: 'code.exe',
    idleSec: 5,
    runningProcesses: ['code.exe', 'steam.exe'],
    gameProcesses: ['steam.exe', 'yuanshen.exe'],
    focusActive: true,
    paperMode: false
  });

  assert.equal(cls.foregroundGame, '');
  assert.equal(cls.backgroundGame, 'steam.exe');
  assert.equal(cls.pcCategory, 'study');

  const bucket = applyFocusAccounting(state, { dtSec: 10, classification: cls });
  const today = ensureTodayBucket(state);
  assert.equal(bucket, 'focus');
  assert.equal(today.focusSeconds, 10);
  assert.equal(today.distractionSeconds, 0);
});

test('专注期前台玩游戏准确计入分心时长', () => {
  const state = createDefaultState();
  state.focus.active = true;

  const cls = classifyPcActivity({
    proc: 'yuanshen.exe',
    idleSec: 1,
    runningProcesses: ['yuanshen.exe'],
    gameProcesses: ['yuanshen.exe'],
    focusActive: true,
    paperMode: false
  });

  assert.equal(cls.foregroundGame, 'yuanshen.exe');
  assert.equal(cls.pcCategory, 'game');

  const bucket = applyFocusAccounting(state, { dtSec: 8, classification: cls });
  const today = ensureTodayBucket(state);
  assert.equal(bucket, 'distraction');
  assert.equal(today.distractionSeconds, 8);
  assert.equal(today.focusSeconds, 0);
});

test('专注期离开电脑（非纸笔模式）不虚增专注时长，纸笔模式正常累加', () => {
  const state = createDefaultState();
  state.focus.active = true;
  state.focus.paperMode = false;

  const awayCls = classifyPcActivity({
    proc: 'code.exe',
    idleSec: 180,
    runningProcesses: ['code.exe'],
    gameProcesses: ['yuanshen.exe'],
    focusActive: true,
    paperMode: false
  });
  assert.equal(awayCls.isAway, true);
  assert.equal(applyFocusAccounting(state, { dtSec: 15, classification: awayCls }), 'away');
  assert.equal(ensureTodayBucket(state).focusSeconds, 0, '离开电脑非纸笔模式不得虚增 focusSeconds');

  // 开启纸笔模式后正常累加
  state.focus.paperMode = true;
  const paperCls = classifyPcActivity({
    proc: 'code.exe',
    idleSec: 180,
    runningProcesses: ['code.exe'],
    gameProcesses: ['yuanshen.exe'],
    focusActive: true,
    paperMode: true
  });
  assert.equal(paperCls.isAway, false);
  assert.equal(applyFocusAccounting(state, { dtSec: 15, classification: paperCls }), 'focus');
  assert.equal(ensureTodayBucket(state).focusSeconds, 15);
});
