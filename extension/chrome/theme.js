/* Shared theme, accent, and font-scale sync across popup & options */

(() => {
  const VALID_THEMES = new Set(['system', 'dark', 'light']);
  const VALID_ACCENTS = new Set(['indigo', 'emerald', 'cyan', 'rose', 'amber']);
  const VALID_SCALES = new Set(['normal', 'large']);
  const media = window.matchMedia('(prefers-color-scheme: dark)');

  let currentMode = 'system';

  function resolveTheme(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    return media.matches ? 'dark' : 'light';
  }

  function applyAppearance(prefs = {}) {
    currentMode = VALID_THEMES.has(prefs.themeMode) ? prefs.themeMode : 'system';
    const resolved = resolveTheme(currentMode);
    document.documentElement.dataset.theme = resolved;

    const accent = VALID_ACCENTS.has(prefs.accentColor) ? prefs.accentColor : 'indigo';
    document.documentElement.dataset.accent = accent;

    const scale = VALID_SCALES.has(prefs.fontScale) ? prefs.fontScale : 'normal';
    if (scale === 'large') {
      document.documentElement.dataset.fontScale = 'large';
    } else {
      delete document.documentElement.dataset.fontScale;
    }
  }

  async function loadAndApply() {
    try {
      const prefs = await chrome.storage.sync.get(['themeMode', 'accentColor', 'fontScale']);
      applyAppearance(prefs);
    } catch {
      applyAppearance({});
    }
  }

  media.addEventListener('change', () => {
    if (currentMode === 'system') {
      document.documentElement.dataset.theme = resolveTheme('system');
    }
  });

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (
        areaName === 'sync' &&
        (changes.themeMode || changes.accentColor || changes.fontScale)
      ) {
        loadAndApply();
      }
    });
  }

  globalThis.dgApplyAppearance = applyAppearance;
  loadAndApply();
})();
