import { permitted } from '../shared/local-auth.mjs';
import { editSubjects } from '../shared/subjects.mjs';
import { dashboard, studyReport } from '../shared/report.mjs';
import {
  startSession,
  completeSession,
  archiveCompletedSession,
  COOLDOWN_SECONDS,
  computeMood,
  ensureTodayBucket,
  recordEscapeEvent,
  recordRecentEvent
} from '../shared/store.mjs';
import {
  evaluateBilibiliPage,
  evaluateGeneralUrl,
  extractDomainFromUrl,
  isNsfwTarget,
  hashDomain,
  normalizeDomain
} from '../shared/rules.mjs';
import { pickUnlockChallenge, verifyChallengeAnswers } from '../shared/questions.mjs';
import { activeReviews, enqueuePendingReview } from './intervention.mjs';
import { accountInterval, classifyPcActivity } from './focus-accounting.mjs';

export function readJsonBody(req) {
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

export function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

export function evaluateFromExtension(store, payload) {
  const now = Date.now();
  const url = String(payload.url || '');
  const title = String(payload.title || '');
  const description = String(payload.description || '');
  const domain = extractDomainFromUrl(url);

  return store.mutate(
    (s) => {
      const today = ensureTodayBucket(s, now);
      s.live.extensionLastHeartbeat = now;
      s.live.extensionConnected = true;

      // 第 1 步：24 小时常驻不良网页检查（命中后严格脱敏，不存 URL/标题）
      if (s.rules.nsfw24hShieldEnabled !== false) {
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
          s.live.browserTitle = s.live.browserDomain = s.live.browserUrl = '';
          today.shieldBlockedCount += 1;
          s.live.mood = 'strict';
          recordRecentEvent(s, 'shield_blocked', '24 小时护盾已拦截一次高危访问（已完全脱敏）', now);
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
            nsfw24hShieldEnabled: false, // 前置护盾已检查
            customHashedDomains: s.rules.customNsfwHashes,
            whitelistDomains: s.rules.whitelistDomains,
            blacklistDomains: s.rules.blacklistDomains,
            tempPasses: s.tempPasses
          });
          if (gate.decision === 'pending_review') {
            const reviewId = enqueuePendingReview(
              s,
              {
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
              },
              now
            );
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
          subjects: s.rules.subjects,
          whitelistUploaders: s.rules.whitelistUploaders,
          whitelistDomains: s.rules.whitelistDomains,
          tempPasses: s.tempPasses
        });

        if (res.decision === 'block') {
          s.focus.distractionCountInSession += 1;
          s.focus.strikeLevel = Math.min(3, s.focus.strikeLevel + 1);
          recordRecentEvent(s, 'bili_blocked', `拦截 B 站娱乐内容：${title.slice(0, 36)}`, now);
          return { ...res, strikeLevel: s.focus.strikeLevel };
        }

        if (res.decision === 'pending_review') {
          const reviewId = enqueuePendingReview(
            s,
            {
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
            },
            now
          );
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
        nsfw24hShieldEnabled: false, // 前置护盾已检查
        customHashedDomains: s.rules.customNsfwHashes,
        whitelistDomains: s.rules.whitelistDomains,
        blacklistDomains: s.rules.blacklistDomains,
        tempPasses: s.tempPasses
      });

      if (gen.decision === 'pending_review') {
        const reviewId = enqueuePendingReview(
          s,
          {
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
          },
          now
        );
        s.live.mood = 'alert';
        return { ...gen, reviewId, strikeLevel: s.focus.strikeLevel };
      }

      return { ...gen, strikeLevel: s.focus.strikeLevel };
    },
    { urgent: true }
  );
}

export async function handleDaemonHttpRequest({ req, res, store, port, snapshots, keys }) {
  const route = new URL(req.url || '/', 'http://127.0.0.1:' + port).pathname;
  if (route !== '/health' && !permitted(req, res, keys, port, route.startsWith('/ext/'))) {
    return sendJson(res, 403, { ok: false, error: 'not_authorized' });
  }
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET' && route === '/ext/review-status') {
    const id = new URL(req.url, 'http://127.0.0.1').searchParams.get('id');
    if (!id) return sendJson(res, 400, { ok: false });
    const state = store.getState();
    const now = Date.now();
    const approved = state.tempPasses.some(p => p.reviewId === id && p.expiresAt > now);
    const pending = activeReviews(state, now).some(r => r.id === id);
    return sendJson(res, 200, { status: approved ? 'approved' : pending ? 'pending' : 'closed' });
  }
  if (req.method === 'GET' && route === '/ext/passes') {
    const passes = store.getState().tempPasses.filter(p => p.expiresAt > Date.now());
    return sendJson(res, 200, { passes: passes.map(p => ({ targetKey: p.targetKey })) });
  }

  try {
    if (req.method === 'GET' && route === '/health') {
      return sendJson(res, 200, { ok: true, pid: process.pid, port });
    }

    if (req.method === 'GET' && route === '/ctrl/ready') {
      return sendJson(res, 200, {ok: true, port});
    }

    if (req.method === 'GET' && route === '/ext/dashboard') {
      return sendJson(res, 200, dashboard(store.getState()));
    }

    if (req.method === 'GET' && route === '/status') {
      const state = store.getState();
      ensureTodayBucket(state);
      return sendJson(res, 200, { ok: true, state, report: studyReport(state) });
    }

    if (req.method === 'POST' && route === '/ctrl/claim-snapshot') {
      if (req.headers.origin) return sendJson(res, 403, { ok: false });
      const { id } = await readJsonBody(req);
      const task = snapshots.claim(id);
      return task ? sendJson(res, 200, { id, ...task }) : sendJson(res, 403, { ok: false });
    }

    if (req.method === 'POST' && route === '/ctrl/preferences') {
      if (req.headers.origin) return sendJson(res, 403, { ok: false });
      const { action, value, extra } = await readJsonBody(req);
      let message = '设置已保存';
      if (['subject-save', 'subject-rename', 'subject-delete'].includes(action)) {
        let subjects;
        try { subjects = editSubjects(store.getState().rules.subjects, action, value, extra); }
        catch (err) { return sendJson(res, 400, { ok: false, error: err.message }); }
        store.mutate(s => { s.rules.subjects = subjects; }, { urgent: true });
        message = '常用科目已更新';
      } else if ((action === 'clear' || action === 'retry') && value === 'confirm') {
        const failures = snapshots.clear(store, action === 'retry');
        message = failures ? '有 ' + failures + ' 张快照未能清除，请检查文件权限并执行 snapshots retry。' : action === 'retry' ? '已完成失败项重试' : '已清理快照索引和可删除的快照';
      } else {
        const patch = {};
        if (action === 'mode' && ['normal', 'strict', 'companion'].includes(value)) {
          patch.supervision = value;
        } else if (action === 'capture' && ['on', 'off', 'pause'].includes(value)) {
          patch.snapshotsEnabled = value !== 'off';
          patch.snapshotsPaused = value === 'pause' && store.getState().rules.snapshotsEnabled;
          if (value === 'pause' && !patch.snapshotsPaused) return sendJson(res, 400, { ok: false });
        } else if (action === 'exclude' && typeof value === 'string' && value.length <= 2000) {
          patch.snapshotExcludedApps = [...new Set(value.toLowerCase().split(/[,，;；\n]/).map(x => x.trim()).filter(Boolean))];
        } else return sendJson(res, 400, { ok: false });
        snapshots.invalidate();
        store.mutate(s => {
          Object.assign(s.rules, patch);
          if (action === 'mode') s.focus.gameWarned = '';
        }, { urgent: true });
      }
      await store.flush();
      return sendJson(res, 200, { ok: true, message, state: store.getState() });
    }

    if (req.method === 'POST' && route === '/ext/heartbeat') {
      const body = await readJsonBody(req);
      const now = Date.now();
      const state = store.mutate(
        (s) => {
          s.live.extensionLastHeartbeat = now;
          s.live.extensionConnected = true;
          if (body.desensitized || !body.url || isNsfwTarget({
            url: body.url, title: body.title, customHashedDomains: s.rules.customNsfwHashes
          }).blocked) {
            s.live.browserTitle = s.live.browserDomain = s.live.browserUrl = '';
          } else {
            s.live.browserUrl = String(body.url).slice(0, 300);
            s.live.browserTitle = String(body.title || '').slice(0, 140);
            s.live.browserDomain = extractDomainFromUrl(body.url);
          }
          s.tempPasses = s.tempPasses.filter((p) => p.expiresAt > now);
          return s;
        },
        { urgent: false }
      );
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
      const result = evaluateFromExtension(store, body);
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (req.method === 'POST' && route === '/ext/escape') {
      const body = await readJsonBody(req);
      store.mutate(
        (s) => {
          recordEscapeEvent(s, String(body.kind || 'ext_escape'), String(body.summary || '浏览器端上报逃逸事件'));
        },
        { urgent: true }
      );
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && route === '/ext/idle-ack') {
      store.mutate(
        (s) => {
          s.live.lastIdleCheckAt = Date.now();
          recordRecentEvent(s, 'idle_ack', '已确认正在认真复习');
        },
        { urgent: false }
      );
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && route === '/ctrl/start-focus') {
      const body = await readJsonBody(req);
      if (store.getState().focus.active) {
        return sendJson(res, 409, { ok: false, error: '已有专注进行中，请先结束当前这轮。' });
      }
      const now = Date.now();
      const state = store.mutate((s) => startSession(s, body, now), { urgent: true });
      const { subject, durationMinutes: duration } = state.focus;
      return sendJson(res, 200, { ok: true, subject, duration, state });
    }

    if (req.method === 'POST' && route === '/ctrl/finish-focus') {
      const body = await readJsonBody(req);
      const focus = store.getState().focus;
      if (!focus.active || !focus.openEnded || focus.startedAt !== body.started_at) {
        return sendJson(res, 409, { ok: false, error: '只能手动完成当前这轮自由专注，请确认专注状态。' });
      }
      const now = Date.now();
      const message = store.mutate((s) => {
        const classification = classifyPcActivity({
          proc: s.live.pcProcessName, idleSec: s.live.pcIdleSeconds,
          gameProcesses: s.rules.gameProcesses, focusActive: true,
          paperMode: s.focus.paperMode, watchingBiliVideo: s.live.watchingBiliVideo
        });
        accountInterval(s, s.daemon.lastTickAt || focus.startedAt, now, classification);
        s.daemon.accountedUntil = now;
        return completeSession(s, now);
      }, { urgent: true });
      return sendJson(res, 200, { ok: true, message, focusSeconds: focus.focusedSec });
    }

    if (req.method === 'POST' && route === '/ctrl/toggle-paper-mode') {
      const body = await readJsonBody(req);
      const enabled = Boolean(body.enabled);
      const state = store.mutate(
        (s) => {
          s.focus.paperMode = enabled;
          recordRecentEvent(s, 'paper_mode', enabled ? '已开启纸笔模式（暂停电脑空闲点名）' : '已关闭纸笔模式');
          return s;
        },
        { urgent: true }
      );
      return sendJson(res, 200, { ok: true, enabled, state });
    }

    if (req.method === 'POST' && route === '/ctrl/review') {
      const body = await readJsonBody(req);
      const reviewId = String(body.review_id || '').trim();
      const decision = body.decision === 'approve' ? 'approve' : 'reject';
      const mins = Math.min(120, Math.max(5, Number(body.allow_minutes) || 25));
      const addWhitelist = Boolean(body.add_to_whitelist);
      const note = String(body.maomao_note || '').trim().slice(0, 140);

      let msg = '';
      let ok = false;
      const state = store.mutate(
        (s) => {
          s.pendingReviews = activeReviews(s);
          const idx = reviewId
            ? s.pendingReviews.findIndex((r) => r.id === reviewId)
            : s.pendingReviews.length > 0
              ? s.pendingReviews.length - 1
              : -1;
          if (idx === -1) {
            msg = `未找到待审请求 ${reviewId || '(最新)'}（可能已过期或已处理）。`;
            return s;
          }
          const [item] = s.pendingReviews.splice(idx, 1);
          ok = true;
          if (decision === 'approve') {
            s.tempPasses.push({
              reviewId: item.id,
              targetKey: item.targetKey,
              title: item.title,
              expiresAt: Date.now() + mins * 60_000,
              note: note || `大肥鱼批准放行 ${mins} 分钟`
            });
            if (addWhitelist) {
              if (item.kind === 'bilibili' && item.uploader && !s.rules.whitelistUploaders.includes(item.uploader)) {
                s.rules.whitelistUploaders.push(item.uploader);
              } else if (item.kind === 'web' && item.zone && !s.rules.whitelistDomains.includes(item.zone)) {
                s.rules.whitelistDomains.push(item.zone);
              } else if (item.kind === 'phone_app' && item.zone) {
                if (!Array.isArray(s.rules.androidWhitelistApps)) s.rules.androidWhitelistApps = [];
                if (!s.rules.androidWhitelistApps.includes(item.zone)) {
                  s.rules.androidWhitelistApps.push(item.zone);
                }
              }
            }
            recordRecentEvent(s, 'review_approved', `大肥鱼批准放行《${item.title.slice(0, 32)}》${mins} 分钟`);
            msg = `已批准《${item.title}》限时放行 ${mins} 分钟${addWhitelist ? '并加入学习白名单' : ''}！待审页会自动返回，必要时可重新打开原页面。`;
          } else {
            s.focus.strikeLevel = Math.min(3, Math.max(1, s.focus.strikeLevel));
            recordRecentEvent(s, 'review_rejected', `大肥鱼驳回灰区请求《${item.title.slice(0, 32)}》`);
            msg = `已驳回《${item.title}》的放行申请。${note || '乖，先把这轮复习做完再看哦～'}`;
          }
          s.live.mood = computeMood(s);
          return s;
        },
        { urgent: true }
      );
      return sendJson(res, 200, { ok, message: msg, state });
    }

    if (req.method === 'POST' && route === '/ctrl/early-exit') {
      const body = await readJsonBody(req);
      const action = String(body.action || 'begin');
      const purpose = body.purpose === 'modify_shield' ? 'modify_shield' : 'early_exit';
      const now = Date.now();
      let message = '';

      const state = store.mutate(
        (s) => {
          if (action === 'cancel') {
            s.unlockFlow.active = false;
            s.unlockFlow.challenge = null;
            recordRecentEvent(s, 'unlock_cancelled', '顶住了冲动，取消提前退出，继续专注！', now);
            message = '太棒啦！！顶住了这波冲动，继续加油完成本轮专注吧～';
            return s;
          }

          if (action === 'begin') {
            const challenge = pickUnlockChallenge(s.focus.subject);
            s.unlockFlow = {
              active: true,
              purpose,
              startedAt: now,
              readyAt: now + COOLDOWN_SECONDS * 1000,
              challenge,
              cooldownSeconds: COOLDOWN_SECONDS
            };
            recordRecentEvent(
              s,
              'unlock_started',
              `发起 3 分钟高摩擦冷静冷却（${purpose === 'early_exit' ? '提前结束专注' : '修改护盾规则'}）`,
              now
            );
            message = `已开启 ${COOLDOWN_SECONDS} 秒（3 分钟）冷静冷却期！冷却归零后，需答对 2 道复习小题或完整手打清醒承诺语才可解锁。如果现在回心转意了，随时点「取消」继续复习哦～`;
            return s;
          }

          if (action === 'verify') {
            if (!s.unlockFlow.active || !s.unlockFlow.challenge) {
              message = '请先发起 3 分钟冷静冷却流程（begin）。';
              return s;
            }
            const left = Math.ceil((s.unlockFlow.readyAt - now) / 1000);
            if (left > 0) {
              message = `冷静冷却还未结束，还剩 ${left} 秒哦！先深呼吸再等等～`;
              return s;
            }

            let passed = false;
            if (body.mode === 'pledge') {
              const expected = s.unlockFlow.challenge.pledge.replace(/\s+/g, '');
              const actual = String(body.pledge_text || '').replace(/\s+/g, '');
              passed = actual === expected;
              if (!passed) {
                message = `清醒承诺语未完全匹配，请一字不差地手打：${s.unlockFlow.challenge.pledge}`;
                return s;
              }
            } else {
              const ids = s.unlockFlow.challenge.questions.map((q) => q.id);
              const check = verifyChallengeAnswers(ids, Array.isArray(body.answers) ? body.answers : []);
              passed = check.passed;
              if (!passed) {
                message = `答对了 ${check.correct}/${check.total} 题，需要 2 题全对才能解锁哦！提示：${check.details.map((d) => d.hint).join('；')}`;
                return s;
              }
            }

            if (passed) {
              const p = s.unlockFlow.purpose;
              s.unlockFlow.active = false;
              s.unlockFlow.challenge = null;
              if (p === 'early_exit') {
                const sub = s.focus.subject;
                if (s.focus.active) archiveCompletedSession(s, now, false);
                s.focus.active = false;
                s.focus.strikeLevel = 0;
                s.live.adbWasConnectedInFocus = false;
                recordRecentEvent(s, 'early_exit_verified', `通过冷静期与校验，提前结束「${sub}」专注`, now);
                message = `校验通过，已理性提前结束「${sub}」专注。记得适度休息，别滑进无意识刷手机哦～`;
              } else {
                s.rules.nsfw24hShieldEnabled = !s.rules.nsfw24hShieldEnabled;
                recordRecentEvent(
                  s,
                  'shield_toggled',
                  `通过冷静期与校验，24h 护盾状态切换为 ${s.rules.nsfw24hShieldEnabled ? '开启' : '暂停'}`,
                  now
                );
                message = `校验通过，24 小时护盾已切换为：${s.rules.nsfw24hShieldEnabled ? '开启' : '暂时关闭'}。`;
              }
              s.live.mood = computeMood(s);
            }
          }
          return s;
        },
        { urgent: true }
      );
      return sendJson(res, 200, { ok: true, message, state });
    }

    if (req.method === 'POST' && route === '/ctrl/manage-rules') {
      const body = await readJsonBody(req);
      const action = String(body.action || '');
      const val = String(body.value || '').trim();
      let msg = '规则已更新。';

      const state = store.mutate(
        (s) => {
          if (action === 'add_whitelist_uploader' && val) {
            if (!s.rules.whitelistUploaders.includes(val)) s.rules.whitelistUploaders.push(val);
            msg = `已将 UP 主「${val}」加入学习白名单。`;
          } else if (action === 'remove_whitelist_uploader' && val) {
            s.rules.whitelistUploaders = s.rules.whitelistUploaders.filter((x) => x !== val);
            msg = `已移出 UP 主「${val}」。`;
          } else if (action === 'add_whitelist_domain' && val) {
            const d = normalizeDomain(val);
            if (d && !s.rules.whitelistDomains.includes(d)) s.rules.whitelistDomains.push(d);
            msg = `已将学习站点「${d}」加入白名单。`;
          } else if (action === 'add_blacklist_domain' && val) {
            const d = normalizeDomain(val);
            if (d && !s.rules.blacklistDomains.includes(d)) s.rules.blacklistDomains.push(d);
            msg = `已将易走神站点「${d}」加入专注拦截名单。`;
          } else if (action === 'add_game_process' && val) {
            const p = val.toLowerCase().endsWith('.exe') ? val.toLowerCase() : `${val.toLowerCase()}.exe`;
            if (!s.rules.gameProcesses.includes(p)) s.rules.gameProcesses.push(p);
            msg = `已将游戏进程「${p}」加入专注监控名单。`;
          } else if (action === 'add_personal_nsfw_domain' && val) {
            const h = hashDomain(val);
            if (!s.rules.customNsfwHashes.includes(h)) s.rules.customNsfwHashes.push(h);
            msg = `已将该站点以 SHA-256 单向哈希方式加入 24 小时个人严禁护盾（本地不保存明文域名）。`;
          } else if (action === 'set_bilibili_purify') {
            s.rules.bilibiliPurifyEnabled = val !== 'false';
            msg = `B 站源头净化模式已${s.rules.bilibiliPurifyEnabled ? '开启' : '关闭'}。`;
          } else if (action === 'set_adb_intervention') {
            s.rules.adbInterventionEnabled = val !== 'false';
            msg = `安卓手机 ADB 自动分级干预已${s.rules.adbInterventionEnabled ? '开启' : '关闭'}。`;
          }
          recordRecentEvent(s, 'rules_updated', msg);
          return s;
        },
        { urgent: true }
      );
      return sendJson(res, 200, { ok: true, message: msg, state });
    }

    sendJson(res, 404, { ok: false, error: 'not_found' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
}
