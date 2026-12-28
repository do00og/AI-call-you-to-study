// Run from the extracted project. Stage and verify both plugins before replacing either.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) throw Error('请安装 Node.js 22.12+，建议使用 Node.js 24 LTS');
const source = path.dirname(fileURLToPath(import.meta.url));
const target = path.resolve(process.argv[2] || path.join(os.homedir(), '.gemini', 'config', 'plugins'));
const names = ['maomao-focus-guard', 'maomao-desktop-pet'];
const run = (cwd, command, args, env = process.env) => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', env });
  if (result.status !== 0) throw result.error || Error('命令失败 ' + args.join(' '));
};
for (const name of names) {
  const rel = path.relative(path.join(source, name), target);
  if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw Error('请将安装目录设在源码插件之外');
}
fs.mkdirSync(target, { recursive: true });
const stage = fs.mkdtempSync(path.join(path.dirname(target), 'maomao-stage-'));
const backup = path.join(stage, 'backup');
const installed = [], saved = [];
console.log('安装位置', target, '\n暂存与备份目录', stage);
for (const name of names) {
  const dir = path.join(stage, name);
  fs.cpSync(path.join(source,name), dir, {
    recursive:true, filter: file => !['node_modules','.git','runtime-data','snapshots','state.json','config.json'].includes(path.basename(file))
  });
  const ci = ['ci', '--no-audit', '--no-fund', '--ignore-scripts'];
  if (process.platform === 'win32') run(dir, 'cmd.exe', ['/d','/c','npm.cmd',...ci]);
  else run(dir, 'npm', ci);
  if (name.endsWith('pet')) {
    const args = ['node_modules/electron/install.js'];
    try { run(dir,process.execPath,args); }
    catch {
      console.log('重试 Electron 镜像，保留包内校验');
      const version = JSON.parse(fs.readFileSync(path.join(dir,'node_modules/electron/package.json'))).version;
      run(dir,process.execPath,args,{ ...process.env, ELECTRON_MIRROR:'https://npmmirror.com/mirrors/electron/', ELECTRON_CUSTOM_DIR:version });
    }
    run(dir,process.execPath,['-e',"require('koffi');require('electron');require('ws')"]);
  } else run(dir,process.execPath,['src/ui/build-ui.mjs']);
  run(dir,process.execPath,['--test','tests/*.test.mjs']);
  run(dir,process.execPath,['--input-type=module','-e',"import '@modelcontextprotocol/sdk/server/index.js'"]);
  run(dir,process.execPath,['--check',name.endsWith('pet')?'src/mcp-server.mjs':'src/mcp/server.mjs']);
}
fs.mkdirSync(backup);
try {
  for (const name of names) {
    const dest = path.join(target,name);
    if (fs.existsSync(dest)) {
      fs.renameSync(dest,path.join(backup,name));
      saved.push(name);
    }
    fs.renameSync(path.join(stage,name),dest);
    installed.push(name);
  }
} catch (err) {
  for (const name of installed.reverse()) fs.renameSync(path.join(target,name),path.join(stage,name));
  for (const name of saved) fs.renameSync(path.join(backup,name),path.join(target,name));
  throw err;
}
console.log('两个插件已安装。请在 Antigravity 启用，重启宿主和旧守护进程。');
if (saved.length) console.log('旧插件备份保留在',backup);
else { fs.rmdirSync(backup); fs.rmdirSync(stage); }
console.log('浏览器扩展请手动加载',path.join(target,names[0],'extension'));
