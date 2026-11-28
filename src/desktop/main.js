import { app, BrowserWindow, Tray, Menu, clipboard, nativeImage, shell } from 'electron';
import { startServer } from '../server/index.js';

let mainWindow = null;
let tray = null;
let serverInstance = null;
let isQuitting = false;

// Clean 16x16 dark-navy cyan globe icon (embedded SVG -> Data URL, zero external asset errors)
const TRAY_SVG = `data:image/svg+xml;base64,${Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="8" fill="#16213e"/>
    <circle cx="16" cy="16" r="10" fill="none" stroke="#4fc3f7" stroke-width="2.4"/>
    <ellipse cx="16" cy="16" rx="4.5" ry="10" fill="none" stroke="#7c4dff" stroke-width="2"/>
    <line x1="6" y1="16" x2="26" y2="16" stroke="#4fc3f7" stroke-width="2"/>
  </svg>`
).toString('base64')}`;

function createMainWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 820,
    minHeight: 560,
    title: 'Global File Manager',
    backgroundColor: '#0f0f0f',
    autoHideMenuBar: true,
    icon: nativeImage.createFromDataURL(TRAY_SVG),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadURL(url);

  // Minimize silently to System Tray / Menu Bar when window is closed
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function buildTrayMenu() {
  const info = serverInstance?.getServerInfo();
  const auth = serverInstance?.getAuthSummary();
  const pinLabel = auth?.pinEnabled ? `PIN: ${auth.pin} (ON)` : 'PIN: Disabled';

  return Menu.buildFromTemplate([
    { label: 'Global File Manager', enabled: false },
    { label: `LAN: ${info?.url || 'Starting...'}`, enabled: false },
    { label: pinLabel, enabled: false },
    { type: 'separator' },
    {
      label: 'Open Global File Manager',
      click: () => {
        if (!mainWindow) return;
        mainWindow.show();
        mainWindow.focus();
      }
    },
    {
      label: 'Copy Wi-Fi Address',
      click: () => {
        if (info?.url) clipboard.writeText(info.url);
      }
    },
    {
      label: 'Open in Web Browser',
      click: () => {
        if (info?.port) shell.openExternal(`http://localhost:${info.port}`);
      }
    },
    { type: 'separator' },
    {
      label: 'Quit Global File Manager',
      click: () => {
        isQuitting = true;
        serverInstance?.stop();
        app.quit();
      }
    }
  ]);
}

function createTray() {
  const icon = nativeImage.createFromDataURL(TRAY_SVG).resize({ width: 18, height: 18 });
  tray = new Tray(icon);
  tray.setToolTip('Global File Manager — Running on Wi-Fi');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) mainWindow.focus();
    else mainWindow.show();
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    serverInstance = await startServer(8080);
    createMainWindow('http://localhost:8080');
    createTray();

    app.on('activate', () => {
      if (mainWindow) mainWindow.show();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    serverInstance?.stop();
  });
}
