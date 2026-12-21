import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, protocol, session, webContents } from 'electron';
import type { NimiElectronCommandHandlerInput } from '@nimiplatform/kit/shell/electron/main';
import type { Workspace } from './workspace.js';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

// Bind user data, session data and temp to the Host profile Nimi Desktop
// prepared under the selected data root, before any session or window and
// before the rest of Kit loads: a module that failed to load first would
// leave Electron on its default paths in the OS user's profile.
try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronAppChromeHost,
  isAllowedElectronRendererUrl,
  registerNimiElectronAppAssetProtocolScheme,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const { openWorkspace } = await import('./workspace.js');

const DESKTOP_OPERATIONS = [
  'meetily.list',
  'meetily.get',
  'meetily.note',
  'meetily.rename',
  'meetily.summary',
  'meetily.summary.edit',
  'meetily.summary.edit-document',
  'meetily.create',
  'meetily.import',
  'meetily.import.cancel',
  'meetily.library.import',
  'meetily.attach',
  'meetily.export',
  'meetily.reveal',
  'meetily.audio.append',
  'meetily.audio.read',
  'meetily.transcribe',
  'meetily.retranscribe',
  'meetily.cancel',
] as const;

let workspace: Promise<Workspace> | undefined;
let lifetime: AbortController | undefined;
function closeWorkspace() {
  lifetime?.abort();
  lifetime = undefined;
  void workspace?.then(w => w.close(), () => {});
  workspace = undefined;
}

const APP_ID = 'io.github.nimiplatform.meetily';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.meetily';
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
const appIconPath = path.join(currentDir, process.platform === 'win32' ? 'app-icon.ico' : process.platform === 'darwin' ? 'app-icon-macos.png' : 'app-icon.png');
if (IS_PRODUCTION_BUNDLE && !existsSync(appIconPath)) throw new Error('Packaged App icon is missing.');
const windowIcon = existsSync(appIconPath) ? appIconPath : undefined;
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = pathToFileURL(path.join(appRoot, 'dist', 'index.html')).toString();
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];
let resettingRenderer = false;
let quitting = false;

app.setName('Meetily');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}
const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'Meetily', version: '0.5.0' },
  titleBarStyle: 'native',
  allowedRendererUrls,
  app,
  menu: {
    buildFromTemplate: template => Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
    setApplicationMenu: menu => Menu.setApplicationMenu(menu as Electron.Menu | null),
  },
});
registerNimiElectronAppAssetProtocolScheme(protocol);

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) app.dock?.setIcon(windowIcon);
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const signal = lifetime?.signal;
    if (!signal || signal.aborted || !request.userGesture || !request.audioRequested
      || !request.frame || request.frame.parent || !isAllowedElectronRendererUrl(request.frame.url, allowedRendererUrls)) {
      callback({});
      return;
    }
    try {
      const choice = await dialog.showMessageBox({
        type: 'question',
        title: 'Record system audio',
        message: 'Include sound playing on this computer in this meeting recording?',
        detail: 'Meetily uses only the audio. Screen video is discarded immediately.',
        buttons: ['Cancel', 'Include system audio'],
        defaultId: 0,
        cancelId: 0,
      });
      if (quitting || signal.aborted || choice.response !== 1 || request.frame.isDestroyed()) { callback({}); return; }
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      if (quitting || signal.aborted || request.frame.isDestroyed() || !sources[0]) { callback({}); return; }
      callback({ video: sources[0], audio: 'loopback' });
    } catch { callback({}); }
  }, { useSystemPicker: true });
  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    appCommandHandlers: Object.fromEntries(DESKTOP_OPERATIONS.map(command => [
      command,
      async ({ payload }: NimiElectronCommandHandlerInput) => {
        if (!workspace) throw new Error('Connect to Nimi to open your meeting library.');
        return (await workspace).run(command, payload);
      },
    ])),
    onSessionReady: services => {
      lifetime = new AbortController();
      workspace = openWorkspace(services, lifetime.signal);
    },
    onSessionInvalidated: () => { closeWorkspace(); resetAccountScopedRenderer(); },
  });
  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !resettingRenderer && BrowserWindow.getAllWindows().length === 0) app.quit();
});
app.on('before-quit', () => { quitting = true; closeWorkspace(); });

// A revoked/account-changed scope must not leave renderer timers or queued
// promises alive to use the rebound Host. This does not run on normal renewal.
function resetAccountScopedRenderer(): void {
  const windows = BrowserWindow.getAllWindows();
  if (quitting || windows.length === 0) return;
  resettingRenderer = true;
  try {
    for (const window of windows) window.destroy();
    void createMainWindow().catch((error: unknown) => {
      process.stderr.write(`[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}\n`);
    });
  } finally { resettingRenderer = false; }
}

async function createMainWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 360,
    minHeight: 560,
    title: 'Meetily',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  chromeHost.bindWindow(window);
  window.on('closed', () => {
    if (!resettingRenderer && BrowserWindow.getAllWindows().length === 0) {
      void workspace?.then(w => w.cancelPending(), () => {});
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedElectronRendererUrl(url, allowedRendererUrls)) event.preventDefault();
  });
  try {
    await window.loadURL(rendererUrl);
  } catch (error) {
    if (!window.isDestroyed()) throw error;
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevelopmentRendererArgument = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevelopmentRendererArgument) {
    throw new Error('The production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) throw new Error('Nimi development renderer URL is missing.');
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) return '';
  if (values.length !== 1) throw new Error('Nimi development renderer URL must be singular.');
  const selected = values[0];
  if (!selected) throw new Error('Nimi development renderer URL is missing.');
  const raw = selected.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())
    || !parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}
