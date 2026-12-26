#!/usr/bin/env node
/**
 * 大肥鱼（DeepSeek Harness）桌面宠物守护进程
 * - 默认形象：whale（大肥鱼 / DeepSeek Chan），默认配色：harness（可切 deepseek / 女仆 / 冬装 / 店员装）
 * - 默认端口：17435（快照桥 17436，专注守护 17430），与猫猫版 (17420/17425) 零冲突
 * - 双击大肥鱼或点悬停气泡直接聊天，内置 DeepSeek Tool-Calling Harness（也支持 DeepSeek Harness Skill CLI 控制）
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { runDeepSeekHarness } from './deepseek-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const HOST_MAIN = path.join(ROOT, 'host', 'electron-main.cjs');

function loadConfig() {
  const cfgPath = path.join(ROOT, 'config.json');
  const examplePath = path.join(ROOT, 'config.example.json');
  try {
    return JSON.parse(fs.readFileSync(fs.existsSync(cfgPath) ? cfgPath : examplePath, 'utf8'));
  } catch {
    return { petName: '大肥鱼', defaultScheme: 'harness', focusGuardPort: 17430, petPort: 17435, snapPort: 17436 };
  }
}

const config = loadConfig();
export const PET_PORT = Number(process.env.WHALE_PET_PORT || config.petPort || 17435);
const SNAP_PORT = Number(process.env.WHALE_SNAP_PORT || config.snapPort || 17436);
const GUARD_PORT = Number(process.env.WHALE_GUARD_PORT || config.focusGuardPort || 17430);
const GUARD_URL = `http://127.0.0.1:${GUARD_PORT}`;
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

function loadWhaleFigures() {
  const whaleDir = path.join(WEB_DIR, 'whale');
  const manifestPath = path.join(whaleDir, 'figure.json');
  if (!fs.existsSync(manifestPath)) return [];
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return [{
    id: m.id || 'whale',
    base: '/web/whale/',
    name: m.name,
    thumb: m.thumb ?? null,
    entry: m.entry,
    export: m.export,
    model: m.model ?? null,
    axes: m.axes ?? [],
    presets: m.presets ?? [],
    vocab: (m.vocab || []).map(({ id: w, kind, seconds, lasting }) => ({
      id: w, kind, seconds, ...(lasting ? { lasting } : {}),
    })),
    sounds: m.sounds ?? {},
    can: m.can ?? {},
    needs: m.needs ?? {},
    voice: m.voice ?? null,
    effects: m.effects ?? null,
    intrinsicScale: m.intrinsicScale ?? 1,
    bubble: m.bubble ?? null,
    removable: false,
  }];
}

const state = {
  skin: { figure: 'whale', scheme: config.defaultScheme || 'harness' },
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
  startX: 0.24, // 放在屏幕左侧，方便与右侧猫猫同屏预览不遮挡
  startY: null,
  looks: [
    { name: 'DeepSeek Harness 大肥鱼', skin: { figure: 'whale', scheme: 'harness' }, scale: 1 },
    { name: 'DeepSeek 蓝鲸经典', skin: { figure: 'whale', scheme: 'deepseek' }, scale: 1 },
  ],
  recentEvents: [],
};

let petSocket = null;
let petIsWindow = false;
const watchers = new Set();
let electronChild = null;
let guardChild = null;
let electronState = { phase: 'stopped', pid: null, error: null };
let lastFigureReport = null;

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
  for (const w of watchers) if (w.readyState === 1) w.send(msg);
}

function petSay(text, action = '') {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (action) sendToPet({ t: 'act', actions: [action] });
  const id = `say_${crypto.randomBytes(4).toString('hex')}`;
  return sendToPet({ t: 'say', id, beats: [{ text: clean, cues: [] }] });
}

function petAct(actions = []) {
  const list = Array.isArray(actions) ? actions.filter(Boolean) : [actions].filter(Boolean);
  return list.length ? sendToPet({ t: 'act', actions: list }) : false;
}

function petMove(to = 'center', run = false) {
  let target = to;
  if (to === 'left') target = 0.2;
  else if (to === 'center') target = 0.5;
  else if (to === 'right') target = 0.8;
  return sendToPet({ t: 'walk', id: `walk_${crypto.randomBytes(4).toString('hex')}`, to: target, run: Boolean(run) });
}

function petSetStatus(statusObj) {
  return sendToPet({ t: 'status', status: statusObj || null });
}

function resolveElectronBinary() {
  const req = createRequire(import.meta.url);
  const bin = req('electron');
  if (typeof bin === 'string' && fs.existsSync(bin)) return bin;
  throw new Error('未找到本地 electron 可执行文件，请先执行 npm install');
}

function startPetWindow(forceRespawn = false) {
  if (electronChild && electronChild.exitCode === null) {
    if (!forceRespawn) return { started: false, alreadyRunning: true, pid: electronChild.pid };
    try { electronChild.kill(); } catch {}
    electronChild = null;
  }
  const electronBin = resolveElectronBinary();
  const petUrl = `http://127.0.0.1:${PET_PORT}/pet#key=${WINDOW_KEY}`;
  const userDataDir = path.join(ROOT, 'runtime-data', 'electron-profile');
  fs.mkdirSync(userDataDir, { recursive: true });
  const env = { ...process.env, MAOMAO_SNAP_PORT: String(SNAP_PORT) };
  delete env.ELECTRON_RUN_AS_NODE;

  const child = spawn(electronBin, [HOST_MAIN, `--user-data-dir=${userDataDir}`, `--pet-url=${petUrl}`, `--parent-pid=${process.pid}`], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: false,
  });
  electronChild = child;
  electronState = { phase: 'running', pid: child.pid, error: null };
  child.stdout?.on('data', (d) => { for (const l of d.toString().split(/\r?\n/)) if (l.trim()) console.log('[whale-electron]', l); });
  child.stderr?.on('data', (d) => { for (const l of d.toString().split(/\r?\n/)) if (l.trim()) console.error('[whale-electron:err]', l); });

  child.on('exit', (code) => {
    if (electronChild === child) {
      electronChild = null;
      electronState = { phase: 'stopped', pid: null, error: code ? `exit code ${code}` : null };
    }
  });
  return { started: true, pid: child.pid, petUrl: `http://127.0.0.1:${PET_PORT}/pet` };
}

async function requestScreenSnapshot(outPath) {
  if (!electronChild || electronChild.exitCode !== null) return { ok: false, error: 'electron_not_running' };
  try {
    const res = await fetch(`http://127.0.0.1:${SNAP_PORT}/snap`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ outPath }),
      signal: AbortSignal.timeout(4000),
    });
    return res.ok ? await res.json() : { ok: false, error: `http_${res.status}` };
  } catch (err) {
    return { ok: false, error: err?.message || 'snap_bridge_error' };
  }
}

// ========== 大肥鱼元气台词 + 30 分钟短期记忆 + DeepSeek Harness ==========
const WHALE_LINES = {
  focus: [
    { text: '大肥鱼就在屏幕底边陪你一起冲这轮专注，稳住节奏哦～', action: 'determined' },
    { text: '扑腾一下小鱼鳍给你加满专注 buff！记得喝口水挺直背呀～', action: 'happy' },
    { text: '双击我随时就能聊天或问问题，大肥鱼一直在呢！', action: 'wink' },
  ],
  casual: [
    { text: '咕噜咕噜～大肥鱼在屏幕底边巡逻中，要不要开一轮专注呀？', action: 'wave' },
    { text: '坐久啦，顺手伸个懒腰、眨眨眼放松一下吧～', action: 'happy' },
    { text: '晃晃蓝鲸大尾巴～双击我可以直接跟大肥鱼聊天哦！', action: 'love' },
  ],
  pet: [
    { text: '呼噜噜～摸大肥鱼呆毛的感觉好舒服呀！', action: 'love' },
    { text: '鱼鳍都开心得扑腾起来啦～', action: 'happy' },
  ],
  poke: [
    { text: '哎呀，戳到大肥鱼的鼓鼓脸颊啦～', action: 'surprised' },
    { text: '干嘛戳我嘛！有事直接双击我打字聊呀～', action: 'wink' },
  ],
  drop: [
    { text: '呜哇——大肥鱼离开水面有点晕乎乎的！', action: 'dizzy' },
  ],
};

let lastTouchAt = 0;
let lastLineText = '';
let nextIdleAt = Date.now() + 6 * 60_000;
const chatMemory = [];
let harnessBusy = false;

function pickLine(pool) {
  const cands = pool.filter((x) => x.text !== lastLineText);
  const pick = (cands.length ? cands : pool)[Math.floor(Math.random() * (cands.length || pool.length))];
  lastLineText = pick.text;
  return pick;
}

function pushMemory(role, text) {
  const now = Date.now();
  while (chatMemory.length && now - chatMemory[0].at > 30 * 60_000) chatMemory.shift();
  chatMemory.push({ at: now, role, text: String(text || '').slice(0, 180) });
  if (chatMemory.length > 16) chatMemory.shift();
}

const guardTracker = {
  connected: false,
  initialized: false,
  focusActive: false,
  subject: '',
  currentMusic: '',
  activityStateLabel: '',
  completedSessions: 0,
  lastMicroAt: 0,
};

async function askDeepSeek({ userText = '', kind = 'chat', reviewId = '', title = '', url = '' } = {}) {
  if (harnessBusy) {
    petSay('上一条还在思考中呢，等大肥鱼几秒钟呀～', 'thinking');
    return { ok: false, error: 'busy' };
  }
  harnessBusy = true;
  petSetStatus({ kind: 'think', text: '大肥鱼思考中...', detail: 'DeepSeek Harness' });

  const prompt = kind === 'review'
    ? `用户从浏览器拦截页申请放行网站：待审ID=${reviewId || '未知'}，标题=${title || '未知'}，链接=${url || '未知'}，理由=${userText || '未填'}。请先查专注状态与待审队列，再决定批准或驳回，并给一句简短回复。`
    : String(userText || '').trim();

  const liveContext = guardTracker.connected
    ? `${guardTracker.focusActive ? `专注中「${guardTracker.subject}」` : '非专注时段'} | 状态：${guardTracker.activityStateLabel || '正常'}${guardTracker.currentMusic ? ` | 听歌：${guardTracker.currentMusic}` : ''}`
    : '专注守护未连接';

  const toolExecutors = {
    get_focus_status: async () => {
      const r = await fetch(`${GUARD_URL}/status`, { signal: AbortSignal.timeout(2500) });
      const j = await r.json();
      return { focus: j?.state?.focus, live: j?.state?.live, pendingCount: (j?.state?.pendingReviews || []).length };
    },
    start_focus: async (args) => {
      const r = await fetch(`${GUARD_URL}/ctrl/start-focus`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args || {}),
      });
      return await r.json();
    },
    get_pending_reviews: async () => {
      const r = await fetch(`${GUARD_URL}/status`, { signal: AbortSignal.timeout(2500) });
      const j = await r.json();
      return { pendingReviews: j?.state?.pendingReviews || [] };
    },
    review_pending_request: async (args) => {
      const r = await fetch(`${GUARD_URL}/ctrl/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(args || {}),
      });
      return await r.json();
    },
    pet_act: async (args) => {
      petAct(args?.actions || []);
      return { ok: true };
    },
  };

  try {
    const res = await runDeepSeekHarness({
      config: loadConfig(),
      userMessage: prompt,
      chatMemory,
      liveContext,
      toolExecutors,
    });
    pushMemory('user', prompt);
    if (res.reply) {
      pushMemory('assistant', res.reply);
      petSay(res.reply, res.ok ? 'happy' : 'worried');
    }
    return res;
  } finally {
    harnessBusy = false;
    petSetStatus(guardTracker.focusActive ? { kind: 'read', text: '大肥鱼守护中', detail: guardTracker.subject || '专注中' } : null);
  }
}

async function pollFocusGuard() {
  try {
    const res = await fetch(`${GUARD_URL}/status`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return;
    const s = (await res.json())?.state;
    if (!s) return;
    guardTracker.connected = true;
    const d = new Date();
    const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = s.daily?.[localKey] || {};
    const focusActive = Boolean(s.focus?.active);
    const prevMusic = guardTracker.currentMusic;
    const nextMusic = String(s.live?.currentMusic || '').trim();
    const completed = Number(today.completedSessions || 0);

    guardTracker.subject = s.focus?.subject || '';
    guardTracker.currentMusic = nextMusic;
    guardTracker.activityStateLabel = s.live?.activityStateLabel || '';

    if (!guardTracker.initialized) {
      guardTracker.initialized = true;
      guardTracker.focusActive = focusActive;
      guardTracker.completedSessions = completed;
      return;
    }

    if (focusActive && !guardTracker.focusActive) {
      petSetStatus({ kind: 'read', text: '大肥鱼守护中', detail: guardTracker.subject || '专注中' });
      petSay(`「${guardTracker.subject || '学习'}」专注开始啦！大肥鱼陪你一起冲～`, 'determined');
    } else if (!focusActive && guardTracker.focusActive) {
      petSetStatus(null);
    }

    if (completed > guardTracker.completedSessions) {
      petAct(['excited', 'jump', 'dance']);
      petSay('太棒啦！顺利完成一轮专注，大肥鱼给你喷个开心小水花 🐋✨', 'happy');
    }

    if (nextMusic && nextMusic !== prevMusic && Date.now() - guardTracker.lastMicroAt > 90_000) {
      guardTracker.lastMicroAt = Date.now();
      petSay(`切到「${nextMusic.slice(0, 22)}」啦！大肥鱼跟着节奏摇尾巴～`, 'dance');
    }

    guardTracker.focusActive = focusActive;
    guardTracker.completedSessions = completed;
  } catch {
    guardTracker.connected = false;
  }
}

function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 256_000) req.destroy(); });
    req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
  });
}

function sendJson(res, code, data) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}

function sendFile(res, filePath, csp = null, allowCors = false) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) { res.writeHead(404).end(); return; }
  const ext = path.extname(filePath).toLowerCase();
  const headers = { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'no-cache' };
  if (csp) headers['content-security-policy'] = csp;
  if (allowCors) headers['access-control-allow-origin'] = '*';
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }

  const url = new URL(req.url || '/', `http://127.0.0.1:${PET_PORT}`);
  const p = url.pathname;

  if (req.method === 'GET' && p === '/ctrl/status') {
    return sendJson(res, 200, {
      ok: true,
      port: PET_PORT,
      guardPort: GUARD_PORT,
      window: electronState,
      petConnected: Boolean(petSocket && petSocket.readyState === 1),
      skin: state.skin,
      focusGuardLinked: guardTracker.connected,
      lastFigureReport,
    });
  }
  if (req.method === 'POST' && p === '/ctrl/say') {
    const body = await readJson(req);
    return sendJson(res, 200, { ok: true, delivered: petSay(body.text, body.action || '') });
  }
  if (req.method === 'POST' && p === '/ctrl/act') {
    const body = await readJson(req);
    return sendJson(res, 200, { ok: true, delivered: petAct(body.actions || []) });
  }
  if (req.method === 'POST' && p === '/ctrl/look') {
    const body = await readJson(req);
    if (body.scheme) state.skin = { ...state.skin, scheme: String(body.scheme) };
    if (body.outfit) state.skin = { ...state.skin, outfit: String(body.outfit) };
    if (typeof body.scale === 'number') state.prefs.scale = Math.max(0.5, Math.min(2.5, body.scale));
    broadcastPrefs();
    return sendJson(res, 200, { ok: true, skin: state.skin });
  }
  if (req.method === 'POST' && p === '/ctrl/snapshot') {
    const body = await readJson(req);
    return sendJson(res, 200, await requestScreenSnapshot(String(body.outPath || '').trim()));
  }
  if (req.method === 'POST' && p === '/ctrl/ask-deepseek') {
    const body = await readJson(req);
    return sendJson(res, 200, await askDeepSeek({
      userText: body.text || body.reason || '',
      kind: body.kind === 'review' ? 'review' : 'chat',
      reviewId: body.reviewId || '',
      title: body.title || '',
      url: body.url || '',
    }));
  }

  // --- 前端兼容路由 ---
  if (req.method === 'GET' && p === '/api/figures') return sendJson(res, 200, loadWhaleFigures());
  if (req.method === 'GET' && p === '/api/figures/status') return sendJson(res, 200, { importable: false, large: 0, depth: 0, problems: [] });
  if (req.method === 'GET' && p === '/api/state') return sendJson(res, 200, buildSnapshot());
  if (req.method === 'GET' && p === '/api/looks') return sendJson(res, 200, state.looks);
  if (req.method === 'POST' && p === '/api/skin') {
    const body = await readJson(req);
    if (body.skin) state.skin = { ...state.skin, ...body.skin };
    broadcastPrefs();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/prefs') {
    Object.assign(state.prefs, await readJson(req));
    broadcastPrefs();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'GET' && p === '/figure-frame') {
    const self = `http://${req.headers.host}`;
    const csp = `sandbox allow-scripts; default-src 'none'; script-src ${self}; img-src ${self} data: blob:; style-src 'unsafe-inline'; connect-src ${self}; frame-ancestors ${self} http://127.0.0.1:* http://localhost:*`;
    return sendFile(res, path.join(WEB_DIR, 'figure-frame.html'), csp, false);
  }
  if (req.method === 'GET' && (p === '/' || p === '/pet' || p === '/dress')) {
    const html = fs.readFileSync(path.join(WEB_DIR, p === '/dress' ? 'dress.html' : 'pet.html'), 'utf8')
      .replace(/<html lang="[^"]*"/, '<html lang="zh-CN"')
      .replace(/Cortico 桌宠/g, '大肥鱼 · DeepSeek Harness');
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache', 'content-security-policy': PAGE_CSP });
    res.end(html);
    return;
  }
  if (req.method === 'GET' && p.startsWith('/web/')) {
    const full = path.normalize(path.join(WEB_DIR, decodeURIComponent(p.slice(5))));
    if (!full.startsWith(path.normalize(WEB_DIR) + path.sep)) { res.writeHead(403).end(); return; }
    return sendFile(res, full, null, true);
  }
  console.log('[whale-pet:404]', req.method, p);
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PET_PORT}`);
  if (url.pathname !== '/socket') { socket.destroy(); return; }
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
      setTimeout(() => {
        if (petSocket === ws && ws.readyState === 1) {
          petSay('哈喽！大肥鱼（DeepSeek Harness）游到你的屏幕底边报到啦～🐋✨', 'wave');
        }
      }, 1500);
      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.t === 'figure') lastFigureReport = msg;
          else if (msg.t === 'touch') {
            const now = Date.now();
            if (now - lastTouchAt > 7000) {
              lastTouchAt = now;
              const pool = msg.kind === 'pet' ? WHALE_LINES.pet : msg.kind === 'poke' ? WHALE_LINES.poke : WHALE_LINES.drop;
              const line = pickLine(pool);
              if (line) petSay(line.text, line.action);
            }
          } else if (msg.t === 'text') {
            void askDeepSeek({ userText: msg.text, kind: 'chat' });
          } else if (msg.t === 'prefs' && msg.prefs) {
            Object.assign(state.prefs, msg.prefs);
            broadcastPrefs();
          }
        } catch {}
      });
      ws.on('close', () => { if (petSocket === ws) { petSocket = null; petIsWindow = false; } });
      return;
    }
    watchers.add(ws);
    ws.on('close', () => watchers.delete(ws));
  });
});

server.listen(PET_PORT, '127.0.0.1', () => {
  console.log(`[whale-pet] listening on http://127.0.0.1:${PET_PORT}`);
  if (process.argv.includes('--with-guard')) {
    guardChild = spawn(process.execPath, [path.join(__dirname, 'whale-guard-entry.mjs')], {
      stdio: 'inherit',
      windowsHide: true,
    });
  }
  if (process.argv.includes('--auto-window')) {
    console.log('[whale-pet] window:', JSON.stringify(startPetWindow(false)));
  }
  setInterval(pollFocusGuard, 2500);
  setInterval(() => {
    if (!petSocket || petSocket.readyState !== 1 || Date.now() < nextIdleAt) return;
    nextIdleAt = Date.now() + (7 + Math.floor(Math.random() * 6)) * 60_000;
    const line = pickLine(guardTracker.focusActive ? WHALE_LINES.focus : WHALE_LINES.casual);
    if (line) petSay(line.text, line.action);
  }, 30_000);
});

process.on('exit', () => {
  try { electronChild?.kill(); } catch {}
  try { guardChild?.kill(); } catch {}
});
