import { app, BrowserWindow, ipcMain } from 'electron';
import { request } from './client.mjs';
import { loadWhaleConfig } from '../src/whale-guard-entry.mjs';
import path from 'node:path';
import { runtime } from '../focus-guard-src/shared/local-auth.mjs';
import { mkdirSync } from 'node:fs';
const port = Number(
  process.env.WHALE_GUARD_PORT || loadWhaleConfig().focusGuardPort || 17430,
);
// Electron finishes loading the entry module before it emits ready.
// Waiting at module scope would block that event indefinitely.
let win;
async function openConsole() {
  win = new BrowserWindow({
    width: 1220,
    height: 870,
    minWidth: 800,
    minHeight: 620,
    autoHideMenuBar: true,
    backgroundColor: '#09192c',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(import.meta.dirname, 'preload.cjs'),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  let connected = false;
  ipcMain.handle('whale:console', async (event, name, args) => {
    if (event.senderFrame !== win.webContents.mainFrame) throw Error('无权限');
    const result = await request(port, name, args);
    if (!connected && name === 'app_poll_state') {
      connected = true;
      console.info('[whale-console] connected');
    }
    return result;
  });
  await win.loadFile(path.join(import.meta.dirname, 'index.html'));
  if (win.isVisible()) console.info('[whale-console] visible');
}

function notifyLauncher(status) {
  if (process.send && process.connected) process.send({ type: 'whale-console', status });
}

// Keep the console's single-instance lock separate from the pet and other installations.
const profile = path.join(runtime, 'console-' + port);
mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
if (!app.requestSingleInstanceLock()) {
  notifyLauncher('restored');
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(openConsole).then(() => notifyLauncher('opened')).catch((error) => {
    console.error('[whale-console] startup failed', error.message);
    app.exit(1);
  });
}
