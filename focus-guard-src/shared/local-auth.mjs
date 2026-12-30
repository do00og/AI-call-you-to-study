import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const runtime = path.resolve(process.env.WHALE_DATA_DIR || path.join(root, 'runtime-data'));
const extensionFile = path.join(root, 'extension', 'local-auth.js');
const random = () => randomBytes(32).toString('hex');
const fileFor = (dir, service, port) => path.join(dir, service + '-' + port + '.token');

export function installExtensionKey() {
  if (readExtensionKey()) return;
  fs.writeFileSync(extensionFile, 'globalThis.whaleKey = "' + random() + '";\n', { flag: 'wx', mode: 0o600 });
}

function readExtensionKey() {
  try {
    return fs.readFileSync(extensionFile, 'utf8').match(/^globalThis\.whaleKey = "([a-f0-9]{64})";\s*$/)?.[1];
  } catch { return undefined; }
}

// Publish only after binding the port. Local clients re-read on each call so restarts rotate keys.
export function publishKey(service, port, dir = runtime) {
  const token = random();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = fileFor(dir, service, port);
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, token, { flag: 'wx', mode: 0o600 });
  fs.renameSync(tmp, file);
  return { token, extension: readExtensionKey() };
}

export function localHeaders(service, port, dir = runtime) {
  const token = fs.readFileSync(fileFor(dir, service, port), 'utf8');
  return { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
}

export function permitted(req, res, keys, port, extensionRoute = false) {
  const { origin, authorization, host } = req.headers;
  if (host !== '127.0.0.1:' + port) return false;
  if (!origin && keys?.token && authorization === 'Bearer ' + keys.token) return true;
  if (!extensionRoute || !keys?.extension) return false;
  if (origin) {
    if (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return false;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') return true;
  }
  return authorization === 'Bearer ' + keys.extension;
}

export function chatBudget() {
  const times = [];
  return (now = Date.now()) => {
    while (times.length && times[0] <= now - 60000) times.shift();
    if (times.length >= 6) return false;
    times.push(now);
    return true;
  };
}
