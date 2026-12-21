import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContentsView,
} from 'electron';
import {
  buildMarkdownFileTree,
  findDirectoryReadme,
  findInitialMarkdownFile,
  isPathInsideDir,
  isMarkdownFile,
  isViewableDocument,
  normalizePathKey,
} from './dirTree.js';
import { DirectoryTreeWatcher } from './dirTreeWatcher.js';
import {
  getFileAssocStatus,
  setFileAssocRegistered,
  type FileAssocStatus,
} from './fileAssoc.js';
import { ActiveFileWatcher } from './fileWatcher.js';
import { getGitDiff } from './gitDiff.js';
import {
  closeFindBarInWindow,
  destroyFindBarInWindow,
  layoutFindBar,
  openFindBarInWindow,
  resolveFindBg,
  type FindBarContext,
} from './findBar.js';
import {
  computeAssetVersion,
  EMPTY_URL,
  filePathToLocalUrl,
  FIND_URL,
  localUrlToFilePath,
  prefetchDocument,
  registerAppProtocol,
  SCHEME,
  warmAssetCache,
} from './protocol.js';
import { attachWindowShortcuts } from './shortcuts.js';
import { attachTextMenu } from './textMenu.js';
import {
  AppStateStore,
  cyclePageTheme,
  isPageTheme,
  isSidebarTab,
  type PageTheme,
  type SidebarTab,
} from './state.js';
import { createRimmedWindow, RIM_INSET_PX, type RimmedWindowHandle } from './windowRim.js';

const APP_NAME = 'Local Markdown';
const APP_USER_MODEL_ID = 'com.localmarkdown.app';
const FALLBACK_REVEAL_MS = 1500;
const DEFAULT_SIDEBAR_WIDTH = 260;
const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 560;

const ACTION_MAP: Record<string, string> = {
  enable: 'reload',
  refresh: 'toggleRefresh',
  centered: 'toggleCentered',
  mdPlugins: 'updateMdPlugins',
  pageTheme: 'updatePageTheme',
  hiddenSide: 'toggleSide',
};

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(MODULE_DIR, '..');
const PRELOAD_PATH = path.join(MODULE_DIR, 'preload.cjs');
const READER_DIR = path.join(MODULE_DIR, 'reader');
const EMPTY_DIR = path.join(MODULE_DIR, 'empty');
const APP_ICON_ICO_PATH = path.join(READER_DIR, 'images', 'icon.ico');
const APP_ICON_PNG_PATH = path.join(READER_DIR, 'images', 'logo-stroke.png');

// Prevent unstyled raw <pre> from flashing before md-reader mounts,
// without hiding <pre> when the user clicks md-reader's "Toggle raw" button.
const PRE_HIDE_CSS =
  'html:not([data-md-reader-theme-scheme-disabled]) body:not(.md-reader) > pre { visibility: hidden; }\n';

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

app.setName(APP_NAME);
if (process.platform === 'win32') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

interface ReaderWindow {
  rim: RimmedWindowHandle;
  watcher: ActiveFileWatcher;
  treeWatcher: DirectoryTreeWatcher;
  lastTreeJson: string | null;
  filePath: string | null;
  rootDir: string | null;
  readerMounted: boolean;
  navSeq: number;
  findView: WebContentsView | null;
  findVisible: boolean;
  findOpenInFlight: Promise<void> | null;
  reveal(): void;
}

const windowsByWebContentsId = new Map<number, ReaderWindow>();
const windowsByFindContentsId = new Map<number, ReaderWindow>();
let lastFocusedContentsId: number | undefined;

let stateStore: AppStateStore;
let sessionSidebarWidth = DEFAULT_SIDEBAR_WIDTH;
let cachedFileAssocStatus: FileAssocStatus = 'unavailable';
let fileAssocResolved = false;
let fileAssocInFlight: Promise<FileAssocStatus> | null = null;
let readerAssetVersion = '1';
let appIconPath: string | undefined;
let isAppInitialized = false;

const pendingOpenFiles: string[] = [];
const pendingSecondInstances: Array<{ commandLine: string[]; workingDirectory: string }> = [];
let pendingActivate = false;

function buildReaderBootstrapScript(
  assetVersion: string,
  bootData: {
    sidebarTab: SidebarTab;
    sidebarWidth: number;
    fileAssocStatus: FileAssocStatus;
  },
  readerSettings: Record<string, unknown>
): string {
  const versionLiteral = JSON.stringify(assetVersion);
  const bootLiteral = JSON.stringify(bootData);
  const settingsLiteral = JSON.stringify(readerSettings);
  const preHideLiteral = JSON.stringify(PRE_HIDE_CSS);
  return `(() => {
    const parent = document.head || document.documentElement;
    const v = ${versionLiteral};
    if (!document.getElementById('lm-pre-hide')) {
      const preHide = document.createElement('style');
      preHide.id = 'lm-pre-hide';
      preHide.textContent = ${preHideLiteral};
      parent.appendChild(preHide);

      for (const href of [
        '${SCHEME}://assets/content.css?v=' + v,
        '${SCHEME}://assets/overrides.css?v=' + v,
      ]) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        parent.appendChild(link);
      }
    }

    const bridge = window.localMarkdown;
    const shim = bridge && bridge.chromeShim;
    if (bridge && bridge.primeReaderSettings) {
      bridge.primeReaderSettings(${settingsLiteral});
    }
    if (shim) {
      const target = (window.chrome = window.chrome || {});
      target.storage = shim.storage;
      target.runtime = shim.runtime;
      target.i18n = shim.i18n;
    }

    const bootData = ${bootLiteral};
    window.__lmBootData = bootData;

    const bootTarget = document.body || document.documentElement;
    if (bootTarget) bootTarget.classList.add('lm-booting');
    const sideWidth = (bootData && bootData.sidebarWidth) || ${DEFAULT_SIDEBAR_WIDTH};
    document.documentElement.style.setProperty('--lm-side-width', sideWidth + 'px');
    if (document.body) {
      document.body.dataset.lmSideTab =
        bootData && bootData.sidebarTab === 'outline' ? 'outline' : 'files';
    }

    const loadScript = (src, isModule) =>
      new Promise((resolve, reject) => {
        const script = document.createElement('script');
        if (isModule) {
          script.type = 'module';
        } else {
          script.async = false;
        }
        script.src = src;
        script.addEventListener('load', () => resolve(), { once: true });
        script.addEventListener('error', () => reject(new Error('Failed to load ' + src)), {
          once: true,
        });
        parent.appendChild(script);
      });

    return Promise.all([
      loadScript('${SCHEME}://assets/content.js?v=' + v, false),
      loadScript('${SCHEME}://assets/enhance.js?v=' + v, true),
    ]);
  })();`;
}

function verifyReaderAssets(): void {
  const jsPath = path.join(READER_DIR, 'content.js');
  const cssPath = path.join(READER_DIR, 'content.css');
  if (!fs.existsSync(jsPath) || !fs.existsSync(cssPath)) {
    throw new Error('Missing built md-reader bundle in dist/reader/. Run "npm run build:reader" first.');
  }
  readerAssetVersion = computeAssetVersion(READER_DIR);
  appIconPath = fs.existsSync(APP_ICON_ICO_PATH)
    ? APP_ICON_ICO_PATH
    : fs.existsSync(APP_ICON_PNG_PATH)
      ? APP_ICON_PNG_PATH
      : undefined;
}

function formatWindowTitle(filePath: string | null, pageTitle?: string): string {
  const trimmed = pageTitle?.trim();
  if (trimmed) {
    return trimmed === APP_NAME ? APP_NAME : `${trimmed} - ${APP_NAME}`;
  }
  return filePath ? `${path.basename(filePath)} - ${APP_NAME}` : APP_NAME;
}

function resolveWindowForSender(senderId: number): ReaderWindow | undefined {
  return windowsByFindContentsId.get(senderId) ?? windowsByWebContentsId.get(senderId);
}

function resolveIsDarkTheme(): boolean {
  const choice = stateStore.getPageTheme();
  if (choice === 'dark') return true;
  if (choice === 'light') return false;
  return nativeTheme.shouldUseDarkColors;
}

function resolveContentBg(): string {
  return resolveIsDarkTheme() ? '#131415' : '#ffffff';
}

function mapThemeToNativeSource(theme: PageTheme): 'system' | 'light' | 'dark' {
  return theme === 'auto' ? 'system' : theme;
}

const findBarContext: FindBarContext<ReaderWindow> = {
  preloadPath: PRELOAD_PATH,
  findUrl: FIND_URL,
  isDarkTheme: resolveIsDarkTheme,
  getPageTheme: () => stateStore.getPageTheme(),
  registerFindView: (webContentsId, entry) => {
    windowsByFindContentsId.set(webContentsId, entry);
  },
  unregisterFindView: (webContentsId) => {
    windowsByFindContentsId.delete(webContentsId);
  },
};

function extractMarkdownArgs(argv: string[], cwd: string): string[] {
  const startIndex = app.isPackaged ? 1 : 2;
  const results: string[] = [];
  for (const rawArg of argv.slice(startIndex)) {
    if (!rawArg || rawArg.startsWith('-')) continue;
    const candidate = path.isAbsolute(rawArg) ? rawArg : path.resolve(cwd, rawArg);
    try {
      if (isViewableDocument(candidate) && fs.statSync(candidate).isFile()) {
        results.push(candidate);
      }
    } catch {
      // Ignore non-existent CLI arguments.
    }
  }
  return results;
}

function focusWindow(entry: ReaderWindow): void {
  const { win, webContents } = entry.rim;
  if (win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  if (!webContents.isDestroyed()) {
    webContents.focus();
  }
}

function broadcastRecentFiles(): void {
  const emptyTargets: ReaderWindow[] = [];
  for (const entry of windowsByWebContentsId.values()) {
    if (entry.filePath === null && !entry.rim.webContents.isDestroyed()) {
      emptyTargets.push(entry);
    }
  }
  if (emptyTargets.length === 0) return;

  const recent = stateStore.getRecentFiles();
  for (const entry of emptyTargets) {
    entry.rim.webContents.send('app:recent-files-changed', recent);
  }
}

function broadcastSetting(channel: string, value: FileAssocStatus | boolean): void {
  for (const entry of windowsByWebContentsId.values()) {
    if (!entry.rim.webContents.isDestroyed()) {
      entry.rim.webContents.send(channel, value);
    }
  }
}

function resolveFileAssocStatus(): Promise<FileAssocStatus> {
  if (fileAssocResolved) {
    return Promise.resolve(cachedFileAssocStatus);
  }
  if (fileAssocInFlight) {
    return fileAssocInFlight;
  }
  const pending = getFileAssocStatus(PACKAGE_ROOT).then((status) => {
    if (fileAssocInFlight === pending) {
      fileAssocInFlight = null;
    }
    const changed = status !== cachedFileAssocStatus;
    fileAssocResolved = true;
    cachedFileAssocStatus = status;
    if (changed) {
      broadcastSetting('app:file-assoc-changed', status);
    }
    return status;
  });
  fileAssocInFlight = pending;
  return pending;
}

function applyThemeChange(nextTheme: PageTheme, persist = true): void {
  if (persist) {
    stateStore.updateReaderSettings({ pageTheme: nextTheme });
  }
  nativeTheme.themeSource = mapThemeToNativeSource(nextTheme);
  const findBg = resolveFindBg(resolveIsDarkTheme());
  for (const entry of windowsByWebContentsId.values()) {
    entry.rim.refresh();
    if (entry.findView && !entry.findView.webContents.isDestroyed()) {
      entry.findView.setBackgroundColor(findBg);
      entry.findView.webContents.send('app:theme-changed', nextTheme);
    }
    if (entry.rim.webContents.isDestroyed()) continue;
    if (entry.filePath === null) {
      entry.rim.webContents.send('app:theme-changed', nextTheme);
    } else {
      entry.rim.webContents.send('md:message', {
        action: 'updatePageTheme',
        data: { key: 'pageTheme', value: nextTheme },
      });
    }
  }
}

function updateWindowRootDir(
  entry: ReaderWindow,
  filePath: string,
  force = false,
  explicitRootDir?: string
): void {
  if (explicitRootDir) {
    entry.rootDir = path.resolve(explicitRootDir);
    return;
  }
  if (force || !entry.rootDir || !isPathInsideDir(filePath, entry.rootDir)) {
    entry.rootDir = path.dirname(filePath);
  }
}

function pushLiveReload(entry: ReaderWindow, nextContent: string): void {
  if (!entry.filePath || !entry.readerMounted || entry.rim.webContents.isDestroyed()) return;
  entry.watcher.consumePending();
  entry.rim.webContents.send('app:swap-document', {
    url: filePathToLocalUrl(entry.filePath),
    filePath: entry.filePath,
    hash: '',
    content: nextContent,
    isDark: resolveIsDarkTheme(),
    pushHistory: false,
    rootChanged: false,
    fileTree: null,
    isLiveReload: true,
  });
}

function handleWatchedFileChange(entry: ReaderWindow, nextContent: string): void {
  pushLiveReload(entry, nextContent);
}

function handleDirectoryTreeChange(entry: ReaderWindow): void {
  if (!entry.rootDir || !entry.filePath || !entry.readerMounted || entry.rim.webContents.isDestroyed()) {
    return;
  }
  const tree = buildMarkdownFileTree(entry.rootDir, entry.filePath);
  const nextJson = JSON.stringify(tree);
  if (nextJson === entry.lastTreeJson) return;
  entry.lastTreeJson = nextJson;
  entry.rim.webContents.send('app:file-tree-changed', tree);
}

function resolveNavigableTarget(localPath: string): string | null {
  if (isViewableDocument(localPath)) {
    return localPath;
  }
  try {
    if (fs.statSync(localPath).isDirectory()) {
      return findDirectoryReadme(localPath);
    }
  } catch {
    return null;
  }
  return null;
}

function syncWindowTracking(
  entry: ReaderWindow,
  filePath: string,
  rootDir: string | null,
  options: { initialContent?: string; recordRecent?: boolean } = {}
): void {
  entry.watcher.watch(filePath, options.initialContent);
  entry.treeWatcher.watch(rootDir);
  if (options.recordRecent !== false) {
    stateStore.recordRecentFile(filePath);
    broadcastRecentFiles();
  }
}

function loadFileInWindow(
  entry: ReaderWindow,
  filePath: string,
  options: { reRoot?: boolean; rootDir?: string; pushHistory?: boolean; hash?: string } = {}
): void {
  const { reRoot = false, rootDir, pushHistory = true, hash = '' } = options;
  const resolved = path.resolve(filePath);
  try {
    if (!fs.statSync(resolved).isFile()) return;
  } catch {
    return;
  }

  const prevRoot = entry.rootDir;
  entry.filePath = resolved;
  updateWindowRootDir(entry, resolved, reRoot, rootDir);
  const rootChanged = entry.rootDir !== prevRoot;
  if (rootChanged) {
    entry.lastTreeJson = null;
  }

  if (!entry.rim.win.isDestroyed()) {
    entry.rim.win.setTitle(formatWindowTitle(resolved));
  }

  const nextUrl = filePathToLocalUrl(resolved) + hash;

  if (entry.readerMounted && !entry.rim.webContents.isDestroyed()) {
    try {
      if (entry.findVisible) closeFindBarInWindow(entry);
      const nextContent = fs.readFileSync(resolved, 'utf-8');
      syncWindowTracking(entry, resolved, entry.rootDir, { initialContent: nextContent });
      const fileTree =
        rootChanged && entry.rootDir ? buildMarkdownFileTree(entry.rootDir, resolved) : null;
      if (fileTree) {
        entry.lastTreeJson = JSON.stringify(fileTree);
      }
      entry.rim.webContents.send('app:swap-document', {
        url: nextUrl,
        filePath: resolved,
        hash,
        content: nextContent,
        isDark: resolveIsDarkTheme(),
        pushHistory,
        rootChanged,
        fileTree,
        isLiveReload: false,
      });
      return;
    } catch {
      // Fall back to full page load if reading failed.
    }
  }

  entry.readerMounted = false;
  void entry.rim.webContents.loadURL(nextUrl);
  const targetRoot = entry.rootDir;
  setImmediate(() => {
    if (entry.rim.win.isDestroyed() || entry.filePath !== resolved) return;
    syncWindowTracking(entry, resolved, targetRoot);
  });
}

function openFileSmart(
  filePath: string,
  targetWindow?: ReaderWindow,
  reRoot = false,
  rootDir?: string
): void {
  const resolved = path.resolve(filePath);
  const resolvedRoot = rootDir ? path.resolve(rootDir) : undefined;
  const targetKey = normalizePathKey(resolved);

  for (const existing of windowsByWebContentsId.values()) {
    if (existing.filePath && normalizePathKey(existing.filePath) === targetKey) {
      const desiredRoot = resolvedRoot ?? path.dirname(resolved);
      if (
        (reRoot || resolvedRoot) &&
        (!existing.rootDir || normalizePathKey(existing.rootDir) !== normalizePathKey(desiredRoot))
      ) {
        loadFileInWindow(existing, resolved, { reRoot: true, rootDir: resolvedRoot });
      }
      focusWindow(existing);
      return;
    }
  }

  if (targetWindow && !targetWindow.rim.win.isDestroyed()) {
    loadFileInWindow(targetWindow, resolved, { reRoot, rootDir: resolvedRoot });
    focusWindow(targetWindow);
    return;
  }

  for (const existing of windowsByWebContentsId.values()) {
    if (existing.filePath === null && !existing.rim.win.isDestroyed()) {
      loadFileInWindow(existing, resolved, { reRoot, rootDir: resolvedRoot });
      focusWindow(existing);
      return;
    }
  }

  createReaderWindow(resolved, resolvedRoot);
}

async function promptAndOpenFile(targetWindow?: ReaderWindow): Promise<void> {
  const parentWin =
    targetWindow && !targetWindow.rim.win.isDestroyed() ? targetWindow.rim.win : undefined;
  const defaultPath =
    stateStore.getLastOpenDir() ??
    (targetWindow?.filePath ? path.dirname(targetWindow.filePath) : undefined);
  const dialogOptions: Electron.OpenDialogOptions = {
    title: 'Open Markdown File',
    ...(defaultPath ? { defaultPath } : {}),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Markdown & Text Files', extensions: ['md', 'markdown', 'mkd', 'mdx', 'txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  };
  const result = parentWin
    ? await dialog.showOpenDialog(parentWin, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (result.canceled || result.filePaths.length === 0) return;
  stateStore.setLastOpenDir(path.dirname(result.filePaths[0]));
  openFileSmart(result.filePaths[0], targetWindow, true);
  for (const extraPath of result.filePaths.slice(1)) {
    openFileSmart(extraPath, undefined, true);
  }
}

function toggleCentered(entry: ReaderWindow): void {
  const nextValue = !stateStore.getReaderSetting('centered');
  stateStore.updateReaderSettings({ centered: nextValue });
  if (!entry.rim.webContents.isDestroyed()) {
    entry.rim.webContents.send('md:message', {
      action: ACTION_MAP.centered,
      data: { key: 'centered', value: nextValue },
    });
  }
}

function createReaderWindow(
  initialFilePath: string | null,
  initialRootDir?: string
): ReaderWindow {
  const rim = createRimmedWindow({
    windowOptions: {
      width: 1120 + RIM_INSET_PX * 2,
      height: 780 + RIM_INSET_PX * 2,
      minWidth: 520 + RIM_INSET_PX * 2,
      minHeight: 400 + RIM_INSET_PX * 2,
      show: false,
      title: formatWindowTitle(initialFilePath),
      ...(appIconPath ? { icon: appIconPath } : {}),
      autoHideMenuBar: true,
    },
    webPreferences: {
      preload: PRELOAD_PATH,
      additionalArguments: [`--lm-asset-v=${readerAssetVersion}`],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    isDark: resolveIsDarkTheme,
    resolveContentBg,
  });

  const { win, webContents } = rim;
  win.removeMenu();
  attachTextMenu(win, webContents);

  let revealed = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const showOnce = () => {
    if (revealed || win.isDestroyed()) return;
    revealed = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    win.show();
    if (!webContents.isDestroyed()) {
      webContents.focus();
    }
    if (!fileAssocResolved && !fileAssocInFlight) {
      setTimeout(() => void resolveFileAssocStatus(), 100).unref();
    }
  };
  fallbackTimer = setTimeout(showOnce, FALLBACK_REVEAL_MS);

  const initialResolved = initialFilePath ? path.resolve(initialFilePath) : null;
  const entry: ReaderWindow = {
    rim,
    watcher: new ActiveFileWatcher((content) => handleWatchedFileChange(entry, content)),
    treeWatcher: new DirectoryTreeWatcher(() => handleDirectoryTreeChange(entry)),
    lastTreeJson: null,
    filePath: initialResolved,
    rootDir: initialRootDir
      ? path.resolve(initialRootDir)
      : initialResolved
        ? path.dirname(initialResolved)
        : null,
    readerMounted: false,
    navSeq: 0,
    findView: null,
    findVisible: false,
    findOpenInFlight: null,
    reveal: showOnce,
  };
  windowsByWebContentsId.set(webContents.id, entry);

  win.on('focus', () => {
    lastFocusedContentsId = webContents.id;
  });
  win.contentView.on('bounds-changed', () => layoutFindBar(entry));

  webContents.on('dom-ready', () => {
    const seq = ++entry.navSeq;
    const currentUrl = webContents.getURL();
    const localPath = localUrlToFilePath(currentUrl);
    if (!localPath || !isViewableDocument(localPath)) {
      entry.filePath = null;
      entry.readerMounted = false;
      entry.lastTreeJson = null;
      entry.watcher.watch(null);
      entry.treeWatcher.watch(null);
      if (!win.isDestroyed()) {
        win.setTitle(APP_NAME);
      }
      return;
    }

    const alreadyRecorded =
      entry.filePath !== null && normalizePathKey(entry.filePath) === normalizePathKey(localPath);
    const prevRoot = entry.rootDir;
    entry.filePath = localPath;
    entry.readerMounted = false;
    updateWindowRootDir(entry, localPath);
    if (entry.rootDir !== prevRoot) {
      entry.lastTreeJson = null;
    }
    syncWindowTracking(entry, localPath, entry.rootDir, { recordRecent: !alreadyRecorded });
    if (!win.isDestroyed()) {
      win.setTitle(formatWindowTitle(localPath));
    }

    const isStale = () => webContents.isDestroyed() || entry.navSeq !== seq;
    const bootstrapScript = buildReaderBootstrapScript(
      readerAssetVersion,
      {
        sidebarTab: stateStore.getSidebarTab(),
        sidebarWidth: sessionSidebarWidth,
        fileAssocStatus: cachedFileAssocStatus,
      },
      stateStore.getReaderSettings(null)
    );

    void webContents
      .executeJavaScript(bootstrapScript)
      .then(() => {
        if (isStale()) return;
        entry.readerMounted = true;
        const pending = entry.watcher.consumePending();
        if (pending !== null) {
          pushLiveReload(entry, pending);
        }
      })
      .catch((err) => {
        if (isStale()) return;
        console.error('Failed to inject md-reader bundle:', err);
        showOnce();
      });
  });

  webContents.on('page-title-updated', (event, title) => {
    event.preventDefault();
    if (win.isDestroyed()) return;
    win.setTitle(formatWindowTitle(entry.filePath, title));
  });

  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
      void shell.openExternal(url);
      return { action: 'deny' };
    }
    const localPath = localUrlToFilePath(url);
    if (localPath) {
      const targetFile = resolveNavigableTarget(localPath);
      if (targetFile) {
        openFileSmart(targetFile);
      } else {
        void shell.openPath(localPath);
      }
    }
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
      event.preventDefault();
      void shell.openExternal(url);
      return;
    }
    const localPath = localUrlToFilePath(url);
    if (localPath) {
      const targetFile = resolveNavigableTarget(localPath);
      if (!targetFile) {
        event.preventDefault();
        void shell.openPath(localPath);
      } else if (targetFile !== localPath) {
        event.preventDefault();
        let hash = '';
        try {
          hash = new URL(url).hash;
        } catch {
          hash = '';
        }
        loadFileInWindow(entry, targetFile, { reRoot: false, pushHistory: true, hash });
      }
    }
  });

  webContents.on('found-in-page', (_event, result) => {
    if (entry.findView && !entry.findView.webContents.isDestroyed()) {
      entry.findView.webContents.send('app:found-in-page', {
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
      });
    }
  });

  attachWindowShortcuts(entry, {
    onOpenFile: () => {
      void promptAndOpenFile(entry);
    },
    onOpenFind: () => {
      void openFindBarInWindow(entry, findBarContext);
    },
    onCloseFind: () => {
      closeFindBarInWindow(entry);
    },
    onCycleTheme: () => {
      applyThemeChange(cyclePageTheme(stateStore.getPageTheme(), resolveIsDarkTheme()));
    },
    onToggleCentered: () => {
      toggleCentered(entry);
    },
  });

  win.on('closed', () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    destroyFindBarInWindow(entry, findBarContext.unregisterFindView);
    entry.watcher.close();
    entry.treeWatcher.close();
    windowsByWebContentsId.delete(webContents.id);
  });

  if (entry.filePath) {
    loadFileInWindow(entry, entry.filePath);
  } else {
    void webContents.loadURL(EMPTY_URL);
  }

  return entry;
}

function registerIpcHandlers(): void {
  ipcMain.handle(
    'md:storage-get',
    (_event: IpcMainInvokeEvent, keys: string | string[] | null) => {
      return stateStore.getReaderSettings(keys);
    }
  );

  ipcMain.handle('md:storage-set', (_event: IpcMainInvokeEvent, data: Record<string, unknown>) => {
    stateStore.updateReaderSettings(data);
    if (isPageTheme(data.pageTheme)) {
      applyThemeChange(data.pageTheme, false);
    }
    return data;
  });

  ipcMain.handle(
    'md:runtime-message',
    (
      event: IpcMainInvokeEvent,
      message: { action?: string; data?: { key?: string; value?: unknown } }
    ) => {
      if (!message || typeof message.action !== 'string') return undefined;

      if (message.action === 'storage' && message.data?.key) {
        const { key, value } = message.data;
        if (key === 'pageTheme' && isPageTheme(value)) {
          applyThemeChange(value);
          return message.data;
        }
        stateStore.updateReaderSettings({ [key]: value });
        const mappedAction = ACTION_MAP[key];
        if (mappedAction && !event.sender.isDestroyed()) {
          event.sender.send('md:message', {
            action: mappedAction,
            data: { key, value },
          });
        }
        return message.data;
      }

      return undefined;
    }
  );

  ipcMain.handle('app:open-file-dialog', (event: IpcMainInvokeEvent) => {
    const entry = windowsByWebContentsId.get(event.sender.id);
    return promptAndOpenFile(entry);
  });

  ipcMain.handle('app:get-empty-state', () => {
    void resolveFileAssocStatus();
    return {
      theme: stateStore.getPageTheme(),
      recentFiles: stateStore.getRecentFiles(),
      fileAssocStatus: cachedFileAssocStatus,
    };
  });

  ipcMain.handle('app:set-file-assoc', async (_event: IpcMainInvokeEvent, register: unknown) => {
    const status = await setFileAssocRegistered(PACKAGE_ROOT, Boolean(register));
    fileAssocResolved = true;
    cachedFileAssocStatus = status;
    broadcastSetting('app:file-assoc-changed', status);
    return status;
  });

  ipcMain.handle('app:get-single-instance', () => stateStore.getSingleInstance());

  ipcMain.on('app:set-single-instance', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') return;
    stateStore.setSingleInstance(enabled);
    broadcastSetting('app:single-instance-changed', enabled);
  });

  ipcMain.handle('app:git-diff', (event: IpcMainInvokeEvent) => {
    const entry = windowsByWebContentsId.get(event.sender.id);
    if (!entry?.filePath || !isMarkdownFile(entry.filePath) || entry.watcher.content === null) return null;
    return getGitDiff(entry.filePath, entry.watcher.content);
  });

  ipcMain.handle('app:get-file-tree', (event: IpcMainInvokeEvent) => {
    const entry = windowsByWebContentsId.get(event.sender.id);
    if (!entry?.filePath) return null;
    const rootDir = entry.rootDir ?? path.dirname(entry.filePath);
    const tree = buildMarkdownFileTree(rootDir, entry.filePath);
    entry.lastTreeJson = JSON.stringify(tree);
    return tree;
  });

  ipcMain.handle('app:set-sidebar-tab', (_event: IpcMainInvokeEvent, tab: unknown) => {
    if (!isSidebarTab(tab)) return stateStore.getSidebarTab();
    return stateStore.setSidebarTab(tab);
  });

  ipcMain.handle('app:set-sidebar-width', (_event: IpcMainInvokeEvent, width: unknown) => {
    if (typeof width === 'number' && Number.isFinite(width)) {
      sessionSidebarWidth = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(MAX_SIDEBAR_WIDTH, Math.round(width))
      );
    }
    return sessionSidebarWidth;
  });

  ipcMain.on('app:ready-to-show', (event: IpcMainEvent) => {
    const entry = windowsByWebContentsId.get(event.sender.id);
    entry?.reveal();
  });

  ipcMain.on(
    'app:navigate-url',
    (event: IpcMainEvent, payload: { url?: unknown; pushHistory?: unknown }) => {
      if (!payload || typeof payload.url !== 'string') return;
      const entry = windowsByWebContentsId.get(event.sender.id);
      if (!entry) return;
      const localPath = localUrlToFilePath(payload.url);
      if (!localPath) return;
      const targetFile = resolveNavigableTarget(localPath);
      if (!targetFile) {
        void shell.openPath(localPath);
        return;
      }
      let hash = '';
      try {
        hash = new URL(payload.url).hash;
      } catch {
        hash = '';
      }
      loadFileInWindow(entry, targetFile, {
        reRoot: false,
        pushHistory: payload.pushHistory !== false,
        hash,
      });
    }
  );

  ipcMain.on('app:open-root-folder', (event: IpcMainEvent) => {
    const entry = windowsByWebContentsId.get(event.sender.id);
    const rootDir = entry?.rootDir ?? (entry?.filePath ? path.dirname(entry.filePath) : null);
    if (!rootDir) return;
    try {
      if (fs.statSync(rootDir).isDirectory()) {
        void shell.openPath(rootDir);
      }
    } catch {
      // Ignore missing directory.
    }
  });

  ipcMain.on(
    'app:find-in-page',
    (
      event: IpcMainEvent,
      payload: { text?: unknown; forward?: unknown; findNext?: unknown }
    ) => {
      const entry = resolveWindowForSender(event.sender.id);
      if (!entry || entry.rim.webContents.isDestroyed()) return;
      const text = typeof payload?.text === 'string' ? payload.text : '';
      if (!text) {
        entry.rim.webContents.stopFindInPage('clearSelection');
        if (entry.findView && !entry.findView.webContents.isDestroyed()) {
          entry.findView.webContents.send('app:found-in-page', {
            activeMatchOrdinal: 0,
            matches: 0,
          });
        }
        return;
      }
      entry.rim.webContents.findInPage(text, {
        forward: payload?.forward !== false,
        findNext: Boolean(payload?.findNext),
      });
    }
  );

  ipcMain.on('app:stop-find-in-page', (event: IpcMainEvent) => {
    const entry = resolveWindowForSender(event.sender.id);
    if (entry && !entry.rim.webContents.isDestroyed()) {
      entry.rim.webContents.stopFindInPage('clearSelection');
    }
  });

  ipcMain.on('app:close-find-bar', (event: IpcMainEvent) => {
    const entry = resolveWindowForSender(event.sender.id);
    if (entry) {
      closeFindBarInWindow(entry);
    }
  });

  ipcMain.on('app:open-file', (event: IpcMainEvent, filePath: unknown) => {
    if (typeof filePath !== 'string' || !isViewableDocument(filePath)) return;
    const entry = windowsByWebContentsId.get(event.sender.id);
    openFileSmart(filePath, entry);
  });

  ipcMain.on('app:open-dropped-files', (event: IpcMainEvent, paths: unknown) => {
    if (!Array.isArray(paths)) return;
    const targets: Array<{ filePath: string; rootDir?: string }> = [];

    for (const rawPath of paths) {
      if (typeof rawPath !== 'string' || rawPath.length === 0) continue;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(rawPath);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        const initialFile = findInitialMarkdownFile(rawPath);
        if (initialFile) {
          targets.push({ filePath: initialFile, rootDir: path.resolve(rawPath) });
        }
        continue;
      }

      if (stat.isFile() && isViewableDocument(rawPath)) {
        targets.push({ filePath: path.resolve(rawPath) });
      }
    }

    if (targets.length === 0) return;
    const entry = windowsByWebContentsId.get(event.sender.id);
    openFileSmart(targets[0].filePath, entry, true, targets[0].rootDir);
    for (const extra of targets.slice(1)) {
      openFileSmart(extra.filePath, undefined, true, extra.rootDir);
    }
  });

  nativeTheme.on('updated', () => {
    if (stateStore.getPageTheme() !== 'auto') return;
    const findBg = resolveFindBg(resolveIsDarkTheme());
    for (const entry of windowsByWebContentsId.values()) {
      entry.rim.refresh();
      if (entry.findView && !entry.findView.webContents.isDestroyed()) {
        entry.findView.setBackgroundColor(findBg);
      }
    }
  });
}

function getLastActiveWindow(): ReaderWindow | undefined {
  const last = lastFocusedContentsId === undefined
    ? undefined
    : windowsByWebContentsId.get(lastFocusedContentsId);
  return last ?? windowsByWebContentsId.values().next().value;
}

function openLaunchedFile(filePath: string): void {
  const target = stateStore.getSingleInstance() ? getLastActiveWindow() : undefined;
  openFileSmart(filePath, target);
}

function handleSecondInstance(commandLine: string[], workingDirectory: string): void {
  const files = extractMarkdownArgs(commandLine, workingDirectory);
  if (files.length > 0) {
    for (const filePath of files) {
      openLaunchedFile(filePath);
    }
    return;
  }
  const existing = getLastActiveWindow();
  if (existing) {
    focusWindow(existing);
  } else {
    createReaderWindow(null);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (!isViewableDocument(filePath)) return;
    if (!isAppInitialized) {
      pendingOpenFiles.push(filePath);
      return;
    }
    openLaunchedFile(filePath);
  });

  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    if (!isAppInitialized) {
      pendingSecondInstances.push({ commandLine, workingDirectory });
      return;
    }
    handleSecondInstance(commandLine, workingDirectory);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (!isAppInitialized) {
      pendingActivate = true;
      return;
    }
    if (windowsByWebContentsId.size === 0) {
      createReaderWindow(null);
    }
  });

  // Overlap disk reads (state.json, asset verification, protocol cache warmup)
  // with Electron's internal app initialization.
  stateStore = new AppStateStore(app.getPath('userData'));
  let startupAssetError: unknown = null;
  try {
    verifyReaderAssets();
  } catch (err) {
    startupAssetError = err;
  }
  const initialCliFiles = extractMarkdownArgs(process.argv, process.cwd());
  if (!startupAssetError) {
    warmAssetCache({ emptyDir: EMPTY_DIR, readerDir: READER_DIR }, initialCliFiles.length > 0);
    for (const filePath of initialCliFiles) {
      prefetchDocument(filePath);
    }
  }

  void app
    .whenReady()
    .then(() => {
      if (startupAssetError) {
        throw startupAssetError;
      }
      nativeTheme.themeSource = mapThemeToNativeSource(stateStore.getPageTheme());

      registerAppProtocol({ emptyDir: EMPTY_DIR, readerDir: READER_DIR });
      registerIpcHandlers();
      isAppInitialized = true;

      const cliFiles = [...pendingOpenFiles.splice(0), ...initialCliFiles];
      for (const filePath of cliFiles) {
        openLaunchedFile(filePath);
      }

      for (const queued of pendingSecondInstances.splice(0)) {
        handleSecondInstance(queued.commandLine, queued.workingDirectory);
      }

      if (pendingActivate || windowsByWebContentsId.size === 0) {
        pendingActivate = false;
        if (windowsByWebContentsId.size === 0) {
          createReaderWindow(null);
        }
      }
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Fatal startup error:', err);
      dialog.showErrorBox(APP_NAME, `Failed to start ${APP_NAME}:\n\n${message}`);
      app.quit();
    });
}
