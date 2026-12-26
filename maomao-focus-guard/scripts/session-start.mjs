import { FocusStore, ensureTodayBucket, resolveDataDir } from '../src/shared/store.mjs';

try {
  const store = new FocusStore(resolveDataDir());
  const state = store.read();
  const today = ensureTodayBucket(state);
  const now = Date.now();

  const focusMin = Math.round((today.focusSeconds || 0) / 60);
  const distMin = Math.round((today.distractionSeconds || 0) / 60);
  const pending = (state.pendingReviews || []).filter((r) => now - r.requestedAt < 15 * 60_000);
  const escapes = today.escapeEvents || [];

  const lines = [
    '[猫猫专注守护 · 简报]',
    `- 今日累计专注：${focusMin} 分钟（完成 ${today.completedSessions || 0} 轮），分心/游戏时长：${distMin} 分钟`,
    `- 当前模式：${state.focus.active ? `专注中「${state.focus.subject}」（剩余约 ${Math.max(0, Math.ceil((state.focus.endsAt - now) / 60000))} 分钟${state.focus.paperMode ? ' · 纸笔模式' : ''}）` : '日常常驻守护（24h 护盾开启）'}`,
    `- 设备状态：浏览器扩展 ${state.live.extensionConnected ? '已连接' : '未连接'} | 安卓手机 ADB ${state.live.adbConnected ? `已连接(${state.live.adbDeviceId})` : '未插线'}`
  ];

  if (pending.length > 0) {
    lines.push(`- ⏳ 有 ${pending.length} 条灰区放行请求等待猫猫审理：${pending.slice(0, 3).map((p) => `《${p.title}》`).join('、')}`);
  }
  if (today.shieldBlockedCount > 0) {
    lines.push(`- 🛡️ 今日 24h 护盾共温柔挡下 ${today.shieldBlockedCount} 次冲动访问（已完全脱敏，请勿追问具体网址）`);
  }
  if (escapes.length > 0) {
    lines.push(`- 🐾 今日记录 ${escapes.length} 次逃逸事件（最近一次：${escapes[escapes.length - 1].summary}），请温柔接住情绪并一起复盘`);
  }

  console.log(lines.join('\n'));
} catch {
  // 静默容错，不影响会话启动
}
