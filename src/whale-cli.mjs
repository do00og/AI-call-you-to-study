#!/usr/bin/env node
/**
 * 大肥鱼专注守护与桌宠统一 CLI（v1.2.0，供 DeepSeek Harness Skill 或终端直接调用）
 * 用法：
 *   node src/whale-cli.mjs subjects [list|save|rename|delete] [科目] [关键词或新名称]
 *   node src/whale-cli.mjs status [--brief]
 *   node src/whale-cli.mjs report
 *   node src/whale-cli.mjs start <科目> [分钟 | --free] [--paper]
 *   node src/whale-cli.mjs finish
 *   node src/whale-cli.mjs paper <on|off>
 *   node src/whale-cli.mjs mode <normal|strict|companion>
 *   node src/whale-cli.mjs pending
 *   node src/whale-cli.mjs approve <review_id> [分钟] [--whitelist]
 *   node src/whale-cli.mjs reject <review_id> [寄语]
 *   node src/whale-cli.mjs rules <action> <value>
 *   node src/whale-cli.mjs say <气泡内容> [动作]
 *   node src/whale-cli.mjs act <动作1> [动作2...]
 *   node src/whale-cli.mjs move <left|center|right> [--run]
 *   node src/whale-cli.mjs look <harness|deepseek|maid|cape|crew|...>
 */
import { localHeaders } from '../focus-guard-src/shared/local-auth.mjs';
import { loadWhaleConfig } from './whale-guard-entry.mjs';

const cfg = loadWhaleConfig();
const GUARD = `http://127.0.0.1:${Number(process.env.WHALE_GUARD_PORT || cfg.focusGuardPort || 17430)}`;
const PET = `http://127.0.0.1:${Number(process.env.WHALE_PET_PORT || cfg.petPort || 17435)}`;
const [cmd, ...rest] = process.argv.slice(2);

async function req(url, method = 'GET', body = null) {
  const res = await fetch(url, {
    method,
    headers: localHeaders(url.startsWith(GUARD + '/') ? 'guard' : 'pet', new URL(url).port),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) {
    const error = Error((await res.json().catch(() => null))?.error || '请求失败 HTTP ' + res.status);
    error.status = res.status;
    throw error;
  }
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: res.ok, status: res.status, raw: text };
  }
}

async function main() {
  if (!cmd || cmd === 'status') {
    if (rest.includes('--brief')) {
      const check = async (url) => {
        try { return await req(url); }
        catch (e) {
          const reason = e.status === 403 ? 'not_authorized' : e.code === 'ENOENT' ? 'not_started_or_wrong_directory' : 'unreachable';
          return { ok: false, reason };
        }
      };
      const [guard, pet] = await Promise.all([check(GUARD + '/status'), check(PET + '/ctrl/status')]);
      console.log(JSON.stringify({
        guard: guard.ok ? 'online' : guard.reason,
        petService: pet.ok ? 'online' : pet.reason,
        petWindow: pet.ok ? Boolean(pet.petConnected && pet.petInWindow) : null,
        focusActive: guard.ok ? Boolean(guard.state.focus.active) : null,
        ...(guard.ok && guard.state.focus.active && guard.state.focus.openEnded ? { openEnded: true } : {}),
        extensionConnected: guard.ok ? Boolean(guard.state.live.extensionConnected) : null,
      }));
      return;
    }
    const [g, p] = await Promise.all([
      req(`${GUARD}/status`).catch(() => null),
      req(`${PET}/ctrl/status`).catch(() => null)
    ]);
    console.log(JSON.stringify({
      guardOnline: Boolean(g?.ok),
      focus: g?.state?.focus || null,
      supervision: g?.state?.rules?.supervision || 'normal',
      live: g?.state?.live || null,
      pendingCount: (g?.state?.pendingReviews || []).length,
      report: g?.report ? { level: g.report.level, xp: g.report.xp, minutes: g.report.minutes, rest: g.report.rest } : null,
      pet: p
    }, null, 2));
    return;
  }

  if (cmd === 'snapshots') {
    const [action, ...values] = rest;
    const body = ['on','off','pause'].includes(action) ? { action:'capture', value:action } :
      action === 'exclude' ? { action, value:values.join(' ') } :
      action === 'retry' || (action === 'clear' && values[0] === '--confirm') ? { action, value:'confirm' } : null;
    if (!body) throw Error('snapshots on | off | pause | exclude <apps> | clear --confirm | retry');
    const result = await req(GUARD + '/ctrl/preferences', 'POST', body);
    console.log(result.message);
    return;
  }

  if (cmd === 'subjects') {
    const [op = 'list', value, ...args] = rest;
    if (!['list', 'save', 'rename', 'delete'].includes(op)) throw Error('用法：subjects list | save | rename | delete');
    const result = op === 'list' ? await req(GUARD + '/status') :
      await req(GUARD + '/ctrl/preferences', 'POST', {
        action: 'subject-' + op, value, extra: args.length ? args.join(' ') : undefined
      });
    console.log(JSON.stringify(result.state.rules.subjects, null, 2));
    return;
  }

  if (cmd === 'report') {
    const g = await req(`${GUARD}/status`);
    console.log(JSON.stringify(g?.report || { ok: false, error: 'guard_offline' }, null, 2));
    return;
  }

  if (cmd === 'start') {
    const paper_mode = rest.includes('--paper');
    const open_ended = rest.includes('--free');
    const args = rest.filter((a) => a !== '--paper' && a !== '--free');
    if (open_ended && args[1]) throw Error('自由专注无需指定分钟数。');
    const subject = args[0] || '自主学习';
    const timing = open_ended ? { open_ended } : { duration_minutes: Number(args[1]) || 50 };
    const result = await req(GUARD + '/ctrl/start-focus', 'POST', { subject, ...timing, paper_mode });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (cmd === 'finish') {
    const { state } = await req(GUARD + '/status');
    console.log(JSON.stringify(await req(GUARD + '/ctrl/finish-focus', 'POST', { started_at: state.focus.startedAt })));
    return;
  }

  if (cmd === 'paper') {
    const enabled = ['on', 'true', '1'].includes(String(rest[0] || 'on').toLowerCase());
    console.log(JSON.stringify(await req(`${GUARD}/ctrl/toggle-paper-mode`, 'POST', { enabled }), null, 2));
    return;
  }

  if (cmd === 'mode') {
    const value = String(rest[0] || 'normal').toLowerCase();
    if (!['normal', 'strict', 'companion'].includes(value)) {
      console.error('监督模式仅支持：normal / strict / companion');
      process.exit(1);
    }
    console.log(JSON.stringify(await req(`${GUARD}/ctrl/preferences`, 'POST', { action: 'mode', value }), null, 2));
    return;
  }

  if (cmd === 'pending') {
    const g = await req(`${GUARD}/status`);
    console.log(JSON.stringify(g?.state?.pendingReviews || [], null, 2));
    return;
  }

  if (cmd === 'approve' || cmd === 'reject') {
    const add_to_whitelist = rest.includes('--whitelist');
    const args = rest.filter((a) => a !== '--whitelist');
    const review_id = args[0] || '';
    const allow_minutes = cmd === 'approve' ? (Number(args[1]) || 25) : 25;
    const maomao_note = cmd === 'reject' ? (args[1] || '') : '';
    console.log(JSON.stringify(
      await req(`${GUARD}/ctrl/review`, 'POST', {
        review_id,
        decision: cmd,
        allow_minutes,
        add_to_whitelist,
        maomao_note
      }),
      null,
      2
    ));
    return;
  }

  if (cmd === 'rules') {
    const action = rest[0] || '';
    const value = rest.slice(1).join(' ');
    if (!action || !value) {
      console.error('用法：node src/whale-cli.mjs rules <action> <value>');
      process.exit(1);
    }
    console.log(JSON.stringify(await req(`${GUARD}/ctrl/manage-rules`, 'POST', { action, value }), null, 2));
    return;
  }

  if (cmd === 'say') {
    const text = rest[0] || '';
    const action = rest[1] || 'happy';
    console.log(JSON.stringify(await req(`${PET}/ctrl/say`, 'POST', { text, action }), null, 2));
    return;
  }

  if (cmd === 'act') {
    const actions = rest.length ? rest : ['happy'];
    console.log(JSON.stringify(await req(`${PET}/ctrl/act`, 'POST', { actions }), null, 2));
    return;
  }

  if (cmd === 'move') {
    const run = rest.includes('--run');
    const to = rest.find((a) => a !== '--run') || 'center';
    console.log(JSON.stringify(await req(`${PET}/ctrl/move`, 'POST', { to, run }), null, 2));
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
