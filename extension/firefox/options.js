document.addEventListener('DOMContentLoaded', async () => {
  const S = globalThis.dgShared;

  const form = document.getElementById('settingsForm');
  const gatewayUrlInput = document.getElementById('gatewayUrl');
  const httpWarning = document.getElementById('httpWarning');
  const apiTokenInput = document.getElementById('apiToken');
  const defaultDirInput = document.getElementById('defaultDir');
  const dirSuggestions = document.getElementById('dirSuggestions');
  const loadDirsBtn = document.getElementById('loadDirsBtn');
  const excludedDomainsInput = document.getElementById('excludedDomains');
  const autoSwitchInput = document.getElementById('autoSwitchActivity');
  const forwardHeadersInput = document.getElementById('forwardHeaders');
  const interceptEnabledInput = document.getElementById('interceptEnabled');
  const interceptAllSitesInput = document.getElementById('interceptAllSites');
  const allowedSitesGroup = document.getElementById('allowedSitesGroup');
  const allowedDomainsInput = document.getElementById('allowedDomains');
  const emptyAllowlistWarning = document.getElementById('emptyAllowlistWarning');
  const interceptMinSizeMbInput = document.getElementById('interceptMinSizeMb');
  const interceptExtensionsInput = document.getElementById('interceptExtensions');
  const resetExtsBtn = document.getElementById('resetExtsBtn');
  const interceptUnknownSizeInput = document.getElementById('interceptUnknownSize');
  const inPageNudgeInput = document.getElementById('inPageNudge');
  const nudgeHostPermPill = document.getElementById('nudgeHostPermPill');
  const grantNudgeHostBtn = document.getElementById('grantNudgeHostBtn');
  const notifyOnInterceptInput = document.getElementById('notifyOnIntercept');
  const badgePollSelect = document.getElementById('badgePollMinutes');
  const cookiePermPill = document.getElementById('cookiePermPill');
  const grantCookiePermBtn = document.getElementById('grantCookiePermBtn');
  const revokeCookiePermBtn = document.getElementById('revokeCookiePermBtn');
  const toggleTokenBtn = document.getElementById('toggleTokenBtn');
  const testBtn = document.getElementById('testBtn');
  const statusMessage = document.getElementById('statusMessage');
  const dirtyBadge = document.getElementById('dirtyBadge');
  const connPill = document.getElementById('connPill');
  const sideLinks = document.querySelectorAll('.side-link');
  const sections = document.querySelectorAll('.settings-card[id]');
  const summaryIntercept = document.getElementById('summaryIntercept');
  const summaryScope = document.getElementById('summaryScope');
  const summaryBadge = document.getElementById('summaryBadge');
  const openDashboardBtn = document.getElementById('openDashboardBtn');
  const themeBtns = document.querySelectorAll('[data-theme-mode]');
  const scaleBtns = document.querySelectorAll('[data-font-scale]');
  const swatchBtns = document.querySelectorAll('[data-accent]');
  const badgeModeBtns = document.querySelectorAll('[data-badge-mode]');
  const promptModeBtns = document.querySelectorAll('[data-prompt-mode]');
  const extVersionEl = document.getElementById('extVersion');

  let themeMode = 'system';
  let fontScale = 'normal';
  let accentColor = 'indigo';
  let badgeMode = 'off';
  let interceptPromptMode = 'auto';
  let lastSubmitViaShortcut = false;
  let statusTimer = null;

  if (extVersionEl) {
    try {
      const version = chrome.runtime?.getManifest?.()?.version;
      extVersionEl.textContent = version ? ` · v${version}` : '';
    } catch {
      extVersionEl.textContent = '';
    }
  }

  const savedRaw = await chrome.storage.sync.get(S.SYNC_STORAGE_KEYS);
  const saved = { ...S.STORAGE_DEFAULTS, ...savedRaw };

  if (saved.gatewayUrl) gatewayUrlInput.value = saved.gatewayUrl;
  if (saved.apiToken) apiTokenInput.value = saved.apiToken;
  if (saved.defaultDir) defaultDirInput.value = saved.defaultDir;
  if (saved.excludedDomains) excludedDomainsInput.value = saved.excludedDomains;
  autoSwitchInput.checked = saved.autoSwitchActivity !== false;
  forwardHeadersInput.checked = Boolean(saved.forwardHeaders);
  interceptEnabledInput.checked = Boolean(saved.interceptEnabled);
  interceptAllSitesInput.checked = saved.interceptAllSites !== false;
  if (saved.allowedDomains) allowedDomainsInput.value = saved.allowedDomains;
  interceptMinSizeMbInput.value = String(Math.max(0, Number(saved.interceptMinSizeMb) || 0));
  interceptExtensionsInput.value = saved.interceptExtensions || S.DEFAULT_INTERCEPT_EXTENSIONS.join(', ');
  interceptUnknownSizeInput.checked = saved.interceptUnknownSize !== false;
  inPageNudgeInput.checked = saved.inPageNudge !== false;
  notifyOnInterceptInput.checked = saved.notifyOnIntercept !== false;
  badgePollSelect.value = [0.5, 1, 5].includes(Number(saved.badgePollMinutes))
    ? String(Number(saved.badgePollMinutes))
    : '1';

  themeMode = saved.themeMode || 'system';
  fontScale = saved.fontScale || 'normal';
  accentColor = saved.accentColor || 'indigo';
  badgeMode = ['off', 'active', 'vpn', 'auto'].includes(saved.badgeMode) ? saved.badgeMode : 'off';
  interceptPromptMode = saved.interceptPromptMode === 'ask' ? 'ask' : 'auto';
  syncAppearanceButtons();
  syncBadgeModeButtons();
  syncPromptModeButtons();
  updateHttpWarning();
  updateSiteScopeUI();
  updateSidebarSummary();
  await refreshOptionalPermissionStatus();

  function syncAppearanceButtons() {
    themeBtns.forEach((b) => b.classList.toggle('active', b.dataset.themeMode === themeMode));
    scaleBtns.forEach((b) => b.classList.toggle('active', b.dataset.fontScale === fontScale));
    swatchBtns.forEach((b) => b.classList.toggle('active', b.dataset.accent === accentColor));
  }

  function syncBadgeModeButtons() {
    badgeModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.badgeMode === badgeMode));
  }

  function syncPromptModeButtons() {
    promptModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.promptMode === interceptPromptMode));
  }

  function previewAppearance() {
    syncAppearanceButtons();
    if (typeof globalThis.dgApplyAppearance === 'function') {
      globalThis.dgApplyAppearance({ themeMode, fontScale, accentColor });
    }
  }

  function updateHttpWarning() {
    const normalized = S.normalizeGatewayUrl(gatewayUrlInput.value);
    httpWarning.hidden = !normalized || S.isLoopbackHttpUrl(normalized);
  }

  function updateSiteScopeUI() {
    const allowAll = Boolean(interceptAllSitesInput.checked);
    allowedSitesGroup.hidden = allowAll;
    emptyAllowlistWarning.hidden = allowAll || S.hasEffectiveDomainRules(allowedDomainsInput.value);
    updateSidebarSummary();
  }

  function updateSidebarSummary() {
    if (summaryIntercept) {
      const on = Boolean(interceptEnabledInput.checked);
      summaryIntercept.textContent = on
        ? (interceptPromptMode === 'ask' ? 'On · Ask' : 'On · Auto')
        : 'Off';
      summaryIntercept.className = on ? 'summary-value on' : 'summary-value';
    }
    if (summaryScope) {
      if (interceptAllSitesInput.checked) {
        summaryScope.textContent = 'All sites';
      } else {
        const count = S.parseLines(allowedDomainsInput.value).filter((l) => !l.startsWith('#')).length;
        summaryScope.textContent = count > 0 ? `${count} allowed` : '0 allowed';
      }
    }
    if (summaryBadge) {
      const labels = { off: 'Off', active: 'Active', vpn: 'VPN', auto: 'Auto' };
      summaryBadge.textContent = labels[badgeMode] || 'Off';
      summaryBadge.className = badgeMode !== 'off' ? 'summary-value on' : 'summary-value';
    }
  }

  async function refreshOptionalPermissionStatus() {
    try {
      const hasAllHosts = await chrome.permissions.contains({
        origins: ['http://*/*', 'https://*/*'],
      });
      nudgeHostPermPill.textContent = hasAllHosts ? 'Granted' : 'Not granted';
      nudgeHostPermPill.className = hasAllHosts ? 'conn-pill ok' : 'conn-pill';
      grantNudgeHostBtn.hidden = hasAllHosts;
    } catch {
      nudgeHostPermPill.textContent = 'Unavailable';
    }
    try {
      const hasCookies = await chrome.permissions.contains({
        permissions: ['cookies'],
        origins: ['http://*/*', 'https://*/*'],
      });
      cookiePermPill.textContent = hasCookies ? 'Granted' : 'Not granted';
      cookiePermPill.className = hasCookies ? 'conn-pill ok' : 'conn-pill';
      grantCookiePermBtn.hidden = hasCookies;
      revokeCookiePermBtn.hidden = !hasCookies;
    } catch {
      cookiePermPill.textContent = 'Unavailable';
    }
  }

  gatewayUrlInput.addEventListener('input', updateHttpWarning);
  interceptEnabledInput.addEventListener('change', updateSidebarSummary);
  interceptAllSitesInput.addEventListener('change', updateSiteScopeUI);
  allowedDomainsInput.addEventListener('input', updateSiteScopeUI);

  if (openDashboardBtn) {
    openDashboardBtn.addEventListener('click', () => {
      const normalized = S.normalizeGatewayUrl(gatewayUrlInput.value);
      if (normalized && S.isHttpUrl(normalized)) {
        chrome.tabs.create({ url: normalized });
      } else {
        showMessage('Enter a valid Gateway URL first.', 'error');
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      lastSubmitViaShortcut = true;
      try {
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.dispatchEvent(new Event('submit', { cancelable: true }));
      } finally {
        lastSubmitViaShortcut = false;
      }
    }
  });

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

  function setDirty(dirty) {
    if (dirtyBadge) dirtyBadge.hidden = !dirty;
  }

  form.addEventListener('input', () => setDirty(true));
  form.addEventListener('change', () => setDirty(true));

  if (sideLinks.length > 0 && sections.length > 0) {
    const setActiveNav = (id) => {
      sideLinks.forEach((link) => {
        const active = link.dataset.section === id;
        link.classList.toggle('active', active);
        if (active) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      });
    };

    sideLinks.forEach((link) => {
      link.addEventListener('click', () => {
        if (link.dataset.section) setActiveNav(link.dataset.section);
      });
    });

    if (typeof IntersectionObserver === 'function') {
      const navObserver = new IntersectionObserver(
        (entries) => {
          const visible = entries
            .filter((e) => e.isIntersecting)
            .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          if (visible[0]?.target?.id) {
            setActiveNav(visible[0].target.id);
          }
        },
        { rootMargin: '-12% 0px -68% 0px', threshold: 0 }
      );
      sections.forEach((sec) => navObserver.observe(sec));
    }
  }

  badgeModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      badgeMode = btn.dataset.badgeMode || 'off';
      syncBadgeModeButtons();
      updateSidebarSummary();
      setDirty(true);
    });
  });

  promptModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      interceptPromptMode = btn.dataset.promptMode === 'ask' ? 'ask' : 'auto';
      syncPromptModeButtons();
      updateSidebarSummary();
      setDirty(true);
    });
  });

  resetExtsBtn.addEventListener('click', () => {
    interceptExtensionsInput.value = S.DEFAULT_INTERCEPT_EXTENSIONS.join(', ');
    setDirty(true);
    showMessage('Restored default intercepted extensions. Click Save Settings to apply.', 'info');
  });

  toggleTokenBtn.addEventListener('click', () => {
    const show = apiTokenInput.type === 'password';
    apiTokenInput.type = show ? 'text' : 'password';
    toggleTokenBtn.textContent = show ? 'Hide' : 'Show';
    toggleTokenBtn.setAttribute('aria-pressed', String(show));
    toggleTokenBtn.setAttribute('aria-label', show ? 'Hide API token' : 'Show API token');
  });

  // Request host-only permission synchronously (no await before it, no cookie permission).
  grantNudgeHostBtn.addEventListener('click', () => {
    chrome.permissions.request({
      origins: ['http://*/*', 'https://*/*'],
    }).then(async (granted) => {
      await refreshOptionalPermissionStatus();
      showMessage(
        granted
          ? 'In-page nudge access granted for all websites (cookies remain separate).'
          : 'Site access was denied. Restricted fallback will use toolbar badge and OS notifications.',
        granted ? 'success' : 'info'
      );
    }).catch((err) => {
      showMessage(`Could not request site access: ${err.message}`, 'error');
    });
  });

  // Request optional permissions as the very first statement (no await before it).
  grantCookiePermBtn.addEventListener('click', () => {
    chrome.permissions.request({
      permissions: ['cookies'],
      origins: ['http://*/*', 'https://*/*'],
    }).then(async (granted) => {
      await refreshOptionalPermissionStatus();
      showMessage(
        granted
          ? 'Cookie & all-site host access granted.'
          : 'Cookie access was denied. HttpOnly cookies will not be forwarded.',
        granted ? 'success' : 'info'
      );
    }).catch((err) => {
      showMessage(`Could not request cookie permission: ${err.message}`, 'error');
    });
  });

  revokeCookiePermBtn.addEventListener('click', async () => {
    try {
      await chrome.permissions.remove({ permissions: ['cookies'] });
      await refreshOptionalPermissionStatus();
      showMessage('Cookie permission revoked.', 'info');
    } catch (err) {
      showMessage(`Could not revoke cookie permission: ${err.message}`, 'error');
    }
  });

  loadDirsBtn.addEventListener('click', async () => {
    const url = S.normalizeGatewayUrl(gatewayUrlInput.value);
    const token = apiTokenInput.value.trim();
    if (!url || !token) {
      showMessage('Enter Gateway URL and API Token first.', 'error');
      return;
    }
    const originPattern = S.toOriginPattern(url);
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
    const viaShortcut = lastSubmitViaShortcut;
    lastSubmitViaShortcut = false;
    const url = S.normalizeGatewayUrl(gatewayUrlInput.value);
    const token = apiTokenInput.value.trim();

    if (!url) {
      showMessage('Gateway URL must start with http:// or https://.', 'error');
      return;
    }
    if (!token) {
      showMessage('API Token is required.', 'error');
      return;
    }

    const excludedRaw = excludedDomainsInput.value.trim();
    const allowedRaw = allowedDomainsInput.value.trim();
    const normalizedExts = S.parseExtensionsList(interceptExtensionsInput.value).join(', ');
    if (S.utf8ByteLength(excludedRaw) > 4096) {
      showMessage('Excluded domains list is too large (max 4 KB for sync storage).', 'error');
      return;
    }
    if (S.utf8ByteLength(allowedRaw) > 4096) {
      showMessage('Allowed websites list is too large (max 4 KB for sync storage).', 'error');
      return;
    }
    if (S.utf8ByteLength(normalizedExts) > 2048) {
      showMessage('Intercepted extensions list is too large (max 2 KB).', 'error');
      return;
    }

    const minSizeMb = Math.max(0, Math.floor(Number(interceptMinSizeMbInput.value) || 0));
    const pollMinutes = [0.5, 1, 5].includes(Number(badgePollSelect.value))
      ? Number(badgePollSelect.value)
      : 1;

    // Request host permission synchronously within the click/submit gesture (no await before it).
    const originPattern = S.toOriginPattern(url);
    let granted = false;
    let permissionError = null;
    if (originPattern) {
      try {
        granted = await chrome.permissions.request({ origins: [originPattern] });
      } catch (err) {
        permissionError = err;
      }
    }

    gatewayUrlInput.value = url;
    interceptMinSizeMbInput.value = String(minSizeMb);
    interceptExtensionsInput.value = normalizedExts;
    updateHttpWarning();

    await chrome.storage.sync.set({
      gatewayUrl: url,
      apiToken: token,
      defaultDir: defaultDirInput.value.trim(),
      excludedDomains: excludedRaw,
      autoSwitchActivity: Boolean(autoSwitchInput.checked),
      forwardHeaders: Boolean(forwardHeadersInput.checked),
      interceptEnabled: Boolean(interceptEnabledInput.checked),
      interceptPromptMode,
      interceptAllSites: Boolean(interceptAllSitesInput.checked),
      allowedDomains: allowedRaw,
      interceptMinSizeMb: minSizeMb,
      interceptExtensions: normalizedExts,
      interceptUnknownSize: Boolean(interceptUnknownSizeInput.checked),
      inPageNudge: Boolean(inPageNudgeInput.checked),
      notifyOnIntercept: Boolean(notifyOnInterceptInput.checked),
      badgeMode,
      badgePollMinutes: pollMinutes,
      themeMode,
      fontScale,
      accentColor,
    });

    setDirty(false);
    chrome.runtime.sendMessage({ type: 'BADGE_REFRESH' }).catch(() => {});

    let alreadyGranted = false;
    if (!granted && originPattern && (permissionError || viaShortcut)) {
      alreadyGranted = await chrome.permissions.contains({ origins: [originPattern] }).catch(() => false);
    }

    if (granted || alreadyGranted) {
      showMessage(
        granted ? 'Settings saved and host access granted!' : 'Settings saved!',
        'success',
        4000
      );
    } else if (
      viaShortcut ||
      /user input|gesture|activation/i.test(String(permissionError?.message || ''))
    ) {
      showMessage(
        'Settings saved, but host access was not granted. Click Save Settings directly to allow access to your Gateway server.',
        'warning'
      );
    } else if (permissionError) {
      showMessage(
        `Settings saved, but host access request failed (${permissionError.message}). Click Save Settings to try again.`,
        'warning'
      );
    } else {
      showMessage(
        'Settings saved, but access to this server host was not granted. Click Save Settings or Test Connection to allow it.',
        'info',
        8000
      );
    }
  });

  testBtn.addEventListener('click', async () => {
    const url = S.normalizeGatewayUrl(gatewayUrlInput.value);
    const token = apiTokenInput.value.trim();

    if (!url || !token) {
      showMessage('Enter a valid http(s) Gateway URL and API Token.', 'error');
      setConnPill('Not configured', 'err');
      return;
    }

    // Request permission immediately in the user gesture turn (before any await).
    const originPattern = S.toOriginPattern(url);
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

  function setConnPill(text, state) {
    connPill.textContent = text;
    connPill.className = state ? `conn-pill ${state}` : 'conn-pill';
  }

  function showMessage(msg, type, autoClearMs = 0) {
    if (statusTimer) {
      clearTimeout(statusTimer);
      statusTimer = null;
    }
    statusMessage.textContent = msg;
    statusMessage.className = msg && type ? `msg-${type}` : '';
    if (msg && autoClearMs > 0) {
      statusTimer = setTimeout(() => {
        statusTimer = null;
        statusMessage.textContent = '';
        statusMessage.className = '';
      }, autoClearMs);
    }
  }
});
