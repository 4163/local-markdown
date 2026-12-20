import fs from 'node:fs';
import path from 'node:path';
import { normalizePathKey } from './dirTree.js';

const DEBOUNCE_MS = 60;
const RETRY_DELAYS_MS = [80, 160, 300, 500];
const REARM_DELAY_MS = 250;

function normalizeBaseName(name: string): string {
  return process.platform === 'win32' ? name.toLowerCase() : name;
}

function readUtf8Safe(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }
}

// Watches the active file's parent directory so both in-place writes and atomic
// temp-file + rename saves push instant, debounced updates with zero idle disk I/O.
export class ActiveFileWatcher {
  private readonly onChange?: (content: string) => void;
  private targetPath: string | null = null;
  private targetKey: string | null = null;
  private targetDir: string | null = null;
  private targetBaseKey = '';
  private watcher: fs.FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private rearmTimer: ReturnType<typeof setTimeout> | null = null;
  private lastContent: string | null = null;
  private pendingContent: string | null = null;

  constructor(onChange?: (content: string) => void) {
    this.onChange = onChange;
  }

  get content(): string | null {
    return this.lastContent;
  }

  watch(filePath: string | null, initialContent?: string): void {
    const resolved = filePath ? path.resolve(filePath) : null;
    const nextKey = resolved ? normalizePathKey(resolved) : null;
    if (this.targetKey === nextKey) {
      if (initialContent !== undefined) {
        this.lastContent = initialContent;
        this.pendingContent = null;
      }
      return;
    }

    this.close();
    this.targetPath = resolved;
    this.targetKey = nextKey;
    if (!resolved) return;

    this.targetDir = path.dirname(resolved);
    this.targetBaseKey = normalizeBaseName(path.basename(resolved));
    this.lastContent = initialContent !== undefined ? initialContent : readUtf8Safe(resolved);
    this.pendingContent = null;
    this.attach(this.targetDir);
  }

  private attach(dirPath: string): boolean {
    try {
      this.watcher = fs.watch(dirPath, { persistent: false }, (_eventType, filename) => {
        if (filename && normalizeBaseName(filename) !== this.targetBaseKey) {
          return;
        }
        this.scheduleRead();
      });
      this.watcher.on('error', () => {
        this.scheduleRearm(dirPath);
      });
      return true;
    } catch {
      this.watcher = null;
      return false;
    }
  }

  private scheduleRearm(dirPath: string): void {
    if (this.rearmTimer) {
      clearTimeout(this.rearmTimer);
    }
    const dirKey = normalizePathKey(dirPath);
    this.rearmTimer = setTimeout(() => {
      this.rearmTimer = null;
      if (!this.targetDir || normalizePathKey(this.targetDir) !== dirKey) return;
      this.watcher?.close();
      this.watcher = null;
      if (fs.existsSync(dirPath) && this.attach(dirPath)) {
        this.scheduleRead();
      }
    }, REARM_DELAY_MS);
  }

  private scheduleRead(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.readAndEmit(0);
    }, DEBOUNCE_MS);
  }

  private scheduleRetry(attempt: number): void {
    if (attempt >= RETRY_DELAYS_MS.length) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    const targetKey = this.targetKey;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.targetKey !== targetKey) return;
      this.readAndEmit(attempt + 1);
    }, RETRY_DELAYS_MS[attempt]);
  }

  private readAndEmit(attempt: number): void {
    if (!this.targetPath) return;
    let nextContent: string;
    try {
      nextContent = fs.readFileSync(this.targetPath, 'utf-8');
    } catch {
      // Transient EBUSY/EPERM/ENOENT while an external editor finishes an atomic rename.
      this.scheduleRetry(attempt);
      return;
    }

    // Editors that truncate-then-write can briefly expose a 0-byte file; re-check once.
    if (nextContent.length === 0 && this.lastContent && this.lastContent.length > 0 && attempt === 0) {
      this.scheduleRetry(0);
      return;
    }

    if (nextContent === this.lastContent) {
      return;
    }

    this.lastContent = nextContent;
    this.pendingContent = nextContent;
    this.onChange?.(nextContent);
  }

  consumePending(): string | null {
    const content = this.pendingContent;
    this.pendingContent = null;
    return content;
  }

  close(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.rearmTimer) {
      clearTimeout(this.rearmTimer);
      this.rearmTimer = null;
    }
    this.watcher?.close();
    this.watcher = null;
    this.targetPath = null;
    this.targetKey = null;
    this.targetDir = null;
    this.targetBaseKey = '';
    this.lastContent = null;
    this.pendingContent = null;
  }
}
