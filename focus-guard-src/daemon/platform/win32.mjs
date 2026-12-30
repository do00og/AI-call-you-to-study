import { localHeaders } from '../../shared/local-auth.mjs';
import { spawn, execFile } from 'node:child_process';
import readline from 'node:readline';

const PS_POLL_WORKER = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class MaomaoWin32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  public static uint GetIdleSeconds() {
    LASTINPUTINFO info = new LASTINPUTINFO();
    info.cbSize = (uint)Marshal.SizeOf(info);
    if (!GetLastInputInfo(ref info)) return 0;
    uint tick = (uint)Environment.TickCount;
    uint diff = unchecked(tick - info.dwTime);
    return diff / 1000;
  }
}
"@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
while ($true) {
  $cmd = [Console]::In.ReadLine()
  if ($null -eq $cmd -or $cmd -eq 'EXIT') { break }
  try {
    $hwnd = [MaomaoWin32]::GetForegroundWindow()
    $sb = New-Object System.Text.StringBuilder 512
    [void][MaomaoWin32]::GetWindowText($hwnd, $sb, $sb.Capacity)
    $pidOut = [uint32]0
    [void][MaomaoWin32]::GetWindowThreadProcessId($hwnd, [ref]$pidOut)
    $procName = ''
    if ($pidOut -gt 0) {
      try { $procName = (Get-Process -Id $pidOut -ErrorAction Stop).ProcessName + '.exe' } catch {}
    }
    $idle = [MaomaoWin32]::GetIdleSeconds()
    $allProcs = @(Get-Process -ErrorAction SilentlyContinue)
    $running = @($allProcs | Select-Object -ExpandProperty ProcessName -Unique | ForEach-Object { ($_ + '.exe').ToLower() })
    $currentMusic = ''
    foreach ($mp in @('cloudmusic', 'QQMusic', 'Spotify', 'YesPlayMusic')) {
      $hit = $allProcs | Where-Object { $_.ProcessName -eq $mp -and $_.MainWindowTitle -and $_.MainWindowTitle -notmatch '^(网易云音乐|QQ音乐|Spotify|桌面歌词|迷你模式)$' } | Select-Object -First 1
      if ($hit) { $currentMusic = $hit.MainWindowTitle; break }
    }
    $obj = @{
      hwnd = $hwnd.ToInt64().ToString()
      pid = [int]$pidOut
      processName = $procName.ToLower()
      title = $sb.ToString()
      idleSeconds = [int]$idle
      currentMusic = $currentMusic
      runningProcesses = $running
    }
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  } catch {
    [Console]::Out.WriteLine('{"error":"poll_failed","processName":"","title":"","idleSeconds":0,"currentMusic":"","runningProcesses":[]}')
  }
}
`;

export class Win32PlatformAdapter {
  constructor() {
    this.worker = null;
    this.rl = null;
    this.pendingResolve = null;
    this.lastNoticeAt = 0;
  }

  ensureWorker() {
    if (this.worker && !this.worker.killed) return;
    const encoded = Buffer.from(PS_POLL_WORKER, 'utf16le').toString('base64');
    this.worker = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
    );
    const worker = this.worker;
    this.rl = readline.createInterface({ input: worker.stdout });
    this.rl.on('line', (line) => {
      if (worker !== this.worker) return;
      if (this.pendingResolve) {
        const resolve = this.pendingResolve;
        this.pendingResolve = null;
        try {
          resolve(JSON.parse(line));
        } catch {
          resolve({ processName: '', title: '', idleSeconds: 0, runningProcesses: [] });
        }
      }
    });
    worker.on('exit', () => {
      if (worker !== this.worker) return;
      this.worker = null;
      if (this.pendingResolve) {
        const resolve = this.pendingResolve;
        this.pendingResolve = null;
        resolve({ processName: '', title: '', idleSeconds: 0, runningProcesses: [] });
      }
    });
  }

  async sendWorkerCmd(cmd, timeoutMs = 3500, fallback = {}) {
    this.ensureWorker();
    if (!this.worker || !this.worker.stdin.writable) return fallback;
    // 简单串行队列，避免 POLL 和 SNAP 并发竞争同一个 pendingResolve
    while (this.pendingResolve) {
      await new Promise((r) => setTimeout(r, 30));
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pendingResolve === finish) {
          this.pendingResolve = null;
          this.worker?.kill();
          this.worker = null;
          resolve(fallback);
        }
      }, timeoutMs);
      const finish = (data) => {
        clearTimeout(timer);
        resolve(data);
      };
      this.pendingResolve = finish;
      try {
        this.worker.stdin.write(`${cmd}\n`);
      } catch {
        clearTimeout(timer);
        this.pendingResolve = null;
        resolve(fallback);
      }
    });
  }

  async pollActivity() {
    return this.sendWorkerCmd('POLL', 3000, {
      processName: '',
      title: '',
      idleSeconds: 0,
      currentMusic: '',
      runningProcesses: []
    });
  }

  async captureSnapshot(id) {
    try {
      const port = Number(process.env.WHALE_PET_PORT || 17435);
      const res = await fetch('http://127.0.0.1:' + port + '/ctrl/snapshot', {
        method: 'POST',
        headers: localHeaders('pet', port),
        body: JSON.stringify({ id }),
        signal: AbortSignal.timeout(4500)
      });
      if (!res.ok) return { ok: false, error: `http_${res.status}` };
      return await res.json();
    } catch (err) {
      return { ok: false, error: err?.message || 'pet_offline' };
    }
  }

  async stopProcess(processName, pid) {
    const clean = String(processName || '').replace(/[^a-zA-Z0-9._ -]/g, '');
    if (!clean) return false;
    return new Promise((resolve) => {
      const target = pid ? ['/PID', String(pid), '/F'] : ['/IM', clean, '/T', '/F'];
      execFile('taskkill.exe', target, { windowsHide: true }, (err) => {
        resolve(!err);
      });
    });
  }

  async notifyDesktop(title, message, level = 'info') {
    const now = Date.now();
    if (now - this.lastNoticeAt < 12_000) return false;
    this.lastNoticeAt = now;
    const safeTitle = String(title || '猫猫专注守护').replace(/['"`]/g, '');
    const safeMsg = String(message || '').replace(/['"`]/g, '').slice(0, 180);
    const iconType = level === 'strict' ? 'Warning' : 'Info';
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::${iconType}
$n.BalloonTipTitle = '${safeTitle}'
$n.BalloonTipText = '${safeMsg}'
$n.Visible = $true
$n.ShowBalloonTip(5000)
Start-Sleep -Milliseconds 5500
$n.Dispose()
`;
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true, detached: true, stdio: 'ignore' }
    ).unref();
    return true;
  }

  dispose() {
    if (this.worker && !this.worker.killed) {
      try {
        this.worker.stdin.write('EXIT\n');
      } catch {}
      this.worker.kill();
    }
  }
}
