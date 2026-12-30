#!/usr/bin/env node
/**
 * 大肥鱼（DeepSeek Harness）一键安装与环境配置脚本（v1.2.0）
 * - 检查 Node.js 版本（>= 20）
 * - 自动安装 npm 依赖（如尚未安装）
 * - 若缺少 config.json，自动从 config.example.json 生成（零 API Key 即可开箱运行）
 * - 将 skill/SKILL.md 自动替换实际项目路径后安装到 ~/.dsh/skills/whale-focus-companion/SKILL.md
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const args = new Set(process.argv.slice(2));
const SKIP_NPM = args.has('--skip-npm');
const SKIP_SKILL = args.has('--skip-skill');

function checkNodeVersion() {
  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isFinite(major) || major < 20) {
    console.error(`[install] 需要 Node.js >= 20，当前版本：v${process.versions.node}`);
    process.exit(1);
  }
  console.log(`[install] Node.js v${process.versions.node} ✓`);
}

function ensureDependencies() {
  if (SKIP_NPM) {
    console.log('[install] 已跳过 npm install (--skip-npm)');
    return;
  }
  const hasWs = fs.existsSync(path.join(ROOT, 'node_modules', 'ws'));
  const hasElectron = fs.existsSync(path.join(ROOT, 'node_modules', 'electron'));
  if (hasWs && hasElectron) {
    console.log('[install] node_modules 依赖已就绪 ✓');
    return;
  }
  console.log('[install] 正在安装 npm 依赖（首次安装 Electron 可能需要 1~2 分钟）...');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['install'], { cwd: ROOT, stdio: 'inherit' });
  if (res.status !== 0) {
    console.error('[install] npm install 失败，请检查网络连接或手动运行 npm install。');
    process.exit(res.status || 1);
  }
  console.log('[install] npm 依赖安装完成 ✓');
}

function ensureConfig() {
  const cfgPath = path.join(ROOT, 'config.json');
  const examplePath = path.join(ROOT, 'config.example.json');
  if (fs.existsSync(cfgPath)) {
    console.log(`[install] 保留已有配置：${cfgPath} ✓`);
    return;
  }
  if (!fs.existsSync(examplePath)) {
    console.error('[install] 未找到 config.example.json');
    process.exit(1);
  }
  fs.copyFileSync(examplePath, cfgPath);
  console.log(`[install] 已生成默认配置：${cfgPath}（免 API Key 即可运行；如需双击大肥鱼直聊，可填入 deepseek.apiKey）✓`);
}

export function renderSkillMarkdown(template, rootDir) {
  const normalized = path.resolve(rootDir);
  return String(template || '').replace(/\{\{WHALE_ROOT\}\}/g, normalized);
}

function installDshSkill() {
  if (SKIP_SKILL) {
    console.log('[install] 已跳过 DSH Skill 安装 (--skip-skill)');
    return;
  }
  const templatePath = path.join(ROOT, 'skill', 'SKILL.md');
  if (!fs.existsSync(templatePath)) {
    console.warn('[install] 未找到 skill/SKILL.md，跳过 Skill 安装');
    return;
  }
  const targetDir = path.join(os.homedir(), '.dsh', 'skills', 'whale-focus-companion');
  const targetFile = path.join(targetDir, 'SKILL.md');
  fs.mkdirSync(targetDir, { recursive: true });
  const rendered = renderSkillMarkdown(fs.readFileSync(templatePath, 'utf8'), ROOT);
  fs.writeFileSync(targetFile, rendered, 'utf8');
  console.log(`[install] 已安装 DeepSeek Harness Skill：${targetFile} ✓`);
}

function printNextSteps() {
  const extDir = path.join(ROOT, 'extension');
  console.log('\n🎉 大肥鱼专注守护与桌面宠物（v1.2.0）安装完成！');
  console.log('接下来只需 2 步即可起飞：');
  console.log('  1. 启动大肥鱼桌宠 + 专注守护引擎：');
  console.log('     npm start');
  console.log('  2. 在 Edge / Chrome 浏览器加载净化与拦截扩展：');
  console.log(`     打开 chrome://extensions 或 edge://extensions -> 开启「开发者模式」->「加载解压缩的扩展」-> 选择：\n     ${extDir}`);
  console.log('\n常用 CLI 示例：');
  console.log('  npm run cli -- status');
  console.log('  npm run cli -- start "机械制造基础" 50');
  console.log('  npm run cli -- report');
  console.log('  npm run cli -- mode normal   # 支持 normal / strict / companion');
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  checkNodeVersion();
  ensureDependencies();
  ensureConfig();
  installDshSkill();
  printNextSteps();
}
