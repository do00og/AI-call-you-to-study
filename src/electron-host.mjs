import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

export class ElectronHostManager {
  constructor({ hostMainPath, petPort, windowKey }) {
    this.hostMainPath = hostMainPath;
    this.petPort = petPort;
    this.windowKey = windowKey;
    this.child = null;
    this.state = { phase: 'stopped', pid: null, error: null };
    this.pendingSnapshots = new Map();
  }

  resolveElectronBinary() {
    const req = createRequire(import.meta.url);
    const bin = req('electron');
    if (typeof bin === 'string' && fs.existsSync(bin)) return bin;
    throw new Error('未找到本地 electron 可执行文件，请先运行 npm install 或 node install.mjs');
  }

  startWindow(forceRespawn = false) {
    if (this.child && this.child.exitCode === null) {
      if (!forceRespawn) {
        return { started: false, alreadyRunning: true, pid: this.child.pid };
      }
      try {
        this.child.kill();
      } catch {}
      this.child = null;
    }

    const electronBin = this.resolveElectronBinary();
    const petUrl = `http://127.0.0.1:${this.petPort}/pet#key=${this.windowKey}`;
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;

    const child = spawn(electronBin, [this.hostMainPath, `--pet-url=${petUrl}`, `--parent-pid=${process.pid}`], {
      env,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      windowsHide: false
    });
    this.child = child;
    this.state = { phase: 'running', pid: child.pid, error: null };

    child.on('message', (payload) => {
      if (payload?.type === 'snapshot') this.pendingSnapshots.get(payload.id)?.(payload);
    });
    child.stdout?.on('data', (d) => console.log('[whale-electron]', d.toString().trim()));
    child.stderr?.on('data', (d) => {
      for (const line of d.toString().split(/\r?\n/)) {
        if (line.trim()) console.error('[whale-electron:err]', line);
      }
    });
    child.on('error', (err) => {
      this.state = { phase: 'error', pid: null, error: err.message };
    });
    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null;
        this.state = { phase: 'stopped', pid: null, error: code ? `exit code ${code}` : null };
      }
    });
    return { started: true, pid: child.pid, petUrl: `http://127.0.0.1:${this.petPort}/pet` };
  }

  stopWindow() {
    if (this.child && this.child.exitCode === null) {
      try {
        this.child.kill();
      } catch {}
      this.child = null;
      this.state = { phase: 'stopped', pid: null, error: null };
      return { stopped: true };
    }
    return { stopped: false, alreadyStopped: true };
  }

  async requestScreenSnapshot({ id, hwnd, title }) {
    if (!this.child?.connected) return { ok: false, error: 'electron_not_running' };
    return new Promise((resolve) => {
      const finish = (result) => {
        clearTimeout(timer);
        this.pendingSnapshots.delete(id);
        resolve(result);
      };
      const timer = setTimeout(() => finish({ ok: false, error: 'snapshot_timeout' }), 3400);
      this.pendingSnapshots.set(id, finish);
      this.child.send({ type: 'snapshot', id, hwnd, title }, (err) => {
        if (err) finish({ ok: false, error: err.message });
      });
    });
  }
}
