// The desktop app. It starts the local server, then shows the dashboard in its
// own window. Phones still open the page in their own browser; this app is for
// the laptop. The server runs on Electron's own copy of Node, so the app needs
// no separate Node install.

const { app, BrowserWindow, shell, dialog, Menu, session, ipcMain } = require('electron');
const { autoUpdater } = require('electron-updater');
const { spawn, spawnSync } = require('node:child_process');
const dgram = require('node:dgram');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { checkLocalNetwork, SETTINGS_URL } = require('./local-network.cjs');
const { certFile, keyFile, publicDomainFile, readPublicDomain } = require('./public-domain.cjs');
const { restartServer: restartServerProcess } = require('./server-lifecycle.cjs');
const { setupUpdater } = require('./updater.cjs');

const ROOT = path.join(__dirname, '..');
const HTTP_PORT = Number(process.env.PORT_HTTP || 8080);
const CONSOLE_URL = `http://127.0.0.1:${HTTP_PORT}/console`;
const HEADLESS = process.argv.includes('--hidden');

let server = null;
let win = null;
let serverError = '';

function fetchInfo() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${HTTP_PORT}/api/info`, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function serverIsUp() {
  return Boolean(await fetchInfo());
}

async function waitForServer(timeout = 25000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await serverIsUp()) return true;
    // The server stopped before it answered. Do not wait for the full timeout.
    if (!server) return false;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// In the built app, the certificates must live outside the app bundle, because
// the bundle cannot be written to.
function certDir() {
  return app.isPackaged ? path.join(app.getPath('userData'), 'certs') : path.join(ROOT, 'certs');
}

// A packed app keeps this script outside the archive, so bash can read it.
function scriptPath(name) {
  const p = path.join(ROOT, name);
  return app.isPackaged ? p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`) : p;
}

function hasCert() {
  const dir = certDir();
  return fs.existsSync(certFile(dir)) && fs.existsSync(keyFile(dir));
}

function makeCert() {
  if (process.platform === 'win32') return false;
  const out = spawnSync('bash', [scriptPath('make-cert.sh')], {
    // Not ROOT: in a built app that path is inside the archive, which a new
    // process cannot use as its working folder.
    cwd: app.getPath('userData'),
    stdio: 'inherit',
    env: { ...process.env, CERT_DIR: certDir() },
  });
  return out.status === 0 && hasCert();
}

function startServer() {
  serverError = '';
  const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
    cwd: app.getPath('userData'),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', BEAM_CERT_DIR: certDir() },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server = child;
  child.stdout.on('data', (d) => process.stdout.write(`[server] ${d}`));
  child.stderr.on('data', (d) => {
    serverError = (serverError + String(d)).slice(-1600);
    process.stderr.write(`[server] ${d}`);
  });
  child.on('exit', (code) => {
    if (code) console.error(`[server] stopped with code ${code}`);
    if (server === child) server = null;
  });
}

function stopServer() {
  const child = server;
  server = null;
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    if (child.exitCode !== null || child.signalCode !== null) {
      finish();
      return;
    }
    child.once('exit', finish);
    try {
      child.kill();
    } catch {
      finish();
      return;
    }
    setTimeout(finish, 2000).unref?.();
  });
}

async function ensureServer() {
  // A server may already be running from `npm start`. Use it, do not fail.
  if (await serverIsUp()) return true;

  const dir = certDir();
  const publicSetting = readPublicDomain(dir);
  if (publicSetting.error) {
    dialog.showErrorBox(
      'Lifepoint Beam',
      `The public-domain HTTPS setting is not valid.\n\n${publicSetting.error}\n\nFix ${publicSetting.source || publicDomainFile(dir)}, then open the app again.`,
    );
    return false;
  }

  if (publicSetting.domain) {
    // In public-domain mode, use the public certificate the host placed here.
    // Never make or renew a local certificate in its place.
    if (!hasCert()) {
      dialog.showErrorBox(
        'Lifepoint Beam',
        `Public-domain HTTPS is on for ${publicSetting.domain}, but the public certificate is missing.\n\n` +
          `Put the public certificate chain in:\n${certFile(dir)}\n\n` +
          `and its private key in:\n${keyFile(dir)}\n\n` +
          'Do not run make-cert.sh in this mode.',
      );
      return false;
    }
  } else if (!hasCert() && !makeCert()) {
    dialog.showErrorBox(
      'Lifepoint Beam',
      'The certificate could not be made.\n\nRun this once in the app folder:\n\n  bash make-cert.sh',
    );
    return false;
  }

  startServer();
  if (await waitForServer()) return true;

  const detail = serverError.trim();
  dialog.showErrorBox(
    'Lifepoint Beam',
    detail
      ? `The local server did not start.\n\n${detail}`
      : 'The local server did not start. Another program may be using port 8080.',
  );
  return false;
}

// Restart the server after the dashboard saves new domain settings. An
// external server from `npm start` cannot be restarted from here.
async function restartServer() {
  return restartServerProcess({
    hasServer: Boolean(server),
    stopServer,
    serverIsUp,
    ensureServer,
    reload: () => {
      if (win && !win.isDestroyed()) win.reload();
    },
  });
}

// The installed app checks GitHub Releases for a new version and tells the
// dashboard. The dashboard shows the state in Settings.
function sendUpdateStatus(status) {
  if (win && !win.isDestroyed()) win.webContents.send('updater:status', status);
}

// macOS 15 and later ask for Local Network access the first time an app uses
// the local network. Make that question come when the app opens, before the
// first phone joins, so video works at once. A UDP connect to the laptop's own
// LAN address starts the question and sends no data. Packaged builds only:
// a copy started from Terminal is exempt from the question.
function askForLocalNetwork() {
  if (process.platform !== 'darwin' || !app.isPackaged) return;
  fetchInfo().then((info) => {
    const ip = info?.lanIp || '';
    if (!ip || ip === '127.0.0.1') return;
    const sock = dgram.createSocket('udp4');
    const done = () => {
      try { sock.close(); } catch { /* already closed */ }
    };
    sock.on('error', done);
    sock.connect(9, ip, () => setTimeout(done, 500));
  });
}

function openLocalNetworkSettings() {
  if (process.platform !== 'darwin') return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      const child = spawn('/usr/bin/open', ['-n', '-b', 'com.apple.systempreferences', SETTINGS_URL], { stdio: 'ignore' });
      child.once('error', () => resolve(false));
      child.once('exit', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

function buildMenu() {
  const template = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    {
      label: 'View',
      submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: !HEADLESS,
    backgroundColor: '#0b0d10',
    title: 'Lifepoint Beam',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // The NDI feed keeps running when the window is behind another window.
      backgroundThrottling: false,
    },
  });

  // Output windows open from the dashboard. Keep them inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`http://127.0.0.1:${HTTP_PORT}`)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { backgroundColor: '#000000', autoHideMenuBar: true },
      };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  // The dashboard must never leave the local server.
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${HTTP_PORT}`)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[app] page did not load: ${description} (${code}) ${url}`);
  });

  win.loadURL(CONSOLE_URL);
  win.on('closed', () => {
    win = null;
  });
}

// Web MIDI is only for the local dashboard page. The MIDI clock and notes stay
// on this laptop; phones and other pages never get MIDI access.
function isLocalOrigin(url) {
  return url === `http://127.0.0.1:${HTTP_PORT}` || url === `http://localhost:${HTTP_PORT}` ||
    url.startsWith(`http://127.0.0.1:${HTTP_PORT}/`) || url.startsWith(`http://localhost:${HTTP_PORT}/`);
}

app.whenReady().then(async () => {
  ipcMain.handle('beam:check-local-network', () =>
    checkLocalNetwork({ platform: process.platform, packaged: app.isPackaged }));
  ipcMain.handle('beam:open-local-network-settings', () => openLocalNetworkSettings());
  ipcMain.handle('beam:restart-server', (event) => {
    const url = event.senderFrame?.url || event.sender?.getURL?.() || '';
    if (!isLocalOrigin(url)) return { ok: false, error: 'Not allowed' };
    return restartServer();
  });
  setupUpdater({
    app,
    ipcMain,
    autoUpdater,
    sendStatus: sendUpdateStatus,
    isAllowed: (event) => isLocalOrigin(event.senderFrame?.url || event.sender?.getURL?.() || ''),
  });
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (permission === 'midi' || permission === 'midiSysex') {
      callback(isLocalOrigin(details?.requestingUrl || webContents?.getURL() || ''));
      return;
    }
    callback(true);
  });
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (permission === 'midi' || permission === 'midiSysex') return isLocalOrigin(requestingOrigin);
    return true;
  });
  buildMenu();
  const ok = await ensureServer();
  if (!ok) {
    app.quit();
    return;
  }
  createWindow();
  askForLocalNetwork();
  app.on('activate', () => {
    if (!win) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopServer();
  app.quit();
});

app.on('before-quit', () => {
  stopServer();
});
