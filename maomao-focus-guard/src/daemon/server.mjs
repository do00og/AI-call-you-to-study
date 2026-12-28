import http from 'node:http';
import {
  DAEMON_PORT,
  FocusStore,
  archiveCompletedSession,
  computeMood,
  ensureTodayBucket,
  recordActivityFootprint,
  recordDetailedTimeline,
  recordEscapeEvent,
  recordMusicTrack,
  recordPhoneAppFootprint,
  recordRecentEvent
} from '../shared/store.mjs';
import { createPlatformAdapter } from './platform/index.mjs';
import { AdbPhoneMonitor } from './adb.mjs';
import {
  applyFocusAccounting,
  classifyPcActivity,
  computeElapsedSeconds,
  extractFootprintAndSafety,
  friendlyPhoneLabel,
  inferActivityState
} from './focus-accounting.mjs';
import { SnapshotManager } from './snapshot-manager.mjs';
import { executeAndRecordInterventions, planFocusInterventions } from './intervention.mjs';
import { evaluateFromExtension, handleDaemonHttpRequest } from './http-routes.mjs';

const TICK_MS = 4000;
const EXT_HEARTBEAT_TIMEOUT_MS = 90_000;

export class FocusGuardDaemon {
  constructor(dataDir, options = {}) {
    this.port = options.port ?? DAEMON_PORT;
    this.tickMs = options.tickMs ?? TICK_MS;
    this.store = options.store || new FocusStore(dataDir, { flushIntervalMs: options.flushIntervalMs });
    this.platform = options.platform || createPlatformAdapter();
    this.adb = options.adb || new AdbPhoneMonitor(this.store.dataDir);
    this.snapshots = new SnapshotManager(this.store.dataDir);
    this.server = null;
    this.timer = null;
    this.ticking = false;
    this.lastGameWarningAt = 0;
    this.lastTickWallAt = 0;
  }

  async start() {
    this.store.load();
    this.server = http.createServer((req, res) =>
      handleDaemonHttpRequest({ req, res, store: this.store, port: this.port })
    );

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, '127.0.0.1', () => {
        this.server.off('error', reject);
        const addr = this.server.address();
        if (addr && typeof addr === 'object' && addr.port) {
          this.port = addr.port;
        }
        resolve();
      });
    });

    const now = Date.now();
    this.lastTickWallAt = now;
    this.store.mutate(
      (s) => {
        s.daemon.pid = process.pid;
        s.daemon.startedAt = now;
        s.daemon.lastTickAt = now;
        s.daemon.platform = process.platform;
      },
      { urgent: true }
    );

    if (this.tickMs > 0) {
      this.timer = setInterval(() => {
        this.tick().catch(() => {});
      }, this.tickMs);
      await this.tick().catch(() => {});
    }
    return this;
  }

  async stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.platform.dispose();
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
    await this.store.close();
  }

  evaluateFromExtension(payload) {
    return evaluateFromExtension(this.store, payload);
  }

  async tick(now = Date.now()) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const current = this.store.getState();
      const [pc, phone] = await Promise.all([
        this.platform.pollActivity(),
        this.adb.checkStatus({
          blockedAppsMap: current.rules.androidBlockedApps,
          whitelistApps: current.rules.androidWhitelistApps || [],
          strictWhitelistMode: current.rules.adbStrictWhitelistMode !== false,
          tempPasses: current.tempPasses || [],
          lastWirelessTarget: current.rules.adbLastWirelessTarget || ''
        })
      ]);

      const dtSec = computeElapsedSeconds(this.lastTickWallAt, now, Math.round(this.tickMs / 1000) || 4);
      this.lastTickWallAt = now;

      let immediateNotice = null;
      let interventionPlan = null;
      let snapshotTask = null;
      let urgentFlush = false;

      this.store.mutate((s) => {
        const today = ensureTodayBucket(s, now);
        s.daemon.lastTickAt = now;

        // 1. 清理过期放行条与超时待审（15 分钟）
        s.tempPasses = s.tempPasses.filter((p) => p.expiresAt > now);
        s.pendingReviews = s.pendingReviews.filter((r) => now - r.requestedAt < 15 * 60_000);

        // 2. 检查专注倒计时自然完成
        if (s.focus.active && s.focus.endsAt && now >= s.focus.endsAt) {
          const finishedSubject = s.focus.subject || '本轮专注';
          archiveCompletedSession(s, now);
          s.focus.active = false;
          s.focus.strikeLevel = 0;
          s.focus.distractionCountInSession = 0;
          s.live.adbWasConnectedInFocus = false;
          s.unlockFlow.active = false;
          today.completedSessions += 1;
          recordRecentEvent(s, 'session_complete', `顺利完成「${finishedSubject}」专注！`, now);
          urgentFlush = true;
          immediateNotice = {
            title: '猫猫夸夸时间 ✨',
            message: `太棒啦！你顺利完成了「${finishedSubject}」专注，快站起来伸个懒腰喝口水吧～`,
            level: 'info'
          };
        }

        // 3. 更新电脑实时状态与精准分类
        const proc = (pc.processName || '').toLowerCase();
        const title = pc.title || '';
        const idleSec = Number(pc.idleSeconds) || 0;
        const currentMusic = String(pc.currentMusic || '').trim();
        const watchingBiliVideo =
          s.live.browserDomain.includes('bilibili.com') && s.live.browserUrl.includes('/video/');

        s.live.pcProcessName = proc;
        s.live.pcWindowTitle = title.slice(0, 140);
        s.live.pcIdleSeconds = idleSec;
        if (currentMusic) {
          s.live.currentMusic = currentMusic.slice(0, 80);
          recordMusicTrack(s, s.live.currentMusic, now);
        }
        if (/snipaste/i.test(proc)) {
          s.live.lastSnipAt = now;
        }

        const classification = classifyPcActivity({
          proc,
          idleSec,
          runningProcesses: pc.runningProcesses,
          gameProcesses: s.rules.gameProcesses,
          focusActive: s.focus.active,
          paperMode: s.focus.paperMode,
          watchingBiliVideo
        });
        s.live.pcCategory = classification.pcCategory;

        // 4. 更新浏览器扩展心跳
        const extAlive =
          s.live.extensionLastHeartbeat > 0 && now - s.live.extensionLastHeartbeat < EXT_HEARTBEAT_TIMEOUT_MS;
        if (s.focus.active && s.live.extensionConnected && !extAlive) {
          recordEscapeEvent(s, 'extension_offline', '专注期间浏览器守护扩展心跳中断（疑似被停用或关闭）', now);
          urgentFlush = true;
          immediateNotice = {
            title: '猫猫发现扩展掉线啦',
            message: '专注期间浏览器守护扩展失联了，请确认没有不小心停用扩展哦～',
            level: 'strict'
          };
        }
        s.live.extensionConnected = extAlive;

        // 5. 更新安卓 ADB 手机联动状态
        const prevAdbConnected = s.live.adbConnected;
        const phoneFriendly = friendlyPhoneLabel(phone.foregroundPackage, phone.foregroundLabel);
        s.live.adbConnected = phone.connected;
        s.live.adbDeviceId = phone.deviceId;
        s.live.adbScreenOn = phone.screenOn;
        s.live.adbForegroundPackage = phone.foregroundPackage;
        s.live.adbForegroundLabel = phoneFriendly;

        if (phone.connected && phone.deviceId && phone.deviceId.includes(':')) {
          s.rules.adbLastWirelessTarget = phone.deviceId;
        }
        if (phone.reconnectedTarget) {
          recordRecentEvent(s, 'phone_reconnected', `无线 ADB 已自动重连手机 (${phone.reconnectedTarget})`, now);
        }
        if (phone.connected && phone.screenOn && phoneFriendly) {
          recordPhoneAppFootprint(s, phoneFriendly, dtSec, now);
        }
        if (s.focus.active && phone.connected) {
          s.live.adbWasConnectedInFocus = true;
        }
        if (s.focus.active && s.live.adbWasConnectedInFocus && prevAdbConnected && !phone.connected) {
          recordEscapeEvent(s, 'phone_unplugged', '专注期间安卓手机 USB 数据线断开连接', now);
          urgentFlush = true;
          immediateNotice = {
            title: '猫猫盯紧中 · 手机断连提醒',
            message: '检测到专注期间手机数据线被拔掉了哦！请把手机放回桌边专心复习～',
            level: 'strict'
          };
        }

        // 6. 基于真实经过时间累计专注/分心时长 & 记录足迹
        applyFocusAccounting(s, { dtSec, classification, now });

        const { footprintLabel, snapshotSafe } = extractFootprintAndSafety({
          proc,
          title,
          idleSec,
          focusActive: s.focus.active,
          paperMode: s.focus.paperMode,
          live: s.live,
          customNsfwHashes: s.rules.customNsfwHashes
        });
        if (footprintLabel) {
          recordActivityFootprint(s, footprintLabel, dtSec, now);
          recordDetailedTimeline(s, /snipaste/i.test(proc) ? 'snip' : 'pc', footprintLabel, dtSec, now);
        }

        const recentSwitches = this.snapshots.trackWindowSwitch(proc, footprintLabel, now);
        const inferred = inferActivityState({
          focusActive: s.focus.active,
          paperMode: s.focus.paperMode,
          idleSec,
          proc,
          title,
          recentSwitches
        });
        s.live.activityState = inferred.code;
        s.live.activityStateLabel = inferred.label;

        if (inferred.code === 'deep_focus' || (s.focus.active && !classification.foregroundGame && !classification.isAway)) {
          s.live.continuousFocusSeconds = (s.live.continuousFocusSeconds || 0) + dtSec;
        } else if (inferred.code === 'away' || classification.foregroundGame) {
          s.live.continuousFocusSeconds = 0;
        }

        snapshotTask = this.snapshots.planCapture({
          now,
          snapshotSafe,
          idleSec,
          footprintLabel,
          activityLabel: inferred.label,
          music: s.live.currentMusic,
          hasCapturer: typeof this.platform.captureSnapshot === 'function'
        });

        // 7. 专注期分级干预规划（外部强杀/ADB 干预等执行完再记账）
        interventionPlan = planFocusInterventions(s, {
          now,
          classification,
          idleSec,
          phone,
          phoneFriendly,
          dtSec,
          lastGameWarningAt: this.lastGameWarningAt
        });
        this.lastGameWarningAt = interventionPlan.nextGameWarningAt;

        s.live.mood = computeMood(s);
      }, { urgent: false });

      if (urgentFlush) {
        this.store.scheduleFlush(true);
      }

      // 独立定时清理超过 24 小时或全局超 200 张的过期截图
      this.snapshots.maybePruneExpired(this.store, now);

      // 先执行外部干预，再按实际结果记账
      const interventionNotice = await executeAndRecordInterventions({
        store: this.store,
        platform: this.platform,
        adb: this.adb,
        plan: interventionPlan
      });

      if (snapshotTask) {
        await this.snapshots.executeCapture(snapshotTask, {
          platform: this.platform,
          store: this.store
        });
      }

      const finalNotice = interventionNotice || immediateNotice;
      if (finalNotice) {
        await this.platform.notifyDesktop(finalNotice.title, finalNotice.message, finalNotice.level);
      }
    } finally {
      this.ticking = false;
    }
  }
}
