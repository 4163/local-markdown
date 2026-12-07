import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const EMPTY_SRC = path.join(ROOT_DIR, 'src', 'empty');
const EMPTY_DIST = path.join(DIST_DIR, 'empty');
const READER_ENHANCE_SRC = path.join(ROOT_DIR, 'src', 'reader');
const READER_DIST = path.join(DIST_DIR, 'reader');

const preloadTmpDir = path.join(DIST_DIR, '.preload');
const preloadJs = path.join(preloadTmpDir, 'preload.js');
const preloadCjs = path.join(DIST_DIR, 'preload.cjs');
if (fs.existsSync(preloadJs)) {
  fs.renameSync(preloadJs, preloadCjs);
}
fs.rmSync(preloadTmpDir, { recursive: true, force: true });

function copyDirectory(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectory(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

fs.rmSync(EMPTY_DIST, { recursive: true, force: true });
copyDirectory(EMPTY_SRC, EMPTY_DIST);
copyDirectory(READER_ENHANCE_SRC, READER_DIST);
