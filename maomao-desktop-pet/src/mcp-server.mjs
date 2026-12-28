#!/usr/bin/env node
/**
 * Antigravity MCP Server for Maomao Desktop Pet
 * 让 Antigravity 主猫猫直接控制屏幕底边的哈基米猫猫桌宠（零额外 API 费用）
 */
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DAEMON_SCRIPT = path.join(__dirname, 'pet-daemon.mjs');
const PET_PORT = Number(process.env.MAOMAO_PET_PORT || 17425);
const BASE_URL = `http://127.0.0.1:${PET_PORT}`;

async function isDaemonAlive() {
  try {
    const res = await fetch(`${BASE_URL}/ctrl/status`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDaemon(autoWindow = false) {
  if (await isDaemonAlive()) return true;
  const args = [DAEMON_SCRIPT];
  if (autoWindow) args.push('--auto-window');
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await isDaemonAlive()) return true;
  }
  return false;
}

async function callDaemon(endpoint, method = 'GET', body = null) {
  await ensureDaemon(false);
  const opts = {
    method,
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(5000),
  };
  if (body !== null) opts.body = JSON.stringify(body);
  const res = await fetch(`${BASE_URL}${endpoint}`, opts);
  return res.json();
}

const TOOLS = [
  {
    name: 'pet_window_control',
    description: '启动、关闭或查询屏幕底边的哈基米猫猫桌宠透明置顶窗口。',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop', 'status'], description: 'start 启动桌宠窗口 / stop 关闭窗口 / status 查询在线状态' },
      },
      required: ['action'],
    },
  },
  {
    name: 'pet_say',
    description: '让桌面上的猫猫冒气泡说话，并可同时做一个表情或动作。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要显示在桌宠气泡里的台词' },
        action: {
          type: 'string',
          description: '可选动作/表情词，如 happy, wave, wink, love, shy, surprised, angry, sad, sleepy, thinking, pout, worried, determined, excited, jump, hop, spin, nod, shake, bow, dance',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'pet_act',
    description: '让桌面上的猫猫依次做一串表情或动作（不冒气泡）。',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          items: { type: 'string' },
          description: '动作词列表，例如 ["happy", "jump", "spin"]',
        },
      },
      required: ['actions'],
    },
  },
  {
    name: 'pet_move_to',
    description: '让桌面上的猫猫走到或跑到屏幕底边的指定横向位置。',
    inputSchema: {
      type: 'object',
      properties: {
        to: {
          oneOf: [
            { type: 'string', enum: ['left', 'center', 'right', 'cursor'] },
            { type: 'number', minimum: 0, maximum: 1 },
          ],
          description: '目标位置：left / center / right / cursor 或 0~1 的屏幕横向比例',
        },
        run: { type: 'boolean', description: '是否小跑过去（默认 false 走路）' },
      },
      required: ['to'],
    },
  },
  {
    name: 'pet_set_look',
    description: '切换桌面猫猫的形象、配色、缩放大小、透明度或走动频率。',
    inputSchema: {
      type: 'object',
      properties: {
        figure: { type: 'string', enum: ['kitten', 'whale', 'coo'], description: 'kitten 哈基米猫娘 / whale 大肥鱼 / coo' },
        scheme: { type: 'string', description: '哈基米猫娘支持 original(紫蓝原版), gemini, deepseek, claude, chatgpt' },
        scale: { type: 'number', description: '缩放比例 0.5 ~ 2.5，默认 1' },
        fade: { type: 'number', description: '透明度 0 ~ 0.95，0 为完全不透明' },
        roam: { type: 'string', enum: ['off', 'calm', 'normal', 'lively'], description: '平时自主走动频率' },
      },
    },
  },
  {
    name: 'pet_set_status',
    description: '在桌宠头顶显示或清除一个小状态气泡（如正在复习某科、专注守护中等）。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '状态主文案，如「专注守护中」' },
        detail: { type: 'string', description: '副文案，如「微机原理 第1章」' },
        kind: { type: 'string', description: '图标类型：read / search / write / look / alarm / wait' },
        clear: { type: 'boolean', description: '设为 true 时清除头顶状态气泡' },
      },
    },
  },
  {
    name: 'pet_get_events',
    description: '获取用户最近在桌面上戳猫猫、摸头、拎起或通过桌宠打字框发来的互动事件。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

const server = new Server(
  { name: 'maomao-desktop-pet', version: '1.2.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;
  try {
    if (name === 'pet_window_control') {
      if (args.action === 'status') {
        const st = await callDaemon('/ctrl/status');
        return { content: [{ type: 'text', text: JSON.stringify(st, null, 2) }] };
      }
      if (args.action === 'start') {
        await ensureDaemon(true);
        const res = await callDaemon('/ctrl/window', 'POST', { action: 'start' });
        return { content: [{ type: 'text', text: `桌面猫猫窗口已启动：${JSON.stringify(res)}` }] };
      }
      const res = await callDaemon('/ctrl/window', 'POST', { action: 'stop' });
      return { content: [{ type: 'text', text: `桌面猫猫窗口已关闭：${JSON.stringify(res)}` }] };
    }
    if (name === 'pet_say') {
      const res = await callDaemon('/ctrl/say', 'POST', { text: args.text, action: args.action || '' });
      return { content: [{ type: 'text', text: res.delivered ? `桌宠已冒气泡说话：「${args.text}」` : '桌宠窗口当前未连接，请先调用 pet_window_control(start) 启动窗口。' }] };
    }
    if (name === 'pet_act') {
      const res = await callDaemon('/ctrl/act', 'POST', { actions: args.actions || [] });
      return { content: [{ type: 'text', text: res.delivered ? `桌宠已执行动作：${(args.actions || []).join(' → ')}` : '桌宠窗口当前未连接。' }] };
    }
    if (name === 'pet_move_to') {
      const res = await callDaemon('/ctrl/move', 'POST', { to: args.to, run: Boolean(args.run) });
      return { content: [{ type: 'text', text: res.delivered ? `桌宠正在${args.run ? '跑' : '走'}向 ${args.to}。` : '桌宠窗口当前未连接。' }] };
    }
    if (name === 'pet_set_look') {
      const res = await callDaemon('/ctrl/look', 'POST', args);
      return { content: [{ type: 'text', text: `已更新桌宠外观：${JSON.stringify(res)}` }] };
    }
    if (name === 'pet_set_status') {
      const res = await callDaemon('/ctrl/status-bubble', 'POST', args);
      return { content: [{ type: 'text', text: res.delivered ? (args.clear ? '已清除桌宠头顶状态气泡。' : `已更新桌宠头顶状态：${args.text}`) : '桌宠窗口当前未连接。' }] };
    }
    if (name === 'pet_get_events') {
      const res = await callDaemon('/ctrl/events');
      return { content: [{ type: 'text', text: JSON.stringify(res.events || [], null, 2) }] };
    }
    return { isError: true, content: [{ type: 'text', text: `未知工具: ${name}` }] };
  } catch (err) {
    return { isError: true, content: [{ type: 'text', text: `桌宠控制失败: ${err.message}` }] };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
