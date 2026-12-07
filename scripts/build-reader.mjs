import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUBMODULE_DIR = path.join(ROOT_DIR, 'md-reader');
const EXTENSION_DIR = path.join(SUBMODULE_DIR, 'extension');
const OUTPUT_DIR = path.join(ROOT_DIR, 'dist', 'reader');

const CHROME_FONT_PREFIX = 'chrome-extension://__MSG_@@extension_id__/fonts/';
const LOCAL_FONT_PREFIX = 'local-md://assets/fonts/';
const IMG_RESET_RE = /img\s*\{\s*width:\s*auto;\s*height:\s*auto;\s*opacity:\s*var\(--opacity-img\)/;
const READER_ENHANCE_SRC = path.join(ROOT_DIR, 'src', 'reader');

const installOnly = process.argv.includes('--install-only');
const forceInstall = process.argv.includes('--install');

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function hasCommand(command) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(probe, [command], { stdio: 'ignore', shell: false });
  return result.status === 0;
}

function runPnpm(args, cwd) {
  if (hasCommand('pnpm')) {
    run('pnpm', args, cwd);
    return;
  }
  run('npx', ['--yes', 'pnpm@9', ...args], cwd);
}

function ensureSubmodulePresent() {
  const pkgPath = path.join(SUBMODULE_DIR, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    console.error(
      'md-reader submodule is missing. Run "git submodule update --init --recursive" first.'
    );
    process.exit(1);
  }
}

function ensureDependenciesInstalled() {
  const nodeModulesDir = path.join(SUBMODULE_DIR, 'node_modules');
  if (!forceInstall && fs.existsSync(nodeModulesDir)) {
    return;
  }
  console.log('Installing md-reader dependencies...');
  // Upstream md-reader commits can update package.json without regenerating pnpm-lock.yaml;
  // --no-lockfile keeps the submodule working tree clean.
  runPnpm(['install', '--no-lockfile'], SUBMODULE_DIR);
}

function buildExtension() {
  console.log('Building md-reader content bundle...');
  const configPath = path.join(ROOT_DIR, 'scripts', 'webpack.reader.cjs');
  runPnpm(['exec', 'webpack', '--config', configPath], SUBMODULE_DIR);
}

function copyDirectory(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectory(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function stageReaderBundle() {
  const contentJsPath = path.join(EXTENSION_DIR, 'js', 'content.js');
  const contentCssPath = path.join(EXTENSION_DIR, 'css', 'content.css');
  if (!fs.existsSync(contentJsPath) || !fs.existsSync(contentCssPath)) {
    throw new Error('md-reader build did not emit extension/js/content.js and extension/css/content.css');
  }

  fs.rmSync(OUTPUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  fs.copyFileSync(contentJsPath, path.join(OUTPUT_DIR, 'content.js'));

  // Copy async Mermaid/Cytoscape chunks so dynamic imports resolve under local-md://assets/js/.
  const jsOutDir = path.join(OUTPUT_DIR, 'js');
  fs.mkdirSync(jsOutDir, { recursive: true });
  for (const entry of fs.readdirSync(path.join(EXTENSION_DIR, 'js'), { withFileTypes: true })) {
    if (entry.isFile() && entry.name !== 'content.js') {
      fs.copyFileSync(path.join(EXTENSION_DIR, 'js', entry.name), path.join(jsOutDir, entry.name));
    }
  }

  const rawCss = fs.readFileSync(contentCssPath, 'utf-8');
  // Rewrite extension font URLs and drop @md-reader/theme 1.x's img width/height:auto reset
  // so HTML width/height attributes on <img> are respected (matching @md-reader/theme 2.x).
  let rewrittenCss = rawCss.replaceAll(CHROME_FONT_PREFIX, LOCAL_FONT_PREFIX);
  if (IMG_RESET_RE.test(rewrittenCss)) {
    rewrittenCss = rewrittenCss.replace(IMG_RESET_RE, 'img{opacity:var(--opacity-img)');
  } else {
    console.warn(
      'Warning: @md-reader/theme img width/height:auto reset pattern not found in content.css'
    );
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, 'content.css'), rewrittenCss, 'utf-8');

  copyDirectory(path.join(EXTENSION_DIR, 'fonts'), path.join(OUTPUT_DIR, 'fonts'));

  const imagesOutDir = path.join(OUTPUT_DIR, 'images');
  fs.mkdirSync(imagesOutDir, { recursive: true });
  for (const name of ['logo-stroke.svg', 'logo-stroke.png']) {
    const srcImg = path.join(EXTENSION_DIR, 'images', name);
    if (fs.existsSync(srcImg)) {
      fs.copyFileSync(srcImg, path.join(imagesOutDir, name));
    }
  }

  const pngIcon = path.join(imagesOutDir, 'logo-stroke.png');
  const icoScript = path.join(ROOT_DIR, 'scripts', 'make-icon.ps1');
  if (process.platform === 'win32' && fs.existsSync(pngIcon) && fs.existsSync(icoScript)) {
    run(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        icoScript,
        '-InputPng',
        pngIcon,
        '-OutputIco',
        path.join(imagesOutDir, 'icon.ico'),
      ],
      ROOT_DIR
    );
  }

  copyDirectory(READER_ENHANCE_SRC, OUTPUT_DIR);
  for (const required of ['enhance.js', 'overrides.css']) {
    if (!fs.existsSync(path.join(OUTPUT_DIR, required))) {
      throw new Error(`Missing required reader asset after staging: dist/reader/${required}`);
    }
  }

  console.log(`Staged md-reader bundle to ${path.relative(ROOT_DIR, OUTPUT_DIR)}`);
}

ensureSubmodulePresent();
ensureDependenciesInstalled();
if (!installOnly) {
  buildExtension();
  stageReaderBundle();
}
