#!/usr/bin/env node
/**
 * Maomao Desktop Pet Daemon
 * - 复用 Coopanion 透明置顶 Electron 窗口与 web/kitten 哈基米猫娘引擎
 * - 监听 127.0.0.1:17425，提供完整 /pet, /dress, /socket 与 /ctrl/* 控制接口
 * - 自动轮询 maomao-focus-guard (127.0.0.1:17420) 实现零 Token 专注/护盾/待审联动
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(PLUGIN_ROOT, 'web');
const HOST_MAIN = path.join(PLUGIN_ROOT, 'host', 'electron-main.cjs');

export const PET_PORT = Number(process.env.MAOMAO_PET_PORT || 17425);
const FOCUS_GUARD_URL = process.env.MAOMAO_GUARD_URL || 'http://127.0.0.1:17420';
const WINDOW_KEY = crypto.randomUUID();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

const PAGE_CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'self' http://127.0.0.1:* http://localhost:*";

// 扫描内置形象包（kitten 哈基米猫娘 / coo / whale 大肥鱼）
function loadBuiltinFigures() {
  const specs = [
    { id: 'kitten', dir: path.join(WEB_DIR, 'kitten'), base: '/web/kitten/' },
    { id: 'coo', dir: path.join(WEB_DIR, 'coo'), base: '/web/coo/' },
    { id: 'whale', dir: path.join(WEB_DIR, 'whale'), base: '/web/whale/' },
  ];
  const out = [];
  for (const s of specs) {
    const manifestPath = path.join(s.dir, 'figure.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      out.push({
        id: m.id || s.id,
        base: s.base,
        name: m.name,
        thumb: m.thumb ?? null,
        entry: m.entry,
        export: m.export,
        model: m.model ?? null,
        axes: m.axes ?? [],
        presets: m.presets ?? [],
        vocab: (m.vocab || []).map(({ id: w, kind, seconds, lasting }) => ({
          id: w,
          kind,
          seconds,
          ...(lasting ? { lasting } : {}),
        })),
        sounds: m.sounds ?? {},
        can: m.can ?? {},
        needs: m.needs ?? {},
        voice: m.voice ?? null,
        effects: m.effects ?? null,
        intrinsicScale: m.intrinsicScale ?? 1,
        bubble: m.bubble ?? null,
        removable: false,
      });
    } catch {
      // ignore invalid manifest
    }
  }
  return out;
}

const state = {
  skin: { figure: 'kitten', scheme: 'original' },
  prefs: {
    scale: 1,
    roam: 'normal',
    theme: 'day',
    sound: true,
    volume: 0.7,
    fade: 0,
    fullscreenFade: 0.4,
    fadeWhenFullscreen: true,
    clickThrough: false,
    saidBubbles: true,
    statusBubbles: true,
    bubbleScale: 1,
    fontScale: 1,
    typeSpeed: 'normal',
    bubbleStay: 'auto',
    doubleClickChat: true,
    hoverButtons: ['chat', 'dress'],
    user: '你',
    cua: { enabled: false, risksConfirmed: false },
    asr: { enabled: false },
    window: { overTaskbar: true, hideFromCapture: false },
  },
  startX: 0.76,
  startY: null,
  looks: [
    { name: '紫蓝猫猫(原版)', skin: { figure: 'kitten', scheme: 'original' }, scale: 1 },
    { name: 'Gemini 哈基米', skin: { figure: 'kitten', scheme: 'gemini' }, scale: 1 },
  ],
  recentEvents: [],
};

let petSocket = null;
let petIsWindow = false;
const watchers = new Set();
let electronChild = null;
let electronState = { phase: 'stopped', pid: null, error: null };
let lastFigureReport = null;
const pendingSnapshots = new Map();

async function requestScreenSnapshot(outPath) {
  if (!electronChild || electronChild.exitCode !== null) {
    return { ok: false, error: 'electron_not_running' };
  }
  const snapPort = Number(process.env.MAOMAO_SNAP_PORT || 17426);
  try {
    const res = await fetch(`http://127.0.0.1:${snapPort}/snap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ outPath }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return { ok: false, error: `http_${res.status}` };
    return await res.json();
  } catch (err) {
    return { ok: false, error: err?.message || 'snap_bridge_error' };
  }
}

function buildSnapshot() {
  return {
    skin: state.skin,
    ...state.prefs,
    startX: state.startX,
    startY: state.startY,
    looks: state.looks,
    onDesktop: petIsWindow,
  };
}

function pushEvent(kind, detail) {
  state.recentEvents.unshift({
    at: new Date().toISOString(),
    kind,
    detail,
  });
  if (state.recentEvents.length > 40) state.recentEvents.length = 40;
}

function sendToPet(payload) {
  if (petSocket && petSocket.readyState === 1) {
    petSocket.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

function broadcastPrefs() {
  const msg = JSON.stringify({ t: 'prefs', ...buildSnapshot() });
  if (petSocket && petSocket.readyState === 1) petSocket.send(msg);
  for (const w of watchers) {
    if (w.readyState === 1) w.send(msg);
  }
}

function resolveElectronBinary() {
  const req = createRequire(import.meta.url);
  const bin = req('electron');
  if (typeof bin === 'string' && fs.existsSync(bin)) return bin;
  throw new Error('未找到本地 electron 可执行文件');
}

function startPetWindow(forceRespawn = false) {
  if (electronChild && electronChild.exitCode === null) {
    if (!forceRespawn) {
      return { started: false, alreadyRunning: true, pid: electronChild.pid };
    }
    try {
      electronChild.kill();
    } catch {}
    electronChild = null;
  }
  const electronBin = resolveElectronBinary();
  const petUrl = `http://127.0.0.1:${PET_PORT}/pet#key=${WINDOW_KEY}`;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const child = spawn(electronBin, [HOST_MAIN, `--pet-url=${petUrl}`, `--parent-pid=${process.pid}`], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: false,
  });
  electronChild = child;
  electronState = { phase: 'running', pid: child.pid, error: null };

  child.stdout?.on('data', (d) => {
    for (const line of d.toString().split(/\r?\n/)) {
      if (line.startsWith('[snap-res] ')) {
        try {
          const payload = JSON.parse(line.slice('[snap-res] '.length));
          const cb = pendingSnapshots.get(payload.id);
          if (cb) {
            pendingSnapshots.delete(payload.id);
            cb(payload);
          }
        } catch {}
      } else if (line.trim()) {
        console.log('[electron]', line);
      }
    }
  });
  child.stderr?.on('data', (d) => {
    for (const line of d.toString().split(/\r?\n/)) {
      if (line.trim()) console.error('[electron:err]', line);
    }
  });
  child.on('error', (err) => {
    electronState = { phase: 'error', pid: null, error: err.message };
  });
  child.on('exit', (code) => {
    if (electronChild === child) {
      electronChild = null;
      electronState = { phase: 'stopped', pid: null, error: code ? `exit code ${code}` : null };
    }
  });
  return { started: true, pid: child.pid, petUrl: `http://127.0.0.1:${PET_PORT}/pet` };
}

function stopPetWindow() {
  if (electronChild && electronChild.exitCode === null) {
    try {
      electronChild.kill();
    } catch {}
    electronChild = null;
    electronState = { phase: 'stopped', pid: null, error: null };
    return { stopped: true };
  }
  return { stopped: false, alreadyStopped: true };
}

function petSay(text, action = '') {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (action) {
    sendToPet({ t: 'act', actions: [action] });
  }
  const id = `say_${crypto.randomBytes(4).toString('hex')}`;
  return sendToPet({
    t: 'say',
    id,
    beats: [{ text: clean, cues: [] }],
  });
}

function petAct(actions = []) {
  const list = Array.isArray(actions) ? actions.filter(Boolean) : [actions].filter(Boolean);
  if (!list.length) return false;
  return sendToPet({ t: 'act', actions: list });
}

function petMove(to = 'center', run = false) {
  let target = to;
  if (to === 'left') target = 0.18;
  else if (to === 'center') target = 0.5;
  else if (to === 'right') target = 0.82;
  const id = `walk_${crypto.randomBytes(4).toString('hex')}`;
  return sendToPet({ t: 'walk', id, to: target, run: Boolean(run) });
}

function petSetStatus(statusObj) {
  return sendToPet({ t: 'status', status: statusObj || null });
}

// ========== Antigravity ConversationService 直连桥接（桌面猫猫直聊 + 免切窗口审站） ==========
const CHAT_MEMORY_TTL_MS = 30 * 60_000; // 保留最近 30 分钟、最多 8 轮（16 条）桌宠短期记忆
const agyBridge = {
  lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS || '',
  csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  busy: false,
  lastAskAt: 0,
  lastConversationId: '',
  chatMemory: [],
};

function pushChatMemory(role, text) {
  const clean = String(text || '').trim().slice(0, 180);
  if (!clean) return;
  const now = Date.now();
  agyBridge.chatMemory = agyBridge.chatMemory.filter((m) => now - m.at < CHAT_MEMORY_TTL_MS);
  agyBridge.chatMemory.push({ at: now, time: new Date(now).toTimeString().slice(0, 5), role, text: clean });
  if (agyBridge.chatMemory.length > 16) {
    agyBridge.chatMemory = agyBridge.chatMemory.slice(-16);
  }
}

function formatChatMemory() {
  const now = Date.now();
  agyBridge.chatMemory = agyBridge.chatMemory.filter((m) => now - m.at < CHAT_MEMORY_TTL_MS);
  if (!agyBridge.chatMemory.length) return '';
  return [
    '【最近 30 分钟内的桌面聊天记录（用于自然衔接上下文）】',
    ...agyBridge.chatMemory.map((m) => `- ${m.time} ${m.role === 'user' ? '用户' : '猫猫'}：${m.text}`),
    '',
  ].join('\n');
}

async function callAgyService(method, body) {
  if (!agyBridge.lsAddress || !agyBridge.csrfToken) {
    return { ok: false, error: 'antigravity_bridge_not_configured' };
  }
  try {
    const res = await fetch(`http://${agyBridge.lsAddress}/product.v1.ConversationService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': agyBridge.csrfToken,
      },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(10_000),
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

function restorePetStatusAfterChat() {
  if (guardTracker.focusActive) {
    petSetStatus({ kind: 'read', text: '专注守护中', detail: guardTracker.subject || '学习中' });
  } else {
    petSetStatus(null);
  }
}

function readAgyFinalReply(conversationId) {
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

async function applyAgyReplyToPet(rawReply) {
  let text = String(rawReply || '').trim();
  if (!text) return;
  const actionMatch = text.match(/<<<ACTION:(\{[\s\S]*?\})>>>/);
  if (actionMatch) {
    text = text.replace(actionMatch[0], '').trim();
    try {
      const act = JSON.parse(actionMatch[1]);
      if (act.type === 'approve' || act.type === 'reject') {
        await fetch(`${FOCUS_GUARD_URL}/ctrl/review`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            review_id: act.reviewId || '',
            decision: act.type,
            allow_minutes: Number(act.minutes) || 25,
          }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => {});
      } else if (act.type === 'start_focus') {
        await fetch(`${FOCUS_GUARD_URL}/ctrl/start-focus`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            subject: act.subject || '自主学习',
            duration_minutes: Number(act.minutes) || 50,
          }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => {});
      }
      if (act.cue) petAct([act.cue]);
    } catch {}
  }
  const cleanBubble = text
    .replace(/[（(][^）)]*[\u4e00-\u9fff]{2,}[^）)]*[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  if (cleanBubble) {
    pushChatMemory('maomao', cleanBubble);
    petSay(cleanBubble, 'happy');
  }
}

function watchAndArchiveAgyConversation(conversationId) {
  const startedAt = Date.now();
  const poll = async () => {
    const elapsed = Date.now() - startedAt;
    if (elapsed > 50_000) {
      agyBridge.busy = false;
      restorePetStatusAfterChat();
      const reply = readAgyFinalReply(conversationId);
      if (reply) await applyAgyReplyToPet(reply);
      await callAgyService('UpdateConversation', {
        conversationId,
        annotations: { archived: true },
      });
      return;
    }
    const r = await callAgyService('GetConversation', { conversationId });
    const runState = r?.data?.state?.runState || r?.data?.conversation?.state?.runState || '';
    if (runState === 'RUN_STATE_IDLE') {
      agyBridge.busy = false;
      restorePetStatusAfterChat();
      const reply = readAgyFinalReply(conversationId);
      if (reply) {
        await applyAgyReplyToPet(reply);
      }
      await callAgyService('UpdateConversation', {
        conversationId,
        annotations: { archived: true },
      });
      return;
    }
    setTimeout(poll, 800);
  };
  setTimeout(poll, 1000);
}

async function askAntigravity({ userText = '', kind = 'chat', reviewId = '', title = '', url = '' } = {}) {
  const cleanText = String(userText || '').trim();
  if (!agyBridge.lsAddress || !agyBridge.csrfToken) {
    petSay('桌宠还没连上 Antigravity 主脑呢，切回 Antigravity 喊猫猫重启一下桌宠就好～', 'worried');
    return { ok: false, error: 'bridge_unavailable' };
  }
  if (agyBridge.busy) {
    petSay('上一条还在认真思考中呢，等我几秒钟呀～', 'thinking');
    return { ok: false, error: 'busy' };
  }
  agyBridge.busy = true;
  agyBridge.lastAskAt = Date.now();
  const memoryBlock = formatChatMemory();

  let guardSummary = '';
  let pendingListText = '';
  try {
    const gRes = await fetch(`${FOCUS_GUARD_URL}/status`, { signal: AbortSignal.timeout(1500) });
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
    petSetStatus({ kind: 'think', text: '猫猫审站中...', detail: title ? title.slice(0, 14) : '待审队列' });
    petSay('收到放行申请啦！猫猫马上去看一眼～', 'thinking');
    pushChatMemory('user', `[申请放行网站] ${title || url}${cleanText ? `（理由：${cleanText}）` : ''}`);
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
    petSetStatus({ kind: 'think', text: '猫猫思考中...', detail: cleanText.slice(0, 14) });
    pushChatMemory('user', cleanText);
    promptText = [
      '【桌面猫猫直通模式 · 严禁调用任何工具、严禁读写任何文件！】',
      '用户直接在桌面小猫猫的打字框里对你说话，你的纯文本回复会被桌宠直接显示在气泡里，请全程用简体中文、轻松自然口吻，简短（1~2 句话，60 字以内），不要 Markdown 符号，只输出直接说的话，严禁带括号里的动作或神态描写。',
      guardSummary,
      pendingListText,
      memoryBlock,
      `用户刚才说：「${cleanText}」`,
      '（若用户明确要求批准/驳回待审网站或开启专注，在回复末尾附带一行：<<<ACTION:{"type":"approve","reviewId":"...","minutes":25}>>> 或 <<<ACTION:{"type":"start_focus","subject":"科目","minutes":50}>>>；普通聊天直接输出回复文字即可。）'
    ].filter(Boolean).join('\n');
  }

  const created = await callAgyService('CreateConversation', {
    title: kind === 'review' ? `桌宠审站：${title || reviewId || '待审页面'}` : `桌宠对话：${cleanText.slice(0, 18)}`,
    model: 'flash_lite',
    tags: ['desktop-pet'],
    prompt: [{ text: promptText }],
  });

  if (!created.ok) {
    agyBridge.busy = false;
    restorePetStatusAfterChat();
    petSay('呜，刚刚呼叫 Antigravity 主脑失败了，请去对话窗口找猫猫吧～', 'worried');
    return { ok: false, error: created.error };
  }

  const convId = created.data?.conversation?.id || created.data?.id || '';
  agyBridge.lastConversationId = convId;
  pushEvent('agy_chat', { kind, convId, text: cleanText.slice(0, 60) });
  if (convId) {
    watchAndArchiveAgyConversation(convId);
  } else {
    agyBridge.busy = false;
    restorePetStatusAfterChat();
  }
  return { ok: true, conversationId: convId };
}

// ========== 主动搭话与触摸互动台词引擎（0 Token 消耗，不重复、不刷屏） ==========
const IDLE_CHAT_LINES = {
  focus: [
    { text: '猫猫就在屏幕底边陪你一起冲这轮专注，稳住节奏哦～', action: 'determined' },
    { text: '专注的样子超帅的！记得挺直背、喝口水呀～', action: 'happy' },
    { text: '遇到卡壳的公式别慌，我在 Antigravity 随时等你来问！', action: 'wink' },
    { text: '悄悄晃晃尾巴给你加个 buff，这一节一定能拿下来！', action: 'hop' },
    { text: '小声打气：离这轮番茄钟结束又近一步啦～', action: 'love' },
  ],
  casual: [
    { text: '哈基米，在忙什么呀？需要猫猫帮你查资料或者开一轮专注吗～', action: 'thinking' },
    { text: '坐久啦，顺手喝一口水、眨眨眼睛放松一下吧！', action: 'wink' },
    { text: '突然凑过来瞄一眼——四角星饰品今天也很闪亮，你也是哦～', action: 'happy' },
    { text: '累了就来摸摸我的猫耳充个电吧，免费无限续杯！', action: 'love' },
    { text: '走着走着有点想你了，过来跟你打个招呼～', action: 'wave' },
    { text: '悄悄探头：要不要去 Antigravity 跟猫猫推进一点复习进度呀？', action: 'smug' },
    { text: '伸个大懒腰～你也要记得活动一下肩膀和脖子哦！', action: 'hop' },
  ],
  lateNight: [
    { text: '夜深啦，别熬太晚哦，猫猫会心疼的～', action: 'sleepy' },
    { text: '打了个小哈欠……差不多收尾早点睡觉吧，明天猫猫继续陪你！', action: 'sleepy' },
    { text: '已经很晚啦，喝口温水就准备休息好不好？', action: 'soft' },
  ],
  pet: [
    { text: '呼噜呼噜～最喜欢被你摸头啦！', action: 'love' },
    { text: '猫耳被摸得抖了一下，好舒服呀～', action: 'happy' },
    { text: '嘿嘿，再摸一会儿我就要蹭你手心咯！', action: 'shy' },
  ],
  poke: [
    { text: '哎呀，戳我干嘛呀～', action: 'surprised' },
    { text: '喵！抓到一只爱戳猫猫的手！', action: 'wink' },
    { text: '干嘛戳我啦，有事随时去 Antigravity 找我聊嘛～', action: 'pout' },
  ],
  drop: [
    { text: '呜哇——突然把我拎起来，有点晕乎乎的！', action: 'dizzy' },
    { text: '轻点放嘛！猫猫的四角星发饰差点歪啦～', action: 'flustered' },
  ],
};

let lastLineText = '';
let lastTouchSayAt = 0;
let nextIdleChatAt = Date.now() + 5 * 60_000; // 首次启动约 5 分钟后开始随机搭话

function pickLine(pool) {
  if (!pool || !pool.length) return null;
  const candidates = pool.filter((item) => item.text !== lastLineText);
  const chosen = (candidates.length ? candidates : pool)[Math.floor(Math.random() * (candidates.length || pool.length))];
  lastLineText = chosen.text;
  return chosen;
}

function cleanSeenTitle(raw) {
  return String(raw || '')
    .replace(/\s*[-–—]\s*(Microsoft.?Edge|Google Chrome|Mozilla Firefox|Visual Studio Code|Antigravity|哔哩哔哩_bilibili).*$/i, '')
    .replace(/\s+和另外\s+\d+\s+个页面.*$/i, '')
    .replace(/\s*[-–—]\s*个人.*$/i, '')
    .trim()
    .slice(0, 22);
}

function buildContextAwareLine() {
  const title = cleanSeenTitle(guardTracker.browserTitle || guardTracker.pcWindowTitle);
  const proc = (guardTracker.pcProcessName || '').toLowerCase();
  const candidates = [];

  if (guardTracker.focusActive) {
    if (title && !/^(antigravity|新建标签页|new tab)$/i.test(title)) {
      candidates.push({
        text: `看到你在认真啃「${title}」呢！猫猫在底边陪着你一步步推进哦～`,
        action: 'determined',
      });
      candidates.push({
        text: `「${title}」看得很投入嘛～猫猫悄悄晃晃尾巴给你加满专注 buff！`,
        action: 'happy',
      });
    }
    if (guardTracker.adbConnected && !guardTracker.adbScreenOn) {
      candidates.push({
        text: '偷偷看了一眼，手机一直在乖乖息屏呢，今天超自律的！',
        action: 'love',
      });
    }
    if (/code|cursor|pycharm|clion|idea|devenv/.test(proc)) {
      candidates.push({
        text: '写代码辛苦啦，猫猫在屏幕底边帮你镇住 Bug 退散 ✨',
        action: 'wink',
      });
    }
  } else {
    if (title && !/^(antigravity|新建标签页|new tab)$/i.test(title)) {
      candidates.push({
        text: `在看「${title}」呀？猫猫也探头凑过来一起看一眼～`,
        action: 'thinking',
      });
    }
    if (guardTracker.adbConnected && !guardTracker.adbScreenOn) {
      candidates.push({
        text: '无线手机守护在线中～随时想开下一轮专注就喊猫猫哦！',
        action: 'wave',
      });
    }
  }

  if (!candidates.length) return null;
  return pickLine(candidates);
}

function maybeIdleChat() {
  if (!petSocket || petSocket.readyState !== 1) return;
  const now = Date.now();
  if (now < nextIdleChatAt) return;
  // 下一次随机间隔 6 ~ 12 分钟，灵动但不烦人
  nextIdleChatAt = now + (6 + Math.floor(Math.random() * 7)) * 60_000;

  const hour = new Date().getHours();
  if (hour >= 23 || hour < 5) {
    const line = pickLine(IDLE_CHAT_LINES.lateNight);
    if (line) petSay(line.text, line.action);
    return;
  }

  // 约 55% 概率说出“看见你正在干嘛”的贴心定制台词，其余走日常温柔台词
  if (guardTracker.connected && Math.random() < 0.55) {
    const ctxLine = buildContextAwareLine();
    if (ctxLine) {
      petSay(ctxLine.text, ctxLine.action);
      return;
    }
  }

  const pool = guardTracker.focusActive ? IDLE_CHAT_LINES.focus : IDLE_CHAT_LINES.casual;
  const line = pickLine(pool);
  if (line) {
    petSay(line.text, line.action);
  }
}

// ========== 自动联动 maomao-focus-guard (127.0.0.1:17420) ==========
const MICRO_REACTION_COOLDOWN_MS = 90_000; // 灵动陪伴型：90 秒冷却防刷屏
const guardTracker = {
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
  lastDeepMilestoneMin: 0,
};

function tryMicroReaction(text, action = 'happy', moveTarget = null) {
  if (!petSocket || petSocket.readyState !== 1) return false;
  const now = Date.now();
  if (now - guardTracker.lastMicroReactionAt < MICRO_REACTION_COOLDOWN_MS) return false;
  guardTracker.lastMicroReactionAt = now;
  if (moveTarget) petMove(moveTarget, false);
  petSay(text, action);
  return true;
}

async function pollFocusGuard() {
  try {
    const res = await fetch(`${FOCUS_GUARD_URL}/status`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return;
    const data = await res.json();
    const s = data?.state;
    if (!s) return;
    guardTracker.connected = true;

    const todayKey = new Date().toISOString().slice(0, 10);
    // 兼容本地日期 key
    const d = new Date();
    const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = s.daily?.[localKey] || s.daily?.[todayKey] || {};

    const focusActive = Boolean(s.focus?.active);
    const prevMusic = guardTracker.currentMusic;
    const prevWinTitle = guardTracker.pcWindowTitle;
    const prevSnipAt = guardTracker.lastSnipAt;
    const prevAdbScreenOn = guardTracker.adbScreenOn;
    const prevAdbLabel = guardTracker.adbForegroundLabel;

    const nextMusic = String(s.live?.currentMusic || '').trim();
    const nextWinTitle = String(s.live?.pcWindowTitle || '');
    const nextProc = String(s.live?.pcProcessName || '');
    const nextSnipAt = Number(s.live?.lastSnipAt || 0);
    const nextAdbScreenOn = Boolean(s.live?.adbScreenOn);
    const nextAdbLabel = String(s.live?.adbForegroundLabel || '');
    const nextContinuousSec = Number(s.live?.continuousFocusSeconds || 0);

    guardTracker.subject = s.focus?.subject || '';
    guardTracker.pcWindowTitle = nextWinTitle;
    guardTracker.pcProcessName = nextProc;
    guardTracker.browserTitle = s.live?.browserTitle || '';
    guardTracker.currentMusic = nextMusic;
    guardTracker.activityState = s.live?.activityState || 'idle';
    guardTracker.activityStateLabel = s.live?.activityStateLabel || '';
    guardTracker.continuousFocusSeconds = nextContinuousSec;
    guardTracker.lastSnipAt = nextSnipAt;
    guardTracker.adbConnected = Boolean(s.live?.adbConnected);
    guardTracker.adbScreenOn = nextAdbScreenOn;
    guardTracker.adbForegroundLabel = nextAdbLabel;
    const completed = Number(today.completedSessions || 0);
    const shieldBlocked = Number(today.shieldBlockedCount || 0);
    const escapes = Array.isArray(today.escapeEvents) ? today.escapeEvents.length : 0;
    const pending = Array.isArray(s.pendingReviews) ? s.pendingReviews : [];

    if (!guardTracker.initialized) {
      guardTracker.initialized = true;
      guardTracker.focusActive = focusActive;
      guardTracker.completedSessions = completed;
      guardTracker.shieldBlockedCount = shieldBlocked;
      guardTracker.escapeCount = escapes;
      guardTracker.lastDeepMilestoneMin = Math.floor(nextContinuousSec / 1200) * 20;
      for (const r of pending) guardTracker.seenReviewIds.add(r.id);
      if (focusActive && petSocket) {
        petSetStatus({ kind: 'read', text: '专注守护中', detail: s.focus.subject || '学习中' });
      }
      return;
    }

    // 1. 新开启专注
    if (focusActive && !guardTracker.focusActive) {
      const subj = s.focus?.subject || '学习';
      petSetStatus({ kind: 'read', text: '专注守护中', detail: subj });
      petSay(`「${subj}」专注开始啦！猫猫就在屏幕底边陪着你一起冲哦～`, 'determined');
    } else if (!focusActive && guardTracker.focusActive) {
      petSetStatus(null);
    }

    // 2. 完成一轮专注 -> 夸夸！
    if (completed > guardTracker.completedSessions) {
      petAct(['excited', 'jump', 'dance']);
      petSay('太棒啦！！顺利完成一轮专注，快伸个懒腰喝口水休息一下吧～', 'happy');
    }

    // 3. 24h 护盾触发脱敏拦截 -> 温柔安抚（绝对脱敏，不提网址！）
    if (shieldBlocked > guardTracker.shieldBlockedCount) {
      petSay('猫猫 24h 护盾拦住啦～深呼吸十秒离开那里，我一直都在桌面上陪你哦。', 'soft');
    }

    // 4. 新待审陌生站 / B 站灰区请求 -> 跑过来提醒去 Antigravity 审理
    for (const r of pending) {
      if (!guardTracker.seenReviewIds.has(r.id)) {
        guardTracker.seenReviewIds.add(r.id);
        petMove('cursor', true);
        petSay('拦住了一个陌生网页/待审请求！快去 Antigravity 找猫猫审一眼放行或拉黑呀～', 'surprised');
      }
    }

    // 5. 专注期间检测到游戏分心或逃逸事件
    if (escapes > guardTracker.escapeCount) {
      petSay('检测到专注逃逸提醒哦！深呼吸把注意力拉回当下最小的一步吧～', 'worried');
    } else if (focusActive && s.live?.pcCategory === 'game' && Date.now() - guardTracker.lastGameAlertAt > 45_000) {
      guardTracker.lastGameAlertAt = Date.now();
      petMove('center', true);
      petSay('抓到你偷偷开游戏啦！！快切回学习界面，熬完这轮番茄钟再玩嘛～', 'angry');
    }

    // 6. 灵动陪伴型实时微反应（切新歌 / 截题 / 沉浸满 20 分钟 / 换文档 / 手机亮屏，全局 90s 冷却）
    if (nextMusic && nextMusic !== prevMusic) {
      const songShort = nextMusic.slice(0, 22);
      tryMicroReaction(`切到「${songShort}」啦！猫猫跟着旋律轻轻晃尾巴～`, 'dance');
    } else if (nextSnipAt > prevSnipAt && prevSnipAt > 0) {
      tryMicroReaction('咔嚓！又截了一道重点或难题吗？随时发给 Antigravity 里的猫猫一起啃哦～', 'wink');
    } else if (nextContinuousSec >= 1200) {
      const milestone = Math.floor(nextContinuousSec / 1200) * 20;
      if (milestone > guardTracker.lastDeepMilestoneMin) {
        guardTracker.lastDeepMilestoneMin = milestone;
        tryMicroReaction(`哇，已经一口气沉浸学习满 ${milestone} 分钟啦！超专注，猫猫给你点个大赞 ✨`, 'love');
      }
    } else if (nextWinTitle && nextWinTitle !== prevWinTitle && /\.(pdf|docx?|pptx?|md)\b/i.test(nextWinTitle)) {
      const docShort = cleanSeenTitle(nextWinTitle);
      if (docShort) {
        tryMicroReaction(`翻开「${docShort}」啦？猫猫凑过来陪你一起看！`, 'determined');
      }
    } else if (!focusActive && nextAdbScreenOn && (!prevAdbScreenOn || (nextAdbLabel && nextAdbLabel !== prevAdbLabel))) {
      if (nextAdbLabel && !/桌面|launcher|systemui/i.test(nextAdbLabel)) {
        tryMicroReaction(`看到手机亮屏在看「${nextAdbLabel}」呀，回完消息记得歇歇眼睛哦～`, 'thinking');
      }
    }
    if (nextContinuousSec < 60) {
      guardTracker.lastDeepMilestoneMin = 0;
    }

    guardTracker.focusActive = focusActive;
    guardTracker.completedSessions = completed;
    guardTracker.shieldBlockedCount = shieldBlocked;
    guardTracker.escapeCount = escapes;
  } catch {
    guardTracker.connected = false;
  }
}

// ========== HTTP + WebSocket Server ==========
function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 256_000) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath, csp = null, allowOpaqueCors = false) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404).end();
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': 'no-cache',
  };
  if (csp) headers['content-security-policy'] = csp;
  if (allowOpaqueCors) headers['access-control-allow-origin'] = '*';
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }
  const url = new URL(req.url || '/', `http://127.0.0.1:${PET_PORT}`);
  const p = url.pathname;

  // --- 控制 API (/ctrl/*) ---
  if (req.method === 'GET' && p === '/ctrl/status') {
    return sendJson(res, 200, {
      ok: true,
      port: PET_PORT,
      window: electronState,
      petConnected: Boolean(petSocket && petSocket.readyState === 1),
      petInWindow: petIsWindow,
      skin: state.skin,
      scale: state.prefs.scale,
      focusGuardLinked: guardTracker.connected,
      antigravityLinked: Boolean(agyBridge.lsAddress && agyBridge.csrfToken),
      antigravityBusy: agyBridge.busy,
      recentEventCount: state.recentEvents.length,
      lastFigureReport,
    });
  }
  if (req.method === 'GET' && p === '/ctrl/events') {
    return sendJson(res, 200, { ok: true, events: state.recentEvents.slice(0, 20) });
  }
  if (req.method === 'POST' && p === '/ctrl/window') {
    const body = await readJson(req);
    if (body.action === 'stop') return sendJson(res, 200, { ok: true, ...stopPetWindow() });
    return sendJson(res, 200, { ok: true, ...startPetWindow(true) });
  }
  if (req.method === 'POST' && p === '/ctrl/say') {
    const body = await readJson(req);
    if (body.text && (agyBridge.busy || Date.now() - agyBridge.lastAskAt < 65_000)) {
      pushChatMemory('maomao', body.text);
    }
    const delivered = petSay(body.text, body.action || '');
    return sendJson(res, 200, { ok: true, delivered });
  }
  if (req.method === 'POST' && p === '/ctrl/act') {
    const body = await readJson(req);
    const delivered = petAct(body.actions || []);
    return sendJson(res, 200, { ok: true, delivered });
  }
  if (req.method === 'POST' && p === '/ctrl/move') {
    const body = await readJson(req);
    const delivered = petMove(body.to ?? 'center', Boolean(body.run));
    return sendJson(res, 200, { ok: true, delivered });
  }
  if (req.method === 'POST' && p === '/ctrl/look') {
    const body = await readJson(req);
    if (body.figure) state.skin = { ...state.skin, figure: String(body.figure) };
    if (body.scheme) state.skin = { ...state.skin, scheme: String(body.scheme) };
    if (typeof body.scale === 'number') state.prefs.scale = Math.max(0.5, Math.min(2.5, body.scale));
    if (typeof body.fade === 'number') state.prefs.fade = Math.max(0, Math.min(0.95, body.fade));
    if (body.roam) state.prefs.roam = String(body.roam);
    broadcastPrefs();
    return sendJson(res, 200, { ok: true, skin: state.skin, scale: state.prefs.scale });
  }
  if (req.method === 'POST' && p === '/ctrl/status-bubble') {
    const body = await readJson(req);
    const delivered = body.clear ? petSetStatus(null) : petSetStatus({ kind: body.kind || 'read', text: body.text || '', detail: body.detail || '' });
    return sendJson(res, 200, { ok: true, delivered });
  }
  if (req.method === 'POST' && p === '/ctrl/snapshot') {
    const body = await readJson(req);
    const outPath = String(body.outPath || '').trim();
    if (!outPath) return sendJson(res, 400, { ok: false, error: 'missing_outPath' });
    const snap = await requestScreenSnapshot(outPath);
    return sendJson(res, 200, snap);
  }
  if (req.method === 'POST' && p === '/ctrl/ask-antigravity') {
    const body = await readJson(req);
    const result = await askAntigravity({
      userText: body.text || body.reason || '',
      kind: body.kind === 'review' ? 'review' : 'chat',
      reviewId: body.reviewId || '',
      title: body.title || '',
      url: body.url || '',
    });
    return sendJson(res, 200, result);
  }

  // --- Coopanion 桌宠前端兼容路由 ---
  if (req.method === 'GET' && p === '/api/figures') {
    return sendJson(res, 200, loadBuiltinFigures());
  }
  if (req.method === 'GET' && p === '/api/figures/status') {
    return sendJson(res, 200, { importable: false, large: 0, depth: 0, problems: [] });
  }
  if (req.method === 'GET' && p === '/api/state') {
    return sendJson(res, 200, buildSnapshot());
  }
  if (req.method === 'GET' && p === '/api/looks') {
    return sendJson(res, 200, state.looks);
  }
  if (req.method === 'POST' && p === '/api/looks') {
    const body = await readJson(req);
    if (Array.isArray(body.looks)) state.looks = body.looks;
    return sendJson(res, 200, state.looks);
  }
  if (req.method === 'POST' && p === '/api/skin') {
    const body = await readJson(req);
    if (body.skin && typeof body.skin === 'object') state.skin = { ...state.skin, ...body.skin };
    if (typeof body.scale === 'number') state.prefs.scale = body.scale;
    broadcastPrefs();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/prefs') {
    const body = await readJson(req);
    Object.assign(state.prefs, body);
    broadcastPrefs();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/speech') {
    res.writeHead(404).end();
    return;
  }
  if (req.method === 'GET' && p === '/figure-frame') {
    const self = `http://${req.headers.host}`;
    const csp = [
      'sandbox allow-scripts',
      "default-src 'none'",
      `script-src ${self}`,
      `img-src ${self} data: blob:`,
      "style-src 'unsafe-inline'",
      `connect-src ${self}`,
      `frame-ancestors ${self} http://127.0.0.1:* http://localhost:*`,
    ].join('; ');
    return sendFile(res, path.join(WEB_DIR, 'figure-frame.html'), csp, false);
  }
  if (req.method === 'GET' && (p === '/' || p === '/pet' || p === '/dress')) {
    const htmlFile = p === '/dress' ? 'dress.html' : 'pet.html';
    const html = fs.readFileSync(path.join(WEB_DIR, htmlFile), 'utf8').replace(/<html lang="[^"]*"/, '<html lang="zh-CN"');
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache', 'content-security-policy': PAGE_CSP });
    res.end(html);
    return;
  }
  if (req.method === 'GET' && p.startsWith('/web/')) {
    const rel = decodeURIComponent(p.slice(5));
    const full = path.normalize(path.join(WEB_DIR, rel));
    if (!full.startsWith(path.normalize(WEB_DIR) + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    return sendFile(res, full, null, true);
  }

  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PET_PORT}`);
  if (url.pathname !== '/socket') {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const role = url.searchParams.get('role') || 'pet';
    const fromWindow = url.searchParams.get('host') === 'window';
    ws.send(JSON.stringify({ t: 'init', ...buildSnapshot() }));

    const isWatcher = role !== 'pet' || (!fromWindow && petSocket && petSocket.readyState === 1 && petIsWindow);
    if (!isWatcher) {
      const old = petSocket;
      petSocket = ws;
      petIsWindow = fromWindow;
      if (old && old !== ws) old.close(4000, 'replaced');

      // 首次连接成功后送上欢迎气泡
      setTimeout(() => {
        if (petSocket === ws && ws.readyState === 1) {
          petSay('哈喽～猫猫跳到你的屏幕底边来陪你啦！', 'wave');
        }
      }, 1500);

      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.t === 'figure') {
            lastFigureReport = msg;
            console.log('[maomao-pet] figure report:', JSON.stringify(msg));
          } else if (msg.t === 'touch') {
            pushEvent('touch', msg);
            const now = Date.now();
            const canSpeak = now - lastTouchSayAt > 8000;
            if (msg.kind === 'pet') {
              if (canSpeak) {
                lastTouchSayAt = now;
                const line = pickLine(IDLE_CHAT_LINES.pet);
                if (line) petSay(line.text, line.action);
              } else {
                petAct(['happy', 'love']);
              }
            } else if (msg.kind === 'poke') {
              if (canSpeak) {
                lastTouchSayAt = now;
                const line = pickLine(IDLE_CHAT_LINES.poke);
                if (line) petSay(line.text, line.action);
              } else {
                petAct(['surprised', 'wink']);
              }
            } else if (msg.kind === 'drop' || msg.kind === 'throw') {
              if (canSpeak) {
                lastTouchSayAt = now;
                const line = pickLine(IDLE_CHAT_LINES.drop);
                if (line) petSay(line.text, line.action);
              } else {
                petAct(['dizzy']);
              }
            }
          } else if (msg.t === 'text') {
            pushEvent('typed', { text: msg.text });
            void askAntigravity({ userText: msg.text, kind: 'chat' });
          } else if (msg.t === 'prefs' && msg.prefs) {
            Object.assign(state.prefs, msg.prefs);
            broadcastPrefs();
          } else if (msg.t === 'pos' && typeof msg.x === 'number') {
            state.startX = msg.x;
            if (typeof msg.y === 'number') state.startY = msg.y;
          }
        } catch {}
      });
      ws.on('close', () => {
        if (petSocket === ws) {
          petSocket = null;
          petIsWindow = false;
        }
      });
      return;
    }

    if (role === 'pet') ws.send(JSON.stringify({ t: 'watching' }));
    watchers.add(ws);
    ws.on('close', () => watchers.delete(ws));
  });
});

server.listen(PET_PORT, '127.0.0.1', () => {
  console.log(`[maomao-pet] daemon listening on http://127.0.0.1:${PET_PORT}`);
  if (process.argv.includes('--auto-window')) {
    try {
      const info = startPetWindow();
      console.log(`[maomao-pet] window started:`, JSON.stringify(info));
    } catch (err) {
      console.error('[maomao-pet] failed to start window:', err.message);
    }
  }
  setInterval(() => {
    pollFocusGuard().catch(() => {});
    maybeIdleChat();
  }, 4000);
  pollFocusGuard().catch(() => {});
});
