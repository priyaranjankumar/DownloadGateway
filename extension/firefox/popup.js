document.addEventListener('DOMContentLoaded', async () => {
  const S = globalThis.dgShared;

  const urlInput = document.getElementById('urlInput');
  const dirSelect = document.getElementById('dirSelect');
  const scanDirSelect = document.getElementById('scanDirSelect');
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
  const deleteConfirmPanel = document.getElementById('deleteConfirmPanel');
  const deleteConfirmDesc = document.getElementById('deleteConfirmDesc');
  const deleteConfirmName = document.getElementById('deleteConfirmName');
  const deleteConfirmFiles = document.getElementById('deleteConfirmFiles');
  const deleteConfirmFilesLabel = document.getElementById('deleteConfirmFilesLabel');
  const deleteConfirmWarning = document.getElementById('deleteConfirmWarning');
  const deleteCancelBtn = document.getElementById('deleteCancelBtn');
  const deleteConfirmBtn = document.getElementById('deleteConfirmBtn');
  const downloadsList = document.getElementById('downloadsList');
  const activityBadge = document.getElementById('activityBadge');
  const downSpeedEl = document.getElementById('downSpeed');
  const upSpeedEl = document.getElementById('upSpeed');
  const activeCountEl = document.getElementById('activeCount');
  const queuedCountEl = document.getElementById('queuedCount');

  // Add mode & torrent elements
  const modeUrlBtn = document.getElementById('modeUrlBtn');
  const modeTorrentBtn = document.getElementById('modeTorrentBtn');
  const urlModePanel = document.getElementById('urlModePanel');
  const torrentModePanel = document.getElementById('torrentModePanel');
  const torrentDropZone = document.getElementById('torrentDropZone');
  const chooseTorrentBtn = document.getElementById('chooseTorrentBtn');
  const popoutTorrentBtn = document.getElementById('popoutTorrentBtn');
  const torrentFileInput = document.getElementById('torrentFileInput');
  const torrentFileCard = document.getElementById('torrentFileCard');
  const torrentFileName = document.getElementById('torrentFileName');
  const torrentFileSize = document.getElementById('torrentFileSize');
  const clearTorrentBtn = document.getElementById('clearTorrentBtn');
  const torrentWarning = document.getElementById('torrentWarning');
  const torrentHeaderNote = document.getElementById('torrentHeaderNote');

  // Schedule elements
  const scheduleToggle = document.getElementById('scheduleToggle');
  const schedulePanel = document.getElementById('schedulePanel');
  const scheduleAtInput = document.getElementById('scheduleAt');
  const schedulePresets = document.querySelectorAll('.schedule-preset');
  const viewScheduledBtn = document.getElementById('viewScheduledBtn');

  // Scan elements
  const scanCountBadge = document.getElementById('scanCountBadge');
  const scanPageBtn = document.getElementById('scanPageBtn');
  const scanSearch = document.getElementById('scanSearch');
  const scanExtSelect = document.getElementById('scanExtSelect');
  const scanCatPills = document.querySelectorAll('.scan-cat-pill');
  const scanSelectAllBtn = document.getElementById('scanSelectAllBtn');
  const scanSelectNoneBtn = document.getElementById('scanSelectNoneBtn');
  const scanSelectedCount = document.getElementById('scanSelectedCount');
  const scanForwardHeaders = document.getElementById('scanForwardHeaders');
  const scanCookiePermNote = document.getElementById('scanCookiePermNote');
  const scanCookieActions = document.getElementById('scanCookieActions');
  const scanGrantCookiesBtn = document.getElementById('scanGrantCookiesBtn');
  const scanProceedWithoutBtn = document.getElementById('scanProceedWithoutBtn');
  const scanMessage = document.getElementById('scanMessage');
  const scanList = document.getElementById('scanList');
  const queueSelectedBtn = document.getElementById('queueSelectedBtn');

  // Recent download nudge banner
  const recentEventBanner = document.getElementById('recentEventBanner');
  const recentEventDot = document.getElementById('recentEventDot');
  const recentEventTitle = document.getElementById('recentEventTitle');
  const recentEventAge = document.getElementById('recentEventAge');
  const recentEventFile = document.getElementById('recentEventFile');
  const recentEventMeta = document.getElementById('recentEventMeta');
  const recentEventOpenBtn = document.getElementById('recentEventOpenBtn');
  const recentEventDismissBtn = document.getElementById('recentEventDismissBtn');
  let activeRecentEventId = '';

  const queryParams = new URLSearchParams(window.location.search);
  const isStandaloneTorrent = queryParams.get('view') === 'torrent';
  if (isStandaloneTorrent) {
    document.body.classList.add('standalone');
  }

  let gatewayUrl = '';
  let apiToken = '';
  let defaultDir = '';
  let forwardHeaders = false;
  let autoSwitchActivity = true;
  let pollInterval = null;
  let activeTab = null;
  let activeFilter = 'all';
  let lastDownloads = [];
  let pendingDeleteTarget = null;
  let deleteBusy = false;
  let pendingForceSubmit = false;
  let addMode = isStandaloneTorrent ? 'torrent' : 'url';
  let torrentB64 = '';
  let isReady = false;

  // Scan state
  let scannedItems = [];
  let scannedPageUrl = '';
  let scannedPageOrigin = '';
  let scannedDocCookie = '';
  let scanSelectedUrls = new Set();
  let scanCategory = 'all';
  let skipCrossOriginPrompt = false;
  let hasCookiesGlobalPerm = false;
  let missingCookieOrigins = [];
  let cookiePermCheckSeq = 0;
  const originCookiePermCache = new Map();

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
    if (gatewayUrl && S.isHttpUrl(gatewayUrl)) {
      chrome.tabs.create({ url: gatewayUrl });
    } else {
      openOptions();
    }
  });

  vpnBadge.addEventListener('click', () => {
    if (gatewayUrl && S.isHttpUrl(gatewayUrl)) {
      chrome.tabs.create({ url: `${gatewayUrl}/vpn` });
    } else {
      openOptions();
    }
  });

  viewScheduledBtn.addEventListener('click', () => {
    if (gatewayUrl && S.isHttpUrl(gatewayUrl)) {
      chrome.tabs.create({ url: `${gatewayUrl}/downloads` });
    } else {
      openOptions();
    }
  });

  recentEventOpenBtn.addEventListener('click', () => {
    if (gatewayUrl && S.isHttpUrl(gatewayUrl)) {
      chrome.tabs.create({ url: `${gatewayUrl}/downloads` });
    } else {
      openOptions();
    }
  });

  recentEventDismissBtn.addEventListener('click', async () => {
    const idToDismiss = activeRecentEventId;
    recentEventBanner.hidden = true;
    activeRecentEventId = '';
    if (!idToDismiss) return;
    try {
      const { recentEvents = [] } = await chrome.storage.session.get('recentEvents');
      const next = (Array.isArray(recentEvents) ? recentEvents : []).filter((e) => e?.id !== idToDismiss);
      await chrome.storage.session.set({ recentEvents: next });
    } catch {
      // Ignore session storage errors
    }
  });

  function renderRecentEvent(events) {
    const now = Date.now();
    const list = (Array.isArray(events) ? events : []).filter(
      (e) => e?.id && now - Number(e.timestamp || 0) < 10 * 60 * 1000
    );
    const latest = list[0];
    if (!latest) {
      activeRecentEventId = '';
      recentEventBanner.hidden = true;
      return;
    }
    activeRecentEventId = latest.id;
    recentEventDot.className = `recent-event-dot ${latest.status === 'ok' ? 'ok' : latest.status === 'dup' ? 'dup' : latest.status === 'warn' ? 'warn' : 'err'}`;
    recentEventTitle.textContent = String(latest.title || 'Download Gateway');
    recentEventAge.textContent = S.formatRelativeAge(latest.timestamp, now);
    recentEventFile.textContent = String(latest.filename || 'download');
    recentEventFile.title = String(latest.filename || '');
    const metaText = latest.metaLine || S.formatEventMetaLine(latest);
    recentEventMeta.textContent = metaText;
    recentEventMeta.hidden = !metaText;
    recentEventOpenBtn.hidden = !(gatewayUrl && S.isHttpUrl(gatewayUrl));
    recentEventBanner.hidden = false;
  }

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'session' && changes.recentEvents) {
        renderRecentEvent(changes.recentEvents.newValue);
      }
    });
  }

  function syncDeleteConfirmState() {
    if (!pendingDeleteTarget) return;
    const checked = Boolean(deleteConfirmFiles.checked);
    deleteConfirmWarning.hidden = !checked;
    deleteConfirmFilesLabel.textContent = pendingDeleteTarget.isTorrent
      ? 'Also delete file(s) from disk'
      : 'Also delete file from disk';
    deleteConfirmWarning.textContent = pendingDeleteTarget.isTorrent
      ? 'Selected files on disk will be permanently deleted and cannot be recovered.'
      : 'This file on disk will be permanently deleted and cannot be recovered.';
    if (deleteBusy) {
      deleteConfirmBtn.textContent = 'Removing…';
    } else if (checked) {
      deleteConfirmBtn.textContent = pendingDeleteTarget.isTorrent
        ? 'Remove & Delete Files'
        : 'Remove & Delete File';
    } else {
      deleteConfirmBtn.textContent = 'Remove';
    }
    deleteConfirmFiles.disabled = deleteBusy;
    deleteCancelBtn.disabled = deleteBusy;
    deleteConfirmBtn.disabled = deleteBusy;
  }

  function closeDeleteConfirm() {
    if (deleteBusy) return;
    pendingDeleteTarget = null;
    deleteConfirmFiles.checked = false;
    deleteConfirmWarning.hidden = true;
    deleteConfirmPanel.hidden = true;
    renderDownloads(lastDownloads);
  }

  function openDeleteConfirm(target) {
    if (deleteBusy) return;
    pendingDeleteTarget = target;
    const statusLabel = target.status === 'waiting' ? 'queued' : target.status;
    deleteConfirmDesc.textContent = `Status: ${statusLabel}. Download History records will not be deleted.`;
    deleteConfirmName.textContent = target.name || target.gid;
    deleteConfirmName.title = target.name || target.gid;
    deleteConfirmFiles.checked = false;
    syncDeleteConfirmState();
    deleteConfirmPanel.hidden = false;
    renderDownloads(lastDownloads);
    deleteCancelBtn.focus();
  }

  deleteConfirmFiles.addEventListener('change', syncDeleteConfirmState);
  deleteCancelBtn.addEventListener('click', closeDeleteConfirm);
  deleteConfirmBtn.addEventListener('click', async () => {
    if (!pendingDeleteTarget || deleteBusy) return;
    const target = pendingDeleteTarget;
    const deleteFiles = Boolean(deleteConfirmFiles.checked);
    deleteBusy = true;
    syncDeleteConfirmState();
    const ok = await controlDownload(target.gid, 'delete', { deleteFiles });
    deleteBusy = false;
    if (ok) {
      closeDeleteConfirm();
    } else {
      syncDeleteConfirmState();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !deleteConfirmPanel.hidden && !deleteBusy) {
      e.preventDefault();
      closeDeleteConfirm();
    }
  });

  function switchTab(tabId) {
    if (tabId !== 'activityTab' && !deleteConfirmPanel.hidden && !deleteBusy) {
      closeDeleteConfirm();
    }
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

  function setAddMode(mode) {
    addMode = mode === 'torrent' ? 'torrent' : 'url';
    modeUrlBtn.classList.toggle('active', addMode === 'url');
    modeTorrentBtn.classList.toggle('active', addMode === 'torrent');
    urlModePanel.hidden = addMode !== 'url';
    torrentModePanel.hidden = addMode !== 'torrent';
    duplicateBanner.hidden = true;
    pendingForceSubmit = false;
    torrentHeaderNote.hidden = !(addMode === 'torrent' && forwardHeaders);
    updateSubmitLabel();
  }

  function updateSubmitLabel() {
    downloadBtnLabel.textContent = scheduleToggle.checked ? 'Schedule Download' : 'Start Download';
  }

  function refreshScheduleMin() {
    scheduleAtInput.min = S.toLocalDatetimeInputValue(new Date());
  }

  modeUrlBtn.addEventListener('click', () => setAddMode('url'));
  modeTorrentBtn.addEventListener('click', () => setAddMode('torrent'));

  // Torrent drag-and-drop and file chooser
  chooseTorrentBtn.addEventListener('click', () => torrentFileInput.click());
  popoutTorrentBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?view=torrent') });
  });
  torrentFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) handleTorrentFile(file);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    torrentDropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      torrentDropZone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    torrentDropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      torrentDropZone.classList.remove('drag-over');
    });
  });
  torrentDropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleTorrentFile(file);
  });
  clearTorrentBtn.addEventListener('click', clearTorrentSelection);

  async function handleTorrentFile(file) {
    torrentWarning.textContent = '';
    torrentWarning.className = 'message-banner';

    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const check = S.validateTorrentMeta(file.name, file.type, file.size, bytes[0]);
      if (!check.ok) {
        clearTorrentSelection();
        showMessage(check.error, 'error');
        return;
      }
      torrentB64 = S.arrayBufferToBase64(bytes);
      torrentFileName.textContent = file.name;
      torrentFileSize.textContent = S.formatBytes(file.size);
      torrentFileCard.hidden = false;
      showMessage('', '');
      if (check.warning) {
        torrentWarning.textContent = check.warning;
        torrentWarning.className = 'message-banner warn';
      }
    } catch (err) {
      clearTorrentSelection();
      showMessage(`Could not read torrent file: ${err.message}`, 'error');
    }
  }

  function clearTorrentSelection() {
    torrentB64 = '';
    torrentFileName.textContent = '';
    torrentFileSize.textContent = '';
    torrentFileCard.hidden = true;
    torrentFileInput.value = '';
    torrentWarning.textContent = '';
    torrentWarning.className = 'message-banner';
  }

  scheduleToggle.addEventListener('change', () => {
    schedulePanel.hidden = !scheduleToggle.checked;
    if (scheduleToggle.checked) refreshScheduleMin();
    updateSubmitLabel();
  });

  scheduleAtInput.addEventListener('change', () => {
    chrome.storage.local.set({ draftScheduleAt: scheduleAtInput.value });
  });

  schedulePresets.forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      let target;
      const preset = btn.dataset.preset;
      if (preset === '15m') {
        target = new Date(now.getTime() + 15 * 60 * 1000);
      } else if (preset === '1h') {
        target = new Date(now.getTime() + 60 * 60 * 1000);
      } else {
        target = new Date(now);
        target.setHours(2, 0, 0, 0);
        if (target.getTime() <= now.getTime()) {
          target.setDate(target.getDate() + 1);
        }
      }
      refreshScheduleMin();
      scheduleAtInput.value = S.toLocalDatetimeInputValue(target);
      chrome.storage.local.set({ draftScheduleAt: scheduleAtInput.value });
    });
  });

  // Load settings
  const credsRaw = await chrome.storage.sync.get(S.SYNC_STORAGE_KEYS);
  const creds = { ...S.STORAGE_DEFAULTS, ...credsRaw };
  gatewayUrl = S.normalizeGatewayUrl(creds.gatewayUrl);
  apiToken = creds.apiToken || '';
  defaultDir = creds.defaultDir || '';
  forwardHeaders = Boolean(creds.forwardHeaders);
  autoSwitchActivity = creds.autoSwitchActivity !== false;
  scanForwardHeaders.checked = forwardHeaders;

  setAddMode(addMode);
  refreshScheduleMin();

  try {
    const { recentEvents = [] } = await chrome.storage.session.get('recentEvents');
    renderRecentEvent(recentEvents);
  } catch {
    renderRecentEvent([]);
  }

  const draft = await chrome.storage.local.get(['draftUrls', 'draftDir', 'draftScheduleAt']);
  if (draft.draftScheduleAt) {
    scheduleAtInput.value = draft.draftScheduleAt;
  }

  if (draft.draftUrls && !isStandaloneTorrent) {
    urlInput.value = draft.draftUrls;
  } else if (!isStandaloneTorrent) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
      if (tab?.url && S.isHttpUrl(tab.url)) {
        urlInput.value = tab.url;
      }
    } catch {
      activeTab = null;
    }
  }

  if (!activeTab && !isStandaloneTorrent) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
    } catch {
      activeTab = null;
    }
  }

  if (isStandaloneTorrent) {
    popoutTorrentBtn.hidden = true;
  }

  urlInput.addEventListener('input', () => {
    duplicateBanner.hidden = true;
    pendingForceSubmit = false;
    chrome.storage.local.set({ draftUrls: urlInput.value });
  });

  dirSelect.addEventListener('change', () => {
    scanDirSelect.value = dirSelect.value;
    chrome.storage.local.set({ draftDir: dirSelect.value });
  });
  scanDirSelect.addEventListener('change', () => {
    dirSelect.value = scanDirSelect.value;
    chrome.storage.local.set({ draftDir: scanDirSelect.value });
  });

  captureTabBtn.addEventListener('click', async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
      if (tab?.url && S.isHttpUrl(tab.url)) {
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

  // Scan tab listeners
  scanPageBtn.addEventListener('click', scanActivePage);
  scanSearch.addEventListener('input', () => renderScanList());
  scanExtSelect.addEventListener('change', () => renderScanList());
  scanCatPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      scanCategory = pill.dataset.cat || 'all';
      scanCatPills.forEach((p) => p.classList.toggle('active', p === pill));
      renderScanList();
    });
  });

  scanSelectAllBtn.addEventListener('click', () => {
    for (const item of getFilteredScanItems()) {
      scanSelectedUrls.add(item.url);
    }
    renderScanList();
    updateCookiePermissionState().catch(() => {});
  });

  scanSelectNoneBtn.addEventListener('click', () => {
    for (const item of getFilteredScanItems()) {
      scanSelectedUrls.delete(item.url);
    }
    renderScanList();
    updateCookiePermissionState().catch(() => {});
  });

  scanForwardHeaders.addEventListener('change', () => {
    skipCrossOriginPrompt = false;
    updateCookiePermissionState().catch(() => {});
  });

  if (chrome?.permissions?.onAdded) {
    chrome.permissions.onAdded.addListener(() => {
      originCookiePermCache.clear();
      updateCookiePermissionState().catch(() => {});
    });
  }
  if (chrome?.permissions?.onRemoved) {
    chrome.permissions.onRemoved.addListener(() => {
      originCookiePermCache.clear();
      updateCookiePermissionState().catch(() => {});
    });
  }

  // Synchronous permission request (no await before chrome.permissions.request).
  scanGrantCookiesBtn.addEventListener('click', () => {
    const origins = missingCookieOrigins.slice();
    const requestPayload = origins.length > 0
      ? { permissions: ['cookies'], origins }
      : { permissions: ['cookies'] };
    chrome.permissions.request(requestPayload)
      .then(async (granted) => {
        originCookiePermCache.clear();
        skipCrossOriginPrompt = !granted;
        await updateCookiePermissionState();
        showScanMessage(
          granted ? 'Cookie access granted.' : 'Proceeding with Referer and same-origin cookies only.',
          granted ? 'success' : 'info'
        );
      })
      .catch((err) => {
        showScanMessage(`Could not request cookie access: ${err.message}`, 'error');
      });
  });

  scanProceedWithoutBtn.addEventListener('click', () => {
    skipCrossOriginPrompt = true;
    scanCookieActions.hidden = true;
    showScanMessage('Will send Referer and same-origin cookies only.', 'info');
  });

  queueSelectedBtn.addEventListener('click', submitScannedSelection);

  if (!gatewayUrl || !apiToken || !S.isHttpUrl(gatewayUrl)) {
    updateStatus(false, 'Setup needed');
    setupPrompt.hidden = false;
    downloadBtn.disabled = true;
    queueSelectedBtn.disabled = true;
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
    const dir = dirSelect.value;
    const isScheduled = scheduleToggle.checked;

    let scheduleIso = '';
    if (isScheduled) {
      if (!scheduleAtInput.value) {
        showMessage('Please select a schedule date and time.', 'error');
        return;
      }
      const dt = new Date(scheduleAtInput.value);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        showMessage('Schedule time must be in the future.', 'error');
        return;
      }
      scheduleIso = dt.toISOString();
    }

    if (addMode === 'torrent') {
      if (!torrentB64) {
        showMessage('Please select or drop a .torrent file first.', 'error');
        return;
      }
      downloadBtn.disabled = true;
      downloadBtnLabel.textContent = isScheduled ? 'Scheduling…' : 'Uploading…';
      try {
        // Strictly omit HTTP-only options (out, checksum, header, split, max-connection-per-server) for torrents.
        const options = dir ? { dir } : undefined;
        const endpoint = isScheduled ? '/api/schedules' : '/api/downloads';
        const body = isScheduled
          ? { torrent: torrentB64, schedule_at: scheduleIso, ...(options ? { options } : {}) }
          : { torrent: torrentB64, ...(options ? { options } : {}) };

        const res = await fetch(`${gatewayUrl}${endpoint}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          showMessage(await parseApiError(res), 'error');
          return;
        }
        clearTorrentSelection();
        if (isScheduled) {
          scheduleToggle.checked = false;
          schedulePanel.hidden = true;
          chrome.storage.local.remove('draftScheduleAt');
          showMessage(`Scheduled torrent for ${new Date(scheduleIso).toLocaleString()}!`, 'success');
        } else {
          showMessage('Torrent queued successfully!', 'success');
          await fetchDownloads();
          if (autoSwitchActivity) switchTab('activityTab');
        }
        notifyBadgeRefresh();
      } catch (err) {
        showMessage(`Network error: ${err.message}`, 'error');
      } finally {
        downloadBtn.disabled = false;
        updateSubmitLabel();
      }
      return;
    }

    const urls = urlInput.value
      .split('\n')
      .map((u) => u.trim())
      .filter(Boolean);

    if (urls.length === 0) {
      showMessage('Please enter at least one URL or magnet link.', 'error');
      return;
    }

    const invalid = urls.find((u) => !S.isDownloadableUri(u));
    if (invalid) {
      showMessage('Only http://, https://, ftp://, and magnet: links are supported.', 'error');
      return;
    }

    downloadBtn.disabled = true;
    downloadBtnLabel.textContent = isScheduled ? 'Scheduling…' : 'Queuing…';
    duplicateBanner.hidden = true;
    pendingForceSubmit = false;

    try {
      if (!isScheduled && !forceDuplicate && urls.length === 1) {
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
          // Non-blocking duplicate check
        }
      }

      const sharedOptions = {};
      if (dir) sharedOptions.dir = dir;

      let tabMeta = null;
      if (forwardHeaders && activeTab?.id) {
        tabMeta = await captureActiveTabMeta(activeTab.id);
      }

      if (isScheduled) {
        let added = 0;
        const failed = [];
        let firstErr = '';
        let headerRejectedLegacy = false;

        for (const uri of urls) {
          const opts = { ...sharedOptions };
          if (tabMeta && !/^magnet:\?/i.test(uri)) {
            const headers = await buildForwardHeadersForLink(uri, tabMeta.referer, tabMeta.ua, tabMeta.cookie);
            if (headers.length > 0) opts.header = headers;
          }
          const payload = { uris: [uri], schedule_at: scheduleIso };
          if (Object.keys(opts).length > 0) payload.options = opts;

          const res = await fetch(`${gatewayUrl}/api/schedules`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            const detail = await parseApiError(res);
            if (res.status === 422 && opts.header) headerRejectedLegacy = true;
            failed.push(uri);
            if (!firstErr) firstErr = detail;
          } else {
            added += 1;
          }
        }

        if (failed.length === 0) {
          urlInput.value = '';
          await chrome.storage.local.remove(['draftUrls', 'draftScheduleAt']);
          scheduleToggle.checked = false;
          schedulePanel.hidden = true;
          showMessage(
            `Scheduled ${added} download${added === 1 ? '' : 's'} for ${new Date(scheduleIso).toLocaleString()}!`,
            'success'
          );
        } else {
          urlInput.value = failed.join('\n');
          await chrome.storage.local.set({ draftUrls: urlInput.value });
          const legacyNote = headerRejectedLegacy
            ? ' (Server may not support forwarded headers on schedules yet — upgrade backend or disable header forwarding.)'
            : '';
          showMessage(`Scheduled ${added}, failed ${failed.length}: ${firstErr}${legacyNote}`, 'error');
        }
        return;
      }

      if (urls.length === 1) {
        const uri = urls[0];
        const opts = { ...sharedOptions };
        if (tabMeta && !/^magnet:\?/i.test(uri)) {
          const headers = await buildForwardHeadersForLink(uri, tabMeta.referer, tabMeta.ua, tabMeta.cookie);
          if (headers.length > 0) opts.header = headers;
        }
        const payload = { uris: [uri] };
        if (Object.keys(opts).length > 0) payload.options = opts;

        const res = await fetch(`${gatewayUrl}/api/downloads`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          showMessage(`Error: ${await parseApiError(res)}`, 'error');
          return;
        }
        showMessage('Queued 1 download!', 'success');
        urlInput.value = '';
        await chrome.storage.local.remove('draftUrls');
        await fetchDownloads();
        notifyBadgeRefresh();
        if (autoSwitchActivity) switchTab('activityTab');
        return;
      }

      // Multi-URL non-scheduled: use canonical POST /api/downloads/batch (chunked at 100).
      const batchItems = [];
      for (const uri of urls) {
        const item = { uris: [uri] };
        if (tabMeta && S.isHttpUrl(uri)) {
          const cookieHdr = await getCookieHeaderForLink(uri, tabMeta.referer, tabMeta.cookie);
          if (cookieHdr) {
            item.options = { header: S.buildSanitizedHeaders([`Cookie: ${cookieHdr}`]) };
          }
        }
        batchItems.push(item);
      }

      const baseHeaders = [];
      if (tabMeta) {
        const ref = S.stripUrlFragment(tabMeta.referer);
        if (ref && S.isHttpUrl(ref)) baseHeaders.push(`Referer: ${ref}`);
        if (tabMeta.ua) baseHeaders.push(`User-Agent: ${tabMeta.ua}`);
      }
      const batchSharedOptions = { ...sharedOptions };
      const sanitizedBase = S.buildSanitizedHeaders(baseHeaders);
      if (sanitizedBase.length > 0) batchSharedOptions.header = sanitizedBase;

      const outcome = await submitBatchWithFallback(batchItems, batchSharedOptions, false);
      if (outcome.failedUrls.length === 0) {
        const parts = [`Queued ${outcome.succeeded}`];
        if (outcome.skipped > 0) parts.push(`skipped ${outcome.skipped}`);
        showMessage(`${parts.join(', ')}!`, 'success');
        urlInput.value = '';
        await chrome.storage.local.remove('draftUrls');
        await fetchDownloads();
        notifyBadgeRefresh();
        if (autoSwitchActivity) switchTab('activityTab');
      } else {
        urlInput.value = outcome.failedUrls.join('\n');
        await chrome.storage.local.set({ draftUrls: urlInput.value });
        showMessage(
          `Queued ${outcome.succeeded}, failed ${outcome.failedUrls.length}: ${outcome.firstError}`,
          'error'
        );
      }
    } catch (err) {
      showMessage(`Network error: ${err.message}`, 'error');
    } finally {
      downloadBtn.disabled = false;
      updateSubmitLabel();
    }
  }

  async function submitBatchWithFallback(items, sharedOptions, skipDuplicates) {
    let succeeded = 0;
    let skipped = 0;
    const failedUrls = [];
    let firstError = '';
    const chunks = S.chunk(items, S.BATCH_CHUNK_SIZE);

    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const part = chunks[cIdx];
      const payload = {
        items: part,
        skip_duplicates: Boolean(skipDuplicates),
      };
      if (sharedOptions && Object.keys(sharedOptions).length > 0) {
        payload.options = sharedOptions;
      }

      const res = await fetch(`${gatewayUrl}/api/downloads/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(payload),
      });

      if (res.status === 404 || res.status === 405) {
        // Legacy backend fallback: sequential POST /api/downloads
        const rest = chunks.slice(cIdx).flat();
        for (const item of rest) {
          const uri = item.uris[0];
          const mergedOptions = { ...(sharedOptions || {}) };
          if (item.options?.out) mergedOptions.out = item.options.out;
          const mergedHeaders = S.buildSanitizedHeaders([
            ...(Array.isArray(sharedOptions?.header) ? sharedOptions.header : []),
            ...(Array.isArray(item.options?.header) ? item.options.header : []),
          ]);
          if (mergedHeaders.length > 0) {
            mergedOptions.header = mergedHeaders;
          } else {
            delete mergedOptions.header;
          }
          const singleBody = { uris: item.uris };
          if (Object.keys(mergedOptions).length > 0) singleBody.options = mergedOptions;
          const singleRes = await fetch(`${gatewayUrl}/api/downloads`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify(singleBody),
          });
          if (singleRes.ok) {
            succeeded += 1;
          } else {
            failedUrls.push(uri);
            if (!firstError) firstError = await parseApiError(singleRes);
            if (singleRes.status === 507) {
              for (const rem of rest.slice(rest.indexOf(item) + 1)) {
                failedUrls.push(rem.uris[0]);
              }
              return { succeeded, skipped, failedUrls, firstError };
            }
          }
        }
        return { succeeded, skipped, failedUrls, firstError };
      }

      if (res.status === 429) {
        const retryAfter = res.headers.get('Retry-After');
        firstError = retryAfter
          ? `Rate limited — retry after ${retryAfter}s.`
          : 'Rate limited — please wait and retry.';
        for (const remChunk of chunks.slice(cIdx)) {
          for (const remItem of remChunk) failedUrls.push(remItem.uris[0]);
        }
        return { succeeded, skipped, failedUrls, firstError };
      }

      if (res.status === 507) {
        firstError = await parseApiError(res);
        for (const remChunk of chunks.slice(cIdx)) {
          for (const remItem of remChunk) failedUrls.push(remItem.uris[0]);
        }
        return { succeeded, skipped, failedUrls, firstError };
      }

      if (!res.ok) {
        if (!firstError) firstError = await parseApiError(res);
        for (const remItem of part) failedUrls.push(remItem.uris[0]);
        continue;
      }

      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      succeeded += Number(data?.succeeded) || 0;
      skipped += Number(data?.skipped) || 0;
      for (const r of results) {
        if (!r.ok && !r.skipped) {
          failedUrls.push(r.uri || part[r.index]?.uris?.[0] || '');
          if (!firstError && r.error) firstError = r.error;
        }
      }
    }

    return {
      succeeded,
      skipped,
      failedUrls: failedUrls.filter(Boolean),
      firstError: firstError || 'One or more downloads failed',
    };
  }

  async function scanActivePage() {
    showScanMessage('', '');
    scanPageBtn.disabled = true;
    scanPageBtn.textContent = 'Scanning…';

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url) {
        showScanMessage('No active browser tab found.', 'error');
        return;
      }
      if (S.isRestrictedTabUrl(tab.url)) {
        showScanMessage('Firefox blocks scanning internal pages (about:, moz-extension://) and addons.mozilla.org.', 'warn');
        return;
      }
      if (/^file:\/\//i.test(tab.url)) {
        // Attempt injection; Firefox throws if file URL access is blocked.
      }

      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: false },
        func: extractPageLinks,
      });
      const payload = results?.[0]?.result;
      if (!payload || !Array.isArray(payload.items)) {
        showScanMessage('No results returned from this page.', 'error');
        return;
      }

      scannedItems = payload.items;
      scannedPageUrl = payload.pageUrl || tab.url;
      scannedPageOrigin = S.getTopLevelSite(scannedPageUrl);
      scannedDocCookie = payload.docCookie || '';
      scanSelectedUrls = new Set();
      skipCrossOriginPrompt = false;

      // Pre-select direct file/media links so users can quickly batch queue.
      for (const item of scannedItems) {
        if (item.kind === 'video' || item.kind === 'audio' || item.isFile) {
          scanSelectedUrls.add(item.url);
        }
      }

      populateScanExtensions(scannedItems);
      scanCountBadge.textContent = String(scannedItems.length);
      renderScanList();
      await updateCookiePermissionState();

      if (payload.truncated) {
        showScanMessage(`Found ${scannedItems.length}+ items (capped at 500).`, 'info');
      } else if (scannedItems.length === 0) {
        showScanMessage('No downloadable links or media found on this page.', 'info');
      } else {
        showScanMessage(`Scanned ${scannedItems.length} item${scannedItems.length === 1 ? '' : 's'}.`, 'success');
      }
    } catch (err) {
      showScanMessage(
        `Cannot scan this page: ${err.message || 'restricted URL or missing file-URL permission'}.`,
        'error'
      );
    } finally {
      scanPageBtn.disabled = false;
      scanPageBtn.textContent = scannedItems.length > 0 ? 'Rescan' : 'Scan Page';
    }
  }

  // Self-contained injected script (cannot reference outer closures).
  function extractPageLinks() {
    const MAX_ITEMS = 500;
    const FILE_EXTS = new Set([
      'zip', 'rar', '7z', 'tar', 'gz', 'xz', 'bz2', 'zst',
      'iso', 'img', 'exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'appimage',
      'mkv', 'mp4', 'avi', 'mov', 'webm', 'mp3', 'flac',
      'pdf', 'epub', 'torrent',
    ]);
    const KIND_RANK = { video: 5, audio: 4, file: 3, image: 2, magnet: 3, link: 1 };

    function resolve(raw, allowMagnet) {
      if (!raw || typeof raw !== 'string') return '';
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) return '';
      if (allowMagnet && /^magnet:\?/i.test(trimmed)) return trimmed;
      try {
        const parsed = new URL(trimmed, document.baseURI);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'ftp:') {
          return parsed.href;
        }
        return '';
      } catch {
        return '';
      }
    }

    function getExt(rawUrl, suggested) {
      const candidate = (suggested || '').split(/[\\/]/).pop() || '';
      let dot = candidate.lastIndexOf('.');
      if (dot > 0 && dot < candidate.length - 1) {
        const ext = candidate.slice(dot + 1).toLowerCase();
        if (/^[a-z0-9]{1,12}$/.test(ext)) return ext;
      }
      try {
        const p = new URL(rawUrl);
        const base = decodeURIComponent(p.pathname || '').split('/').pop() || '';
        dot = base.lastIndexOf('.');
        if (dot > 0 && dot < base.length - 1) {
          const ext = base.slice(dot + 1).toLowerCase();
          if (/^[a-z0-9]{1,12}$/.test(ext)) return ext;
        }
      } catch {
        // Ignore magnet/unparseable
      }
      return '';
    }

    function bestSrcsetUrl(srcset) {
      if (!srcset) return '';
      let bestUrl = '';
      let bestScore = -1;
      for (const part of srcset.split(',')) {
        const tokens = part.trim().split(/\s+/);
        if (!tokens[0]) continue;
        const descriptor = tokens[1] || '';
        let score = 1;
        if (/^\d+w$/i.test(descriptor)) score = parseInt(descriptor, 10);
        else if (/^[\d.]+x$/i.test(descriptor)) score = parseFloat(descriptor) * 1000;
        if (score >= bestScore) {
          bestScore = score;
          bestUrl = tokens[0];
        }
      }
      return bestUrl;
    }

    function fallbackName(rawUrl) {
      if (/^magnet:\?/i.test(rawUrl)) {
        const m = rawUrl.match(/[?&]dn=([^&]+)/i);
        if (m?.[1]) {
          try { return decodeURIComponent(m[1].replace(/\+/g, ' ')).slice(0, 120); } catch { return 'Magnet link'; }
        }
        return 'Magnet link';
      }
      try {
        const p = new URL(rawUrl);
        const base = decodeURIComponent(p.pathname || '').split('/').filter(Boolean).pop();
        return (base || p.hostname).slice(0, 120);
      } catch {
        return rawUrl.slice(0, 120);
      }
    }

    const byUrl = new Map();
    function add(rawUrl, label, kind, suggestedName, allowMagnet) {
      const url = resolve(rawUrl, allowMagnet);
      if (!url) return;
      const isMagnet = /^magnet:\?/i.test(url);
      const ext = isMagnet ? '' : getExt(url, suggestedName);
      const isFile = Boolean(suggestedName) || FILE_EXTS.has(ext);
      const effectiveKind = isMagnet ? 'magnet' : (kind === 'link' && isFile ? 'file' : kind);
      const cleanLabel = String(label || suggestedName || fallbackName(url)).replace(/\s+/g, ' ').trim().slice(0, 120);
      const existing = byUrl.get(url);
      if (existing) {
        if ((KIND_RANK[effectiveKind] || 0) > (KIND_RANK[existing.kind] || 0)) {
          existing.kind = effectiveKind;
        }
        if (suggestedName && !existing.suggestedName) existing.suggestedName = String(suggestedName).slice(0, 255);
        if (cleanLabel && (!existing.label || existing.label === existing.url)) existing.label = cleanLabel;
        if (isFile) existing.isFile = true;
        return;
      }
      byUrl.set(url, {
        url,
        label: cleanLabel || fallbackName(url),
        kind: effectiveKind,
        ext,
        isFile,
        suggestedName: suggestedName ? String(suggestedName).slice(0, 255) : '',
      });
    }

    document.querySelectorAll('a[href]').forEach((el) => {
      const dlAttr = el.getAttribute('download') || '';
      const label = dlAttr || el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '';
      add(el.getAttribute('href'), label, 'link', dlAttr, true);
    });

    document.querySelectorAll('video').forEach((el) => {
      if (el.getAttribute('src')) {
        add(el.getAttribute('src'), el.getAttribute('title') || el.getAttribute('aria-label') || '', 'video', '', false);
      }
      if (el.getAttribute('poster')) {
        add(el.getAttribute('poster'), el.getAttribute('title') || 'Video poster', 'image', '', false);
      }
    });

    document.querySelectorAll('audio[src]').forEach((el) => {
      add(el.getAttribute('src'), el.getAttribute('title') || el.getAttribute('aria-label') || '', 'audio', '', false);
    });

    document.querySelectorAll('source[src]').forEach((el) => {
      const parentTag = el.parentElement?.tagName?.toLowerCase() || '';
      const kind = parentTag === 'video' ? 'video' : parentTag === 'audio' ? 'audio' : 'image';
      add(el.getAttribute('src'), el.getAttribute('title') || '', kind, '', false);
    });

    document.querySelectorAll('img').forEach((el) => {
      const best = bestSrcsetUrl(el.getAttribute('srcset')) || el.getAttribute('src');
      if (best) {
        add(best, el.getAttribute('alt') || el.getAttribute('title') || '', 'image', '', false);
      }
    });

    const all = Array.from(byUrl.values());
    return {
      items: all.slice(0, MAX_ITEMS),
      truncated: all.length > MAX_ITEMS,
      pageUrl: window.location.href,
      docCookie: document.cookie || '',
    };
  }

  function populateScanExtensions(items) {
    const counts = new Map();
    for (const item of items) {
      if (!item.ext) continue;
      counts.set(item.ext, (counts.get(item.ext) || 0) + 1);
    }
    const prev = scanExtSelect.value;
    scanExtSelect.textContent = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All ext';
    scanExtSelect.appendChild(allOpt);
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    for (const [ext, count] of sorted) {
      const opt = document.createElement('option');
      opt.value = ext;
      opt.textContent = `.${ext} (${count})`;
      if (ext === prev) opt.selected = true;
      scanExtSelect.appendChild(opt);
    }
  }

  function getFilteredScanItems() {
    const q = scanSearch.value.trim().toLowerCase();
    const extFilter = scanExtSelect.value;
    return scannedItems.filter((item) => {
      if (scanCategory === 'files' && !item.isFile) return false;
      if (scanCategory !== 'all' && scanCategory !== 'files') {
        if (scanCategory === 'link' && item.kind !== 'link' && item.kind !== 'file') return false;
        if (scanCategory !== 'link' && item.kind !== scanCategory) return false;
      }
      if (extFilter && item.ext !== extFilter) return false;
      if (q && !item.label.toLowerCase().includes(q) && !item.url.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderScanList() {
    const filtered = getFilteredScanItems();
    scanSelectedCount.textContent = `${scanSelectedUrls.size} of ${filtered.length} shown (${scannedItems.length} total)`;
    queueSelectedBtn.textContent = `Queue Selected (${scanSelectedUrls.size})`;
    queueSelectedBtn.disabled = !isReady || scanSelectedUrls.size === 0;

    scanList.textContent = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const p = document.createElement('p');
      p.textContent = scannedItems.length === 0
        ? 'Click “Scan Page” to find links and media on the active tab.'
        : 'No scanned links match the current filter.';
      empty.appendChild(p);
      scanList.appendChild(empty);
      return;
    }

    for (const item of filtered) {
      const row = document.createElement('label');
      row.className = 'scan-item';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = scanSelectedUrls.has(item.url);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) scanSelectedUrls.add(item.url);
        else scanSelectedUrls.delete(item.url);
        scanSelectedCount.textContent = `${scanSelectedUrls.size} of ${filtered.length} shown (${scannedItems.length} total)`;
        queueSelectedBtn.textContent = `Queue Selected (${scanSelectedUrls.size})`;
        queueSelectedBtn.disabled = !isReady || scanSelectedUrls.size === 0;
        updateCookiePermissionState().catch(() => {});
      });

      const body = document.createElement('div');
      body.className = 'scan-item-body';

      const top = document.createElement('div');
      top.className = 'scan-item-top';

      const title = document.createElement('span');
      title.className = 'scan-item-label';
      title.textContent = item.label || item.url;
      title.title = item.label || item.url;

      const tag = document.createElement('span');
      tag.className = 'scan-kind-tag';
      tag.textContent = item.ext ? `.${item.ext}` : item.kind;

      top.appendChild(title);
      top.appendChild(tag);

      const urlLine = document.createElement('span');
      urlLine.className = 'scan-item-url';
      urlLine.textContent = item.url;
      urlLine.title = item.url;

      body.appendChild(top);
      body.appendChild(urlLine);
      row.appendChild(checkbox);
      row.appendChild(body);
      scanList.appendChild(row);
    }
  }

  async function updateCookiePermissionState() {
    const reqSeq = ++cookiePermCheckSeq;

    if (!scanForwardHeaders.checked) {
      scanCookiePermNote.textContent = 'Headers/cookies disabled for this batch.';
      scanCookieActions.hidden = true;
      missingCookieOrigins = [];
      return;
    }

    const selectedHttpUrls = Array.from(scanSelectedUrls).filter((u) => S.isHttpUrl(u));
    const uniqueOrigins = Array.from(
      new Set(selectedHttpUrls.map((u) => S.toOriginPattern(u)).filter(Boolean))
    );

    if (uniqueOrigins.length === 0) {
      missingCookieOrigins = [];
      scanCookiePermNote.textContent = 'Will send Referer/User-Agent (no cookies for magnet/ftp links).';
      scanCookieActions.hidden = true;
      return;
    }

    let globalPerm = false;
    try {
      globalPerm = await chrome.permissions.contains({ permissions: ['cookies'] });
    } catch {
      globalPerm = false;
    }
    if (reqSeq !== cookiePermCheckSeq) return;
    hasCookiesGlobalPerm = globalPerm;

    const missing = [];
    for (const pattern of uniqueOrigins) {
      let ok = originCookiePermCache.get(pattern);
      if (ok === undefined) {
        try {
          ok = await chrome.permissions.contains({
            permissions: ['cookies'],
            origins: [pattern],
          });
        } catch {
          ok = false;
        }
        if (reqSeq !== cookiePermCheckSeq) return;
        originCookiePermCache.set(pattern, ok);
      }
      if (!ok) missing.push(pattern);
    }
    if (reqSeq !== cookiePermCheckSeq) return;
    missingCookieOrigins = missing;

    if (missing.length === 0 && hasCookiesGlobalPerm) {
      scanCookiePermNote.textContent = 'HttpOnly cookie access granted — cookies will be sent to your Gateway server.';
      scanCookieActions.hidden = true;
      return;
    }

    if (skipCrossOriginPrompt) {
      scanCookiePermNote.textContent = 'Sending Referer and same-origin document cookies only.';
      scanCookieActions.hidden = true;
      return;
    }

    const crossCount = missing.length;
    scanCookiePermNote.textContent = crossCount > 5
      ? `${crossCount} external domains need cookie permission to forward HttpOnly cookies. You can grant access or use Referer + same-origin only.`
      : `Optional cookie access needed for HttpOnly cookies on ${crossCount} domain${crossCount === 1 ? '' : 's'}.`;
    scanCookieActions.hidden = false;
  }

  async function submitScannedSelection() {
    const selected = scannedItems.filter((i) => scanSelectedUrls.has(i.url));
    if (selected.length === 0) return;

    queueSelectedBtn.disabled = true;
    queueSelectedBtn.textContent = 'Queuing…';
    showScanMessage('', '');

    try {
      const sharedOptions = {};
      if (scanDirSelect.value) sharedOptions.dir = scanDirSelect.value;

      if (scanForwardHeaders.checked) {
        const baseHeaders = [];
        const cleanRef = S.stripUrlFragment(scannedPageUrl);
        if (cleanRef && S.isHttpUrl(cleanRef)) baseHeaders.push(`Referer: ${cleanRef}`);
        if (navigator.userAgent) baseHeaders.push(`User-Agent: ${navigator.userAgent}`);
        const sanitizedBase = S.buildSanitizedHeaders(baseHeaders);
        if (sanitizedBase.length > 0) sharedOptions.header = sanitizedBase;
      }

      const itemsPayload = [];
      for (const item of selected) {
        const entry = { uris: [item.url] };
        const itemOpts = {};

        if (!/^magnet:\?/i.test(item.url) && item.suggestedName) {
          const safeOut = S.sanitizeFilename(item.suggestedName);
          if (safeOut) itemOpts.out = safeOut;
        }

        if (scanForwardHeaders.checked && S.isHttpUrl(item.url)) {
          const cookieHdr = await getCookieHeaderForLink(item.url, scannedPageUrl, scannedDocCookie);
          if (cookieHdr) {
            const sanitizedCookie = S.buildSanitizedHeaders([`Cookie: ${cookieHdr}`]);
            if (sanitizedCookie.length > 0) itemOpts.header = sanitizedCookie;
          }
        }

        if (Object.keys(itemOpts).length > 0) entry.options = itemOpts;
        itemsPayload.push(entry);
      }

      const outcome = await submitBatchWithFallback(itemsPayload, sharedOptions, false);
      const failedSet = new Set(outcome.failedUrls);
      for (const item of selected) {
        if (!failedSet.has(item.url)) {
          scanSelectedUrls.delete(item.url);
        }
      }

      renderScanList();
      await fetchDownloads();
      notifyBadgeRefresh();

      if (outcome.failedUrls.length === 0) {
        const parts = [`Queued ${outcome.succeeded}`];
        if (outcome.skipped > 0) parts.push(`skipped ${outcome.skipped}`);
        showScanMessage(`${parts.join(', ')} download${outcome.succeeded === 1 ? '' : 's'}!`, 'success');
      } else {
        showScanMessage(
          `Queued ${outcome.succeeded}, skipped ${outcome.skipped}, failed ${outcome.failedUrls.length}: ${outcome.firstError}. Failed items remain selected.`,
          'error'
        );
      }
    } catch (err) {
      showScanMessage(`Network error: ${err.message}`, 'error');
    } finally {
      queueSelectedBtn.disabled = !isReady || scanSelectedUrls.size === 0;
      queueSelectedBtn.textContent = `Queue Selected (${scanSelectedUrls.size})`;
    }
  }

  async function captureActiveTabMeta(tabId) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => ({
          referer: window.location.href,
          ua: navigator.userAgent,
          cookie: document.cookie,
        }),
      });
      return results?.[0]?.result || null;
    } catch {
      return null;
    }
  }

  async function buildForwardHeadersForLink(targetUrl, referer, ua, docCookie) {
    const raw = [];
    const cleanRef = S.stripUrlFragment(referer);
    if (cleanRef && S.isHttpUrl(cleanRef)) raw.push(`Referer: ${cleanRef}`);
    if (ua) raw.push(`User-Agent: ${ua}`);
    if (S.isHttpUrl(targetUrl)) {
      const cookieHdr = await getCookieHeaderForLink(targetUrl, referer, docCookie);
      if (cookieHdr) raw.push(`Cookie: ${cookieHdr}`);
    }
    return S.buildSanitizedHeaders(raw);
  }

  async function getCookieHeaderForLink(targetUrl, refererUrl, sameOriginDocCookie) {
    if (!S.isHttpUrl(targetUrl)) return '';
    const originPattern = S.toOriginPattern(targetUrl);
    if (originPattern) {
      try {
        const allowed = await chrome.permissions.contains({
          permissions: ['cookies'],
          origins: [originPattern],
        });
        if (allowed) {
          const cookies = await chrome.cookies.getAll({ url: targetUrl });
          const cookieMap = new Map();
          for (const c of cookies || []) {
            if (c?.name) cookieMap.set(`${c.name}\0${c.domain || ''}\0${c.path || ''}`, `${c.name}=${c.value}`);
          }
          const topLevelSite = S.getTopLevelSite(refererUrl);
          if (topLevelSite && topLevelSite !== new URL(targetUrl).origin) {
            try {
              const partitioned = await chrome.cookies.getAll({
                url: targetUrl,
                partitionKey: { topLevelSite },
              });
              for (const c of partitioned || []) {
                if (c?.name) cookieMap.set(`${c.name}\0${c.domain || ''}\0${c.path || ''}`, `${c.name}=${c.value}`);
              }
            } catch {
              // Older browsers ignore/reject partitionKey
            }
          }
          const joined = Array.from(cookieMap.values()).join('; ');
          if (joined) return joined;
        }
      } catch {
        // Fall through to same-origin document.cookie fallback
      }
    }

    // Never send page document.cookie cross-origin.
    if (sameOriginDocCookie && S.isHttpUrl(refererUrl)) {
      try {
        if (new URL(targetUrl).origin === new URL(refererUrl).origin) {
          return sameOriginDocCookie;
        }
      } catch {
        return '';
      }
    }
    return '';
  }

  async function checkAuthAndFetch(savedDraftDir = '') {
    try {
      const res = await fetch(`${gatewayUrl}/api/auth/me`, {
        headers: authHeaders(),
      });
      if (res.ok) {
        isReady = true;
        downloadBtn.disabled = false;
        queueSelectedBtn.disabled = scanSelectedUrls.size === 0;
        updateStatus(true, 'Online');
        setupPrompt.hidden = true;
        await Promise.all([
          fetchDirs(false, savedDraftDir),
          fetchVpnStatus(),
          fetchDownloads(),
        ]);
        notifyBadgeRefresh();
      } else if (res.status === 401 || res.status === 403) {
        isReady = false;
        downloadBtn.disabled = true;
        updateStatus(false, 'Auth Error');
        showMessage('Invalid or revoked API token. Update it in Extension Settings.', 'error');
        setupPrompt.hidden = false;
      } else {
        isReady = false;
        updateStatus(false, `HTTP ${res.status}`);
      }
    } catch {
      isReady = false;
      updateStatus(false, 'Offline');
      let hasPerm = true;
      try {
        const pattern = S.toOriginPattern(gatewayUrl);
        if (pattern) hasPerm = await chrome.permissions.contains({ origins: [pattern] });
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
      for (const sel of [dirSelect, scanDirSelect]) {
        sel.textContent = '';
        const defOpt = document.createElement('option');
        defOpt.value = '';
        defOpt.textContent = sel === scanDirSelect ? 'Default Folder' : 'Default Download Folder';
        sel.appendChild(defOpt);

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
          sel.appendChild(opt);
        }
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

    downSpeedEl.textContent = `${S.formatBytes(totalDownSpeed)}/s`;
    upSpeedEl.textContent = `${S.formatBytes(totalUpSpeed)}/s`;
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
      if (pendingDeleteTarget && pendingDeleteTarget.gid === gid) {
        card.classList.add('is-confirming-delete');
      }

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
      delBtn.addEventListener('click', () =>
        openDeleteConfirm({
          gid,
          name,
          status,
          isTorrent: Boolean(d.is_torrent ?? d.bittorrent),
        })
      );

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
      left.textContent = `${percent}% · ${S.formatBytes(completed)} / ${total > 0 ? S.formatBytes(total) : '∞'}`;

      const right = document.createElement('span');
      if (status === 'active') {
        const eta = total > completed && speedRaw > 0 ? ` · ${S.formatEta((total - completed) / speedRaw)}` : '';
        right.textContent = `${S.formatBytes(speedRaw)}/s${eta}`;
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

  async function controlDownload(gid, action, options = {}) {
    const encoded = encodeURIComponent(gid);
    const deleteFiles = Boolean(options.deleteFiles);
    try {
      const url =
        action === 'delete'
          ? `${gatewayUrl}/api/downloads/${encoded}${deleteFiles ? '?delete_files=true' : ''}`
          : `${gatewayUrl}/api/downloads/${encoded}/${action}`;
      const res = await fetch(url, {
        method: action === 'delete' ? 'DELETE' : 'POST',
        headers: authHeaders(),
      });
      if (!res.ok) {
        showActivityError(await parseApiError(res));
        return false;
      }
      showActivityError('');
      await fetchDownloads();
      notifyBadgeRefresh();
      return true;
    } catch (err) {
      showActivityError(`Network error: ${err.message}`);
      return false;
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
      notifyBadgeRefresh();
    } catch (err) {
      showActivityError(`Network error: ${err.message}`);
    }
  }

  async function parseApiError(res) {
    const errData = await res.json().catch(() => ({}));
    if (typeof errData?.detail === 'string' && errData.detail) return errData.detail;
    if (Array.isArray(errData?.detail) && errData.detail.length > 0) {
      return errData.detail
        .map((d) => {
          const loc = Array.isArray(d?.loc) ? d.loc.filter((x) => x !== 'body').join('.') : '';
          return loc ? `${loc}: ${d.msg}` : String(d?.msg || d);
        })
        .join('; ');
    }
    return `HTTP ${res.status}`;
  }

  function notifyBadgeRefresh() {
    try {
      chrome.runtime.sendMessage({ type: 'BADGE_REFRESH' }).catch(() => {});
    } catch {
      // Ignore if background event page is unavailable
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

  function showScanMessage(msg, type) {
    scanMessage.textContent = msg;
    scanMessage.className = msg && type ? `message-banner ${type}` : 'message-banner';
  }

  function showActivityError(msg) {
    activityError.textContent = msg;
    activityError.className = msg ? 'message-banner error' : 'message-banner';
  }
});
