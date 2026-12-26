import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DEFAULT_GAME_PROCESSES, DEFAULT_ANDROID_BLOCKED_APPS, hashDomain } from './rules.mjs';

export const DAEMON_PORT = 17420;
export const DAEMON_URL = `http://127.0.0.1:${DAEMON_PORT}`;
export const COOLDOWN_SECONDS = 180; // 3 分钟高摩擦防反悔冷却期

export function resolveDataDir(cliArgs = process.argv) {
  for (const arg of cliArgs) {
    if (arg.startsWith('--data-dir=')) {
      const val = arg.slice('--data-dir='.length).trim();
      if (val && !val.includes('${PLUGIN_DATA}')) return val;
    }
  }
  if (process.env.MAOMAO_GUARD_DATA_DIR) {
    return process.env.MAOMAO_GUARD_DATA_DIR;
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'maomao-focus-guard');
}

export function getTodayKey() {
  const d = new Date();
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
      durationMinutes: 50,
      paperMode: false,
      phoneIsolated: false,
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
      gameProcesses: [...DEFAULT_GAME_PROCESSES],
      whitelistDomains: [],
      blacklistDomains: [],
      whitelistUploaders: [],
      customNsfwHashes: [], // SHA-256 哈希，不存明文
      androidBlockedApps: { ...DEFAULT_ANDROID_BLOCKED_APPS },
      bilibiliPurifyEnabled: true,
      nsfw24hShieldEnabled: true,
      unknownSite24hGateEnabled: true,
      idleCheckMinutes: 5,
      adbInterventionEnabled: true
    },
    pendingReviews: [], // 灰区待审队列，交由 Antigravity 主猫猫审理
    tempPasses: [],     // 主猫猫签发的限时放行条
    daily: {}           // { 'YYYY-MM-DD': { focusSeconds, distractionSeconds, phoneDistractionSeconds, completedSessions, shieldBlockedCount, escapeEvents: [], distractionLog: [] } }
  };
}

export class FocusStore {
  constructor(dataDir) {
    this.dataDir = dataDir || resolveDataDir();
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.filePath = path.join(this.dataDir, 'state.json');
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
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf-8');
    fs.renameSync(tmp, this.filePath);
    return state;
  }

  update(mutator) {
    const state = this.read();
    ensureTodayBucket(state);
    const result = mutator(state);
    this.write(state);
    return result !== undefined ? result : state;
  }

  addPersonalNsfwDomain(domain) {
    const hashed = hashDomain(domain);
    return this.update((s) => {
      if (!s.rules.customNsfwHashes.includes(hashed)) {
        s.rules.customNsfwHashes.push(hashed);
      }
      return { added: true, totalCustomHashes: s.rules.customNsfwHashes.length };
    });
  }
}

export function ensureTodayBucket(state) {
  const key = getTodayKey();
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
  return state.daily[key];
}

export function recordDetailedTimeline(state, kind, label, dtSec = 4) {
  const clean = String(label || '').trim().slice(0, 90);
  if (!clean) return;
  const today = ensureTodayBucket(state);
  const now = Date.now();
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

export function recordPhoneAppFootprint(state, appLabel, dtSec = 4) {
  const clean = String(appLabel || '').trim().slice(0, 60);
  if (!clean || !(dtSec > 0)) return;
  const today = ensureTodayBucket(state);
  today.phoneSummary[clean] = (today.phoneSummary[clean] || 0) + dtSec;
  recordDetailedTimeline(state, 'phone', `手机：${clean}`, dtSec);
}

export function recordMusicTrack(state, trackName) {
  const clean = String(trackName || '').trim().slice(0, 80);
  if (!clean) return false;
  const today = ensureTodayBucket(state);
  const last = today.musicHistory[today.musicHistory.length - 1];
  if (last && last.track === clean) return false;
  const now = Date.now();
  today.musicHistory.push({
    at: now,
    time: new Date(now).toTimeString().slice(0, 5),
    track: clean
  });
  if (today.musicHistory.length > 60) today.musicHistory.shift();
  recordDetailedTimeline(state, 'music', `切歌：${clean}`, 0);
  return true;
}

export function recordSnapshotMeta(state, meta) {
  const today = ensureTodayBucket(state);
  const now = Date.now();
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

  // 滚动保留：删除超过 24 小时或超过 200 张的旧截图文件
  const cutoff = now - 24 * 3600_000;
  for (const dayKey of Object.keys(state.daily)) {
    const bucket = state.daily[dayKey];
    if (!Array.isArray(bucket.snapshots)) continue;
    const kept = [];
    for (const snap of bucket.snapshots) {
      if (snap.at < cutoff) {
        try { if (snap.path && fs.existsSync(snap.path)) fs.unlinkSync(snap.path); } catch {}
      } else {
        kept.push(snap);
      }
    }
    bucket.snapshots = kept;
  }
  while (today.snapshots.length > 200) {
    const old = today.snapshots.shift();
    try { if (old?.path && fs.existsSync(old.path)) fs.unlinkSync(old.path); } catch {}
  }
}

export function recordActivityFootprint(state, label, dtSec) {
  const clean = String(label || '').trim().slice(0, 80);
  if (!clean || !(dtSec > 0)) return;
  const today = ensureTodayBucket(state);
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
    const now = Date.now();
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

export function archiveCompletedSession(state, endedAt = Date.now()) {
  const today = ensureTodayBucket(state);
  const acts = state.focus.sessionActivities || {};
  const topActivities = Object.entries(acts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([label, seconds]) => ({ label, seconds }));
  const totalSec = Object.values(acts).reduce((acc, v) => acc + (Number(v) || 0), 0);
  today.sessionHistory.push({
    subject: state.focus.subject || '自主学习',
    goalNote: state.focus.goalNote || '',
    startedAt: state.focus.startedAt,
    endedAt,
    startedTime: state.focus.startedAt ? new Date(state.focus.startedAt).toTimeString().slice(0, 5) : '',
    endedTime: new Date(endedAt).toTimeString().slice(0, 5),
    focusSeconds: totalSec || Math.round(((endedAt - (state.focus.startedAt || endedAt)) / 1000)),
    topActivities,
    timeline: Array.isArray(state.focus.sessionTimeline) ? state.focus.sessionTimeline.slice(-25) : []
  });
  if (today.sessionHistory.length > 10) {
    today.sessionHistory.shift();
  }
  state.focus.sessionActivities = {};
  state.focus.sessionTimeline = [];
}

export function recordEscapeEvent(state, kind, summary) {
  const today = ensureTodayBucket(state);
  const now = Date.now();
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

export function recordRecentEvent(state, type, summary) {
  const today = ensureTodayBucket(state);
  const now = Date.now();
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
