import { changedRuns, segmenter } from './diffUtils.js';

const tokens = text => [...segmenter.segment(text)].map(part => part.segment);
const opaque = '[data-graphviz-source],.katex,img,video,audio,svg';

function source(frame) {
  const nodes = (frame.matches(opaque) ? [frame] : [...frame.querySelectorAll(opaque)])
    .filter(node => !node.closest('button,.md-reader__head-anchor,.lm-diagram-controls')
      && !node.parentElement?.closest(opaque));
  return nodes.map(node => {
    if (node.dataset.graphvizSource) return window.__lmDiff.decodeGraphvizSource(node.dataset.graphvizSource);
    if (node.matches('.katex')) return node.querySelector('annotation')?.textContent ?? '';
    if (node.matches('img,video,audio')) {
      const value = node.getAttribute('src') ?? '';
      const location = /^(data|blob):/i.test(value) ? '' : value;
      return [node.getAttribute('alt'), node.getAttribute('title'), location].filter(Boolean).join(' ');
    }
    return [...node.querySelectorAll('text')].map(label => label.textContent).join('\n');
  }).join('\n');
}

function emphasize(line, before, after, added) {
  const changes = window.__lmDiff.diffArrays(tokens(before), tokens(after), { timeout: 40 });
  if (!changes) {
    line.textContent = added ? after : before;
    return;
  }
  for (const change of changes) {
    if (added ? change.removed : change.added) continue;
    const text = change.value.join('');
    if (change.added || change.removed) {
      const mark = document.createElement('span');
      mark.className = 'lm-diff-detail-word';
      mark.textContent = text;
      line.append(mark);
    } else line.append(text);
  }
}

function labelOwner(label) {
  if (label.matches('.edgeLabel')) {
    return 'edge:' + (label.querySelector('.label[data-id]')?.dataset.id ?? '');
  }
  const node = label.closest('.node');
  if (!node) return '';
  // ELK wraps the flowchart node name in a render ID and a running counter.
  const id = node.dataset.id ?? node.id.match(/^(?:lm-mermaid-\d+-)?flowchart-(.+)-\d+$/)?.[1];
  return 'node:' + (id ?? '');
}

function labels(frame) {
  const groups = new Map();
  for (const label of frame.querySelectorAll('.nodeLabel,.edgeLabel,svg text')) {
    if (label.parentElement.closest('.nodeLabel,.edgeLabel')) continue;
    const text = label.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const key = labelOwner(label) + '\0' + text;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(label);
  }
  return groups;
}

function markLabels(before, after, undo) {
  const changed = new Set();
  function reset() {
    for (const node of changed) node.classList.remove('lm-diff-diagram-added', 'lm-diff-diagram-removed');
    changed.clear();
  }
  function update() {
    reset();
    if (!before.querySelector('svg') || !after.querySelector('svg')) return;
    const old = labels(before);
    const current = labels(after);
    for (const [groups, other, kind] of [[old, current, 'removed'], [current, old, 'added']]) {
      for (const [key, nodes] of groups) {
        for (let i = other.get(key)?.length ?? 0; i < nodes.length; i++) {
          nodes[i].classList.add('lm-diff-diagram-' + kind);
          changed.add(nodes[i]);
        }
      }
    }
  }
  const observer = new MutationObserver(update);
  observer.observe(before, { childList: true, subtree: true });
  observer.observe(after, { childList: true, subtree: true });
  undo.push(() => {
    observer.disconnect();
    reset();
  });
  update();
}

export function showBlockDetails(before, after, undo) {
  try {
    if (before.querySelector('[data-mermaid-source]')) {
      markLabels(before, after, undo);
      return;
    }
    const old = source(before);
    const current = source(after);
    if (!old || !current || old === current) return;
    const changes = window.__lmDiff.diffArrays(old.split(/\r?\n/), current.split(/\r?\n/), { timeout: 80 });
    if (!changes) return;
    const inset = document.createElement('div');
    inset.className = 'lm-diff-details';
    for (const { removed, added } of changedRuns(changes)) {
      for (const [lines, kind] of [[removed, 'removed'], [added, 'added']]) {
        for (let j = 0; j < lines.length; j++) {
          const line = document.createElement('div');
          line.className = 'lm-diff-line';
          line.dataset.lmLine = kind;
          emphasize(line, removed[j] ?? '', added[j] ?? '', kind === 'added');
          inset.append(line);
        }
      }
    }
    if (!inset.childNodes.length) return;
    before.before(inset);
    undo.push(() => inset.remove());
    if (before.querySelector('[data-graphviz-source]')) markLabels(before, after, undo);
  } catch (error) {
    console.debug('Block change details unavailable', error);
  }
}
