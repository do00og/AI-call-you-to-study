import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FocusGuardDaemon } from '../../focus-guard-src/daemon/server.mjs';
import { FocusStore } from '../../focus-guard-src/shared/store.mjs';

test('FocusGuardDaemon 单一写入者并发控制请求无 Lost Update', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maomao-daemon-test-'));
  const mockPlatform = {
    pollActivity: async () => ({ processName: 'code.exe', title: 'main.mjs', idleSeconds: 0, runningProcesses: ['code.exe'] }),
    stopProcess: async () => true,
    notifyDesktop: async () => true,
    dispose: () => {}
  };
  const mockAdb = {
    checkStatus: async () => ({ connected: false, deviceId: '', screenOn: false, foregroundPackage: '', foregroundLabel: '', shouldIntervene: false }),
    intervene: async () => ({ acted: false, ok: false })
  };

  const daemon = new FocusGuardDaemon(dir, {
    port: 0, // 自动分配空闲端口
    tickMs: 0, // 测试中手动控制 tick
    flushIntervalMs: 50,
    platform: mockPlatform,
    adb: mockAdb
  });

  try {
    await daemon.start();
    const base = `http://127.0.0.1:${daemon.port}`;

    // 模拟 MCP + 浏览器扩展 + 守护 tick 同时并发写入不同字段
    const post = (route, body) =>
      fetch(`${base}${route}`, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + daemon.keys.token, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      }).then((r) => r.json());

    await Promise.all([
      post('/ctrl/start-focus', { subject: '自选科目', duration_minutes: 45 }),
      post('/ctrl/manage-rules', { action: 'add_whitelist_domain', value: 'docs.ros.org' }),
      post('/ctrl/manage-rules', { action: 'add_whitelist_uploader', value: '3Blue1Brown' }),
      post('/ctrl/toggle-paper-mode', { enabled: true }),
      post('/ext/heartbeat', { url: 'https://docs.ros.org/en/humble/', title: 'ROS 2 Docs' }),
      daemon.tick(Date.now() + 5000)
    ]);

    await daemon.store.flush();
    const statusRes = await fetch(`${base}/status`, {headers:{authorization: "Bearer " + daemon.keys.token}}).then((r) => r.json());
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.state.focus.active, true);
    assert.equal(statusRes.state.focus.subject, '自选科目');
    assert.equal(statusRes.state.focus.paperMode, true);
    assert.ok(statusRes.state.rules.whitelistDomains.includes('docs.ros.org'));
    assert.ok(statusRes.state.rules.whitelistUploaders.includes('3Blue1Brown'));
    assert.equal(statusRes.state.live.browserDomain, 'docs.ros.org');

    // 验证磁盘 state.json 也完整保存了所有并发修改
    const diskState = new FocusStore(dir).read();
    assert.equal(diskState.focus.subject, '自选科目');
    assert.ok(diskState.rules.whitelistDomains.includes('docs.ros.org'));
    assert.ok(diskState.rules.whitelistUploaders.includes('3Blue1Brown'));
  } finally {
    await daemon.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
