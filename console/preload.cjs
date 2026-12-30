const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('whale', {
  request: (name, args) => ipcRenderer.invoke('whale:console', name, args),
});
