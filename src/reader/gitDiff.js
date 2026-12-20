import { applyRenderedDiff, prepareRenderedDiff } from './renderedDiff.js';

const DIFF_MODE_KEY = 'localMarkdown.diffMode';

export function installGitDiff(bridge, article) {
  const raw = document.querySelector('.md-reader__button-wrap .md-reader__btn--code-toggle');
  if (!raw) return;
  const button = document.createElement('button');
  button.className = 'md-reader__btn lm-diff-toggle';
  button.type = 'button';
  button.title = 'Git diff';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-pressed', 'false');
  button.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
      <rect x="2" y="1.5" width="16" height="17" rx="2.5"/>
      <path d="M7 7h6m-3-3v6m-3 4h6"/>
    </g></svg>`;

  const sentinel = document.createComment('Git diff');
  let request = 0;
  let checking = false;
  let source = null;
  let before = null;
  let undo = null;

  // A theme change can replace the entire article without a document swap.
  const observer = new MutationObserver(() => {
    if (sentinel.isConnected) return;
    undo = null;
    update(source);
  });

  function close() {
    undo?.();
    undo = null;
    button.setAttribute('aria-pressed', 'false');
    button.title = 'Git diff';
  }

  function hide() {
    observer.disconnect();
    sentinel.remove();
    close();
    button.remove();
    source = null;
    before = null;
  }

  function showChanges() {
    if (!before || undo || !document.body.classList.contains('md-reader')) return;
    try {
      undo = applyRenderedDiff(article, before);
      if (!undo) return hide();
      button.setAttribute('aria-pressed', 'true');
      button.title = 'Close Git diff';
    } catch (error) {
      console.error('Git diff failed', error);
      hide();
    }
  }

  function update(base) {
    if (base === null) return hide();
    undo?.();
    undo = null;
    try {
      source = base;
      before = prepareRenderedDiff(article, base);
      if (!before) return hide();
      if (!sentinel.isConnected) article.append(sentinel);
      observer.observe(article, { childList: true });
      if (!button.isConnected) raw.before(button);
      if (sessionStorage.getItem(DIFF_MODE_KEY)) showChanges();
    } catch (error) {
      console.error('Git diff failed', error);
      hide();
    }
  }

  function prepare(pending = bridge.getGitDiff().catch(() => null)) {
    checking = true;
    const id = ++request;
    let base;
    const ready = pending.then(value => { base = value; });
    return {
      enabled: Boolean(sessionStorage.getItem(DIFF_MODE_KEY)),
      get diagramSource() {
        return this.enabled ? base : null;
      },
      async apply() {
        if (base === undefined) await ready;
        if (id !== request || !article.isConnected) return;
        checking = false;
        if (base !== source || !before) update(base);
      },
    };
  }

  function prepareSwap() {
    hide();
    return prepare();
  }

  button.addEventListener('click', () => {
    if (button.getAttribute('aria-pressed') === 'true') {
      sessionStorage.removeItem(DIFF_MODE_KEY);
      return close();
    }
    sessionStorage.setItem(DIFF_MODE_KEY, 'on');
    if (!document.body.classList.contains('md-reader')) raw.click();
    showChanges();
  });
  raw.addEventListener('click', () => {
    if (!document.body.classList.contains('md-reader')) close();
    else if (sessionStorage.getItem(DIFF_MODE_KEY)) showChanges();
  });
  window.addEventListener('focus', () => {
    if (!checking) void prepare().apply();
  });
  void prepare(window.__lmInitialDiff).apply();
  delete window.__lmInitialDiff;
  return { prepareSwap };
}
