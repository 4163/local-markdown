import type { RimmedWindowHandle } from './windowRim.js';

export interface ShortcutTarget {
  readonly rim: RimmedWindowHandle;
  readonly filePath: string | null;
  readonly findVisible: boolean;
}

export interface ShortcutHandlers {
  onOpenFile: () => void;
  onOpenFind: () => void;
  onCloseFind: () => void;
  onCycleTheme: () => void;
  onToggleCentered: () => void;
}

export function attachWindowShortcuts(
  entry: ShortcutTarget,
  handlers: ShortcutHandlers
): void {
  const { win, webContents } = entry.rim;

  webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const primary = process.platform === 'darwin' ? input.meta : input.control;
    const key = input.key.toLowerCase();

    if (primary && !input.alt && !input.shift) {
      if (key === 'o') {
        event.preventDefault();
        handlers.onOpenFile();
        return;
      }
      if (key === 'f') {
        event.preventDefault();
        handlers.onOpenFind();
        return;
      }
      if (key === 'w') {
        event.preventDefault();
        if (!win.isDestroyed()) win.close();
        return;
      }
      if (key === 'r') {
        event.preventDefault();
        webContents.reload();
        return;
      }
      if (key === '=' || key === '+') {
        event.preventDefault();
        webContents.setZoomFactor(Math.min(3, +(webContents.getZoomFactor() + 0.1).toFixed(2)));
        return;
      }
      if (key === '-') {
        event.preventDefault();
        webContents.setZoomFactor(Math.max(0.5, +(webContents.getZoomFactor() - 0.1).toFixed(2)));
        return;
      }
      if (key === '0') {
        event.preventDefault();
        webContents.setZoomFactor(1);
        return;
      }
    }

    if (!primary && !input.alt && !input.shift && key === 'f5') {
      event.preventDefault();
      webContents.reload();
      return;
    }

    if (!primary && !input.alt && !input.shift && key === 'escape' && entry.findVisible) {
      event.preventDefault();
      handlers.onCloseFind();
      return;
    }

    if (input.alt && !primary && !input.shift) {
      if (key === 'arrowleft' && webContents.navigationHistory.canGoBack()) {
        event.preventDefault();
        webContents.navigationHistory.goBack();
        return;
      }
      if (key === 'arrowright' && webContents.navigationHistory.canGoForward()) {
        event.preventDefault();
        webContents.navigationHistory.goForward();
        return;
      }
    }

    if (input.alt && input.shift && !primary) {
      if (key === 't') {
        event.preventDefault();
        handlers.onCycleTheme();
        return;
      }
      if (entry.filePath === null) return;
      if (key === 'c') {
        event.preventDefault();
        handlers.onToggleCentered();
      }
    }
  });
}
