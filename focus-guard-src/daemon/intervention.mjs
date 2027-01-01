import crypto from 'node:crypto';
import { computeMood, ensureTodayBucket, recordRecentEvent } from '../shared/store.mjs';

export function activeReviews(state, now = Date.now()) {
  return state.pendingReviews.filter(r => now - r.requestedAt < 15 * 60_000);
}

export function enqueuePendingReview(state, item, now = Date.now()) {
  state.pendingReviews = activeReviews(state, now);
  const existing = state.pendingReviews.find((r) => r.targetKey === item.targetKey);
  if (existing) {
    existing.requestedAt = now;
    return existing.id;
  }
  const id = `rev_${crypto.randomBytes(4).toString('hex')}`;
  state.pendingReviews.unshift({
    id,
    ...item,
    requestedAt: now
  });
  if (state.pendingReviews.length > 20) {
    state.pendingReviews.pop();
  }
  recordRecentEvent(state, 'pending_review', `灰区待审：${item.title.slice(0, 36)}（等待大肥鱼批复）`, now);
  return id;
}

/**
 * 在 tick 阶段仅决策干预动作与 1 级温和提醒，
 * 需要外部执行（关闭进程 / ADB 退回桌面熄屏）的动作绝不提前记为“已成功”！
 */
export function planFocusInterventions(state, { now, classification, watchingBiliVideo = false, idleSec, phone, phoneFriendly, dtSec, lastGameWarningAt }) {
  const plan = {
    desktopNotice: null,
    processToStop: null,
    adbIntervention: null,
    nextGameWarningAt: lastGameWarningAt
  };

  if (!state.focus.active) return plan;

  const today = ensureTodayBucket(state, now);

  // 1. 游戏进程分级干预
  const mode = state.rules.supervision;
  const { foregroundGame, backgroundGame } = classification;
  const game = foregroundGame || (mode === 'strict' ? backgroundGame : '');
  const f = state.focus;
  if (!game) f.gameWarned = '';
  if (!foregroundGame && backgroundGame && mode === 'normal' && f.backgroundNotified !== backgroundGame) {
    f.backgroundNotified = backgroundGame;
    plan.desktopNotice = { title: '后台应用提醒', message: backgroundGame + ' 在后台运行，不影响本轮专注计时。', level: 'info' };
  }
  if (game && (!f.gameWarned || game !== f.gameWarned || now - lastGameWarningAt > 15_000)) {
    const repeated = f.gameWarned === game && (mode !== 'normal' || f.gamePid === classification.foregroundPid);
    if (!repeated || mode !== 'companion') {
      plan.nextGameWarningAt = now;
      f.distractionCountInSession += 1;
      f.strikeLevel = Math.min(3, f.strikeLevel + 1);
      f.gameWarned = game;
      f.gamePid = mode === 'normal' ? classification.foregroundPid : undefined;
      if (!repeated) {
        recordRecentEvent(state, 'game_warn', '检测到游戏进程 ' + game, now);
        plan.desktopNotice = {
          title: '猫猫温柔提醒 🐱',
          message: game + (mode === 'companion' ? ' 正在运行，准备好就回来学习吧。' : ' 正在运行，持续 15 秒后会尝试关闭，请及时保存进度。'),
          level: 'info'
        };
      } else {
        plan.processToStop = game;
        if (mode === 'normal') plan.foregroundPid = classification.foregroundPid;
      }
    }
  }

  // 2. 安卓手机 ADB 严格白名单干预（同样先执行后记账）
  if (phone.connected && phone.screenOn && phone.shouldIntervene && state.rules.adbInterventionEnabled) {
    today.phoneDistractionSeconds += dtSec;
    if (mode === 'companion') {
      if (now - (f.lastPhoneNoticeAt || 0) > 90_000) {
        f.lastPhoneNoticeAt = now;
        plan.desktopNotice ??= { title: '手机使用提醒', message: '忙完手边的事就回来继续学习吧。', level: 'info' };
      }
      return plan;
    }
    state.focus.distractionCountInSession += 1;
    state.focus.strikeLevel = Math.min(3, Math.max(2, state.focus.strikeLevel + 1));
    plan.adbIntervention = {
      deviceId: phone.deviceId,
      pkg: phone.foregroundPackage,
      forceStop: Boolean(phone.isBlockedApp),
      sleep: true,
      label: phoneFriendly,
      isBlockedApp: Boolean(phone.isBlockedApp),
      subject: state.focus.subject
    };
  }

  // 3. 未插线时的智能空闲点名（非纸笔模式、非全屏 B 站网课）
  const idleLimitSec = (state.rules.idleCheckMinutes || 5) * 60;
  if (
    !phone.connected &&
    !state.focus.paperMode &&
    !watchingBiliVideo &&
    idleSec >= idleLimitSec &&
    now - state.live.lastIdleCheckAt >= idleLimitSec * 1000
  ) {
    state.live.lastIdleCheckAt = now;
    recordRecentEvent(state, 'idle_ping', `电脑无操作已达 ${Math.floor(idleSec / 60)} 分钟，已触发猫猫点名`, now);
    if (!plan.desktopNotice) {
      plan.desktopNotice = {
        title: '哈基米还在吗？🐱',
        message: `电脑已经 ${Math.floor(idleSec / 60)} 分钟没动静啦～是不是低头摸手机了？如果正在做纸质题，记得去侧栏点一下「纸笔模式」哦！`,
        level: 'info'
      };
    }
  }

  return plan;
}

/**
 * 真正执行进程关闭与 ADB 干预，再按实际执行结果如实写入状态与日志
 */
export async function executeAndRecordInterventions({ store, platform, adb, plan }) {
  let finalNotice = plan.desktopNotice;

  if (plan.processToStop) {
    const proc = plan.processToStop;
    let stopped = false;
    try {
      if (plan.foregroundPid != null) {
        const current = await platform.pollActivity();
        if (!plan.foregroundPid || current.pid !== plan.foregroundPid ||
            current.processName?.toLowerCase() !== proc || !store.getState().focus.active ||
            store.getState().rules.supervision !== 'normal') return finalNotice;
      }
      stopped = Boolean(await platform.stopProcess(proc, plan.foregroundPid));
    } catch {
      stopped = false;
    }

    store.mutate(
      (s) => {
        if (stopped) {
          recordRecentEvent(s, 'game_blocked', `专注期反复开启游戏 ${proc}，已自动关闭进程`);
        } else {
          recordRecentEvent(s, 'game_block_failed', `尝试自动关闭游戏进程 ${proc} 失败（可能权限不足或进程已退出）`);
        }
        s.live.mood = computeMood(s);
      },
      { urgent: true }
    );

    finalNotice = stopped
      ? {
          title: '猫猫已拦下游戏 🛡️',
          message: `专注期间不许开 ${proc} 哦！猫猫已经帮你把它关掉了，坚持完成这轮再玩！`,
          level: 'strict'
        }
      : {
          title: '猫猫提醒：请手动关闭游戏 🛡️',
          message: `检测到 ${proc}，但自动关闭失败了，请手动切过去关掉回到学习哦～`,
          level: 'strict'
        };
  }

  if (plan.adbIntervention) {
    const req = plan.adbIntervention;
    let res = { acted: false, ok: false };
    try {
      res = await adb.intervene(req.deviceId, req.pkg, {
        forceStop: req.forceStop,
        sleep: req.sleep
      });
    } catch (err) {
      res = { acted: true, ok: false, error: err?.message || 'adb_error' };
    }

    if (res && res.acted) {
      store.mutate(
        (s) => {
          enqueuePendingReview(s, {
            kind: 'phone_app',
            targetKey: `android:${req.pkg}`,
            url: '',
            bvid: null,
            title: `手机App：${req.label}`,
            zone: req.pkg,
            uploader: '',
            tags: [req.isBlockedApp ? '娱乐黑名单' : '陌生手机App'],
            description: `专注期间手机打开了 ${req.label}（${req.pkg}），${res.ok ? '已自动退回桌面并熄屏' : '尝试自动退回桌面失败'}；如确需使用可申请限时放行`,
            focusSubject: req.subject
          });
          if (res.ok) {
            recordRecentEvent(
              s,
              'phone_intervened',
              `手机打开「${req.label}」，已立即退回桌面并熄屏${req.isBlockedApp ? '（已强停）' : '（可向猫猫申请临时放行）'}`
            );
          } else {
            recordRecentEvent(
              s,
              'phone_intervene_failed',
              `手机打开「${req.label}」，ADB 自动拦截执行失败：${res.error || '未知错误'}`
            );
          }
          s.live.mood = computeMood(s);
        },
        { urgent: true }
      );

      finalNotice = res.ok
        ? {
            title: '猫猫已帮你收起手机 📱🛡️',
            message: `专注期间不许刷「${req.label}」哦，已立刻退回桌面并熄屏！如果确实需要用，直接双击桌面猫猫说明理由申请放行～`,
            level: 'strict'
          }
        : {
            title: '手机拦截遇到异常 📱',
            message: `检测到手机打开「${req.label}」，但 ADB 自动熄屏失败了，快把手机先放下专心复习吧～`,
            level: 'strict'
          };
    }
  }

  return finalNotice;
}
