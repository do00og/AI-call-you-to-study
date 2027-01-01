import './local-auth.js';
import { offlineVerdict } from './offline-shield.js';
import { extractDomainFromUrl } from './shield-rules.js';
const DAEMON_URL = 'http://127.0.0.1:17430';

async function markOffline() {
  await chrome.storage.local.set({ daemonOnline: false, lastSyncAt: Date.now() });
  await chrome.action.setBadgeText({ text: '离线' });
  await chrome.action.setBadgeBackgroundColor({ color: '#a35411' });
}

async function syncHeartbeat(extra = {}) {
  try {
    const res = await fetch(`${DAEMON_URL}/ext/heartbeat`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + globalThis.whaleKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(extra), signal: AbortSignal.timeout(3500)
    });
    if (!res.ok) throw new Error('daemon_http_error');
    const data = await res.json();
    await chrome.storage.local.set({
      daemonOnline: true,
      focus: data.focus || { active: false },
      rules: data.rules || {},
      tempPasses: data.tempPasses || [],
      pendingCount: data.pendingCount || 0,
      mood: data.mood || 'happy',
      lastSyncAt: Date.now()
    });
    await updateBadge(data.focus, data.pendingCount || 0);
    return data;
  } catch {
    await markOffline();
    return null;
  }
}

async function updateBadge(focus, pendingCount) {
  if (pendingCount > 0) {
    await chrome.action.setBadgeText({ text: String(pendingCount) });
    await chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
  } else if (focus?.active) {
    await chrome.action.setBadgeText({ text: 'ON' });
    await chrome.action.setBadgeBackgroundColor({ color: '#7c3aed' });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function evaluate(payload) {
  try {
    const res = await fetch(`${DAEMON_URL}/ext/evaluate`, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + globalThis.whaleKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(2500)
    });
    if (!res.ok) throw Error('daemon_http_error');
    const verdict = await res.json();
    if (!['allow','allow_purified','pending_review','block','shield_block'].includes(verdict?.decision)) {
      throw Error('invalid_verdict');
    }
    return verdict;
  } catch {
    void markOffline().catch(() => {});
    return offlineVerdict(payload);
  }
}

async function evaluateAndAct(tabId, payload) {
  const verdict = await evaluate(payload);
  if (verdict.decision === 'allow' || verdict.decision === 'allow_purified') return verdict;
  try {
    // 等待后台时用户可能已换页，不能把迟到的结果应用到其他页面。
    const tab = await chrome.tabs.get(tabId);
    if ((tab.pendingUrl || tab.url) !== payload.url) return {decision:'stale'};

    if (verdict.decision === 'shield_block') {
      const test = extractDomainFromUrl(payload.url) === 'whale-shield-test.invalid';
      const target = chrome.runtime.getURL('blocked.html?mode=shield' + (test ? '&test=1' : '') + (verdict.offline ? '&local=1' : ''));
      await chrome.tabs.update(tabId, { url: target });
      return verdict;
    }

    if (verdict.decision === 'block') {
      const q = new URLSearchParams({
        mode: 'block',
        title: String(payload.title || '').slice(0, 80),
        reason: String(verdict.reason || ''),
        strike: String(verdict.strikeLevel || 1)
      });
      await chrome.tabs.update(tabId, { url: chrome.runtime.getURL(`blocked.html?${q.toString()}`) });
      return verdict;
    }

    if (verdict.decision === 'pending_review') {
      const q = new URLSearchParams({
        mode: 'pending',
        id: String(verdict.reviewId || ''),
        title: String(payload.title || '').slice(0, 80),
        reason: String(verdict.reason || ''),
        returnUrl: String(payload.url || '')
      });
      await chrome.tabs.update(tabId, { url: chrome.runtime.getURL(`blocked.html?${q.toString()}`) });
      await syncHeartbeat();
      return verdict;
    }

    return verdict;
  } catch {
    return { decision: 'navigation_failed' };
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.alarms.create('maomao-heartbeat', { periodInMinutes: 0.5 });
  await syncHeartbeat();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create('maomao-heartbeat', { periodInMinutes: 0.5 });
  await syncHeartbeat();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'maomao-heartbeat') {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await syncHeartbeat({
      url: tab?.url && /^https?:/.test(tab.url) ? tab.url : '',
      title: tab?.title || ''
    });
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab?.url && /^https?:/.test(tab.url)) {
      await syncHeartbeat({ url: tab.url, title: tab.title || '' });
    }
  } catch {}
});

// 监听标签页导航与标题变化，毫秒级在导航层做 24h 护盾与重定向拦截（防内容脚本延迟或 SPA 绕过）
const lastTabEval = new Map();
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const url = changeInfo.url || tab?.url || '';
  if (!/^https?:/.test(url)) return;
  // B 站视频页由 content-bilibili.js 采集分区/UP 主后精细判定，避免重复拦截
  if (/^https?:\/\/([^/]+\.)?bilibili\.com\//i.test(url)) return;
  if (!changeInfo.url && !changeInfo.title && changeInfo.status !== 'complete') return;

  const title = changeInfo.title || tab?.title || '';
  const sig = `${url}|${title}`;
  const prev = lastTabEval.get(tabId);
  const now = Date.now();
  if (prev && prev.sig === sig && now - prev.at < 3000) return;
  lastTabEval.set(tabId, { sig, at: now });

  await evaluateAndAct(tabId, { url, title, description: '' });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  lastTabEval.delete(tabId);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (message?.type === 'EVALUATE_PAGE') {
      const tabId = sender?.tab?.id;
      if (!tabId) {
        sendResponse({ decision: 'allow' });
        return;
      }
      const verdict = await evaluateAndAct(tabId, message.payload || {});
      sendResponse(verdict);
      return;
    }
    if (message?.type === 'GET_STATE') {
      try {
        const response = await fetch(DAEMON_URL + '/ext/dashboard', {
          headers: { Authorization: 'Bearer ' + globalThis.whaleKey },
          signal: AbortSignal.timeout(4000)
        });
        sendResponse(response.ok ? await response.json() : { error: response.status });
      } catch {
        sendResponse({ error: 'offline' });
      }
      return;
    }
    sendResponse({ ok: false });
  })();
  return true;
});
