import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleMainProcess, stageEmptyAssets, stageReaderEnhanceAssets } from './bundle-assets.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const EMPTY_DIST = path.join(DIST_DIR, 'empty');
const READER_DIST = path.join(DIST_DIR, 'reader');

const preloadTmpDir = path.join(DIST_DIR, '.preload');
const preloadJs = path.join(preloadTmpDir, 'preload.js');
const preloadCjs = path.join(DIST_DIR, 'preload.cjs');
if (fs.existsSync(preloadJs)) {
  fs.renameSync(preloadJs, preloadCjs);
}
fs.rmSync(preloadTmpDir, { recursive: true, force: true });

await Promise.all([
  bundleMainProcess(ROOT_DIR, DIST_DIR),
  stageEmptyAssets(ROOT_DIR, EMPTY_DIST),
  stageReaderEnhanceAssets(ROOT_DIR, READER_DIST),
]);
