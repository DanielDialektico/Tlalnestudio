const { contextBridge, ipcRenderer } = require('electron');

const WORKER_ARG = '--tlalne-worker-url=';
const workerUrl = process.argv.find((a) => a.startsWith(WORKER_ARG))?.slice(WORKER_ARG.length);

contextBridge.exposeInMainWorld('tlalneDesktop', {
  isDesktop: true,
  workerUrl,
  openMediaFiles: () => ipcRenderer.invoke('tlalne:openMediaFiles'),
  openProjectFile: () => ipcRenderer.invoke('tlalne:openProjectFile'),
  saveTextFile: (payload) => ipcRenderer.invoke('tlalne:saveTextFile', payload),
  saveProjectFile: (payload) => ipcRenderer.invoke('tlalne:saveProjectFile', payload),
  readRecovery: () => ipcRenderer.invoke('tlalne:readRecovery'),
  writeRecovery: (content) => ipcRenderer.invoke('tlalne:writeRecovery', content),
  clearRecovery: () => ipcRenderer.invoke('tlalne:clearRecovery'),
  setUnsavedChanges: (state) => ipcRenderer.send('tlalne:setUnsavedChanges', state),
  onSaveBeforeClose: (handler) => {
    const listener = async () => {
      const ok = await handler().catch(() => false);
      ipcRenderer.send('tlalne:saveBeforeCloseResult', ok);
    };
    ipcRenderer.on('tlalne:saveBeforeClose', listener);
    return () => ipcRenderer.removeListener('tlalne:saveBeforeClose', listener);
  },
  revealPath: (filePath) => ipcRenderer.invoke('tlalne:revealPath', filePath),
  getAppInfo: () => ipcRenderer.invoke('tlalne:getAppInfo'),
});
