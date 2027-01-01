// 默认精简高频 NSFW 域名库（仅做本地离线第一层防线，可扩展，不记录日志明文）
export const DEFAULT_NSFW_DOMAINS = [
  'whale-shield-test.invalid', // 保留域名，用于无害自测
  'pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com',
  'youporn.com', 'spankbang.com', 'eporner.com', 'tube8.com', 'beeg.com',
  'brazzers.com', 'onlyfans.com', 'chaturbate.com', 'stripchat.com', 'cam4.com',
  'livejasmin.com', 'bongacams.com', 'myfreecams.com', 'rule34.xxx', 'rule34.paheal.net',
  'nhentai.net', 'e-hentai.org', 'exhentai.org', 'hitomi.la', 'hanime1.me', 'hanime.tv',
  'hentaihaven.xxx', 'javhd.com', 'javbus.com', 'javdb.com', 'missav.com', 'missav.ws',
  'jable.tv', '91porn.com', 'caoliu.com', 't66y.com', 'sehuatang.org', 'sis001.com',
  'iwara.tv', 'gelbooru.com', 'danbooru.donmai.us', 'kemono.su', 'coomer.su',
  'jmcomic.me', '18comic.vip', '18comic.org', 'wnacg.com', 'pixivision-r18.invalid'
];

// 本地启发式敏感特征（仅在页面加载本地检测，绝不上传或记录具体内容）
export const NSFW_HEURISTIC_REGEX = new RegExp(
  [
    '\\b(porn|pornhub|xvideos|xnxx|xhamster|hentai|nhentai|javhd|missav|jable|onlyfans|chaturbate|stripchat|rule34|nsfw|xxxvideo|sexvideo|camgirl)\\b',
    '(成人视频|色情网站|免费黄片|国产自拍|日韩无码|欧美无码|在线av|伦理片在线|福利导航|约炮|本子库|里番在线|18禁漫画)'
  ].join('|'),
  'i'
);

export function normalizeDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split(':')[0].replace(/\.+$/, '');
  return s;
}

export function extractDomainFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return normalizeDomain(u.hostname);
  } catch {
    return normalizeDomain(rawUrl);
  }
}

export function matchesBasicShield({url = '', title = '', description = ''}) {
  const domain = extractDomainFromUrl(url);
  if (DEFAULT_NSFW_DOMAINS.some(bad => domain === bad || domain.endsWith('.' + bad))) return 'domain_list';
  if (NSFW_HEURISTIC_REGEX.test([url, title, description].join(' '))) return 'local_heuristic';
  return null;
}

export function domainCandidates(domain) {
  const parts = domain.split('.');
  return Array.from({length: Math.max(1, parts.length - 1)}, (_, i) => parts.slice(i).join('.'));
}

export const domainHashInput = domain => 'maomao-shield::' + normalizeDomain(domain);
