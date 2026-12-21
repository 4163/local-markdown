const VIEWABLE_EXTENSIONS = new Set(['.md', '.markdown', '.mkd', '.mdx', '.txt']);

function isViewablePathname(pathname) {
  const dot = pathname.lastIndexOf('.');
  if (dot < 0) return false;
  return VIEWABLE_EXTENSIONS.has(pathname.slice(dot).toLowerCase());
}

function scrollAfterSwap(hash) {
  if (hash && hash.length > 1) {
    const targetId = hash.slice(1);
    const target =
      document.getElementById(targetId) ||
      document.getElementById(decodeURIComponent(targetId));
    if (target) {
      target.scrollIntoView({ behavior: 'instant', block: 'start' });
      return;
    }
  }
  window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
}

async function prewarmContent(source, theme) {
  if (!source) return;
  const hasDot = /^```[ \t]*(?:dot|graphviz|digraph)\b/im.test(source);
  await Promise.allSettled([
    window.__lmPrewarmMermaid?.(source, theme),
    hasDot && window.__lmPrewarmGraphviz?.(),
    window.__lmPrewarmKatex?.(source),
    window.__lmPrewarmHljs?.(source),
  ]);
}

export function createSwapController({
  bridge,
  sidebar,
  enhanceArticle,
  cleanupDiagrams,
  exitExpandedDiagram,
  closeImageGallery,
  prepareDiff,
}) {
  let swapWaiter = null;
  let swapToken = 0;
  let pendingNavigation = null;

  function waitForArticleMutation(article, timeoutMs = 80) {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        if (swapWaiter === done) swapWaiter = null;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      swapWaiter = done;
      if (!article) done();
    });
  }

  async function handleSwapDocument(payload) {
    // The watcher can send newer content before the first swap commits.
    if (!payload.isLiveReload) pendingNavigation = payload;
    else if (pendingNavigation && pendingNavigation.filePath !== payload.filePath) return;
    const navigation = pendingNavigation;
    const token = ++swapToken;
    exitExpandedDiagram();
    const savedScrollX = window.scrollX;
    const savedScrollY = window.scrollY;
    const diff = prepareDiff(payload.isLiveReload);
    const theme = payload.isDark ? 'dark' : 'default';
    const prewarmed = prewarmContent(payload.content, theme);
    if (!payload.isLiveReload) {
      closeImageGallery();
      if (payload.rootChanged && payload.fileTree) {
        sidebar.renderFileTree(payload.fileTree);
      } else {
        sidebar.highlightActiveTreeRow(payload.filePath);
      }
    }

    // Warm the baseline only if Git has already returned.
    await Promise.race([
      prewarmed.then(() => token === swapToken && prewarmContent(diff?.diagramSource, theme)),
      new Promise(resolve => setTimeout(resolve, diff?.enabled ? 1500 : 400)),
    ]);
    if (token !== swapToken) return;

    if (navigation && !document.body.classList.contains('md-reader')) {
      document.querySelector('.md-reader__btn--code-toggle')?.click();
    }

    if (navigation?.pushHistory && location.href !== navigation.url) {
      history.pushState({ filePath: navigation.filePath }, '', navigation.url);
    }

    cleanupDiagrams();

    const article = document.querySelector('article.md-reader__markdown-content');
    const mutationPromise = waitForArticleMutation(article);

    bridge.applySwappedContent(payload.content);

    await mutationPromise;
    if (token !== swapToken) return;
    pendingNavigation = null;

    if (article) {
      enhanceArticle(article);
      void diff?.apply();
    }

    if (navigation) {
      scrollAfterSwap(navigation.hash);
    } else {
      window.scrollTo({ left: savedScrollX, top: savedScrollY, behavior: 'instant' });
    }
  }

  if (bridge?.onSwapDocument) {
    bridge.onSwapDocument((payload) => {
      void handleSwapDocument(payload);
    });
  }

  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target?.closest?.('a[href]');
      if (!anchor || !anchor.closest('article.md-reader__markdown-content')) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#')) return;

      let parsed;
      try {
        parsed = new URL(anchor.href, location.href);
      } catch {
        return;
      }

      if (parsed.protocol === 'local-md:' && parsed.host === 'fs') {
        event.preventDefault();
        bridge?.navigateToUrl?.(parsed.href, true);
      }
    },
    true
  );

  window.addEventListener('popstate', () => {
    if (location.protocol === 'local-md:' && location.host === 'fs' && isViewablePathname(location.pathname)) {
      bridge?.navigateToUrl?.(location.href, false);
    }
  });

  return {
    notifyArticleMutated() {
      swapWaiter?.();
    },
    getSwapToken() {
      return swapToken;
    },
  };
}
