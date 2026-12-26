#!/usr/bin/env node
/**
 * 大肥鱼专注守护与桌宠统一 CLI（供 DeepSeek Harness Skill 或终端直接调用）
 * 用法：
 *   node src/whale-cli.mjs status
 *   node src/whale-cli.mjs start <科目> [分钟]
 *   node src/whale-cli.mjs pending
 *   node src/whale-cli.mjs approve <review_id> [分钟]
 *   node src/whale-cli.mjs reject <review_id>
 *   node src/whale-cli.mjs say <气泡内容> [动作]
 *   node src/whale-cli.mjs look <harness|deepseek>
 */
const GUARD = `http://127.0.0.1:${process.env.WHALE_GUARD_PORT || 17430}`;
const PET = `http://127.0.0.1:${process.env.WHALE_PET_PORT || 17435}`;
const [cmd, ...rest] = process.argv.slice(2);

async function req(url, method = 'GET', body = null) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(4000)
  });
  return await res.json();
}

async function main() {
  if (!cmd || cmd === 'status') {
    const [g, p] = await Promise.all([
      req(`${GUARD}/status`).catch(() => null),
      req(`${PET}/ctrl/status`).catch(() => null)
    ]);
    console.log(JSON.stringify({ guard: g?.state?.focus || null, live: g?.state?.live || null, pet: p }, null, 2));
    return;
  }
  if (cmd === 'start') {
    const subject = rest[0] || '自主学习';
    const duration_minutes = Number(rest[1]) || 50;
    console.log(JSON.stringify(await req(`${GUARD}/ctrl/start-focus`, 'POST', { subject, duration_minutes }), null, 2));
    return;
  }
  if (cmd === 'pending') {
    const g = await req(`${GUARD}/status`);
    console.log(JSON.stringify(g?.state?.pendingReviews || [], null, 2));
    return;
  }
  if (cmd === 'approve' || cmd === 'reject') {
    const review_id = rest[0] || '';
    const allow_minutes = Number(rest[1]) || 25;
    console.log(JSON.stringify(await req(`${GUARD}/ctrl/review`, 'POST', { review_id, decision: cmd, allow_minutes }), null, 2));
    return;
  }
  if (cmd === 'say') {
    const text = rest[0] || '';
    const action = rest[1] || 'happy';
    console.log(JSON.stringify(await req(`${PET}/ctrl/say`, 'POST', { text, action }), null, 2));
    return;
  }
  if (cmd === 'look') {
    const scheme = rest[0] || 'harness';
    console.log(JSON.stringify(await req(`${PET}/ctrl/look`, 'POST', { scheme }), null, 2));
    return;
  }
  console.error('未知命令:', cmd);
  process.exit(1);
}

main().catch((err) => {
  console.error('执行失败:', err.message);
  process.exit(1);
});
