import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { normalizePathKey } from './dirTree.js';

export type FileAssocStatus = 'unavailable' | 'unregistered' | 'registered' | 'outdated';

const PROG_ID_COMMAND_KEY = 'HKCU\\Software\\Classes\\LocalMarkdown.Document\\shell\\open\\command';

function resolvePaths(packageRoot: string): { exePath: string; scriptPath: string } {
  return {
    exePath: path.join(packageRoot, 'local-markdown.exe'),
    scriptPath: path.join(packageRoot, 'tools', 'register_file_assoc.ps1'),
  };
}

function extractCommandExe(regStdout: string): string | null {
  const line = regStdout
    .split(/\r?\n/)
    .find((entry) => /REG_(?:EXPAND_)?SZ/i.test(entry));
  if (!line) return null;

  const valuePart = line.split(/REG_(?:EXPAND_)?SZ/i)[1]?.trim();
  if (!valuePart) return null;

  if (valuePart.startsWith('"')) {
    const closeIdx = valuePart.indexOf('"', 1);
    return closeIdx > 1 ? valuePart.slice(1, closeIdx) : null;
  }
  return valuePart.split(/\s+/)[0] || null;
}

export function getFileAssocStatus(packageRoot: string): Promise<FileAssocStatus> {
  if (process.platform !== 'win32') {
    return Promise.resolve('unavailable');
  }
  const { exePath, scriptPath } = resolvePaths(packageRoot);
  if (!fs.existsSync(exePath) || !fs.existsSync(scriptPath)) {
    return Promise.resolve('unavailable');
  }

  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', PROG_ID_COMMAND_KEY, '/ve'],
      { windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve('unregistered');
          return;
        }
        const registeredExe = extractCommandExe(stdout);
        if (!registeredExe) {
          resolve('unregistered');
          return;
        }
        const sameTarget = normalizePathKey(registeredExe) === normalizePathKey(exePath);
        resolve(sameTarget ? 'registered' : 'outdated');
      }
    );
  });
}

export function setFileAssocRegistered(
  packageRoot: string,
  register: boolean
): Promise<FileAssocStatus> {
  if (process.platform !== 'win32') {
    return Promise.resolve('unavailable');
  }
  const { exePath, scriptPath } = resolvePaths(packageRoot);
  if (!fs.existsSync(scriptPath) || (register && !fs.existsSync(exePath))) {
    return Promise.resolve('unavailable');
  }

  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
    ...(register ? ['-ExePath', exePath] : ['-Uninstall']),
  ];

  return new Promise((resolve, reject) => {
    execFile('powershell', args, { windowsHide: true }, (err, _stdout, stderr) => {
      if (err) {
        reject(new Error(stderr?.trim() || err.message));
        return;
      }
      void getFileAssocStatus(packageRoot).then(resolve, () => resolve('unregistered'));
    });
  });
}
