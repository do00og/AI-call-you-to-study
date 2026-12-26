// 通用网页：24 小时常驻不良护盾 + 专注期易走神站点检测（敏感拦截完全本地脱敏）
// 增强版：支持 meta keywords/OG 元信息提取 + SPA 路由/动态标题变化监听 + 延迟复检

(function () {
  if (!/^https?:/.test(location.href)) return;

  let lastSignature = '';
  let debounceTimer = null;

  const collectPayload = () => {
    const url = location.href;
    const title = (document.title || '').slice(0, 140);
    const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
    const metaKeywords = document.querySelector('meta[name="keywords"]')?.getAttribute('content') || '';
    const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
    const ogDesc = document.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
    const combinedDesc = [metaDesc, metaKeywords, ogTitle, ogDesc].filter(Boolean).join(' ').slice(0, 260);
    return { url, title, description: combinedDesc };
  };

  const check = async (force = false) => {
    if (!/^https?:/.test(location.href)) return;
    const payload = collectPayload();
    const sig = `${payload.url}|${payload.title}|${payload.description}`;
    if (!force && sig === lastSignature) return;
    lastSignature = sig;
    try {
      await chrome.runtime.sendMessage({
        type: 'EVALUATE_PAGE',
        payload
      });
    } catch {}
  };

  const scheduleCheck = (delay = 300) => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      check(false);
    }, delay);
  };

  // 1. 首次加载检测 + DOMContentLoaded 复检 + 延迟复检（防 JS 动态渲染）
  check(true);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => check(false), { once: true });
  }
  setTimeout(() => check(false), 1200);
  setTimeout(() => check(false), 3500);

  // 2. 监听标题与 head 元信息动态变更（防 SPA 延迟注入标题/描述）
  const startObserver = () => {
    const target = document.head || document.documentElement;
    if (!target) return;
    const observer = new MutationObserver(() => scheduleCheck(350));
    observer.observe(target, { childList: true, subtree: true, characterData: true });
  };
  if (document.head) {
    startObserver();
  } else {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  }

  // 3. 监听 SPA 路由跳转
  window.addEventListener('popstate', () => scheduleCheck(200));
  window.addEventListener('hashchange', () => scheduleCheck(200));
})();
