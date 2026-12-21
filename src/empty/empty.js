import {
  applyTheme,
  createFileAssocController,
  createSingleInstanceToggle,
} from 'local-md://app/shared.js';

const dropCard = document.getElementById('drop-card');
const openBtn = document.getElementById('open-btn');
const recentSection = document.getElementById('recent-section');
const recentList = document.getElementById('recent-list');
const assocBar = document.getElementById('assoc-bar');
const assocStatusEl = document.getElementById('assoc-status');
const assocBtn = document.getElementById('assoc-btn');

function renderRecent(files) {
  recentList.textContent = '';
  if (!Array.isArray(files) || files.length === 0) {
    recentSection.hidden = true;
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const file of files) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recent-btn';
    btn.title = file.path;

    const name = document.createElement('span');
    name.className = 'recent-name';
    name.textContent = file.name;

    const dir = document.createElement('span');
    dir.className = 'recent-dir';
    dir.textContent = file.dir;

    btn.append(name, dir);
    btn.addEventListener('click', () => {
      window.localMarkdown.openFile(file.path);
    });
    li.append(btn);
    fragment.append(li);
  }

  recentList.append(fragment);
  recentSection.hidden = false;
}

openBtn.addEventListener('click', () => {
  void window.localMarkdown.openFileDialog();
});

let dragDepth = 0;
window.addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  dragDepth += 1;
  dropCard.classList.add('drag-over');
});

window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropCard.classList.remove('drag-over');
  }
});

window.addEventListener('drop', () => {
  dragDepth = 0;
  dropCard.classList.remove('drag-over');
});

assocBar.after(createSingleInstanceToggle(window.localMarkdown));
const assocController = createFileAssocController({
  bridge: window.localMarkdown,
  container: assocBar,
  statusEl: assocStatusEl,
  buttonEl: assocBtn,
  mutedClass: 'assoc-btn--muted',
});

window.localMarkdown.onThemeChanged(applyTheme);
window.localMarkdown.onRecentFilesChanged(renderRecent);

void window.localMarkdown
  .getInitialState()
  .then(({ theme, recentFiles, fileAssocStatus }) => {
    applyTheme(theme);
    renderRecent(recentFiles);
    if (fileAssocStatus !== 'unavailable') {
      assocController.render(fileAssocStatus);
    }
  })
  .finally(() => {
    window.localMarkdown.notifyReadyToShow();
  });
