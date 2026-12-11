import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, Tray, Menu, clipboard, nativeImage, shell } from 'electron';
import { startServer } from '../server/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ICON_PATH = path.join(__dirname, 'icon.png');

let mainWindow = null;
let tray = null;
let serverInstance = null;
let isQuitting = false;

function loadAppIcon(size = 0) {
  const img = nativeImage.createFromPath(ICON_PATH);
  return size > 0 ? img.resize({ width: size, height: size }) : img;
}

function createMainWindow(url) {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 820,
    minHeight: 560,
    title: 'Global File Manager',
    backgroundColor: '#0f0f0f',
    autoHideMenuBar: true,
    icon: loadAppIcon(),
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
        if (info?.port) shell.openExternal(`http://127.0.0.1:${info.port}`);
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
  const icon = loadAppIcon(16);
  tray = new Tray(icon);
  tray.setToolTip('Global File Manager — Running on Wi-Fi');
  tray.setContextMenu(buildTrayMenu());
  tray.on('right-click', () => {
    tray.setContextMenu(buildTrayMenu());
  });
  tray.on('click', () => {
    tray.setContextMenu(buildTrayMenu());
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
    serverInstance = await startServer(8080, {
      onNetworkChange: () => {
        if (tray) tray.setContextMenu(buildTrayMenu());
      }
    });
    const activePort = serverInstance?.info?.port || 8080;
    createMainWindow(`http://127.0.0.1:${activePort}`);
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
