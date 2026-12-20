import { execFile, type ExecFileException } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

async function git(file: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', ['--literal-pathspecs', '-C', path.dirname(file), ...args], {
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

export async function getGitDiff(file: string, current: string): Promise<string | null> {
  try {
    const resolved = await realpath(file);
    const revision = `HEAD:./${path.basename(resolved)}`;
    const result = await git(resolved, 'rev-parse', '--is-inside-work-tree', '--verify', '--quiet', revision);
    const [inside, blob] = result.trim().split(/\r?\n/);
    if (inside !== 'true' || !blob) return null;
    const base = await git(resolved, 'cat-file', 'blob', blob);
    if (base === current || base.replaceAll('\r\n', '\n') === current.replaceAll('\r\n', '\n')) return null;
    return base;
  } catch (error) {
    // A missing HEAD path in a working tree means the entire document is new.
    const failure = error as ExecFileException & { stdout?: string };
    if (failure.code === 1 && failure.stdout?.trim() === 'true' && current) return '';
    return null;
  }
}
