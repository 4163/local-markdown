import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

let cachedEsbuild;

function loadEsbuild(rootDir) {
  if (cachedEsbuild !== undefined) return cachedEsbuild;
  try {
    const resolved = require.resolve('esbuild', {
      paths: [rootDir, path.join(rootDir, 'md-reader')],
    });
    cachedEsbuild = require(resolved);
    return cachedEsbuild;
  } catch {
    // Fall through to md-reader's pnpm store.
  }
  const pnpmDir = path.join(rootDir, 'md-reader', 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    const match = fs.readdirSync(pnpmDir).find((entry) => entry.startsWith('esbuild@'));
    if (match) {
      cachedEsbuild = require(path.join(pnpmDir, match, 'node_modules', 'esbuild'));
      return cachedEsbuild;
    }
  }
  cachedEsbuild = null;
  return null;
}

export function copyDirectory(srcDir, destDir) {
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

function createLocalMdPlugin(emptySrcDir) {
  return {
    name: 'local-md-app-alias',
    setup(build) {
      build.onResolve({ filter: /^local-md:\/\/app\// }, (args) => {
        const rel = args.path.slice('local-md://app/'.length);
        return { path: path.join(emptySrcDir, rel) };
      });
    },
  };
}

function inlineSingleInstanceCss(cssPath, emptySrcDir, destPath) {
  let css = fs.readFileSync(cssPath, 'utf-8');
  const sharedCssPath = path.join(emptySrcDir, 'single-instance.css');
  if (fs.existsSync(sharedCssPath)) {
    const sharedCss = fs.readFileSync(sharedCssPath, 'utf-8');
    css = css.replace(
      /@import\s+url\(['"]local-md:\/\/app\/single-instance\.css['"]\);\s*/g,
      () => sharedCss + '\n'
    );
  }
  fs.writeFileSync(destPath, css, 'utf-8');
}

function buildRendererModule(esbuild, entryPoint, outfile, plugin, external = []) {
  return esbuild.build({
    entryPoints: [entryPoint],
    outfile,
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'chrome120',
    external,
    plugins: [plugin],
  });
}

export async function stageReaderEnhanceAssets(rootDir, destDir) {
  const srcDir = path.join(rootDir, 'src', 'reader');
  const emptySrcDir = path.join(rootDir, 'src', 'empty');
  fs.mkdirSync(destDir, { recursive: true });

  const esbuild = loadEsbuild(rootDir);
  if (!esbuild) {
    copyDirectory(srcDir, destDir);
    inlineSingleInstanceCss(path.join(srcDir, 'overrides.css'), emptySrcDir, path.join(destDir, 'overrides.css'));
    return;
  }

  inlineSingleInstanceCss(path.join(srcDir, 'overrides.css'), emptySrcDir, path.join(destDir, 'overrides.css'));

  // Remove stale unbundled reader modules if an earlier fallback build copied them.
  const bundledEntries = new Set(['enhance.js', 'renderedDiff.js']);
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.js') && !bundledEntries.has(entry.name)) {
      fs.rmSync(path.join(destDir, entry.name), { force: true });
    }
  }

  const plugin = createLocalMdPlugin(emptySrcDir);
  await Promise.all([
    buildRendererModule(
      esbuild,
      path.join(srcDir, 'enhance.js'),
      path.join(destDir, 'enhance.js'),
      plugin,
      ['./renderedDiff.js']
    ),
    buildRendererModule(
      esbuild,
      path.join(srcDir, 'renderedDiff.js'),
      path.join(destDir, 'renderedDiff.js'),
      plugin
    ),
  ]);
}

export async function bundleMainProcess(rootDir, distDir) {
  const esbuild = loadEsbuild(rootDir);
  if (!esbuild) return;

  const entry = path.join(distDir, 'main.js');
  if (!fs.existsSync(entry)) return;

  await esbuild.build({
    entryPoints: [entry],
    outfile: entry,
    allowOverwrite: true,
    bundle: true,
    minify: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    external: ['electron'],
  });

  for (const item of fs.readdirSync(distDir, { withFileTypes: true })) {
    if (item.isFile() && item.name.endsWith('.js') && item.name !== 'main.js') {
      fs.rmSync(path.join(distDir, item.name), { force: true });
    }
  }
}

export async function stageEmptyAssets(rootDir, destDir) {
  const srcDir = path.join(rootDir, 'src', 'empty');
  fs.rmSync(destDir, { recursive: true, force: true });

  const esbuild = loadEsbuild(rootDir);
  if (!esbuild) {
    copyDirectory(srcDir, destDir);
    inlineSingleInstanceCss(path.join(srcDir, 'empty.css'), srcDir, path.join(destDir, 'empty.css'));
    return;
  }

  fs.mkdirSync(destDir, { recursive: true });
  for (const staticFile of ['index.html', 'find.html', 'find.css']) {
    fs.copyFileSync(path.join(srcDir, staticFile), path.join(destDir, staticFile));
  }
  inlineSingleInstanceCss(path.join(srcDir, 'empty.css'), srcDir, path.join(destDir, 'empty.css'));

  const plugin = createLocalMdPlugin(srcDir);
  await Promise.all([
    buildRendererModule(esbuild, path.join(srcDir, 'empty.js'), path.join(destDir, 'empty.js'), plugin),
    buildRendererModule(esbuild, path.join(srcDir, 'find.js'), path.join(destDir, 'find.js'), plugin),
  ]);
}
