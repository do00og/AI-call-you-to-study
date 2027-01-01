import { execFile } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const inject = ['commands'];
const folder = dirname(fileURLToPath(import.meta.url));

function launch() {
  const location = join(folder, 'location.json');
  const { root, node } = existsSync(location)
    ? JSON.parse(readFileSync(location, 'utf8'))
    : { root: dirname(folder), node: 'node' };
  const file = join(root, 'src', 'whale-launch.mjs');
  if (!isAbsolute(root) || !existsSync(file) || (node !== 'node' && !isAbsolute(node))) {
    throw Error('请在大肥鱼所在目录运行 install.cmd，再重新添加此插件。');
  }
  const env = { ...process.env };
  for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'WHALE_DATA_DIR', 'WHALE_PET_PORT', 'WHALE_GUARD_PORT']) delete env[key];
  return new Promise(resolve => {
    execFile(node, [file], { cwd: root, env, windowsHide: true, timeout: 44000 }, (error, stdout, stderr) => {
      if (error) {
        const text = error.code === 'ENOENT' ? '请安装 Node.js，再运行 install.cmd。'
          : error.killed ? '启动超时，请检查桌宠和控制台。'
          : stderr.trim().split(/\r?\n/).at(-1).slice(0,160) || '启动失败，请检查安装目录。';
        resolve({kind:'error',text});
      } else resolve({kind:'success',text:stdout.trim()});
    });
  });
}

export function apply(ctx) {
  let running;
  ctx.commands.register({
    name: 'whale', description: '启动大肥鱼桌宠、守护与控制台',
    handler: ({ rawInput }) => {
      if (rawInput?.trim()) return {kind:'error',text:'直接使用 /whale 即可，无需参数。'};
      running ??= launch().finally(() => { running = undefined; });
      return running;
    }
  });
}
