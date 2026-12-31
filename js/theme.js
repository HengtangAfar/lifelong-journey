// Loaded before CSS in the studio, workspaces and each nested tool. Local
// files can have separate storage origins, so the outer page owns the state.
((win) => {
  const FP = (win.FP ||= {});
  const key = 'fp.studio.theme';
  const root = document.documentElement;
  const hosted = win !== win.parent;
  const valid = (value) => value === 'cosmos' || value === 'porcelain';
  const read = (name) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  };
  const send = (target, type, theme) => FP.Frames.post(target, { type: 'fp-theme-' + type, theme });
  const frames = () => FP.Frames.children();
  let value;
  function syncButtons() {
    const mark = value === 'porcelain' ? 'studio-mark-porcelain.svg' : 'studio-mark.svg';
    for (const node of document.querySelectorAll('img[src*="studio-mark"], link[rel="icon"][href*="studio-mark"]')) {
      const attr = node.tagName === 'IMG' ? 'src' : 'href';
      const path = node.getAttribute(attr);
      if (!path.endsWith(mark)) node.setAttribute(attr, path.replace(/[^/]+$/, mark));
    }
    for (const node of document.querySelectorAll('[data-theme-choice]')) {
      const selected = node.dataset.themeChoice === value;
      node.classList.toggle('active', selected);
      node.setAttribute('aria-pressed', String(selected));
    }
    for (const node of document.querySelectorAll('[data-theme-toggle]')) {
      const light = value === 'porcelain';
      node.textContent = light ? '☾' : '☼';
      node.title = '全局切换为' + (light ? '苍穹' : '瓷白');
      node.setAttribute('aria-label', node.title);
    }
  }
  function apply(theme) {
    if (!valid(theme) || value === theme) return;
    value = root.dataset.theme = theme;
    try {
      if (read(key) !== theme) localStorage.setItem(key, theme);
    } catch {}
    syncButtons();
    win.dispatchEvent(new CustomEvent('fp-theme-change', { detail: theme }));
    for (const child of frames()) send(child, 'apply', theme);
  }
  function set(theme) {
    if (!valid(theme)) return;
    apply(theme);
    if (hosted) send(win.parent, 'set', theme);
  }
  FP.Theme = {
    get value() {
      return value;
    },
    get light() {
      return value === 'porcelain';
    },
    get street() {
      return this.light ? 'light' : 'dark';
    },
    set,
    syncButtons
  };
  const initial = [key, 'fp.home.theme', 'fp_studio_wr_stage_v2'].map(read).find(valid);
  apply(initial || 'cosmos');
  win.addEventListener('message', (e) => {
    const { type, theme } = e.data || {};
    if (hosted && FP.Frames.isParentMessage(e) && type === 'fp-theme-apply') return apply(theme);
    if (type !== 'fp-theme-request' && type !== 'fp-theme-set') return;
    if (!FP.Frames.isChildMessage(e)) return;
    if (type === 'fp-theme-request') send(e.source, 'apply', value);
    else set(theme);
  });
  if (!hosted)
    win.addEventListener('storage', (e) => {
      if (e.key === key) apply(e.newValue);
    });
  if (hosted) send(win.parent, 'request');
  document.addEventListener('DOMContentLoaded', syncButtons);
  document.addEventListener(
    'click',
    (event) => {
      const button = event.target.closest('[data-theme-choice], [data-theme-toggle]');
      if (button) set(button.dataset.themeChoice || (FP.Theme.light ? 'cosmos' : 'porcelain'));
    },
    true
  );
})(window);
