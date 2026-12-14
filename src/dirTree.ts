import fs from 'node:fs';
import path from 'node:path';

export interface FileTreeNode {
  type: 'dir' | 'file';
  name: string;
  path: string;
  children?: FileTreeNode[];
}

export interface DirectoryTreePayload {
  rootDir: string;
  rootName: string;
  activePath: string;
  entries: FileTreeNode[];
}

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mkd', '.mdx']);
const VIEWABLE_EXTENSIONS = new Set(['.md', '.markdown', '.mkd', '.mdx', '.txt']);

export const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'release',
  'target',
  '__pycache__',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
]);

const MAX_DEPTH = 6;
const MAX_ENTRIES = 1500;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function normalizePathKey(filePath: string): string {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function isMarkdownFile(filePath: string): boolean {
  return MARKDOWN_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function isViewableDocument(filePath: string): boolean {
  return VIEWABLE_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

export function isPathInsideDir(filePath: string, dirPath: string): boolean {
  const rel = path.relative(path.resolve(dirPath), path.resolve(filePath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function findDirectoryReadme(dirPath: string): string | null {
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return null;
  }

  const readmes: string[] = [];
  for (const dirent of dirents) {
    if (
      dirent.isFile() &&
      isMarkdownFile(dirent.name) &&
      path.parse(dirent.name).name.toLowerCase() === 'readme'
    ) {
      readmes.push(dirent.name);
    }
  }

  if (readmes.length === 0) return null;
  readmes.sort((a, b) => collator.compare(a, b));
  return path.join(path.resolve(dirPath), readmes[0]);
}

export function findInitialMarkdownFile(rootDir: string): string | null {
  const queue: Array<{ dir: string; depth: number }> = [{ dir: path.resolve(rootDir), depth: 0 }];

  for (let head = 0; head < queue.length; head += 1) {
    const { dir, depth } = queue[head];
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const files: string[] = [];
    const subdirs: string[] = [];

    for (const dirent of dirents) {
      if (dirent.isFile() && isMarkdownFile(dirent.name)) {
        files.push(dirent.name);
      } else if (
        depth < MAX_DEPTH &&
        dirent.isDirectory() &&
        !IGNORED_DIRS.has(dirent.name.toLowerCase())
      ) {
        subdirs.push(dirent.name);
      }
    }

    if (files.length > 0) {
      files.sort((a, b) => collator.compare(a, b));
      const readme = files.find((name) => path.parse(name).name.toLowerCase() === 'readme');
      return path.join(dir, readme ?? files[0]);
    }

    if (subdirs.length > 0) {
      subdirs.sort((a, b) => collator.compare(a, b));
      for (const name of subdirs) {
        queue.push({ dir: path.join(dir, name), depth: depth + 1 });
      }
    }
  }

  return null;
}

export function buildMarkdownFileTree(rootDir: string, activePath: string): DirectoryTreePayload {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedActive = path.resolve(activePath);
  const budget = { remaining: MAX_ENTRIES };

  function scan(currentDir: string, depth: number): FileTreeNode[] {
    if (depth > MAX_DEPTH || budget.remaining <= 0) {
      return [];
    }

    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const dirs: FileTreeNode[] = [];
    const files: FileTreeNode[] = [];

    for (const dirent of dirents) {
      if (budget.remaining <= 0) break;
      const fullPath = path.join(currentDir, dirent.name);

      if (dirent.isDirectory()) {
        if (IGNORED_DIRS.has(dirent.name.toLowerCase())) continue;
        const children = scan(fullPath, depth + 1);
        if (children.length > 0) {
          budget.remaining -= 1;
          dirs.push({
            type: 'dir',
            name: dirent.name,
            path: fullPath,
            children,
          });
        }
        continue;
      }

      if (dirent.isFile() && isMarkdownFile(dirent.name)) {
        budget.remaining -= 1;
        files.push({
          type: 'file',
          name: dirent.name,
          path: fullPath,
        });
      }
    }

    dirs.sort((a, b) => collator.compare(a.name, b.name));
    files.sort((a, b) => collator.compare(a.name, b.name));
    return [...dirs, ...files];
  }

  return {
    rootDir: resolvedRoot,
    rootName: path.basename(resolvedRoot) || resolvedRoot,
    activePath: resolvedActive,
    entries: scan(resolvedRoot, 0),
  };
}
