const MICRO_REACTION_COOLDOWN_MS = 90_000;

export const IDLE_CHAT_LINES = {
  focus: [
    { text: '大肥鱼就在屏幕底边陪你一起冲这轮专注，稳住节奏呀～', action: 'determined' },
    { text: '专注的样子超帅的！记得挺直背、喝口水哦～', action: 'happy' },
    { text: '遇到卡壳的地方别慌，双击大肥鱼或在 DSH 里喊我一起拆解！', action: 'wink' },
    { text: '悄悄甩甩鲸鱼尾给你加个 buff，这一节一定拿下来！', action: 'hop' },
    { text: '小声打气：离这轮番茄钟完成又近一步啦～', action: 'love' }
  ],
  casual: [
    { text: '在忙什么呀？需要大肥鱼帮你开一轮专注或者查状态吗～', action: 'thinking' },
    { text: '坐久啦，顺手喝口水、眨眨眼睛放松一下吧！', action: 'wink' },
    { text: '大肥鱼来巡逻啦～今天的状态看起来很不错哦！', action: 'happy' },
    { text: '累了就来摸摸大肥鱼充个电吧，免费无限续杯！', action: 'love' },
    { text: '游着游着有点想你了，过来跟你打个招呼～', action: 'wave' },
    { text: '悄悄探头：要不要开一轮 50 分钟专注推进一下进度呀？', action: 'smug' },
    { text: '伸个大懒腰～你也要记得活动一下肩膀和脖子哦！', action: 'hop' }
  ],
  lateNight: [
    { text: '夜深啦，别熬太晚哦，大肥鱼会心疼的～', action: 'sleepy' },
    { text: '打了个小哈欠……差不多收尾早点睡觉吧，明天继续冲！', action: 'sleepy' },
    { text: '已经很晚啦，喝口温水就准备休息好不好？', action: 'soft' }
  ],
  pet: [
    { text: '哇呜～最喜欢被你摸摸头啦！', action: 'love' },
    { text: '大肥鱼开心得冒泡泡啦～', action: 'happy' },
    { text: '嘿嘿，再摸一会儿我就要蹭你手心咯！', action: 'shy' }
  ],
  poke: [
    { text: '哎呀，戳大肥鱼干嘛呀～', action: 'surprised' },
    { text: '抓到一只爱戳鲸鱼的手！', action: 'wink' },
    { text: '干嘛戳我啦，有事双击我或者去 DSH 喊我嘛～', action: 'pout' }
  ],
  drop: [
    { text: '呜哇——突然把我拎起来，有点晕乎乎的！', action: 'dizzy' },
    { text: '轻点放嘛！大肥鱼差点翻肚皮啦～', action: 'flustered' }
  ]
};

export function cleanSeenTitle(raw) {
  return String(raw || '')
    .replace(/\s*[-–—]\s*(Microsoft.?Edge|Google Chrome|Mozilla Firefox|Visual Studio Code|DeepSeek|Antigravity|哔哩哔哩_bilibili).*$/i, '')
    .replace(/\s+和另外\s+\d+\s+个页面.*$/i, '')
    .replace(/\s*[-–—]\s*个人.*$/i, '')
    .trim()
    .slice(0, 22);
}

export class GuardCompanion {
  constructor({ session, focusGuardUrl, headers = () => ({}) }) {
    this.headers = headers;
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
      level: 1,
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
      this.session.say('摸摸头，大肥鱼送你一段打气舞！', 'dance');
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

  tryMicroReaction(text, action) {
    const now = Date.now();
    if (!this.session.isPetConnected()) return false;
    if (now - this.tracker.lastMicroReactionAt < MICRO_REACTION_COOLDOWN_MS) return false;
    this.tracker.lastMicroReactionAt = now;
    this.nextIdleChatAt = Math.max(this.nextIdleChatAt, now + 4 * 60_000);
    return this.session.say(text, action);
  }

  maybeIdleChat() {
    if (!this.session.isPetConnected()) return;
    const now = Date.now();
    if (now < this.nextIdleChatAt) return;
    const intervalMin = this.tracker.focusActive ? 10 + Math.random() * 5 : 6 + Math.random() * 5;
    this.nextIdleChatAt = now + intervalMin * 60_000;

    const hour = new Date(now).getHours();
    let pool = IDLE_CHAT_LINES.casual;
    if (this.tracker.focusActive) {
      pool = IDLE_CHAT_LINES.focus;
    } else if (hour >= 23 || hour < 5) {
      pool = IDLE_CHAT_LINES.lateNight;
    } else if (Math.random() < 0.45) {
      const seen = cleanSeenTitle(this.tracker.browserTitle || this.tracker.pcWindowTitle);
      if (seen) {
        const prefix = this.tracker.currentMusic ? `听着「${this.tracker.currentMusic.slice(0, 14)}」` : '';
        this.session.say(`${prefix}在看「${seen}」呀？大肥鱼陪你一起盯进度～`, 'thinking');
        return;
      }
    }

    const line = this.pickLine(pool);
    if (line) this.session.say(line.text, line.action);
  }

  async poll() {
    try {
      const res = await fetch(`${this.focusGuardUrl}/status`, { headers: this.headers(), signal: AbortSignal.timeout(2500) });
      if (!res.ok) {
        this.tracker.connected = false;
        return;
      }
      const data = await res.json();
      const s = data?.state;
      if (!s) return;

      const t = this.tracker;
      t.connected = true;
      const focusActive = Boolean(s.focus?.active);
      const subject = s.focus?.subject || '自主学习';
      const todayKey = Object.keys(s.daily || {}).sort().pop();
      const today = todayKey ? s.daily[todayKey] : null;
      const completed = today?.completedSessions || 0;
      const shieldBlocked = today?.shieldBlockedCount || 0;
      const escapes = today?.escapeEvents?.length || 0;
      const reviews = Array.isArray(s.pendingReviews) ? s.pendingReviews : [];
      const level = Number(data?.report?.level || 1);

      const prevWinTitle = t.pcWindowTitle;
      const prevMusic = t.currentMusic;
      const prevSnipAt = t.lastSnipAt;
      const prevAdbScreenOn = t.adbScreenOn;
      const prevAdbLabel = t.adbForegroundLabel;

      const nextWinTitle = s.live?.pcWindowTitle || '';
      const nextMusic = s.live?.currentMusic || '';
      const nextSnipAt = s.live?.lastSnipAt || 0;
      const nextContinuousSec = s.live?.continuousFocusSeconds || 0;
      const nextAdbScreenOn = Boolean(s.live?.adbScreenOn);
      const nextAdbLabel = s.live?.adbForegroundLabel || '';

      t.subject = subject;
      t.pcWindowTitle = nextWinTitle;
      t.pcProcessName = s.live?.pcProcessName || '';
      t.browserTitle = s.live?.browserTitle || '';
      t.currentMusic = nextMusic;
      t.activityState = s.live?.activityState || 'idle';
      t.activityStateLabel = s.live?.activityStateLabel || '';
      t.continuousFocusSeconds = nextContinuousSec;
      t.lastSnipAt = nextSnipAt;
      t.adbConnected = Boolean(s.live?.adbConnected);
      t.adbScreenOn = nextAdbScreenOn;
      t.adbForegroundLabel = nextAdbLabel;
      t.level = level;

      if (!t.initialized) {
        t.initialized = true;
        t.focusActive = focusActive;
        t.completedSessions = completed;
        t.shieldBlockedCount = shieldBlocked;
        t.escapeCount = escapes;
        for (const r of reviews) t.seenReviewIds.add(r.id);
        if (focusActive) {
          const leftMin = Math.max(1, Math.ceil((s.focus.endsAt - Date.now()) / 60_000));
          this.session.setStatus({ kind: 'focus', text: `专注·${subject}`, detail: `剩 ${leftMin} 分钟` });
        }
        return;
      }

      if (focusActive) {
        const leftMin = Math.max(1, Math.ceil((s.focus.endsAt - Date.now()) / 60_000));
        this.session.setStatus({ kind: 'focus', text: `专注·${subject}`, detail: `剩 ${leftMin} 分钟` });
      } else if (t.focusActive) {
        this.session.setStatus(null);
      }

      if (focusActive && !t.focusActive) {
        this.session.move('center', false);
        this.session.say(`专注开始！大肥鱼陪你一起攻克「${subject}」～`, 'determined');
      } else if (!focusActive && t.focusActive && completed > t.completedSessions) {
        this.session.move('center', true);
        this.session.say(`太棒啦！！这轮「${subject}」专注顺利完成，大肥鱼给你鼓掌！`, 'dance');
      }

      for (const r of reviews) {
        if (!t.seenReviewIds.has(r.id)) {
          t.seenReviewIds.add(r.id);
          this.session.move('center', true);
          if (r.kind === 'phone_app') {
            const appName = String(r.title || '').replace(/^手机App：/, '');
            this.session.say(`手机上的「${appName}」已帮你退回桌面并熄屏啦！如果真要用，双击我或在 DSH 里申请限时放行哦～`, 'surprised');
          } else {
            this.session.say('拦住了一个陌生网页/待审请求！双击我或用 whale-cli 就可以直接审理放行哦～', 'surprised');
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
        this.tryMicroReaction(`切到「${nextMusic.slice(0, 22)}」啦！大肥鱼跟着旋律轻轻晃尾巴～`, 'dance');
      } else if (nextSnipAt > prevSnipAt && prevSnipAt > 0) {
        this.tryMicroReaction('咔嚓！又截了一道重点或难题吗？记得整理进笔记哦～', 'wink');
      } else if (nextContinuousSec >= 1200) {
        const milestone = Math.floor(nextContinuousSec / 1200) * 20;
        if (milestone > t.lastDeepMilestoneMin) {
          t.lastDeepMilestoneMin = milestone;
          this.tryMicroReaction(`哇，已经一口气沉浸学习满 ${milestone} 分钟啦！超专注，大肥鱼给你点个大赞 ✨`, 'love');
        }
      } else if (nextWinTitle && nextWinTitle !== prevWinTitle && /\.(pdf|docx?|pptx?|md)\b/i.test(nextWinTitle)) {
        const docShort = cleanSeenTitle(nextWinTitle);
        if (docShort) this.tryMicroReaction(`翻开「${docShort}」啦？大肥鱼凑过来陪你一起看！`, 'determined');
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
