async function load() {
  const el = document.getElementById('status');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    const s = res?.stored || {};
    if (!s.daemonOnline) {
      el.textContent = '⚠️ 本地守护未连接（请先在 Antigravity 打开猫猫专注守护面板或运行自启脚本）';
      return;
    }
    const f = s.focus || {};
    const statusLine = f.active
      ? `🔥 专注中：${f.subject}${f.paperMode ? '（纸笔模式）' : ''}`
      : '🛡️ 日常 24h 护盾守护中';
    el.innerHTML = `${statusLine}<br/>B站源头净化：${s.rules?.bilibiliPurifyEnabled !== false ? '已启用' : '关闭'}<br/>待猫猫审理：${s.pendingCount || 0} 条`;
  } catch {
    el.textContent = '无法读取状态';
  }
}

document.getElementById('refresh').addEventListener('click', load);
load();
