const DIAGRAM_PAD = 8;
const DIAGRAM_IDLE_MS = 2000;
const DIAGRAM_MIN_SCALE = 0.5;
const DIAGRAM_MAX_SCALE = 8;
const DIAGRAM_ZOOM_STEP = 0.3;

const DIAGRAM_ICONS = {
  zoomOut:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><line x1="20.5" y1="20.5" x2="16.4" y2="16.4"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
  zoomIn:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><line x1="20.5" y1="20.5" x2="16.4" y2="16.4"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
  reset:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>',
  expand:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5a1 1 0 0 1 1-1h4"/><path d="M20 9V5a1 1 0 0 0-1-1h-4"/><path d="M4 15v4a1 1 0 0 0 1 1h4"/><path d="M20 15v4a1 1 0 0 1-1 1h-4"/></svg>',
  collapse:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v4a1 1 0 0 1-1 1H4"/><path d="M15 4v4a1 1 0 0 0 1 1h4"/><path d="M9 20v-4a1 1 0 0 0-1-1H4"/><path d="M15 20v-4a1 1 0 0 1 1-1h4"/></svg>',
};

const enhancedDiagrams = new WeakMap();
const diagramCleanups = new Set();
let expandedDiagramExit = null;

function isPositiveFinite(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function measureSvgNaturalBox(svg) {
  const vb = svg.viewBox?.baseVal;
  if (vb && isPositiveFinite(vb.width) && isPositiveFinite(vb.height)) {
    return { width: vb.width, height: vb.height };
  }
  try {
    const box = svg.getBBox();
    if (isPositiveFinite(box.width) && isPositiveFinite(box.height)) {
      return { width: box.width, height: box.height };
    }
  } catch {}
  const rect = svg.getBoundingClientRect();
  return { width: rect.width || 1, height: rect.height || 1 };
}

function computeDiagramLayout(block, canvas, svg) {
  const natural = measureSvgNaturalBox(svg);
  const expanded = block.classList.contains('lm-diagram-expanded');
  const widths = [canvas.clientWidth, block.clientWidth].filter(isPositiveFinite);
  const viewportWidth = widths.length ? Math.min(...widths) : natural.width;
  const viewportHeight = expanded ? block.clientHeight || window.innerHeight : 0;

  const availW = Math.max(viewportWidth - DIAGRAM_PAD * 2, 1);
  const availH = Math.max(viewportHeight - DIAGRAM_PAD * 2, 1);
  const fitScale = expanded
    ? Math.min(availW / natural.width, availH / natural.height)
    : Math.min(availW / natural.width, 1);

  const width = natural.width * fitScale;
  const height = natural.height * fitScale;
  const x = (viewportWidth - width) / 2;
  const y = expanded ? (viewportHeight - height) / 2 : DIAGRAM_PAD;
  const finalViewportHeight = expanded ? viewportHeight : height + DIAGRAM_PAD * 2;

  return { width, height, x, y, viewportWidth, viewportHeight: finalViewportHeight, natural };
}

function makeDiagramButton(action, label, iconHtml) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'md-reader__btn';
  btn.dataset.panzoomAction = action;
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.innerHTML = iconHtml;
  return btn;
}

export function enhanceDiagramElement(canvas) {
  const resume = enhancedDiagrams.get(canvas);
  if (resume) return resume();
  const svg = canvas.querySelector('svg:not([aria-roledescription="error"])');
  if (!svg) return;

  const block = document.createElement('div');
  block.className = 'lm-diagram-block';

  canvas.classList.add('lm-diagram-canvas');
  canvas.parentNode.insertBefore(block, canvas);
  block.append(canvas);

  const controls = document.createElement('div');
  controls.className = 'lm-diagram-controls';
  const zoomOutBtn = makeDiagramButton('zoom-out', 'Zoom out', DIAGRAM_ICONS.zoomOut);
  const zoomInBtn = makeDiagramButton('zoom-in', 'Zoom in', DIAGRAM_ICONS.zoomIn);
  const resetBtn = makeDiagramButton('reset', 'Reset view', DIAGRAM_ICONS.reset);
  const expandBtn = makeDiagramButton('fullscreen', 'Expand diagram', DIAGRAM_ICONS.expand);
  controls.append(zoomOutBtn, zoomInBtn, resetBtn, expandBtn);
  block.append(controls);

  const natural = measureSvgNaturalBox(svg);
  svg.style.setProperty('--lm-diagram-aspect', String(natural.width / natural.height));

  // Transform state: screen = tx + scale * svgCoord
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let baseW = 0;
  let baseH = 0;
  let lastVpW = 0;
  let lastVpH = 0;
  let resizeRaf = 0;
  let animEndTimer = 0;

  function canPan() {
    return scale > 1 || block.classList.contains('lm-diagram-expanded');
  }

  function applyTransform(animate = false) {
    clearTimeout(animEndTimer);
    svg.classList.toggle('is-animating', animate);
    if (animate) {
      animEndTimer = window.setTimeout(() => svg.classList.remove('is-animating'), 220);
    }
    const pannable = canPan();
    canvas.classList.toggle('is-pannable', pannable);
    if (!pannable) {
      tx = (lastVpW - baseW * scale) / 2;
      ty = (lastVpH - baseH * scale) / 2;
    }
    // Snap resting translation to integer pixels and omit identity scale(1) so Chromium
    // paints crisp vector SVGs and ClearType text instead of a resampled GPU bitmap.
    const rx = panning ? tx : Math.round(tx);
    const ry = panning ? ty : Math.round(ty);
    if (scale === 1) {
      svg.style.transform = `translate(${rx}px, ${ry}px)`;
    } else {
      svg.style.transform = `translate(${rx}px, ${ry}px) scale(${scale})`;
    }
  }

  function fitAndReset(animate = false) {
    const layout = computeDiagramLayout(block, canvas, svg);
    baseW = layout.width;
    baseH = layout.height;
    lastVpW = layout.viewportWidth;
    lastVpH = layout.viewportHeight;
    svg.style.width = `${Math.round(layout.width)}px`;
    svg.style.height = `${Math.round(layout.height)}px`;
    canvas.style.height = `${Math.ceil(layout.viewportHeight)}px`;
    scale = 1;
    tx = Math.round(layout.x);
    ty = Math.round(layout.y);
    applyTransform(animate);
  }

  function zoomToPoint(nextScale, clientX, clientY, animate = false) {
    const clamped = Math.min(Math.max(nextScale, DIAGRAM_MIN_SCALE), DIAGRAM_MAX_SCALE);
    if (clamped === scale) return;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const ratio = clamped / scale;
    tx = px - (px - tx) * ratio;
    ty = py - (py - ty) * ratio;
    scale = clamped;
    applyTransform(animate);
  }

  function zoomStep(zoomIn) {
    const rect = canvas.getBoundingClientRect();
    const next = scale * Math.exp((zoomIn ? 1 : -1) * DIAGRAM_ZOOM_STEP);
    zoomToPoint(next, rect.left + rect.width / 2, rect.top + rect.height / 2, true);
  }

  let idleTimer = 0;
  const clearIdle = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
  };
  const showControls = () => block.classList.add('lm-diagram-controls-visible');
  const hideControls = () => {
    if (controls.matches(':hover') || controls.contains(document.activeElement)) return;
    block.classList.remove('lm-diagram-controls-visible');
  };
  const scheduleHide = () => {
    clearIdle();
    idleTimer = window.setTimeout(hideControls, DIAGRAM_IDLE_MS);
  };
  const pokeControls = () => {
    showControls();
    scheduleHide();
  };

  block.addEventListener('pointerenter', pokeControls);
  block.addEventListener('pointermove', pokeControls);
  block.addEventListener('pointerdown', pokeControls);
  block.addEventListener('pointerleave', () => {
    clearIdle();
    hideControls();
  });
  controls.addEventListener('pointerenter', () => {
    clearIdle();
    showControls();
  });
  controls.addEventListener('pointerleave', scheduleHide);
  controls.addEventListener('focusin', () => {
    clearIdle();
    showControls();
  });
  controls.addEventListener('focusout', scheduleHide);

  let panning = false;
  let lastX = 0;
  let lastY = 0;

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !canPan()) return;
    panning = true;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.classList.add('is-panning');
    svg.classList.remove('is-animating');
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!panning) return;
    tx += event.clientX - lastX;
    ty += event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    applyTransform(false);
  });

  const endPan = (event) => {
    if (!panning) return;
    panning = false;
    canvas.classList.remove('is-panning');
    tx = Math.round(tx);
    ty = Math.round(ty);
    applyTransform(false);
    try {
      canvas.releasePointerCapture(event.pointerId);
    } catch {}
  };
  canvas.addEventListener('pointerup', endPan);
  canvas.addEventListener('pointercancel', endPan);

  let savedHtmlOverflow = '';
  let savedBodyOverflow = '';

  function setExpanded(next) {
    const current = block.classList.contains('lm-diagram-expanded');
    if (next === current) return;

    block.classList.toggle('lm-diagram-expanded', next);
    const label = next ? 'Exit expanded view' : 'Expand diagram';
    expandBtn.setAttribute('aria-label', label);
    expandBtn.title = label;
    expandBtn.setAttribute('aria-pressed', String(next));
    expandBtn.innerHTML = next ? DIAGRAM_ICONS.collapse : DIAGRAM_ICONS.expand;

    if (next) {
      savedHtmlOverflow = document.documentElement.style.overflow;
      savedBodyOverflow = document.body.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      expandedDiagramExit = () => setExpanded(false);
    } else {
      document.documentElement.style.overflow = savedHtmlOverflow;
      document.body.style.overflow = savedBodyOverflow;
      if (expandedDiagramExit) expandedDiagramExit = null;
    }

    pokeControls();
    requestAnimationFrame(() => fitAndReset(false));
  }

  canvas.addEventListener(
    'wheel',
    (event) => {
      pokeControls();
      const expanded = block.classList.contains('lm-diagram-expanded');
      if (!expanded && !event.ctrlKey) return;
      event.preventDefault();
      const factor = Math.exp((event.deltaY < 0 ? 1 : -1) * 0.14);
      zoomToPoint(scale * factor, event.clientX, event.clientY, false);
    },
    { passive: false }
  );

  zoomOutBtn.addEventListener('click', (e) => {
    zoomStep(false);
    if (e.detail > 0) zoomOutBtn.blur();
  });
  zoomInBtn.addEventListener('click', (e) => {
    zoomStep(true);
    if (e.detail > 0) zoomInBtn.blur();
  });
  resetBtn.addEventListener('click', (e) => {
    fitAndReset(true);
    if (e.detail > 0) resetBtn.blur();
  });
  expandBtn.addEventListener('click', (e) => {
    setExpanded(!block.classList.contains('lm-diagram-expanded'));
    if (e.detail > 0) expandBtn.blur();
  });

  fitAndReset(false);

  let observing = false;
  const resizeObserver = new ResizeObserver(() => {
    if (!block.isConnected) {
      cleanup();
      return;
    }
    const next = computeDiagramLayout(block, canvas, svg);
    if (Math.abs(next.viewportWidth - lastVpW) < 1 && Math.abs(next.viewportHeight - lastVpH) < 1) {
      return;
    }
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => fitAndReset(false));
  });

  function cleanup() {
    if (!observing) return;
    observing = false;
    resizeObserver.disconnect();
    cancelAnimationFrame(resizeRaf);
    clearTimeout(animEndTimer);
    clearIdle();
    diagramCleanups.delete(cleanup);
  }

  // Switching back from HEAD reconnects the same diagram and its controls.
  function observe() {
    if (observing) return;
    observing = true;
    diagramCleanups.add(cleanup);
    resizeObserver.observe(block);
  }
  enhancedDiagrams.set(canvas, observe);
  observe();
}

export function cleanupDiagrams() {
  for (const cleanup of Array.from(diagramCleanups)) {
    cleanup();
  }
}

export function exitExpandedDiagram() {
  expandedDiagramExit?.();
}

export function hasExpandedDiagram() {
  return Boolean(expandedDiagramExit);
}
