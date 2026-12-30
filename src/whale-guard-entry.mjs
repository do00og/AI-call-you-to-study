#!/usr/bin/env node
/**
 * 大肥鱼专注守护独立后台进程（v1.2.0）
 * - 直接复用 FocusGuardDaemon v1.2.0 单一写入者、异步原子落盘、三档监督、学习报告与白噪音放行引擎
 * - 默认端口 17430（桌宠端口 17435），与猫猫版 (17420 / 17425) 零冲突
 * - 截图采用一次性认领 (/ctrl/claim-snapshot) + 单窗口 IPC 通道，仅守护进程落盘
 */
import { localHeaders, runtime } from '../focus-guard-src/shared/local-auth.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FocusGuardDaemon } from '../focus-guard-src/daemon/server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = runtime;

export function loadWhaleConfig(rootDir = ROOT) {
  const cfgPath = path.join(rootDir, 'config.json');
  const fallbackPath = path.join(rootDir, 'config.example.json');
  try {
    const target = fs.existsSync(cfgPath) ? cfgPath : fallbackPath;
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch {
    return {
      petName: '大肥鱼',
      defaultScheme: 'harness',
      focusGuardPort: 17430,
      petPort: 17435
    };
  }
}

export function createWhaleGuardDaemon({ dataDir = DATA_DIR, port, petPort, ...rest } = {}) {
  const cfg = loadWhaleConfig();
  const guardPort = Number(port ?? process.env.WHALE_GUARD_PORT ?? cfg.focusGuardPort ?? 17430);
  const targetPetPort = Number(petPort ?? process.env.WHALE_PET_PORT ?? cfg.petPort ?? 17435);

  const daemon = new FocusGuardDaemon(dataDir, { port: guardPort, ...rest });

  if (daemon.platform && typeof daemon.platform.captureSnapshot === 'function') {
    daemon.platform.captureSnapshot = async (id) => {
      const cleanId = String(id || '').trim();
      if (!cleanId) return { ok: false, error: 'empty_snapshot_id' };
      try {
        const res = await fetch(`http://127.0.0.1:${targetPetPort}/ctrl/snapshot`, {
          method: 'POST',
          headers: localHeaders('pet', targetPetPort, dataDir),
          body: JSON.stringify({ id: cleanId }),
          signal: AbortSignal.timeout(4500)
        });
        if (!res.ok) return { ok: false, error: `http_${res.status}` };
        return await res.json();
      } catch (err) {
        return { ok: false, error: err?.message || 'pet_offline' };
      }
    };
  }

  return daemon;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const daemon = createWhaleGuardDaemon();
  const shutdown = async () => {
    try {
      await daemon.stop();
    } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  daemon.start().then(() => {
    console.log(`[whale-guard] listening on http://127.0.0.1:${daemon.port} (data: ${DATA_DIR})`);
  }).catch((err) => {
    console.error('[whale-guard] failed:', err);
    process.exit(1);
  });
}
