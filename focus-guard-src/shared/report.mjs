import { getTodayKey } from './store.mjs';

// Only aggregate values leave this function. No labels, paths, titles or raw timelines.
export function studyReport(state, now = Date.now()) {
  const date = getTodayKey(now);
  const day = state.daily[date] || {};
  const start = new Date(now);
  start.setDate(start.getDate() - 27);
  const first = getTodayKey(start);
  const hours = Array(24).fill(0);
  let lifetime = 0, recent = 0, activeDays = 0;
  const sessions = [];
  for (const key of Object.keys(state.daily).sort()) {
    if (key > date) continue;
    const bucket = state.daily[key];
    lifetime += bucket.focusSeconds || 0;
    if (key < first) continue;
    recent += bucket.focusSeconds || 0;
    if (bucket.focusSeconds > 0) activeDays++;
    hours.forEach((_, h) => hours[h] += bucket.hourlyFocus?.[h] || 0);
    for (const session of bucket.sessionHistory || []) {
      if (session.completed && session.plannedSeconds > 0) sessions.push(session);
    }
  }
  const sample = sessions.slice(-8);
  const planned = sample.reduce((n, x) => n + x.plannedSeconds, 0);
  const ratio = planned ? sample.reduce((n, x) => n + x.focusSeconds, 0) / planned : 0;
  const typical = planned / Math.max(1, sample.length) / 60;
  const minutes = sample.length < 3 || ratio < 0.65 ? 25 :
    ratio >= 0.9 && typical >= 50 ? 90 : ratio >= 0.8 || typical >= 50 ? 50 : 25;
  const rest = minutes === 90 ? 15 : minutes === 50 ? 10 : 5;
  const peak = Math.max(...hours);
  const hour = peak ? hours.indexOf(peak) : null;
  const xp = Math.floor(lifetime / 60);
  const level = 1 + Math.floor(xp / 60);
  const min = sec => Math.round((sec || 0) / 60);
  const summary = [
    date + ' · 完成 ' + (day.completedSessions || 0) + ' 轮，有效专注 ' + min(day.focusSeconds) + ' 分钟。',
    '专注期间前台游戏 ' + min(day.sessionGameSeconds) + ' 分钟，离开 ' + min(day.awaySeconds) +
      ' 分钟。手机分心 ' + min(day.phoneDistractionSeconds) + ' 分钟（可能与电脑重叠）。',
    '近 28 天有 ' + activeDays + ' 天学习记录，共 ' + min(recent) + ' 分钟。' +
      (hour === null ? '暂无分时数据。' : '累计专注最多的时段为 ' + hour + ' 点至 ' + (hour + 1) + ' 点。'),
    (sample.length < 3 ? '完整记录不足 3 轮，先试短轮次。' :
      '最近 ' + sample.length + ' 轮有效专注占计划时长的 ' + Math.round(ratio * 100) + '%。') +
      '建议专注 ' + minutes + ' 分钟，休息 ' + rest + ' 分钟。'
  ].join('\n');
  return { date, summary, minutes, rest, xp, level, hour, activeDays, recentSeconds: recent, sampleSize: sample.length };
}

export function dashboard(state, now = Date.now()) {
  const report = studyReport(state, now);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() + i - 6);
    const date = getTodayKey(d);
    const day = state.daily[date];
    return { date, seconds: day?.focusSeconds || 0, rounds: day?.completedSessions || 0 };
  });
  return {
    days, subject: state.focus.active ? state.focus.subject || '专注中' : '',
    paper: !!state.focus.paperMode, pending: state.pendingReviews.length,
    purify: state.rules.bilibiliPurifyEnabled !== false,
    shield: state.rules.nsfw24hShieldEnabled !== false,
    unknownGate: state.rules.unknownSite24hGateEnabled !== false,
    minutes: report.minutes, rest: report.rest
  };
}
