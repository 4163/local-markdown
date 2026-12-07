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

export function createSwapController({
  bridge,
  sidebar,
  enhanceArticle,
  cleanupDiagrams,
  exitExpandedDiagram,
  closeImageGallery,
}) {
  let swapWaiter = null;
  let swapToken = 0;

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
    const token = ++swapToken;
    const isLiveReload = Boolean(payload.isLiveReload);
    exitExpandedDiagram();
    if (!isLiveReload) {
      closeImageGallery();
      if (payload.rootChanged && payload.fileTree) {
        sidebar.renderFileTree(payload.fileTree);
      } else {
        sidebar.highlightActiveTreeRow(payload.filePath);
      }
    }

    if (typeof window.__lmPrewarmMermaid === 'function' && payload.content) {
      try {
        await Promise.race([
          window.__lmPrewarmMermaid(payload.content, payload.isDark ? 'dark' : 'default'),
          new Promise((r) => setTimeout(r, 400)),
        ]);
      } catch {}
      if (token !== swapToken) return;
    }

    if (!isLiveReload && !document.body.classList.contains('md-reader')) {
      document.querySelector('.md-reader__btn--code-toggle')?.click();
    }

    if (!isLiveReload && payload.pushHistory && location.href !== payload.url) {
      history.pushState({ filePath: payload.filePath }, '', payload.url);
    }

    cleanupDiagrams();

    const savedScrollX = window.scrollX;
    const savedScrollY = window.scrollY;
    const article = document.querySelector('article.md-reader__markdown-content');
    const mutationPromise = waitForArticleMutation(article);

    bridge.applySwappedContent(payload.content);

    await mutationPromise;
    if (token !== swapToken) return;

    if (article) {
      enhanceArticle(article);
    }

    if (isLiveReload) {
      window.scrollTo({ left: savedScrollX, top: savedScrollY, behavior: 'instant' });
    } else {
      scrollAfterSwap(payload.hash);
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

      if (parsed.protocol === 'local-md:' && parsed.host === 'fs' && isViewablePathname(parsed.pathname)) {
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
