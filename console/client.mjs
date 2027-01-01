import { localHeaders } from '../focus-guard-src/shared/local-auth.mjs';
import { getTodayKey } from '../focus-guard-src/shared/store.mjs';
const routes = new Map(
  Object.entries({
    app_preferences: 'preferences',
    start_focus: 'start-focus',
    finish_focus: 'finish-focus',
    toggle_paper_mode: 'toggle-paper-mode',
    request_early_exit: 'early-exit',
    review_pending_request: 'review',
    manage_rules: 'manage-rules',
  }),
);
export async function request(port, name, args, dir) {
  const url = 'http://127.0.0.1:' + Number(port);
  async function send(path, body) {
    const response = await fetch(url + path, {
      headers: localHeaders('guard', port, dir),
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    });
    const data = await response.json();
    if (!response.ok || data.ok === false)
      throw Error(data.error || data.message || '操作未完成');
    return data;
  }
  let message = '';
  if (name !== 'app_poll_state') {
    if (!routes.has(name)) throw Error('未知操作');
    const result = await send('/ctrl/' + routes.get(name), args || {});
    message = result.message || '操作已提交';
  }
  const { state: s, report } = await send('/status');
  const now = Date.now();
  const days = Array.from({ length: 28 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() + i - 27);
    const date = getTodayKey(d);
    const day = s.daily[date] || {};
    return {
      date,
      seconds: day.focusSeconds || 0,
      hours: day.hourlyFocus || {},
      sessions: (day.sessionHistory || []).map(({ subject, focusSeconds }) => ({
        subject,
        focusSeconds,
      })),
    };
  });
  const remaining = (end) => Math.max(0, Math.ceil((end - now) / 1000) || 0);
  const { active, subject, paperMode, endsAt } = s.focus;
  const today = s.daily[report.date] || {};
  const {
    mood,
    pcCategory,
    pcProcessName,
    pcIdleSeconds,
    extensionConnected,
    adbConnected,
    adbScreenOn,
  } = s.live;
  const {
    subjects,
    snapshotExcludedApps,
    snapshotsEnabled,
    snapshotsPaused,
    supervision,
    bilibiliPurifyEnabled,
    nsfw24hShieldEnabled,
    whitelistUploaders,
  } = s.rules;
  return {
    daemonUrl: url,
    days,
    report,
    message,
    live: {
      mood,
      pcCategory,
      pcProcessName,
      pcIdleSeconds,
      extensionConnected,
      adbConnected,
      adbScreenOn,
    },
    rules: {
      customNsfwCount: s.rules.customNsfwHashes?.length || 0,
      subjects,
      snapshotExcludedApps,
      snapshotsEnabled,
      snapshotsPaused,
      supervision,
      bilibiliPurifyEnabled,
      nsfw24hShieldEnabled,
      whitelistUploaders,
    },
    today: {
      date: report.date,
      focusSeconds: today.focusSeconds,
      completedSessions: today.completedSessions,
      shieldBlockedCount: today.shieldBlockedCount,
      distractionSeconds: today.distractionSeconds,
      escapeEvents: { length: today.escapeEvents?.length || 0 },
    },
    focus: {
      active,
      subject,
      paperMode,
      startedAt: s.focus.startedAt,
      openEnded: s.focus.openEnded === true,
      endsAt,
      remainingSeconds: remaining(endsAt),
    },
    unlockFlow: {
      ...s.unlockFlow,
      remainingSeconds: remaining(s.unlockFlow.readyAt),
    },
    pendingReviews: s.pendingReviews.map(
      ({ id, title, kind, zone, uploader }) => ({
        id,
        title,
        kind,
        zone,
        uploader,
      }),
    ),
  };
}
