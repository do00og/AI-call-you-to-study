import { FocusGuardDaemon } from './server.mjs';
import { resolveDataDir, DAEMON_URL } from '../shared/store.mjs';

async function isAlreadyRunning() {
  try {
    const res = await fetch(`${DAEMON_URL}/health`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  if (await isAlreadyRunning()) {
    console.log(`[maomao-focus-guard] daemon already running at ${DAEMON_URL}`);
    process.exit(0);
  }
  const dataDir = resolveDataDir();
  const daemon = new FocusGuardDaemon(dataDir);
  await daemon.start();
  console.log(`[maomao-focus-guard] daemon listening at ${DAEMON_URL} (dataDir=${dataDir})`);

  const shutdown = async () => {
    await daemon.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[maomao-focus-guard] daemon error:', err);
  process.exit(1);
});
