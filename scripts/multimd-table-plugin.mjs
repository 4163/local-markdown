import multimdTable from 'markdown-it-multimd-table-real';

const FRONTMATTER_RE = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const PIPE_ROW_RE = /^[ \t]*\|.*\|[ \t]*$/;
const TABLE_DELIM_RE =
  /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;
const SINGLE_COL_DELIM_RE = /^[ \t]*\|[ \t]*:?-{3,}:?[ \t]*\|[ \t]*$/;

function isTableDelimiter(line) {
  return TABLE_DELIM_RE.test(line) || SINGLE_COL_DELIM_RE.test(line);
}

// Normalize CRLF/BOM before markdown-it parses so YAML front matter is hidden
// consistently across initial load, in-place swap, and live reload.
function stripFrontmatter(state) {
  let src = state.src;
  if (!src) return;
  if (src.charCodeAt(0) === 0xfeff) {
    src = src.slice(1);
  }
  if (src.includes('\r')) {
    src = src.replace(/\r\n?/g, '\n');
  }
  if (src.startsWith('---')) {
    src = src.replace(FRONTMATTER_RE, '');
  }
  state.src = src;
}

// Ensure at least two blank lines before a pipe table header+delimiter when preceded
// by another table row (with 0 or 1 blank lines between them), because
// markdown-it-multimd-table treats 0 or 1 blank line as a tbody continuation.
function splitAdjacentPipeTables(state) {
  const src = state.src;
  if (!src || !src.includes('|')) return;

  const lines = src.split('\n');
  const out = [];
  let changed = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = FENCE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fenceChar) {
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^[ \t]*$/.test(line.slice(fenceMatch[0].length))) {
        fenceChar = '';
        fenceLen = 0;
      }
      out.push(line);
      continue;
    }

    if (
      !fenceChar &&
      i + 1 < lines.length &&
      PIPE_ROW_RE.test(line) &&
      !isTableDelimiter(line) &&
      isTableDelimiter(lines[i + 1])
    ) {
      let trailingBlanks = 0;
      for (let j = out.length - 1; j >= 0 && out[j].trim() === ''; j--) {
        trailingBlanks++;
      }
      const prevIdx = out.length - 1 - trailingBlanks;
      if (prevIdx >= 0 && PIPE_ROW_RE.test(out[prevIdx]) && !isTableDelimiter(out[prevIdx])) {
        while (trailingBlanks < 2) {
          out.push('');
          trailingBlanks++;
          changed = true;
        }
      }
    }

    out.push(line);
  }

  if (changed) {
    state.src = out.join('\n');
  }
}

export default function MultimdTablePlugin(md, options) {
  md.core.ruler.before('normalize', 'lm_strip_frontmatter', stripFrontmatter);
  md.core.ruler.before('block', 'lm_split_adjacent_tables', splitAdjacentPipeTables);
  multimdTable(md, options);
}
