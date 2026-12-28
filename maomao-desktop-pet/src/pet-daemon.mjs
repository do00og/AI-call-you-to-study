#!/usr/bin/env node
/**
 * Maomao Desktop Pet Daemon（模块化入口）
 * - 复用 Coopanion 透明置顶 Electron 窗口与 web/kitten 哈基米猫娘引擎
 * - 监听 127.0.0.1:17425，提供 /pet, /dress, /socket 与 /ctrl/* 控制接口
 * - 联动 maomao-focus-guard (17420)、Antigravity 主脑与跨端共享记忆
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { PetSessionManager, loadBuiltinFigures } from './pet-state.mjs';
import { ElectronHostManager } from './electron-host.mjs';
import { GuardCompanion } from './guard-companion.mjs';
import { AntigravityBridge } from './agy-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const WEB_DIR = path.join(PLUGIN_ROOT, 'web');
const HOST_MAIN = path.join(PLUGIN_ROOT, 'host', 'electron-main.cjs');

export const PET_PORT = Number(process.env.MAOMAO_PET_PORT || 17425);
const FOCUS_GUARD_URL = process.env.MAOMAO_GUARD_URL || 'http://127.0.0.1:17420';
const SECRET_BASE_URL = process.env.MAOMAO_BASE_URL || 'http://127.0.0.1:17430';
const HAKIMI_CONSOLE_URL = process.env.HAKIMI_CONSOLE_URL || 'http://127.0.0.1:3120';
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

const session = new PetSessionManager();
const electronHost = new ElectronHostManager({ hostMainPath: HOST_MAIN, petPort: PET_PORT, windowKey: WINDOW_KEY });
const companion = new GuardCompanion({ session, focusGuardUrl: FOCUS_GUARD_URL });
const agyBridge = new AntigravityBridge({
  session,
  guardCompanion: companion,
  focusGuardUrl: FOCUS_GUARD_URL,
  secretBaseUrl: SECRET_BASE_URL,
  hakimiConsoleUrl: HAKIMI_CONSOLE_URL
});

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

  if (req.method === 'GET' && p === '/ctrl/status') {
    return sendJson(res, 200, {
      ok: true,
      port: PET_PORT,
      window: electronHost.state,
      petConnected: session.isPetConnected(),
      petInWindow: session.petIsWindow,
      skin: session.state.skin,
      scale: session.state.prefs.scale,
      focusGuardLinked: companion.tracker.connected,
      antigravityLinked: agyBridge.isLinked(),
      antigravityBusy: agyBridge.busy,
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
    return sendJson(res, 200, { ok: true, ...electronHost.startWindow(true) });
  }
  if (req.method === 'POST' && p === '/ctrl/say') {
    const body = await readJson(req);
    if (body.text && (agyBridge.busy || Date.now() - agyBridge.lastAskAt < 65_000)) {
      agyBridge.pushChatMemory('maomao', body.text);
    }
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
      const approval = await fetch(FOCUS_GUARD_URL + '/ctrl/claim-snapshot', {
        method: 'POST', body: JSON.stringify({ id: body.id }), signal: AbortSignal.timeout(800)
      });
      if (!approval.ok) return sendJson(res, 403, { ok: false });
      return sendJson(res, 200, await electronHost.requestScreenSnapshot(await approval.json()));
    } catch {
      return sendJson(res, 503, { ok: false });
    }
  }
  if (req.method === 'POST' && p === '/ctrl/ask-antigravity') {
    const body = await readJson(req);
    const result = await agyBridge.ask({
      userText: body.text || body.reason || '',
      kind: body.kind === 'review' ? 'review' : 'chat',
      reviewId: body.reviewId || '',
      title: body.title || '',
      url: body.url || ''
    });
    return sendJson(res, 200, result);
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
      `frame-ancestors ${self} http://127.0.0.1:* http://localhost:*`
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
    ws.send(JSON.stringify({ t: 'init', ...session.buildSnapshot() }));

    const isWatcher = role !== 'pet' || (!fromWindow && session.isPetConnected() && session.petIsWindow);
    if (!isWatcher) {
      const old = session.petSocket;
      session.petSocket = ws;
      session.petIsWindow = fromWindow;
      if (old && old !== ws) old.close(4000, 'replaced');

      setTimeout(() => {
        if (session.petSocket === ws && ws.readyState === 1) {
          session.say('哈喽～猫猫跳到你的屏幕底边来陪你啦！', 'wave');
        }
      }, 1500);

      ws.on('message', (raw, isBinary) => {
        if (isBinary) return;
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.t === 'figure') {
            session.lastFigureReport = msg;
            console.log('[maomao-pet] figure report:', JSON.stringify(msg));
          } else if (msg.t === 'touch') {
            session.pushEvent('touch', msg);
            companion.handleTouch(msg.kind);
          } else if (msg.t === 'text') {
            session.pushEvent('typed', { text: msg.text });
            void agyBridge.ask({ userText: msg.text, kind: 'chat' });
          } else if (msg.t === 'prefs' && msg.prefs) {
            Object.assign(session.state.prefs, msg.prefs);
            session.broadcastPrefs();
          } else if (msg.t === 'pos' && typeof msg.x === 'number') {
            session.state.startX = msg.x;
            if (typeof msg.y === 'number') session.state.startY = msg.y;
          }
        } catch {}
      });
      ws.on('close', () => {
        if (session.petSocket === ws) {
          session.petSocket = null;
          session.petIsWindow = false;
        }
      });
      return;
    }

    if (role === 'pet') ws.send(JSON.stringify({ t: 'watching' }));
    session.watchers.add(ws);
    ws.on('close', () => session.watchers.delete(ws));
  });
});

server.listen(PET_PORT, '127.0.0.1', () => {
  console.log(`[maomao-pet] daemon listening on http://127.0.0.1:${PET_PORT}`);
  if (process.argv.includes('--auto-window')) {
    try {
      const info = electronHost.startWindow();
      console.log('[maomao-pet] window started:', JSON.stringify(info));
    } catch (err) {
      console.error('[maomao-pet] failed to start window:', err.message);
    }
  }
  setInterval(() => {
    companion.pollFocusGuard().catch(() => {});
    companion.maybeIdleChat();
  }, 4000);
  companion.pollFocusGuard().catch(() => {});
});
