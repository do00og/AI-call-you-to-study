const MICRO_REACTION_COOLDOWN_MS = 90_000;

export const IDLE_CHAT_LINES = {
  focus: [
    { text: '猫猫就在屏幕底边陪你一起冲这轮专注，稳住节奏哦～', action: 'determined' },
    { text: '专注的样子超帅的！记得挺直背、喝口水呀～', action: 'happy' },
    { text: '遇到卡壳的公式别慌，我在 Antigravity 随时等你来问！', action: 'wink' },
    { text: '悄悄晃晃尾巴给你加个 buff，这一节一定能拿下来！', action: 'hop' },
    { text: '小声打气：离这轮番茄钟结束又近一步啦～', action: 'love' }
  ],
  casual: [
    { text: '哈基米，在忙什么呀？需要猫猫帮你查资料或者开一轮专注吗～', action: 'thinking' },
    { text: '坐久啦，顺手喝一口水、眨眨眼睛放松一下吧！', action: 'wink' },
    { text: '突然凑过来瞄一眼——四角星饰品今天也很闪亮，你也是哦～', action: 'happy' },
    { text: '累了就来摸摸我的猫耳充个电吧，免费无限续杯！', action: 'love' },
    { text: '走着走着有点想你了，过来跟你打个招呼～', action: 'wave' },
    { text: '悄悄探头：要不要去 Antigravity 跟猫猫推进一点复习进度呀？', action: 'smug' },
    { text: '伸个大懒腰～你也要记得活动一下肩膀和脖子哦！', action: 'hop' }
  ],
  lateNight: [
    { text: '夜深啦，别熬太晚哦，猫猫会心疼的～', action: 'sleepy' },
    { text: '打了个小哈欠……差不多收尾早点睡觉吧，明天猫猫继续陪你！', action: 'sleepy' },
    { text: '已经很晚啦，喝口温水就准备休息好不好？', action: 'soft' }
  ],
  pet: [
    { text: '呼噜呼噜～最喜欢被你摸头啦！', action: 'love' },
    { text: '猫耳被摸得抖了一下，好舒服呀～', action: 'happy' },
    { text: '嘿嘿，再摸一会儿我就要蹭你手心咯！', action: 'shy' }
  ],
  poke: [
    { text: '哎呀，戳我干嘛呀～', action: 'surprised' },
    { text: '喵！抓到一只爱戳猫猫的手！', action: 'wink' },
    { text: '干嘛戳我啦，有事随时去 Antigravity 找我聊嘛～', action: 'pout' }
  ],
  drop: [
    { text: '呜哇——突然把我拎起来，有点晕乎乎的！', action: 'dizzy' },
    { text: '轻点放嘛！猫猫的四角星发饰差点歪啦～', action: 'flustered' }
  ]
};

export function cleanSeenTitle(raw) {
  return String(raw || '')
    .replace(/\s*[-–—]\s*(Microsoft.?Edge|Google Chrome|Mozilla Firefox|Visual Studio Code|Antigravity|哔哩哔哩_bilibili).*$/i, '')
    .replace(/\s+和另外\s+\d+\s+个页面.*$/i, '')
    .replace(/\s*[-–—]\s*个人.*$/i, '')
    .trim()
    .slice(0, 22);
}

export class GuardCompanion {
  constructor({ session, focusGuardUrl }) {
    this.session = session;
    this.focusGuardUrl = focusGuardUrl;
    this.lastLineText = '';
    this.lastTouchSayAt = 0;
    this.nextIdleChatAt = Date.now() + 5 * 60_000;
    this.tracker = {
      connected: false,
      initialized: false,
      focusActive: false,
      subject: '',
      pcWindowTitle: '',
      pcProcessName: '',
      browserTitle: '',
      currentMusic: '',
      activityState: 'idle',
      activityStateLabel: '',
      continuousFocusSeconds: 0,
      lastSnipAt: 0,
      adbConnected: false,
      adbScreenOn: false,
      adbForegroundLabel: '',
      completedSessions: 0,
      shieldBlockedCount: 0,
      escapeCount: 0,
      seenReviewIds: new Set(),
      lastGameAlertAt: 0,
      lastMicroReactionAt: 0,
      lastDeepMilestoneMin: 0
    };
  }

  pickLine(pool) {
    if (!pool || !pool.length) return null;
    const candidates = pool.filter((item) => item.text !== this.lastLineText);
    const list = candidates.length ? candidates : pool;
    const chosen = list[Math.floor(Math.random() * list.length)];
    this.lastLineText = chosen.text;
    return chosen;
  }

  handleTouch(kind) {
    const now = Date.now();
    const canSpeak = now - this.lastTouchSayAt > 8000;
    if (kind === 'pet' && canSpeak && this.tracker.level >= 2 && Math.random() < 0.33) {
      this.lastTouchSayAt = now;
      this.session.say('摸摸头，送你一段打气舞！', 'dance');
      return;
    }
    if (kind === 'pet') {
      if (canSpeak) {
        this.lastTouchSayAt = now;
        const line = this.pickLine(IDLE_CHAT_LINES.pet);
        if (line) this.session.say(line.text, line.action);
      } else {
        this.session.act(['happy', 'love']);
      }
    } else if (kind === 'poke') {
      if (canSpeak) {
        this.lastTouchSayAt = now;
        const line = this.pickLine(IDLE_CHAT_LINES.poke);
        if (line) this.session.say(line.text, line.action);
      } else {
        this.session.act(['surprised', 'wink']);
      }
    } else if (kind === 'drop' || kind === 'throw') {
      if (canSpeak) {
        this.lastTouchSayAt = now;
        const line = this.pickLine(IDLE_CHAT_LINES.drop);
        if (line) this.session.say(line.text, line.action);
      } else {
        this.session.act(['dizzy']);
      }
    }
  }

  buildContextAwareLine() {
    const t = this.tracker;
    const title = cleanSeenTitle(t.browserTitle || t.pcWindowTitle);
    const proc = (t.pcProcessName || '').toLowerCase();
    const candidates = [];

    if (t.focusActive) {
      if (title && !/^(antigravity|新建标签页|new tab)$/i.test(title)) {
        candidates.push({
          text: `看到你在认真啃「${title}」呢！猫猫在底边陪着你一步步推进哦～`,
          action: 'determined'
        });
        candidates.push({
          text: `「${title}」看得很投入嘛～猫猫悄悄晃晃尾巴给你加满专注 buff！`,
          action: 'happy'
        });
      }
      if (t.adbConnected && !t.adbScreenOn) {
        candidates.push({
          text: '偷偷看了一眼，手机一直在乖乖息屏呢，今天超自律的！',
          action: 'love'
        });
      }
      if (/code|cursor|pycharm|clion|idea|devenv/.test(proc)) {
        candidates.push({
          text: '写代码辛苦啦，猫猫在屏幕底边帮你镇住 Bug 退散 ✨',
          action: 'wink'
        });
      }
    } else {
      if (title && !/^(antigravity|新建标签页|new tab)$/i.test(title)) {
        candidates.push({
          text: `在看「${title}」呀？猫猫也探头凑过来一起看一眼～`,
          action: 'thinking'
        });
      }
      if (t.adbConnected && !t.adbScreenOn) {
        candidates.push({
          text: '无线手机守护在线中～随时想开下一轮专注就喊猫猫哦！',
          action: 'wave'
        });
      }
    }

    if (!candidates.length) return null;
    return this.pickLine(candidates);
  }

  maybeIdleChat() {
    if (!this.session.isPetConnected()) return;
    const now = Date.now();
    if (now < this.nextIdleChatAt) return;
    this.nextIdleChatAt = now + (6 + Math.floor(Math.random() * 7)) * 60_000;

    const hour = new Date().getHours();
    if (hour >= 23 || hour < 5) {
      const line = this.pickLine(IDLE_CHAT_LINES.lateNight);
      if (line) this.session.say(line.text, line.action);
      return;
    }

    if (this.tracker.connected && Math.random() < 0.55) {
      const ctxLine = this.buildContextAwareLine();
      if (ctxLine) {
        this.session.say(ctxLine.text, ctxLine.action);
        return;
      }
    }

    const pool = this.tracker.focusActive ? IDLE_CHAT_LINES.focus : IDLE_CHAT_LINES.casual;
    const line = this.pickLine(pool);
    if (line) this.session.say(line.text, line.action);
  }

  tryMicroReaction(text, action = 'happy', moveTarget = null) {
    if (!this.session.isPetConnected()) return false;
    const now = Date.now();
    if (now - this.tracker.lastMicroReactionAt < MICRO_REACTION_COOLDOWN_MS) return false;
    this.tracker.lastMicroReactionAt = now;
    if (moveTarget) this.session.move(moveTarget, false);
    this.session.say(text, action);
    return true;
  }

  async pollFocusGuard() {
    try {
      const res = await fetch(`${this.focusGuardUrl}/status`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return;
      const data = await res.json();
      const s = data?.state;
      if (!s) return;

      const t = this.tracker;
      t.connected = true;
      const level = data.report?.level || 1;
      const leveled = t.level && level > t.level;
      t.level = level;

      const todayKey = new Date().toISOString().slice(0, 10);
      const d = new Date();
      const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const today = s.daily?.[localKey] || s.daily?.[todayKey] || {};

      const focusActive = Boolean(s.focus?.active);
      const prevMusic = t.currentMusic;
      const prevWinTitle = t.pcWindowTitle;
      const prevSnipAt = t.lastSnipAt;
      const prevAdbScreenOn = t.adbScreenOn;
      const prevAdbLabel = t.adbForegroundLabel;

      const nextMusic = String(s.live?.currentMusic || '').trim();
      const nextWinTitle = String(s.live?.pcWindowTitle || '');
      const nextProc = String(s.live?.pcProcessName || '');
      const nextSnipAt = Number(s.live?.lastSnipAt || 0);
      const nextAdbScreenOn = Boolean(s.live?.adbScreenOn);
      const nextAdbLabel = String(s.live?.adbForegroundLabel || '');
      const nextContinuousSec = Number(s.live?.continuousFocusSeconds || 0);

      t.subject = s.focus?.subject || '';
      t.pcWindowTitle = nextWinTitle;
      t.pcProcessName = nextProc;
      t.browserTitle = s.live?.browserTitle || '';
      t.currentMusic = nextMusic;
      t.activityState = s.live?.activityState || 'idle';
      t.activityStateLabel = s.live?.activityStateLabel || '';
      t.continuousFocusSeconds = nextContinuousSec;
      t.lastSnipAt = nextSnipAt;
      t.adbConnected = Boolean(s.live?.adbConnected);
      t.adbScreenOn = nextAdbScreenOn;
      t.adbForegroundLabel = nextAdbLabel;

      const completed = Number(today.completedSessions || 0);
      const shieldBlocked = Number(today.shieldBlockedCount || 0);
      const escapes = Array.isArray(today.escapeEvents) ? today.escapeEvents.length : 0;
      const pending = Array.isArray(s.pendingReviews) ? s.pendingReviews : [];

      if (!t.initialized) {
        t.initialized = true;
        t.focusActive = focusActive;
        t.completedSessions = completed;
        t.shieldBlockedCount = shieldBlocked;
        t.escapeCount = escapes;
        t.lastDeepMilestoneMin = Math.floor(nextContinuousSec / 1200) * 20;
        for (const r of pending) t.seenReviewIds.add(r.id);
        if (focusActive && this.session.isPetConnected()) {
          this.session.setStatus({ kind: 'read', text: '专注守护中', detail: s.focus.subject || '学习中' });
        }
        return;
      }

      if (focusActive && !t.focusActive) {
        const subj = s.focus?.subject || '学习';
        this.session.setStatus({ kind: 'read', text: '专注守护中', detail: subj });
        this.session.say(`「${subj}」专注开始啦！猫猫就在屏幕底边陪着你一起冲哦～`, 'determined');
      } else if (!focusActive && t.focusActive) {
        this.session.setStatus(null);
      }

      if (leveled && level <= 3) {
        this.session.say(level === 2 ? '解锁打气舞啦！在守护台点一下就能叫我来跳舞～' :
          '星光套装解锁啦，在守护台就能换装！', 'dance');
      } else if (completed > t.completedSessions) {
        this.session.act(['excited', 'jump', 'dance']);
        const last = today.sessionHistory?.at(-1);
        const note = last?.focusSeconds != null ? '有效专注 ' + Math.round(last.focusSeconds / 60) + ' 分钟，' : '';
        this.session.say('这一轮结束啦！' + note + '休息 ' + (data.report?.rest || 5) + ' 分钟吧～', 'happy');
      }

      if (shieldBlocked > t.shieldBlockedCount) {
        this.session.say('猫猫 24h 护盾拦住啦～深呼吸十秒离开那里，我一直都在桌面上陪你哦。', 'soft');
      }

      for (const r of pending) {
        if (!t.seenReviewIds.has(r.id)) {
          t.seenReviewIds.add(r.id);
          this.session.move('cursor', true);
          if (r.kind === 'phone_app') {
            const appName = String(r.title || '').replace(/^手机App：/, '');
            this.session.say(`手机上的「${appName}」已帮你退回桌面并熄屏啦！如果真要用，双击我说明理由申请临时放行哦～`, 'surprised');
          } else {
            this.session.say('拦住了一个陌生网页/待审请求！点拦截页或双击我就可以直接审理放行哦～', 'surprised');
          }
        }
      }

      if (escapes > t.escapeCount) {
        this.session.say('检测到专注逃逸提醒哦！深呼吸把注意力拉回当下最小的一步吧～', 'worried');
      } else if (focusActive && s.live?.pcCategory === 'game' && Date.now() - t.lastGameAlertAt > 45_000) {
        t.lastGameAlertAt = Date.now();
        this.session.move('center', true);
        this.session.say('抓到你偷偷开游戏啦！！快切回学习界面，熬完这轮番茄钟再玩嘛～', 'angry');
      }

      if (nextMusic && nextMusic !== prevMusic) {
        this.tryMicroReaction(`切到「${nextMusic.slice(0, 22)}」啦！猫猫跟着旋律轻轻晃尾巴～`, 'dance');
      } else if (nextSnipAt > prevSnipAt && prevSnipAt > 0) {
        this.tryMicroReaction('咔嚓！又截了一道重点或难题吗？随时发给 Antigravity 里的猫猫一起啃哦～', 'wink');
      } else if (nextContinuousSec >= 1200) {
        const milestone = Math.floor(nextContinuousSec / 1200) * 20;
        if (milestone > t.lastDeepMilestoneMin) {
          t.lastDeepMilestoneMin = milestone;
          this.tryMicroReaction(`哇，已经一口气沉浸学习满 ${milestone} 分钟啦！超专注，猫猫给你点个大赞 ✨`, 'love');
        }
      } else if (nextWinTitle && nextWinTitle !== prevWinTitle && /\.(pdf|docx?|pptx?|md)\b/i.test(nextWinTitle)) {
        const docShort = cleanSeenTitle(nextWinTitle);
        if (docShort) this.tryMicroReaction(`翻开「${docShort}」啦？猫猫凑过来陪你一起看！`, 'determined');
      } else if (!focusActive && nextAdbScreenOn && (!prevAdbScreenOn || (nextAdbLabel && nextAdbLabel !== prevAdbLabel))) {
        if (nextAdbLabel && !/桌面|launcher|systemui/i.test(nextAdbLabel)) {
          this.tryMicroReaction(`看到手机亮屏在看「${nextAdbLabel}」呀，回完消息记得歇歇眼睛哦～`, 'thinking');
        }
      }
      if (nextContinuousSec < 60) {
        t.lastDeepMilestoneMin = 0;
      }

      t.focusActive = focusActive;
      t.completedSessions = completed;
      t.shieldBlockedCount = shieldBlocked;
      t.escapeCount = escapes;
    } catch {
      this.tracker.connected = false;
    }
  }
}
