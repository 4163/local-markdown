import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { DirectoryTreePayload } from './dirTree.js';
import type { FileAssocStatus } from './fileAssoc.js';
import type { PageTheme, RecentFileEntry, SidebarTab } from './state.js';

type RuntimeMessage = {
  action: string;
  data?: { key?: string; value?: unknown };
};

type MessageListener = (message: RuntimeMessage) => void;

type OpenFindPayload = {
  text: string;
  theme: PageTheme;
};

type FoundInPageResult = {
  activeMatchOrdinal: number;
  matches: number;
};

type BootDataPayload = {
  sidebarTab: SidebarTab;
  sidebarWidth: number;
  fileAssocStatus: FileAssocStatus;
  fileTree: DirectoryTreePayload | null;
};

type SwapDocumentPayload = {
  url: string;
  filePath: string;
  hash: string;
  content: string;
  isDark: boolean;
  pushHistory: boolean;
  rootChanged: boolean;
  fileTree: DirectoryTreePayload | null;
  isLiveReload?: boolean;
};

type EmptyStatePayload = {
  theme: PageTheme;
  recentFiles: RecentFileEntry[];
  fileAssocStatus: FileAssocStatus;
};

const messageListeners = new Set<MessageListener>();
let queuedFetchContent: string | null = null;

function dispatchToReaderListeners(message: RuntimeMessage): void {
  for (const listener of messageListeners) {
    try {
      listener(message);
    } catch (err) {
      console.error('md-reader message listener failed:', err);
    }
  }
}

function subscribeIpc<T>(channel: string, callback: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T) => {
    callback(payload);
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

ipcRenderer.on('md:message', (_event: IpcRendererEvent, message: RuntimeMessage) => {
  dispatchToReaderListeners(message);
});

// Allow dropping markdown files or folders onto any window (empty state or rendered doc).
window.addEventListener(
  'dragover',
  (event) => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
    }
  },
  true
);

window.addEventListener(
  'drop',
  (event) => {
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;

    const paths: string[] = [];
    for (const file of Array.from(files)) {
      const filePath = webUtils.getPathForFile(file);
      if (filePath) {
        paths.push(filePath);
      }
    }
    if (paths.length === 0) return;

    event.preventDefault();
    ipcRenderer.send('app:open-dropped-files', paths);
  },
  true
);

// Expose both the minimal chrome.* shim for md-reader and the empty-state bridge
// under one namespace so contextBridge never collides with Chromium's built-in window.chrome.
contextBridge.exposeInMainWorld('localMarkdown', {
  chromeShim: {
    storage: {
      local: {
        get(
          keys: string | string[] | null | undefined,
          callback?: (items: Record<string, unknown>) => void
        ): void {
          void ipcRenderer
            .invoke('md:storage-get', keys ?? null)
            .then((items) => {
              callback?.(items ?? {});
            })
            .catch((err) => {
              console.error('md-reader storage.get failed:', err);
              callback?.({});
            });
        },
        set(data: Record<string, unknown>, callback?: () => void): void {
          void ipcRenderer
            .invoke('md:storage-set', data ?? {})
            .then(() => {
              callback?.();
            })
            .catch((err) => {
              console.error('md-reader storage.set failed:', err);
              callback?.();
            });
        },
      },
    },
    runtime: {
      getURL(relPath: string): string {
        const clean = String(relPath ?? '').replace(/^\/+/, '');
        return `local-md://assets/${clean}`;
      },
      onMessage: {
        addListener(listener: MessageListener): void {
          if (typeof listener === 'function') {
            messageListeners.add(listener);
          }
        },
        removeListener(listener: MessageListener): void {
          messageListeners.delete(listener);
        },
      },
      sendMessage(message: RuntimeMessage, callback?: (response: unknown) => void): void {
        if (message?.action === 'fetch') {
          // Document swaps and live reloads push via applySwappedContent(); idle 500ms polls stay local.
          const content = queuedFetchContent;
          queuedFetchContent = null;
          void Promise.resolve(content ?? undefined).then((resolved) => {
            callback?.(resolved);
          });
          return;
        }
        void ipcRenderer
          .invoke('md:runtime-message', message)
          .then((response) => {
            callback?.(response);
          })
          .catch((err) => {
            console.error('md-reader runtime message failed:', err);
            callback?.(undefined);
          });
      },
    },
    i18n: {
      getUILanguage(): string {
        return navigator.language || 'en';
      },
    },
  },
  openFileDialog(): Promise<void> {
    return ipcRenderer.invoke('app:open-file-dialog');
  },
  findInPage(text: string, forward = true, findNext = false): void {
    ipcRenderer.send('app:find-in-page', {
      text: typeof text === 'string' ? text : '',
      forward: Boolean(forward),
      findNext: Boolean(findNext),
    });
  },
  stopFindInPage(): void {
    ipcRenderer.send('app:stop-find-in-page');
  },
  closeFindBar(): void {
    ipcRenderer.send('app:close-find-bar');
  },
  onOpenFind(callback: (payload: OpenFindPayload) => void): () => void {
    return subscribeIpc('app:open-find', callback);
  },
  onFoundInPage(callback: (result: FoundInPageResult) => void): () => void {
    return subscribeIpc('app:found-in-page', callback);
  },
  openFile(filePath: string): void {
    if (typeof filePath === 'string' && filePath.length > 0) {
      ipcRenderer.send('app:open-file', filePath);
    }
  },
  openRootFolder(): void {
    ipcRenderer.send('app:open-root-folder');
  },
  navigateToUrl(url: string, pushHistory = true): void {
    if (typeof url === 'string' && url.length > 0) {
      ipcRenderer.send('app:navigate-url', { url, pushHistory: Boolean(pushHistory) });
    }
  },
  getBootData(): BootDataPayload {
    return ipcRenderer.sendSync('app:get-boot-data');
  },
  setFileAssoc(register: boolean): Promise<FileAssocStatus> {
    return ipcRenderer.invoke('app:set-file-assoc', Boolean(register));
  },
  onFileAssocChanged(callback: (status: FileAssocStatus) => void): () => void {
    return subscribeIpc('app:file-assoc-changed', callback);
  },
  getSingleInstance(): Promise<boolean> {
    return ipcRenderer.invoke('app:get-single-instance');
  },
  setSingleInstance(enabled: boolean): void {
    ipcRenderer.send('app:set-single-instance', enabled);
  },
  onSingleInstanceChanged(callback: (enabled: boolean) => void): () => void {
    return subscribeIpc('app:single-instance-changed', callback);
  },
  notifyReadyToShow(): void {
    ipcRenderer.send('app:ready-to-show');
  },
  onSwapDocument(callback: (payload: SwapDocumentPayload) => void): () => void {
    return subscribeIpc('app:swap-document', callback);
  },
  applySwappedContent(content: string): void {
    queuedFetchContent = content;
    dispatchToReaderListeners({
      action: 'toggleRefresh',
      data: { key: 'refresh', value: true },
    });
  },
  dispatchReaderMessage(message: RuntimeMessage): void {
    dispatchToReaderListeners(message);
  },
  getGitDiff(): Promise<string | null> {
    return ipcRenderer.invoke('app:git-diff');
  },
  getFileTree(): Promise<DirectoryTreePayload | null> {
    return ipcRenderer.invoke('app:get-file-tree');
  },
  onFileTreeChanged(callback: (tree: DirectoryTreePayload) => void): () => void {
    return subscribeIpc('app:file-tree-changed', callback);
  },
  setSidebarTab(tab: SidebarTab): Promise<SidebarTab> {
    return ipcRenderer.invoke('app:set-sidebar-tab', tab);
  },
  setSidebarWidth(width: number): Promise<number> {
    return ipcRenderer.invoke('app:set-sidebar-width', width);
  },
  getInitialState(): Promise<EmptyStatePayload> {
    return ipcRenderer.invoke('app:get-empty-state');
  },
  onThemeChanged(callback: (theme: PageTheme) => void): () => void {
    return subscribeIpc('app:theme-changed', callback);
  },
  onRecentFilesChanged(callback: (files: RecentFileEntry[]) => void): () => void {
    return subscribeIpc('app:recent-files-changed', callback);
  },
});
