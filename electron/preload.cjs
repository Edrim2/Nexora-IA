const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  openFile: () => ipcRenderer.invoke('dialog:openFile'),
  saveFile: (defaultPath, content) => ipcRenderer.invoke('dialog:saveFile', defaultPath, content),
  showMessage: (options) => ipcRenderer.invoke('dialog:showMessage', options),
  getVersion: () => ipcRenderer.invoke('app:getVersion'),
  getPlatform: () => ipcRenderer.invoke('app:getPlatform'),
  selectServerFolder: () => ipcRenderer.invoke('server:selectFolder'),
  getDownloadsPath: () => ipcRenderer.invoke('server:getDownloads'),
  createServer: (folder, name) => ipcRenderer.invoke('server:create', { folder, name }),
  onMenuAction: (callback) => ipcRenderer.on('menu-action', (event, action) => callback(action))
});
