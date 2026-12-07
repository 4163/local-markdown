import { applyTheme } from 'local-md://app/shared.js';

const input = document.getElementById('find-input');
const countEl = document.getElementById('find-count');
const prevBtn = document.getElementById('find-prev');
const nextBtn = document.getElementById('find-next');
const closeBtn = document.getElementById('find-close');

function runQuery(forward, findNext) {
  const q = input.value;
  if (!q) {
    countEl.textContent = '';
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    window.localMarkdown.stopFindInPage();
    return;
  }
  // In Electron findInPage, findNext: false starts or updates a search and findNext: true steps within it.
  window.localMarkdown.findInPage(q, forward, findNext);
}

input.addEventListener('input', () => runQuery(true, false));

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    runQuery(!event.shiftKey, true);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    window.localMarkdown.closeFindBar();
  } else if (event.key === 'F3' && input.value) {
    event.preventDefault();
    runQuery(!event.shiftKey, true);
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    input.focus();
    input.select();
  }
});

prevBtn.addEventListener('click', () => runQuery(false, true));
nextBtn.addEventListener('click', () => runQuery(true, true));
closeBtn.addEventListener('click', () => window.localMarkdown.closeFindBar());

window.localMarkdown.onOpenFind((payload) => {
  const text = typeof payload === 'string' ? payload : payload?.text;
  const theme = typeof payload === 'object' && payload !== null ? payload.theme : undefined;
  if (theme !== undefined) {
    applyTheme(theme);
  }
  if (typeof text === 'string' && text.length > 0) {
    input.value = text;
  }
  input.focus();
  input.select();
  if (input.value) {
    runQuery(true, false);
  }
});

window.localMarkdown.onFoundInPage(({ activeMatchOrdinal, matches }) => {
  if (!input.value) {
    countEl.textContent = '';
    prevBtn.disabled = true;
    nextBtn.disabled = true;
    return;
  }
  countEl.textContent = `${activeMatchOrdinal} / ${matches}`;
  prevBtn.disabled = matches === 0;
  nextBtn.disabled = matches === 0;
});

window.localMarkdown.onThemeChanged(applyTheme);
