import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isAndroidWhitelisted } from '../shared/rules.mjs';

const RECONNECT_COOLDOWN_MS = 20_000;
const INTERVENE_COOLDOWN_MS = 3_000;

export class AdbPhoneMonitor {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.adbPath = null;
    this.lastInterventionAt = 0;
    this.lastReconnectAt = 0;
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

  detectWifiGateway() {
    if (process.platform !== 'win32') return Promise.resolve('');
    return new Promise((resolve) => {
      execFile('ipconfig', [], { windowsHide: true, timeout: 1500 }, (err, stdout) => {
        if (err || !stdout) return resolve('');
        const text = String(stdout);
        const sections = text.split(/\r?\n\r?\n/);
        for (const sec of sections) {
          if (/(WLAN|Wi-Fi|无线局域网|Wireless)/i.test(sec)) {
            const m = sec.match(/(?:默认网关|Default Gateway)[\s.]*:\s*(\d{1,3}(?:\.\d{1,3}){3})/);
            if (m && m[1] && m[1] !== '0.0.0.0' && !m[1].startsWith('198.18.')) {
              return resolve(m[1]);
            }
          }
        }
        resolve('');
      });
    });
  }

  async tryAutoReconnect(lastTarget = '') {
    const now = Date.now();
    if (now - this.lastReconnectAt < RECONNECT_COOLDOWN_MS) return '';
    this.lastReconnectAt = now;

    const candidates = [];
    const gw = await this.detectWifiGateway();
    if (gw) candidates.push(`${gw}:5555`);
    const cleanLast = String(lastTarget || '').trim();
    if (cleanLast && !candidates.includes(cleanLast)) {
      candidates.push(cleanLast);
    }

    for (const target of candidates) {
      const res = await this.runAdb(['connect', target], 2500);
      if (res.ok && /connected to|already connected/i.test(res.stdout)) {
        return target;
      }
    }
    return '';
  }

  async checkStatus(options = {}) {
    const opts =
      options && ('blockedAppsMap' in options || 'strictWhitelistMode' in options)
        ? options
        : { blockedAppsMap: options || {} };

    const blockedAppsMap = opts.blockedAppsMap || {};
    const whitelistApps = Array.isArray(opts.whitelistApps) ? opts.whitelistApps : [];
    const strictWhitelistMode = opts.strictWhitelistMode !== false;
    const tempPasses = Array.isArray(opts.tempPasses) ? opts.tempPasses : [];
    const lastWirelessTarget = opts.lastWirelessTarget || '';

    let devicesRes = await this.runAdb(['devices']);
    if (!devicesRes.ok) {
      return {
        adbAvailable: false,
        connected: false,
        deviceId: '',
        screenOn: false,
        foregroundPackage: '',
        foregroundLabel: '',
        isBlockedApp: false,
        isWhitelisted: true,
        hasTempPass: false,
        shouldIntervene: false,
        reconnectedTarget: ''
      };
    }

    let lines = devicesRes.stdout.split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean);
    let readyLine = lines.find((l) => /\s+device$/.test(l));
    let reconnectedTarget = '';

    if (!readyLine) {
      reconnectedTarget = await this.tryAutoReconnect(lastWirelessTarget);
      if (reconnectedTarget) {
        devicesRes = await this.runAdb(['devices']);
        lines = devicesRes.stdout.split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean);
        readyLine = lines.find((l) => /\s+device$/.test(l));
      }
    }

    if (!readyLine) {
      return {
        adbAvailable: true,
        connected: false,
        deviceId: '',
        screenOn: false,
        foregroundPackage: '',
        foregroundLabel: '',
        isBlockedApp: false,
        isWhitelisted: true,
        hasTempPass: false,
        shouldIntervene: false,
        reconnectedTarget: ''
      };
    }

    const deviceId = readyLine.split(/\s+/)[0];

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
    const isBrowser = /chrome|browser|firefox|edge|quark|ucmobile|via|sogou|emmx/i.test(foregroundPackage);
    const isBlockedApp = Boolean(blockedLabel) || isBrowser;
    const isWhitelisted = !foregroundPackage || (!isBlockedApp && isAndroidWhitelisted(foregroundPackage, whitelistApps));
    const now = Date.now();
    const hasTempPass = Boolean(
      foregroundPackage &&
        tempPasses.some(
          (p) => p.expiresAt > now && (p.targetKey === `android:${foregroundPackage}` || p.targetKey === foregroundPackage)
        )
    );

    const shouldIntervene = Boolean(
      screenOn &&
        foregroundPackage &&
        !hasTempPass &&
        (strictWhitelistMode ? !isWhitelisted : isBlockedApp)
    );

    return {
      adbAvailable: true,
      connected: true,
      deviceId,
      screenOn,
      foregroundPackage,
      foregroundLabel: blockedLabel || (isBrowser ? `手机浏览器(${foregroundPackage})` : foregroundPackage),
      isBlockedApp,
      isWhitelisted,
      hasTempPass,
      shouldIntervene,
      reconnectedTarget
    };
  }

  async intervene(deviceId, packageName, options = {}) {
    if (!deviceId) return { acted: false, ok: false, error: 'missing_device' };
    const now = Date.now();
    if (now - this.lastInterventionAt < INTERVENE_COOLDOWN_MS) {
      return { acted: false, ok: false, skipped: 'cooldown' };
    }
    this.lastInterventionAt = now;

    const forceStop = typeof options === 'number' ? options >= 3 : Boolean(options.forceStop);
    const sleep = typeof options === 'number' ? options >= 3 : options.sleep !== false;

    const homeRes = await this.runAdb(['-s', deviceId, 'shell', 'input', 'keyevent', 'KEYCODE_HOME']);
    let stopRes = { ok: true };
    if (forceStop && packageName && !/(launcher|systemui)/i.test(packageName)) {
      stopRes = await this.runAdb(['-s', deviceId, 'shell', 'am', 'force-stop', packageName]);
    }
    let sleepRes = { ok: true };
    if (sleep) {
      sleepRes = await this.runAdb(['-s', deviceId, 'shell', 'input', 'keyevent', 'KEYCODE_SLEEP']);
    }

    const ok = Boolean(homeRes.ok && stopRes.ok && sleepRes.ok);
    return {
      acted: true,
      ok,
      homeOk: homeRes.ok,
      forceStopOk: stopRes.ok,
      sleepOk: sleepRes.ok,
      action: forceStop ? 'force_stop_and_sleep' : sleep ? 'home_and_sleep' : 'return_home',
      error: ok ? '' : [homeRes.stderr, stopRes.stderr, sleepRes.stderr].filter(Boolean).join('; ')
    };
  }
}
