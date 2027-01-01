import test from 'node:test';
import assert from 'node:assert/strict';
import * as module from 'node:module';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';

test('控制台入口先结束加载，再在 Electron 就绪后打开窗口', {
  timeout: 5000,
  skip: !module.registerHooks && '模拟 Electron 需要 Node 22.15 或更高版本',
}, async (t) => {
  const ready = Promise.withResolvers();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'whale-console-'));
  const old = process.env.WHALE_DATA_DIR;
  process.env.WHALE_DATA_DIR = dir;
  t.after(() => {
    if (old === undefined) delete process.env.WHALE_DATA_DIR;
    else process.env.WHALE_DATA_DIR = old;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const loaded = Promise.withResolvers();
  let windows = 0;
  let secondInstance, restored = 0;
  const fake = {
    app: { setPath() {}, requestSingleInstanceLock: () => true,
      on(name, fn) { if (name === 'second-instance') secondInstance = fn; },
      whenReady: () => ready.promise, exit: () => loaded.reject(Error('初始化失败')) },
    BrowserWindow: class {
      constructor() { windows++; }
      webContents = { setWindowOpenHandler() {}, on() {} };
      loadFile(file) { loaded.resolve(path.basename(file)); }
      isVisible() { return true; }
      isDestroyed() { return false; }
      isMinimized() { return true; }
      restore() { restored++; }
      show() {}
      focus() {}
    },
    ipcMain: { handle() {} },
  };
  globalThis.testWhaleElectron = fake;
  const hooks = module.registerHooks({
    resolve(specifier, ctx, next) {
      if (specifier !== 'electron') return next(specifier, ctx);
      return { shortCircuit: true, url: 'data:text/javascript,export const {app,BrowserWindow,ipcMain}=globalThis.testWhaleElectron' };
    },
  });
  t.after(() => {
    hooks.deregister();
    delete globalThis.testWhaleElectron;
    ready.resolve();
  });
  const timer = setTimeout(() => loaded.reject(Error('入口与 ready 事件互相等待')), 3500);
  t.after(() => clearTimeout(timer));
  await Promise.race([import('../console/main.mjs'), loaded.promise]);
  assert.equal(windows, 0);
  ready.resolve();
  assert.equal(await loaded.promise, 'index.html');
  secondInstance();
  assert.equal(restored, 1);
  assert.equal(windows, 1);
});
