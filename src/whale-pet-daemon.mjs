#!/usr/bin/env node
/**
 * 大肥鱼（DeepSeek Harness）桌面宠物守护进程（v1.2.0 模块化入口）
 * - 默认形象：whale（大肥鱼 / DeepSeek Chan），默认配色：harness（可切 deepseek / 女仆 / 冬装 / 店员装）
 * - 默认端口：17435（专注守护 17430），与猫猫版 (17420 / 17425) 零冲突
 * - 安全截图：彻底移除旧版裸端口，改为禁 Origin 校验 + /ctrl/claim-snapshot 一次性认领 + 单窗口 IPC 截屏
 * - 零 API Key 也能完整运行桌宠 + 专注守护 + DSH Skill CLI；配置 DeepSeek API Key 后支持双击气泡直聊
 */
import { chatBudget, localHeaders, permitted, publishKey } from '../focus-guard-src/shared/local-auth.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadWhaleConfig } from './whale-guard-entry.mjs';
import { PetSessionManager, loadBuiltinFigures } from './pet-state.mjs';
import { ElectronHostManager } from './electron-host.mjs';
import { GuardCompanion } from './guard-companion.mjs';
import { runDeepSeekHarness } from './deepseek-harness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(ROOT, 'web');
const HOST_MAIN = path.join(ROOT, 'host', 'electron-main.cjs');

const config = loadWhaleConfig(ROOT);
export const PET_PORT = Number(process.env.WHALE_PET_PORT || config.petPort || 17435);
const GUARD_PORT = Number(process.env.WHALE_GUARD_PORT || config.focusGuardPort || 17430);
const GUARD_URL = `http://127.0.0.1:${GUARD_PORT}`;
const WINDOW_KEY = crypto.randomUUID();
let keys;
const guardHeaders = () => localHeaders('guard', GUARD_PORT);
const allowChat = chatBudget();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};

const PAGE_CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'self' http://127.0.0.1:* http://localhost:*";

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
    'cache-control': 'no-cache'
  };
  if (csp) headers['content-security-policy'] = csp;
  if (allowOpaqueCors) headers['access-control-allow-origin'] = '*';
  res.writeHead(200, headers);
  fs.createReadStream(filePath).pipe(res);
}

const session = new PetSessionManager({ defaultScheme: config.defaultScheme || 'harness' });
const electronHost = new ElectronHostManager({ hostMainPath: HOST_MAIN, petPort: PET_PORT, windowKey: WINDOW_KEY });
const companion = new GuardCompanion({ session, focusGuardUrl: GUARD_URL, headers: guardHeaders });
const chatMemory = [];
let deepseekBusy = false;

function pushChatMemory(role, text) {
  const clean = String(text || '').trim().slice(0, 320);
  if (!clean) return;
  chatMemory.push({ role, text: clean, at: Date.now() });
  if (chatMemory.length > 16) chatMemory.splice(0, chatMemory.length - 16);
}

async function fetchGuard(route, method = 'GET', body = null) {
  const res = await fetch(`${GUARD_URL}${route}`, {
    method,
    headers: guardHeaders(),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(4000)
  });
  return await res.json();
}

function buildToolExecutors() {
  return {
    async get_focus_status() {
      const data = await fetchGuard('/status');
      const s = data?.state;
      if (!s) return { error: 'guard_offline' };
      const todayKey = Object.keys(s.daily || {}).sort().pop();
      const today = todayKey ? s.daily[todayKey] : {};
      return {
        focus: s.focus,
        supervision: s.rules?.supervision || 'normal',
        todayFocusMin: Math.round((today?.focusSeconds || 0) / 60),
        completedSessions: today?.completedSessions || 0,
        pendingCount: (s.pendingReviews || []).length,
        live: {
          pcWindowTitle: s.live?.pcWindowTitle,
          currentMusic: s.live?.currentMusic,
          activityStateLabel: s.live?.activityStateLabel,
          adbConnected: s.live?.adbConnected
        },
        report: data?.report ? { level: data.report.level, xp: data.report.xp, summary: data.report.summary } : null
      };
    },
    async start_focus(args) {
      return await fetchGuard('/ctrl/start-focus', 'POST', {
        subject: args.subject || '自主学习',
        duration_minutes: Number(args.duration_minutes) || 50,
        open_ended: args.open_ended === true,
        goal_note: args.goal_note || '',
        paper_mode: Boolean(args.paper_mode)
      });
    },
    async finish_focus() {
      const { state } = await fetchGuard('/status');
      return await fetchGuard('/ctrl/finish-focus', 'POST', { started_at: state.focus.startedAt });
    },
    async get_pending_reviews() {
      const data = await fetchGuard('/status');
      return data?.state?.pendingReviews || [];
    },
    async review_pending_request(args) {
      return await fetchGuard('/ctrl/review', 'POST', {
        review_id: args.review_id || '',
        decision: args.decision === 'approve' ? 'approve' : 'reject',
        allow_minutes: Number(args.allow_minutes) || 25,
        add_to_whitelist: Boolean(args.add_to_whitelist),
        maomao_note: args.note || ''
      });
    },
    async set_supervision_mode(args) {
      const mode = ['normal', 'strict', 'companion'].includes(args.mode) ? args.mode : 'normal';
      return await fetchGuard('/ctrl/preferences', 'POST', { action: 'mode', value: mode });
    },
    async pet_act(args) {
      session.act(args.actions || ['happy']);
      return { ok: true };
    }
  };
}

async function askDeepSeek(userText) {
  const clean = String(userText || '').trim();
  if (!clean) return { ok: false, error: 'empty_text' };
  if (deepseekBusy) {
    session.say('大肥鱼正在思考上一句话呢，稍等一秒钟哦～', 'thinking');
    return { ok: false, error: 'busy' };
  }
  if (!allowChat()) {
    session.say('请稍等一分钟再试。', 'thinking');
    return { ok: false, error: 'rate_limited' };
  }
  deepseekBusy = true;
  session.act(['thinking']);

  try {
    const t = companion.tracker;
    const liveContext = [
      t.focusActive ? `正在专注「${t.subject}」` : '当前处于非专注日常守护',
      t.pcWindowTitle ? `前台窗口：${t.pcWindowTitle}` : '',
      t.currentMusic ? `正在听歌：${t.currentMusic}` : ''
    ].filter(Boolean).join('；');

    const latestConfig = loadWhaleConfig(ROOT);
    const result = await runDeepSeekHarness({
      config: latestConfig,
      userMessage: clean,
      chatMemory,
      liveContext,
      toolExecutors: buildToolExecutors()
    });
    pushChatMemory('user', clean);
    if (result?.reply) {
      pushChatMemory('assistant', result.reply);
      session.say(result.reply, result.ok ? 'happy' : 'thinking');
    }
    return result;
  } finally {
    deepseekBusy = false;
  }
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(() => {
    if (!res.headersSent) sendJson(res, 503, { ok: false, error: 'service_unavailable' });
    else res.destroy();
  });
});

async function handleRequest(req, res) {
  const p = new URL(req.url || '/', 'http://127.0.0.1:' + PET_PORT).pathname;
  if (req.headers.host !== '127.0.0.1:' + PET_PORT) return res.writeHead(403).end();
  if (p.startsWith('/ctrl/') || p.startsWith('/ext/')) {
    if (!permitted(req, res, keys, PET_PORT, p === '/ext/review')) {
      return sendJson(res, 403, { ok: false, error: 'not_authorized' });
    }
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
  }
  if (p.startsWith('/api/') && p !== '/api/figures' && p !== '/api/figures/status') {
    if (req.headers.authorization !== 'Bearer ' + WINDOW_KEY ||
        (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:' + PET_PORT)) {
      return sendJson(res, 403, { ok: false });
    }
  }
  if (req.method === 'POST' && p === '/ext/review') {
    const { reviewId, reason } = await readJson(req);
    const pending = (await fetchGuard('/status')).state?.pendingReviews;
    if (!pending?.some(item => item.id === reviewId)) return sendJson(res, 404, {ok:false,error:'review_expired'});
    const result = await askDeepSeek('请审理待审请求 ' + reviewId + '。用户说明：' + String(reason || '').slice(0,300));
    return sendJson(res, result.error === 'rate_limited' ? 429 : 200, result);
  }

  if (req.method === 'GET' && p === '/ctrl/status') {
    return sendJson(res, 200, {
      ok: true,
      port: PET_PORT,
      guardPort: GUARD_PORT,
      window: electronHost.state,
      petConnected: session.isPetConnected(),
      petInWindow: session.petIsWindow,
      skin: session.state.skin,
      scale: session.state.prefs.scale,
      focusGuardLinked: companion.tracker.connected,
      deepseekConfigured: Boolean(loadWhaleConfig(ROOT)?.deepseek?.apiKey || process.env.DEEPSEEK_API_KEY),
      deepseekBusy,
      recentEventCount: session.state.recentEvents.length,
      lastFigureReport: session.lastFigureReport
    });
  }
  if (req.method === 'GET' && p === '/ctrl/events') {
    return sendJson(res, 200, { ok: true, events: session.state.recentEvents.slice(0, 20) });
  }
  if (req.method === 'POST' && p === '/ctrl/window') {
    const body = await readJson(req);
    if (body.action === 'stop') return sendJson(res, 200, { ok: true, ...electronHost.stopWindow() });
    if (body.action === 'ensure') return sendJson(res, 200, { ok: true, ...electronHost.startWindow(false) });
    return sendJson(res, 200, { ok: true, ...electronHost.startWindow(true) });
  }
  if (req.method === 'POST' && p === '/ctrl/say') {
    const body = await readJson(req);
    const delivered = session.say(body.text, body.action || '');
    return sendJson(res, 200, { ok: true, delivered });
  }
  if (req.method === 'POST' && p === '/ctrl/act') {
    const body = await readJson(req);
    return sendJson(res, 200, { ok: true, delivered: session.act(body.actions || []) });
  }
  if (req.method === 'POST' && p === '/ctrl/move') {
    const body = await readJson(req);
    return sendJson(res, 200, { ok: true, delivered: session.move(body.to ?? 'center', Boolean(body.run)) });
  }
  if (req.method === 'POST' && p === '/ctrl/look') {
    const body = await readJson(req);
    if (body.figure) session.state.skin = { ...session.state.skin, figure: String(body.figure) };
    if (body.scheme) session.state.skin = { ...session.state.skin, scheme: String(body.scheme) };
    if (typeof body.scale === 'number') session.state.prefs.scale = Math.max(0.5, Math.min(2.5, body.scale));
    if (typeof body.fade === 'number') session.state.prefs.fade = Math.max(0, Math.min(0.95, body.fade));
    if (body.roam) session.state.prefs.roam = String(body.roam);
    session.broadcastPrefs();
    return sendJson(res, 200, { ok: true, skin: session.state.skin, scale: session.state.prefs.scale });
  }
  if (req.method === 'POST' && p === '/ctrl/status-bubble') {
    const body = await readJson(req);
    const delivered = body.clear
      ? session.setStatus(null)
      : session.setStatus({ kind: body.kind || 'read', text: body.text || '', detail: body.detail || '' });
    return sendJson(res, 200, { ok: true, delivered });
  }
  if (req.method === 'POST' && p === '/ctrl/snapshot') {
    const body = await readJson(req);
    if (req.headers.origin || !body.id) return sendJson(res, 403, { ok: false });
    try {
      const approval = await fetch(`${GUARD_URL}/ctrl/claim-snapshot`, {
        method: 'POST', headers: guardHeaders(),
        body: JSON.stringify({ id: body.id }),
        signal: AbortSignal.timeout(800)
      });
      if (!approval.ok) return sendJson(res, 403, { ok: false });
      return sendJson(res, 200, await electronHost.requestScreenSnapshot(await approval.json()));
    } catch {
      return sendJson(res, 503, { ok: false });
    }
  }
  if (req.method === 'POST' && (p === '/ctrl/ask-deepseek' || p === '/ctrl/chat')) {
    const body = await readJson(req);
    const result = await askDeepSeek(body.text || body.message || '');
    return sendJson(res, result.error === 'rate_limited' ? 429 : 200, result);
  }

  // --- Coopanion 桌宠前端兼容路由 ---
  if (req.method === 'GET' && p === '/api/figures') return sendJson(res, 200, loadBuiltinFigures(WEB_DIR));
  if (req.method === 'GET' && p === '/api/figures/status') {
    return sendJson(res, 200, { importable: false, large: 0, depth: 0, problems: [] });
  }
  if (req.method === 'GET' && p === '/api/state') return sendJson(res, 200, session.buildSnapshot());
  if (req.method === 'GET' && p === '/api/looks') return sendJson(res, 200, session.state.looks);
  if (req.method === 'POST' && p === '/api/looks') {
    const body = await readJson(req);
    if (Array.isArray(body.looks)) session.state.looks = body.looks;
    return sendJson(res, 200, session.state.looks);
  }
  if (req.method === 'POST' && p === '/api/skin') {
    const body = await readJson(req);
    if (body.skin && typeof body.skin === 'object') session.state.skin = { ...session.state.skin, ...body.skin };
    if (typeof body.scale === 'number') session.state.prefs.scale = body.scale;
    session.broadcastPrefs();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/prefs') {
    const body = await readJson(req);
    Object.assign(session.state.prefs, body);
    session.broadcastPrefs();
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/speech') {
    const body = await readJson(req);
    if (body.text) session.say(body.text, body.action || '');
    return sendJson(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/say') {
    const body = await readJson(req);
    if (body.text) {
      session.pushEvent('chat_input', body.text);
      askDeepSeek(body.text).catch(() => {});
    }
    return sendJson(res, 200, { ok: true });
  }

  // --- 页面与静态资源 ---
  if (req.method === 'GET' && (p === '/' || p === '/pet')) {
    return sendFile(res, path.join(WEB_DIR, 'pet.html'), PAGE_CSP);
  }
  if (req.method === 'GET' && p === '/dress') {
    return sendFile(res, path.join(WEB_DIR, 'dress.html'), PAGE_CSP);
  }
  if (req.method === 'GET' && p === '/overlay') {
    return sendFile(res, path.join(WEB_DIR, 'overlay.html'), PAGE_CSP);
  }
  if (req.method === 'GET' && p === '/figure-frame') {
    return sendFile(res, path.join(WEB_DIR, 'figure-frame.html'), PAGE_CSP);
  }
  if (req.method === 'GET' && p.startsWith('/web/')) {
    const rel = decodeURIComponent(p.slice('/web/'.length));
    const resolved = path.resolve(WEB_DIR, rel);
    if (!resolved.startsWith(WEB_DIR)) return res.writeHead(403).end();
    return sendFile(res, resolved, null, true);
  }

  res.writeHead(404).end('not found');
}

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const u = new URL(req.url || '/', `http://127.0.0.1:${PET_PORT}`);
  const role = u.searchParams.get('role');
  const keyed = u.searchParams.get('key') === WINDOW_KEY;
  const localPage = req.headers.origin === 'http://127.0.0.1:' + PET_PORT;
  const accepted = role === 'overlay-source' ? keyed && !req.headers.origin :
    localPage && (role === 'pet' ? keyed : ['watcher','dress','overlay'].includes(role));
  if (req.headers.host !== '127.0.0.1:' + PET_PORT || u.pathname !== '/socket' || !accepted) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  const u = new URL(req.url || '/', `http://127.0.0.1:${PET_PORT}`);
  const role = u.searchParams.get('role') || 'pet';
  const key = u.searchParams.get('key') || '';

  if (role === 'overlay-source') return;
  if (role !== 'pet') {
    session.watchers.add(ws);
    ws.send(JSON.stringify({ t: 'prefs', ...session.buildSnapshot() }));
    ws.on('close', () => session.watchers.delete(ws));
    return;
  }

  if (session.petSocket && session.petSocket !== ws && session.petSocket.readyState === 1) {
    try {
      session.petSocket.close();
    } catch {}
  }
  session.petSocket = ws;
  session.petIsWindow = Boolean(key && key === WINDOW_KEY);
  ws.send(JSON.stringify({ t: 'prefs', ...session.buildSnapshot() }));

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.t === 'figure') {
      session.lastFigureReport = msg;
    } else if (msg.t === 'touch' && msg.kind) {
      session.pushEvent('touch', msg.kind);
      companion.handleTouch(msg.kind);
    } else if (msg.t === 'chat' && msg.text) {
      session.pushEvent('chat', msg.text);
      askDeepSeek(msg.text).catch(() => {});
    } else if (msg.t === 'place' && typeof msg.x === 'number') {
      session.state.startX = msg.x;
      session.state.startY = typeof msg.y === 'number' ? msg.y : null;
    }
  });

  ws.on('close', () => {
    if (session.petSocket === ws) {
      session.petSocket = null;
      session.petIsWindow = false;
    }
  });
});

let guardChild = null;
function startGuardSubprocessIfRequested() {
  if (!process.argv.includes('--with-guard')) return;
  const guardEntry = path.join(__dirname, 'whale-guard-entry.mjs');
  guardChild = spawn(process.execPath, [guardEntry], {
    stdio: 'inherit',
    env: { ...process.env, WHALE_GUARD_PORT: String(GUARD_PORT), WHALE_PET_PORT: String(PET_PORT) }
  });
  guardChild.on('exit', (code) => {
    console.log(`[whale-guard-child] exited with code ${code}`);
  });
}

server.listen(PET_PORT, '127.0.0.1', () => {
  console.log(`[whale-pet] daemon listening on http://127.0.0.1:${PET_PORT} (guard: ${GUARD_URL})`);
  keys = publishKey('pet', PET_PORT);
  startGuardSubprocessIfRequested();
  if (process.argv.includes('--auto-window')) {
    try {
      electronHost.startWindow(false);
    } catch (err) {
      console.error('[whale-pet] failed to launch Electron window:', err.message);
    }
  }
  setInterval(() => companion.poll().catch(() => {}), 5000);
  setInterval(() => companion.maybeIdleChat(), 60_000);
});

function cleanup() {
  electronHost.stopWindow();
  if (guardChild && guardChild.exitCode === null) {
    try {
      guardChild.kill();
    } catch {}
  }
  process.exit(0);
}
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
