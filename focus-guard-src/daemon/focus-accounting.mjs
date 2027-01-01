import { isNsfwTarget } from '../shared/rules.mjs';
import { ensureTodayBucket } from '../shared/store.mjs';

export const SENSITIVE_SNAPSHOT_REGEX =
  /(密码|password|passcode|login|sign\s*in|登录|支付|alipay|wechat\s*pay|收银台|银行|bank|1password|bitwarden|keepass|vault|私密|隐私|无痕|incognito|inprivate)/i;

export const FRIENDLY_ANDROID_APPS = {
  'com.tencent.mm': '微信',
  'com.tencent.mobileqq': 'QQ',
  'com.netease.cloudmusic': '网易云音乐',
  'com.tencent.qqmusic': 'QQ音乐',
  'tv.danmaku.bili': 'B站(手机版)',
  'com.twitter.android': 'X / Twitter',
  'com.ss.android.ugc.aweme': '抖音',
  'com.ss.android.ugc.aweme.lite': '抖音极速版',
  'com.smile.gifmaker': '快手',
  'com.xingin.xhs': '小红书',
  'com.zhihu.android': '知乎',
  'com.sina.weibo': '微博',
  'com.baidu.tieba': '百度贴吧',
  'com.coolapk.market': '酷安',
  'jp.pxv.android': 'Pixiv',
  'com.android.settings': '系统设置',
  'com.bbk.launcher2': '手机桌面',
  'com.vivo.launcher': '手机桌面',
  'com.vivo.gallery': '相册',
  'com.android.chrome': 'Chrome浏览器',
  'com.microsoft.emmx': 'Edge浏览器',
  'com.quark.browser': '夸克浏览器',
  'com.vivo.browser': 'vivo浏览器',
  'com.eg.android.AlipayGphone': '支付宝',
  'com.taobao.taobao': '淘宝',
  'com.jingdong.app.mall': '京东',
  'org.telegram.messenger': 'Telegram',
  'com.eusoft.eudic': '欧路词典',
  'com.youdao.dict': '网易有道词典',
  'com.chaoxing.mobile': '学习通',
  'cn.wps.moffice_eng': 'WPS',
  'com.intsig.camscanner': '扫描全能王'
};

export function friendlyPhoneLabel(pkg, fallbackLabel = '') {
  if (!pkg) return fallbackLabel || '';
  return FRIENDLY_ANDROID_APPS[pkg] || fallbackLabel || pkg;
}

/**
 * 基于真实墙钟时间差计算本轮经过秒数：
 * - 避免写死 4 秒导致的跳 tick 漏算与系统负载漂移
 * - 上限夹断（默认 60 秒）防止电脑休眠唤醒后一次暴增数小时
 */
export function computeElapsedSeconds(lastTickAt, now, fallbackSec = 4, maxClampSec = 60) {
  if (!lastTickAt || typeof lastTickAt !== 'number' || now <= lastTickAt) {
    return fallbackSec;
  }
  const raw = Math.round((now - lastTickAt) / 1000);
  if (raw <= 0) return 1;
  return Math.min(maxClampSec, raw);
}

/**
 * 精准区分前台游戏、后台残留游戏进程、离开电脑与正常学习状态
 */
export function classifyPcActivity({
  proc = '',
  idleSec = 0,
  runningProcesses = [],
  gameProcesses = [],
  focusActive = false,
  paperMode = false,
  watchingBiliVideo = false
}) {
  const lowerProc = String(proc || '').toLowerCase();
  const gameSet = new Set((gameProcesses || []).map((g) => String(g || '').toLowerCase()));
  const runningList = Array.isArray(runningProcesses)
    ? runningProcesses.map((p) => String(p || '').toLowerCase())
    : [];

  const foregroundGame = gameSet.has(lowerProc) ? lowerProc : '';
  const backgroundGame = !foregroundGame ? runningList.find((p) => gameSet.has(p)) || '' : '';
  const detectedGame = foregroundGame || backgroundGame;

  const isAway = idleSec >= 120 && !(focusActive && paperMode) && !watchingBiliVideo;

  let pcCategory = 'study';
  if (foregroundGame) {
    pcCategory = 'game';
  } else if (isAway || idleSec >= 60) {
    pcCategory = 'idle';
  } else {
    pcCategory = 'study';
  }

  return {
    proc: lowerProc,
    foregroundGame,
    backgroundGame,
    detectedGame,
    watchingBiliVideo,
    isAway,
    pcCategory
  };
}

/**
 * 依据精准状态分类累加专注/分心时长：
 * - 专注期内：仅前台玩游戏计入分心；离开电脑（非纸笔且非看网课）不虚增专注时长；
 *   前台正常学习时，即便后台残留 Steam 等进程，也正常累加专注时长。
 * - 非专注期：仅前台玩游戏时计入分心时长。
 */
export function applyFocusAccounting(state, { dtSec, classification, now = Date.now() }) {
  if (!(dtSec > 0)) return 'none';
  const today = ensureTodayBucket(state, now);
  const f = state.focus;

  if (state.focus.active) {
    if (classification.foregroundGame) {
      f.distractedSec += dtSec;
      today.sessionGameSeconds += dtSec;
      today.distractionSeconds += dtSec;
      return 'distraction';
    }
    if (classification.isAway) {
      f.awaySec += dtSec;
      today.awaySeconds += dtSec;
      return 'away';
    }
    f.focusedSec += dtSec;
    today.focusSeconds += dtSec;
    const hour = new Date(now).getHours();
    today.hourlyFocus[hour] = (today.hourlyFocus[hour] || 0) + dtSec;
    return 'focus';
  }

  if (classification.foregroundGame) {
    today.distractionSeconds += dtSec;
    return 'distraction';
  }
  return 'idle';
}

// 周期采样与手动结束共用同一段计时，避免跨午夜或最后不足一个采样周期时漏记。
export function accountInterval(state, from, end, classification) {
  const start = Math.max(from, state.daemon.accountedUntil || 0, end - 60_000,
    state.focus.active ? state.focus.startedAt || 0 : 0);
  const seconds = Math.max(0, Math.round(end / 1000) - Math.round(start / 1000));
  const midnight = new Date(end).setHours(0, 0, 0, 0);
  const before = Math.min(seconds, Math.max(0, Math.round(midnight / 1000) - Math.round(start / 1000)));
  if (before) applyFocusAccounting(state, { dtSec: before, classification, now: midnight - 1 });
  applyFocusAccounting(state, { dtSec: seconds - before, classification, now: end });
  return seconds;
}

export function inferActivityState({ focusActive, paperMode, idleSec, proc, title, recentSwitches }) {
  if (idleSec >= 120) {
    return focusActive && paperMode
      ? { code: 'deep_focus', label: '纸笔沉浸做题' }
      : { code: 'away', label: '离开电脑/休息' };
  }
  if (/snipaste/i.test(proc)) {
    return { code: 'researching', label: '截题/整理笔记' };
  }
  if (/^(qq|qqex|wechat|weixin|tim|telegram|discord)\.exe$/i.test(proc)) {
    return { code: 'chatting', label: '聊消息/看文档' };
  }
  if (/^(cloudmusic|qqmusic|spotify|yesplaymusic)\.exe$/i.test(proc)) {
    return { code: 'resting', label: '选歌/听音乐' };
  }
  if (recentSwitches >= 5) {
    return { code: 'researching', label: '翻查对照/高频切换' };
  }
  if (
    /^(wps|winword|excel|powerpnt|acrobat|acrord32|foxit|sumatrapdf|code|antigravity|cursor|clion64|pycharm64|idea64|matlab|sldworks|obsidian|typora|notion)\.exe$/i.test(
      proc
    )
  ) {
    return { code: 'deep_focus', label: '深度沉浸学习/研发' };
  }
  if (/\.(pdf|docx?|pptx?|xlsx?|md)\b/i.test(title)) {
    return { code: 'deep_focus', label: '专注阅读资料' };
  }
  return { code: 'browsing', label: '浏览/查看内容' };
}

export function extractFootprintAndSafety({ proc, title, idleSec, focusActive, paperMode, live, customNsfwHashes }) {
  const isBrowserProc = /^(msedge|chrome|firefox|brave|opera|arc|vivaldi)\.exe$/i.test(proc);
  let footprintLabel = '';
  let snapshotSafe = true;

  if (idleSec >= 120) {
    footprintLabel = focusActive && paperMode ? '纸笔做题/看书' : '离开电脑/休息';
  } else if (isBrowserProc && live.browserTitle) {
    const nsfwCheck = isNsfwTarget({
      url: live.browserUrl,
      title: live.browserTitle,
      customHashedDomains: customNsfwHashes
    });
    if (nsfwCheck.blocked) {
      snapshotSafe = false;
    } else {
      const cleanTitle = live.browserTitle
        .replace(/\s*[-–—]\s*(Microsoft.?Edge|Google Chrome|Mozilla Firefox|哔哩哔哩_bilibili).*$/i, '')
        .trim()
        .slice(0, 48);
      footprintLabel = live.browserDomain ? `${cleanTitle} [${live.browserDomain}]` : cleanTitle;
      if (SENSITIVE_SNAPSHOT_REGEX.test(`${live.browserUrl} ${live.browserTitle}`)) {
        snapshotSafe = false;
      }
    }
  } else if (title || proc) {
    const nsfwTitleCheck = isNsfwTarget({ title, customHashedDomains: customNsfwHashes });
    if (nsfwTitleCheck.blocked) {
      snapshotSafe = false;
    } else {
      const cleanWin = title
        .replace(/\s*[-–—]\s*(Microsoft.?Edge|Google Chrome|Mozilla Firefox).*$/i, '')
        .replace(/\s+和另外\s+\d+\s+个页面.*$/i, '')
        .trim()
        .slice(0, 52);
      const appName = proc.replace(/\.exe$/i, '');
      footprintLabel = cleanWin ? (appName ? `${cleanWin} (${appName})` : cleanWin) : appName;
      if (SENSITIVE_SNAPSHOT_REGEX.test(title)) {
        snapshotSafe = false;
      }
    }
  }

  return { footprintLabel, snapshotSafe };
}
