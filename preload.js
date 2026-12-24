const { contextBridge, ipcRenderer } = require('electron');

// محدود به دو نوع خروجی موردنیاز سامانه؛ هیچ دسترسی عمومی به فایل‌سیستم در اختیار صفحه نیست.
contextBridge.exposeInMainWorld('hseDesktop', {
  saveOperationPdf: (payload) => ipcRenderer.invoke('hse:save-operation-pdf', payload),
  openReportsFolder: () => ipcRenderer.invoke('hse:open-reports-folder')
});
