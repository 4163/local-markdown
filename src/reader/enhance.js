import { createSidebar } from './sidebar.js';
import { installGitDiff } from './gitDiff.js';
import {
  enhanceDiagramElement,
  cleanupDiagrams,
  exitExpandedDiagram,
  hasExpandedDiagram,
} from './diagrams.js';
import { installImageGallery, closeImageGallery } from './gallery.js';
import { createSwapController } from './swap.js';

function wrapTables(article) {
  for (const table of article.querySelectorAll('table')) {
    if (table.parentElement?.closest('table, .lm-table-wrap')) continue;
    const wrap = document.createElement('div');
    wrap.className = 'lm-table-wrap';
    wrap.tabIndex = 0;
    table.parentNode.insertBefore(wrap, table);
    wrap.append(table);
  }
}

function init() {
  const bridge = window.localMarkdown;
  const bootData = window.__lmBootData ?? (bridge?.getBootData ? bridge.getBootData() : null);

  // Apply persisted tab and session width synchronously before first paint to prevent CLS.
  document.body.classList.add('lm-booting');
  const initialWidth = bootData?.sidebarWidth || 260;
  document.documentElement.style.setProperty('--lm-side-width', `${initialWidth}px`);
  document.body.dataset.lmSideTab = bootData?.sidebarTab === 'outline' ? 'outline' : 'files';

  let isEnhancing = false;
  function enhanceArticle(article) {
    if (isEnhancing || !article) return;
    isEnhancing = true;
    try {
      wrapTables(article);
      const diagrams = article.querySelectorAll('.mermaid, pre.md-reader__graphviz');
      for (const diagram of diagrams) {
        enhanceDiagramElement(diagram);
      }
    } finally {
      isEnhancing = false;
    }
  }

  let swap = null;
  let gitDiff = null;
  const sidebar = createSidebar({
    bridge,
    bootData,
    initialWidth,
    getSwapToken: () => swap?.getSwapToken() ?? 0,
  });

  if (bridge?.onFileTreeChanged) {
    bridge.onFileTreeChanged((treeData) => {
      if (sidebar.isMounted()) {
        sidebar.refreshFileTree(treeData);
      }
    });
  }

  swap = createSwapController({
    bridge,
    sidebar,
    enhanceArticle,
    cleanupDiagrams,
    exitExpandedDiagram,
    closeImageGallery,
    prepareDiff: () => gitDiff?.prepareSwap(),
  });

  installImageGallery();

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && hasExpandedDiagram()) {
      event.preventDefault();
      exitExpandedDiagram();
    }
  });

  let observedArticle = null;
  let articleObserver = null;
  let initialRevealSent = false;

  async function finishInitialReveal(article) {
    if (initialRevealSent) return;
    initialRevealSent = true;

    try {
      await Promise.race([
        window.__lmFlushDiagrams?.(),
        new Promise(resolve => setTimeout(resolve, 1500)),
      ]);
    } finally {
      enhanceArticle(article);
      requestAnimationFrame(() => {
        document.body.classList.remove('lm-booting');
        bridge?.notifyReadyToShow?.();
      });
    }
  }

  function scan() {
    if (
      !sidebar.isMounted() &&
      document.body.classList.contains('md-reader') &&
      document.querySelector('.md-reader__side')
    ) {
      sidebar.mount();
    }

    const article = document.querySelector('article.md-reader__markdown-content');
    if (article && observedArticle !== article) {
      articleObserver?.disconnect();
      observedArticle = article;
      gitDiff = installGitDiff(bridge, article);
      enhanceArticle(article);
      articleObserver = new MutationObserver(() => {
        if (isEnhancing) return;
        enhanceArticle(article);
        swap.notifyArticleMutated();
      });
      articleObserver.observe(article, { childList: true, subtree: true });
      void finishInitialReveal(article);
    }
  }

  const bodyObserver = new MutationObserver(() => scan());
  bodyObserver.observe(document.body, {
    childList: true,
    attributes: true,
    attributeFilter: ['class'],
  });

  scan();
}

if (!window.__lmEnhanced) {
  window.__lmEnhanced = true;
  init();
}
