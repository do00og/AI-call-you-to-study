// B 站源头净化 + 元数据提取（标题 / 分区 / UP主 / Tag / 简介）交由守护引擎判定

const PURIFY_STYLE_ID = 'whale-bili-purify-style';
const PURIFY_CSS = `
/* 隐藏 B 站首页瀑布流推荐、轮播图、热门与搜索热词 */
.feed2, .recommended-container_floor-aside, .bili-feed4-layout, .floor-single-card,
.trending, .search-panel .trending, .nav-search-input::placeholder,
/* 隐藏视频播放页右侧相关推荐、接下来播放与广告 */
#reco_list, .recommend-list-v1, .next-play, .rec-list, .slide-ad-exp,
.ad-report, .video-page-game-card-small, .video-page-operator-card-small,
.bpx-player-ending-related, .bpx-player-ending-panel {
  display: none !important;
}
`;

let lastEvaluatedUrl = '';

function applyPurifyCss(shouldPurify) {
  const existing = document.getElementById(PURIFY_STYLE_ID);
  if (shouldPurify && !existing) {
    const style = document.createElement('style');
    style.id = PURIFY_STYLE_ID;
    style.textContent = PURIFY_CSS;
    (document.head || document.documentElement).appendChild(style);
  } else if (!shouldPurify && existing) {
    existing.remove();
  }
}

function collectBilibiliMeta() {
  const titleEl = document.querySelector('h1.video-title, .video-title, h1');
  const title = (titleEl?.textContent || document.title || '').replace(/_哔哩哔哩_bilibili$/i, '').trim();

  const upEl = document.querySelector('.up-name, .username, a[href*="space.bilibili.com"]');
  const uploader = (upEl?.textContent || '').trim();

  const descEl = document.querySelector('.desc-info-text, .basic-desc-info, meta[name="description"]');
  const description = (descEl?.getAttribute?.('content') || descEl?.textContent || '').trim().slice(0, 180);

  const tagNodes = Array.from(document.querySelectorAll('.tag-link, .video-tag-container a, .tag-txt'));
  const tags = tagNodes.map((n) => (n.textContent || '').trim()).filter(Boolean).slice(0, 12);

  // 尝试从面包屑或首标签识别分区
  const channelEl = document.querySelector('.channel-name, .video-info-detail-list a.channel, .tag-link.first-channel');
  let zone = (channelEl?.textContent || '').trim();
  if (!zone && tags.length > 0) zone = tags[0];

  return {
    url: location.href,
    title,
    uploader,
    zone,
    tags,
    description
  };
}

async function checkCurrentPage(force = false) {
  const { focus, rules, daemonOnline } = await chrome.storage.local.get(['focus', 'rules', 'daemonOnline']);
  const focusActive = daemonOnline !== false && Boolean(focus?.active);
  const purifyOn = focusActive && rules?.bilibiliPurifyEnabled !== false;
  applyPurifyCss(purifyOn);

  // 非专注期也需要判断 24 小时护盾，不能因净化未开启而跳过。
  const currentUrl = location.href;
  if (!force && currentUrl === lastEvaluatedUrl) return;
  lastEvaluatedUrl = currentUrl;

  // 等待 B 站 SPA 标题与标签渲染稳定
  await new Promise((r) => setTimeout(r, 900));
  if (currentUrl !== location.href) return;
  const payload = collectBilibiliMeta();
  try {
    await chrome.runtime.sendMessage({ type: 'EVALUATE_PAGE', payload });
  } catch {}
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes.focus || changes.rules || changes.daemonOnline) {
    checkCurrentPage(true);
  }
});

// 监听 B 站前端路由切换
let observedHref = location.href;
setInterval(() => {
  if (location.href !== observedHref) {
    observedHref = location.href;
    checkCurrentPage(true);
  }
}, 1500);

checkCurrentPage(true);
