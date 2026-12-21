import { execFile } from 'node:child_process';
import os from 'node:os';
import {
  BaseWindow,
  systemPreferences,
  View,
  WebContentsView,
  type BaseWindowConstructorOptions,
  type WebContents,
  type WebPreferences,
} from 'electron';

// Native inset window rim adapted from Tsubasa~ Cloud:
// 3px outer frame gap (BaseWindow background) + 1px border (View) around an
// inset WebContentsView with rounded corners so overlays and scrollbars stay
// clipped inside the rounded frame.
const RIM_GAP_PX = 3;
const RIM_BORDER_PX = 1;
const RIM_RADIUS_PX = 8;
export const RIM_INSET_PX = RIM_GAP_PX + RIM_BORDER_PX;

const BORDER_LIGHT = '#d0d7de';
const BORDER_DARK = '#30363d';

let accentOnTitleBars = false;
let accentLoaded = false;
let accentQueryInFlight: Promise<boolean> | null = null;
let accentRefreshQueued = false;
const activeRefreshers = new Set<() => void>();

// Windows 10 paints the focused dark title bar pure black; Windows 11 (build 22000+) uses #202020.
const IS_WINDOWS_11 =
  process.platform === 'win32' && Number(os.release().split('.')[2] ?? 0) >= 22000;

function readAccentOnTitleBars(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\DWM', '/v', 'ColorPrevalence'],
      { windowsHide: true },
      (err, stdout) => resolve(!err && /ColorPrevalence\s+REG_DWORD\s+0x1\b/.test(stdout))
    );
  });
}

function querySharedAccent(force = false): void {
  if (process.platform !== 'win32') {
    accentLoaded = true;
    return;
  }
  if (!force && accentLoaded) return;
  if (accentQueryInFlight) {
    if (force) accentRefreshQueued = true;
    return;
  }
  accentQueryInFlight = readAccentOnTitleBars().then((enabled) => {
    accentQueryInFlight = null;
    const changed = !accentLoaded || accentOnTitleBars !== enabled;
    accentLoaded = true;
    accentOnTitleBars = enabled;
    if (changed || force) {
      for (const refreshWindow of activeRefreshers) {
        refreshWindow();
      }
    }
    if (accentRefreshQueued) {
      accentRefreshQueued = false;
      querySharedAccent(true);
    }
    return enabled;
  });
}

function handleSystemColorChange(): void {
  querySharedAccent(true);
}

function registerWindowRefresher(refresh: () => void): void {
  if (activeRefreshers.size === 0 && process.platform === 'win32') {
    systemPreferences.on('accent-color-changed', handleSystemColorChange);
    systemPreferences.on('color-changed', handleSystemColorChange);
  }
  activeRefreshers.add(refresh);
}

function unregisterWindowRefresher(refresh: () => void): void {
  activeRefreshers.delete(refresh);
  if (activeRefreshers.size === 0 && process.platform === 'win32') {
    systemPreferences.removeListener('accent-color-changed', handleSystemColorChange);
    systemPreferences.removeListener('color-changed', handleSystemColorChange);
  }
}

function resolveTitleBarColor(isDark: boolean, isFocused: boolean): string {
  if (accentOnTitleBars && isFocused) {
    return `#${systemPreferences.getAccentColor().slice(0, 6)}`;
  }
  if (isDark) {
    if (!isFocused) return '#2b2b2b';
    return IS_WINDOWS_11 ? '#202020' : '#000000';
  }
  return '#ffffff';
}

export interface RimmedWindowHandle {
  win: BaseWindow;
  webContents: WebContents;
  refresh(): void;
}

export function createRimmedWindow(options: {
  windowOptions: BaseWindowConstructorOptions;
  webPreferences: WebPreferences;
  isDark: () => boolean;
  resolveContentBg: () => string;
}): RimmedWindowHandle {
  const { windowOptions, webPreferences, isDark, resolveContentBg } = options;
  const initialDark = isDark();

  const win = new BaseWindow({
    ...windowOptions,
    backgroundColor: resolveTitleBarColor(initialDark, true),
  });

  const borderView = new View();
  borderView.setBorderRadius(RIM_RADIUS_PX);
  borderView.setBackgroundColor(initialDark ? BORDER_DARK : BORDER_LIGHT);

  const contentView = new WebContentsView({ webPreferences });
  contentView.setBorderRadius(RIM_RADIUS_PX - RIM_BORDER_PX);
  contentView.setBackgroundColor(resolveContentBg());

  win.contentView.addChildView(borderView);
  win.contentView.addChildView(contentView);

  let lastW = -1;
  let lastH = -1;

  const layout = () => {
    if (win.isDestroyed()) return;
    const [cw, ch] = win.getContentSize();
    if (cw === lastW && ch === lastH) return;
    lastW = cw;
    lastH = ch;
    borderView.setBounds({
      x: RIM_GAP_PX,
      y: RIM_GAP_PX,
      width: Math.max(0, cw - RIM_GAP_PX * 2),
      height: Math.max(0, ch - RIM_GAP_PX * 2),
    });
    contentView.setBounds({
      x: RIM_INSET_PX,
      y: RIM_INSET_PX,
      width: Math.max(0, cw - RIM_INSET_PX * 2),
      height: Math.max(0, ch - RIM_INSET_PX * 2),
    });
  };

  const refresh = () => {
    if (win.isDestroyed()) return;
    const dark = isDark();
    win.setBackgroundColor(resolveTitleBarColor(dark, win.isFocused()));
    borderView.setBackgroundColor(dark ? BORDER_DARK : BORDER_LIGHT);
    contentView.setBackgroundColor(resolveContentBg());
  };

  layout();
  win.contentView.on('bounds-changed', layout);
  win.on('focus', refresh);
  win.on('blur', refresh);
  registerWindowRefresher(refresh);

  win.once('closed', () => {
    unregisterWindowRefresher(refresh);
    if (!contentView.webContents.isDestroyed()) {
      contentView.webContents.close();
    }
  });

  if (!accentLoaded) {
    setTimeout(() => querySharedAccent(false), 50).unref();
  }
  return { win, webContents: contentView.webContents, refresh };
}
