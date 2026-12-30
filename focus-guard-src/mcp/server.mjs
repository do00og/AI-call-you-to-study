import { localHeaders, runtime } from '../shared/local-auth.mjs';
import { loadWhaleConfig } from '../../src/whale-guard-entry.mjs';
import { studyReport } from '../shared/report.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import {
  startSession,
  archiveCompletedSession,
  COOLDOWN_SECONDS,
  FocusStore,
  computeMood,
  ensureTodayBucket,
  recordRecentEvent
} from '../shared/store.mjs';
import { hashDomain, normalizeDomain } from '../shared/rules.mjs';
import { pickUnlockChallenge, verifyChallengeAnswers } from '../shared/questions.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const APP_URI = 'ui://focus-guard/app.html';
const DATA_DIR = runtime;
const cfg = loadWhaleConfig();
const guardPort = Number(process.env.WHALE_GUARD_PORT || cfg.focusGuardPort || 17430);
const petPort = Number(process.env.WHALE_PET_PORT || cfg.petPort || 17435);
const DAEMON_URL = 'http://127.0.0.1:' + guardPort;
const fallbackStore = new FocusStore(DATA_DIR);

async function ensureDaemonRunning() {
  try {
    const res = await fetch(`${DAEMON_URL}/health`, { signal: AbortSignal.timeout(800) });
    if (res.ok) return true;
  } catch {}
  try {
    const entry = path.join(PLUGIN_ROOT, 'src', 'whale-guard-entry.mjs');
    const child = spawn(process.execPath, [entry, `--data-dir=${DATA_DIR}`], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore'
    });
    child.unref();
    await new Promise((r) => setTimeout(r, 700));
    const check = await fetch(`${DAEMON_URL}/health`, { signal: AbortSignal.timeout(1200) });
    return check.ok;
  } catch {
    return false;
  }
}

async function fetchDaemonJson(route, options = {}) {
  try {
    const res = await fetch(`${DAEMON_URL}${route}`, {
      method: options.method || 'GET',
      headers: localHeaders('guard', guardPort),
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs || 2500)
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function formatSnapshotFromState(state) {
  const today = ensureTodayBucket(state);
  const now = Date.now();
  const tempPasses = (state.tempPasses || []).filter((p) => p.expiresAt > now);
  const pendingReviews = (state.pendingReviews || []).filter((r) => now - r.requestedAt < 15 * 60_000);
  const remainingSec = state.focus.active && state.focus.endsAt
    ? Math.max(0, Math.ceil((state.focus.endsAt - now) / 1000))
    : 0;
  const unlockRemainingSec = state.unlockFlow.active && state.unlockFlow.readyAt
    ? Math.max(0, Math.ceil((state.unlockFlow.readyAt - now) / 1000))
    : 0;

  return {
    now,
    report: studyReport(state, now),
    dataDir: DATA_DIR,
    daemonUrl: DAEMON_URL,
    extensionPath: path.join(PLUGIN_ROOT, 'extension'),
    autostartScript: path.join(PLUGIN_ROOT, 'scripts', 'install-autostart.ps1'),
    focus: {
      ...state.focus,
      remainingSeconds: remainingSec
    },
    unlockFlow: {
      ...state.unlockFlow,
      remainingSeconds: unlockRemainingSec
    },
    live: {
      ...state.live,
      mood: computeMood(state)
    },
    rules: {
      subjects: state.rules.subjects || [],
      supervision: state.rules.supervision || 'normal',
      snapshotsEnabled: state.rules.snapshotsEnabled === true,
      snapshotsPaused: state.rules.snapshotsPaused === true,
      snapshotExcludedApps: state.rules.snapshotExcludedApps || [],
      gameProcesses: state.rules.gameProcesses,
      whitelistDomains: state.rules.whitelistDomains,
      blacklistDomains: state.rules.blacklistDomains,
      whitelistUploaders: state.rules.whitelistUploaders,
      customNsfwCount: state.rules.customNsfwHashes.length,
      bilibiliPurifyEnabled: state.rules.bilibiliPurifyEnabled,
      nsfw24hShieldEnabled: state.rules.nsfw24hShieldEnabled,
      idleCheckMinutes: state.rules.idleCheckMinutes,
      adbInterventionEnabled: state.rules.adbInterventionEnabled
    },
    pendingReviews,
    tempPasses,
    today
  };
}

/**
 * 优先从单一写入者守护进程读取内存最新状态；仅守护离线时回退读盘
 */
async function readSnapshot() {
  const remote = await fetchDaemonJson('/status');
  if (remote?.ok && remote.state) {
    return formatSnapshotFromState(remote.state);
  }
  return formatSnapshotFromState(fallbackStore.read());
}

function summarizeSnapshot(snap) {
  const fMin = Math.round((snap.today.focusSeconds || 0) / 60);
  const dMin = Math.round((snap.today.distractionSeconds || 0) / 60);
  const lines = [
    `状态：${snap.focus.active ? `专注中「${snap.focus.subject}」，剩余 ${Math.ceil(snap.focus.remainingSeconds / 60)} 分钟${snap.focus.paperMode ? '（纸笔模式）' : ''}` : '日常常驻守护（24h 护盾开启）'} | 学习状态：${snap.live.activityStateLabel || '待命中'}${snap.live.currentMusic ? ` | 正在听「${snap.live.currentMusic}」` : ''}`,
    `今日统计：专注 ${fMin} 分钟（完成 ${snap.today.completedSessions} 轮）| 分心/游戏 ${dMin} 分钟 | 24h 护盾拦截 ${snap.today.shieldBlockedCount} 次（脱敏）| 逃逸事件 ${snap.today.escapeEvents.length} 次`,
    `实时监控：电脑前台「${snap.live.pcProcessName || '未知'} / ${snap.live.pcWindowTitle || '无'}」| 扩展 ${snap.live.extensionConnected ? '在线' : '离线'} | 安卓手机 ADB ${snap.live.adbConnected ? `在线(${snap.live.adbScreenOn ? `亮屏: ${snap.live.adbForegroundLabel || '桌面'}` : '息屏'})` : '未插线'}`
  ];
  if (snap.pendingReviews.length > 0) {
    lines.push(`待审灰区请求（${snap.pendingReviews.length} 条）：` + snap.pendingReviews.map((r) => `[${r.id}] ${r.title} (${r.zone || r.kind})`).join('；'));
  }
  const formatTop = (entries) =>
    entries
      .filter(([, sec]) => sec >= 20)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([label, sec]) => `${label} ${Math.max(1, Math.round(sec / 60))}分钟`)
      .join('、');

  if (snap.focus.active && snap.focus.sessionActivities) {
    const curFootprint = formatTop(Object.entries(snap.focus.sessionActivities));
    if (curFootprint) lines.push(`本轮专注足迹：${curFootprint}`);
  } else if (Array.isArray(snap.today.sessionHistory) && snap.today.sessionHistory.length > 0) {
    const lastSess = snap.today.sessionHistory[snap.today.sessionHistory.length - 1];
    const lastTop = (lastSess.topActivities || [])
      .slice(0, 5)
      .map((a) => `${a.label} ${Math.max(1, Math.round(a.seconds / 60))}分钟`)
      .join('、');
    if (lastTop) {
      lines.push(`上一轮「${lastSess.subject}」(${lastSess.startedTime}~${lastSess.endedTime}) 足迹：${lastTop}`);
    }
  }
  if (snap.today.activitySummary) {
    const todayTop = formatTop(Object.entries(snap.today.activitySummary));
    if (todayTop) lines.push(`今日主要足迹：${todayTop}`);
  }
  if (snap.today.phoneSummary) {
    const phoneTop = formatTop(Object.entries(snap.today.phoneSummary));
    if (phoneTop) lines.push(`今日手机足迹：${phoneTop}`);
  }
  if (Array.isArray(snap.today.snapshots) && snap.today.snapshots.length > 0) {
    const latest = snap.today.snapshots[snap.today.snapshots.length - 1];
    lines.push(`本地视觉快照：今日已存 ${snap.today.snapshots.length} 张（最新 ${latest.time} · ${latest.label}）`);
  }
  return lines.join('\n');
}

const PANE_META = {
  ui: { resourceUri: APP_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: '猫猫专注守护', hideFloatingComposer: true },
      { type: 'global', title: '猫猫专注守护' }
    ]
  }
};

const APP_AND_MODEL_META = { ui: { visibility: ['model', 'app'] } };
const APP_ONLY_META = { ui: { visibility: ['app'] } };

const TOOLS = [
  {
    name: 'get_study_report',
    description: '读取今日及近 28 天学习摘要，供猫猫复盘并建议下一轮专注与休息时长。仅返回汇总指标。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'app_preferences',
    description: '从守护面板调整监督、截图或使用学习奖励。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['subject-save', 'subject-rename', 'subject-delete', 'mode', 'capture', 'exclude', 'clear', 'retry', 'reward'] },
      value: { type: 'string', maxLength: 2000 },
      extra: { type: 'string', maxLength: 1000 }
    }, required: ['action', 'value'], additionalProperties: false },
    _meta: APP_ONLY_META
  },
  {
    name: 'open_focus_guard',
    description: '打开「猫猫专注守护」侧栏实时监控工作台，显示专注倒计时、电脑与安卓手机状态、待审灰区请求与今日统计。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: PANE_META
  },
  {
    name: 'get_focus_status',
    description: '查询猫猫专注守护当前状态、今日专注统计、实时窗口/手机 ADB 状态、待审队列、脱敏护盾计数与逃逸记录。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'start_focus',
    description: '开启一轮学习或工作专注模式，激活 B 站源头净化、灰区待审队列、游戏进程与安卓手机分级干预。',
    inputSchema: {
      type: 'object',
      properties: {
        subject: { type: 'string', description: '用户自定义的科目或任务名称' },
        duration_minutes: { type: 'number', description: '专注时长（分钟），默认 50，范围 10~240' },
        goal_note: { type: 'string', description: '本轮具体小目标，例如：刷完第 2 章习题' },
        paper_mode: { type: 'boolean', description: '是否开启纸笔模式（桌上看书算题时暂停电脑空闲点名误报）' },
        phone_isolated: { type: 'boolean', description: '是否已确认手机远离桌面或通过 USB 插线连接电脑' }
      },
      required: ['subject']
    },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'toggle_paper_mode',
    description: '切换「纸笔做题模式」（开启后看纸质教材或做纸质题不会触发 5 分钟无操作点名误报）。',
    inputSchema: {
      type: 'object',
      properties: { enabled: { type: 'boolean' } },
      required: ['enabled']
    },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'get_pending_reviews',
    description: '查看浏览器扩展拦截并送入待审队列的 B 站视频或灰区网页详情（含标题、分区、UP 主、标签、简介），供猫猫亲自审理。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'review_pending_request',
    description: '由主猫猫亲自批复一条灰区待审请求：批准签发限时放行条（可选将教学 UP 主或域名加入学习白名单），或驳回该请求。',
    inputSchema: {
      type: 'object',
      properties: {
        review_id: { type: 'string', description: '待审请求 ID（可从 get_pending_reviews 获取）' },
        decision: { type: 'string', enum: ['approve', 'reject'], description: 'approve 批准放行 / reject 驳回' },
        allow_minutes: { type: 'number', description: '批准放行的时长（分钟），默认 25，最大 120' },
        add_to_whitelist: { type: 'boolean', description: '是否将该视频 UP 主或该网站域名加入长期学习白名单' },
        maomao_note: { type: 'string', description: '猫猫给用户的简短批复寄语' }
      },
      required: ['review_id', 'decision']
    },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'request_early_exit',
    description: '高摩擦防反悔解锁流程：提前结束专注模式或暂时放宽护盾规则。必须先 begin 开启 3 分钟冷却并领取复习小题与清醒承诺语，冷却满 3 分钟后调用 verify 提交答案或承诺语才可生效。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['begin', 'verify', 'cancel'], description: 'begin 开启3分钟冷却 / verify 校验解锁 / cancel 放弃退出继续专注' },
        purpose: { type: 'string', enum: ['early_exit', 'modify_shield'], description: '解锁目的，默认 early_exit' },
        mode: { type: 'string', enum: ['quiz', 'pledge'], description: 'verify 时选择答题验证(quiz)或手打清醒承诺语(pledge)' },
        answers: { type: 'array', items: { type: 'string' }, description: 'mode=quiz 时的两道题答案' },
        pledge_text: { type: 'string', description: 'mode=pledge 时手打的清醒承诺语' }
      },
      required: ['action']
    },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'manage_rules',
    description: '管理猫猫专注守护规则：增删白名单 UP 主、白名单域名、娱乐黑名单、游戏进程、个人严禁域名（自动 SHA-256 哈希存储不留明文）以及净化/干预开关。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'add_whitelist_uploader',
            'remove_whitelist_uploader',
            'add_whitelist_domain',
            'add_blacklist_domain',
            'add_game_process',
            'add_personal_nsfw_domain',
            'set_bilibili_purify',
            'set_adb_intervention'
          ]
        },
        value: { type: 'string', description: '对应的 UP 主名、域名、进程名（如 game.exe）或布尔字符串 true/false' }
      },
      required: ['action', 'value']
    },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'get_companion_journal',
    description: '获取猫猫全维度陪伴手账：包含今日细粒度操作时间线（切窗/网页/截题/切歌/手机App）、听过的歌单、手机全天候App统计、以及最新本地轻量视觉快照的文件路径（猫猫可用 read_file 查看画面细节）。',
    inputSchema: {
      type: 'object',
      properties: {
        timeline_limit: { type: 'number', description: '返回最近多少条细粒度时间线，默认 30，最大 100' },
        snapshot_limit: { type: 'number', description: '返回最近多少张本地视觉快照元数据与路径，默认 8，最大 30' }
      },
      additionalProperties: false
    },
    _meta: APP_AND_MODEL_META
  },
  {
    name: 'app_poll_state',
    description: 'Internal app polling tool for live UI refresh.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: APP_ONLY_META
  }
];

const server = new Server(
  { name: 'maomao-focus-guard', version: '1.2.0' },
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: '猫猫专注守护工作台',
      mimeType: 'text/html;profile=mcp-app',
      _meta: { ui: { prefersBorder: false } }
    }
  ]
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  if (req.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${req.params.uri}`);
  }
  const htmlPath = process.env.MAOMAO_GUARD_APP_HTML || path.join(PLUGIN_ROOT, 'dist', 'app.html');
  const html = fs.existsSync(htmlPath)
    ? fs.readFileSync(htmlPath, 'utf-8')
    : '<!doctype html><html><body><h3>UI bundle missing. Run npm run build:ui.</h3></body></html>';
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: html
      }
    ]
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;

  if (name === 'get_study_report') {
    const { report } = await readSnapshot();
    return { content: [{ type: 'text', text: report.summary }], structuredContent: report };
  }

  if (name === 'app_preferences') {
    let message, snap;
    if (args.action === 'reward') {
      snap = await readSnapshot();
      const level = snap.report.level;
      const outfit = args.value === 'outfit';
      if ((outfit && level >= 3) || (args.value === 'cheer' && level >= 2)) {
        try {
          const result = await fetch('http://127.0.0.1:' + petPort + '/ctrl/' + (outfit ? 'look' : 'say'), {
            method: 'POST', headers: localHeaders('pet', petPort),
            body: JSON.stringify(outfit ? { figure: 'kitten', scheme: 'starlight' } :
              { text: '一起伸个懒腰，下一轮我还陪你！', action: 'dance' }),
            signal: AbortSignal.timeout(1800)
          }).then(r => r.json());
          if (result.ok && result.delivered !== false) message = outfit ? '已换上星光套装' : '猫猫来给你打气啦';
        } catch {}
        message ||= '请先启动桌面猫猫';
      } else message = '这项奖励还没解锁';
    } else {
      const ready = await ensureDaemonRunning();
      const res = ready && await fetchDaemonJson('/ctrl/preferences', { method: 'POST', body: args });
      if (!res?.ok) return { isError: true, content: [{ type: 'text', text: '未能确认设置，请检查守护进程和当前状态。' }] };
      snap = formatSnapshotFromState(res.state);
      message = res.message;
    }
    return { content: [{ type: 'text', text: message }], structuredContent: { ...snap, message } };
  }

  if (name === 'open_focus_guard') {
    const daemonReady = await ensureDaemonRunning();
    const snap = await readSnapshot();
    return {
      content: [
        {
          type: 'text',
          text: `已打开猫猫专注守护面板（后台守护：${daemonReady ? '运行中 ' + DAEMON_URL : '未就绪'}）。\n${summarizeSnapshot(snap)}`
        }
      ],
      structuredContent: { daemonReady, ...snap }
    };
  }

  if (name === 'get_companion_journal') {
    const daemonReady = await ensureDaemonRunning();
    const snap = await readSnapshot();
    const tlLimit = Math.min(100, Math.max(5, Number(args.timeline_limit) || 30));
    const snapLimit = Math.min(30, Math.max(1, Number(args.snapshot_limit) || 8));
    const timeline = (snap.today.detailedTimeline || []).slice(-tlLimit);
    const snapshots = (snap.today.snapshots || []).slice(-snapLimit);
    const music = (snap.today.musicHistory || []).slice(-20);
    const phoneTop = Object.entries(snap.today.phoneSummary || {})
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([app, seconds]) => ({ app, minutes: Math.max(1, Math.round(seconds / 60)), seconds }));

    const lines = [
      `【猫猫陪伴手账 · ${snap.today.date}】`,
      `当前状态：${snap.live.activityStateLabel || '待命中'}${snap.live.currentMusic ? ` | 正在听「${snap.live.currentMusic}」` : ''}`,
      music.length ? `今日听歌（${music.length} 首）：` + music.map((m) => `${m.time} ${m.track}`).join('；') : '今日听歌：暂无记录',
      phoneTop.length ? `今日手机足迹：` + phoneTop.map((p) => `${p.app} ${p.minutes}分钟`).join('、') : '今日手机足迹：暂无亮屏记录',
      `最近操作时间线（${timeline.length} 条）：`,
      ...timeline.map((t) => `- ${t.time} [${t.kind}] ${t.label}${t.seconds >= 8 ? ` (${t.seconds}s)` : ''}`),
      snapshots.length
        ? `最新本地视觉快照（${snapshots.length} 张，可用 read_file 查看）：\n` +
          snapshots.map((s) => `- ${s.time} (${s.reason}) ${s.label} => ${s.path}`).join('\n')
        : '最新本地视觉快照：暂无'
    ];
    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      structuredContent: {
        daemonReady,
        date: snap.today.date,
        live: snap.live,
        musicHistory: music,
        phoneTop,
        timeline,
        snapshots
      }
    };
  }

  if (name === 'app_poll_state' || name === 'get_focus_status') {
    const daemonReady = await ensureDaemonRunning();
    const snap = await readSnapshot();
    return {
      content: [{ type: 'text', text: summarizeSnapshot(snap) }],
      structuredContent: { daemonReady, ...snap }
    };
  }

  if (name === 'start_focus') {
    const daemonReady = await ensureDaemonRunning();
    const subject = String(args.subject || '自主学习').trim();
    const duration = Math.min(240, Math.max(10, Number(args.duration_minutes) || 50));

    let snap = null;
    if (daemonReady) {
      const res = await fetchDaemonJson('/ctrl/start-focus', { method: 'POST', body: args });
      if (res?.ok && res.state) snap = formatSnapshotFromState(res.state);
    }
    if (!snap) {
      const now = Date.now();
      fallbackStore.update((s) => startSession(s, args, now));
      snap = await readSnapshot();
    }
    return {
      content: [
        {
          type: 'text',
          text: `已开启「${subject}」专注模式（${duration} 分钟）！B 站源头净化、游戏进程与手机联动守护已激活。\n${summarizeSnapshot(snap)}`
        }
      ],
      structuredContent: { daemonReady, ...snap }
    };
  }

  if (name === 'toggle_paper_mode') {
    const daemonReady = await ensureDaemonRunning();
    const enabled = Boolean(args.enabled);
    let snap = null;
    if (daemonReady) {
      const res = await fetchDaemonJson('/ctrl/toggle-paper-mode', { method: 'POST', body: { enabled } });
      if (res?.ok && res.state) snap = formatSnapshotFromState(res.state);
    }
    if (!snap) {
      fallbackStore.update((s) => {
        s.focus.paperMode = enabled;
        recordRecentEvent(s, 'paper_mode', enabled ? '已开启纸笔模式（暂停电脑空闲点名）' : '已关闭纸笔模式');
      });
      snap = await readSnapshot();
    }
    return {
      content: [{ type: 'text', text: enabled ? '已开启纸笔模式，安心看纸质教材算题吧～' : '已关闭纸笔模式，恢复电脑空闲点名守护。' }],
      structuredContent: snap
    };
  }

  if (name === 'get_pending_reviews') {
    await ensureDaemonRunning();
    const snap = await readSnapshot();
    if (snap.pendingReviews.length === 0) {
      return {
        content: [{ type: 'text', text: '当前没有待审的灰区视频或网页请求哦，表现超棒！' }],
        structuredContent: snap
      };
    }
    const text = snap.pendingReviews
      .map(
        (r) =>
          `- ID: ${r.id} | 类型: ${r.kind} | 标题: 《${r.title}》 | 分区/域名: ${r.zone || '-'} | UP主: ${r.uploader || '-'} | 标签: ${(r.tags || []).join(', ') || '-'} | 简介: ${r.description || '-'}`
      )
      .join('\n');
    return {
      content: [{ type: 'text', text: `当前待猫猫审理的灰区请求（共 ${snap.pendingReviews.length} 条）：\n${text}` }],
      structuredContent: snap
    };
  }

  if (name === 'review_pending_request') {
    const daemonReady = await ensureDaemonRunning();
    let feedback = '';
    let snap = null;
    if (daemonReady) {
      const res = await fetchDaemonJson('/ctrl/review', { method: 'POST', body: args });
      if (res && res.state) {
        feedback = res.message || '';
        snap = formatSnapshotFromState(res.state);
      }
    }
    if (!snap) {
      const reviewId = String(args.review_id || '').trim();
      const decision = args.decision === 'approve' ? 'approve' : 'reject';
      const allowMin = Math.min(120, Math.max(5, Number(args.allow_minutes) || 25));
      const addWhitelist = Boolean(args.add_to_whitelist);
      const note = String(args.maomao_note || '').trim().slice(0, 140);
      fallbackStore.update((s) => {
        const idx = s.pendingReviews.findIndex((r) => r.id === reviewId);
        if (idx === -1) {
          feedback = `未找到待审请求 ${reviewId}（可能已过期或已处理）。`;
          return;
        }
        const [item] = s.pendingReviews.splice(idx, 1);
        if (decision === 'approve') {
          s.tempPasses.push({
            targetKey: item.targetKey,
            title: item.title,
            expiresAt: Date.now() + allowMin * 60_000,
            note: note || `猫猫批准放行 ${allowMin} 分钟`
          });
          if (addWhitelist) {
            if (item.kind === 'bilibili' && item.uploader && !s.rules.whitelistUploaders.includes(item.uploader)) {
              s.rules.whitelistUploaders.push(item.uploader);
            } else if (item.kind === 'web' && item.zone && !s.rules.whitelistDomains.includes(item.zone)) {
              s.rules.whitelistDomains.push(item.zone);
            } else if (item.kind === 'phone_app' && item.zone) {
              if (!Array.isArray(s.rules.androidWhitelistApps)) s.rules.androidWhitelistApps = [];
              if (!s.rules.androidWhitelistApps.includes(item.zone)) s.rules.androidWhitelistApps.push(item.zone);
            }
          }
          recordRecentEvent(s, 'review_approved', `猫猫批准放行《${item.title.slice(0, 32)}》${allowMin} 分钟`);
          feedback = `已批准《${item.title}》限时放行 ${allowMin} 分钟${addWhitelist ? '并加入学习白名单' : ''}！刷新浏览器页面即可直接观看。`;
        } else {
          s.focus.strikeLevel = Math.min(3, Math.max(1, s.focus.strikeLevel));
          recordRecentEvent(s, 'review_rejected', `猫猫驳回灰区请求《${item.title.slice(0, 32)}》`);
          feedback = `已驳回《${item.title}》的放行申请。${note || '乖，先把这轮复习做完再看哦～'}`;
        }
      });
      snap = await readSnapshot();
    }

    return {
      content: [{ type: 'text', text: feedback }],
      structuredContent: { feedback, ...snap }
    };
  }

  if (name === 'request_early_exit') {
    const daemonReady = await ensureDaemonRunning();
    let message = '';
    let snap = null;
    if (daemonReady) {
      const res = await fetchDaemonJson('/ctrl/early-exit', { method: 'POST', body: args });
      if (res?.ok && res.state) {
        message = res.message || '';
        snap = formatSnapshotFromState(res.state);
      }
    }
    if (!snap) {
      const action = String(args.action || 'begin');
      const purpose = args.purpose === 'modify_shield' ? 'modify_shield' : 'early_exit';
      const now = Date.now();
      fallbackStore.update((s) => {
        if (action === 'cancel') {
          s.unlockFlow.active = false;
          s.unlockFlow.challenge = null;
          recordRecentEvent(s, 'unlock_cancelled', '顶住了冲动，取消提前退出，继续专注！');
          message = '太棒啦！！顶住了这波冲动，继续加油完成本轮专注吧～';
          return;
        }
        if (action === 'begin') {
          const challenge = pickUnlockChallenge(s.focus.subject);
          s.unlockFlow = {
            active: true,
            purpose,
            startedAt: now,
            readyAt: now + COOLDOWN_SECONDS * 1000,
            challenge,
            cooldownSeconds: COOLDOWN_SECONDS
          };
          recordRecentEvent(s, 'unlock_started', `发起 3 分钟高摩擦冷静冷却（${purpose === 'early_exit' ? '提前结束专注' : '修改护盾规则'}）`);
          message = `已开启 ${COOLDOWN_SECONDS} 秒（3 分钟）冷静冷却期！`;
          return;
        }
        if (action === 'verify' && s.unlockFlow.active && s.unlockFlow.challenge) {
          const left = Math.ceil((s.unlockFlow.readyAt - now) / 1000);
          if (left > 0) {
            message = `冷静冷却还未结束，还剩 ${left} 秒哦！`;
            return;
          }
          const ids = s.unlockFlow.challenge.questions.map((q) => q.id);
          const passed = args.mode === 'pledge'
            ? String(args.pledge_text || '').replace(/\s+/g, '') === s.unlockFlow.challenge.pledge.replace(/\s+/g, '')
            : verifyChallengeAnswers(ids, Array.isArray(args.answers) ? args.answers : []).passed;
          if (passed) {
            const p = s.unlockFlow.purpose;
            s.unlockFlow.active = false;
            s.unlockFlow.challenge = null;
            if (p === 'early_exit') {
              if (s.focus.active) archiveCompletedSession(s, now, false);
              s.focus.active = false;
            }
            else s.rules.nsfw24hShieldEnabled = !s.rules.nsfw24hShieldEnabled;
            message = '校验通过。';
          }
        }
      });
      snap = await readSnapshot();
    }
    return {
      content: [{ type: 'text', text: message }],
      structuredContent: { message, ...snap }
    };
  }

  if (name === 'manage_rules') {
    const daemonReady = await ensureDaemonRunning();
    let msg = '规则已更新。';
    let snap = null;
    if (daemonReady) {
      const res = await fetchDaemonJson('/ctrl/manage-rules', { method: 'POST', body: args });
      if (res?.ok && res.state) {
        msg = res.message || msg;
        snap = formatSnapshotFromState(res.state);
      }
    }
    if (!snap) {
      const action = String(args.action || '');
      const val = String(args.value || '').trim();
      fallbackStore.update((s) => {
        if (action === 'add_whitelist_uploader' && val && !s.rules.whitelistUploaders.includes(val)) {
          s.rules.whitelistUploaders.push(val);
        } else if (action === 'remove_whitelist_uploader' && val) {
          s.rules.whitelistUploaders = s.rules.whitelistUploaders.filter((x) => x !== val);
        } else if (action === 'add_whitelist_domain' && val) {
          const d = normalizeDomain(val);
          if (d && !s.rules.whitelistDomains.includes(d)) s.rules.whitelistDomains.push(d);
        } else if (action === 'add_blacklist_domain' && val) {
          const d = normalizeDomain(val);
          if (d && !s.rules.blacklistDomains.includes(d)) s.rules.blacklistDomains.push(d);
        } else if (action === 'add_game_process' && val) {
          const p = val.toLowerCase().endsWith('.exe') ? val.toLowerCase() : `${val.toLowerCase()}.exe`;
          if (!s.rules.gameProcesses.includes(p)) s.rules.gameProcesses.push(p);
        } else if (action === 'add_personal_nsfw_domain' && val) {
          const h = hashDomain(val);
          if (!s.rules.customNsfwHashes.includes(h)) s.rules.customNsfwHashes.push(h);
        } else if (action === 'set_bilibili_purify') {
          s.rules.bilibiliPurifyEnabled = val !== 'false';
        } else if (action === 'set_adb_intervention') {
          s.rules.adbInterventionEnabled = val !== 'false';
        }
        recordRecentEvent(s, 'rules_updated', msg);
      });
      snap = await readSnapshot();
    }

    return {
      content: [{ type: 'text', text: msg }],
      structuredContent: { message: msg, ...snap }
    };
  }

  throw new Error(`Unknown tool: ${name}`);
});

async function main() {
  ensureDaemonRunning().catch(() => {});
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[maomao-focus-guard mcp] fatal:', err);
  process.exit(1);
});
