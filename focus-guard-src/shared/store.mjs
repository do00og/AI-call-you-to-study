import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { runtime } from './local-auth.mjs';
import { DEFAULT_GAME_PROCESSES, DEFAULT_ANDROID_BLOCKED_APPS, hashDomain } from './rules.mjs';

export const DAEMON_PORT = Number(process.env.WHALE_GUARD_PORT || 17430);
export const DAEMON_URL = `http://127.0.0.1:${DAEMON_PORT}`;
export const COOLDOWN_SECONDS = 180; // 3 分钟高摩擦防反悔冷却期
export const DEFAULT_FLUSH_INTERVAL_MS = 15_000;
export const SNAPSHOT_MAX_AGE_MS = 24 * 3600_000;
export const SNAPSHOT_MAX_TOTAL = 200;

export function resolveDataDir(cliArgs = process.argv) {
  for (const arg of cliArgs) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) return val;
    }
  }
  return runtime;
}

export function getTodayKey(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function createDefaultState() {
  return {
    schemaVersion: 1,
    daemon: {
      pid: null,
      startedAt: null,
      lastTickAt: null,
      platform: process.platform
    },
    focus: {
      active: false,
      subject: '',
      goalNote: '',
      startedAt: null,
      endsAt: null,
      openEnded: false,
      durationMinutes: 50,
      paperMode: false,
      phoneIsolated: false,
      gameWarned: "",
      backgroundNotified: "",
      focusedSec: 0,
      distractedSec: 0,
      awaySec: 0,
      strikeLevel: 0, // 0=正常, 1=轻度提醒, 2=弹窗遮罩/关闭, 3=严格拦截
      distractionCountInSession: 0,
      lastReminderAt: 0,
      sessionActivities: {},
      sessionTimeline: []
    },
    unlockFlow: {
      active: false,
      purpose: null, // 'early_exit' | 'modify_shield'
      startedAt: null,
      readyAt: null,
      challenge: null, // { questions, pledge }
      cooldownSeconds: COOLDOWN_SECONDS
    },
    live: {
      pcWindowTitle: '',
      pcProcessName: '',
      pcCategory: 'idle', // 'study' | 'distraction' | 'game' | 'idle'
      pcIdleSeconds: 0,
      browserUrl: '',
      browserTitle: '',
      browserDomain: '',
      extensionLastHeartbeat: 0,
      extensionConnected: false,
      adbConnected: false,
      adbDeviceId: '',
      adbScreenOn: false,
      adbForegroundPackage: '',
      adbForegroundLabel: '',
      adbWasConnectedInFocus: false,
      currentMusic: '',
      activityState: 'idle',
      activityStateLabel: '待命中',
      continuousFocusSeconds: 0,
      lastSnipAt: 0,
      lastSnapshotAt: 0,
      lastSnapshotPath: '',
      mood: 'happy', // 'happy' | 'alert' | 'strict' | 'proud'
      lastIdleCheckAt: 0
    },
    rules: {
      subjects: [],
      supervision: "normal",
      snapshotsEnabled: false,
      snapshotsPaused: false,
      snapshotExcludedApps: [],
      gameProcesses: [...DEFAULT_GAME_PROCESSES],
      whitelistDomains: [],
      blacklistDomains: [],
      whitelistUploaders: [],
      customNsfwHashes: [], // SHA-256 哈希，不存明文
      androidBlockedApps: { ...DEFAULT_ANDROID_BLOCKED_APPS },
      androidWhitelistApps: [],
      adbStrictWhitelistMode: true,
      adbLastWirelessTarget: '',
      bilibiliPurifyEnabled: true,
      nsfw24hShieldEnabled: true,
      unknownSite24hGateEnabled: true,
      idleCheckMinutes: 5,
      adbInterventionEnabled: true
    },
    pendingReviews: [], // 灰区待审队列，交由 Antigravity 主猫猫审理
    tempPasses: [],     // 主猫猫签发的限时放行条
    daily: {}           // { 'YYYY-MM-DD': { focusSeconds, distractionSeconds, phoneDistractionSeconds, completedSessions, shieldBlockedCount, escapeEvents: [], ... } }
  };
}

/**
 * 单一写入者友好的状态存储：
 * - 守护进程常驻模式下使用 load() / getState() / mutate(fn, { urgent }) / flush() / close()
 * - 常规变更仅标记脏位并按 flushIntervalMs 异步节流落盘；关键事件 (urgent: true) 立即异步排队落盘
 * - 同一时刻仅有一个异步原子写盘在执行，彻底消除同步写盘阻塞与并发覆盖
 * - 保留同步 read() / write() / update() 供离线脚本或单测兜底
 */
export class FocusStore {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir || resolveDataDir();
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.filePath = path.join(this.dataDir, 'state.json');
    this.flushIntervalMs = Math.max(50, Number(options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS));
    this.state = null;
    this.dirty = false;
    this.revision = 0;
    this.flushedRevision = 0;
    this.flushTimer = null;
    this.flushPromise = null;
    this.writeCount = 0;
  }

  read() {
    try {
      if (!fs.existsSync(this.filePath)) {
        const init = createDefaultState();
        this.write(init);
        return init;
      }
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return mergeDefaults(createDefaultState(), parsed);
    } catch {
      const fallback = createDefaultState();
      this.write(fallback);
      return fallback;
    }
  }

  write(state) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
    this.state = state;
    this.dirty = false;
    this.flushedRevision = this.revision;
    this.writeCount += 1;
    return state;
  }

  update(mutator) {
    const state = this.read();
    ensureTodayBucket(state);
    const result = mutator(state);
    this.write(state);
    return result !== undefined ? result : state;
  }

  load() {
    if (!this.state) {
      this.state = this.read();
      ensureTodayBucket(this.state);
      this.dirty = false;
      this.flushedRevision = this.revision;
    }
    return this.state;
  }

  getState() {
    return this.state || this.load();
  }

  mutate(mutator, options = {}) {
    const { urgent = false, markDirty = true } = options;
    const state = this.getState();
    ensureTodayBucket(state);
    const result = mutator(state);
    if (markDirty) {
      this.revision += 1;
      this.dirty = true;
      if (urgent) {
        this.scheduleFlush(true);
      } else {
        this.scheduleFlush(false);
      }
    }
    return result !== undefined ? result : state;
  }

  scheduleFlush(immediate = false) {
    if (!this.dirty) return;
    if (immediate) {
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      void this.flush();
      return;
    }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, this.flushIntervalMs);
    if (typeof this.flushTimer.unref === 'function') {
      this.flushTimer.unref();
    }
  }

  async flush() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushPromise) {
      await this.flushPromise;
      if (!this.dirty || this.flushedRevision === this.revision) {
        return false;
      }
    }
    if (!this.state || !this.dirty || this.flushedRevision === this.revision) {
      return false;
    }

    const doFlush = async () => {
      let wroteAny = false;
      while (this.dirty && this.flushedRevision < this.revision) {
        const targetRev = this.revision;
        const payload = JSON.stringify(this.state, null, 2);
        await fsp.mkdir(this.dataDir, { recursive: true });
        const tmp = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 6)}.tmp`;
        await fsp.writeFile(tmp, payload, 'utf-8');
        await fsp.rename(tmp, this.filePath);
        this.flushedRevision = targetRev;
        this.writeCount += 1;
        wroteAny = true;
        if (this.flushedRevision === this.revision) {
          this.dirty = false;
        }
      }
      return wroteAny;
    };

    this.flushPromise = doFlush().finally(() => {
      this.flushPromise = null;
    });
    return this.flushPromise;
  }

  async close() {
    await this.flush();
  }

  addPersonalNsfwDomain(domain) {
    const hashed = hashDomain(domain);
    return this.mutate(
      (s) => {
        if (!s.rules.customNsfwHashes.includes(hashed)) {
          s.rules.customNsfwHashes.push(hashed);
        }
        return { added: true, totalCustomHashes: s.rules.customNsfwHashes.length };
      },
      { urgent: true }
    );
  }
}

export function ensureTodayBucket(state, now = Date.now()) {
  const key = getTodayKey(now);
  if (!state.daily[key]) {
    state.daily[key] = {
      date: key,
      focusSeconds: 0,
      distractionSeconds: 0,
      phoneDistractionSeconds: 0,
      completedSessions: 0,
      shieldBlockedCount: 0, // 仅计数，绝不存网址或标题
      escapeEvents: [],
      recentEvents: [],
      activitySummary: {},
      sessionHistory: [],
      detailedTimeline: [],
      phoneSummary: {},
      musicHistory: [],
      snapshots: []
    };
  }
  if (!state.daily[key].activitySummary || typeof state.daily[key].activitySummary !== 'object') {
    state.daily[key].activitySummary = {};
  }
  if (!Array.isArray(state.daily[key].sessionHistory)) {
    state.daily[key].sessionHistory = [];
  }
  if (!Array.isArray(state.daily[key].detailedTimeline)) {
    state.daily[key].detailedTimeline = [];
  }
  if (!state.daily[key].phoneSummary || typeof state.daily[key].phoneSummary !== 'object') {
    state.daily[key].phoneSummary = {};
  }
  if (!Array.isArray(state.daily[key].musicHistory)) {
    state.daily[key].musicHistory = [];
  }
  if (!Array.isArray(state.daily[key].snapshots)) {
    state.daily[key].snapshots = [];
  }
  state.daily[key].awaySeconds ??= 0;
  state.daily[key].sessionGameSeconds ??= 0;
  state.daily[key].hourlyFocus ??= {};
  return state.daily[key];
}

export function recordDetailedTimeline(state, kind, label, dtSec = 4, now = Date.now()) {
  const clean = String(label || '').trim().slice(0, 90);
  if (!clean) return;
  const today = ensureTodayBucket(state, now);
  const last = today.detailedTimeline[today.detailedTimeline.length - 1];
  if (last && last.kind === kind && last.label === clean && now - (last.updatedAt || last.at) < 120_000) {
    last.seconds = (last.seconds || 0) + dtSec;
    last.updatedAt = now;
  } else {
    today.detailedTimeline.push({
      at: now,
      updatedAt: now,
      time: new Date(now).toTimeString().slice(0, 8),
      kind, // 'pc' | 'phone' | 'music' | 'snip'
      label: clean,
      seconds: dtSec
    });
    if (today.detailedTimeline.length > 200) {
      today.detailedTimeline.shift();
    }
  }
}

export function recordPhoneAppFootprint(state, appLabel, dtSec = 4, now = Date.now()) {
  const clean = String(appLabel || '').trim().slice(0, 60);
  if (!clean || !(dtSec > 0)) return;
  const today = ensureTodayBucket(state, now);
  today.phoneSummary[clean] = (today.phoneSummary[clean] || 0) + dtSec;
  recordDetailedTimeline(state, 'phone', `手机：${clean}`, dtSec, now);
}

export function recordMusicTrack(state, trackName, now = Date.now()) {
  const clean = String(trackName || '').trim().slice(0, 80);
  if (!clean) return false;
  const today = ensureTodayBucket(state, now);
  const last = today.musicHistory[today.musicHistory.length - 1];
  if (last && last.track === clean) return false;
  today.musicHistory.push({
    at: now,
    time: new Date(now).toTimeString().slice(0, 5),
    track: clean
  });
  if (today.musicHistory.length > 60) today.musicHistory.shift();
  recordDetailedTimeline(state, 'music', `切歌：${clean}`, 0, now);
  return true;
}

/**
 * 跨日期全局截图清理：
 * 1. 删除所有超过 maxAgeMs（默认 24 小时）的截图记录与磁盘文件；
 * 2. 跨所有日期桶合并统计剩余截图总数，严格限制在 maxTotal（默认 200）张以内，按时间戳从旧到新淘汰。
 */
export function pruneSnapshots(
  state,
  { now = Date.now(), maxAgeMs = SNAPSHOT_MAX_AGE_MS, maxTotal = SNAPSHOT_MAX_TOTAL, unlinkFile = defaultUnlinkFile } = {}
) {
  const cutoff = now - maxAgeMs;
  let removedByAge = 0;
  let removedByLimit = 0;
  let failures = 0;
  const remove = snap => {
    if (!snap?.path || unlinkFile(snap.path) !== false) return true;
    snap.deletePending = true;
    failures++;
    return false;
  };

  const allEntries = [];
  for (const dayKey of Object.keys(state.daily || {})) {
    const bucket = state.daily[dayKey];
    if (!bucket || !Array.isArray(bucket.snapshots)) continue;
    const kept = [];
    for (const snap of bucket.snapshots) {
      if (!snap || snap.deletePending || typeof snap.at !== 'number' || snap.at < cutoff) {
        if (remove(snap)) removedByAge += 1;
        else kept.push(snap);
      } else {
        kept.push(snap);
        allEntries.push({ dayKey, snap });
      }
    }
    bucket.snapshots = kept;
  }

  if (allEntries.length > maxTotal) {
    allEntries.sort((a, b) => a.snap.at - b.snap.at);
    const excess = allEntries.length - maxTotal;
    const toRemove = new Set();
    for (const item of allEntries.slice(0, excess)) {
      if (!remove(item.snap)) continue;
      toRemove.add(item.snap);
      removedByLimit += 1;
    }
    for (const dayKey of Object.keys(state.daily || {})) {
      const bucket = state.daily[dayKey];
      if (!bucket || !Array.isArray(bucket.snapshots)) continue;
      bucket.snapshots = bucket.snapshots.filter((snap) => !toRemove.has(snap));
    }
  }

  return {
    removedByAge,
    removedByLimit,
    totalRemoved: removedByAge + removedByLimit,
    failures,
    remaining: Object.values(state.daily).reduce((n, day) => n + (day?.snapshots?.length || 0), 0)
  };
}

// No filesystem operations without an explicit managed directory.
function defaultUnlinkFile() { return false; }

export function recordSnapshotMeta(state, meta, options = {}) {
  const now = options.now ?? Date.now();
  const today = ensureTodayBucket(state, now);
  today.snapshots.push({
    at: now,
    time: new Date(now).toTimeString().slice(0, 8),
    path: meta.path,
    reason: meta.reason || 'interval',
    label: String(meta.label || '').slice(0, 80),
    state: meta.state || '',
    music: String(meta.music || '').slice(0, 60),
    bytes: Number(meta.bytes) || 0
  });
  state.live.lastSnapshotAt = now;
  state.live.lastSnapshotPath = meta.path;

  return pruneSnapshots(state, {
    now,
    maxAgeMs: options.maxAgeMs ?? SNAPSHOT_MAX_AGE_MS,
    maxTotal: options.maxTotal ?? SNAPSHOT_MAX_TOTAL,
    unlinkFile: options.unlinkFile ?? defaultUnlinkFile
  });
}

export function recordActivityFootprint(state, label, dtSec, now = Date.now()) {
  const clean = String(label || '').trim().slice(0, 80);
  if (!clean || !(dtSec > 0)) return;
  const today = ensureTodayBucket(state, now);
  today.activitySummary[clean] = (today.activitySummary[clean] || 0) + dtSec;

  // 控制今日词条上限，保留时长最长的 40 项
  const keys = Object.keys(today.activitySummary);
  if (keys.length > 50) {
    const sorted = keys.sort((a, b) => today.activitySummary[b] - today.activitySummary[a]).slice(0, 40);
    const trimmed = {};
    for (const k of sorted) trimmed[k] = today.activitySummary[k];
    today.activitySummary = trimmed;
  }

  if (state.focus.active) {
    if (!state.focus.sessionActivities || typeof state.focus.sessionActivities !== 'object') {
      state.focus.sessionActivities = {};
    }
    if (!Array.isArray(state.focus.sessionTimeline)) {
      state.focus.sessionTimeline = [];
    }
    state.focus.sessionActivities[clean] = (state.focus.sessionActivities[clean] || 0) + dtSec;
    const last = state.focus.sessionTimeline[state.focus.sessionTimeline.length - 1];
    if (!last || last.label !== clean) {
      state.focus.sessionTimeline.push({
        time: new Date(now).toTimeString().slice(0, 5),
        label: clean,
        seconds: dtSec
      });
      if (state.focus.sessionTimeline.length > 60) {
        state.focus.sessionTimeline.shift();
      }
    } else {
      last.seconds = (last.seconds || 0) + dtSec;
    }
  }
}

export function startSession(s, args, now = Date.now()) {
  if (s.focus.active) throw new Error('已有专注进行中，请先结束当前这轮。');
  const openEnded = args.open_ended === true;
  const duration = openEnded ? null : Math.min(240, Math.max(10, Number(args.duration_minutes) || 50));
  const subject = String(args.subject || '').trim() || '自主学习';
  const paperMode = typeof args.paper_mode === 'boolean' ? args.paper_mode : s.focus.paperMode;
  s.focus = {
    ...createDefaultState().focus, active: true, subject, paperMode,
    phoneIsolated: Boolean(args.phone_isolated),
    goalNote: String(args.goal_note || '').trim().slice(0, 120),
    openEnded, durationMinutes: duration, startedAt: now, endsAt: openEnded ? null : now + duration * 60_000
  };
  s.live.adbWasConnectedInFocus = Boolean(s.live.adbConnected);
  s.live.continuousFocusSeconds = 0;
  s.unlockFlow.active = false;
  const timing = openEnded ? '（自由专注，手动结束）' : duration + ' 分钟';
  recordRecentEvent(s, 'session_start', '开始专注「' + subject + '」' + timing + (paperMode ? '（纸笔模式）' : ''), now);
  s.live.mood = computeMood(s);
  return s;
}

export function completeSession(s, end) {
  const f = s.focus;
  if (!f.active) throw new Error('当前没有进行中的专注。');
  archiveCompletedSession(s, end);
  f.active = false;
  f.strikeLevel = f.distractionCountInSession = 0;
  s.live.adbWasConnectedInFocus = false;
  if (s.unlockFlow.purpose === 'early_exit') s.unlockFlow.active = false;
  ensureTodayBucket(s, end).completedSessions += 1;
  const duration = Math.floor(f.focusedSec / 60) + ' 分 ' + (f.focusedSec % 60) + ' 秒';
  const summary = '「' + f.subject + '」本轮有效专注 ' + duration + '。起来活动一下吧！';
  recordRecentEvent(s, 'session_complete', summary, end);
  s.live.mood = computeMood(s);
  return summary;
}

export function archiveCompletedSession(state, endedAt = Date.now(), completed = true) {
  const today = ensureTodayBucket(state, endedAt);
  const acts = state.focus.sessionActivities || {};
  const topActivities = Object.entries(acts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, seconds]) => ({ label, seconds }));
  const f = state.focus;
  today.sessionHistory.push({
    subject: state.focus.subject || '自主学习',
    goalNote: state.focus.goalNote || '',
    startedAt: state.focus.startedAt,
    endedAt,
    startedTime: state.focus.startedAt ? new Date(state.focus.startedAt).toTimeString().slice(0, 5) : '',
    endedTime: new Date(endedAt).toTimeString().slice(0, 5),
    completed,
    openEnded: f.openEnded,
    plannedSeconds: f.openEnded ? null : f.durationMinutes * 60,
    focusSeconds: f.focusedSec,
    distractionSeconds: f.distractedSec,
    awaySeconds: f.awaySec,
    topActivities,
    timeline: Array.isArray(state.focus.sessionTimeline) ? state.focus.sessionTimeline.slice(-25) : []
  });
  if (today.sessionHistory.length > 10) {
    today.sessionHistory.shift();
  }
  state.focus.sessionActivities = {};
  state.focus.sessionTimeline = [];
}

export function recordEscapeEvent(state, kind, summary, now = Date.now()) {
  const today = ensureTodayBucket(state, now);
  // 同类型逃逸 90 秒内去重
  const last = today.escapeEvents[today.escapeEvents.length - 1];
  if (last && last.kind === kind && now - last.at < 90_000) {
    return false;
  }
  today.escapeEvents.push({
    at: now,
    time: new Date(now).toTimeString().slice(0, 8),
    kind,
    summary
  });
  if (today.escapeEvents.length > 50) today.escapeEvents.shift();
  state.live.mood = 'strict';
  return true;
}

export function recordRecentEvent(state, type, summary, now = Date.now()) {
  const today = ensureTodayBucket(state, now);
  today.recentEvents.push({
    at: now,
    time: new Date(now).toTimeString().slice(0, 8),
    type,
    summary
  });
  if (today.recentEvents.length > 80) today.recentEvents.shift();
}

export function computeMood(state) {
  const today = ensureTodayBucket(state);
  if (state.focus.active) {
    if (state.focus.strikeLevel >= 2) return 'strict';
    if (state.focus.strikeLevel === 1 || state.pendingReviews.length > 0) return 'alert';
    return 'happy';
  }
  if (today.escapeEvents.length > 0 && today.focusSeconds < 1800) return 'alert';
  if (today.completedSessions >= 1) return 'proud';
  return 'happy';
}

function mergeDefaults(defaults, current) {
  if (!current || typeof current !== 'object') return defaults;
  const out = { ...defaults, ...current };
  for (const key of ['daemon', 'focus', 'unlockFlow', 'live', 'rules']) {
    if (defaults[key] && typeof defaults[key] === 'object') {
      out[key] = { ...defaults[key], ...(current[key] || {}) };
    }
  }
  out.pendingReviews = Array.isArray(current.pendingReviews) ? current.pendingReviews : [];
  out.tempPasses = Array.isArray(current.tempPasses) ? current.tempPasses : [];
  out.daily = current.daily && typeof current.daily === 'object' ? current.daily : {};
  return out;
}
