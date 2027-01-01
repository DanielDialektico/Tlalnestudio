const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const isDev = !app.isPackaged && process.env.TLALNE_DEV === '1';
// Cada inicio usa su propio puerto y su propia clave: el motor rechaza todo lo que no venga de esta ventana.
const WORKER_TOKEN = crypto.randomBytes(32).toString('hex');
const TOKEN_HEADER = 'X-Tlalne-Token';
let workerUrl = 'http://127.0.0.1:8765';
let mainWindow = null;
let workerProcess = null;

function resolveRepoRoot() {
  if (app.isPackaged) {
    // In unpacked/portable build (apps/desktop/release/win-unpacked/Tlalnestudio.exe),
    // repo root is 4 levels above execPath; also check cwd and bundled resourcesPath.
    const candidates = [
      path.resolve(process.resourcesPath, 'worker'),
      path.resolve(path.dirname(process.execPath), '..', '..', '..', '..'),
      path.resolve(path.dirname(process.execPath), '..', '..', '..'),
      path.resolve(path.dirname(process.execPath)),
      process.cwd(),
      path.resolve(__dirname, '..', '..', '..'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(path.join(c, 'services', 'media-ai-worker'))) return c;
      if (fs.existsSync(path.join(c, 'pyproject.toml'))) return c;
    }
  }
  return path.resolve(__dirname, '..', '..', '..');
}

function resolveWorkerDir() {
  const root = resolveRepoRoot();
  const direct = path.join(root, 'services', 'media-ai-worker');
  if (fs.existsSync(direct)) return direct;
  if (fs.existsSync(path.join(root, 'pyproject.toml'))) return root;
  const resWorker = path.join(process.resourcesPath || '', 'media-ai-worker');
  if (fs.existsSync(resWorker)) return resWorker;
  return direct;
}

function buildAugmentedEnv() {
  const env = { ...process.env };
  const localApp = process.env.LOCALAPPDATA || '';
  const userProfile = process.env.USERPROFILE || '';
  const extra = [
    path.join(localApp, 'Programs', 'ffmpeg', 'bin'),
    path.join(localApp, 'Programs', 'nodejs'),
    path.join(localApp, 'Microsoft', 'WinGet', 'Links'),
    path.join(userProfile, '.cargo', 'bin'),
  ].filter((p) => p && fs.existsSync(p));
  env.PATH = [...extra, env.PATH || ''].join(path.delimiter);
  return env;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function pingWorker() {
  return new Promise((resolve) => {
    const req = http.get(`${workerUrl}/health`, { timeout: 1200, headers: { [TOKEN_HEADER]: WORKER_TOKEN } }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureWorkerRunning() {
  const port = await findFreePort();
  workerUrl = `http://127.0.0.1:${port}`;

  const workerDir = resolveWorkerDir();
  if (!fs.existsSync(workerDir)) {
    return false;
  }

  const env = buildAugmentedEnv();
  env.TLALNE_WORKER_TOKEN = WORKER_TOKEN;
  env.TLALNE_EXIT_WITH_PARENT = '1';
  const venvPython = path.join(workerDir, '.venv', 'Scripts', 'python.exe');
  const cmd = fs.existsSync(venvPython) ? venvPython : 'uv';
  const args = fs.existsSync(venvPython)
    ? ['-m', 'uvicorn', 'tlalne_worker.main:app', '--host', '127.0.0.1', '--port', String(port)]
    : ['run', '--directory', workerDir, 'uvicorn', 'tlalne_worker.main:app', '--host', '127.0.0.1', '--port', String(port)];

  workerProcess = spawn(cmd, args, {
    cwd: workerDir,
    env,
    windowsHide: true,
    // La entrada abierta permite que el motor se cierre solo si la app termina de golpe.
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  workerProcess.stdin.on('error', () => {});
  workerProcess.on('error', () => {
    workerProcess = null;
  });

  workerProcess.on('exit', () => {
    workerProcess = null;
  });

  for (let i = 0; i < 30; i++) {
    if (await pingWorker()) return true;
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

function stopWorker() {
  if (!workerProcess) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(workerProcess.pid), '/f', '/t'], { windowsHide: true });
    } else {
      workerProcess.kill('SIGTERM');
    }
  } catch {
    // Ignore cleanup errors
  }
  workerProcess = null;
}

// --- Protección del proyecto: guardado, copia de recuperación y aviso al cerrar ---

const PROJECT_EXT = /\.(tlalne|json)$/i;
// Solo se sobrescriben sin preguntar archivos que la persona eligió en un diálogo.
const knownProjectPaths = new Set();
let unsaved = { dirty: false, name: '' };
let closing = false;
let askingToClose = false;

const recoveryPath = () => path.join(app.getPath('userData'), 'recuperacion.json');

/** Escribe completo en un temporal y luego reemplaza, para no dejar nunca un archivo a medias. */
function writeFileAtomic(filePath, content) {
  const tmp = `${filePath}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    // En Windows un antivirus u OneDrive puede impedir el reemplazo por un momento.
    fs.copyFileSync(tmp, filePath);
    fs.rmSync(tmp, { force: true });
  }
}

function clearRecovery() {
  fs.rmSync(recoveryPath(), { force: true });
}

function requestSaveFromWindow() {
  return new Promise((resolve) => {
    ipcMain.once('tlalne:saveBeforeCloseResult', (_event, ok) => resolve(ok === true));
    mainWindow.webContents.send('tlalne:saveBeforeClose');
  });
}

async function askBeforeClose() {
  if (askingToClose) return;
  askingToClose = true;
  try {
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: 'Cambios sin guardar',
      message: `¿Guardar los cambios de «${unsaved.name}» antes de cerrar?`,
      detail: 'Si no los guardas, se perderán.',
      buttons: ['Guardar', 'No guardar', 'Cancelar'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (!mainWindow || response === 2) return;
    if (response === 0 && !(await requestSaveFromWindow())) return;
    closing = true;
    if (response === 1) clearRecovery();
    mainWindow?.destroy();
  } finally {
    askingToClose = false;
  }
}

function createWindow() {
  closing = false;
  unsaved = { dirty: false, name: '' };
  const iconPath = path.join(__dirname, '..', 'dist', 'brand', 'isotipo-ia-512.png');
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 680,
    title: 'Tlalnestudio · Editor de Video Dialéktico',
    backgroundColor: '#0F0912',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
      additionalArguments: [`--tlalne-worker-url=${workerUrl}`],
    },
  });

  // Añade la clave a todo lo que la ventana pide al motor, incluidos <img>, <video> y <audio>.
  mainWindow.webContents.session.webRequest.onBeforeSendHeaders({ urls: [`${workerUrl}/*`] }, (details, callback) => {
    callback({ requestHeaders: { ...details.requestHeaders, [TOKEN_HEADER]: WORKER_TOKEN } });
  });

  // Soltar un archivo fuera de su zona o abrir un enlace no debe reemplazar el editor.
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  // Si la interfaz falla no puede guardar: se cierra sin preguntar y queda la copia de recuperación.
  mainWindow.webContents.on('render-process-gone', () => {
    unsaved.dirty = false;
  });

  mainWindow.on('close', (event) => {
    if (closing || !unsaved.dirty) return;
    event.preventDefault();
    void askBeforeClose();
  });

  Menu.setApplicationMenu(null);

  if (isDev) {
    mainWindow.loadURL('http://127.0.0.1:1420');
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Native Windows IPC handlers (instant path-based media import without HTTP upload!)
ipcMain.handle('tlalne:openMediaFiles', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Importar medios a Tlalnestudio',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Video, Audio e Imágenes', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'png', 'jpg', 'jpeg', 'webp'] },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('tlalne:openProjectFile', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Abrir proyecto (.tlalne, .otio, Premiere .xml o .prproj)',
    properties: ['openFile'],
    filters: [
      { name: 'Proyectos de video', extensions: ['tlalne', 'json', 'otio', 'xml', 'prproj'] },
      { name: 'Todos los archivos', extensions: ['*'] },
    ],
  });
  if (res.canceled || res.filePaths.length === 0) return null;
  const filePath = res.filePaths[0];
  if (PROJECT_EXT.test(filePath)) knownProjectPaths.add(filePath);
  const base64 = fs.readFileSync(filePath).toString('base64');
  return { filePath: PROJECT_EXT.test(filePath) ? filePath : null, name: path.basename(filePath), base64 };
});

ipcMain.handle('tlalne:saveProjectFile', async (_event, { filePath, defaultName, content, saveAs }) => {
  let target = !saveAs && filePath && knownProjectPaths.has(filePath) ? filePath : null;
  if (!target) {
    const res = await dialog.showSaveDialog(mainWindow, {
      title: saveAs ? 'Guardar proyecto como' : 'Guardar proyecto',
      defaultPath: filePath || defaultName,
      filters: [{ name: 'Proyecto de Tlalnestudio', extensions: ['tlalne'] }],
    });
    if (res.canceled || !res.filePath) return null;
    target = res.filePath;
  }
  writeFileAtomic(target, content);
  knownProjectPaths.add(target);
  return target;
});

ipcMain.handle('tlalne:readRecovery', async () => {
  let raw;
  try {
    raw = fs.readFileSync(recoveryPath(), 'utf-8');
  } catch {
    return null;
  }
  try {
    const { projectPath } = JSON.parse(raw);
    if (typeof projectPath === 'string' && PROJECT_EXT.test(projectPath)) knownProjectPaths.add(projectPath);
  } catch {
    // Copia ilegible: la interfaz la ignora
  }
  return raw;
});

ipcMain.handle('tlalne:writeRecovery', async (_event, content) => {
  if (!closing) writeFileAtomic(recoveryPath(), content);
});

ipcMain.handle('tlalne:clearRecovery', async () => clearRecovery());

ipcMain.on('tlalne:setUnsavedChanges', (_event, state) => {
  unsaved = { dirty: Boolean(state?.dirty), name: String(state?.name ?? '') };
});

ipcMain.handle('tlalne:saveTextFile', async (_event, { defaultName, content, filters }) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Guardar archivo',
    defaultPath: defaultName,
    filters: filters || [{ name: 'Todos los archivos', extensions: ['*'] }],
  });
  if (res.canceled || !res.filePath) return null;
  fs.writeFileSync(res.filePath, content, 'utf-8');
  return res.filePath;
});

ipcMain.handle('tlalne:revealPath', async (_event, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
    return true;
  }
  return false;
});

ipcMain.handle('tlalne:getAppInfo', async () => ({
  isDesktop: true,
  platform: process.platform,
  version: app.getVersion(),
  workerUrl,
}));

// Una sola ventana: dos copias abiertas se pisarían la copia de recuperación.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  if (!isFirstInstance) return;
  await ensureWorkerRunning();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopWorker();
  if (process.platform !== 'darwin') app.quit();
});

// No en before-quit: la persona todavía puede cancelar el cierre.
app.on('will-quit', () => {
  stopWorker();
});
