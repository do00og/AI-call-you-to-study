#!/usr/bin/env node
/**
 * 大肥鱼专注守护独立后台进程（默认端口 17430，与猫猫 17420 完全隔离）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FocusGuardDaemon } from '../focus-guard-src/daemon/server.mjs';
import { ensureTodayBucket, recordRecentEvent } from '../focus-guard-src/shared/store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'runtime-data');

function loadConfig() {
  const cfgPath = path.join(ROOT, 'config.json');
  const fallbackPath = path.join(ROOT, 'config.example.json');
  try {
    return JSON.parse(fs.readFileSync(fs.existsSync(cfgPath) ? cfgPath : fallbackPath, 'utf8'));
  } catch {
    return { focusGuardPort: 17430, petPort: 17435 };
  }
}

const cfg = loadConfig();
const PORT = Number(process.env.WHALE_GUARD_PORT || cfg.focusGuardPort || 17430);
const PET_PORT = Number(process.env.WHALE_PET_PORT || cfg.petPort || 17435);

class WhaleFocusGuardDaemon extends FocusGuardDaemon {
  async start() {
    // 覆盖快照请求目标端口为大肥鱼桌宠端口
    if (this.platform && typeof this.platform.captureSnapshot === 'function') {
      this.platform.captureSnapshot = async (outPath) => {
        const clean = String(outPath || '').trim();
        if (!clean) return { ok: false, error: 'empty_path' };
        try {
          const res = await fetch(`http://127.0.0.1:${PET_PORT}/ctrl/snapshot`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ outPath: clean }),
            signal: AbortSignal.timeout(4500)
          });
          if (!res.ok) return { ok: false, error: `http_${res.status}` };
          return await res.json();
        } catch (err) {
          return { ok: false, error: err?.message || 'pet_offline' };
        }
      };
    }

    const http = await import('node:http');
    this.server = http.default.createServer((req, res) => this.handleWhaleHttp(req, res));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(PORT, '127.0.0.1', () => {
        this.server.off('error', reject);
        resolve();
      });
    });

    this.store.update((s) => {
      s.daemon.pid = process.pid;
      s.daemon.startedAt = Date.now();
      s.daemon.lastTickAt = Date.now();
      s.daemon.platform = process.platform;
    });

    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 4000);
    await this.tick().catch(() => {});
    console.log(`[whale-guard] listening on http://127.0.0.1:${PORT} (data: ${DATA_DIR})`);
    return this;
  }

  async handleWhaleHttp(req, res) {
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const route = urlObj.pathname;
    if (req.method === 'POST' && route === '/ctrl/start-focus') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch {}
        const subject = String(body.subject || '自主学习').trim();
        const duration = Math.min(240, Math.max(10, Number(body.duration_minutes) || 50));
        const now = Date.now();
        this.store.update((s) => {
          s.focus.active = true;
          s.focus.subject = subject;
          s.focus.goalNote = String(body.goal_note || '').trim().slice(0, 120);
          s.focus.durationMinutes = duration;
          s.focus.startedAt = now;
          s.focus.endsAt = now + duration * 60_000;
          s.focus.paperMode = Boolean(body.paper_mode);
          s.focus.phoneIsolated = Boolean(body.phone_isolated);
          s.focus.strikeLevel = 0;
          s.focus.distractionCountInSession = 0;
          s.focus.sessionActivities = {};
          s.focus.sessionTimeline = [];
          recordRecentEvent(s, 'session_start', `大肥鱼开启专注「${subject}」${duration} 分钟`);
        });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, subject, duration }));
      });
      return;
    }

    if (req.method === 'POST' && route === '/ctrl/review') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch {}
        const reviewId = String(body.review_id || '').trim();
        const decision = body.decision === 'approve' ? 'approve' : 'reject';
        const mins = Math.min(120, Math.max(5, Number(body.allow_minutes) || 25));
        let msg = '';
        this.store.update((s) => {
          const idx = s.pendingReviews.findIndex((r) => r.id === reviewId);
          if (idx === -1) {
            msg = '未找到该待审记录或已过期。';
            return;
          }
          const item = s.pendingReviews[idx];
          s.pendingReviews.splice(idx, 1);
          if (decision === 'approve') {
            s.tempPasses.push({
              targetKey: item.targetKey,
              title: item.title,
              expiresAt: Date.now() + mins * 60_000
            });
            msg = `大肥鱼已批准《${item.title}》限时放行 ${mins} 分钟！`;
            recordRecentEvent(s, 'review_approved', msg);
          } else {
            msg = `大肥鱼已驳回《${item.title}》的放行申请。`;
            recordRecentEvent(s, 'review_rejected', msg);
          }
        });
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, message: msg }));
      });
      return;
    }

    return this.handleHttp(req, res);
  }
}

const daemon = new WhaleFocusGuardDaemon(DATA_DIR);
daemon.start().catch((err) => {
  console.error('[whale-guard] failed:', err);
  process.exit(1);
});
