import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CHAT_MEMORY_TTL_MS = 30 * 60_000; // 保留最近 30 分钟、最多 8 轮（16 条）桌宠短期记忆

export function parseAgyReplyAction(rawReply) {
  let text = String(rawReply || '').trim();
  let action = null;
  const actionMatch = text.match(/<<<ACTION:(\{[\s\S]*?\})>>>/);
  if (actionMatch) {
    text = text.replace(actionMatch[0], '').trim();
    try {
      action = JSON.parse(actionMatch[1]);
    } catch {
      action = null;
    }
  }
  const bubbleText = text
    .replace(/[（(][^）)]*[\u4e00-\u9fff]{2,}[^）)]*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return { bubbleText, action };
}

export class AntigravityBridge {
  constructor({ session, guardCompanion, focusGuardUrl, secretBaseUrl, hakimiConsoleUrl }) {
    this.session = session;
    this.guardCompanion = guardCompanion;
    this.focusGuardUrl = focusGuardUrl;
    this.secretBaseUrl = secretBaseUrl;
    this.hakimiConsoleUrl = hakimiConsoleUrl;
    this.hakimiDesktopTokenPath = path.join(os.homedir(), '.gemini', 'agy-hakimipara', 'state', 'desktop-owner-token');
    this.hakimiConsoleTokenPath = path.join(os.homedir(), '.gemini', 'agy-hakimipara', 'state', 'console-token');

    this.lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || '';
    this.csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '';
    this.busy = false;
    this.lastAskAt = 0;
    this.lastConversationId = '';
    this.lastUserChatText = '';
    this.chatMemory = [];
  }

  isLinked() {
    return Boolean(this.lsAddress && this.csrfToken);
  }

  pushChatMemory(role, text) {
    const clean = String(text || '').trim().slice(0, 180);
    if (!clean) return;
    const now = Date.now();
    this.chatMemory = this.chatMemory.filter((m) => now - m.at < CHAT_MEMORY_TTL_MS);
    this.chatMemory.push({ at: now, time: new Date(now).toTimeString().slice(0, 5), role, text: clean });
    if (this.chatMemory.length > 16) {
      this.chatMemory = this.chatMemory.slice(-16);
    }
  }

  formatChatMemory() {
    const now = Date.now();
    this.chatMemory = this.chatMemory.filter((m) => now - m.at < CHAT_MEMORY_TTL_MS);
    if (!this.chatMemory.length) return '';
    return [
      '【最近 30 分钟内的桌面聊天记录（用于自然衔接上下文）】',
      ...this.chatMemory.map((m) => `- ${m.time} ${m.role === 'user' ? '用户' : '猫猫'}：${m.text}`),
      ''
    ].join('\n');
  }

  buildHakimiMemoryHeaders(extra = {}) {
    let desktopTok = '';
    let consoleTok = '';
    try {
      if (fs.existsSync(this.hakimiDesktopTokenPath)) {
        desktopTok = fs.readFileSync(this.hakimiDesktopTokenPath, 'utf8').trim();
      }
      if (fs.existsSync(this.hakimiConsoleTokenPath)) {
        consoleTok = fs.readFileSync(this.hakimiConsoleTokenPath, 'utf8').trim();
      }
    } catch {}
    if (!desktopTok) return null;
    return {
      ...(consoleTok ? { 'x-console-token': consoleTok } : {}),
      'x-desktop-token': desktopTok,
      'x-agent-call': '1',
      ...extra
    };
  }

  async fetchCrossPlatformContext() {
    const sections = [];
    const headers = this.buildHakimiMemoryHeaders();
    if (headers) {
      try {
        const res = await fetch(
          `${this.hakimiConsoleUrl}/api/shared-memory/desktop/list?visibility=all&category=all&limit=8`,
          { headers, signal: AbortSignal.timeout(1800) }
        );
        if (res.ok) {
          const data = await res.json();
          const items = Array.isArray(data?.items)
            ? data.items
            : Array.isArray(data?.memories)
              ? data.memories
              : Array.isArray(data)
                ? data
                : [];
          if (items.length) {
            sections.push(
              '【跨端共享记忆（与 QQ 猫猫、秘密基地实时互通）】',
              ...items.slice(0, 8).map((m) => `- ${String(m.content || m.text || '').trim()}`).filter((s) => s.length > 2)
            );
          }
        }
      } catch {}
    }

    try {
      const res = await fetch(`${this.secretBaseUrl}/api/state`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        const data = await res.json();
        const latest = data?.state?.entries?.[0];
        if (latest) {
          const pickNames = (latest.picks || []).slice(0, 3).map((p) => p.title).join(' / ');
          sections.push(
            `【猫猫秘密基地最新手记（${latest.date} ${latest.time}）】《${latest.title}》：${String(latest.diary || '').slice(0, 120)}${pickNames ? ` | 宝藏：${pickNames}` : ''}${latest.song ? ` | 推歌：${latest.song.title}` : ''}`
          );
        }
      }
    } catch {}

    return sections.join('\n');
  }

  async syncDesktopChatToSharedMemory(userText, maomaoReply) {
    const headers = this.buildHakimiMemoryHeaders({ 'content-type': 'application/json' });
    const u = String(userText || '').trim();
    const m = String(maomaoReply || '').trim();
    if (!headers || u.length < 6 || !m) return;
    try {
      await fetch(`${this.hakimiConsoleUrl}/api/shared-memory/desktop/add`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          content: `【桌面猫猫聊天】主人说：「${u.slice(0, 70)}」；猫猫回：「${m.slice(0, 70)}」。`,
          visibility: 'owner',
          category: 'note',
          pinned: false
        }),
        signal: AbortSignal.timeout(2500)
      });
    } catch {}
  }

  async callAgyService(method, body) {
    if (!this.isLinked()) {
      return { ok: false, error: 'antigravity_bridge_not_configured' };
    }
    try {
      const res = await fetch(`http://${this.lsAddress}/product.v1.ConversationService/${method}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': this.csrfToken
        },
        body: JSON.stringify(body || {}),
        signal: AbortSignal.timeout(10_000)
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch {}
      if (!res.ok) {
        return { ok: false, status: res.status, error: json?.message || text || `http_${res.status}` };
      }
      return { ok: true, data: json };
    } catch (err) {
      return { ok: false, error: err?.message || 'network_error' };
    }
  }

  restorePetStatusAfterChat() {
    if (this.guardCompanion.tracker.focusActive) {
      this.session.setStatus({ kind: 'read', text: '专注守护中', detail: this.guardCompanion.tracker.subject || '学习中' });
    } else {
      this.session.setStatus(null);
    }
  }

  readAgyFinalReply(conversationId) {
    try {
      const brainRoot = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', conversationId, '.system_generated', 'logs');
      const fullPath = path.join(brainRoot, 'transcript_full.jsonl');
      const compactPath = path.join(brainRoot, 'transcript.jsonl');
      const target = fs.existsSync(fullPath) ? fullPath : compactPath;
      if (!fs.existsSync(target)) return '';
      const lines = fs.readFileSync(target, 'utf8').trim().split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const entry = JSON.parse(lines[i]);
          if (entry.type === 'PLANNER_RESPONSE' && typeof entry.content === 'string' && entry.content.trim()) {
            return entry.content.trim();
          }
        } catch {}
      }
    } catch {}
    return '';
  }

  async applyReplyToPet(rawReply) {
    const { bubbleText, action } = parseAgyReplyAction(rawReply);
    if (action) {
      if (action.type === 'approve' || action.type === 'reject') {
        await fetch(`${this.focusGuardUrl}/ctrl/review`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            review_id: action.reviewId || '',
            decision: action.type,
            allow_minutes: Number(action.minutes) || 25,
            add_to_whitelist: Boolean(action.addToWhitelist)
          }),
          signal: AbortSignal.timeout(3000)
        }).catch(() => {});
      } else if (action.type === 'start_focus') {
        await fetch(`${this.focusGuardUrl}/ctrl/start-focus`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            subject: action.subject || '自主学习',
            duration_minutes: Number(action.minutes) || 50
          }),
          signal: AbortSignal.timeout(3000)
        }).catch(() => {});
      }
      if (action.cue) this.session.act([action.cue]);
    }

    if (bubbleText) {
      this.pushChatMemory('maomao', bubbleText);
      if (this.lastUserChatText) {
        this.syncDesktopChatToSharedMemory(this.lastUserChatText, bubbleText).catch(() => {});
        this.lastUserChatText = '';
      }
      this.session.say(bubbleText, 'happy');
    }
  }

  watchAndArchiveConversation(conversationId) {
    const startedAt = Date.now();
    const poll = async () => {
      const elapsed = Date.now() - startedAt;
      if (elapsed > 50_000) {
        this.busy = false;
        this.restorePetStatusAfterChat();
        const reply = this.readAgyFinalReply(conversationId);
        if (reply) await this.applyReplyToPet(reply);
        await this.callAgyService('UpdateConversation', {
          conversationId,
          annotations: { archived: true }
        });
        return;
      }
      const r = await this.callAgyService('GetConversation', { conversationId });
      const runState = r?.data?.state?.runState || r?.data?.conversation?.state?.runState || '';
      if (runState === 'RUN_STATE_IDLE') {
        this.busy = false;
        this.restorePetStatusAfterChat();
        const reply = this.readAgyFinalReply(conversationId);
        if (reply) await this.applyReplyToPet(reply);
        await this.callAgyService('UpdateConversation', {
          conversationId,
          annotations: { archived: true }
        });
        return;
      }
      setTimeout(poll, 800);
    };
    setTimeout(poll, 1000);
  }

  async ask({ userText = '', kind = 'chat', reviewId = '', title = '', url = '' } = {}) {
    const cleanText = String(userText || '').trim();
    if (!this.isLinked()) {
      this.session.say('桌宠还没连上 Antigravity 主脑呢，切回 Antigravity 喊猫猫重启一下桌宠就好～', 'worried');
      return { ok: false, error: 'bridge_unavailable' };
    }
    if (this.busy) {
      this.session.say('上一条还在认真思考中呢，等我几秒钟呀～', 'thinking');
      return { ok: false, error: 'busy' };
    }

    this.busy = true;
    this.lastAskAt = Date.now();
    this.lastUserChatText = kind === 'chat' ? cleanText : '';
    const memoryBlock = this.formatChatMemory();
    const crossMemoryBlock = await this.fetchCrossPlatformContext();

    let guardSummary = '';
    let pendingListText = '';
    try {
      const gRes = await fetch(`${this.focusGuardUrl}/status`, { signal: AbortSignal.timeout(1500) });
      if (gRes.ok) {
        const gs = (await gRes.json())?.state;
        if (gs) {
          const d = new Date();
          const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const td = gs.daily?.[localKey] || {};
          guardSummary = `【此刻实时状态】${gs.focus?.active ? `专注中「${gs.focus.subject}」` : '非专注时段'} | 今日已专注 ${Math.round((td.focusSeconds || 0) / 60)} 分钟（完成 ${td.completedSessions || 0} 轮）| 状态：${gs.live?.activityStateLabel || '正常'}${gs.live?.currentMusic ? ` | 正在听「${gs.live.currentMusic}」` : ''} | 手机：${gs.live?.adbConnected ? (gs.live?.adbScreenOn ? `亮屏(${gs.live.adbForegroundLabel})` : '息屏') : '未连'}`;
          if (Array.isArray(gs.pendingReviews) && gs.pendingReviews.length) {
            pendingListText = '【当前待审队列】\n' + gs.pendingReviews.map((r) => `- ID:${r.id} | 标题:${r.title} | 分区/域名:${r.zone || r.kind} | 简介:${r.description || '无'}`).join('\n');
          }
        }
      }
    } catch {}

    let promptText = '';
    if (kind === 'review') {
      this.session.setStatus({ kind: 'think', text: '猫猫审站中...', detail: title ? title.slice(0, 14) : '待审队列' });
      this.session.say('收到放行申请啦！猫猫马上去看一眼～', 'thinking');
      this.pushChatMemory('user', `[申请放行网站] ${title || url}${cleanText ? `（理由：${cleanText}）` : ''}`);
      promptText = [
        '【桌面猫猫直通模式 · 严禁调用任何工具、严禁读写任何文件！】',
        '用户从浏览器拦截页申请放行网站，你的纯文本回复会被桌宠直接显示在气泡里，请全程用简体中文、轻松自然口吻，控制在 1~2 句（50 字以内），只输出直接说的话，严禁带括号里的动作或神态描写。',
        guardSummary,
        pendingListText,
        reviewId ? `- 申请编号：${reviewId}` : '',
        title ? `- 页面标题/域名：${title}` : '',
        url ? `- 目标链接：${url}` : '',
        cleanText ? `- 用户理由：${cleanText}` : '- 用户未填理由',
        memoryBlock,
        '请在回复末尾严格附带一行动作标记（不要代码块）：',
        '- 若批准：<<<ACTION:{"type":"approve","reviewId":"填入ID","minutes":25,"cue":"happy"}>>>',
        '- 若驳回：<<<ACTION:{"type":"reject","reviewId":"填入ID","cue":"pout"}>>>'
      ].filter(Boolean).join('\n');
    } else {
      this.session.setStatus({ kind: 'think', text: '猫猫思考中...', detail: cleanText.slice(0, 14) });
      this.pushChatMemory('user', cleanText);
      promptText = [
        '【桌面猫猫直通模式 · 严禁调用任何工具、严禁读写任何文件！】',
        '用户直接在桌面小猫猫的打字框里对你说话，你的纯文本回复会被桌宠直接显示在气泡里，请全程用简体中文、轻松自然口吻，简短（1~2 句话，60 字以内），不要 Markdown 符号，只输出直接说的话，严禁带括号里的动作或神态描写。',
        guardSummary,
        pendingListText,
        crossMemoryBlock,
        memoryBlock,
        `用户刚才说：「${cleanText}」`,
        '（若用户明确要求批准/驳回待审网站或手机 App、或开启专注，在回复末尾附带一行：<<<ACTION:{"type":"approve","reviewId":"...","minutes":15,"addToWhitelist":false}>>> 或 <<<ACTION:{"type":"reject","reviewId":"..."}>>> 或 <<<ACTION:{"type":"start_focus","subject":"科目","minutes":50}>>>；普通聊天直接输出回复文字即可。）'
      ].filter(Boolean).join('\n');
    }

    const created = await this.callAgyService('CreateConversation', {
      title: kind === 'review' ? `桌宠审站：${title || reviewId || '待审页面'}` : `桌宠对话：${cleanText.slice(0, 18)}`,
      model: 'flash_lite',
      tags: ['desktop-pet'],
      prompt: [{ text: promptText }]
    });

    if (!created.ok) {
      this.busy = false;
      this.restorePetStatusAfterChat();
      this.session.say('呜，刚刚呼叫 Antigravity 主脑失败了，请去对话窗口找猫猫吧～', 'worried');
      return { ok: false, error: created.error };
    }

    const convId = created.data?.conversation?.id || created.data?.id || '';
    this.lastConversationId = convId;
    this.session.pushEvent('agy_chat', { kind, convId, text: cleanText.slice(0, 60) });
    if (convId) {
      this.watchAndArchiveConversation(convId);
    } else {
      this.busy = false;
      this.restorePetStatusAfterChat();
    }
    return { ok: true, conversationId: convId };
  }
}
