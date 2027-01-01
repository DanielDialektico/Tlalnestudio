// Prueba de integración del motor WebGL y los componentes reales en Chromium de Electron.
import { build } from 'vite';
import electron from 'electron';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = await mkdtemp(join(tmpdir(), 'tlalne-monitor-'));
try {
  await build({ build: {
    outDir: dir, emptyOutDir: false, minify: false,
    lib: { entry: 'tests/monitor.tsx', formats: ['iife'], name: 'MonitorTest', fileName: () => 'test.js' },
  }, define: { 'process.env.NODE_ENV': '"production"' } });
  await writeFile(join(dir, 'test.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'"><body><div id="root"></div><script src="test.js"></script></body>`);
  await writeFile(join(dir, 'test.cjs'), `
    const { app, BrowserWindow } = require('electron');
    app.setPath('userData', __dirname);
    app.whenReady().then(async () => {
      const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
      win.webContents.on('console-message', (event) => console.log(event.message));
      try {
        await win.loadFile('test.html');
        const result = await win.webContents.executeJavaScript('window.monitorResult');
        if (!result) throw Error('No se ejecutó la prueba');
        console.log(JSON.stringify(result));
        app.exit(0);
      } catch (err) { console.error(err); app.exit(1); }
    });
  `);
  const run = spawnSync(electron, [join(dir, 'test.cjs')], { cwd: dir, timeout: 90000, stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exitCode = run.status ?? 1;
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}
