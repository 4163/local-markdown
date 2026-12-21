import { createFileAssocController, createSingleInstanceToggle } from 'local-md://app/shared.js';

const SIDEBAR_ICONS = {
  folder:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>',
  openFile:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M3.5 19 6 11h16l-2.5 8Z"/></svg>',
  outline:
    '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  chevron:
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
};

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

export function createSidebar({ bridge, bootData, initialWidth, getSwapToken }) {
  let treeAsideEl = null;
  let rootLabelEl = null;
  let renderedRootDirNorm = '';
  let activeFileNorm = '';

  function highlightActiveTreeRow(filePath) {
    activeFileNorm = normalizePath(filePath);
    if (!treeAsideEl) return;

    let activeBtn = null;
    for (const btn of treeAsideEl.querySelectorAll('.lm-tree-row[data-file-path]')) {
      const match = normalizePath(btn.dataset.filePath) === activeFileNorm;
      btn.classList.toggle('lm-tree-row--active', match);
      if (match) {
        btn.setAttribute('aria-current', 'page');
        activeBtn = btn;
      } else {
        btn.removeAttribute('aria-current');
      }
    }

    if (activeBtn) {
      let parentList = activeBtn.closest('ul.lm-tree-list');
      while (parentList) {
        if (parentList.hidden) {
          parentList.hidden = false;
          const dirBtn = parentList.previousElementSibling;
          if (dirBtn?.classList.contains('lm-tree-row--dir')) {
            dirBtn.setAttribute('aria-expanded', 'true');
          }
        }
        parentList = parentList.parentElement?.closest('ul.lm-tree-list') || null;
      }
      activeBtn.scrollIntoView({ block: 'nearest' });
    }
  }

  function renderFileTree(treeData, previous = null) {
    if (!treeAsideEl || !rootLabelEl) return;
    treeAsideEl.textContent = '';
    if (!treeData || !Array.isArray(treeData.entries)) {
      renderedRootDirNorm = '';
      return;
    }

    renderedRootDirNorm = normalizePath(treeData.rootDir);
    rootLabelEl.textContent = treeData.rootName || '';
    rootLabelEl.title = treeData.rootDir ? `Open ${treeData.rootDir} in Explorer` : '';
    rootLabelEl.disabled = !treeData.rootDir;

    if (treeData.entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lm-tree-empty';
      empty.textContent = 'No Markdown files found.';
      treeAsideEl.append(empty);
      return;
    }

    activeFileNorm = normalizePath(treeData.activePath);

    function needsReveal(node) {
      if (node.type === 'file') {
        const key = normalizePath(node.path);
        return previous ? !previous.files.has(key) : key === activeFileNorm;
      }
      return node.children.some(needsReveal);
    }

    function buildList(nodes, depth) {
      const ul = document.createElement('ul');
      ul.className = 'lm-tree-list';

      for (const node of nodes) {
        const li = document.createElement('li');
        const indentPx = 8 + depth * 14;

        if (node.type === 'dir') {
          const expanded = previous?.expanded.has(normalizePath(node.path)) || needsReveal(node);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'lm-tree-row lm-tree-row--dir';
          btn.dataset.dirPath = node.path;
          btn.style.paddingLeft = `${indentPx}px`;
          btn.setAttribute('aria-expanded', String(expanded));
          btn.title = node.path;

          const chevron = document.createElement('span');
          chevron.className = 'lm-tree-chevron';
          chevron.innerHTML = SIDEBAR_ICONS.chevron;

          const label = document.createElement('span');
          label.className = 'lm-tree-label';
          label.textContent = node.name;

          btn.append(chevron, label);

          const childList = buildList(node.children || [], depth + 1);
          childList.hidden = !expanded;

          btn.addEventListener('click', () => {
            const next = btn.getAttribute('aria-expanded') !== 'true';
            btn.setAttribute('aria-expanded', String(next));
            childList.hidden = !next;
          });

          li.append(btn, childList);
        } else {
          const isActive = normalizePath(node.path) === activeFileNorm;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = isActive ? 'lm-tree-row lm-tree-row--active' : 'lm-tree-row';
          btn.dataset.filePath = node.path;
          btn.style.paddingLeft = `${indentPx}px`;
          btn.title = node.path;
          if (isActive) {
            btn.setAttribute('aria-current', 'page');
          }

          const badge = document.createElement('span');
          badge.className = 'lm-tree-badge';
          badge.textContent = 'M';

          const label = document.createElement('span');
          label.className = 'lm-tree-label';
          label.textContent = node.name;

          btn.append(badge, label);
          btn.addEventListener('click', () => {
            if (normalizePath(node.path) === activeFileNorm) return;
            highlightActiveTreeRow(node.path);
            bridge.openFile(node.path);
          });
          li.append(btn);
        }

        ul.append(li);
      }

      return ul;
    }

    treeAsideEl.append(buildList(treeData.entries, 0));
  }

  function refreshFileTree(treeData) {
    if (!treeAsideEl || !rootLabelEl || !treeData || !Array.isArray(treeData.entries)) return;
    if (!renderedRootDirNorm || normalizePath(treeData.rootDir) !== renderedRootDirNorm) return;

    const expanded = new Set();
    const files = new Set();
    for (const btn of treeAsideEl.querySelectorAll('.lm-tree-row')) {
      if (btn.dataset.filePath) {
        files.add(normalizePath(btn.dataset.filePath));
      } else if (btn.getAttribute('aria-expanded') === 'true') {
        expanded.add(normalizePath(btn.dataset.dirPath));
      }
    }
    const savedScrollTop = treeAsideEl.scrollTop;

    renderFileTree(treeData, { expanded, files });
    treeAsideEl.scrollTop = savedScrollTop;
  }

  function isMounted() {
    return Boolean(document.querySelector('.lm-side-header'));
  }

  function mount() {
    if (isMounted() || !bridge) return;

    const header = document.createElement('div');
    header.className = 'lm-side-header';

    const tabs = document.createElement('div');
    tabs.className = 'lm-side-tabs';
    tabs.setAttribute('role', 'tablist');

    const filesTab = document.createElement('button');
    filesTab.type = 'button';
    filesTab.className = 'lm-side-tab';
    filesTab.setAttribute('role', 'tab');
    filesTab.title = 'Files';
    filesTab.setAttribute('aria-label', 'Files');
    filesTab.innerHTML = SIDEBAR_ICONS.folder;

    const outlineTab = document.createElement('button');
    outlineTab.type = 'button';
    outlineTab.className = 'lm-side-tab';
    outlineTab.setAttribute('role', 'tab');
    outlineTab.title = 'Outline';
    outlineTab.setAttribute('aria-label', 'Outline');
    outlineTab.innerHTML = SIDEBAR_ICONS.outline;

    rootLabelEl = document.createElement('button');
    rootLabelEl.type = 'button';
    rootLabelEl.className = 'lm-side-root';
    rootLabelEl.disabled = true;
    rootLabelEl.addEventListener('click', () => {
      bridge.openRootFolder?.();
    });

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'lm-side-action';
    openBtn.title = 'Open Markdown file (Ctrl+O)';
    openBtn.setAttribute('aria-label', 'Open Markdown file');
    openBtn.innerHTML = SIDEBAR_ICONS.openFile;
    openBtn.addEventListener('click', () => {
      void bridge.openFileDialog();
    });

    tabs.append(filesTab, outlineTab);
    header.append(tabs, rootLabelEl, openBtn);

    treeAsideEl = document.createElement('nav');
    treeAsideEl.className = 'lm-file-tree';
    treeAsideEl.setAttribute('aria-label', 'Markdown files');

    const resizer = document.createElement('div');
    resizer.className = 'lm-side-resizer';
    resizer.setAttribute('role', 'separator');
    resizer.setAttribute('aria-orientation', 'vertical');
    resizer.setAttribute('aria-label', 'Resize sidebar');
    resizer.title = 'Drag to resize sidebar (double-click to reset)';

    let currentWidth = initialWidth;

    function clampWidth(raw) {
      const maxWidth = Math.min(560, Math.max(260, Math.floor(window.innerWidth * 0.5)));
      return Math.max(180, Math.min(maxWidth, Math.round(raw)));
    }

    function applySidebarWidth(width) {
      currentWidth = clampWidth(width);
      document.documentElement.style.setProperty('--lm-side-width', `${currentWidth}px`);
    }

    let dragging = false;
    resizer.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      dragging = true;
      document.body.classList.add('lm-side-resizing');
      resizer.setPointerCapture(event.pointerId);
      applySidebarWidth(event.clientX);
    });

    resizer.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      applySidebarWidth(event.clientX);
    });

    function endResize(event) {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('lm-side-resizing');
      try {
        resizer.releasePointerCapture(event.pointerId);
      } catch {}
      void bridge.setSidebarWidth?.(currentWidth);
    }

    resizer.addEventListener('pointerup', endResize);
    resizer.addEventListener('pointercancel', endResize);
    resizer.addEventListener('dblclick', () => {
      applySidebarWidth(260);
      void bridge.setSidebarWidth?.(260);
    });

    window.addEventListener('resize', () => {
      const clamped = clampWidth(currentWidth);
      if (clamped !== currentWidth) {
        applySidebarWidth(clamped);
      }
    });

    function setActiveTab(tab, persist) {
      const next = tab === 'outline' ? 'outline' : 'files';
      document.body.dataset.lmSideTab = next;
      filesTab.setAttribute('aria-selected', String(next === 'files'));
      outlineTab.setAttribute('aria-selected', String(next === 'outline'));
      if (persist) {
        void bridge.setSidebarTab(next);
      }
    }

    filesTab.addEventListener('click', () => setActiveTab('files', true));
    outlineTab.addEventListener('click', () => setActiveTab('outline', true));

    applySidebarWidth(currentWidth);
    setActiveTab(document.body.dataset.lmSideTab, false);

    if (bridge.getFileTree) {
      const swapToken = getSwapToken();
      // Defer directory scan IPC until after initial paint settles.
      setTimeout(() => {
        if (getSwapToken() !== swapToken) return;
        void bridge
          .getFileTree()
          .then((tree) => {
            if (getSwapToken() !== swapToken || !tree) return;
            renderFileTree(tree);
          })
          .catch(() => {});
      }, 0);
    }

    const footer = document.createElement('div');
    footer.className = 'lm-side-footer';

    const assocBar = document.createElement('div');
    assocBar.className = 'lm-side-footer__assoc';

    const statusLabel = document.createElement('span');
    statusLabel.className = 'lm-side-footer__status';

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'lm-side-footer__btn';

    assocBar.append(statusLabel, actionBtn);
    footer.append(assocBar, createSingleInstanceToggle(bridge));

    createFileAssocController({
      bridge,
      container: assocBar,
      statusEl: statusLabel,
      buttonEl: actionBtn,
      mutedClass: 'lm-side-footer__btn--muted',
      unregisteredStatus: 'File association',
      unregisteredButton: 'Register .md',
      titles: {
        registered: 'Remove per-user .md file association',
        outdated: 'Point .md file association to this executable',
        unregistered: 'Register .md, .markdown, .mkd, .mdx with Local Markdown',
      },
      initialStatus: bootData?.fileAssocStatus || 'unavailable',
      onVisibilityChange: (visible) => {
        document.documentElement.style.setProperty('--lm-side-footer-h', visible ? '72px' : '36px');
      },
    });

    document.body.append(header, treeAsideEl, footer, resizer);
  }

  return {
    mount,
    isMounted,
    renderFileTree,
    refreshFileTree,
    highlightActiveTreeRow,
  };
}
