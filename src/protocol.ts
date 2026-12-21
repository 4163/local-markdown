import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { protocol } from 'electron';
import { isViewableDocument, normalizePathKey } from './dirTree.js';

export const SCHEME = 'local-md';
export const EMPTY_URL = `${SCHEME}://app/index.html`;
export const FIND_URL = `${SCHEME}://app/find.html`;

const VERSIONED_ASSETS = ['content.js', 'enhance.js', 'overrides.css'] as const;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
};

export function filePathToLocalUrl(filePath: string): string {
  const fileUrl = pathToFileURL(path.resolve(filePath));
  return `${SCHEME}://fs${fileUrl.pathname}`;
}

export function localUrlToFilePath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== `${SCHEME}:` || parsed.host !== 'fs') {
      return null;
    }
    return fileURLToPath(`file://${parsed.pathname}`);
  } catch {
    return null;
  }
}

export function resolveContainedPath(baseDir: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname).replace(/^\/+/, '');
  } catch {
    return null;
  }
  const resolvedBase = path.resolve(baseDir);
  const candidate = path.resolve(resolvedBase, decoded);
  if (candidate !== resolvedBase && !candidate.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return candidate;
}

export function computeAssetVersion(readerDir: string): string {
  let maxMtime = 0;
  for (const name of VERSIONED_ASSETS) {
    try {
      const stat = fs.statSync(path.join(readerDir, name));
      if (stat.mtimeMs > maxMtime) {
        maxMtime = stat.mtimeMs;
      }
    } catch {
      // Ignore missing optional assets when computing the cache buster.
    }
  }
  return maxMtime > 0 ? String(Math.floor(maxMtime)) : '1';
}

type CachedAsset = { body: Uint8Array<ArrayBuffer>; contentType: string };

const PREFETCH_TTL_MS = 5000;
const assetCache = new Map<string, Promise<CachedAsset | null>>();
const prefetchedFiles = new Map<
  string,
  { promise: Promise<Buffer | null>; timer: ReturnType<typeof setTimeout> }
>();

export function prefetchDocument(filePath: string): void {
  const key = normalizePathKey(filePath);
  if (prefetchedFiles.has(key)) return;
  const promise = fs.promises.readFile(filePath).catch(() => null);
  const timer = setTimeout(() => {
    const entry = prefetchedFiles.get(key);
    if (entry?.promise === promise) {
      prefetchedFiles.delete(key);
    }
  }, PREFETCH_TTL_MS);
  timer.unref();
  prefetchedFiles.set(key, { promise, timer });
}

async function consumePrefetchedDocument(filePath: string): Promise<Buffer | null> {
  const key = normalizePathKey(filePath);
  const pending = prefetchedFiles.get(key);
  if (!pending) return null;
  clearTimeout(pending.timer);
  prefetchedFiles.delete(key);
  return pending.promise;
}

function readAssetCached(filePath: string): Promise<CachedAsset | null> {
  const key = normalizePathKey(filePath);
  const cached = assetCache.get(key);
  if (cached) return cached;

  const pending = fs.promises
    .readFile(filePath)
    .then((buf) => {
      const ext = path.extname(filePath).toLowerCase();
      return {
        body: new Uint8Array(buf),
        contentType: MIME_TYPES[ext] ?? 'application/octet-stream',
      };
    })
    .catch(() => {
      if (assetCache.get(key) === pending) {
        assetCache.delete(key);
      }
      return null;
    });
  assetCache.set(key, pending);
  return pending;
}

async function createCachedAssetResponse(
  filePath: string,
  cacheControl: string
): Promise<Response> {
  const asset = await readAssetCached(filePath);
  if (!asset) {
    return new Response('Not Found', { status: 404 });
  }
  return new Response(asset.body, {
    status: 200,
    headers: {
      'Content-Type': asset.contentType,
      'Cache-Control': cacheControl,
      'Access-Control-Allow-Origin': '*',
    },
  });
}

async function createFileResponse(
  filePath: string,
  options: { cacheControl: string; allowCors: boolean; forcePlainText?: boolean }
): Promise<Response> {
  try {
    const body = (await consumePrefetchedDocument(filePath)) ?? (await fs.promises.readFile(filePath));
    const ext = path.extname(filePath).toLowerCase();
    const contentType = options.forcePlainText
      ? 'text/plain; charset=utf-8'
      : MIME_TYPES[ext] ?? 'application/octet-stream';
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Cache-Control': options.cacheControl,
    };
    if (options.allowCors) {
      headers['Access-Control-Allow-Origin'] = '*';
    }
    return new Response(new Uint8Array(body.buffer as ArrayBuffer, body.byteOffset, body.byteLength), {
      status: 200,
      headers,
    });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
}

export function warmAssetCache(dirs: { emptyDir: string; readerDir: string }, hasFile: boolean): void {
  const files = hasFile
    ? [
        path.join(dirs.readerDir, 'content.css'),
        path.join(dirs.readerDir, 'overrides.css'),
        path.join(dirs.readerDir, 'content.js'),
        path.join(dirs.readerDir, 'enhance.js'),
      ]
    : [
        path.join(dirs.emptyDir, 'index.html'),
        path.join(dirs.emptyDir, 'empty.css'),
        path.join(dirs.emptyDir, 'empty.js'),
        path.join(dirs.readerDir, 'images', 'logo-stroke.svg'),
      ];
  for (const filePath of files) {
    void readAssetCached(filePath);
  }
}

function resolveAppAssetCacheControl(parsed: URL): string {
  return parsed.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache';
}

export function registerAppProtocol(dirs: { emptyDir: string; readerDir: string }): void {
  protocol.handle(SCHEME, (request) => {
    const parsed = new URL(request.url);

    if (parsed.host === 'app') {
      const target = resolveContainedPath(dirs.emptyDir, parsed.pathname || '/index.html');
      if (!target) return new Response('Forbidden', { status: 403 });
      return createCachedAssetResponse(target, resolveAppAssetCacheControl(parsed));
    }

    if (parsed.host === 'assets') {
      const target = resolveContainedPath(dirs.readerDir, parsed.pathname);
      if (!target) return new Response('Forbidden', { status: 403 });
      return createCachedAssetResponse(target, resolveAppAssetCacheControl(parsed));
    }

    if (parsed.host === 'fs') {
      const localPath = localUrlToFilePath(request.url);
      if (!localPath) return new Response('Bad Request', { status: 400 });
      return createFileResponse(localPath, {
        cacheControl: 'no-store',
        allowCors: false,
        forcePlainText: isViewableDocument(localPath),
      });
    }

    return new Response('Not Found', { status: 404 });
  });
}
