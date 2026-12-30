import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getTodayKey, pruneSnapshots, recordSnapshotMeta } from '../shared/store.mjs';

export const SNAPSHOT_INTERVAL_MS = 120_000; // 每 2 分钟定时抓拍一张轻量缩略图
export const SNAPSHOT_SWITCH_DELAY_MS = 8_000; // 切窗停留 8 秒后防抖补拍
export const SNAPSHOT_MIN_GAP_MS = 15_000; // 两次抓拍最小间隔 15 秒
export const SNAPSHOT_PRUNE_INTERVAL_MS = 10 * 60_000; // 每 10 分钟独立清理一次过期截图

export function canCapture(rules, proc) {
  return Boolean(proc && rules.snapshotsEnabled === true && !rules.snapshotsPaused &&
    !rules.snapshotExcludedApps.some(name => name.replace(/\.exe$/i, '') === proc.toLowerCase().replace(/\.exe$/i, '')));
}

// All deletion paths share this policy. Drop untrusted references without touching their targets.
export function removeManagedSnapshot(dataDir, filePath, io = fs) {
  const invalid = () => {
    console.warn('[snapshots] 已忽略异常路径，仅清理索引');
    return true;
  };
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || filePath.includes('\0')) return invalid();
  const root = path.resolve(dataDir, 'snapshots');
  const file = path.resolve(filePath);
  const dir = path.dirname(file);
  if (path.dirname(dir) !== root || !/^\d{4}-\d{2}-\d{2}$/.test(path.basename(dir)) ||
      !/^snap_\d{6}_(switch|interval)\.jpg$/.test(path.basename(file))) return invalid();
  try {
    for (const entry of [root, dir, file]) {
      const stat = io.lstatSync(entry);
      if (stat.isSymbolicLink() || (entry === file ? !stat.isFile() : !stat.isDirectory())) return invalid();
    }
    io.unlinkSync(file);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT') return true;
    console.warn('[snapshots] 文件删除失败，保留记录供重试', err.code);
    return false;
  }
}

export class SnapshotManager {
  generation = 0;
  pending = null;

  invalidate() {
    this.generation++;
    this.pending = null;
  }

  claim(id) {
    const task = this.pending;
    if (!id || task?.id !== id) return null;
    this.pending = null;
    return { hwnd: task.hwnd, title: task.title };
  }

  clear(store, retryOnly = false) {
    this.invalidate();
    let failures = 0;
    store.mutate(state => {
      for (const day of Object.values(state.daily)) {
        day.snapshots = (day.snapshots || []).filter(snap => {
          if (retryOnly && !snap?.deletePending) return true;
          if (this.remove(snap?.path)) return false;
          snap.deletePending = true;
          failures++;
          return true;
        });
      }
      const latest = Object.values(state.daily).flatMap(day => day.snapshots || [])
        .reduce((last, item) => item?.at > (last?.at || 0) ? item : last, null);
      state.live.lastSnapshotAt = latest?.at || 0;
      state.live.lastSnapshotPath = latest?.path || '';
    }, { urgent: true });
    return failures;
  }

  remove(file) {
    return removeManagedSnapshot(this.dataDir, file);
  }

  constructor(dataDir) {
    this.dataDir = dataDir;
    this.lastSnapAt = 0;
    this.lastPruneAt = 0;
    this.lastWindowKey = '';
    this.windowChangedAt = 0;
    this.windowSnapped = false;
    this.recentSwitchTimes = [];
  }

  trackWindowSwitch(proc, footprintLabel, now = Date.now()) {
    const winKey = `${proc}|${footprintLabel}`;
    if (winKey !== this.lastWindowKey && footprintLabel) {
      this.lastWindowKey = winKey;
      this.windowChangedAt = now;
      this.windowSnapped = false;
      this.recentSwitchTimes.push(now);
    }
    this.recentSwitchTimes = this.recentSwitchTimes.filter((t) => now - t < 120_000);
    return this.recentSwitchTimes.length;
  }

  planCapture({ now = Date.now(), rules, proc, hwnd, title, snapshotSafe, idleSec, footprintLabel, activityLabel, music, hasCapturer }) {
    if (!canCapture(rules, proc) || !hwnd || !title || !snapshotSafe || idleSec >= 120 || !hasCapturer) return null;
    const dueInterval = now - this.lastSnapAt >= SNAPSHOT_INTERVAL_MS;
    const dueSwitch =
      !this.windowSnapped &&
      this.windowChangedAt > 0 &&
      now - this.windowChangedAt >= SNAPSHOT_SWITCH_DELAY_MS &&
      now - this.lastSnapAt >= SNAPSHOT_MIN_GAP_MS;

    if (!dueInterval && !dueSwitch) return null;

    const reason = dueInterval ? 'interval' : 'switch';
    const stamp = new Date(now).toTimeString().slice(0, 8).replace(/:/g, '');
    const outPath = path.join(this.dataDir, 'snapshots', getTodayKey(now), `snap_${stamp}_${reason}.jpg`);
    return {
      id: randomUUID(), generation: this.generation, hwnd, title, proc, outPath,
      reason,
      label: footprintLabel,
      state: activityLabel,
      music: music || ''
    };
  }

  async executeCapture(task, { platform, store }) {
    if (!task || typeof platform.captureSnapshot !== 'function') return null;
    const allowed = () => task.generation === this.generation && canCapture(store.getState().rules, task.proc);
    if (!allowed()) return null;
    this.pending = task;
    let response;
    try { response = await platform.captureSnapshot(task.id); }
    finally { this.pending = null; }
    // 只有守护进程可以落盘。等待截图期间暂停、清空或修改排除名单会丢弃本次结果。
    if (allowed() && response?.ok && response.jpeg) {
      const jpg = Buffer.from(response.jpeg, 'base64');
      if (jpg[0] !== 255 || jpg[1] !== 216) return null;
      fs.mkdirSync(path.dirname(task.outPath), { recursive: true });
      try {
        fs.writeFileSync(task.outPath, jpg, { flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') return null;
        throw error;
      }
      const snapRes = { ok: true, path: task.outPath, bytes: jpg.length };
      const now = Date.now();
      this.lastSnapAt = now;
      this.windowSnapped = true;
      store.mutate(
        (s) => {
          recordSnapshotMeta(
            s,
            {
              path: snapRes.path || task.outPath,
              reason: task.reason,
              label: task.label,
              state: task.state,
              music: task.music,
              bytes: snapRes.bytes || 0
            },
            { now, unlinkFile: file => this.remove(file) }
          );
        },
        { urgent: true }
      );
      return snapRes;
    }
    return null;
  }

  /**
   * 独立定时清理过期截图，不再依赖新增截图触发
   */
  maybePruneExpired(store, now = Date.now()) {
    if (now - this.lastPruneAt < SNAPSHOT_PRUNE_INTERVAL_MS) return null;
    this.lastPruneAt = now;
    const result = pruneSnapshots(store.getState(), { now, unlinkFile: file => this.remove(file) });
    if (result.totalRemoved > 0 || result.failures) {
      store.mutate(() => {}, { urgent: false, markDirty: true });
    }
    return result;
  }
}
