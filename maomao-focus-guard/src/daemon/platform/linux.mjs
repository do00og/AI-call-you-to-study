// Linux 平台采集层预留接口（后续在 linux-legion 上接入 xdotool / xprintidle / notify-send）
import { execFile } from 'node:child_process';

function execText(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 2000 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || '').trim());
    });
  });
}

export class LinuxPlatformAdapter {
  async pollActivity() {
    const title = await execText('xdotool', ['getactivewindow', 'getwindowname']);
    const pid = await execText('xdotool', ['getactivewindow', 'getwindowpid']);
    const procName = pid ? await execText('ps', ['-p', pid, '-o', 'comm=']) : '';
    const idleMs = await execText('xprintidle', []);
    return {
      pid: Number(pid) || 0,
      processName: procName.toLowerCase(),
      title,
      idleSeconds: Math.floor((Number(idleMs) || 0) / 1000),
      runningProcesses: []
    };
  }

  async stopProcess(processName, pid) {
    if (pid) {
      if (!Number.isSafeInteger(pid) || pid < 2) return false;
      try { process.kill(pid, 'SIGTERM'); return true; } catch { return false; }
    }
    const clean = String(processName || '').replace(/\.exe$/i, '').replace(/[^a-zA-Z0-9._-]/g, '');
    if (!clean) return false;
    return new Promise((resolve) => {
      execFile('pkill', ['-f', clean], { timeout: 2000 }, (err) => {
        resolve(!err);
      });
    });
  }

  async notifyDesktop(title, message) {
    await execText('notify-send', [String(title || '猫猫专注守护'), String(message || '')]);
    return true;
  }

  dispose() {}
}
