import fs from 'node:fs';
import path from 'node:path';
import { normalizePathKey } from './dirTree.js';

export type PageTheme = 'auto' | 'light' | 'dark';
export type SidebarTab = 'files' | 'outline';

export interface ReaderSettings {
  enable: boolean;
  refresh: boolean;
  centered: boolean;
  hiddenSide: boolean;
  pageTheme: PageTheme;
  mdPlugins?: string[];
  language?: string;
}

export interface RecentFileEntry {
  path: string;
  name: string;
  dir: string;
}

interface PersistedState {
  reader: ReaderSettings;
  singleInstance: boolean;
  recentFiles: string[];
  sidebarTab: SidebarTab;
  lastOpenDir: string | null;
}

const MAX_RECENT_FILES = 6;
const STATE_FILENAME = 'state.json';

const DEFAULT_READER_SETTINGS: ReaderSettings = {
  enable: true,
  refresh: true,
  centered: true,
  hiddenSide: false,
  pageTheme: 'auto',
};

export function isPageTheme(value: unknown): value is PageTheme {
  return value === 'auto' || value === 'light' || value === 'dark';
}

export function isSidebarTab(value: unknown): value is SidebarTab {
  return value === 'files' || value === 'outline';
}

export function cyclePageTheme(current: PageTheme, resolvedDark = false): 'light' | 'dark' {
  if (current === 'dark') return 'light';
  if (current === 'light') return 'dark';
  return resolvedDark ? 'light' : 'dark';
}

export class AppStateStore {
  private readonly filePath: string;
  private state: PersistedState;
  private dirEnsured = false;
  private writeSeq = 0;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, STATE_FILENAME);
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      const reader: ReaderSettings = {
        ...DEFAULT_READER_SETTINGS,
        ...(parsed.reader ?? {}),
        refresh: true,
      };
      if (!isPageTheme(reader.pageTheme)) {
        reader.pageTheme = 'auto';
      }
      const recentFiles = Array.isArray(parsed.recentFiles)
        ? parsed.recentFiles.filter((p): p is string => typeof p === 'string')
        : [];
      const sidebarTab: SidebarTab = isSidebarTab(parsed.sidebarTab) ? parsed.sidebarTab : 'files';
      const lastOpenDir =
        typeof parsed.lastOpenDir === 'string' && parsed.lastOpenDir.length > 0
          ? parsed.lastOpenDir
          : null;
      return {
        reader,
        singleInstance: parsed.singleInstance === true,
        recentFiles: recentFiles.slice(0, MAX_RECENT_FILES),
        sidebarTab,
        lastOpenDir,
      };
    } catch {
      return {
        reader: { ...DEFAULT_READER_SETTINGS },
        singleInstance: false,
        recentFiles: [],
        sidebarTab: 'files',
        lastOpenDir: null,
      };
    }
  }

  private save(): void {
    const tmpPath = `${this.filePath}.${process.pid}.${++this.writeSeq}.tmp`;
    try {
      if (!this.dirEnsured) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        this.dirEnsured = true;
      }
      fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure for a temp file that was never created or already moved.
      }
      console.error('Failed to persist state:', err);
    }
  }

  getReaderSettings(keys?: string | string[] | null): Record<string, unknown> {
    const source = this.state.reader as unknown as Record<string, unknown>;
    if (keys === null || keys === undefined) {
      return { ...source };
    }
    const list = Array.isArray(keys) ? keys : [keys];
    const result: Record<string, unknown> = {};
    for (const key of list) {
      if (key in source && source[key] !== undefined) {
        result[key] = source[key];
      }
    }
    return result;
  }

  getPageTheme(): PageTheme {
    return this.state.reader.pageTheme;
  }

  getSingleInstance(): boolean {
    return this.state.singleInstance;
  }

  setSingleInstance(enabled: boolean): void {
    if (this.state.singleInstance === enabled) return;
    this.state.singleInstance = enabled;
    this.save();
  }

  getSidebarTab(): SidebarTab {
    return this.state.sidebarTab;
  }

  setSidebarTab(tab: SidebarTab): SidebarTab {
    if (this.state.sidebarTab === tab) return tab;
    this.state.sidebarTab = tab;
    this.save();
    return tab;
  }

  getLastOpenDir(): string | undefined {
    const candidates = [
      ...(this.state.lastOpenDir ? [this.state.lastOpenDir] : []),
      ...this.state.recentFiles.map((filePath) => path.dirname(filePath)),
    ];
    for (const dir of candidates) {
      try {
        if (fs.statSync(dir).isDirectory()) {
          return dir;
        }
      } catch {
        // Ignore deleted directories and try next candidate.
      }
    }
    return undefined;
  }

  setLastOpenDir(dirPath: string): void {
    const resolved = path.resolve(dirPath);
    if (this.state.lastOpenDir === resolved) return;
    this.state.lastOpenDir = resolved;
    this.save();
  }

  getReaderSetting<K extends keyof ReaderSettings>(key: K): ReaderSettings[K] {
    return this.state.reader[key];
  }

  updateReaderSettings(patch: Record<string, unknown>): ReaderSettings {
    const prev = this.state.reader;
    const next = { ...prev };
    let changed = false;

    if (typeof patch.enable === 'boolean' && patch.enable !== prev.enable) {
      next.enable = patch.enable;
      changed = true;
    }
    if (typeof patch.centered === 'boolean' && patch.centered !== prev.centered) {
      next.centered = patch.centered;
      changed = true;
    }
    if (typeof patch.hiddenSide === 'boolean' && patch.hiddenSide !== prev.hiddenSide) {
      next.hiddenSide = patch.hiddenSide;
      changed = true;
    }
    if (isPageTheme(patch.pageTheme) && patch.pageTheme !== prev.pageTheme) {
      next.pageTheme = patch.pageTheme;
      changed = true;
    }
    if (Array.isArray(patch.mdPlugins)) {
      const filtered = patch.mdPlugins.filter((item): item is string => typeof item === 'string');
      const samePlugins =
        Array.isArray(prev.mdPlugins) &&
        prev.mdPlugins.length === filtered.length &&
        prev.mdPlugins.every((item, idx) => item === filtered[idx]);
      if (!samePlugins) {
        next.mdPlugins = filtered;
        changed = true;
      }
    }
    if (typeof patch.language === 'string' && patch.language !== prev.language) {
      next.language = patch.language;
      changed = true;
    }

    if (!changed) return prev;
    this.state.reader = next;
    this.save();
    return next;
  }

  recordRecentFile(filePath: string): void {
    const normalized = path.resolve(filePath);
    const key = normalizePathKey(normalized);
    const filtered = this.state.recentFiles.filter(
      (existing) => normalizePathKey(existing) !== key
    );
    const nextRecent = [normalized, ...filtered].slice(0, MAX_RECENT_FILES);
    const nextDir = path.dirname(normalized);
    const unchanged =
      this.state.lastOpenDir === nextDir &&
      nextRecent.length === this.state.recentFiles.length &&
      nextRecent.every((item, idx) => item === this.state.recentFiles[idx]);
    if (unchanged) return;
    this.state.recentFiles = nextRecent;
    this.state.lastOpenDir = nextDir;
    this.save();
  }

  getRecentFiles(): RecentFileEntry[] {
    const existing = this.state.recentFiles.filter((filePath) => {
      try {
        return fs.statSync(filePath).isFile();
      } catch {
        return false;
      }
    });
    if (existing.length !== this.state.recentFiles.length) {
      this.state.recentFiles = existing;
      this.save();
    }
    return existing.map((filePath) => ({
      path: filePath,
      name: path.basename(filePath),
      dir: path.dirname(filePath),
    }));
  }
}
