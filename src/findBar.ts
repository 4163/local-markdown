import { WebContentsView } from 'electron';
import type { PageTheme } from './state.js';
import { attachTextMenu } from './textMenu.js';
import { RIM_INSET_PX, type RimmedWindowHandle } from './windowRim.js';

const FIND_BAR_WIDTH = 352;
const FIND_BAR_HEIGHT = 38;

export interface FindBarHost {
  readonly rim: RimmedWindowHandle;
  readonly filePath: string | null;
  findView: WebContentsView | null;
  findVisible: boolean;
  findOpenInFlight: Promise<void> | null;
}

export interface FindBarContext<T extends FindBarHost> {
  preloadPath: string;
  findUrl: string;
  isDarkTheme: () => boolean;
  getPageTheme: () => PageTheme;
  registerFindView: (webContentsId: number, entry: T) => void;
  unregisterFindView: (webContentsId: number) => void;
}

export function resolveFindBg(isDark: boolean): string {
  return isDark ? '#1e2024' : '#f8f9fb';
}

export function layoutFindBar(entry: FindBarHost): void {
  if (!entry.findView || !entry.findVisible || entry.rim.win.isDestroyed()) return;
  const [cw] = entry.rim.win.getContentSize();
  const width = Math.min(FIND_BAR_WIDTH, Math.max(200, cw - RIM_INSET_PX * 2 - 64));
  const x = Math.max(RIM_INSET_PX + 8, cw - RIM_INSET_PX - width - 54);
  entry.findView.setBounds({
    x,
    y: RIM_INSET_PX + 12,
    width,
    height: FIND_BAR_HEIGHT,
  });
}

export function closeFindBarInWindow(entry: FindBarHost): void {
  if (!entry.rim.webContents.isDestroyed()) {
    entry.rim.webContents.stopFindInPage('clearSelection');
  }
  if (entry.findView && entry.findVisible && !entry.rim.win.isDestroyed()) {
    entry.rim.win.contentView.removeChildView(entry.findView);
  }
  entry.findVisible = false;
  if (!entry.rim.webContents.isDestroyed()) {
    entry.rim.webContents.focus();
  }
}

export function destroyFindBarInWindow(
  entry: FindBarHost,
  unregisterFindView: (webContentsId: number) => void
): void {
  if (!entry.findView) return;
  unregisterFindView(entry.findView.webContents.id);
  if (!entry.findView.webContents.isDestroyed()) {
    entry.findView.webContents.close();
  }
  entry.findView = null;
  entry.findVisible = false;
}

export function openFindBarInWindow<T extends FindBarHost>(
  entry: T,
  ctx: FindBarContext<T>
): Promise<void> {
  if (entry.filePath === null || entry.rim.win.isDestroyed() || entry.rim.webContents.isDestroyed()) {
    return Promise.resolve();
  }
  if (entry.findOpenInFlight) {
    return entry.findOpenInFlight;
  }

  const pending = (async () => {
    let selectedText = '';
    try {
      const raw = await entry.rim.webContents.executeJavaScript(
        'window.getSelection ? window.getSelection().toString().trim() : ""'
      );
      if (typeof raw === 'string' && !raw.includes('\n') && raw.length <= 120) {
        selectedText = raw;
      }
    } catch {
      selectedText = '';
    }

    if (entry.rim.win.isDestroyed() || entry.filePath === null) return;

    if (entry.findView && entry.findView.webContents.isDestroyed()) {
      ctx.unregisterFindView(entry.findView.webContents.id);
      entry.findView = null;
      entry.findVisible = false;
    }

    if (!entry.findView) {
      const findView = new WebContentsView({
        webPreferences: {
          preload: ctx.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      findView.setBorderRadius(10);
      attachTextMenu(entry.rim.win, findView.webContents);
      findView.setBackgroundColor(resolveFindBg(ctx.isDarkTheme()));
      entry.findView = findView;
      ctx.registerFindView(findView.webContents.id, entry);

      findView.webContents.once('did-finish-load', () => {
        if (!entry.findVisible || entry.rim.win.isDestroyed() || findView.webContents.isDestroyed()) {
          return;
        }
        findView.webContents.focus();
        findView.webContents.send('app:open-find', {
          text: selectedText,
          theme: ctx.getPageTheme(),
        });
      });

      entry.findVisible = true;
      entry.rim.win.contentView.addChildView(findView);
      layoutFindBar(entry);
      void findView.webContents.loadURL(ctx.findUrl);
      return;
    }

    if (!entry.findVisible) {
      entry.findVisible = true;
      entry.rim.win.contentView.addChildView(entry.findView);
      layoutFindBar(entry);
    }

    if (!entry.findView.webContents.isLoading()) {
      entry.findView.webContents.focus();
      entry.findView.webContents.send('app:open-find', {
        text: selectedText,
        theme: ctx.getPageTheme(),
      });
    }
  })().finally(() => {
    if (entry.findOpenInFlight === pending) {
      entry.findOpenInFlight = null;
    }
  });

  entry.findOpenInFlight = pending;
  return pending;
}
