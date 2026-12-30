import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FocusStore, ensureTodayBucket } from '../../focus-guard-src/shared/store.mjs';
import { executeAndRecordInterventions, planFocusInterventions } from '../../focus-guard-src/daemon/intervention.mjs';

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maomao-intervene-test-'));
  const store = new FocusStore(dir, { flushIntervalMs: 60_000 });
  store.load();
  return { dir, store };
}

test('游戏进程干预先执行后记账：关闭失败时绝不谎报 game_blocked', async () => {
  const { dir, store } = makeTempStore();
  try {
    const now = Date.now();
    store.mutate((s) => {
      s.focus.active = true;
      s.focus.subject = '自选任务';
      s.focus.gameWarned = 'yuanshen.exe';
      s.focus.strikeLevel = 1; // 下一次命中将触发强杀
    });

    const plan = planFocusInterventions(store.getState(), {
      now,
      classification: { foregroundGame: 'yuanshen.exe' },
      idleSec: 0,
      phone: { connected: false, screenOn: false, shouldIntervene: false },
      phoneFriendly: '',
      dtSec: 4,
      lastGameWarningAt: 0
    });

    assert.equal(plan.processToStop, 'yuanshen.exe');
    const eventsBefore = ensureTodayBucket(store.getState()).recentEvents;
    assert.equal(eventsBefore.some((e) => e.type === 'game_blocked'), false, '执行关闭前不得提前记为已关闭');

    // 模拟 taskkill 失败
    const noticeFail = await executeAndRecordInterventions({
      store,
      platform: { stopProcess: async () => false },
      adb: { intervene: async () => ({ acted: false, ok: false }) },
      plan
    });

    const eventsAfterFail = ensureTodayBucket(store.getState()).recentEvents;
    assert.equal(eventsAfterFail.some((e) => e.type === 'game_blocked'), false);
    assert.equal(eventsAfterFail.some((e) => e.type === 'game_block_failed'), true);
    assert.match(noticeFail.message, /失败/);

    // 模拟 taskkill 成功
    const noticeOk = await executeAndRecordInterventions({
      store,
      platform: { stopProcess: async () => true },
      adb: { intervene: async () => ({ acted: false, ok: false }) },
      plan
    });

    const eventsAfterOk = ensureTodayBucket(store.getState()).recentEvents;
    assert.equal(eventsAfterOk.some((e) => e.type === 'game_blocked'), true);
    assert.match(noticeOk.message, /关掉了/);

    await store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ADB 手机干预按真实执行结果记账', async () => {
  const { dir, store } = makeTempStore();
  try {
    const now = Date.now();
    store.mutate((s) => {
      s.focus.active = true;
      s.focus.subject = '自选科目';
    });

    const plan = planFocusInterventions(store.getState(), {
      now,
      classification: { detectedGame: '' },
      idleSec: 0,
      phone: {
        connected: true,
        deviceId: '10.0.0.2:5555',
        screenOn: true,
        foregroundPackage: 'com.ss.android.ugc.aweme',
        isBlockedApp: true,
        shouldIntervene: true
      },
      phoneFriendly: '抖音',
      dtSec: 4,
      lastGameWarningAt: 0
    });

    assert.ok(plan.adbIntervention);

    await executeAndRecordInterventions({
      store,
      platform: { stopProcess: async () => false },
      adb: { intervene: async () => ({ acted: true, ok: false, error: 'device offline' }) },
      plan
    });

    const events = ensureTodayBucket(store.getState()).recentEvents;
    assert.equal(events.some((e) => e.type === 'phone_intervene_failed'), true);
    assert.equal(events.some((e) => e.type === 'phone_intervened'), false);

    await store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
