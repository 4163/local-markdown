import fs from 'node:fs';
import path from 'node:path';
import { IGNORED_DIRS, normalizePathKey } from './dirTree.js';

const DEBOUNCE_MS = 150;
const REARM_DELAY_MS = 250;

function hasIgnoredSegment(relPath: string): boolean {
  let start = 0;
  const len = relPath.length;
  for (let i = 0; i <= len; i += 1) {
    const ch = i < len ? relPath.charCodeAt(i) : 47;
    if (ch === 47 || ch === 92) {
      if (i > start && IGNORED_DIRS.has(relPath.slice(start, i).toLowerCase())) {
        return true;
      }
      start = i + 1;
    }
  }
  return false;
}

export class DirectoryTreeWatcher {
  private readonly onChange: () => void;
  private rootKey: string | null = null;
  private watcher: fs.FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private rearmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  watch(rootDir: string | null): void {
    const resolved = rootDir ? path.resolve(rootDir) : null;
    const nextKey = resolved ? normalizePathKey(resolved) : null;
    if (this.rootKey === nextKey) {
      return;
    }

    this.close();
    this.rootKey = nextKey;
    if (!resolved) return;

    this.attach(resolved);
  }

  private attach(rootDir: string): boolean {
    try {
      this.watcher = fs.watch(
        rootDir,
        { recursive: true, persistent: false },
        (eventType, filename) => {
          // 'rename' covers files and directories appearing or disappearing;
          // 'change' is content-only and handled by ActiveFileWatcher.
          if (eventType !== 'rename') return;
          if (filename && hasIgnoredSegment(filename)) return;
          this.scheduleNotify();
        }
      );
      this.watcher.on('error', () => {
        this.scheduleRearm(rootDir);
      });
      return true;
    } catch {
      this.watcher = null;
      return false;
    }
  }

  private scheduleRearm(rootDir: string): void {
    if (this.rearmTimer) {
      clearTimeout(this.rearmTimer);
    }
    const dirKey = normalizePathKey(rootDir);
    this.rearmTimer = setTimeout(() => {
      this.rearmTimer = null;
      if (this.rootKey !== dirKey) return;
      this.watcher?.close();
      this.watcher = null;
      if (fs.existsSync(rootDir) && this.attach(rootDir)) {
        this.scheduleNotify();
      }
    }, REARM_DELAY_MS);
  }

  private scheduleNotify(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    const targetKey = this.rootKey;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.rootKey !== targetKey) return;
      this.onChange();
    }, DEBOUNCE_MS);
  }

  close(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.rearmTimer) {
      clearTimeout(this.rearmTimer);
      this.rearmTimer = null;
    }
    this.watcher?.close();
    this.watcher = null;
    this.rootKey = null;
  }
}
