export function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  } else {
    delete document.documentElement.dataset.theme;
  }
}

export function createSingleInstanceToggle(bridge) {
  const row = document.createElement('div');
  row.className = 'lm-single-instance';
  const label = 'Single instance mode';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.setAttribute('aria-label', label);
  input.title = 'Open files from Explorer in the last active window';
  input.disabled = true;
  row.append(label, input);

  function render(enabled) {
    input.checked = enabled;
    input.disabled = false;
  }

  input.addEventListener('change', () => bridge.setSingleInstance(input.checked));
  bridge.onSingleInstanceChanged(render);
  void bridge.getSingleInstance().then(render);
  return row;
}

export function createFileAssocController({
  bridge,
  container,
  statusEl,
  buttonEl,
  mutedClass,
  unregisteredStatus = '',
  unregisteredButton = 'Register .md files',
  titles = null,
  initialStatus = 'unavailable',
  onVisibilityChange = null,
}) {
  let status = initialStatus || 'unavailable';
  let busy = false;

  function render(nextStatus) {
    status = nextStatus || 'unavailable';
    const visible = status !== 'unavailable';
    container.hidden = !visible;
    onVisibilityChange?.(visible);
    if (!visible) return;

    buttonEl.disabled = busy;
    buttonEl.classList.toggle(mutedClass, status === 'registered');

    if (busy) {
      statusEl.textContent = 'Updating .md association...';
      buttonEl.textContent = '...';
      return;
    }

    if (status === 'registered') {
      statusEl.textContent = '.md files registered';
      buttonEl.textContent = 'Remove';
      if (titles?.registered) buttonEl.title = titles.registered;
    } else if (status === 'outdated') {
      statusEl.textContent = '.md path outdated';
      buttonEl.textContent = 'Update';
      if (titles?.outdated) buttonEl.title = titles.outdated;
    } else {
      statusEl.textContent = unregisteredStatus;
      buttonEl.textContent = unregisteredButton;
      if (titles?.unregistered) buttonEl.title = titles.unregistered;
    }
  }

  buttonEl.addEventListener('click', async () => {
    if (busy || !bridge?.setFileAssoc) return;
    busy = true;
    render(status);
    try {
      const next = await bridge.setFileAssoc(status !== 'registered');
      busy = false;
      render(next);
    } catch (err) {
      console.error('File association update failed:', err);
      busy = false;
      render(status);
    }
  });

  bridge?.onFileAssocChanged?.((next) => {
    busy = false;
    render(next);
  });

  render(status);
  return { render };
}
