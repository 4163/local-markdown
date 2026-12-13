const GALLERY_ICONS = {
  zoomOut:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><line x1="20.5" y1="20.5" x2="16.4" y2="16.4"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
  zoomIn:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7.5"/><line x1="20.5" y1="20.5" x2="16.4" y2="16.4"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>',
  reset:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>',
  prev:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
  next:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
  rotate:
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><polyline points="21 3 21 8 16 8"/></svg>',
  close:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
};

let activeGalleryClose = null;

function openImageGallery(clickedImg) {
  activeGalleryClose?.();

  const article = document.querySelector('article.md-reader__markdown-content');
  const images = article
    ? Array.from(article.querySelectorAll('img')).filter((img) => !img.closest('a'))
    : [clickedImg];
  let index = Math.max(0, images.indexOf(clickedImg));

  const overlay = document.createElement('div');
  overlay.className = 'lm-gallery';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Image viewer');

  const viewport = document.createElement('div');
  viewport.className = 'lm-gallery__viewport';

  const imgEl = document.createElement('img');
  imgEl.className = 'lm-gallery__img';
  imgEl.draggable = false;
  viewport.append(imgEl);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lm-gallery__close';
  closeBtn.title = 'Close gallery (Esc)';
  closeBtn.setAttribute('aria-label', 'Close gallery');
  closeBtn.innerHTML = GALLERY_ICONS.close;

  const controls = document.createElement('div');
  controls.className = 'lm-gallery__controls';

  const makeGalleryBtn = (icon, label) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lm-gallery__btn';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = icon;
    return btn;
  };

  const resetBtn = makeGalleryBtn(GALLERY_ICONS.reset, 'Reset image view');
  const zoomOutBtn = makeGalleryBtn(GALLERY_ICONS.zoomOut, 'Zoom out');
  const pctBtn = document.createElement('button');
  pctBtn.type = 'button';
  pctBtn.className = 'lm-gallery__pct';
  pctBtn.title = 'Reset image view';
  const zoomInBtn = makeGalleryBtn(GALLERY_ICONS.zoomIn, 'Zoom in');
  const rotateBtn = makeGalleryBtn(GALLERY_ICONS.rotate, 'Rotate clockwise');

  const split1 = document.createElement('div');
  split1.className = 'lm-gallery__split';
  const prevBtn = makeGalleryBtn(GALLERY_ICONS.prev, 'Previous image');
  const counter = document.createElement('span');
  counter.className = 'lm-gallery__counter';
  const nextBtn = makeGalleryBtn(GALLERY_ICONS.next, 'Next image');
  const split2 = document.createElement('div');
  split2.className = 'lm-gallery__split';

  controls.append(resetBtn, zoomOutBtn, pctBtn, zoomInBtn);
  if (images.length > 1) {
    controls.append(split1, prevBtn, counter, nextBtn);
  }
  controls.append(split2, rotateBtn);

  let thumbsWrap = null;
  const thumbButtons = [];
  if (images.length > 1) {
    thumbsWrap = document.createElement('div');
    thumbsWrap.className = 'lm-gallery__thumbs';
    images.forEach((srcImg, idx) => {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = 'lm-gallery__thumb';
      tb.setAttribute('aria-label', `Image ${idx + 1}`);
      const ti = document.createElement('img');
      ti.src = srcImg.src;
      ti.draggable = false;
      tb.append(ti);
      tb.addEventListener('click', (e) => {
        e.stopPropagation();
        showIndex(idx);
      });
      thumbButtons.push(tb);
      thumbsWrap.append(tb);
    });
  }

  overlay.append(viewport, closeBtn, controls);
  if (thumbsWrap) overlay.append(thumbsWrap);
  document.body.append(overlay);

  const savedOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let rotation = 0;
  let idleTimer = 0;

  function applyTransform() {
    imgEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale}) rotate(${rotation}deg)`;
    pctBtn.textContent = `${Math.round(scale * 100)}%`;
  }

  function resetTransform() {
    scale = 1;
    tx = 0;
    ty = 0;
    rotation = 0;
    applyTransform();
  }

  function setScale(next) {
    scale = Math.max(0.25, Math.min(5, +next.toFixed(2)));
    if (scale <= 1) {
      tx = 0;
      ty = 0;
    }
    applyTransform();
  }

  function showIndex(nextIdx) {
    index = Math.max(0, Math.min(images.length - 1, nextIdx));
    imgEl.src = images[index].src;
    imgEl.alt = images[index].alt || '';
    resetTransform();
    if (images.length > 1) {
      counter.textContent = `${index + 1} / ${images.length}`;
      prevBtn.disabled = index === 0;
      nextBtn.disabled = index === images.length - 1;
      thumbButtons.forEach((tb, idx) => {
        const active = idx === index;
        tb.classList.toggle('is-active', active);
        if (active) tb.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      });
    }
  }

  function poke() {
    overlay.classList.remove('is-idle');
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      if (!controls.matches(':hover') && !closeBtn.matches(':hover')) {
        overlay.classList.add('is-idle');
      }
    }, 2500);
  }

  function close() {
    clearTimeout(idleTimer);
    document.removeEventListener('keydown', onKeyDown, true);
    document.body.style.overflow = savedOverflow;
    overlay.remove();
    if (activeGalleryClose === close) activeGalleryClose = null;
  }
  activeGalleryClose = close;

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      showIndex(index - 1);
    } else if (event.key === 'ArrowRight' && index < images.length - 1) {
      event.preventDefault();
      showIndex(index + 1);
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      setScale(scale * 1.2);
    } else if (event.key === '-') {
      event.preventDefault();
      setScale(scale / 1.2);
    } else if (event.key === '0') {
      event.preventDefault();
      resetTransform();
    } else if (event.key.toLowerCase() === 'r') {
      event.preventDefault();
      rotation = (rotation + 90) % 360;
      applyTransform();
    }
  }

  document.addEventListener('keydown', onKeyDown, true);

  overlay.addEventListener('pointermove', poke);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target === viewport) close();
  });
  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });
  controls.addEventListener('click', (e) => e.stopPropagation());
  resetBtn.addEventListener('click', resetTransform);
  pctBtn.addEventListener('click', resetTransform);
  zoomOutBtn.addEventListener('click', () => setScale(scale / 1.2));
  zoomInBtn.addEventListener('click', () => setScale(scale * 1.2));
  prevBtn.addEventListener('click', () => showIndex(index - 1));
  nextBtn.addEventListener('click', () => showIndex(index + 1));
  rotateBtn.addEventListener('click', () => {
    rotation = (rotation + 90) % 360;
    applyTransform();
  });

  imgEl.addEventListener('click', (e) => e.stopPropagation());
  imgEl.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    resetTransform();
  });

  viewport.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      poke();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setScale(scale * factor);
    },
    { passive: false }
  );

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  imgEl.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    lastX = event.clientX;
    lastY = event.clientY;
    imgEl.classList.add('is-dragging');
    imgEl.setPointerCapture(event.pointerId);
  });
  imgEl.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    tx += event.clientX - lastX;
    ty += event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    applyTransform();
  });
  const endDrag = (event) => {
    if (!dragging) return;
    dragging = false;
    imgEl.classList.remove('is-dragging');
    try {
      imgEl.releasePointerCapture(event.pointerId);
    } catch {}
  };
  imgEl.addEventListener('pointerup', endDrag);
  imgEl.addEventListener('pointercancel', endDrag);

  showIndex(index);
  requestAnimationFrame(() => {
    overlay.classList.add('is-open');
    poke();
  });
}

export function installImageGallery() {
  // Intercept non-linked image clicks in capture phase so this lightbox runs instead of md-reader's viewer.
  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const target = event.target;
      if (!target || target.tagName !== 'IMG') return;
      if (!target.closest('article.md-reader__markdown-content')) return;
      if (target.closest('a')) return;
      event.preventDefault();
      event.stopPropagation();
      openImageGallery(target);
    },
    true
  );
}

export function closeImageGallery() {
  activeGalleryClose?.();
}
