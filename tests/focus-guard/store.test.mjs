import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  FocusStore,
  createDefaultState,
  ensureTodayBucket,
  getTodayKey,
  pruneSnapshots,
  recordSnapshotMeta
} from '../../focus-guard-src/shared/store.mjs';

function makeTempDir(prefix = 'maomao-store-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('FocusStore 异步节流合并多次常规更新，避免高频同步写盘', async () => {
  const dir = makeTempDir();
  try {
    const store = new FocusStore(dir, { flushIntervalMs: 80 });
    store.load();
    const initialWrites = store.writeCount;

    for (let i = 0; i < 10; i += 1) {
      store.mutate((s) => {
        const today = ensureTodayBucket(s);
        today.focusSeconds += 4;
      });
    }

    assert.equal(store.writeCount, initialWrites, '节流窗口内不应立即同步写盘');
    await new Promise((r) => setTimeout(r, 140));
    await store.close();

    assert.equal(store.writeCount - initialWrites, 1, '10 次常规更新应合并为 1 次异步写盘');
    const persisted = new FocusStore(dir).read();
    assert.equal(ensureTodayBucket(persisted).focusSeconds, 40);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('FocusStore urgent=true 立即异步落盘且并发 flush 串行无损', async () => {
  const dir = makeTempDir();
  try {
    const store = new FocusStore(dir, { flushIntervalMs: 60_000 });
    store.load();

    store.mutate((s) => {
      s.focus.active = true;
      s.focus.subject = '控制原理';
    }, { urgent: true });

    store.mutate((s) => {
      s.rules.whitelistDomains.push('docs.ros.org');
    }, { urgent: true });

    await store.flush();
    const disk = new FocusStore(dir).read();
    assert.equal(disk.focus.active, true);
    assert.equal(disk.focus.subject, '控制原理');
    assert.ok(disk.rules.whitelistDomains.includes('docs.ros.org'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneSnapshots 跨日期严格限制全局总数 <= 200 张并优先淘汰最旧文件', () => {
  const state = createDefaultState();
  const now = new Date('2026-12-28T10:00:00+08:00').getTime();
  const yesterdayKey = getTodayKey(now - 12 * 3600_000);
  const todayKey = getTodayKey(now);

  // 昨天已有 200 张未超过 24 小时的截图
  state.daily[yesterdayKey] = {
    date: yesterdayKey,
    snapshots: Array.from({ length: 200 }, (_, idx) => ({
      at: now - 12 * 3600_000 + idx * 1000,
      time: '22:00:00',
      path: `/fake/y_${idx}.jpg`
    }))
  };

  const deletedPaths = [];
  const res = recordSnapshotMeta(
    state,
    { path: '/fake/today_0.jpg', reason: 'interval', label: '今日新图' },
    { now, unlinkFile: (p) => deletedPaths.push(p) }
  );

  const totalRemaining =
    state.daily[yesterdayKey].snapshots.length + state.daily[todayKey].snapshots.length;
  assert.equal(totalRemaining, 200, '跨天全局截图总数必须严格 <= 200');
  assert.equal(res.removedByLimit, 1);
  assert.deepEqual(deletedPaths, ['/fake/y_0.jpg'], '必须优先淘汰昨天最旧的一张截图');
});

test('pruneSnapshots 在无新增截图时也能独立清理超过 24 小时的过期截图', () => {
  const state = createDefaultState();
  const now = new Date('2026-12-28T10:00:00+08:00').getTime();
  const oldKey = '2026-12-26';
  state.daily[oldKey] = {
    date: oldKey,
    snapshots: [
      { at: now - 25 * 3600_000, path: '/fake/expired.jpg' },
      { at: now - 2 * 3600_000, path: '/fake/fresh.jpg' }
    ]
  };

  const deleted = [];
  const res = pruneSnapshots(state, { now, unlinkFile: (p) => deleted.push(p) });
  assert.equal(res.removedByAge, 1);
  assert.deepEqual(deleted, ['/fake/expired.jpg']);
  assert.equal(state.daily[oldKey].snapshots.length, 1);
  assert.equal(state.daily[oldKey].snapshots[0].path, '/fake/fresh.jpg');
});
