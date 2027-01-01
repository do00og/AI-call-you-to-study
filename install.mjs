#!/usr/bin/env node
/**
 * 大肥鱼（DeepSeek Harness）一键安装与环境配置脚本（v1.2.0）
 * - 检查 Node.js 版本（>= 22.12.0）
 * - 按锁文件安装依赖并验证运行环境
 * - 若缺少 config.json，自动从 config.example.json 生成（零 API Key 即可开箱运行）
 * - 将 skill/SKILL.md 自动替换实际项目路径后安装到 ~/.dsh/skills/whale-focus-companion/SKILL.md
 */
import { installExtensionKey } from './focus-guard-src/shared/local-auth.mjs';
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
  if (!Number.isFinite(major) || major < 22 || (major === 22 && Number(process.versions.node.split('.')[1]) < 12)) {
    console.error(`[install] 需要 Node.js >= 22.12，当前版本：v${process.versions.node}`);
    process.exit(1);
  }
  console.log(`[install] Node.js v${process.versions.node} ✓`);
}

function run(program, args, env = process.env) {
  const result = spawnSync(program, args, { cwd: ROOT, stdio: 'inherit', env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('安装检查失败 ' + program + ' (' + result.status + ')');
}

function ensureDependencies() {
  if (!SKIP_NPM) {
    const ci = ['ci', '--ignore-scripts', '--no-audit', '--no-fund'];
    if (process.platform === 'win32') run('cmd.exe', ['/d','/c','npm.cmd',...ci]);
    else run('npm', ci);
    const setup = ['node_modules/electron/install.js'];
    try { run(process.execPath, setup); }
    catch (error) {
      if (process.env.ELECTRON_MIRROR) throw error;
      console.log('Electron 直连失败，改用 npmmirror 镜像并保留包内校验。');
      const version = JSON.parse(fs.readFileSync(path.join(ROOT,'node_modules/electron/package.json'))).version;
      run(process.execPath, setup, { ...process.env, ELECTRON_MIRROR: 'https://npmmirror.com/mirrors/electron/', ELECTRON_CUSTOM_DIR: version });
    }
  }
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT,'package-lock.json')));
  for (const name of ['ws', 'koffi', 'electron']) {
    const dir = path.join(ROOT, 'node_modules', name);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir,'package.json')));
    if (pkg.version !== lock.packages['node_modules/' + name].version) throw Error(name + ' 版本不符，请重新安装');
    if (name === 'electron') {
      const bin = fs.readFileSync(path.join(dir, 'path.txt'), 'utf8').trim();
      const dist = path.join(dir, 'dist');
      if (!fs.statSync(path.join(dist, bin)).isFile() ||
          fs.readFileSync(path.join(dist, 'version'), 'utf8').trim().replace(/^v/, '') !== pkg.version)
        throw Error('Electron 运行文件缺失或版本不符');
    }
  }
  run(process.execPath, ['-e', "require('ws');require('koffi');require('electron')"]);
  run(process.execPath, ['--test', 'tests/focus-guard/*.test.mjs', 'tests/*.test.mjs']);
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

export function installOfflineShield(root = ROOT) {
  fs.copyFileSync(path.join(root, 'data', 'shield-hashes.txt'), path.join(root, 'extension', 'shield-hashes.txt'));
}

export function prepareDshButton(root = ROOT) {
  const bundle = path.join(root, 'dsh-launcher');
  fs.writeFileSync(path.join(bundle, 'location.json'), JSON.stringify({root, node: process.execPath}), 'utf8');
  return bundle;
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
  prepareDshButton();
  console.log(`[install] 已安装 DeepSeek Harness Skill：${targetFile} ✓`);
}

function printNextSteps() {
  const extDir = path.join(ROOT, 'extension');
  console.log('\n🎉 大肥鱼专注守护与桌面宠物（v1.2.0）安装完成！');
  console.log('  1. 在 DSH 的插件页添加一次本地插件，然后点击左侧栏底部的「启动大肥鱼」。');
  console.log('     不使用 DSH 时可直接运行 npm run launch');
  console.log('  2. 在 Edge / Chrome 浏览器加载净化与拦截扩展：');
  console.log(`     打开 chrome://extensions 或 edge://extensions -> 开启「开发者模式」->「加载解压缩的扩展」-> 选择：\n     ${extDir}`);
  console.log('\n常用 CLI 示例：');
  console.log('  npm run cli -- status');
  console.log('  npm run cli -- start "自选科目" 50');
  console.log('  npm run cli -- report');
  console.log('  npm run cli -- mode normal   # 支持 normal / strict / companion');
  if (!SKIP_SKILL) {
    console.log('\n在 DSH 添加本地插件时，复制下面这一行完整路径');
    console.log(path.join(ROOT, 'dsh-launcher'));
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  checkNodeVersion();
  ensureDependencies();
  installExtensionKey();
  installOfflineShield();
  ensureConfig();
  installDshSkill();
  printNextSteps();
}
