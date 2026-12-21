import { showBlockDetails } from './blockDetails.js';
import { changedRuns, segmenter } from './diffUtils.js';

const containers = 'ul,ol,blockquote,dl';
const prose = 'h1,h2,h3,h4,h5,h6,p,li,dt,dd';
const blockChildren = 'p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,table,div,dl';
const nestedBlocks = 'pre,table,div,ul,ol';
const atomic = 'img,svg,.katex,video,audio,canvas';
const skip = '.md-reader__head-anchor,button';
const callouts = ['info', 'tip', 'success', 'warning', 'danger'];

function mediaKey(node) {
  if (node.matches('.katex')) return 'math:' + node.querySelector('annotation')?.textContent;
  if (node.matches('img,video,audio')) {
    return node.tagName + ':' + ['src', 'alt', 'title'].map(name => node.getAttribute(name) ?? '').join('|');
  }
  return node.outerHTML;
}

function content(node) {
  return node.matches('.lm-table-wrap,.lm-diagram-block') && node.firstElementChild
    ? node.firstElementChild : node;
}

function blockStyle(el) {
  switch (el.tagName) {
    case 'OL': return el.start;
    case 'BLOCKQUOTE': return callouts.find(name => el.classList.contains(name)) ?? '';
    case 'TH':
    case 'TD': return `${window.__lmDiff.cellAlignment(el)}:${el.colSpan}:${el.rowSpan}`;
    default: return '';
  }
}

function signature(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.parentElement?.closest('pre,code')) return node.data;
    return node.data.replace(/[ \t\r\n]+/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.matches(skip)) return '';
  const el = content(node);
  const source = el.dataset.mermaidSource || el.dataset.graphvizSource;
  if (source) return el.tagName + ':' + source;
  if (el.matches(atomic)) return mediaKey(el);
  const detail = el.getAttribute('href') ?? el.getAttribute('src') ?? el.getAttribute('lang') ?? '';
  const text = Array.from(el.childNodes, signature).join('');
  return `<${el.tagName}:${detail}:${el.checked ?? ''}:${blockStyle(el)}>${text}</${el.tagName}>`;
}

function compare(before, after) {
  const changes = window.__lmDiff.diffArrays(before, after, {
    comparator: (a, b) => a.key === b.key,
    timeout: 120,
  });
  if (!changes) throw new Error('Comparison timed out');
  return changes;
}

function words(block) {
  const tokens = [];
  function visit(node, parents, style) {
    if (node.nodeType === Node.TEXT_NODE) {
      let previous;
      for (const { segment } of segmenter.segment(node.data)) {
        if (previous && !segment.trim()) {
          previous.text += segment;
          continue;
        }
        previous = { key: style + segment, text: segment, parents };
        tokens.push(previous);
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(skip)) return;
    const key = style + node.tagName + ':' + (node.getAttribute('href') ?? '') + '|';
    if (node.matches(atomic) || !node.childNodes.length) {
      tokens.push({ key: key + (node.matches(atomic) ? mediaKey(node) : signature(node)), leaf: node, parents });
      return;
    }
    const nested = [...parents, node];
    for (const child of node.childNodes) visit(child, nested, key);
  }
  for (const child of block.childNodes) visit(child, [], '');
  return tokens;
}

function inlineChanges(before, after, undo) {
  const currentWords = words(after);
  const changes = compare(words(before), currentWords);
  if (!changes.some(change => change.added || change.removed)) return true;
  const sharedWords = changes.some(change =>
    !change.added && !change.removed && change.value.some(token => token.text?.trim())
  );
  if (!sharedWords && after.matches('li,p') && before.textContent !== after.textContent
      && !before.querySelector(atomic) && !after.querySelector(atomic)) return false;
  const fragment = document.createDocumentFragment();
  let currentIndex = 0;
  for (const change of changes) {
    const tokens = change.removed ? change.value : currentWords.slice(currentIndex, currentIndex + change.count);
    if (!change.removed) currentIndex += change.count;
    let target = fragment;
    if (change.added || change.removed) {
      target = document.createElement(change.added ? 'ins' : 'del');
      target.className = 'lm-diff-word';
      target.title = change.added ? 'Added' : 'Removed';
      fragment.append(target);
    }
    let previous;
    let parent;
    let trailingSpace = '';
    for (const token of tokens) {
      let text = token.text;
      if (target !== fragment && text && !token.parents.some(node => node.matches('code,pre'))) {
        if (token === tokens[0]) {
          const leading = text.match(/^[ \t\r\n]+/)?.[0] ?? '';
          if (leading) target.before(leading);
          text = text.slice(leading.length);
        }
        if (token === tokens.at(-1)) {
          trailingSpace = text.match(/[ \t\r\n]+$/)?.[0] ?? '';
          text = text.slice(0, text.length - trailingSpace.length);
        }
      }
      if (previous !== token.parents) {
        previous = token.parents;
        parent = target;
        for (const ancestor of previous) {
          const clone = ancestor.cloneNode(false);
          if (clone.matches('a[href]') && (change.added || change.removed)) {
            clone.title = target.title + ' link · ' + clone.getAttribute('href');
            if (change.removed) clone.removeAttribute('href');
          }
          parent.append(clone);
          parent = clone;
        }
      }
      parent.append(token.leaf ? token.leaf.cloneNode(true) : text);
    }
    if (target !== fragment) {
      const preceding = target.previousSibling;
      if (change.removed && trailingSpace && /^[,.]$/.test(target.textContent)
          && preceding?.nodeType === Node.TEXT_NODE) {
        preceding.data = preceding.data.replace(/[ \t\r\n]+$/, '');
      }
      if (trailingSpace) target.after(trailingSpace);
      if (tokens.every(token => !token.leaf && !token.text?.trim())) target.remove();
    }
  }
  fragment.normalize();
  const original = [...after.childNodes];
  const anchor = after.querySelector(':scope > .md-reader__head-anchor');
  if (anchor) fragment.prepend(anchor);
  after.replaceChildren(fragment);
  undo.push(() => after.replaceChildren(...original));
  return true;
}

function blocks(parent) {
  return Array.from(parent.children, node => ({ node, key: signature(node) }));
}

// Put the marker outside scrollable code, tables and diagram canvases.
function frameBlock(node) {
  if (!node.matches('pre,table,.lm-table-wrap,.lm-diagram-block,.mermaid')) return node;
  const frame = document.createElement('div');
  node.replaceWith(frame);
  frame.append(node);
  return frame;
}

function markAddition(node, undo) {
  const frame = frameBlock(node);
  frame.dataset.lmDiff = 'added';
  undo.push(() => {
    if (frame === node) delete node.dataset.lmDiff;
    else frame.replaceWith(...frame.childNodes);
  });
  return frame;
}

function insertRemoval(parent, node, next, undo) {
  node = frameBlock(node);
  node.dataset.lmDiff = 'removed';
  node.inert = true;
  parent.insertBefore(node, next);
  undo.push(() => node.remove());
  return node;
}

// Keep exact matches as anchors and pair replacements in document order.
function* tablePairs(before, after) {
  let i = 0;
  let j = 0;
  for (const { removed, added, index } of changedRuns(compare(before, after))) {
    while (j < index) yield [i++, j++];
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      yield [k < removed.length ? i++ : null, k < added.length ? j++ : null];
    }
  }
  while (j < after.length) yield [i++, j++];
}

function tableColumns(old, current) {
  const before = old.tHead?.rows[0];
  const after = current.tHead?.rows[0];
  if (before && after) {
    const left = blocks(before);
    const right = blocks(after);
    if (left.length !== right.length || left.some((cell, i) => cell.key !== right[i].key)) {
      const unique = cells => new Set(cells.map(cell => cell.key)).size === cells.length;
      if (unique(left) && unique(right)) return [...tablePairs(left, right)];
    }
  }
  const width = old.rows[0]?.cells.length;
  if (!width || width !== current.rows[0]?.cells.length) return null;
  return Array.from({ length: width }, (_, i) => [i, i]);
}

function tableRows(section, shared, side) {
  const width = section.parentElement.rows[0].cells.length;
  const rows = [];
  for (const row of section.rows) {
    if (row.cells.length !== width) return null;
    const cells = blocks(row);
    if (cells.some(({ node }) => node.colSpan !== 1 || node.rowSpan !== 1)) return null;
    // Ignore inserted and deleted columns when looking for unchanged rows.
    const key = shared.map(pair => cells[pair[side]].key).join('');
    rows.push({ row, cells, key });
  }
  return rows;
}

function diffTableRow(section, position, from, to, columns, undo) {
  const row = to?.row ?? from.row;
  if (!from) markAddition(row, undo);
  if (!to) insertRemoval(section, row, section.rows[position] ?? null, undo);
  for (const [index, [i, j]] of columns.entries()) {
    const previous = from?.cells[i];
    const cell = to?.cells[j];
    if (!from || !to) {
      // A new row has no value in a deleted column, and vice versa.
      if (previous || cell) continue;
      const blank = row.insertCell(index);
      undo.push(() => blank.remove());
    } else if (!previous) markAddition(cell.node, undo);
    else if (!cell) insertRemoval(row, previous.node, row.cells[index] ?? null, undo);
    else if (previous.key !== cell.key) inlineChanges(previous.node, cell.node, undo);
  }
}

function tableChanges(old, current, undo) {
  const columns = tableColumns(old, current);
  if (!columns || old.children.length !== current.children.length) return false;
  if (old.querySelector(nestedBlocks) || current.querySelector(nestedBlocks)) return false;
  const shared = columns.filter(([i, j]) => i !== null && j !== null);
  // Check the entire layout before moving any cells out of the old table.
  const rows = [];
  for (let s = 0; s < old.children.length; s++) {
    const before = old.children[s];
    const after = current.children[s];
    if (before.tagName !== after.tagName) return false;
    if (!before.rows) {
      if (signature(before) !== signature(after)) return false;
      continue;
    }
    const left = tableRows(before, shared, 0);
    const right = tableRows(after, shared, 1);
    if (!left || !right) return false;
    let position = 0;
    for (const [a, b] of tablePairs(left, right)) {
      const unchanged = a !== null && b !== null && left[a].key === right[b].key;
      if (!unchanged || columns.length !== shared.length) {
        rows.push({ section: after, position, from: left[a], to: right[b] });
      }
      position++;
      if (a === null || b === null || unchanged) continue;
      for (const [i, j] of shared) {
        const from = left[a].cells[i].node;
        const to = right[b].cells[j].node;
        if (from.tagName !== to.tagName || blockStyle(from) !== blockStyle(to)) return false;
      }
    }
  }
  for (const { section, position, from, to } of rows) {
    diffTableRow(section, position, from, to, columns, undo);
  }
  return true;
}

function codeLines(code) {
  const lines = [];
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let offset = 0;
  let position = 0;
  function boundary(index) {
    while (node && index > offset + node.length) {
      offset += node.length;
      node = walker.nextNode();
    }
    return [node, index - offset];
  }
  for (const text of code.textContent.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const newline = text.match(/\r?\n$/)?.[0] ?? '';
    const range = document.createRange();
    range.setStart(...boundary(position));
    range.setEnd(...boundary(position + text.length - newline.length));
    const line = document.createElement('span');
    line.className = 'lm-diff-line';
    let highlighted = range.cloneContents();
    let ancestor = range.commonAncestorContainer;
    if (ancestor.nodeType === Node.TEXT_NODE) ancestor = ancestor.parentElement;
    while (ancestor !== code) {
      const wrapper = ancestor.cloneNode(false);
      wrapper.append(highlighted);
      highlighted = wrapper;
      ancestor = ancestor.parentElement;
    }
    line.append(highlighted);
    if (newline) {
      const ending = document.createElement('span');
      ending.className = 'lm-diff-newline';
      ending.textContent = newline;
      line.append(ending);
    }
    lines.push({ key: text, node: line });
    position += text.length;
  }
  return lines;
}

function codeChanges(before, after, undo) {
  const old = before.querySelector(':scope > code');
  const current = after.querySelector(':scope > code');
  if (!old || !current || old.getAttribute('lang') !== current.getAttribute('lang')
      || old.className !== current.className) return false;
  const oldLines = codeLines(old);
  const currentLines = codeLines(current);
  let changes;
  try {
    changes = compare(oldLines, currentLines);
  } catch {
    return false;
  }
  if (!changes.some(change => change.added || change.removed)) return false;
  const display = current.cloneNode(false);
  display.classList.add('lm-diff-code');
  let index = 0;
  for (const change of changes) {
    for (const entry of change.value) {
      const line = change.removed ? entry.node : currentLines[index++].node;
      if (change.added || change.removed) line.dataset.lmLine = change.added ? 'added' : 'removed';
      display.append(line);
    }
  }
  const originalClass = current.getAttribute('class');
  current.classList.add('lm-diff-original');
  current.after(display);
  undo.push(() => {
    display.remove();
    if (originalClass === null) current.removeAttribute('class');
    else current.setAttribute('class', originalClass);
  });
  return true;
}

function ordinaryCode(node) {
  if (node.matches('pre.md-reader__code-block')) {
    return Boolean(node.querySelector(':scope > code.hljs'));
  }
  const code = node.firstElementChild;
  return node.matches('pre') && !node.attributes.length && node.children.length === 1
    && code.matches('code') && !code.attributes.length && !code.children.length;
}

function groupInline(parent, undo) {
  let group;
  for (const node of [...parent.childNodes]) {
    if (node.nodeType === Node.ELEMENT_NODE && node.matches(blockChildren)) {
      group = null;
      continue;
    }
    if (!group) {
      if (node.nodeType === Node.TEXT_NODE && !node.data.trim()) continue;
      if (node.nodeType === Node.ELEMENT_NODE && node.matches(skip)) continue;
      group = document.createElement('span');
      group.className = 'lm-diff-label';
      node.before(group);
      const wrapper = group;
      undo?.push(() => wrapper.replaceWith(...wrapper.childNodes));
    }
    group.append(node);
  }
}

function reconcile(before, after, undo) {
  const old = content(before);
  const current = content(after);
  if (old.tagName !== current.tagName || blockStyle(old) !== blockStyle(current)) return false;
  if (current.matches('table')) return tableChanges(old, current, undo);
  if (old.matches('[data-mermaid-source],[data-graphviz-source],.mermaid')
      || current.matches('[data-mermaid-source],[data-graphviz-source],.mermaid')) return false;
  const media = node => Array.from(node.querySelectorAll(atomic))
    .filter(item => !item.parentElement.closest(atomic)).map(mediaKey).join('\n');
  const text = node => {
    const clone = node.cloneNode(true);
    for (const item of clone.querySelectorAll(atomic + ',' + skip)) item.remove();
    return clone.textContent.trim();
  };
  if ((old.matches(atomic) || current.matches(atomic))
      || (media(old) !== media(current) && !text(old) && !text(current))) return false;
  if (ordinaryCode(old) && ordinaryCode(current)) {
    return codeChanges(old, current, undo);
  }
  const nested = Array.from(current.children).some(node => node.matches(blockChildren))
    || Array.from(old.children).some(node => node.matches(blockChildren));
  if (current.matches('li,dd,div,blockquote') && nested) {
    groupInline(old);
    groupInline(current, undo);
    compareBlocks(old, current, undo);
    return true;
  }
  if (current.matches(containers)) {
    compareBlocks(old, current, undo);
    return true;
  }
  if (!current.matches(prose + ',.lm-diff-label,div')) return false;
  if (old.querySelector(nestedBlocks) || current.querySelector(nestedBlocks)) return false;
  return inlineChanges(old, current, undo);
}

function blockKind(node) {
  const element = content(node);
  const diagram = element.dataset.mermaidSource ? 'mermaid'
    : element.dataset.graphvizSource ? 'graphviz' : '';
  return element.tagName + ':' + diagram;
}

function compareBlocks(before, after, undo) {
  const current = blocks(after);
  const changes = compare(blocks(before), current);
  for (const { removed, added, index } of changedRuns(changes)) {
    const alignment = compare(
      removed.map(entry => ({ key: blockKind(entry.node) })),
      added.map(entry => ({ key: blockKind(entry.node) })),
    );
    let oldIndex = 0;
    let newIndex = 0;
    for (const aligned of alignment) {
      for (let j = 0; j < aligned.count; j++) {
        const old = aligned.added ? null : removed[oldIndex++].node;
        const node = aligned.removed ? null : added[newIndex++].node;
        if (old && node && reconcile(old, node, undo)) continue;
        const next = node ?? added[newIndex]?.node ?? current[index + added.length]?.node ?? null;
        const removedFrame = old ? insertRemoval(after, old, next, undo) : null;
        const addedFrame = node ? markAddition(node, undo) : null;
        if (removedFrame && addedFrame) showBlockDetails(removedFrame, addedFrame, undo);
      }
    }
  }
}

export function prepareRenderedDiff(article, source) {
  const before = window.__lmDiff.renderBase(source);
  if (before.children.length !== article.children.length) return before;
  for (let i = 0; i < before.children.length; i++) {
    if (signature(before.children[i]) !== signature(article.children[i])) return before;
  }
  return null;
}

function renderInsertedBlocks(article) {
  void window.__lmFlushDiagrams?.();
  void window.__lmFlushKatex?.();
  void window.__lmFlushHljs?.();
  void window.__lmDiff.renderGraphviz(article);
}

export function showOriginal(article, before, sentinel) {
  const current = document.createDocumentFragment();
  const original = before.cloneNode(true);
  while (article.firstChild) current.append(article.firstChild);
  const restore = () => article.replaceChildren(current, sentinel);
  try {
    article.append(original, sentinel);
    renderInsertedBlocks(article);
    return restore;
  } catch (error) {
    restore();
    throw error;
  }
}

export function applyRenderedDiff(article, before) {
  const undo = [];
  const restore = () => {
    for (const reset of undo.reverse()) reset();
  };
  try {
    compareBlocks(before.cloneNode(true), article, undo);
    if (!undo.length) return null;
    renderInsertedBlocks(article);
    return restore;
  } catch (error) {
    restore();
    throw error;
  }
}
