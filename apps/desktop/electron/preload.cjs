const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('tlalneDesktop', {
  isDesktop: true,
  openMediaFiles: () => ipcRenderer.invoke('tlalne:openMediaFiles'),
  openProjectFile: () => ipcRenderer.invoke('tlalne:openProjectFile'),
  saveTextFile: (payload) => ipcRenderer.invoke('tlalne:saveTextFile', payload),
  revealPath: (filePath) => ipcRenderer.invoke('tlalne:revealPath', filePath),
  getAppInfo: () => ipcRenderer.invoke('tlalne:getAppInfo'),
});
