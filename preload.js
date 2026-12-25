const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hseDesktop', {
  saveOperationPdf: (payload) => ipcRenderer.invoke('hse:save-operation-pdf', payload),
  printOperationHtml: (payload) => ipcRenderer.invoke('hse:print-operation-html', payload),
  printCurrentPage: () => ipcRenderer.invoke('hse:print-current-page'),
  openReportsFolder: () => ipcRenderer.invoke('hse:open-reports-folder'),
  saveState: (serialized) => ipcRenderer.invoke('hse:save-state', serialized),
  backupStatus: () => ipcRenderer.invoke('hse:backup-status'),
  chooseBackupFolder: () => ipcRenderer.invoke('hse:choose-backup-folder'),
  createBackup: () => ipcRenderer.invoke('hse:create-backup')
});
