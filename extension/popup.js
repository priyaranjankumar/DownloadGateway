document.addEventListener('DOMContentLoaded', async () => {
  const urlInput = document.getElementById('urlInput');
  const dirSelect = document.getElementById('dirSelect');
  const refreshDirsBtn = document.getElementById('refreshDirsBtn');
  const downloadBtn = document.getElementById('downloadBtn');
  const downloadBtnLabel = document.getElementById('downloadBtnLabel');
  const captureTabBtn = document.getElementById('captureTabBtn');
  const pasteBtn = document.getElementById('pasteBtn');
  const clearUrlBtn = document.getElementById('clearUrlBtn');
  const messageArea = document.getElementById('messageArea');
  const activityError = document.getElementById('activityError');
  const duplicateBanner = document.getElementById('duplicateBanner');
  const duplicateText = document.getElementById('duplicateText');
  const queueAnywayBtn = document.getElementById('queueAnywayBtn');
  const setupPrompt = document.getElementById('setupPrompt');
  const openSettingsInlineBtn = document.getElementById('openSettingsInlineBtn');
  const statusBadge = document.getElementById('statusBadge');
  const statusText = document.getElementById('statusText');
  const vpnBadge = document.getElementById('vpnBadge');
  const vpnText = document.getElementById('vpnText');
  const openWebBtn = document.getElementById('openWebBtn');
  const optionsBtn = document.getElementById('optionsBtn');
  const navTabs = document.querySelectorAll('.nav-tab');
  const tabContents = document.querySelectorAll('.tab-content');
  const filterPills = document.querySelectorAll('.filter-pill');
  const pauseAllBtn = document.getElementById('pauseAllBtn');
  const resumeAllBtn = document.getElementById('resumeAllBtn');
  const downloadsList = document.getElementById('downloadsList');
  const activityBadge = document.getElementById('activityBadge');
  const downSpeedEl = document.getElementById('downSpeed');
  const upSpeedEl = document.getElementById('upSpeed');
  const activeCountEl = document.getElementById('activeCount');
  const queuedCountEl = document.getElementById('queuedCount');

  let gatewayUrl = '';
  let apiToken = '';
  let defaultDir = '';
  let forwardHeaders = false;
  let autoSwitchActivity = true;
  let pollInterval = null;
  let activeTab = null;
  let activeFilter = 'all';
  let lastDownloads = [];
  let pendingForceSubmit = false;

  const openOptions = () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open(chrome.runtime.getURL('options.html'));
    }
  };

  optionsBtn.addEventListener('click', openOptions);
  openSettingsInlineBtn.addEventListener('click', openOptions);

  openWebBtn.addEventListener('click', () => {
    if (gatewayUrl && isHttpUrl(gatewayUrl)) {
      chrome.tabs.create({ url: gatewayUrl });
    } else {
      openOptions();
    }
  });

  vpnBadge.addEventListener('click', () => {
    if (gatewayUrl && isHttpUrl(gatewayUrl)) {
      chrome.tabs.create({ url: `${gatewayUrl}/vpn` });
    } else {
      openOptions();
    }
  });

  function switchTab(tabId) {
    navTabs.forEach((t) => {
      const active = t.getAttribute('data-tab') === tabId;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    tabContents.forEach((c) => {
      c.classList.toggle('active', c.id === tabId);
    });
  }

  navTabs.forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.getAttribute('data-tab')));
  });

  filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      activeFilter = pill.dataset.filter || 'all';
      filterPills.forEach((p) => p.classList.toggle('active', p === pill));
      renderDownloads(lastDownloads);
    });
  });

  const creds = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
    'forwardHeaders',
    'autoSwitchActivity',
  ]);
  gatewayUrl = (creds.gatewayUrl || '').replace(/\/+$/, '');
  apiToken = creds.apiToken || '';
  defaultDir = creds.defaultDir || '';
  forwardHeaders = Boolean(creds.forwardHeaders);
  autoSwitchActivity = creds.autoSwitchActivity !== false;

  const draft = await chrome.storage.local.get(['draftUrls', 'draftDir']);
  if (draft.draftUrls) {
    urlInput.value = draft.draftUrls;
  } else {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
      if (tab?.url && isHttpUrl(tab.url)) {
        urlInput.value = tab.url;
      }
    } catch {
      activeTab = null;
    }
  }

  if (!activeTab) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
    } catch {
      activeTab = null;
    }
  }

  urlInput.addEventListener('input', () => {
    duplicateBanner.hidden = true;
    pendingForceSubmit = false;
    chrome.storage.local.set({ draftUrls: urlInput.value });
  });

  dirSelect.addEventListener('change', () => {
    chrome.storage.local.set({ draftDir: dirSelect.value });
  });

  captureTabBtn.addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
      if (tab?.url && isHttpUrl(tab.url)) {
        urlInput.value = tab.url;
        chrome.storage.local.set({ draftUrls: urlInput.value });
        duplicateBanner.hidden = true;
        showMessage('Inserted active tab URL.', 'info');
      } else {
        showMessage('Active tab does not have an HTTP/HTTPS URL.', 'error');
      }
    } catch (err) {
      showMessage(`Could not read active tab: ${err.message}`, 'error');
    }
  });

  pasteBtn.addEventListener('click', async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showMessage('Clipboard is empty.', 'info');
        return;
      }
      urlInput.value = text;
      chrome.storage.local.set({ draftUrls: urlInput.value });
      duplicateBanner.hidden = true;
      showMessage('Pasted from clipboard.', 'info');
    } catch {
      showMessage('Clipboard read was blocked by the browser.', 'error');
    }
  });

  clearUrlBtn.addEventListener('click', () => {
    urlInput.value = '';
    duplicateBanner.hidden = true;
    pendingForceSubmit = false;
    chrome.storage.local.remove('draftUrls');
    showMessage('', '');
    urlInput.focus();
  });

  refreshDirsBtn.addEventListener('click', () => fetchDirs(true));

  urlInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitDownloads(false);
    }
  });

  downloadBtn.addEventListener('click', () => submitDownloads(pendingForceSubmit));
  queueAnywayBtn.addEventListener('click', () => submitDownloads(true));

  pauseAllBtn.addEventListener('click', () => bulkControl('pause-all'));
  resumeAllBtn.addEventListener('click', () => bulkControl('resume-all'));

  if (!gatewayUrl || !apiToken || !isHttpUrl(gatewayUrl)) {
    updateStatus(false, 'Setup needed');
    setupPrompt.hidden = false;
    downloadBtn.disabled = true;
    return;
  }

  await checkAuthAndFetch(draft.draftDir || '');
  pollInterval = setInterval(() => {
    fetchDownloads();
    fetchVpnStatus();
  }, 2500);

  window.addEventListener('pagehide', () => {
    if (pollInterval) clearInterval(pollInterval);
  });

  async function submitDownloads(forceDuplicate) {
    const urls = urlInput.value
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean);
    const dir = dirSelect.value;

    if (urls.length === 0) {
      showMessage('Please enter at least one URL or magnet link.', 'error');
      return;
    }

    const invalid = urls.find((u) => !isDownloadableUri(u));
    if (invalid) {
      showMessage('Only http://, https://, ftp://, and magnet: links are supported.', 'error');
      return;
    }

    downloadBtn.disabled = true;
    downloadBtnLabel.textContent = 'Queuing…';
    duplicateBanner.hidden = true;
    pendingForceSubmit = false;

    try {
      if (!forceDuplicate && urls.length === 1) {
        try {
          const dupRes = await fetch(
            `${gatewayUrl}/api/downloads/check-duplicate?uri=${encodeURIComponent(urls[0])}`,
            { headers: authHeaders() }
          );
          if (dupRes.ok) {
            const dup = await dupRes.json();
            if (dup?.duplicate) {
              const source = dup.source === 'history' ? 'history' : 'the queue';
              duplicateText.textContent = `Already in ${source}: ${dup.name || urls[0]}`;
              duplicateBanner.hidden = false;
              pendingForceSubmit = true;
              showMessage('', '');
              return;
            }
          }
        } catch {
          // Proceed if duplicate check endpoint is unreachable
        }
      }

      const options = {};
      if (dir) {
        options.dir = dir;
      }
      if (forwardHeaders && activeTab?.id) {
        try {
          const results = await chrome.scripting.executeScript({
            target: { tabId: activeTab.id },
            func: () => ({
              referer: window.location.href,
              ua: navigator.userAgent,
              cookie: document.cookie,
            }),
          });
          const meta = results?.[0]?.result;
          const headers = [];
          if (meta?.referer && isHttpUrl(meta.referer)) {
            headers.push(`Referer: ${meta.referer}`);
          }
          if (meta?.ua) headers.push(`User-Agent: ${meta.ua}`);
          if (meta?.cookie) headers.push(`Cookie: ${meta.cookie}`);
          if (headers.length > 0) options.header = headers;
        } catch {
          // Ignore pages where scripting is disallowed
        }
      }

      const failures = [];
      for (const uri of urls) {
        const payload = { uris: [uri] };
        if (Object.keys(options).length > 0) {
          payload.options = options;
        }
        const res = await fetch(`${gatewayUrl}/api/downloads`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders(),
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          failures.push(errData.detail || `HTTP ${res.status}`);
        }
      }

      if (failures.length === 0) {
        showMessage(`Queued ${urls.length} download${urls.length === 1 ? '' : 's'}!`, 'success');
        urlInput.value = '';
        await chrome.storage.local.remove('draftUrls');
        await fetchDownloads();
        if (autoSwitchActivity) {
          switchTab('activityTab');
        }
      } else {
        showMessage(`Error: ${failures[0]}`, 'error');
      }
    } catch (err) {
      showMessage(`Network error: ${err.message}`, 'error');
    } finally {
      downloadBtn.disabled = false;
      downloadBtnLabel.textContent = 'Start Download';
    }
  }

  async function checkAuthAndFetch(savedDraftDir = '') {
    try {
      const res = await fetch(`${gatewayUrl}/api/auth/me`, {
        headers: authHeaders(),
      });
      if (res.ok) {
        updateStatus(true, 'Online');
        setupPrompt.hidden = true;
        await Promise.all([
          fetchDirs(false, savedDraftDir),
          fetchVpnStatus(),
          fetchDownloads(),
        ]);
      } else if (res.status === 401 || res.status === 403) {
        updateStatus(false, 'Auth Error');
        showMessage('Invalid or revoked API token. Update it in Extension Settings.', 'error');
        setupPrompt.hidden = false;
      } else {
        updateStatus(false, `HTTP ${res.status}`);
      }
    } catch {
      updateStatus(false, 'Offline');
      let hasPerm = true;
      try {
        const parsed = new URL(gatewayUrl);
        const pattern = `${parsed.protocol}//${parsed.hostname}/*`;
        hasPerm = await chrome.permissions.contains({ origins: [pattern] });
      } catch {
        hasPerm = true;
      }
      if (!hasPerm) {
        showMessage('Server host access not granted. Open Settings and click Test Connection.', 'error');
        setupPrompt.hidden = false;
      } else {
        showMessage('Cannot reach Download Gateway server.', 'error');
      }
    }
  }

  async function fetchDirs(notify = false, preferredDir = '') {
    try {
      const res = await fetch(`${gatewayUrl}/api/files/dirs`, {
        headers: authHeaders(),
      });
      if (!res.ok) {
        if (notify) showMessage(`Could not refresh folders (HTTP ${res.status}).`, 'error');
        return;
      }
      const groups = await res.json();
      if (!Array.isArray(groups)) return;

      const optionsList = [];
      for (const group of groups) {
        if (!group || !group.root) continue;
        const root = String(group.root).replace(/\/+$/, '');
        const rootName = root.split('/').filter(Boolean).pop() || root;
        optionsList.push({ value: root, label: `${rootName} (${root})` });
        if (Array.isArray(group.dirs)) {
          for (const sub of group.dirs) {
            optionsList.push({
              value: `${root}/${sub}`,
              label: `${rootName}/${sub}`,
            });
          }
        }
      }

      const selected = preferredDir || dirSelect.value || defaultDir;
      dirSelect.textContent = '';
      const defOpt = document.createElement('option');
      defOpt.value = '';
      defOpt.textContent = 'Default Download Folder';
      dirSelect.appendChild(defOpt);

      const seen = new Set();
      for (const item of optionsList) {
        if (seen.has(item.value)) continue;
        seen.add(item.value);
        const opt = document.createElement('option');
        opt.value = item.value;
        opt.textContent = item.label;
        if (selected && item.value === selected) {
          opt.selected = true;
        }
        dirSelect.appendChild(opt);
      }

      if (notify) showMessage('Folder list updated.', 'success');
    } catch {
      if (notify) showMessage('Could not reach server to refresh folders.', 'error');
    }
  }

  async function fetchVpnStatus() {
    try {
      const res = await fetch(`${gatewayUrl}/api/vpn`, {
        headers: authHeaders(),
      });
      if (!res.ok) {
        vpnBadge.className = 'status-badge unknown';
        vpnText.textContent = 'VPN ?';
        return;
      }
      const data = await res.json();
      if (data.connected) {
        vpnBadge.className = 'status-badge connected';
        vpnText.textContent = data.country ? `VPN ${data.country}` : 'VPN ON';
        vpnBadge.title = data.public_ip
          ? `VPN Connected (${data.public_ip}) — click to open VPN Manager`
          : 'VPN Connected — click to open VPN Manager';
      } else {
        vpnBadge.className = 'status-badge disconnected';
        vpnText.textContent = 'VPN OFF';
        vpnBadge.title = 'VPN Disconnected — click to open VPN Manager';
      }
    } catch {
      vpnBadge.className = 'status-badge unknown';
      vpnText.textContent = 'VPN ?';
    }
  }

  async function fetchDownloads() {
    if (!gatewayUrl || !apiToken) return;
    try {
      const res = await fetch(`${gatewayUrl}/api/downloads`, {
        headers: authHeaders(),
      });
      if (res.status === 401 || res.status === 403) {
        updateStatus(false, 'Auth Error');
        showActivityError('API token rejected or revoked.');
        return;
      }
      if (!res.ok) {
        showActivityError(`Failed to load queue (HTTP ${res.status}).`);
        return;
      }
      showActivityError('');
      lastDownloads = await res.json();
      renderDownloads(lastDownloads);
      updateStatus(true, 'Online');
    } catch {
      updateStatus(false, 'Offline');
      showActivityError('Lost connection to Download Gateway.');
    }
  }

  function renderDownloads(downloads) {
    if (!Array.isArray(downloads)) return;

    const allVisible = downloads.filter((d) =>
      ['active', 'waiting', 'paused'].includes(String(d.status || '').toLowerCase())
    );
    activityBadge.textContent = String(allVisible.length);

    let totalDownSpeed = 0;
    let totalUpSpeed = 0;
    let activeCount = 0;
    let queuedCount = 0;

    for (const d of downloads) {
      const st = String(d.status || '').toLowerCase();
      totalDownSpeed += parseInt(d.downloadSpeed ?? d.download_speed ?? 0, 10) || 0;
      totalUpSpeed += parseInt(d.uploadSpeed ?? d.upload_speed ?? 0, 10) || 0;
      if (st === 'active') activeCount++;
      if (st === 'waiting') queuedCount++;
    }

    downSpeedEl.textContent = `${formatBytes(totalDownSpeed)}/s`;
    upSpeedEl.textContent = `${formatBytes(totalUpSpeed)}/s`;
    activeCountEl.textContent = String(activeCount);
    queuedCountEl.textContent = String(queuedCount);

    const filtered = allVisible.filter((d) => {
      if (activeFilter === 'all') return true;
      return String(d.status || '').toLowerCase() === activeFilter;
    });

    downloadsList.textContent = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const label = document.createElement('p');
      label.textContent =
        allVisible.length === 0
          ? 'No active, queued, or paused downloads.'
          : `No ${activeFilter} downloads.`;
      empty.appendChild(label);
      downloadsList.appendChild(empty);
      return;
    }

    for (const d of filtered) {
      const status = String(d.status || 'waiting').toLowerCase();
      const total = parseInt(d.totalLength ?? d.total_length ?? 0, 10) || 0;
      const completed = parseInt(d.completedLength ?? d.completed_length ?? 0, 10) || 0;
      const speedRaw = parseInt(d.downloadSpeed ?? d.download_speed ?? 0, 10) || 0;
      const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
      const name = d.name || d.files?.[0]?.path?.split('/')?.pop() || d.gid || 'Download Task';
      const gid = String(d.gid || '');

      const card = document.createElement('div');
      card.className = 'download-card';

      const top = document.createElement('div');
      top.className = 'card-top';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'card-title-wrap';
      const titleEl = document.createElement('span');
      titleEl.className = 'card-title';
      titleEl.textContent = name;
      titleEl.title = name;
      titleWrap.appendChild(titleEl);

      const actions = document.createElement('div');
      actions.className = 'card-actions';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'mini-icon-btn';
      if (status === 'active') {
        toggleBtn.title = 'Pause';
        toggleBtn.setAttribute('aria-label', `Pause ${name}`);
        toggleBtn.textContent = '❚❚';
        toggleBtn.addEventListener('click', () => controlDownload(gid, 'pause'));
      } else {
        toggleBtn.title = 'Resume';
        toggleBtn.setAttribute('aria-label', `Resume ${name}`);
        toggleBtn.textContent = '▶';
        toggleBtn.addEventListener('click', () => controlDownload(gid, 'resume'));
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-icon-btn danger';
      delBtn.title = 'Remove';
      delBtn.setAttribute('aria-label', `Remove ${name}`);
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => controlDownload(gid, 'delete'));

      actions.appendChild(toggleBtn);
      actions.appendChild(delBtn);
      top.appendChild(titleWrap);
      top.appendChild(actions);

      const track = document.createElement('div');
      track.className = 'progress-track';
      const fill = document.createElement('div');
      fill.className = `progress-fill ${status}`;
      fill.style.width = `${percent}%`;
      track.appendChild(fill);

      const meta = document.createElement('div');
      meta.className = 'card-meta';

      const left = document.createElement('span');
      left.textContent = `${percent}% · ${formatBytes(completed)} / ${total > 0 ? formatBytes(total) : '∞'}`;

      const right = document.createElement('span');
      if (status === 'active') {
        const eta = total > completed && speedRaw > 0 ? ` · ${formatEta((total - completed) / speedRaw)}` : '';
        right.textContent = `${formatBytes(speedRaw)}/s${eta}`;
      } else {
        const tag = document.createElement('span');
        tag.className = `status-tag ${status}`;
        tag.textContent = status === 'waiting' ? 'queued' : status;
        right.appendChild(tag);
      }

      meta.appendChild(left);
      meta.appendChild(right);

      card.appendChild(top);
      card.appendChild(track);
      card.appendChild(meta);
      downloadsList.appendChild(card);
    }
  }

  async function controlDownload(gid, action) {
    const encoded = encodeURIComponent(gid);
    try {
      const res = await fetch(
        action === 'delete'
          ? `${gatewayUrl}/api/downloads/${encoded}`
          : `${gatewayUrl}/api/downloads/${encoded}/${action}`,
        {
          method: action === 'delete' ? 'DELETE' : 'POST',
          headers: authHeaders(),
        }
      );
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        showActivityError(errData.detail || `Action failed (HTTP ${res.status}).`);
        return;
      }
      showActivityError('');
      await fetchDownloads();
    } catch (err) {
      showActivityError(`Network error: ${err.message}`);
    }
  }

  async function bulkControl(endpoint) {
    try {
      const res = await fetch(`${gatewayUrl}/api/downloads/${endpoint}`, {
        method: 'POST',
        headers: authHeaders(),
      });
      if (!res.ok) {
        showActivityError(`Action failed (HTTP ${res.status}).`);
        return;
      }
      showActivityError('');
      await fetchDownloads();
    } catch (err) {
      showActivityError(`Network error: ${err.message}`);
    }
  }

  function authHeaders() {
    return { Authorization: `Bearer ${apiToken}` };
  }

  function updateStatus(connected, text) {
    statusBadge.className = `status-badge ${connected ? 'connected' : 'disconnected'}`;
    statusText.textContent = text;
  }

  function showMessage(msg, type) {
    messageArea.textContent = msg;
    messageArea.className = msg && type ? `message-banner ${type}` : 'message-banner';
  }

  function showActivityError(msg) {
    activityError.textContent = msg;
    activityError.className = msg ? 'message-banner error' : 'message-banner';
  }

  function isHttpUrl(url) {
    return /^https?:\/\//i.test(url);
  }

  function isDownloadableUri(url) {
    return /^(https?:\/\/|ftp:\/\/|magnet:\?)/i.test(url);
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
  }

  function formatEta(seconds) {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ${s % 60}s`;
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
});
