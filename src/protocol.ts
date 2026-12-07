import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { protocol } from 'electron';
import { isViewableDocument } from './dirTree.js';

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

async function createFileResponse(
  filePath: string,
  options: { cacheControl: string; allowCors: boolean; forcePlainText?: boolean }
): Promise<Response> {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) {
      return new Response('Not Found', { status: 404 });
    }
    const body = await fs.promises.readFile(filePath);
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
    return new Response(body, { status: 200, headers });
  } catch {
    return new Response('Not Found', { status: 404 });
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
      return createFileResponse(target, {
        cacheControl: resolveAppAssetCacheControl(parsed),
        allowCors: true,
      });
    }

    if (parsed.host === 'assets') {
      const target = resolveContainedPath(dirs.readerDir, parsed.pathname);
      if (!target) return new Response('Forbidden', { status: 403 });
      return createFileResponse(target, {
        cacheControl: resolveAppAssetCacheControl(parsed),
        allowCors: true,
      });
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
