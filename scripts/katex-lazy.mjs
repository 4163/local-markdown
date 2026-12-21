let katexModule = null;
let katexLoadPromise = null;
let pendingCount = 0;

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hydratePendingMath(katex) {
  if (typeof document === 'undefined') return;
  const nodes = document.querySelectorAll('.lm-katex-pending[data-katex-src]');
  for (const node of nodes) {
    const encoded = node.getAttribute('data-katex-src');
    const displayMode = node.getAttribute('data-katex-display') === '1';
    node.removeAttribute('data-katex-src');
    node.classList.remove('lm-katex-pending');
    if (!encoded) continue;
    const latex = decodeURIComponent(encoded);
    try {
      const html = katex.renderToString(latex, { displayMode });
      const template = document.createElement('template');
      template.innerHTML = html;
      const rendered = template.content.firstElementChild;
      if (rendered) {
        node.replaceWith(rendered);
      } else {
        node.innerHTML = html;
      }
    } catch (err) {
      node.className = 'katex-error';
      node.setAttribute('title', String(err));
      node.textContent = latex;
    }
  }
  pendingCount = 0;
}

function ensureKatexLoaded() {
  if (katexModule) return Promise.resolve(katexModule);
  if (!katexLoadPromise) {
    katexLoadPromise = import('katex-real')
      .then((mod) => {
        katexModule = mod.default ?? mod;
        hydratePendingMath(katexModule);
        return katexModule;
      })
      .catch((err) => {
        katexLoadPromise = null;
        throw err;
      });
  }
  return katexLoadPromise;
}

async function prewarmKatex(markdown) {
  if (katexModule || typeof markdown !== 'string' || !markdown.includes('$')) return;
  await ensureKatexLoaded().catch(() => {});
}

async function flushPendingKatex() {
  if (pendingCount === 0) return;
  const katex = await ensureKatexLoaded();
  hydratePendingMath(katex);
}

if (typeof window !== 'undefined') {
  window.__lmFlushKatex = flushPendingKatex;
  window.__lmPrewarmKatex = prewarmKatex;
}

const katexLazy = {
  renderToString(latex, options = {}) {
    if (katexModule) {
      return katexModule.renderToString(latex, options);
    }
    pendingCount += 1;
    queueMicrotask(() => {
      void ensureKatexLoaded().catch(() => {});
    });
    const display = options?.displayMode ? '1' : '0';
    return `<span class="katex lm-katex-pending" data-katex-src="${encodeURIComponent(latex)}" data-katex-display="${display}">${escapeHtml(latex)}</span>`;
  },
};

export default katexLazy;
export const renderToString = katexLazy.renderToString;
