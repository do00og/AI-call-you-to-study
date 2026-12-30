import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PetSessionManager } from '../src/pet-state.mjs';
import { GuardCompanion, IDLE_CHAT_LINES, cleanSeenTitle } from '../src/guard-companion.mjs';
import { runDeepSeekHarness } from '../src/deepseek-harness.mjs';
import { createWhaleGuardDaemon } from '../src/whale-guard-entry.mjs';
import { renderSkillMarkdown } from '../install.mjs';

test('PetSessionManager 默认加载大肥鱼 harness 外观并正确推送气泡与动作', () => {
  const session = new PetSessionManager({ defaultScheme: 'harness' });
  const sent = [];
  session.petSocket = { readyState: 1, send: (raw) => sent.push(JSON.parse(raw)) };
  session.petIsWindow = true;

  assert.equal(session.say('大肥鱼来陪你复习啦', 'determined'), true);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].t, 'act');
  assert.deepEqual(sent[0].actions, ['determined']);
  assert.equal(sent[1].t, 'say');
  assert.equal(sent[1].beats[0].text, '大肥鱼来陪你复习啦');

  const snap = session.buildSnapshot();
  assert.equal(snap.onDesktop, true);
  assert.equal(snap.skin.figure, 'whale');
  assert.equal(snap.skin.scheme, 'harness');
});

test('GuardCompanion 台词不连续重复且微反应遵守 90 秒冷却', () => {
  const session = new PetSessionManager();
  const messages = [];
  session.petSocket = { readyState: 1, send: (raw) => messages.push(JSON.parse(raw)) };

  const companion = new GuardCompanion({ session, focusGuardUrl: 'http://127.0.0.1:17430' });
  const a = companion.pickLine(IDLE_CHAT_LINES.pet);
  const b = companion.pickLine(IDLE_CHAT_LINES.pet);
  assert.notEqual(a.text, b.text, '连续两次抽取台词不应重复');

  assert.equal(companion.tryMicroReaction('第一条微反应', 'happy'), true);
  assert.equal(companion.tryMicroReaction('冷却内第二条微反应', 'wink'), false);
  assert.equal(cleanSeenTitle('机械制造基础第3章.pdf - Microsoft Edge'), '机械制造基础第3章.pdf');
});

test('runDeepSeekHarness 在未配置 API Key 时优雅返回免 Key 守护提示', async () => {
  const prevKey = process.env.DEEPSEEK_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  try {
    const res = await runDeepSeekHarness({
      config: { deepseek: { apiKey: '' } },
      userMessage: '帮我查一下状态'
    });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'missing_deepseek_api_key');
    assert.match(res.reply, /免 Key 守护模式/);
  } finally {
    if (prevKey !== undefined) process.env.DEEPSEEK_API_KEY = prevKey;
  }
});

test('config.example.json 存在且 renderSkillMarkdown 正确替换安装路径占位符', () => {
  const cfg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname,'../config.example.json'), 'utf8'));
  assert.equal(cfg.focusGuardPort, 17430);
  assert.equal(cfg.petPort, 17435);
  assert.equal(cfg.defaultScheme, 'harness');

  const rendered = renderSkillMarkdown('node "{{WHALE_ROOT}}/src/whale-cli.mjs" status', '/opt/whale');
  assert.ok(!rendered.includes('{{WHALE_ROOT}}'));
  assert.ok(rendered.includes('whale-cli.mjs'));
});

test('createWhaleGuardDaemon 支持单端口闭环启动、开启专注、切换三档监督与报告输出', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-guard-test-'));
  const fakePlatform = {
    pollActivity: async () => ({ processName: 'code.exe', title: '机械制造基础.md', idleSec: 0, pid: 100, hwnd: 200 }),
    getCurrentMusic: async () => '',
    stopProcess: async () => true,
    captureSnapshot: async () => ({ ok: false }),
    dispose: () => {}
  };
  const fakeAdb = { checkStatus: async () => ({ connected: false }) };

  const daemon = createWhaleGuardDaemon({
    dataDir: tmpDir,
    port: 0,
    tickMs: 0,
    platform: fakePlatform,
    adb: fakeAdb
  });
  await daemon.start();
  t.after(async () => {
    daemon.server?.closeAllConnections?.();
    await daemon.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${daemon.port}`;
  const startRes = await fetch(`${base}/ctrl/start-focus`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + daemon.keys.token, 'content-type': 'application/json' },
    body: JSON.stringify({ subject: '机械制造基础', duration_minutes: 50 })
  }).then((r) => r.json());
  assert.equal(startRes.ok, true);
  assert.equal(startRes.subject, '机械制造基础');

  const modeRes = await fetch(`${base}/ctrl/preferences`, {
    method: 'POST',
    headers: { authorization: 'Bearer ' + daemon.keys.token, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'mode', value: 'companion' })
  }).then((r) => r.json());
  assert.equal(modeRes.ok, true);
  assert.equal(modeRes.state.rules.supervision, 'companion');

  const statusRes = await fetch(`${base}/status`, {headers:{authorization: "Bearer " + daemon.keys.token}}).then((r) => r.json());
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.state.focus.active, true);
  assert.equal(statusRes.report.level, 1);
  assert.ok(typeof statusRes.report.summary === 'string' && statusRes.report.summary.length > 0);
});
