import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  DAEMON_PORT,
  FocusStore,
  getTodayKey,
  ensureTodayBucket,
  recordEscapeEvent,
  recordRecentEvent,
  recordActivityFootprint,
  recordDetailedTimeline,
  recordPhoneAppFootprint,
  recordMusicTrack,
  recordSnapshotMeta,
  archiveCompletedSession,
  computeMood
} from '../shared/store.mjs';
import {
  evaluateBilibiliPage,
  evaluateGeneralUrl,
  extractDomainFromUrl,
  isNsfwTarget
} from '../shared/rules.mjs';
import { createPlatformAdapter } from './platform/index.mjs';
import { AdbPhoneMonitor } from './adb.mjs';

const TICK_MS = 4000;
const EXT_HEARTBEAT_TIMEOUT_MS = 90_000;
const SNAPSHOT_INTERVAL_MS = 120_000; // 每 2 分钟定时抓拍一张轻量缩略图
const SNAPSHOT_SWITCH_DELAY_MS = 8_000; // 切窗停留 8 秒后防抖补拍
const SNAPSHOT_MIN_GAP_MS = 15_000; // 两次抓拍最小间隔 15 秒

const SENSITIVE_SNAPSHOT_REGEX = /(密码|password|passcode|login|sign\s*in|登录|支付|alipay|wechat\s*pay|收银台|银行|bank|1password|bitwarden|keepass|vault|私密|隐私|无痕|incognito|inprivate)/i;

const FRIENDLY_ANDROID_APPS = {
  'com.tencent.mm': '微信',
  'com.tencent.mobileqq': 'QQ',
  'com.netease.cloudmusic': '网易云音乐',
  'com.tencent.qqmusic': 'QQ音乐',
  'tv.danmaku.bili': 'B站(手机版)',
  'com.twitter.android': 'X / Twitter',
  'com.ss.android.ugc.aweme': '抖音',
  'com.xingin.xhs': '小红书',
  'com.zhihu.android': '知乎',
  'com.sina.weibo': '微博',
  'com.android.settings': '系统设置',
  'com.bbk.launcher2': '手机桌面',
  'com.vivo.gallery': '相册',
  'com.android.chrome': 'Chrome浏览器',
  'com.microsoft.emmx': 'Edge浏览器',
  'com.quark.browser': '夸克浏览器',
  'com.eg.android.AlipayGphone': '支付宝',
  'com.taobao.taobao': '淘宝',
  'com.jingdong.app.mall': '京东',
  'org.telegram.messenger': 'Telegram'
};

function friendlyPhoneLabel(pkg, fallbackLabel) {
  if (!pkg) return fallbackLabel || '';
  return FRIENDLY_ANDROID_APPS[pkg] || fallbackLabel || pkg;
}

function inferActivityState({ focusActive, paperMode, idleSec, proc, title, recentSwitches }) {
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
  if (/^(wps|winword|excel|powerpnt|acrobat|acrord32|foxit|sumatrapdf|code|antigravity|cursor|clion64|pycharm64|idea64|matlab|sldworks|obsidian|typora|notion)\.exe$/i.test(proc)) {
    return { code: 'deep_focus', label: '深度沉浸学习/研发' };
  }
  if (/\.(pdf|docx?|pptx?|xlsx?|md)\b/i.test(title)) {
    return { code: 'deep_focus', label: '专注阅读资料' };
  }
  return { code: 'browsing', label: '浏览/查看内容' };
}

export class FocusGuardDaemon {
  constructor(dataDir) {
    this.store = new FocusStore(dataDir);
    this.platform = createPlatformAdapter();
    this.adb = new AdbPhoneMonitor(this.store.dataDir);
    this.server = null;
    this.timer = null;
    this.ticking = false;
    this.lastGameWarningAt = 0;
    this.lastSnapAt = 0;
    this.lastWindowKey = '';
    this.windowChangedAt = 0;
    this.windowSnapped = false;
    this.recentSwitchTimes = [];
  }

  async start() {
    this.server = http.createServer((req, res) => this.handleHttp(req, res));

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(DAEMON_PORT, '127.0.0.1', () => {
        this.server.off('error', reject);
        resolve();
      });
    });

    this.store.update((s) => {
      s.daemon.pid = process.pid;
      s.daemon.startedAt = Date.now();
      s.daemon.lastTickAt = Date.now();
      s.daemon.platform = process.platform;
    });

    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, TICK_MS);
    await this.tick().catch(() => {});
    return this;
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.platform.dispose();
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
    }
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = Date.now();
      const snapshot = this.store.read();
      const [pc, phone] = await Promise.all([
        this.platform.pollActivity(),
        this.adb.checkStatus(snapshot.rules.androidBlockedApps)
      ]);

      let desktopNotice = null;
      let processToStop = null;
      let adbIntervention = null;
      let snapshotTask = null;

      this.store.update((s) => {
        const today = ensureTodayBucket(s);
        s.daemon.lastTickAt = now;

        // 1. 清理过期的临时放行条和待审请求（15 分钟超时）
        s.tempPasses = s.tempPasses.filter((p) => p.expiresAt > now);
        s.pendingReviews = s.pendingReviews.filter((r) => now - r.requestedAt < 15 * 60_000);

        // 2. 检查专注倒计时是否自然完成
        if (s.focus.active && s.focus.endsAt && now >= s.focus.endsAt) {
          const finishedSubject = s.focus.subject || '本轮专注';
          archiveCompletedSession(s, now);
          s.focus.active = false;
          s.focus.strikeLevel = 0;
          s.focus.distractionCountInSession = 0;
          s.live.adbWasConnectedInFocus = false;
          s.unlockFlow.active = false;
          today.completedSessions += 1;
          recordRecentEvent(s, 'session_complete', `顺利完成「${finishedSubject}」专注！`);
          desktopNotice = {
            title: '猫猫夸夸时间 ✨',
            message: `太棒啦！你顺利完成了「${finishedSubject}」专注，快站起来伸个懒腰喝口水吧～`,
            level: 'info'
          };
        }

        // 3. 更新电脑实时状态
        const proc = (pc.processName || '').toLowerCase();
        const title = pc.title || '';
        const idleSec = Number(pc.idleSeconds) || 0;
        const currentMusic = String(pc.currentMusic || '').trim();
        const runningList = Array.isArray(pc.runningProcesses) ? pc.runningProcesses : [];

        s.live.pcProcessName = proc;
        s.live.pcWindowTitle = title.slice(0, 140);
        s.live.pcIdleSeconds = idleSec;
        if (currentMusic) {
          s.live.currentMusic = currentMusic.slice(0, 80);
          recordMusicTrack(s, s.live.currentMusic);
        }
        if (/snipaste/i.test(proc)) {
          s.live.lastSnipAt = now;
        }

        // 判断游戏进程（前台或后台运行）
        const gameSet = new Set(s.rules.gameProcesses.map((g) => g.toLowerCase()));
        const detectedGame =
          (gameSet.has(proc) ? proc : '') ||
          runningList.find((p) => gameSet.has(p)) ||
          '';

        if (detectedGame) {
          s.live.pcCategory = 'game';
        } else if (idleSec >= 60) {
          s.live.pcCategory = 'idle';
        } else {
          s.live.pcCategory = 'study';
        }

        // 4. 更新浏览器扩展心跳状态（专注期间原本在线但突然失联 -> 逃逸事件）
        const extAlive = s.live.extensionLastHeartbeat > 0 && now - s.live.extensionLastHeartbeat < EXT_HEARTBEAT_TIMEOUT_MS;
        if (s.focus.active && s.live.extensionConnected && !extAlive) {
          recordEscapeEvent(s, 'extension_offline', '专注期间浏览器守护扩展心跳中断（疑似被停用或关闭）');
          desktopNotice = {
            title: '猫猫发现扩展掉线啦',
            message: '专注期间浏览器守护扩展失联了，请确认没有不小心停用扩展哦～',
            level: 'strict'
          };
        }
        s.live.extensionConnected = extAlive;

        // 5. 更新安卓 ADB 手机联动状态（含全天候手机 App 停留记录）
        const prevAdbConnected = s.live.adbConnected;
        const phoneFriendly = friendlyPhoneLabel(phone.foregroundPackage, phone.foregroundLabel);
        s.live.adbConnected = phone.connected;
        s.live.adbDeviceId = phone.deviceId;
        s.live.adbScreenOn = phone.screenOn;
        s.live.adbForegroundPackage = phone.foregroundPackage;
        s.live.adbForegroundLabel = phoneFriendly;

        if (phone.connected && phone.screenOn && phoneFriendly) {
          recordPhoneAppFootprint(s, phoneFriendly, Math.round(TICK_MS / 1000));
        }

        if (s.focus.active && phone.connected) {
          s.live.adbWasConnectedInFocus = true;
        }
        if (s.focus.active && s.live.adbWasConnectedInFocus && prevAdbConnected && !phone.connected) {
          recordEscapeEvent(s, 'phone_unplugged', '专注期间安卓手机 USB 数据线断开连接');
          desktopNotice = {
            title: '猫猫盯紧中 · 手机断连提醒',
            message: '检测到专注期间手机数据线被拔掉了哦！请把手机放回桌边专心复习～',
            level: 'strict'
          };
        }

        // 6. 累计今日时长 & 记录非敏感学习足迹（严格跳过 24h 护盾命中内容）
        const dtSec = Math.round(TICK_MS / 1000);
        if (s.focus.active) {
          if (detectedGame) {
            today.distractionSeconds += dtSec;
          } else {
            today.focusSeconds += dtSec;
          }
        } else if (detectedGame) {
          today.distractionSeconds += dtSec;
        }

        const isBrowserProc = /^(msedge|chrome|firefox|brave|opera|arc|vivaldi)\.exe$/i.test(proc);
        let footprintLabel = '';
        let snapshotSafe = true;
        if (idleSec >= 120) {
          footprintLabel = s.focus.active && s.focus.paperMode ? '纸笔做题/看书' : '离开电脑/休息';
        } else if (isBrowserProc && s.live.browserTitle) {
          const nsfwCheck = isNsfwTarget({
            url: s.live.browserUrl,
            title: s.live.browserTitle,
            customHashedDomains: s.rules.customNsfwHashes
          });
          if (nsfwCheck.blocked) {
            snapshotSafe = false;
          } else {
            const cleanTitle = s.live.browserTitle
              .replace(/\s*[-–—]\s*(Microsoft.?Edge|Google Chrome|Mozilla Firefox|哔哩哔哩_bilibili).*$/i, '')
              .trim()
              .slice(0, 48);
            footprintLabel = s.live.browserDomain ? `${cleanTitle} [${s.live.browserDomain}]` : cleanTitle;
            if (SENSITIVE_SNAPSHOT_REGEX.test(`${s.live.browserUrl} ${s.live.browserTitle}`)) {
              snapshotSafe = false;
            }
          }
        } else if (title || proc) {
          const nsfwTitleCheck = isNsfwTarget({ title, customHashedDomains: s.rules.customNsfwHashes });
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
        if (footprintLabel) {
          recordActivityFootprint(s, footprintLabel, dtSec);
          recordDetailedTimeline(s, /snipaste/i.test(proc) ? 'snip' : 'pc', footprintLabel, dtSec);
        }

        // 切窗频率统计与学习状态推断
        const winKey = `${proc}|${footprintLabel}`;
        if (winKey !== this.lastWindowKey && footprintLabel) {
          this.lastWindowKey = winKey;
          this.windowChangedAt = now;
          this.windowSnapped = false;
          this.recentSwitchTimes.push(now);
        }
        this.recentSwitchTimes = this.recentSwitchTimes.filter((t) => now - t < 120_000);
        const inferred = inferActivityState({
          focusActive: s.focus.active,
          paperMode: s.focus.paperMode,
          idleSec,
          proc,
          title,
          recentSwitches: this.recentSwitchTimes.length
        });
        s.live.activityState = inferred.code;
        s.live.activityStateLabel = inferred.label;
        if (inferred.code === 'deep_focus' || (s.focus.active && !detectedGame && idleSec < 120)) {
          s.live.continuousFocusSeconds = (s.live.continuousFocusSeconds || 0) + dtSec;
        } else if (inferred.code === 'away' || detectedGame) {
          s.live.continuousFocusSeconds = 0;
        }

        // 智能双触发本地视觉快照判定（每 2 分钟定时 + 切窗停留 8 秒防抖补拍；自动跳过敏感页）
        const dueInterval = now - this.lastSnapAt >= SNAPSHOT_INTERVAL_MS;
        const dueSwitch =
          !this.windowSnapped &&
          this.windowChangedAt > 0 &&
          now - this.windowChangedAt >= SNAPSHOT_SWITCH_DELAY_MS &&
          now - this.lastSnapAt >= SNAPSHOT_MIN_GAP_MS;
        if (snapshotSafe && idleSec < 120 && (dueInterval || dueSwitch) && typeof this.platform.captureSnapshot === 'function') {
          const reason = dueInterval ? 'interval' : 'switch';
          const stamp = new Date(now).toTimeString().slice(0, 8).replace(/:/g, '');
          const outPath = path.join(this.store.dataDir, 'snapshots', getTodayKey(), `snap_${stamp}_${reason}.jpg`);
          snapshotTask = {
            outPath,
            reason,
            label: footprintLabel,
            state: inferred.label,
            music: s.live.currentMusic || ''
          };
        }

        // 7. 专注模式分级干预逻辑
        if (s.focus.active) {
          // 7a. 游戏进程分级干预
          if (detectedGame && now - this.lastGameWarningAt > 15_000) {
            this.lastGameWarningAt = now;
            s.focus.distractionCountInSession += 1;
            s.focus.strikeLevel = Math.min(3, s.focus.strikeLevel + 1);
            if (s.focus.strikeLevel === 1) {
              recordRecentEvent(s, 'game_warn', `检测到游戏进程 ${detectedGame}（1级温柔提醒）`);
              desktopNotice = {
                title: '猫猫温柔提醒 🐱',
                message: `抓到你打开了 ${detectedGame}！现在还在「${s.focus.subject}」专注时间哦，快关掉回到学习吧～`,
                level: 'info'
              };
            } else {
              processToStop = detectedGame;
              recordRecentEvent(s, 'game_blocked', `专注期反复开启游戏 ${detectedGame}，已自动关闭进程`);
              desktopNotice = {
                title: '猫猫已拦下游戏 🛡️',
                message: `专注期间不许开 ${detectedGame} 哦！猫猫已经帮你把它关掉了，坚持完成这轮再玩！`,
                level: 'strict'
              };
            }
          }

          // 7b. 安卓手机 ADB 分级干预
          if (phone.connected && phone.screenOn && phone.isBlockedApp && s.rules.adbInterventionEnabled) {
            today.phoneDistractionSeconds += dtSec;
            s.focus.distractionCountInSession += 1;
            s.focus.strikeLevel = Math.min(3, Math.max(1, s.focus.strikeLevel + 1));
            if (s.focus.strikeLevel === 1) {
              recordRecentEvent(s, 'phone_warn', `手机前台检测到 ${phone.foregroundLabel}`);
              desktopNotice = {
                title: '抓到低头看手机啦 📱',
                message: `猫猫看见你在手机上打开了「${phone.foregroundLabel}」哦！快熄屏继续复习吧～`,
                level: 'info'
              };
            } else {
              adbIntervention = {
                deviceId: phone.deviceId,
                pkg: phone.foregroundPackage,
                level: s.focus.strikeLevel,
                label: phone.foregroundLabel
              };
              recordRecentEvent(s, 'phone_intervened', `已对手机「${phone.foregroundLabel}」执行 ${s.focus.strikeLevel} 级干预`);
              desktopNotice = {
                title: '猫猫已帮你收起手机 📱🛡️',
                message: `专注期不许刷「${phone.foregroundLabel}」哦，猫猫已经帮你把手机退回桌面/熄屏啦！`,
                level: 'strict'
              };
            }
          }

          // 7c. 未插线时的智能空闲点名（非纸笔模式、非全屏 B 站网课）
          const idleLimitSec = (s.rules.idleCheckMinutes || 5) * 60;
          const watchingBiliVideo = s.live.browserDomain.includes('bilibili.com') && s.live.browserUrl.includes('/video/');
          if (
            !phone.connected &&
            !s.focus.paperMode &&
            !watchingBiliVideo &&
            idleSec >= idleLimitSec &&
            now - s.live.lastIdleCheckAt >= idleLimitSec * 1000
          ) {
            s.live.lastIdleCheckAt = now;
            recordRecentEvent(s, 'idle_ping', `电脑无操作已达 ${Math.floor(idleSec / 60)} 分钟，已触发猫猫点名`);
            desktopNotice = {
              title: '哈基米还在吗？🐱',
              message: `电脑已经 ${Math.floor(idleSec / 60)} 分钟没动静啦～是不是低头摸手机了？如果正在做纸质题，记得去侧栏点一下「纸笔模式」哦！`,
              level: 'info'
            };
          }
        }

        s.live.mood = computeMood(s);
      });

      if (processToStop) {
        await this.platform.stopProcess(processToStop);
      }
      if (adbIntervention) {
        await this.adb.intervene(adbIntervention.deviceId, adbIntervention.pkg, adbIntervention.level);
      }
      if (snapshotTask) {
        const snapRes = await this.platform.captureSnapshot(snapshotTask.outPath);
        if (snapRes && snapRes.ok) {
          this.lastSnapAt = Date.now();
          this.windowSnapped = true;
          this.store.update((s) => {
            recordSnapshotMeta(s, {
              path: snapRes.path || snapshotTask.outPath,
              reason: snapshotTask.reason,
              label: snapshotTask.label,
              state: snapshotTask.state,
              music: snapshotTask.music,
              bytes: snapRes.bytes || 0
            });
          });
        }
      }
      if (desktopNotice) {
        await this.platform.notifyDesktop(desktopNotice.title, desktopNotice.message, desktopNotice.level);
      }
    } finally {
      this.ticking = false;
    }
  }

  async handleHttp(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${DAEMON_PORT}`);
    const route = urlObj.pathname;

    try {
      if (req.method === 'GET' && route === '/health') {
        return sendJson(res, 200, { ok: true, pid: process.pid, port: DAEMON_PORT });
      }

      if (req.method === 'GET' && route === '/status') {
        const state = this.store.read();
        ensureTodayBucket(state);
        return sendJson(res, 200, { ok: true, state });
      }

      if (req.method === 'POST' && route === '/ext/heartbeat') {
        const body = await readJsonBody(req);
        const now = Date.now();
        const state = this.store.update((s) => {
          s.live.extensionLastHeartbeat = now;
          s.live.extensionConnected = true;
          if (body.url && !body.desensitized) {
            s.live.browserUrl = String(body.url).slice(0, 300);
            s.live.browserTitle = String(body.title || '').slice(0, 140);
            s.live.browserDomain = extractDomainFromUrl(body.url);
          }
          s.tempPasses = s.tempPasses.filter((p) => p.expiresAt > now);
          return s;
        });
        return sendJson(res, 200, {
          ok: true,
          focus: state.focus,
          rules: {
            bilibiliPurifyEnabled: state.rules.bilibiliPurifyEnabled,
            nsfw24hShieldEnabled: state.rules.nsfw24hShieldEnabled,
            whitelistUploaders: state.rules.whitelistUploaders,
            whitelistDomains: state.rules.whitelistDomains,
            blacklistDomains: state.rules.blacklistDomains
          },
          tempPasses: state.tempPasses,
          pendingCount: state.pendingReviews.length,
          mood: state.live.mood
        });
      }

      if (req.method === 'POST' && route === '/ext/evaluate') {
        const body = await readJsonBody(req);
        const result = this.evaluateFromExtension(body);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'POST' && route === '/ext/escape') {
        const body = await readJsonBody(req);
        this.store.update((s) => {
          recordEscapeEvent(s, String(body.kind || 'ext_escape'), String(body.summary || '浏览器端上报逃逸事件'));
        });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && route === '/ext/idle-ack') {
        this.store.update((s) => {
          s.live.lastIdleCheckAt = Date.now();
          recordRecentEvent(s, 'idle_ack', '已确认正在认真复习');
        });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && route === '/ctrl/start-focus') {
        const body = await readJsonBody(req);
        const subject = String(body.subject || '自主学习').trim();
        const duration = Math.min(240, Math.max(10, Number(body.duration_minutes) || 50));
        const now = Date.now();
        this.store.update((s) => {
          s.focus.active = true;
          s.focus.subject = subject;
          s.focus.goalNote = String(body.goal_note || '').trim().slice(0, 120);
          s.focus.durationMinutes = duration;
          s.focus.startedAt = now;
          s.focus.endsAt = now + duration * 60_000;
          s.focus.paperMode = Boolean(body.paper_mode);
          s.focus.phoneIsolated = Boolean(body.phone_isolated);
          s.focus.strikeLevel = 0;
          s.focus.distractionCountInSession = 0;
          s.focus.sessionActivities = {};
          s.focus.sessionTimeline = [];
          recordRecentEvent(s, 'session_start', `开始专注「${subject}」${duration} 分钟`);
        });
        return sendJson(res, 200, { ok: true, subject, duration });
      }

      if (req.method === 'POST' && route === '/ctrl/review') {
        const body = await readJsonBody(req);
        const reviewId = String(body.review_id || '').trim();
        const decision = body.decision === 'approve' ? 'approve' : 'reject';
        const mins = Math.min(120, Math.max(5, Number(body.allow_minutes) || 25));
        let msg = '';
        let ok = false;
        this.store.update((s) => {
          const idx = reviewId
            ? s.pendingReviews.findIndex((r) => r.id === reviewId)
            : (s.pendingReviews.length > 0 ? s.pendingReviews.length - 1 : -1);
          if (idx === -1) {
            msg = '未找到该待审记录或已过期。';
            return;
          }
          const item = s.pendingReviews[idx];
          s.pendingReviews.splice(idx, 1);
          ok = true;
          if (decision === 'approve') {
            s.tempPasses.push({
              targetKey: item.targetKey,
              title: item.title,
              expiresAt: Date.now() + mins * 60_000
            });
            msg = `猫猫批准放行《${item.title}》${mins} 分钟`;
            recordRecentEvent(s, 'review_approved', msg);
          } else {
            msg = `猫猫驳回灰区请求《${item.title}》`;
            recordRecentEvent(s, 'review_rejected', msg);
          }
        });
        return sendJson(res, 200, { ok, message: msg });
      }

      sendJson(res, 404, { ok: false, error: 'not_found' });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  evaluateFromExtension(payload) {
    const now = Date.now();
    const url = String(payload.url || '');
    const title = String(payload.title || '');
    const description = String(payload.description || '');
    const domain = extractDomainFromUrl(url);

    return this.store.update((s) => {
      const today = ensureTodayBucket(s);
      s.live.extensionLastHeartbeat = now;
      s.live.extensionConnected = true;

      // 第 1 步：24 小时常驻不良网页检查（命中后严格脱敏，不存 URL/标题）
      if (s.rules.nsfw24hShieldEnabled) {
        const generalCheck = evaluateGeneralUrl({
          url,
          title,
          description,
          focusActive: s.focus.active,
          customHashedDomains: s.rules.customNsfwHashes,
          whitelistDomains: s.rules.whitelistDomains,
          blacklistDomains: s.rules.blacklistDomains,
          tempPasses: s.tempPasses
        });
        if (generalCheck.decision === 'shield_block') {
          today.shieldBlockedCount += 1;
          s.live.mood = 'strict';
          recordRecentEvent(s, 'shield_blocked', '24 小时护盾已拦截一次高危访问（已完全脱敏）');
          return {
            decision: 'shield_block',
            reason: generalCheck.reason,
            strikeLevel: 3
          };
        }
      }

      // 非敏感页面才记录当前浏览器实时状态
      s.live.browserUrl = url.slice(0, 300);
      s.live.browserTitle = title.slice(0, 140);
      s.live.browserDomain = domain;

      if (!s.focus.active) {
        if (s.rules.unknownSite24hGateEnabled) {
          const gate = evaluateGeneralUrl({
            url,
            title,
            description,
            focusActive: false,
            unknownSite24hGateEnabled: true,
            customHashedDomains: s.rules.customNsfwHashes,
            whitelistDomains: s.rules.whitelistDomains,
            blacklistDomains: s.rules.blacklistDomains,
            tempPasses: s.tempPasses
          });
          if (gate.decision === 'pending_review') {
            const reviewId = enqueuePendingReview(s, {
              kind: 'web',
              targetKey: domain || url,
              url,
              bvid: null,
              title: title.slice(0, 120) || domain,
              zone: domain,
              uploader: '',
              tags: ['24h陌生站点准入'],
              description: description.slice(0, 180),
              focusSubject: '24h 陌生站点首次准入审核'
            });
            s.live.mood = 'alert';
            return { ...gate, reviewId, strikeLevel: 1 };
          }
        }
        return { decision: 'allow', reason: '非专注时段可信站点正常浏览', strikeLevel: 0 };
      }

      // 第 2 步：B 站专属四层判定
      if (domain === 'bilibili.com' || domain.endsWith('.bilibili.com')) {
        const res = evaluateBilibiliPage({
          url,
          title,
          zone: String(payload.zone || ''),
          uploader: String(payload.uploader || ''),
          tags: Array.isArray(payload.tags) ? payload.tags : [],
          description,
          focusSubject: s.focus.subject,
          whitelistUploaders: s.rules.whitelistUploaders,
          whitelistDomains: s.rules.whitelistDomains,
          tempPasses: s.tempPasses
        });

        if (res.decision === 'block') {
          s.focus.distractionCountInSession += 1;
          s.focus.strikeLevel = Math.min(3, s.focus.strikeLevel + 1);
          recordRecentEvent(s, 'bili_blocked', `拦截 B 站娱乐内容：${title.slice(0, 36)}`);
          return { ...res, strikeLevel: s.focus.strikeLevel };
        }

        if (res.decision === 'pending_review') {
          const reviewId = enqueuePendingReview(s, {
            kind: 'bilibili',
            targetKey: res.bvid || url,
            url,
            bvid: res.bvid,
            title: title.slice(0, 120),
            zone: String(payload.zone || ''),
            uploader: String(payload.uploader || ''),
            tags: Array.isArray(payload.tags) ? payload.tags.slice(0, 10) : [],
            description: description.slice(0, 180),
            focusSubject: s.focus.subject
          });
          s.live.mood = 'alert';
          return { ...res, reviewId, strikeLevel: s.focus.strikeLevel };
        }

        return { ...res, strikeLevel: s.focus.strikeLevel };
      }

      // 第 3 步：其余网页判定
      const gen = evaluateGeneralUrl({
        url,
        title,
        description,
        focusActive: s.focus.active,
        unknownSite24hGateEnabled: s.rules.unknownSite24hGateEnabled,
        customHashedDomains: s.rules.customNsfwHashes,
        whitelistDomains: s.rules.whitelistDomains,
        blacklistDomains: s.rules.blacklistDomains,
        tempPasses: s.tempPasses
      });

      if (gen.decision === 'pending_review') {
        const reviewId = enqueuePendingReview(s, {
          kind: 'web',
          targetKey: domain || url,
          url,
          bvid: null,
          title: title.slice(0, 120) || domain,
          zone: domain,
          uploader: '',
          tags: [],
          description: description.slice(0, 180),
          focusSubject: s.focus.subject
        });
        s.live.mood = 'alert';
        return { ...gen, reviewId, strikeLevel: s.focus.strikeLevel };
      }

      return { ...gen, strikeLevel: s.focus.strikeLevel };
    });
  }
}

function enqueuePendingReview(state, item) {
  const existing = state.pendingReviews.find((r) => r.targetKey === item.targetKey);
  if (existing) {
    existing.requestedAt = Date.now();
    return existing.id;
  }
  const id = `rev_${crypto.randomBytes(4).toString('hex')}`;
  state.pendingReviews.unshift({
    id,
    ...item,
    requestedAt: Date.now()
  });
  if (state.pendingReviews.length > 20) {
    state.pendingReviews.pop();
  }
  recordRecentEvent(state, 'pending_review', `灰区待审：${item.title.slice(0, 36)}（等待猫猫批复）`);
  return id;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8').trim();
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}
