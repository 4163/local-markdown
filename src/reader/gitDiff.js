let renderedDiffPromise = null;
function loadRenderedDiff() {
  if (!renderedDiffPromise) {
    renderedDiffPromise = import('./renderedDiff.js').catch(err => {
      renderedDiffPromise = null;
      throw err;
    });
  }
  return renderedDiffPromise;
}

const DIFF_MODE_KEY = 'localMarkdown.diffMode';

function gitButton(className, label, icon) {
  const button = document.createElement('button');
  button.className = 'md-reader__btn lm-git-toggle ' + className;
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', 'false');
  button.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">
    <g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
      ${icon}
    </g></svg>`;
  return button;
}

export function installGitDiff(bridge, article) {
  const raw = document.querySelector('.md-reader__button-wrap .md-reader__btn--code-toggle');
  if (!raw) return;
  const diff = gitButton('lm-diff-toggle', 'Git diff', `
    <rect x="2" y="1.5" width="16" height="17" rx="2.5"/>
    <path d="M7 7h6m-3-3v6m-3 4h6"/>`);
  const original = gitButton('lm-original-toggle', 'Show original (HEAD)', `
    <circle cx="10" cy="10" r="8" stroke="none"/>
    <path d="M2 3v5h5M2 8a8 8 0 1 1 .6 5"/>
    <path d="M10 5.5V10l3 2"/>`);
  let mode = sessionStorage.getItem(DIFF_MODE_KEY) ? diff : null;

  const sentinel = document.createComment('Git diff');
  let request = 0;
  let updateSeq = 0;
  let checking = false;
  let source = null;
  let before = null;
  let undo = null;

  // A theme change can replace the entire article without a document swap.
  const observer = new MutationObserver(() => {
    if (sentinel.isConnected) return;
    undo = null;
    void update(source);
  });

  function close() {
    undo?.();
    undo = null;
    for (const button of [diff, original]) {
      button.setAttribute('aria-pressed', 'false');
      button.title = button.getAttribute('aria-label');
    }
  }

  function hide() {
    updateSeq += 1;
    observer.disconnect();
    close();
    sentinel.remove();
    diff.remove();
    original.remove();
    source = null;
    before = null;
  }

  let diffMod = null;

  function showSelectedView() {
    if (!mode || !before || undo || !document.body.classList.contains('md-reader')) return;
    try {
      undo = mode === diff
        ? diffMod.applyRenderedDiff(article, before)
        : diffMod.showOriginal(article, before, sentinel);
      if (!undo) return hide();
      mode.setAttribute('aria-pressed', 'true');
      mode.title = mode === diff ? 'Close Git diff' : 'Show modified file';
    } catch (error) {
      console.error('Git diff failed', error);
      hide();
    }
  }

  async function update(base) {
    if (base === null) return hide();
    close();
    before = null;
    const seq = ++updateSeq;
    const reqId = request;
    try {
      const [mod] = await Promise.all([
        loadRenderedDiff(),
        window.__lmDiff?.ensureLoaded?.(base),
      ]);
      if (seq !== updateSeq || reqId !== request || !article.isConnected) return;
      diffMod = mod;
      source = base;
      before = diffMod.prepareRenderedDiff(article, base);
      if (!before) return hide();
      if (!sentinel.isConnected) article.append(sentinel);
      observer.observe(article, { childList: true });
      if (!diff.isConnected) raw.before(original, diff);
      showSelectedView();
    } catch (error) {
      if (seq !== updateSeq) return;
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
      enabled: Boolean(mode),
      get diagramSource() {
        return this.enabled ? base : null;
      },
      async apply() {
        if (base === undefined) await ready;
        if (id !== request || !article.isConnected) return;
        checking = false;
        if (base !== source || !before) void update(base);
      },
    };
  }

  function prepareSwap(isLiveReload) {
    if (!isLiveReload && mode === original) mode = null;
    hide();
    return prepare();
  }

  for (const button of [diff, original]) {
    button.addEventListener('click', () => {
      mode = undo && mode === button ? null : button;
      if (mode === diff) sessionStorage.setItem(DIFF_MODE_KEY, 'on');
      else sessionStorage.removeItem(DIFF_MODE_KEY);
      close();
      if (!document.body.classList.contains('md-reader')) raw.click();
      else showSelectedView();
    });
  }
  raw.addEventListener('click', () => {
    if (!document.body.classList.contains('md-reader')) close();
    else showSelectedView();
  });
  window.addEventListener('focus', () => {
    if (!checking) void prepare().apply();
  });
  // Defer spawning git until after the initial document render settles.
  setTimeout(() => {
    if (!article.isConnected) return;
    void prepare().apply();
  }, 0);
  return { prepareSwap };
}
