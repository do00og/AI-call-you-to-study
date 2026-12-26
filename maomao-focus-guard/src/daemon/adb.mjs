import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export class AdbPhoneMonitor {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.adbPath = null;
    this.lastInterventionAt = 0;
  }

  resolveAdbBinary() {
    if (this.adbPath && fs.existsSync(this.adbPath)) return this.adbPath;
    const localCandidates = [
      path.join(this.dataDir, 'platform-tools', 'adb.exe'),
      path.join(this.dataDir, 'platform-tools', 'adb'),
      path.join(process.env.LOCALAPPDATA || '', 'maomao-focus-guard', 'platform-tools', 'adb.exe'),
      'C:\\platform-tools\\adb.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe')
    ];
    for (const c of localCandidates) {
      if (c && fs.existsSync(c)) {
        this.adbPath = c;
        return c;
      }
    }
    return 'adb';
  }

  runAdb(args, timeout = 2500) {
    const bin = this.resolveAdbBinary();
    return new Promise((resolve) => {
      execFile(bin, args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, stdout: '', stderr: String(stderr || err.message || '') });
        } else {
          resolve({ ok: true, stdout: String(stdout || ''), stderr: String(stderr || '') });
        }
      });
    });
  }

  async checkStatus(blockedAppsMap = {}) {
    const devicesRes = await this.runAdb(['devices']);
    if (!devicesRes.ok) {
      return {
        adbAvailable: false,
        connected: false,
        deviceId: '',
        screenOn: false,
        foregroundPackage: '',
        foregroundLabel: '',
        isBlockedApp: false
      };
    }

    const lines = devicesRes.stdout.split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean);
    const readyLine = lines.find((l) => /\s+device$/.test(l));
    if (!readyLine) {
      return {
        adbAvailable: true,
        connected: false,
        deviceId: '',
        screenOn: false,
        foregroundPackage: '',
        foregroundLabel: '',
        isBlockedApp: false
      };
    }

    const deviceId = readyLine.split(/\s+/)[0];

    // 检测亮屏状态
    const powerRes = await this.runAdb(['-s', deviceId, 'shell', 'dumpsys', 'power']);
    const screenOn =
      /mWakefulness=Awake/i.test(powerRes.stdout) ||
      /Display Power:\s*state=ON/i.test(powerRes.stdout);

    let foregroundPackage = '';
    if (screenOn) {
      const winRes = await this.runAdb(['-s', deviceId, 'shell', 'dumpsys', 'window']);
      const focusMatch =
        winRes.stdout.match(/mCurrentFocus=Window\{[^\}]*\s+([a-zA-Z0-9._]+)\//) ||
        winRes.stdout.match(/mFocusedApp=ActivityRecord\{[^\}]*\s+([a-zA-Z0-9._]+)\//);
      if (focusMatch) {
        foregroundPackage = focusMatch[1];
      } else {
        const actRes = await this.runAdb(['-s', deviceId, 'shell', 'dumpsys', 'activity', 'activities']);
        const actMatch = actRes.stdout.match(/topResumedActivity=ActivityRecord\{[^\}]*\s+([a-zA-Z0-9._]+)\//);
        if (actMatch) foregroundPackage = actMatch[1];
      }
    }

    const blockedLabel = blockedAppsMap[foregroundPackage] || '';
    const isBrowser = /chrome|browser|firefox|edge|quark|ucmobile|via|sogou/i.test(foregroundPackage);
    const isBlockedApp = Boolean(blockedLabel) || isBrowser;

    return {
      adbAvailable: true,
      connected: true,
      deviceId,
      screenOn,
      foregroundPackage,
      foregroundLabel: blockedLabel || (isBrowser ? `手机浏览器(${foregroundPackage})` : foregroundPackage),
      isBlockedApp
    };
  }

  async intervene(deviceId, packageName, level = 2) {
    if (!deviceId) return { acted: false };
    const now = Date.now();
    if (now - this.lastInterventionAt < 10_000) return { acted: false };
    this.lastInterventionAt = now;

    // 2 级：退回桌面；3 级：强制停止娱乐 App 并熄屏
    await this.runAdb(['-s', deviceId, 'shell', 'input', 'keyevent', 'KEYCODE_HOME']);
    if (level >= 3 && packageName && !packageName.includes('launcher') && !packageName.includes('systemui')) {
      await this.runAdb(['-s', deviceId, 'shell', 'am', 'force-stop', packageName]);
      await this.runAdb(['-s', deviceId, 'shell', 'input', 'keyevent', 'KEYCODE_SLEEP']);
      return { acted: true, action: 'force_stop_and_sleep' };
    }
    return { acted: true, action: 'return_home' };
  }
}
