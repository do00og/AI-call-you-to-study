import { app, BrowserWindow, ipcMain } from 'electron';
import { request } from './client.mjs';
import { loadWhaleConfig } from '../src/whale-guard-entry.mjs';
import path from 'node:path';
const port = Number(
  process.env.WHALE_GUARD_PORT || loadWhaleConfig().focusGuardPort || 17430,
);
await app.whenReady();
const win = new BrowserWindow({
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
ipcMain.handle('whale:console', (event, name, args) => {
  if (event.senderFrame !== win.webContents.mainFrame) throw Error('无权限');
  return request(port, name, args);
});
await win.loadFile(path.join(import.meta.dirname, 'index.html'));
