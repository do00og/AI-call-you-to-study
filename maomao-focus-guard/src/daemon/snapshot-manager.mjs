import path from 'node:path';
import { getTodayKey, pruneSnapshots, recordSnapshotMeta } from '../shared/store.mjs';

export const SNAPSHOT_INTERVAL_MS = 120_000; // 每 2 分钟定时抓拍一张轻量缩略图
export const SNAPSHOT_SWITCH_DELAY_MS = 8_000; // 切窗停留 8 秒后防抖补拍
export const SNAPSHOT_MIN_GAP_MS = 15_000; // 两次抓拍最小间隔 15 秒
export const SNAPSHOT_PRUNE_INTERVAL_MS = 10 * 60_000; // 每 10 分钟独立清理一次过期截图

export class SnapshotManager {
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

  planCapture({ now = Date.now(), snapshotSafe, idleSec, footprintLabel, activityLabel, music, hasCapturer }) {
    if (!snapshotSafe || idleSec >= 120 || !hasCapturer) return null;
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
      outPath,
      reason,
      label: footprintLabel,
      state: activityLabel,
      music: music || ''
    };
  }

  async executeCapture(task, { platform, store }) {
    if (!task || typeof platform.captureSnapshot !== 'function') return null;
    const snapRes = await platform.captureSnapshot(task.outPath);
    if (snapRes && snapRes.ok) {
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
            { now }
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
    const result = pruneSnapshots(store.getState(), { now });
    if (result.totalRemoved > 0) {
      store.mutate(() => {}, { urgent: false, markDirty: true });
    }
    return result;
  }
}
