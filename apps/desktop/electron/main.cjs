const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const http = require('http');

const isDev = !app.isPackaged && process.env.TLALNE_DEV === '1';
const WORKER_URL = 'http://127.0.0.1:8765';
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

function pingWorker() {
  return new Promise((resolve) => {
    const req = http.get(`${WORKER_URL}/health`, { timeout: 1200 }, (res) => {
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
  if (await pingWorker()) {
    return true;
  }

  const workerDir = resolveWorkerDir();
  if (!fs.existsSync(workerDir)) {
    return false;
  }

  const env = buildAugmentedEnv();
  const venvPython = path.join(workerDir, '.venv', 'Scripts', 'python.exe');
  const cmd = fs.existsSync(venvPython) ? venvPython : 'uv';
  const args = fs.existsSync(venvPython)
    ? ['-m', 'uvicorn', 'tlalne_worker.main:app', '--host', '127.0.0.1', '--port', '8765']
    : ['run', '--directory', workerDir, 'uvicorn', 'tlalne_worker.main:app', '--host', '127.0.0.1', '--port', '8765'];

  workerProcess = spawn(cmd, args, {
    cwd: workerDir,
    env,
    windowsHide: true,
    stdio: 'ignore',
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

function createWindow() {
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
    },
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
  const base64 = fs.readFileSync(filePath).toString('base64');
  return { filePath, name: path.basename(filePath), base64 };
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
  workerUrl: WORKER_URL,
}));

app.whenReady().then(async () => {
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

app.on('before-quit', () => {
  stopWorker();
});
