import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { localHeaders } from '../focus-guard-src/shared/local-auth.mjs';
import { loadWhaleConfig } from './whale-guard-entry.mjs';

const root = resolve(import.meta.dirname, '..');
const config = loadWhaleConfig();
const ports = {
  guard: Number(process.env.WHALE_GUARD_PORT || config.focusGuardPort || 17430),
  pet: Number(process.env.WHALE_PET_PORT || config.petPort || 17435),
};
const labels = { guard:'守护', pet:'桌宠' };

async function probe(service, ensureWindow = false) {
  const port = ports[service];
  const endpoint = ensureWindow ? '/ctrl/window' : service === 'pet' ? '/ctrl/status' : '/health';
  const url = 'http://127.0.0.1:' + port;
  try {
    // Check for a listener before using the per-installation local client.
    await new Promise((done, fail) => {
      const socket = connect(port, '127.0.0.1');
      socket.setTimeout(1200, () => socket.destroy(Error('timeout')));
      socket.once('error', fail);
      socket.once('connect', () => { socket.destroy(); done(); });
    });
    const res = await fetch(url + endpoint, {
      headers: service === 'guard' ? {} : localHeaders(service, port), redirect:'error', signal:AbortSignal.timeout(2000),
      ...(ensureWindow ? {method:'POST',body:JSON.stringify({action:'ensure'})} : {})
    });
    const data = await res.json();
    if (!res.ok || !data.ok || (!ensureWindow && data.port !== port)) throw Error();
    if (service === 'guard') {
      const check = await fetch(url+'/ctrl/ready', {headers:localHeaders(service,port),redirect:'error',signal:AbortSignal.timeout(2000)});
      // Older guards expose only /status as an authenticated read.
      const verified = check.status === 404 ? await fetch(url+'/status',{headers:localHeaders(service,port),redirect:'error',signal:AbortSignal.timeout(2000)}) : check;
      if (!verified.ok || !(await verified.json()).ok) throw Error();
    }
    return data;
  } catch (error) {
    if (error.code === 'ECONNREFUSED' || error.cause?.code === 'ECONNREFUSED') return null;
    throw Error(labels[service]+'端口 '+port+' 无法确认，请检查是否已从其他目录启动。');
  }
}

function background(bin, args, ipc = false) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(bin, args, { cwd:root, env, detached:true, windowsHide:true,
    stdio:ipc ? ['ignore','ignore','ignore','ipc'] : 'ignore' });
  child.on('error', () => {});
  child.unref();
  return child;
}

function openConsole(binary) {
  return new Promise((done, fail) => {
    const child = background(binary,['console/main.mjs'],true);
    let finished = false;
    const finish = status => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (child.connected) child.disconnect();
      if (status) done(status);
      else fail(Error('控制台未确认打开，请检查 Electron 安装后重试。'));
    };
    const timer = setTimeout(() => finish(),15000);
    child.on('message', msg => { if (msg?.type === 'whale-console') finish(msg.status); });
    child.once('error', () => finish());
    child.once('exit', () => finish());
  });
}

export async function launchWhale(io) {
  const [guard, pet] = await Promise.all([io.probe('guard'),io.probe('pet')]);
  if (pet && pet.guardPort !== io.guardPort) throw Error('桌宠与守护的端口设置不一致，请检查配置。');
  if (!pet) await io.start('pet',guard ? [] : ['--with-guard']);
  else if (!guard) await io.start('guard',[]);
  const until = async (service, ready, failure) => {
    for (let i=0; i<60; i++) {
      const result = await io.probe(service);
      if (result && ready(result)) return result;
      await io.wait(200);
    }
    throw Error(failure);
  };
  const [,current] = await Promise.all([
    until('guard',()=>true,'守护启动超时，请确认端口和安装目录。'),
    until('pet',()=>true,'桌宠启动超时，请重新运行 install.cmd。')
  ]);
  const connected = p => p.petConnected && p.petInWindow;
  if (!connected(current) && current.window?.phase !== 'running') await io.probe('pet',true);
  const [status] = await Promise.all([
    io.console(), until('pet',connected,'桌宠窗口尚未连接，请检查 Electron 后重试。')
  ]);
  return status === 'restored' ? '守护和桌宠在线，已唤回控制台。' : '守护和桌宠在线，已打开控制台。';
}

async function main() {
  let binary;
  try {
    binary = createRequire(import.meta.url)('electron');
    if (!existsSync(binary) || !existsSync(resolve(root,'extension/local-auth.js'))) throw Error();
  } catch { throw Error('请先在大肥鱼目录运行 install.cmd 完成安装。'); }
  const message = await launchWhale({probe,guardPort:ports.guard,wait:delay,
    start:(service,args) => new Promise((done,fail) => {
      const entry = service === 'pet' ? 'src/whale-pet-daemon.mjs' : 'src/whale-guard-entry.mjs';
      const child = background(process.execPath,[entry,...args]);
      child.once('spawn',done);
      child.once('error',() => fail(Error(labels[service]+'未能启动，请检查安装目录。')));
    }),
    console:() => openConsole(binary)
  });
  console.log(message);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error=>{ console.error(error.message); process.exitCode=1; });
}
