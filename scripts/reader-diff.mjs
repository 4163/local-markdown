import { decodeGraphvizSource } from '@/core/graphviz';
import { mdRender } from '@/core/markdown';
import { renderGraphviz } from '@/plugins/graphviz-renderer';

let diffArraysFn = null;
let domPurify = null;
let diffLoadPromise = null;

function ensureDiffLibs() {
  if (diffArraysFn && domPurify) return Promise.resolve();
  if (!diffLoadPromise) {
    diffLoadPromise = Promise.all([import('diff'), import('dompurify')])
      .then(([diffMod, purifyMod]) => {
        diffArraysFn = diffMod.diffArrays;
        domPurify = purifyMod.default ?? purifyMod;
      })
      .catch(err => {
        diffLoadPromise = null;
        throw err;
      });
  }
  return diffLoadPromise;
}

async function ensureLoaded(source) {
  // Ensure KaTeX and full hljs are ready before rendering the detached HEAD baseline
  // so math annotations and code classes match the live article during diffing.
  const [libsResult] = await Promise.allSettled([
    ensureDiffLibs(),
    window.__lmPrewarmKatex?.(source),
    window.__lmPrewarmHljs?.(source),
    window.__lmFlushKatex?.(),
    window.__lmFlushHljs?.(),
  ]);
  if (libsResult.status === 'rejected') {
    throw libsResult.reason;
  }
}

function cellAlignment(cell) {
  const align = cell.style.textAlign;
  return /^(left|center|right)$/.test(align) ? align : '';
}

function sanitizeBase(html) {
  const formulas = new WeakMap();
  const alignments = new WeakMap();
  domPurify.addHook('beforeSanitizeElements', node => {
    if (node.matches?.('th,td')) {
      const align = cellAlignment(node);
      if (align) alignments.set(node, align);
    }
    if (!node.matches?.('.katex')) return;
    const annotation = node.querySelector('annotation[encoding="application/x-tex"]');
    if (annotation) formulas.set(node, {
      tex: annotation.textContent,
      display: Boolean(node.closest('.katex-display')),
    });
  });
  let fragment;
  try {
    fragment = domPurify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      KEEP_CONTENT: false,
      FORBID_TAGS: ['style', 'form', 'button', 'audio', 'video', 'source'],
      FORBID_ATTR: ['id', 'name', 'style', 'srcset', 'autofocus'],
    });
  } finally {
    domPurify.removeHook('beforeSanitizeElements');
  }
  for (const cell of fragment.querySelectorAll('th,td')) {
    const align = alignments.get(cell);
    if (align) cell.style.textAlign = align;
  }
  for (const node of fragment.querySelectorAll('.katex')) {
    const formula = formulas.get(node);
    if (!formula) continue;
    const render = mdRender.md.renderer.rules[formula.display ? 'math_block' : 'math_inline'];
    const template = document.createElement('template');
    template.innerHTML = render([{ content: formula.tex }], 0);
    const replacement = template.content.querySelector('.katex');
    if (replacement) node.replaceWith(replacement);
  }
  return fragment;
}

// Reuse the active reader's markdown-it instance, including its theme and plugins.
window.__lmDiff = {
  ensureLoaded,
  cellAlignment,
  diffArrays(...args) {
    return diffArraysFn(...args);
  },
  decodeGraphvizSource,
  renderGraphviz,
  renderBase(source) {
    const fragment = sanitizeBase(mdRender(source));
    // Cached SVG loses its scoped styles and HTML labels during sanitization.
    // Let the diagram renderer populate the placeholder after insertion.
    for (const diagram of fragment.querySelectorAll('.mermaid[data-mermaid-source][data-mermaid-status="ready"]')) {
      diagram.replaceChildren();
      diagram.removeAttribute('data-mermaid-status');
    }
    return fragment;
  },
};
