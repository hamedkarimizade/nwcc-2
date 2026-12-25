const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1000, minHeight: 700,
    show: false, autoHideMenuBar: false, backgroundColor: '#f4f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      webviewTag: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'app', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  // Allow app-generated print/report windows, while keeping external links outside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url.startsWith('data:text/html')) {
      return { action: 'allow' };
    }
    if (url.startsWith('https://') || url.startsWith('http://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL() && !url.startsWith('file://')) event.preventDefault();
  });
}

async function backupData() {
  if (!mainWindow) return;
  try {
    const data = await mainWindow.webContents.executeJavaScript(`(() => {
      const result = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i); result[key] = localStorage.getItem(key);
      }
      return { format: 'ney riz-hse-localstorage', version: 1, createdAt: new Date().toISOString(), data: result };
    })()`);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'ذخیره نسخه پشتیبان اطلاعات',
      defaultPath: `HSE-Backup-${new Date().toISOString().slice(0,10)}.json`,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }]
    });
    if (!result.canceled && result.filePath) {
      fs.writeFileSync(result.filePath, JSON.stringify(data, null, 2), 'utf8');
      dialog.showMessageBox(mainWindow, { type: 'info', message: 'نسخه پشتیبان با موفقیت ذخیره شد.' });
    }
  } catch (error) { dialog.showErrorBox('خطا در پشتیبان‌گیری', String(error)); }
}

async function restoreData() {
  if (!mainWindow) return;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'انتخاب فایل پشتیبان سامانه HSE', properties: ['openFile'],
    filters: [{ name: 'JSON Backup', extensions: ['json'] }]
  });
  if (result.canceled || !result.filePaths.length) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
    if (!parsed || parsed.format !== 'ney riz-hse-localstorage' || !parsed.data || typeof parsed.data !== 'object') throw new Error('ساختار فایل پشتیبان معتبر نیست.');
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning', buttons: ['بازگردانی اطلاعات', 'انصراف'], defaultId: 1, cancelId: 1,
      message: 'اطلاعات فعلی سامانه با اطلاعات فایل پشتیبان جایگزین می‌شود. ادامه می‌دهید؟'
    });
    if (answer.response !== 0) return;
    await mainWindow.webContents.executeJavaScript(`(() => {
      const incoming = ${JSON.stringify(parsed.data)}; localStorage.clear();
      for (const [key, value] of Object.entries(incoming)) localStorage.setItem(key, String(value));
      location.reload();
    })()`);
  } catch (error) { dialog.showErrorBox('خطا در بازگردانی اطلاعات', String(error)); }
}

function reportsRoot() { return path.join(app.getPath('documents'), 'HSE_Reports'); }
function safeFileName(value) {
  const name = String(value || 'HSE-Report.pdf').replace(/[\\/:*?"<>|\x00-\x1F]/g, '-').trim();
  return (name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`).slice(0, 180);
}
function safeFolderName(value) {
  return String(value || 'سایر گزارش‌ها').replace(/[\\/:*?"<>|\x00-\x1F]/g, '-').trim().slice(0, 80) || 'سایر گزارش‌ها';
}

async function saveOperationPdf(_event, payload) {
  if (!payload || typeof payload.type !== 'string' || !payload.type.trim() || payload.type.length > 100) {
    return { ok: false, error: 'عنوان گزارش معتبر نیست.' };
  }
  if (typeof payload.html !== 'string' || payload.html.length < 100 || payload.html.length > 30_000_000) {
    return { ok: false, error: 'محتوای PDF معتبر نیست.' };
  }

  let pdfWindow;
  try {
    const folder = path.join(reportsRoot(), safeFolderName(payload.type));
    fs.mkdirSync(folder, { recursive: true });
    const fileName = safeFileName(payload.fileName);
    let destination = path.join(folder, fileName);
    if (fs.existsSync(destination)) {
      const ext = path.extname(fileName), base = path.basename(fileName, ext);
      destination = path.join(folder, `${base}-${Date.now()}${ext}`);
    }
    pdfWindow = new BrowserWindow({
      show: false, width: 1200, height: 900,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    const printableHtml = payload.html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    await pdfWindow.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(printableHtml, 'utf8').toString('base64'));
    await pdfWindow.webContents.executeJavaScript(`Promise.all([document.fonts ? document.fonts.ready : Promise.resolve(), ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(resolve => { img.onload = img.onerror = resolve; }))])`);
    const pdf = await pdfWindow.webContents.printToPDF({
      pageSize: 'A4', printBackground: true, preferCSSPageSize: true,
      margins: { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 }
    });
    fs.writeFileSync(destination, pdf);
    return { ok: true, fileName: path.basename(destination), folder, path: destination };
  } catch (error) { return { ok: false, error: error.message || String(error) }; }
  finally { if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.close(); }
}

async function openReportsFolder() {
  const folder = reportsRoot(); fs.mkdirSync(folder, { recursive: true });
  const error = await shell.openPath(folder);
  if (error) dialog.showErrorBox('خطا در باز کردن پوشه گزارش‌ها', error);
}
function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'سامانه', submenu: [
      { label: 'ذخیره نسخه پشتیبان اطلاعات', click: backupData },
      { label: 'بازیابی اطلاعات از نسخه پشتیبان', click: restoreData },
      { label: 'مشاهده پوشه PDF گزارش‌ها', click: openReportsFolder },
      { type: 'separator' }, { label: 'خروج', role: 'quit' }
    ]},
    { label: 'نمایش', submenu: [
      { label: 'بارگذاری مجدد', role: 'reload' }, { label: 'تمام‌صفحه', role: 'togglefullscreen' },
      { type: 'separator' }, { label: 'بزرگ‌نمایی', role: 'zoomIn' },
      { label: 'کوچک‌نمایی', role: 'zoomOut' }, { label: 'اندازه پیش‌فرض', role: 'resetZoom' }
    ]}
  ]));
}

ipcMain.handle('hse:save-operation-pdf', saveOperationPdf);
ipcMain.handle('hse:open-reports-folder', openReportsFolder);
app.whenReady().then(() => {
  installMenu(); createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
