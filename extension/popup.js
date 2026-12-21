document.addEventListener('DOMContentLoaded', async () => {
  const urlInput = document.getElementById('urlInput');
  const dirSelect = document.getElementById('dirSelect');
  const downloadBtn = document.getElementById('downloadBtn');
  const captureTabBtn = document.getElementById('captureTabBtn');
  const messageArea = document.getElementById('messageArea');
  const statusBadge = document.getElementById('statusBadge');
  const statusText = document.getElementById('statusText');
  const vpnBadge = document.getElementById('vpnBadge');
  const vpnText = document.getElementById('vpnText');
  const optionsBtn = document.getElementById('optionsBtn');
  const navTabs = document.querySelectorAll('.nav-tab');
  const tabContents = document.querySelectorAll('.tab-content');
  const downloadsList = document.getElementById('downloadsList');
  const activityBadge = document.getElementById('activityBadge');

  const downSpeedEl = document.getElementById('downSpeed');
  const upSpeedEl = document.getElementById('upSpeed');
  const activeCountEl = document.getElementById('activeCount');

  let gatewayUrl = '';
  let apiToken = '';
  let defaultDir = '';
  let forwardHeaders = false;
  let pollInterval = null;
  let activeTab = null;

  optionsBtn.addEventListener('click', () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      window.open(chrome.runtime.getURL('options.html'));
    }
  });

  navTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      navTabs.forEach((t) => t.classList.remove('active'));
      tabContents.forEach((c) => c.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(tab.getAttribute('data-tab')).classList.add('active');
    });
  });

  const creds = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
    'forwardHeaders',
  ]);
  gatewayUrl = creds.gatewayUrl || '';
  apiToken = creds.apiToken || '';
  defaultDir = creds.defaultDir || '';
  forwardHeaders = Boolean(creds.forwardHeaders);

  if (!gatewayUrl || !apiToken) {
    updateStatus(false, 'Not Configured');
    showMessage('Please set Gateway URL & Token in Settings.', 'error');
    return;
  }

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs.length > 0) {
      activeTab = tabs[0];
      if (tabs[0].url && /^https?:\/\//i.test(tabs[0].url)) {
        urlInput.value = tabs[0].url;
      }
    }
  });

  captureTabBtn.addEventListener('click', () => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length > 0 && tabs[0].url) {
        activeTab = tabs[0];
        urlInput.value = tabs[0].url;
      }
    });
  });

  await checkAuthAndFetch();
  pollInterval = setInterval(() => {
    fetchDownloads();
    fetchVpnStatus();
  }, 2500);

  window.addEventListener('pagehide', () => {
    if (pollInterval) clearInterval(pollInterval);
  });

  downloadBtn.addEventListener('click', async () => {
    const urls = urlInput.value
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean);
    const dir = dirSelect.value;

    if (urls.length === 0) {
      showMessage('Please enter at least one URL.', 'error');
      return;
    }

    downloadBtn.disabled = true;
    showMessage('Queuing download...', '');

    try {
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
          if (meta?.referer && /^https?:\/\//i.test(meta.referer)) {
            headers.push(`Referer: ${meta.referer}`);
          }
          if (meta?.ua) headers.push(`User-Agent: ${meta.ua}`);
          if (meta?.cookie) headers.push(`Cookie: ${meta.cookie}`);
          if (headers.length > 0) options.header = headers;
        } catch {
          // Ignore pages where script execution is restricted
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
            Authorization: `Bearer ${apiToken}`,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          failures.push(errData.detail || res.statusText);
        }
      }

      if (failures.length === 0) {
        showMessage(`Queued ${urls.length} download(s)!`, 'success');
        urlInput.value = '';
        fetchDownloads();
        setTimeout(() => {
          document.querySelector('[data-tab="activityTab"]').click();
        }, 700);
      } else {
        showMessage(`Error: ${failures[0]}`, 'error');
      }
    } catch (err) {
      showMessage(`Network error: ${err.message}`, 'error');
    } finally {
      downloadBtn.disabled = false;
    }
  });

  async function checkAuthAndFetch() {
    try {
      const res = await fetch(`${gatewayUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      if (res.ok) {
        updateStatus(true, 'Online');
        fetchDirs();
        fetchVpnStatus();
        fetchDownloads();
      } else if (res.status === 401 || res.status === 403) {
        updateStatus(false, 'Unauthorized');
        showMessage('Invalid or revoked API token.', 'error');
      } else {
        updateStatus(false, `HTTP ${res.status}`);
      }
    } catch {
      updateStatus(false, 'Offline');
    }
  }

  async function fetchDirs() {
    try {
      const res = await fetch(`${gatewayUrl}/api/files/dirs`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      if (!res.ok) return;
      const groups = await res.json();
      if (!Array.isArray(groups)) return;

      const paths = [];
      for (const group of groups) {
        if (!group || !group.root) continue;
        const root = String(group.root).replace(/\/+$/, '');
        paths.push(root);
        if (Array.isArray(group.dirs)) {
          for (const sub of group.dirs) {
            paths.push(`${root}/${sub}`);
          }
        }
      }

      dirSelect.innerHTML = '<option value="">Default Download Folder</option>';
      for (const p of Array.from(new Set(paths))) {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        if (defaultDir && p === defaultDir) {
          opt.selected = true;
        }
        dirSelect.appendChild(opt);
      }
    } catch {
      // Optional enhancement; leave default option
    }
  }

  async function fetchVpnStatus() {
    try {
      const res = await fetch(`${gatewayUrl}/api/vpn`, {
        headers: { Authorization: `Bearer ${apiToken}` },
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
        vpnBadge.title = data.public_ip ? `VPN Connected (${data.public_ip})` : 'VPN Connected';
      } else {
        vpnBadge.className = 'status-badge disconnected';
        vpnText.textContent = 'VPN OFF';
        vpnBadge.title = 'VPN Disconnected';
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
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      if (res.status === 401 || res.status === 403) {
        updateStatus(false, 'Unauthorized');
        return;
      }
      if (!res.ok) return;

      const downloads = await res.json();
      renderDownloads(downloads);
      updateStatus(true, 'Online');
    } catch {
      // Silent retry on poll
    }
  }

  function renderDownloads(downloads) {
    if (!Array.isArray(downloads)) return;

    const visible = downloads.filter((d) =>
      ['active', 'waiting', 'paused'].includes(String(d.status || '').toLowerCase())
    );
    activityBadge.textContent = visible.length;

    let totalDownSpeed = 0;
    let totalUpSpeed = 0;
    let activeCount = 0;

    downloads.forEach((d) => {
      totalDownSpeed += parseInt(d.downloadSpeed || d.download_speed || 0, 10) || 0;
      totalUpSpeed += parseInt(d.uploadSpeed || d.upload_speed || 0, 10) || 0;
      if (d.status === 'active') activeCount++;
    });

    downSpeedEl.textContent = formatBytes(totalDownSpeed) + '/s';
    upSpeedEl.textContent = formatBytes(totalUpSpeed) + '/s';
    activeCountEl.textContent = activeCount;

    if (visible.length === 0) {
      downloadsList.innerHTML = `
        <div class="empty-state">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
          <p>No active downloads</p>
        </div>
      `;
      return;
    }

    downloadsList.innerHTML = visible
      .map((d) => {
        const total = parseInt(d.totalLength || d.total_length || 0, 10) || 0;
        const completed = parseInt(d.completedLength || d.completed_length || 0, 10) || 0;
        const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
        const speed = formatBytes(parseInt(d.downloadSpeed || d.download_speed || 0, 10) || 0) + '/s';
        const name = d.name || d.files?.[0]?.path?.split('/')?.pop() || d.gid || 'Download Task';
        const gidAttr = escapeHtml(String(d.gid || ''));

        return `
        <div class="download-card" data-gid="${gidAttr}">
          <div class="card-top">
            <span class="card-title" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
            <div class="card-actions">
              ${
                d.status === 'active'
                  ? `<button class="mini-icon-btn action-pause" data-gid="${gidAttr}" title="Pause">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>
                    </button>`
                  : `<button class="mini-icon-btn action-resume" data-gid="${gidAttr}" title="Resume">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                    </button>`
              }
              <button class="mini-icon-btn action-delete" data-gid="${gidAttr}" title="Cancel/Delete">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width: ${percent}%"></div>
          </div>
          <div class="card-meta">
            <span>${percent}% • ${formatBytes(completed)} / ${total > 0 ? formatBytes(total) : '∞'}</span>
            <span>${d.status === 'active' ? speed : escapeHtml(String(d.status || ''))}</span>
          </div>
        </div>
      `;
      })
      .join('');

    document.querySelectorAll('.action-pause').forEach((btn) => {
      btn.addEventListener('click', () => controlDownload(btn.dataset.gid, 'pause'));
    });
    document.querySelectorAll('.action-resume').forEach((btn) => {
      btn.addEventListener('click', () => controlDownload(btn.dataset.gid, 'resume'));
    });
    document.querySelectorAll('.action-delete').forEach((btn) => {
      btn.addEventListener('click', () => controlDownload(btn.dataset.gid, 'delete'));
    });
  }

  async function controlDownload(gid, action) {
    const encoded = encodeURIComponent(gid);
    try {
      if (action === 'delete') {
        await fetch(`${gatewayUrl}/api/downloads/${encoded}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${apiToken}` },
        });
      } else {
        await fetch(`${gatewayUrl}/api/downloads/${encoded}/${action}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiToken}` },
        });
      }
      fetchDownloads();
    } catch {
      // Ignore transient errors; poll will refresh
    }
  }

  function updateStatus(connected, text) {
    statusBadge.className = `status-badge ${connected ? 'connected' : 'disconnected'}`;
    statusText.textContent = text;
  }

  function showMessage(msg, type) {
    messageArea.textContent = msg;
    messageArea.className = type ? `message-banner ${type}` : 'message-banner';
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
});
