const PENDING_SELECTOR =
  '.mermaid[data-mermaid-source]:not([data-mermaid-status="ready"]):not([data-mermaid-status="rendering"])';
const GRAPHVIZ_SOURCE_PREFIX =
  /^(?:strict\s+)?(?:(?:di)?graph\b(?:\s+["\w.-]+)?\s*\{|(?:di)?graph\s*\{)/i;

const MAX_CACHE_ENTRIES = 128;
const svgCache = new Map();

let renderSeq = 0;
let renderQueued = false;
let initializedTheme = null;
let inflightFlush = null;
let mermaidModule = null;
let mermaidLoadPromise = null;

async function ensureMermaidLoaded() {
  if (mermaidModule) return mermaidModule;
  if (!mermaidLoadPromise) {
    mermaidLoadPromise = Promise.all([
      import('mermaid'),
      import('@mermaid-js/layout-elk'),
    ])
      .then(([mMod, elkMod]) => {
        const m = mMod.default ?? mMod;
        const elk = elkMod.default ?? elkMod;
        m.registerLayoutLoaders(elk);
        mermaidModule = m;
        return m;
      })
      .catch((err) => {
        mermaidLoadPromise = null;
        throw err;
      });
  }
  return mermaidLoadPromise;
}

function escapeAttr(value) {
  return encodeURIComponent(value);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cacheKey(theme, source) {
  return `${theme}\0${source}`;
}

function getCachedSvg(theme, source) {
  const key = cacheKey(theme, source);
  const hit = svgCache.get(key);
  if (hit !== undefined) {
    // Refresh insertion order for LRU eviction.
    svgCache.delete(key);
    svgCache.set(key, hit);
  }
  return hit;
}

function setCachedSvg(theme, source, svg) {
  const key = cacheKey(theme, source);
  svgCache.delete(key);
  svgCache.set(key, svg);
  if (svgCache.size > MAX_CACHE_ENTRIES) {
    const oldest = svgCache.keys().next().value;
    if (oldest !== undefined) svgCache.delete(oldest);
  }
}

function ensureMermaidTheme(mermaid, theme) {
  const normalized = theme === 'dark' ? 'dark' : 'default';
  if (initializedTheme === normalized) return;
  initializedTheme = normalized;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'loose',
    theme: normalized,
    layout: 'elk',
    elk: {
      mergeEdges: false,
      nodePlacementStrategy: 'BRANDES_KOEPF',
    },
    flowchart: {
      htmlLabels: true,
      useMaxWidth: true,
    },
  });
}

const JUMP_ARC_RADIUS = 4.5;
const PATH_CMD_RE = /([MLQ])([^MLQ]*)/gi;

function parseOrthoCommands(d) {
  const cmds = [];
  let cx = 0;
  let cy = 0;
  let match;
  PATH_CMD_RE.lastIndex = 0;
  while ((match = PATH_CMD_RE.exec(d)) !== null) {
    const type = match[1].toUpperCase();
    const nums = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (type === 'M' && nums.length >= 2) {
      const [x, y] = nums;
      cmds.push({ type: 'M', x, y });
      cx = x;
      cy = y;
    } else if (type === 'L' && nums.length >= 2) {
      const [x, y] = nums;
      cmds.push({ type: 'L', x1: cx, y1: cy, x, y });
      cx = x;
      cy = y;
    } else if (type === 'Q' && nums.length >= 4) {
      const [qx, qy, x, y] = nums;
      cmds.push({ type: 'Q', qx, qy, x, y });
      cx = x;
      cy = y;
    } else {
      return null;
    }
  }
  return cmds.length > 0 ? cmds : null;
}

// Add schematic semicircular jump arcs where orthogonal ELK horizontal wires cross vertical wires.
function addCrossingJumpArcs(svgMarkup) {
  if (typeof document === 'undefined' || !svgMarkup.includes('flowchart-link')) {
    return svgMarkup;
  }

  const host = document.createElement('div');
  host.innerHTML = svgMarkup;
  const svgEl = host.querySelector('svg');
  if (!svgEl) return svgMarkup;

  const edgePaths = Array.from(svgEl.querySelectorAll('path.flowchart-link'));
  if (edgePaths.length < 2) return svgMarkup;

  const parsed = edgePaths.map((el) => parseOrthoCommands(el.getAttribute('d') || ''));
  const verticals = [];

  for (let i = 0; i < parsed.length; i++) {
    const cmds = parsed[i];
    if (!cmds) continue;
    for (const cmd of cmds) {
      if (cmd.type === 'L' && Math.abs(cmd.x1 - cmd.x) < 0.5 && Math.abs(cmd.y1 - cmd.y) > 2) {
        verticals.push({
          pathIdx: i,
          x: (cmd.x1 + cmd.x) / 2,
          yMin: Math.min(cmd.y1, cmd.y),
          yMax: Math.max(cmd.y1, cmd.y),
        });
      }
    }
  }

  if (verticals.length === 0) return svgMarkup;

  let modified = false;

  for (let i = 0; i < parsed.length; i++) {
    const cmds = parsed[i];
    if (!cmds) continue;

    let pathChanged = false;
    const parts = [];

    for (const cmd of cmds) {
      if (cmd.type === 'M') {
        parts.push(`M${cmd.x},${cmd.y}`);
        continue;
      }
      if (cmd.type === 'Q') {
        parts.push(`Q${cmd.qx},${cmd.qy} ${cmd.x},${cmd.y}`);
        continue;
      }

      const isHoriz = Math.abs(cmd.y1 - cmd.y) < 0.5 && Math.abs(cmd.x1 - cmd.x) > 4;
      if (!isHoriz) {
        parts.push(`L${cmd.x},${cmd.y}`);
        continue;
      }

      const y = (cmd.y1 + cmd.y) / 2;
      const xMin = Math.min(cmd.x1, cmd.x);
      const xMax = Math.max(cmd.x1, cmd.x);
      const dir = cmd.x >= cmd.x1 ? 1 : -1;

      const rawCrossings = [];
      for (const v of verticals) {
        if (v.pathIdx === i) continue;
        if (y > v.yMin + 1.5 && y < v.yMax - 1.5 && v.x > xMin + 2 && v.x < xMax - 2) {
          rawCrossings.push(v.x);
        }
      }

      if (rawCrossings.length === 0) {
        parts.push(`L${cmd.x},${cmd.y}`);
        continue;
      }

      rawCrossings.sort((a, b) => (dir > 0 ? a - b : b - a));
      // Deduplicate identical vertical wires at the same X coordinate.
      const crossings = [];
      for (const x of rawCrossings) {
        if (crossings.length === 0 || Math.abs(x - crossings[crossings.length - 1]) > 1.5) {
          crossings.push(x);
        }
      }

      pathChanged = true;
      modified = true;

      let cursorX = cmd.x1;
      for (let k = 0; k < crossings.length; k++) {
        const cx = crossings[k];
        const distPrev = Math.abs(cx - cursorX);
        const distNext =
          k + 1 < crossings.length
            ? Math.abs(crossings[k + 1] - cx) / 2
            : Math.abs(cmd.x - cx);
        const r = Math.min(JUMP_ARC_RADIUS, distPrev - 0.5, distNext - 0.5);
        if (r < 1.5) continue;

        const startX = +(cx - dir * r).toFixed(2);
        const endX = +(cx + dir * r).toFixed(2);
        const sweep = dir > 0 ? 1 : 0;
        const rFixed = +r.toFixed(2);
        parts.push(`L${startX},${y}A${rFixed},${rFixed} 0 0 ${sweep} ${endX},${y}`);
        cursorX = endX;
      }

      parts.push(`L${cmd.x},${cmd.y}`);
    }

    if (pathChanged) {
      edgePaths[i].setAttribute('d', parts.join(''));
    }
  }

  return modified ? host.innerHTML : svgMarkup;
}

async function flushPendingDiagrams() {
  renderQueued = false;
  // Another waiter can start a new batch while this one is suspended.
  while (inflightFlush) {
    await inflightFlush;
  }

  const run = (async () => {
    const nodes = Array.from(document.querySelectorAll(PENDING_SELECTOR));
    if (nodes.length === 0) return;

    for (const node of nodes) {
      const encoded = node.getAttribute('data-mermaid-source');
      if (!encoded) continue;
      const theme = node.getAttribute('data-mermaid-theme') || 'default';
      const source = decodeURIComponent(encoded);

      const cached = getCachedSvg(theme, source);
      if (cached !== undefined) {
        node.innerHTML = cached;
        node.setAttribute('data-mermaid-status', 'ready');
        continue;
      }

      node.setAttribute('data-mermaid-status', 'rendering');

      try {
        const mermaid = await ensureMermaidLoaded();
        ensureMermaidTheme(mermaid, theme);
        const id = `lm-mermaid-${++renderSeq}`;
        const { svg: rawSvg, bindFunctions } = await mermaid.render(id, source);
        const svg = addCrossingJumpArcs(rawSvg);
        setCachedSvg(theme, source, svg);
        node.innerHTML = svg;
        bindFunctions?.(node);
        node.setAttribute('data-mermaid-status', 'ready');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        node.setAttribute('data-mermaid-status', 'error');
        node.innerHTML = `<div class="lm-diagram-error"><strong>Diagram syntax error</strong><pre>${escapeHtml(
          message
        )}</pre></div>`;
      }
    }
  })();

  inflightFlush = run;
  try {
    await run;
  } finally {
    if (inflightFlush === run) inflightFlush = null;
  }
}

function scheduleFlush() {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    void flushPendingDiagrams();
  });
}

const MERMAID_FENCE_RE = /^```[ \t]*mermaid[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gim;

async function prewarmMermaid(markdownText, theme) {
  if (typeof markdownText !== 'string' || !markdownText.includes('mermaid')) return;
  const normalized = theme === 'dark' ? 'dark' : 'default';
  for (const match of markdownText.matchAll(MERMAID_FENCE_RE)) {
    // Match markdown-it's newline normalization so Windows files hit the SVG cache.
    const code = match[1].replace(/\r\n?/g, '\n').trim();
    if (!code || getCachedSvg(normalized, code) !== undefined) continue;
    // Skip Graphviz DOT blocks inside mermaid fences; md-reader's graphviz plugin owns those.
    if (GRAPHVIZ_SOURCE_PREFIX.test(code)) continue;
    try {
      const mermaid = await ensureMermaidLoaded();
      ensureMermaidTheme(mermaid, normalized);
      const id = `lm-mermaid-${++renderSeq}`;
      const { svg: rawSvg } = await mermaid.render(id, code);
      setCachedSvg(normalized, code, addCrossingJumpArcs(rawSvg));
    } catch {
      // Let normal render path display syntax errors if any.
    }
  }
}

// Expose hooks so enhance.js can prewarm uncached diagrams before swapping content in place.
if (typeof window !== 'undefined') {
  window.__lmFlushDiagrams = flushPendingDiagrams;
  window.__lmPrewarmMermaid = prewarmMermaid;
}

export default function MermaidV11Plugin(md, options = {}) {
  const theme = options?.theme === 'dark' ? 'dark' : 'default';
  const fallbackFence = md.renderer.rules.fence?.bind(md.renderer.rules);

  md.renderer.rules.fence = (tokens, idx, mdOpts, env, self) => {
    const token = tokens[idx];
    const info = token.info.trim().toLowerCase();
    if (info === 'mermaid') {
      const code = token.content.trim();
      const cached = getCachedSvg(theme, code);
      if (cached !== undefined) {
        return `<div class="mermaid" data-mermaid-source="${escapeAttr(code)}" data-mermaid-theme="${theme}" data-mermaid-status="ready">${cached}</div>`;
      }
      scheduleFlush();
      return `<div class="mermaid" data-mermaid-source="${escapeAttr(code)}" data-mermaid-theme="${theme}"></div>`;
    }
    if (fallbackFence) {
      return fallbackFence(tokens, idx, mdOpts, env, self);
    }
    return self.renderToken(tokens, idx, mdOpts);
  };
}
