import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import dos from 'highlight.js/lib/languages/dos';
import go from 'highlight.js/lib/languages/go';
import http from 'highlight.js/lib/languages/http';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import less from 'highlight.js/lib/languages/less';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import powershell from 'highlight.js/lib/languages/powershell';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const COMMON_LANGUAGES = [
  ['bash', bash],
  ['c', c],
  ['cpp', cpp],
  ['csharp', csharp],
  ['css', css],
  ['diff', diff],
  ['dockerfile', dockerfile],
  ['dos', dos],
  ['go', go],
  ['http', http],
  ['ini', ini],
  ['java', java],
  ['javascript', javascript],
  ['json', json],
  ['less', less],
  ['makefile', makefile],
  ['markdown', markdown],
  ['plaintext', plaintext],
  ['powershell', powershell],
  ['python', python],
  ['rust', rust],
  ['scss', scss],
  ['shell', shell],
  ['sql', sql],
  ['typescript', typescript],
  ['xml', xml],
  ['yaml', yaml],
];

for (const [name, def] of COMMON_LANGUAGES) {
  hljs.registerLanguage(name, def);
}

let fullHljs = null;
let fullLoadPromise = null;
const pendingLangs = new Set();

function hydratePendingCodeBlocks(full) {
  if (typeof document === 'undefined' || pendingLangs.size === 0) return;
  const langs = Array.from(pendingLangs).filter((lang) => full.getLanguage(lang));
  pendingLangs.clear();
  if (langs.length === 0) return;

  for (const codeEl of document.querySelectorAll('pre.hljs-pre > code.hljs:not([lang])')) {
    const lang = langs.find((candidate) => codeEl.classList.contains(candidate));
    if (!lang) continue;
    try {
      const result = full.highlight(codeEl.textContent || '', {
        language: lang,
        ignoreIllegals: true,
      });
      codeEl.innerHTML = result.value;
      codeEl.classList.remove(lang);
      codeEl.setAttribute('lang', lang);
    } catch {
      // Leave escaped fallback text intact on highlight error.
    }
  }
}

function ensureFullLoaded() {
  if (fullHljs) return Promise.resolve(fullHljs);
  if (!fullLoadPromise) {
    fullLoadPromise = import('highlight.js-real')
      .then((mod) => {
        fullHljs = mod.default ?? mod;
        hydratePendingCodeBlocks(fullHljs);
        return fullHljs;
      })
      .catch((err) => {
        fullLoadPromise = null;
        throw err;
      });
  }
  return fullLoadPromise;
}

const FENCE_LANG_RE = /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*([^\s`~]+)/gm;
const DIAGRAM_LANGS = new Set(['mermaid', 'dot', 'graphviz', 'digraph']);

async function prewarmHljs(markdown) {
  if (fullHljs || typeof markdown !== 'string') return;
  if (!markdown.includes('```') && !markdown.includes('~~~')) return;
  for (const match of markdown.matchAll(FENCE_LANG_RE)) {
    const lang = match[1];
    if (!lang || DIAGRAM_LANGS.has(lang.toLowerCase())) continue;
    if (!hljs.getLanguage(lang)) {
      await ensureFullLoaded().catch(() => {});
      return;
    }
  }
}

async function flushPendingHljs() {
  if (pendingLangs.size === 0) return;
  const full = await ensureFullLoaded();
  hydratePendingCodeBlocks(full);
}

if (typeof window !== 'undefined') {
  window.__lmFlushHljs = flushPendingHljs;
  window.__lmPrewarmHljs = prewarmHljs;
}

const hljsProxy = {
  getLanguage(language) {
    const active = fullHljs ?? hljs;
    const found = active.getLanguage(language);
    if (found) return found;
    if (!fullHljs && language && typeof language === 'string') {
      pendingLangs.add(language);
      queueMicrotask(() => {
        void ensureFullLoaded().catch(() => {});
      });
    }
    return undefined;
  },
  highlight(code, options) {
    return (fullHljs ?? hljs).highlight(code, options);
  },
};

export default hljsProxy;
