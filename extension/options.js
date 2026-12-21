document.addEventListener('DOMContentLoaded', async () => {
  const form = document.getElementById('settingsForm');
  const gatewayUrlInput = document.getElementById('gatewayUrl');
  const apiTokenInput = document.getElementById('apiToken');
  const defaultDirInput = document.getElementById('defaultDir');
  const dirSuggestions = document.getElementById('dirSuggestions');
  const loadDirsBtn = document.getElementById('loadDirsBtn');
  const excludedDomainsInput = document.getElementById('excludedDomains');
  const autoSwitchInput = document.getElementById('autoSwitchActivity');
  const forwardHeadersInput = document.getElementById('forwardHeaders');
  const toggleTokenBtn = document.getElementById('toggleTokenBtn');
  const testBtn = document.getElementById('testBtn');
  const statusMessage = document.getElementById('statusMessage');
  const connPill = document.getElementById('connPill');
  const themeBtns = document.querySelectorAll('[data-theme-mode]');
  const scaleBtns = document.querySelectorAll('[data-font-scale]');
  const swatchBtns = document.querySelectorAll('[data-accent]');

  let themeMode = 'system';
  let fontScale = 'normal';
  let accentColor = 'indigo';

  const saved = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
    'excludedDomains',
    'autoSwitchActivity',
    'forwardHeaders',
    'themeMode',
    'fontScale',
    'accentColor',
  ]);

  if (saved.gatewayUrl) gatewayUrlInput.value = saved.gatewayUrl;
  if (saved.apiToken) apiTokenInput.value = saved.apiToken;
  if (saved.defaultDir) defaultDirInput.value = saved.defaultDir;
  if (saved.excludedDomains) excludedDomainsInput.value = saved.excludedDomains;
  autoSwitchInput.checked = saved.autoSwitchActivity !== false;
  forwardHeadersInput.checked = Boolean(saved.forwardHeaders);

  themeMode = saved.themeMode || 'system';
  fontScale = saved.fontScale || 'normal';
  accentColor = saved.accentColor || 'indigo';
  syncAppearanceButtons();

  function syncAppearanceButtons() {
    themeBtns.forEach((b) => b.classList.toggle('active', b.dataset.themeMode === themeMode));
    scaleBtns.forEach((b) => b.classList.toggle('active', b.dataset.fontScale === fontScale));
    swatchBtns.forEach((b) => b.classList.toggle('active', b.dataset.accent === accentColor));
  }

  function previewAppearance() {
    syncAppearanceButtons();
    if (typeof globalThis.dgApplyAppearance === 'function') {
      globalThis.dgApplyAppearance({ themeMode, fontScale, accentColor });
    }
  }

  themeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      themeMode = btn.dataset.themeMode;
      previewAppearance();
      chrome.storage.sync.set({ themeMode });
    });
  });

  scaleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      fontScale = btn.dataset.fontScale;
      previewAppearance();
      chrome.storage.sync.set({ fontScale });
    });
  });

  swatchBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      accentColor = btn.dataset.accent;
      previewAppearance();
      chrome.storage.sync.set({ accentColor });
    });
  });

  toggleTokenBtn.addEventListener('click', () => {
    const show = apiTokenInput.type === 'password';
    apiTokenInput.type = show ? 'text' : 'password';
    toggleTokenBtn.textContent = show ? 'Hide' : 'Show';
  });

  loadDirsBtn.addEventListener('click', async () => {
    const url = normalizeUrl(gatewayUrlInput.value);
    const token = apiTokenInput.value.trim();
    if (!url || !token) {
      showMessage('Enter Gateway URL and API Token first.', 'error');
      return;
    }
    const originPattern = toOriginPattern(url);
    if (!originPattern) {
      showMessage('Invalid Gateway URL.', 'error');
      return;
    }
    const granted = await chrome.permissions.request({ origins: [originPattern] }).catch(() => false);
    if (!granted) {
      showMessage(`Access to ${originPattern} was denied.`, 'error');
      return;
    }
    loadDirsBtn.disabled = true;
    try {
      const res = await fetch(`${url}/api/files/dirs`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        showMessage(`Failed to load folders (HTTP ${res.status}).`, 'error');
        return;
      }
      const groups = await res.json();
      dirSuggestions.textContent = '';
      const paths = new Set();
      if (Array.isArray(groups)) {
        for (const group of groups) {
          if (!group?.root) continue;
          const root = String(group.root).replace(/\/+$/, '');
          paths.add(root);
          if (Array.isArray(group.dirs)) {
            for (const sub of group.dirs) {
              paths.add(`${root}/${sub}`);
            }
          }
        }
      }
      for (const p of paths) {
        const opt = document.createElement('option');
        opt.value = p;
        dirSuggestions.appendChild(opt);
      }
      showMessage(`Loaded ${paths.size} folder suggestion(s).`, 'success');
    } catch (err) {
      showMessage(`Could not load folders: ${err.message}`, 'error');
    } finally {
      loadDirsBtn.disabled = false;
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = normalizeUrl(gatewayUrlInput.value);
    const token = apiTokenInput.value.trim();

    if (!url) {
      showMessage('Gateway URL must start with http:// or https://.', 'error');
      return;
    }
    if (!token) {
      showMessage('API Token is required.', 'error');
      return;
    }

    // Request host permission synchronously within the click/submit gesture (no await before it).
    const originPattern = toOriginPattern(url);
    const granted = originPattern
      ? await chrome.permissions.request({ origins: [originPattern] }).catch(() => false)
      : false;

    gatewayUrlInput.value = url;
    await chrome.storage.sync.set({
      gatewayUrl: url,
      apiToken: token,
      defaultDir: defaultDirInput.value.trim(),
      excludedDomains: excludedDomainsInput.value.trim(),
      autoSwitchActivity: Boolean(autoSwitchInput.checked),
      forwardHeaders: Boolean(forwardHeadersInput.checked),
      themeMode,
      fontScale,
      accentColor,
    });

    if (granted) {
      showMessage('Settings saved and host access granted!', 'success');
    } else {
      showMessage('Settings saved, but access to this server host was not granted. Click Test Connection to allow it.', 'info');
    }
    setTimeout(() => showMessage('', ''), 4000);
  });

  testBtn.addEventListener('click', async () => {
    const url = normalizeUrl(gatewayUrlInput.value);
    const token = apiTokenInput.value.trim();

    if (!url || !token) {
      showMessage('Enter a valid http(s) Gateway URL and API Token.', 'error');
      setConnPill('Not configured', 'err');
      return;
    }

    // Request permission immediately in the user gesture turn (before any await).
    const originPattern = toOriginPattern(url);
    if (!originPattern) {
      showMessage('Invalid Gateway URL.', 'error');
      setConnPill('Invalid URL', 'err');
      return;
    }
    const granted = await chrome.permissions.request({ origins: [originPattern] }).catch(() => false);
    if (!granted) {
      showMessage(`Access to ${originPattern} was denied.`, 'error');
      setConnPill('Permission denied', 'err');
      return;
    }

    testBtn.disabled = true;
    showMessage('Testing authentication and server readiness…', 'info');

    try {
      const authRes = await fetch(`${url}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (authRes.status === 401 || authRes.status === 403) {
        showMessage('Authentication failed: invalid or revoked token.', 'error');
        setConnPill('Unauthorized', 'err');
        return;
      }
      if (!authRes.ok) {
        showMessage(`Connection failed: HTTP ${authRes.status}.`, 'error');
        setConnPill(`HTTP ${authRes.status}`, 'err');
        return;
      }

      const user = await authRes.json().catch(() => ({}));
      const details = [user?.username ? `Authenticated as ${user.username}` : 'Authenticated'];

      try {
        const readyRes = await fetch(`${url}/api/health/ready`);
        if (readyRes.ok) {
          const ready = await readyRes.json();
          if (ready?.checks?.aria2) details.push(`aria2 ${ready.checks.aria2}`);
          if (typeof ready?.checks?.vpn_connected === 'boolean') {
            details.push(ready.checks.vpn_connected ? 'VPN ON' : 'VPN OFF');
          }
        }
      } catch {
        // Optional readiness detail
      }

      showMessage(details.join(' · '), 'success');
      setConnPill('Connected', 'ok');
    } catch (e) {
      showMessage(`Connection failed: ${e.message}`, 'error');
      setConnPill('Offline', 'err');
    } finally {
      testBtn.disabled = false;
    }
  });

  function normalizeUrl(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return trimmed;
    } catch {
      return '';
    }
  }

  function toOriginPattern(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      // Chrome match patterns omit port numbers; hostname/* covers all ports on that host.
      return `${parsed.protocol}//${parsed.hostname}/*`;
    } catch {
      return '';
    }
  }

  function setConnPill(text, state) {
    connPill.textContent = text;
    connPill.className = state ? `conn-pill ${state}` : 'conn-pill';
  }

  function showMessage(msg, type) {
    statusMessage.textContent = msg;
    statusMessage.className = msg && type ? `msg-${type}` : '';
  }
});
