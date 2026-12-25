const { app, BrowserWindow, Menu, dialog, shell, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1000,
    minHeight: 700,
    show: false,
    autoHideMenuBar: false,
    backgroundColor: '#f4f6f8',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'app', 'index.html'));
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  // Allow only internal blank windows used by the app's print previews.
  // External links are opened in the system browser; other popups stay blocked.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 850,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: false
          }
        }
      };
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
        const key = localStorage.key(i);
        result[key] = localStorage.getItem(key);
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
  } catch (error) {
    dialog.showErrorBox('خطا در پشتیبان‌گیری', String(error));
  }
}

async function restoreData() {
  if (!mainWindow) return;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'انتخاب فایل پشتیبان سامانه HSE',
    properties: ['openFile'],
    filters: [{ name: 'JSON Backup', extensions: ['json'] }]
  });
  if (result.canceled || !result.filePaths.length) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8'));
    if (!parsed || parsed.format !== 'ney riz-hse-localstorage' || !parsed.data || typeof parsed.data !== 'object') {
      throw new Error('ساختار فایل پشتیبان معتبر نیست.');
    }
    const answer = await dialog.showMessageBox(mainWindow, {
      type: 'warning', buttons: ['بازگردانی اطلاعات', 'انصراف'], defaultId: 1, cancelId: 1,
      message: 'اطلاعات فعلی سامانه با اطلاعات فایل پشتیبان جایگزین می‌شود. ادامه می‌دهید؟'
    });
    if (answer.response !== 0) return;
    await mainWindow.webContents.executeJavaScript(`(() => {
      const incoming = ${JSON.stringify(parsed.data)};
      localStorage.clear();
      for (const [key, value] of Object.entries(incoming)) localStorage.setItem(key, String(value));
      location.reload();
    })()`);
  } catch (error) {
    dialog.showErrorBox('خطا در بازگردانی اطلاعات', String(error));
  }
}

function reportsRoot() {
  return path.join(app.getPath('documents'), 'HSE_Reports');
}

const BACKUP_INTERVAL_MS = 30 * 60 * 1000;
let latestStateJson = null;
let lastBackupAt = null;
function backupRoot() { return path.join(app.getPath('userData'), 'HSE_Backups'); }
function backupConfigPath() { return path.join(app.getPath('userData'), 'hse-backup-config.json'); }
function readBackupConfig() {
  try { return JSON.parse(fs.readFileSync(backupConfigPath(), 'utf8')); } catch { return {}; }
}
function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = filePath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(temp, filePath);
}
function timestampForFile() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0') + '_' + String(d.getHours()).padStart(2,'0') + '-' + String(d.getMinutes()).padStart(2,'0') + '-' + String(d.getSeconds()).padStart(2,'0');
}
function safeFolderName(value) {
  return String(value || 'گزارش').replace(/[\\/:*?"<>|\x00-\x1F]/g, '-').trim().slice(0, 90) || 'گزارش';
}
function currentBackupPayload() {
  if (!latestStateJson) throw new Error('هنوز اطلاعاتی برای پشتیبان‌گیری دریافت نشده است.');
  let data;
  try { data = JSON.parse(latestStateJson); } catch { throw new Error('ساختار اطلاعات ذخیره‌شده معتبر نیست.'); }
  return { format: 'hse-smart-system-backup', version: 1, createdAt: new Date().toISOString(), data };
}
async function createBackup(_event, manual = true) {
  try {
    const payload = currentBackupPayload();
    const name = 'HSE-Backup-' + timestampForFile() + '.json';
    const internalFolder = backupRoot();
    fs.mkdirSync(internalFolder, { recursive: true });
    const internalPath = path.join(internalFolder, name);
    writeJsonAtomic(internalPath, payload);
    let externalPath = null;
    const externalFolder = readBackupConfig().externalFolder;
    if (externalFolder && fs.existsSync(externalFolder)) {
      try {
        fs.mkdirSync(externalFolder, { recursive: true });
        externalPath = path.join(externalFolder, name);
        fs.copyFileSync(internalPath, externalPath, fs.constants.COPYFILE_EXCL);
      } catch (e) { externalPath = null; }
    }
    lastBackupAt = payload.createdAt;
    return { ok: true, internalPath, externalPath, lastBackup: lastBackupAt, externalAvailable: !!externalPath };
  } catch (error) { return { ok: false, error: error.message || String(error) }; }
}
async function chooseBackupFolder() {
  if (!mainWindow) return { ok: false, error: 'پنجره اصلی در دسترس نیست.' };
  const result = await dialog.showOpenDialog(mainWindow, { title: 'انتخاب پوشه پشتیبان در فلش یا هارد', properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths || !result.filePaths[0]) return { ok: false, canceled: true };
  const externalFolder = result.filePaths[0];
  try {
    fs.accessSync(externalFolder, fs.constants.W_OK);
    writeJsonAtomic(backupConfigPath(), { externalFolder, updatedAt: new Date().toISOString() });
    return { ok: true, externalFolder };
  } catch (error) { return { ok: false, error: 'امکان نوشتن در پوشه انتخاب‌شده وجود ندارد: ' + error.message }; }
}
function backupStatus() {
  const externalFolder = readBackupConfig().externalFolder || null;
  let latest = lastBackupAt;
  try {
    const files = fs.readdirSync(backupRoot()).filter(x => /^HSE-Backup-.*\.json$/i.test(x)).sort().reverse();
    if (!latest && files.length) latest = fs.statSync(path.join(backupRoot(), files[0])).mtime.toISOString();
  } catch {}
  return { internalPath: backupRoot(), externalPath: externalFolder, externalAvailable: !!(externalFolder && fs.existsSync(externalFolder)), lastBackup: latest };
}
async function saveState(_event, serialized) {
  if (typeof serialized !== 'string' || serialized.length > 50_000_000) return { ok: false, error: 'اطلاعات ارسالی معتبر نیست.' };
  try {
    JSON.parse(serialized);
    latestStateJson = serialized;
    writeJsonAtomic(path.join(app.getPath('userData'), 'HSE-current-state.json'), { savedAt: new Date().toISOString(), data: JSON.parse(serialized) });
    return { ok: true };
  } catch (error) { return { ok: false, error: error.message || String(error) }; }
}
function loadLatestStateCache() {
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'HSE-current-state.json'), 'utf8'));
    if (saved && saved.data && typeof saved.data === 'object') latestStateJson = JSON.stringify(saved.data);
  } catch {}
}

function safeFileName(value) {
  const name = String(value || 'HSE-Report.pdf').replace(/[\\/:*?"<>|\x00-\x1F]/g, '-').trim();
  return (name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`).slice(0, 180);
}

async function saveOperationPdf(_event, payload) {
  // تمام عنوان‌های گزارش داخلی پذیرفته می‌شوند؛ نام پوشه جداگانه پاک‌سازی می‌شود.
  if (!payload || typeof payload.type !== 'string' || !payload.type.trim() || payload.type.length > 100 || /[\\/:*?"<>|\x00-\x1F]/.test(payload.type)) {
    return { ok: false, error: 'عنوان گزارش معتبر نیست.' };
  }
  if (payload.group != null && (typeof payload.group !== 'string' || payload.group.length > 100)) return { ok: false, error: 'نام گروه گزارش معتبر نیست.' };
  if (typeof payload.html !== 'string' || payload.html.length < 100 || payload.html.length > 30_000_000) {
    return { ok: false, error: 'محتوای PDF معتبر نیست.' };
  }

  let pdfWindow;
  try {
    const folder = payload.group ? path.join(reportsRoot(), safeFolderName(payload.type), safeFolderName(payload.group)) : path.join(reportsRoot(), safeFolderName(payload.type));
    fs.mkdirSync(folder, { recursive: true });
    const fileName = safeFileName(payload.fileName);
    let destination = path.join(folder, fileName);
    if (fs.existsSync(destination)) {
      const ext = path.extname(fileName);
      const base = path.basename(fileName, ext);
      destination = path.join(folder, `${base}-${Date.now()}${ext}`);
    }

    pdfWindow = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    const printableHtml = payload.html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    await pdfWindow.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(printableHtml, 'utf8').toString('base64'));
    await pdfWindow.webContents.executeJavaScript(`Promise.all([document.fonts ? document.fonts.ready : Promise.resolve(), ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(resolve => { img.onload = img.onerror = resolve; }))])`);
    const pdf = await pdfWindow.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margins: { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 }
    });
    fs.writeFileSync(destination, pdf);
    return { ok: true, fileName: path.basename(destination), folder, path: destination };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  } finally {
    if (pdfWindow && !pdfWindow.isDestroyed()) pdfWindow.close();
  }
}


async function printOperationHtml(_event, payload) {
  if (!payload || typeof payload.html !== 'string' || payload.html.length < 100 || payload.html.length > 30_000_000) return { ok: false, error: 'محتوای گزارش برای چاپ معتبر نیست.' };
  let printWindow;
  try {
    printWindow = new BrowserWindow({ show: true, width: 1100, height: 850, autoHideMenuBar: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const printableHtml = payload.html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    await printWindow.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(printableHtml, 'utf8').toString('base64'));
    await printWindow.webContents.executeJavaScript(`Promise.all([document.fonts ? document.fonts.ready : Promise.resolve(), ...Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(resolve => { img.onload = img.onerror = resolve; }))])`);
    printWindow.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
      if (!success && failureReason) dialog.showErrorBox('خطا در چاپ گزارش', failureReason);
      if (printWindow && !printWindow.isDestroyed()) printWindow.close();
    });
    return { ok: true };
  } catch (error) {
    if (printWindow && !printWindow.isDestroyed()) printWindow.close();
    return { ok: false, error: error.message || String(error) };
  }
}

async function openReportsFolder() {
  const folder = reportsRoot();
  fs.mkdirSync(folder, { recursive: true });
  const error = await shell.openPath(folder);
  if (error) dialog.showErrorBox('خطا در باز کردن پوشه گزارش‌ها', error);
}

function installMenu() {
  const template = [
    {
      label: 'سامانه',
      submenu: [
        { label: 'ذخیره نسخه پشتیبان اطلاعات', click: backupData },
        { label: 'بازیابی اطلاعات از نسخه پشتیبان', click: restoreData },
        { label: 'مشاهده پوشه PDF گزارش‌ها', click: openReportsFolder },
        { type: 'separator' },
        { label: 'خروج', role: 'quit' }
      ]
    },
    {
      label: 'نمایش',
      submenu: [
        { label: 'بارگذاری مجدد', role: 'reload' },
        { label: 'تمام‌صفحه', role: 'togglefullscreen' },
        { type: 'separator' },
        { label: 'بزرگ‌نمایی', role: 'zoomIn' },
        { label: 'کوچک‌نمایی', role: 'zoomOut' },
        { label: 'اندازه پیش‌فرض', role: 'resetZoom' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('hse:save-operation-pdf', saveOperationPdf);
ipcMain.handle('hse:print-operation-html', printOperationHtml);
ipcMain.handle('hse:print-current-page', () => new Promise(resolve => { if (!mainWindow) return resolve({ok:false,error:'پنجره اصلی در دسترس نیست.'}); mainWindow.webContents.print({silent:false,printBackground:true},(success,failureReason)=>resolve({ok:success,error:failureReason||null})); }));
ipcMain.handle('hse:open-reports-folder', openReportsFolder);
ipcMain.handle('hse:save-state', saveState);
ipcMain.handle('hse:backup-status', backupStatus);
ipcMain.handle('hse:choose-backup-folder', chooseBackupFolder);
ipcMain.handle('hse:create-backup', createBackup);

app.whenReady().then(() => {
  loadLatestStateCache();
  installMenu();
  setInterval(() => { if (latestStateJson) createBackup(null, false); }, BACKUP_INTERVAL_MS);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
