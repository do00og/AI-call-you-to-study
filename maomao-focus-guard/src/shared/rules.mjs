import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OFFLINE_SHIELD_FILE = path.resolve(__dirname, '../../data/shield-hashes.txt');

let offlineShieldCache = { mtimeMs: -1, set: new Set() };

export function getOfflineShieldHashSet() {
  try {
    const stat = fs.statSync(OFFLINE_SHIELD_FILE);
    if (stat.mtimeMs !== offlineShieldCache.mtimeMs) {
      const raw = fs.readFileSync(OFFLINE_SHIELD_FILE, 'utf8');
      const set = new Set();
      for (const line of raw.split(/\r?\n/)) {
        const h = line.trim();
        if (h && !h.startsWith('#')) set.add(h);
      }
      offlineShieldCache = { mtimeMs: stat.mtimeMs, set };
    }
  } catch {
    // 离线哈希库不存在时静默回退到内置列表
  }
  return offlineShieldCache.set;
}

// 学科专属白名单词库（结合用户的 6 门期末复习科目 + RoboMaster 备赛）
export const SUBJECT_KEYWORDS = {
  '微机原理': ['微机原理', '8086', '汇编', '寄存器', '寻址', '中断', '8255', '8253', '8259', '接口技术', '总线', '存储器', '微处理器', 'asm'],
  '电路原理': ['电路原理', '基尔霍夫', '戴维南', '诺顿', '节点电压', '回路电流', '动态电路', '三要素', '相量', '正弦稳态', '拉普拉斯', '二端口', '运放', 'rlc'],
  '控制原理': ['控制原理', '自动控制', '自控', '波特图', 'bode', '根轨迹', '奈奎斯特', '传递函数', '劳斯判据', 'pid', '稳态误差', '频域', '状态空间', '现代控制'],
  '流体力学与传热学': ['流体力学', '传热学', '伯努利', '雷诺数', '边界层', '纳维斯托克斯', '导热', '对流', '辐射', '黑度', '换热器', '努塞尔', '沸腾', '凝结', '水击'],
  '机械设计': ['机械设计', '齿轮', '轴承', '带传动', '链传动', '蜗杆', '螺纹', '螺栓', '键连接', '轴系', '疲劳强度', '接触强度', '弯曲强度', '受力分析'],
  '机械制造基础': ['机械制造', '公差', '配合', '基孔制', '基轴制', '切削', '刀具', '工艺路线', '夹具', '定位', '铸造', '锻造', '焊接', '热处理', '数控', 'cnc'],
  'RoboMaster': ['robomaster', 'rm', 'ros', 'ros2', 'opencv', 'tensorrt', 'yolo', 'pnp', '卡尔曼', 'ekf', '自瞄', '反陀螺', '弹道', '云台', '轮腿', '无人机', 'ppo', '强化学习', 'mlp', 'npu', 'c++', 'cmake', 'slam', 'linux']
};

export const GENERAL_STUDY_KEYWORDS = [
  '精讲', '网课', '期末', '复习', '考研', '习题', '真题', '推导', '原理', '教程',
  '课程', '讲座', '实验', '论文', '算法', '编程', '数学', '高数', '线代', '概率论',
  '大学物理', '工程', '仿真', 'matlab', 'simulink', 'solidworks', 'python', 'pytorch',
  'git', 'docker', '文档', '笔记', '速成', '考点', '知识点', '例题'
];

export const BILIBILI_STUDY_ZONES = [
  '知识', '科学科普', '社科·法律·心理', '人文历史', '财经商业', '校园学习', '职业职场',
  '设计·创意', '野生技能协会', '科技', '数码', '软件应用', '计算机技术', '科工机械',
  '极客DIY', '工业·工程·机械', '人工智能'
];

export const BILIBILI_ENTERTAINMENT_ZONES = [
  '游戏', '单机游戏', '电子竞技', '手机游戏', '网络游戏', '桌游棋牌', 'GMV', '音游',
  '鬼畜', '鬼畜调教', '音MAD', '人力VOCALOID',
  '娱乐', '综艺', '明星综合', '粉丝创作',
  '动画', '番剧', '国创', 'MMD·3D', '短片·手书',
  '舞蹈', '宅舞', '街舞', '明星舞蹈',
  '影视', '影视杂谈', '影视剪辑', '搞笑', '日常', '美食圈', '动物圈', 'VLOG'
];

export const ENTERTAINMENT_KEYWORDS = [
  '鬼畜', '搞笑', '整活', '原神', '星穹铁道', '绝区零', '鸣潮', '王者', '英雄联盟', 'lol',
  '无畏契约', 'csgo', 'cs2', '三角洲', '黑神话', '实况', '抽卡', '开箱', '吃播', '探店',
  'vlog', '番剧', '新番', '吐槽', '八卦', '擦边', '热舞', '宅舞', 'asmr', '恋爱', '切片',
  '直播回放', '高燃混剪', '名场面', '沙雕', '游戏评测', '攻略', '排位', '五杀'
];

// 学习伴音 / 白噪音 / 环境音关键词（即便是游戏场景白噪音也属于专注辅助音效）
export const AMBIENT_STUDY_AUDIO_KEYWORDS = [
  '白噪音', '白噪声', '环境音', '自然音', '雨声', '雷雨声', '篝火声', '炉火声',
  '海浪声', '风声', '溪水声', '鸟鸣声', '学习bgm', '专注bgm', '自习bgm',
  '学习音乐', '专注音乐', '纯音乐', '轻音乐', '钢琴曲', 'lo-fi', 'lofi',
  'study with me', '一起学习', '自习室', '番茄钟', 'white noise', 'ambient',
  'soundscape', 'study music', 'focus music'
];

// 防止游戏实况/剧情/擦边 ASMR 借白噪音标题混过
export const AMBIENT_AUDIO_EXCLUDE_KEYWORDS = [
  '实况', '解说', '攻略', '测评', '评测', '鬼畜', '混剪', '整活',
  '切片', 'asmr', '擦边', '抽卡', '剧情', '流程', '通关', '速通', '排位', '五杀'
];

// 默认常见游戏进程（Windows 小写）
export const DEFAULT_GAME_PROCESSES = [
  'yuanshen.exe', 'genshinimpact.exe', 'starrail.exe', 'zenlesszonezero.exe',
  'client-win64-shipping.exe', 'wuthering waves.exe',
  'leagueclient.exe', 'league of legends.exe', 'valorant-win64-shipping.exe',
  'cs2.exe', 'dota2.exe', 'pubg.exe', 'tslgame.exe', 'apex_legends.exe', 'r5apex.exe',
  'eldenring.exe', 'b1-win64-shipping.exe', 'cyberpunk2077.exe', 'gta5.exe',
  'minecraft.exe', 'javaw_mc.exe', 'wegame.exe', 'steam.exe', 'epicgameslauncher.exe',
  'battle.net.exe', 'riotclientservices.exe', 'deltaforceclient-win64-shipping.exe',
  'naraka.exe', 'overwatch.exe', 'honkai3rd.exe'
];

// 默认安卓娱乐/游戏 App 包名（供 ADB 监控判定；命中时除退回桌面熄屏外还会 force-stop）
export const DEFAULT_ANDROID_BLOCKED_APPS = {
  'tv.danmaku.bili': 'B站(手机版)',
  'com.ss.android.ugc.aweme': '抖音',
  'com.ss.android.ugc.aweme.lite': '抖音极速版',
  'com.smile.gifmaker': '快手',
  'com.xingin.xhs': '小红书',
  'com.sina.weibo': '微博',
  'com.zhihu.android': '知乎(手机版)',
  'com.baidu.tieba': '百度贴吧',
  'com.coolapk.market': '酷安',
  'jp.pxv.android': 'Pixiv',
  'com.tencent.tmgp.sgame': '王者荣耀',
  'com.tencent.tmgp.pubgmhd': '和平精英',
  'com.miHoYo.Yuanshen': '原神',
  'com.miHoYo.hkrpg': '崩坏：星穹铁道',
  'com.miHoYo.Nap': '绝区零',
  'com.kurogame.mingchao': '鸣潮',
  'com.tencent.lolm': '英雄联盟手游',
  'com.valvesoftware.android.steam.community': 'Steam',
  'com.reddit.frontpage': 'Reddit',
  'com.twitter.android': 'X / Twitter',
  'org.telegram.messenger': 'Telegram'
};

// 严格白名单模式默认放行的安卓 App（基础系统工具 + 音乐 + 学习/查词）
export const DEFAULT_ANDROID_WHITELIST_EXACT = [
  // 基础系统工具（含 vivo/OriginOS 常见包名）
  'com.android.systemui',
  'com.android.settings',
  'com.android.phone',
  'com.android.dialer',
  'com.android.incallui',
  'com.android.contacts',
  'com.android.mms',
  'com.android.deskclock',
  'com.android.calculator2',
  'com.android.calendar',
  'com.android.permissioncontroller',
  'com.google.android.permissioncontroller',
  'com.bbk.launcher2',
  'com.vivo.launcher',
  'com.vivo.upslide',
  'com.vivo.smartmultiwindow',
  'com.vivo.calculator',
  'com.android.bbkcalculator',
  'com.bbk.calendar',
  'com.android.bbklog',
  'com.vivo.daemonService',
  'com.vivo.permissionmanager',
  'com.iqoo.secure',
  // 音乐软件
  'com.netease.cloudmusic',
  'com.tencent.qqmusic',
  'com.kugou.android',
  'com.kugou.android.lite',
  'cn.kuwo.player',
  'com.spotify.music',
  'com.apple.android.music',
  'com.luna.music',
  'com.android.bbkmusic',
  'com.vivo.music',
  // 学习 / 查词 / PDF / 笔记 / 扫描工具
  'com.eusoft.eudic',
  'com.youdao.dict',
  'com.youdao.translator',
  'com.maimemo.android.momo',
  'com.jiongji.andriod.card',
  'com.ichi2.anki',
  'cn.wps.moffice_eng',
  'com.adobe.reader',
  'com.intsig.camscanner',
  'notion.id',
  'md.obsidian',
  'com.yinxiang',
  'com.chaoxing.mobile',
  'com.xuetangx.ykt',
  'cc.forestapp',
  'com.plan.kot32.tomatotodo',
  'com.microsoft.office.officehubrow',
  'com.microsoft.office.onenote',
  'com.xodo.pdf.reader',
  'com.netease.edu.ucmooc',
  'com.vivo.notes',
  'com.android.notes'
];

export const DEFAULT_ANDROID_WHITELIST_REGEX =
  /(launcher|systemui|keyguard|incallui|dialer|telecom|telephony|contacts|deskclock|clock|alarm|calculator|calendar|settings|permissioncontroller|packageinstaller|inputmethod|ime\.|gboard|sogou\.inputmethod|baidu\.input|iflytek\.inputmethod|shanbay|eudic|youdao|anki|camscanner|wps\.moffice|bbkmusic|cloudmusic|qqmusic|spotify)/i;

export function isAndroidWhitelisted(pkg = '', customWhitelist = []) {
  const clean = String(pkg || '').trim();
  if (!clean) return true;
  if (DEFAULT_ANDROID_WHITELIST_EXACT.includes(clean)) return true;
  if (Array.isArray(customWhitelist) && customWhitelist.includes(clean)) return true;
  if (DEFAULT_ANDROID_WHITELIST_REGEX.test(clean)) return true;
  return false;
}

// 默认精简高频 NSFW 域名库（仅做本地离线第一层防线，可扩展，不记录日志明文）
export const DEFAULT_NSFW_DOMAINS = [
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

export function hashDomain(domain) {
  const normalized = normalizeDomain(domain);
  return crypto.createHash('sha256').update(`maomao-shield::${normalized}`).digest('hex');
}

export function normalizeDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split(':')[0];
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

export function isNsfwTarget({ url = '', title = '', description = '', customHashedDomains = [] }) {
  const domain = extractDomainFromUrl(url);
  if (domain) {
    // 1. 内置开源常见域名匹配（含子域名）
    for (const bad of DEFAULT_NSFW_DOMAINS) {
      if (domain === bad || domain.endsWith(`.${bad}`)) {
        return { blocked: true, layer: 'domain_list' };
      }
    }
    // 2. 离线大哈希库 + 个人自定义严禁名单（单向哈希比对，含所有逐级父域名）
    const offlineSet = getOfflineShieldHashSet();
    const parts = domain.split('.');
    for (let i = 0; i <= Math.max(0, parts.length - 2); i += 1) {
      const candidate = parts.slice(i).join('.');
      const fullHash = hashDomain(candidate);
      if (customHashedDomains.includes(fullHash)) {
        return { blocked: true, layer: 'personal_hash_list' };
      }
      if (offlineSet.size > 0 && offlineSet.has(fullHash.slice(0, 16))) {
        return { blocked: true, layer: 'offline_hash_db' };
      }
    }
  }
  // 3. 本地启发式特征检查（不记录命中文本）
  const combined = `${url} ${title} ${description}`;
  if (NSFW_HEURISTIC_REGEX.test(combined)) {
    return { blocked: true, layer: 'local_heuristic' };
  }
  return { blocked: false, layer: null };
}

export function extractBvid(url = '') {
  const m = String(url).match(/\/video\/(BV[0-9A-Za-z]+)/i);
  return m ? m[1] : null;
}

export function evaluateBilibiliPage({
  url = '',
  title = '',
  zone = '',
  uploader = '',
  tags = [],
  description = '',
  focusSubject = '',
  whitelistUploaders = [],
  whitelistDomains = [],
  tempPasses = []
}) {
  const lowerUrl = String(url).toLowerCase();
  const bvid = extractBvid(url);

  // 检查是否已有主猫猫签发的有效限时放行条
  const now = Date.now();
  const activePass = tempPasses.find((p) => {
    if (p.expiresAt <= now) return false;
    if (bvid && p.targetKey === bvid) return true;
    if (p.targetKey === url) return true;
    return false;
  });
  if (activePass) {
    return {
      decision: 'allow',
      reason: `已持有猫猫批复的限时放行条（剩余约 ${Math.max(1, Math.ceil((activePass.expiresAt - now) / 60000))} 分钟）`,
      bvid
    };
  }

  // 第 1 层：明确娱乐路径直接拦截
  if (
    lowerUrl.includes('live.bilibili.com') ||
    lowerUrl.includes('/bangumi/') ||
    lowerUrl.includes('t.bilibili.com') ||
    lowerUrl.includes('/v/popular') ||
    lowerUrl.includes('/anime') ||
    lowerUrl.includes('/movie') ||
    lowerUrl.includes('/variety')
  ) {
    return {
      decision: 'block',
      reason: '专注模式下不允许进入 B 站直播、番剧、动态或热门排行榜哦',
      bvid
    };
  }

  // 首页、搜索页、收藏夹、历史记录允许停留（首页推荐流由源头净化 CSS 自动隐藏）
  if (!bvid) {
    return {
      decision: 'allow_purified',
      reason: 'B 站非视频页已开启源头净化模式，可正常搜索或打开收藏的网课',
      bvid: null
    };
  }

  // 白名单 UP 主直接放行
  if (uploader && whitelistUploaders.some((u) => u.toLowerCase() === uploader.toLowerCase())) {
    return {
      decision: 'allow',
      reason: `白名单教学 UP 主（${uploader}），乖乖看网课吧～`,
      bvid
    };
  }

  // 学习白噪音 / 环境音 / 专注 BGM 放行（即使投稿在游戏等分区也允许作为学习伴音）
  const lowerTitle = String(title || '').toLowerCase();
  const hasAmbientKeyword = AMBIENT_STUDY_AUDIO_KEYWORDS.some((w) => lowerTitle.includes(w));
  const hasAmbientExclude = AMBIENT_AUDIO_EXCLUDE_KEYWORDS.some((w) => lowerTitle.includes(w));
  if (hasAmbientKeyword && !hasAmbientExclude) {
    return {
      decision: 'allow',
      reason: '判定为学习白噪音/环境音/专注BGM，安心听着复习吧～',
      bvid
    };
  }

  const haystack = `${title} ${zone} ${(tags || []).join(' ')} ${description}`.toLowerCase();

  // 构造当前学科关键词集合
  const subjectKey = Object.keys(SUBJECT_KEYWORDS).find((k) => focusSubject && (focusSubject.includes(k) || k.includes(focusSubject)));
  const subjectWords = subjectKey ? SUBJECT_KEYWORDS[subjectKey] : Object.values(SUBJECT_KEYWORDS).flat();

  let studyScore = 0;
  let entertainmentScore = 0;

  // 第 2 层：真实分区加权
  if (zone && BILIBILI_STUDY_ZONES.some((z) => zone.includes(z))) {
    studyScore += 3;
  }
  if (zone && BILIBILI_ENTERTAINMENT_ZONES.some((z) => zone.includes(z))) {
    entertainmentScore += 4;
  }

  // 第 3 层：关键词打分
  for (const w of subjectWords) {
    if (haystack.includes(w.toLowerCase())) studyScore += 3;
  }
  for (const w of GENERAL_STUDY_KEYWORDS) {
    if (haystack.includes(w.toLowerCase())) studyScore += 1.5;
  }
  for (const w of ENTERTAINMENT_KEYWORDS) {
    if (haystack.includes(w.toLowerCase())) entertainmentScore += 3;
  }

  if (entertainmentScore >= 4 && studyScore < 3) {
    return {
      decision: 'block',
      reason: `检测到娱乐/游戏内容（分区：${zone || '未知'}），专注模式已拦截`,
      bvid
    };
  }

  if (studyScore >= 3 && entertainmentScore < 3) {
    return {
      decision: 'allow',
      reason: `判定为学习相关视频（${subjectKey || '通用学习'}），祝复习顺利！`,
      bvid
    };
  }

  // 第 4 层：灰区模糊视频 -> 交由 Antigravity 主猫猫亲自审理！
  return {
    decision: 'pending_review',
    reason: '这个视频标题/分区有点模糊，已进入 Antigravity 猫猫待审队列，请向猫猫说明理由申请限时放行条哦～',
    bvid
  };
}

// 日常可信基础站点白名单（用于 24h 陌生站点首次准入门禁：这些正规站免审，其余陌生域名首次打开均需猫猫审理）
export const DEFAULT_TRUSTED_DAILY_DOMAINS = [
  'localhost', '127.0.0.1',
  // 搜索引擎与基础服务
  'google.com', 'googleapis.com', 'gstatic.com', 'googleusercontent.com',
  'bing.com', 'baidu.com', 'duckduckgo.com', 'sogou.com',
  'microsoft.com', 'live.com', 'office.com', 'msn.com', 'edge.microsoft.com',
  'apple.com', 'icloud.com', 'cloudflare.com',
  // 学习 / 开发 / 科研 / AI
  'github.com', 'githubusercontent.com', 'gitlab.com', 'gitee.com',
  'stackoverflow.com', 'developer.mozilla.org', 'docs.ros.org', 'ros.org',
  'opencv.org', 'arxiv.org', 'scholar.google.com', 'cnki.net', 'ieeexplore.ieee.org',
  'wikipedia.org', 'wikimedia.org', 'chatgpt.com', 'openai.com', 'gemini.google.com',
  'claude.ai', 'anthropic.com', 'deepseek.com', 'kimi.moonshot.cn', 'doubao.com',
  'huggingface.co', 'modelscope.cn', 'colab.research.google.com', 'drive.google.com',
  'kaggle.com', 'notion.so', 'feishu.cn', 'yuque.com', 'csdn.net', 'cnblogs.com',
  'juejin.cn', 'runoob.com', 'cppreference.com', 'pytorch.org', 'mathworks.com',
  'wolframalpha.com', 'overleaf.com', 'npmjs.com', 'pypi.org', 'python.org',
  'nodejs.org', 'civitai.com', 'liblib.art', 'runninghub.cn', 'autodl.com',
  // 主流日常正规站点
  'bilibili.com', 'zhihu.com', 'qq.com', 'weixin.qq.com', 'wx.qq.com',
  '163.com', 'music.163.com', '126.com', 'sina.com.cn', 'weibo.com',
  'taobao.com', 'tmall.com', 'jd.com', 'alipay.com', 'pinduoduo.com',
  'douban.com', 'youtube.com', 'x.com', 'twitter.com', 'steampowered.com',
  'store.steampowered.com', 'epicgames.com', 'miyoushe.com', 'mihoyo.com'
];

export function isLocalOrLanDomain(domain = '') {
  if (!domain) return true;
  if (domain === 'localhost' || domain === '127.0.0.1' || domain === '::1') return true;
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(domain)) return true;
  return false;
}

export function isTrustedDailyDomain(domain = '', whitelistDomains = []) {
  if (isLocalOrLanDomain(domain)) return true;
  if (domain.endsWith('.edu.cn') || domain.endsWith('.gov.cn') || domain.endsWith('.edu')) return true;
  if (DEFAULT_TRUSTED_DAILY_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;
  if (whitelistDomains.some((d) => domain === d || domain.endsWith(`.${d}`))) return true;
  return false;
}

export function evaluateGeneralUrl({
  url = '',
  title = '',
  description = '',
  focusActive = false,
  unknownSite24hGateEnabled = false,
  customHashedDomains = [],
  whitelistDomains = [],
  blacklistDomains = [],
  tempPasses = []
}) {
  // 24 小时常驻不良网页防线（无论是否开启专注模式均生效！）
  const nsfw = isNsfwTarget({ url, title, description, customHashedDomains });
  if (nsfw.blocked) {
    return {
      decision: 'shield_block',
      reason: '猫猫 24 小时护盾已拦截，深呼吸十秒离开这里吧，我在 Antigravity 陪你。',
      desensitized: true
    };
  }

  const domain = extractDomainFromUrl(url);
  if (isLocalOrLanDomain(domain)) {
    return { decision: 'allow', reason: '本地/局域网页面放行' };
  }

  const now = Date.now();
  const activePass = tempPasses.find((p) => p.expiresAt > now && (p.targetKey === domain || p.targetKey === url));
  if (activePass) {
    return {
      decision: 'allow',
      reason: `已持有猫猫批复的限时放行条（剩余约 ${Math.max(1, Math.ceil((activePass.expiresAt - now) / 60000))} 分钟）`
    };
  }

  if (!focusActive) {
    // 24 小时陌生站点首次准入门禁：不在可信白名单中的陌生网站，首次必须经猫猫审理！
    if (unknownSite24hGateEnabled && !isTrustedDailyDomain(domain, whitelistDomains)) {
      return {
        decision: 'pending_review',
        reason: `24h 陌生站点首次准入门禁：${domain} 尚未在猫猫信任白名单中，请前往 Antigravity 让猫猫亲自审一眼放行（正规站批准后可一键加入永久白名单，不合规站点将被哈希永久拉黑）`
      };
    }
    return { decision: 'allow', reason: '非专注时段可信站点正常放行' };
  }

  // 常见学习/开发站点默认放行
  const defaultStudyDomains = [
    'github.com', 'stackoverflow.com', 'developer.mozilla.org', 'docs.ros.org',
    'opencv.org', 'arxiv.org', 'scholar.google.com', 'cnki.net', 'ieeexplore.ieee.org',
    'wikipedia.org', 'chatgpt.com', 'gemini.google.com', 'claude.ai', 'notion.so',
    'feishu.cn', 'yuque.com', 'csdn.net', 'cnblogs.com', 'juejin.cn', 'runoob.com',
    'cppreference.com', 'pytorch.org', 'mathworks.com', 'wolframalpha.com', 'overleaf.com'
  ];
  if (
    defaultStudyDomains.some((d) => domain === d || domain.endsWith(`.${d}`)) ||
    whitelistDomains.some((d) => domain === d || domain.endsWith(`.${d}`))
  ) {
    return { decision: 'allow', reason: '学习/开发白名单站点放行' };
  }

  // 常见娱乐摸鱼站点默认拦截
  const defaultDistractionDomains = [
    'douyin.com', 'tiktok.com', 'kuaishou.com', 'xiaohongshu.com', 'weibo.com',
    'douyu.com', 'huya.com', 'twitch.tv', 'tieba.baidu.com', 'nga.cn', 'ngabbs.com',
    'hupu.com', '4399.com', 'steampowered.com', 'store.steampowered.com',
    'iqiyi.com', 'youku.com', 'v.qq.com', 'mgtv.com', 'netflix.com', 'youtube.com'
  ];
  if (
    defaultDistractionDomains.some((d) => domain === d || domain.endsWith(`.${d}`)) ||
    blacklistDomains.some((d) => domain === d || domain.endsWith(`.${d}`))
  ) {
    return {
      decision: 'pending_review',
      reason: `专注期间 ${domain} 属于易走神站点，若确需查资料，请在 Antigravity 向猫猫申请限时放行条`
    };
  }

  if (unknownSite24hGateEnabled && !isTrustedDailyDomain(domain, whitelistDomains)) {
    return {
      decision: 'pending_review',
      reason: `24h 陌生站点首次准入门禁：${domain} 尚未在猫猫信任白名单中，请先在 Antigravity 让猫猫审一眼放行`
    };
  }

  return { decision: 'allow', reason: '普通网页暂放行' };
}
