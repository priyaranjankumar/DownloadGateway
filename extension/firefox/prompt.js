document.addEventListener('DOMContentLoaded', async () => {
  const S = globalThis.dgShared;

  const queueBar = document.getElementById('queueBar');
  const queuePrevBtn = document.getElementById('queuePrevBtn');
  const queueNextBtn = document.getElementById('queueNextBtn');
  const queuePosLabel = document.getElementById('queuePosLabel');
  const connBadge = document.getElementById('connBadge');
  const connPill = document.getElementById('connPill');

  const metaHost = document.getElementById('metaHost');
  const metaSize = document.getElementById('metaSize');
  const metaMime = document.getElementById('metaMime');
  const browserStatePill = document.getElementById('browserStatePill');

  const duplicateBanner = document.getElementById('duplicateBanner');
  const duplicateText = document.getElementById('duplicateText');
  const queueAnywayBtn = document.getElementById('queueAnywayBtn');
  const markDupBtn = document.getElementById('markDupBtn');
  const messageBanner = document.getElementById('messageBanner');

  const urlInput = document.getElementById('urlInput');
  const outInput = document.getElementById('outInput');
  const dirSelect = document.getElementById('dirSelect');
  const refreshDirsBtn = document.getElementById('refreshDirsBtn');

  const scheduleToggle = document.getElementById('scheduleToggle');
  const schedulePanel = document.getElementById('schedulePanel');
  const scheduleAtInput = document.getElementById('scheduleAt');
  const schedulePresets = document.querySelectorAll('.schedule-preset');
  const scheduleExpiryNote = document.getElementById('scheduleExpiryNote');

  const headersSummaryBadge = document.getElementById('headersSummaryBadge');
  const forwardToggle = document.getElementById('forwardToggle');
  const toggleRevealBtn = document.getElementById('toggleRevealBtn');
  const cookiePermRow = document.getElementById('cookiePermRow');
  const cookiePermNote = document.getElementById('cookiePermNote');
  const grantCookiesBtn = document.getElementById('grantCookiesBtn');
  const headersList = document.getElementById('headersList');
  const addHeaderBtn = document.getElementById('addHeaderBtn');
  const toggleRawHeadersBtn = document.getElementById('toggleRawHeadersBtn');
  const reloadCookiesBtn = document.getElementById('reloadCookiesBtn');
  const rawHeadersPanel = document.getElementById('rawHeadersPanel');
  const rawHeadersInput = document.getElementById('rawHeadersInput');
  const applyRawHeadersBtn = document.getElementById('applyRawHeadersBtn');
  const cancelRawHeadersBtn = document.getElementById('cancelRawHeadersBtn');

  const advancedSummaryBadge = document.getElementById('advancedSummaryBadge');
  const splitInput = document.getElementById('splitInput');
  const connInput = document.getElementById('connInput');
  const speedInput = document.getElementById('speedInput');
  const checksumInput = document.getElementById('checksumInput');

  const submitBtn = document.getElementById('submitBtn');
  const submitBtnLabel = document.getElementById('submitBtnLabel');
  const keepBtn = document.getElementById('keepBtn');
  const cancelDlBtn = document.getElementById('cancelDlBtn');
  const autoModeLinkBtn = document.getElementById('autoModeLinkBtn');

  const credsRaw = await chrome.storage.sync.get(S.SYNC_STORAGE_KEYS);
  const config = { ...S.STORAGE_DEFAULTS, ...credsRaw };
  const gatewayUrl = S.normalizeGatewayUrl(config.gatewayUrl);
  const apiToken = config.apiToken || '';
  const defaultDir = config.defaultDir || '';
  const globalForwardHeaders = Boolean(config.forwardHeaders);

  let pendingPrompts = {};
  let promptOrder = [];
  let activePromptId = '';
  let revealedValues = false;
  let busy = false;
  let autoModeArmed = false;
  let autoModeTimer = null;
  let availableDirs = [];
  let fitRaf = 0;
  // In-memory only (cleared when window closes, never written to storage).
  const drafts = new Map();

  function autoSizeUrlInput() {
    urlInput.style.height = 'auto';
    const nextH = Math.min(urlInput.scrollHeight + 2, 160);
    urlInput.style.height = `${Math.max(46, nextH)}px`;
  }

  function scheduleWindowFit() {
    if (fitRaf) cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(async () => {
      fitRaf = 0;
      autoSizeUrlInput();
      try {
        const win = await chrome.windows.getCurrent();
        if (!win || win.type !== 'popup' || typeof win.id !== 'number') return;
        if (win.state && win.state !== 'normal') return;
        const headerEl = document.querySelector('.prompt-header');
        const bodyEl = document.querySelector('.prompt-body');
        const footerEl = document.querySelector('.prompt-footer');
        const contentH = (headerEl?.offsetHeight || 0)
          + (bodyEl?.scrollHeight || 0)
          + (footerEl?.offsetHeight || 0);
        const frameH = Math.max(0, (window.outerHeight || 0) - (window.innerHeight || 0));
        const maxH = Math.max(520, (screen.availHeight || 900) - 48);
        const targetH = Math.min(maxH, Math.ceil(contentH + frameH + 4));
        if (Math.abs(targetH - (win.height || 0)) >= 4) {
          await chrome.windows.update(win.id, { height: targetH });
        }
      } catch {
        // Non-popup tab view or window closed
      }
    });
  }

  function authHeaders() {
    return { Authorization: `Bearer ${apiToken}` };
  }

  function showMessage(text, type = 'info') {
    if (!text) {
      messageBanner.hidden = true;
      messageBanner.textContent = '';
      messageBanner.className = 'banner';
      return;
    }
    messageBanner.textContent = text;
    messageBanner.className = `banner ${type}`;
    messageBanner.hidden = false;
  }

  function setConnPill(text, state) {
    connPill.textContent = text;
    const mapped = state === 'ok' ? 'connected' : (state === 'err' ? 'disconnected' : 'unknown');
    if (connBadge) connBadge.className = `status-badge ${mapped}`;
  }

  function refreshScheduleMin() {
    const now = new Date();
    now.setSeconds(0, 0);
    scheduleAtInput.min = S.toLocalDatetimeInputValue(now);
  }

  function updateSubmitLabel() {
    submitBtnLabel.textContent = scheduleToggle.checked ? 'Schedule Download' : 'Start Download';
  }

  function getActiveEntry() {
    return activePromptId ? pendingPrompts[activePromptId] || null : null;
  }

  function getActiveDraft() {
    if (!activePromptId) return null;
    return drafts.get(activePromptId) || null;
  }

  function createEmptyDraft(entry) {
    const initialFilename = (S.sanitizeFilename(entry.filename || '') || '').trim();
    return {
      url: entry.finalUrl || entry.url || '',
      out: initialFilename,
      initialFilename,
      dir: defaultDir || '',
      scheduleEnabled: false,
      scheduleAt: '',
      forwardEnabled: globalForwardHeaders,
      headersLoaded: false,
      headerRows: [],
      split: '',
      maxConn: '',
      maxDownloadLimit: '',
      checksum: '',
      duplicateInfo: null,
    };
  }

  function syncDraftFromDom() {
    const draft = getActiveDraft();
    if (!draft) return;
    draft.url = urlInput.value;
    draft.out = outInput.value;
    draft.dir = dirSelect.value;
    draft.scheduleEnabled = Boolean(scheduleToggle.checked);
    draft.scheduleAt = scheduleAtInput.value;
    draft.forwardEnabled = Boolean(forwardToggle.checked);
    draft.split = splitInput.value;
    draft.maxConn = connInput.value;
    draft.maxDownloadLimit = speedInput.value;
    draft.checksum = checksumInput.value;
  }

  function updateBadges() {
    const draft = getActiveDraft();
    const rowCount = (draft?.headerRows || []).filter((r) => r.name.trim() || r.value.trim()).length;
    if (rowCount > 0) {
      headersSummaryBadge.textContent = `${rowCount} set`;
      headersSummaryBadge.className = 'summary-badge on';
    } else if (draft?.forwardEnabled) {
      headersSummaryBadge.textContent = 'Forwarding';
      headersSummaryBadge.className = 'summary-badge on';
    } else {
      headersSummaryBadge.textContent = 'Off';
      headersSummaryBadge.className = 'summary-badge';
    }

    const advCount = [splitInput.value, connInput.value, speedInput.value, checksumInput.value]
      .filter((v) => String(v || '').trim().length > 0).length;
    if (advCount > 0) {
      advancedSummaryBadge.textContent = `${advCount} set`;
      advancedSummaryBadge.className = 'summary-badge on';
    } else {
      advancedSummaryBadge.textContent = 'Default';
      advancedSummaryBadge.className = 'summary-badge';
    }
  }

  function updateScheduleExpiryNote() {
    if (!scheduleToggle.checked) {
      scheduleExpiryNote.hidden = true;
      return;
    }
    const draft = getActiveDraft();
    const hasSensitive = (draft?.headerRows || []).some((r) =>
      S.SENSITIVE_HEADERS.has(r.name.trim().toLowerCase()) && r.value.trim()
    );
    const hasExpiring = S.hasExpiringQueryParams(urlInput.value);
    if (hasSensitive || hasExpiring) {
      scheduleExpiryNote.textContent = hasSensitive && hasExpiring
        ? 'Captured cookies/headers and signed URL params will not auto-refresh if expired.'
        : hasSensitive
          ? 'Captured cookies/headers will not auto-refresh if your session expires before the scheduled time.'
          : 'This URL looks signed/expiring and may fail if it expires before the scheduled time.';
      scheduleExpiryNote.hidden = false;
    } else {
      scheduleExpiryNote.hidden = true;
    }
  }

  function renderHeaderRows() {
    const draft = getActiveDraft();
    headersList.textContent = '';
    const rows = draft?.headerRows || [];

    rows.forEach((row, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'header-row';

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.placeholder = 'Header';
      nameInput.value = row.name;
      nameInput.setAttribute('aria-label', `Header name ${idx + 1}`);

      const isSensitive = () => S.SENSITIVE_HEADERS.has(nameInput.value.trim().toLowerCase());
      const valueInput = document.createElement('input');
      valueInput.type = isSensitive() && !revealedValues ? 'password' : 'text';
      valueInput.placeholder = 'Value';
      valueInput.value = row.value;
      valueInput.setAttribute('aria-label', `Header value ${idx + 1}`);

      nameInput.addEventListener('input', () => {
        row.name = nameInput.value;
        valueInput.type = isSensitive() && !revealedValues ? 'password' : 'text';
        updateBadges();
        updateScheduleExpiryNote();
      });
      valueInput.addEventListener('input', () => {
        row.value = valueInput.value;
        updateBadges();
        updateScheduleExpiryNote();
      });

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'icon-rm-btn';
      rmBtn.title = 'Remove header';
      rmBtn.setAttribute('aria-label', `Remove header ${idx + 1}`);
      rmBtn.textContent = '×';
      rmBtn.addEventListener('click', () => {
        draft.headerRows.splice(idx, 1);
        renderHeaderRows();
        updateBadges();
        updateScheduleExpiryNote();
      });

      wrap.appendChild(nameInput);
      wrap.appendChild(valueInput);
      wrap.appendChild(rmBtn);
      headersList.appendChild(wrap);
    });
  }

  function populateDirSelect(selectedValue) {
    dirSelect.textContent = '';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = 'Default Download Folder';
    dirSelect.appendChild(defOpt);

    const seen = new Set();
    for (const item of availableDirs) {
      if (seen.has(item.value)) continue;
      seen.add(item.value);
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if (selectedValue && item.value === selectedValue) opt.selected = true;
      dirSelect.appendChild(opt);
    }
    if (selectedValue && !seen.has(selectedValue)) {
      const custom = document.createElement('option');
      custom.value = selectedValue;
      custom.textContent = selectedValue;
      custom.selected = true;
      dirSelect.appendChild(custom);
    }
  }

  async function refreshCookiePermissionUI(targetUrl) {
    if (!forwardToggle.checked || !S.isHttpUrl(targetUrl)) {
      cookiePermRow.hidden = true;
      grantCookiesBtn.hidden = true;
      return false;
    }
    const originPattern = S.toOriginPattern(targetUrl);
    if (!originPattern) {
      cookiePermRow.hidden = true;
      return false;
    }
    let allowed = false;
    try {
      allowed = await chrome.permissions.contains({
        permissions: ['cookies'],
        origins: [originPattern],
      });
    } catch {
      allowed = false;
    }
    cookiePermRow.hidden = false;
    if (allowed) {
      cookiePermNote.textContent = `Cookie access granted for ${originPattern}`;
      grantCookiesBtn.hidden = true;
    } else {
      cookiePermNote.textContent = 'Optional cookie permission needed to read browser cookies (including HttpOnly).';
      grantCookiesBtn.hidden = false;
    }
    return allowed;
  }

  async function collectBrowserHeadersForEntry(entry, targetUrl) {
    const rows = [];
    const cleanRef = S.stripUrlFragment(entry.referrer || '');
    if (cleanRef && S.isHttpUrl(cleanRef)) {
      rows.push({ name: 'Referer', value: cleanRef });
    }
    if (navigator.userAgent) {
      rows.push({ name: 'User-Agent', value: navigator.userAgent });
    }
    const allowed = await refreshCookiePermissionUI(targetUrl);
    if (allowed && S.isHttpUrl(targetUrl)) {
      try {
        const cookies = await chrome.cookies.getAll({ url: targetUrl });
        const cookieMap = new Map();
        for (const c of cookies || []) {
          if (c?.name) {
            cookieMap.set(`${c.name}\0${c.domain || ''}\0${c.path || ''}`, `${c.name}=${c.value}`);
          }
        }
        const topLevelSite = S.getTopLevelSite(entry.referrer || '');
        if (topLevelSite && topLevelSite !== new URL(targetUrl).origin) {
          try {
            const partitioned = await chrome.cookies.getAll({
              url: targetUrl,
              partitionKey: { topLevelSite },
            });
            for (const c of partitioned || []) {
              if (c?.name) {
                cookieMap.set(`${c.name}\0${c.domain || ''}\0${c.path || ''}`, `${c.name}=${c.value}`);
              }
            }
          } catch {
            // Older browser versions ignore or reject partitionKey
          }
        }
        const cookieStr = Array.from(cookieMap.values()).join('; ');
        if (cookieStr) {
          rows.push({ name: 'Cookie', value: cookieStr });
        }
      } catch {
        // Ignore cookie read failures
      }
    }
    return rows;
  }

  function renderBrowserState(state) {
    if (state === 'complete') {
      browserStatePill.textContent = 'Finished in Firefox';
      browserStatePill.className = 'state-pill done';
    } else if (state === 'interrupted') {
      browserStatePill.textContent = 'Interrupted in Firefox';
      browserStatePill.className = 'state-pill err';
    } else {
      browserStatePill.textContent = 'Held by Gateway';
      browserStatePill.className = 'state-pill paused';
    }
  }

  function renderDuplicateBanner(dupInfo) {
    if (!dupInfo?.duplicate) {
      duplicateBanner.hidden = true;
      duplicateText.textContent = '';
      return;
    }
    const source = dupInfo.source === 'history' ? 'history' : 'the queue';
    duplicateText.textContent = `Already in ${source}: ${dupInfo.name || urlInput.value.trim()}`;
    duplicateBanner.hidden = false;
  }

  async function runDuplicateCheck(promptId, uri) {
    if (!gatewayUrl || !apiToken || !S.isDownloadableUri(uri)) return;
    try {
      const res = await fetch(
        `${gatewayUrl}/api/downloads/check-duplicate?uri=${encodeURIComponent(uri)}`,
        { headers: authHeaders() }
      );
      if (!res.ok) return;
      const dup = await res.json();
      const draft = drafts.get(promptId);
      if (draft) draft.duplicateInfo = dup?.duplicate ? dup : null;
      if (promptId === activePromptId) renderDuplicateBanner(dup?.duplicate ? dup : null);
    } catch {
      // Non-blocking
    }
  }

  function updateQueueBar() {
    const total = promptOrder.length;
    if (total <= 1) {
      queueBar.hidden = true;
      return;
    }
    const idx = Math.max(0, promptOrder.indexOf(activePromptId));
    queuePosLabel.textContent = `${idx + 1} of ${total}`;
    queuePrevBtn.disabled = idx <= 0;
    queueNextBtn.disabled = idx >= total - 1;
    queueBar.hidden = false;
  }

  async function renderActivePrompt() {
    const entry = getActiveEntry();
    if (!entry) {
      window.close();
      return;
    }
    if (!drafts.has(entry.id)) {
      drafts.set(entry.id, createEmptyDraft(entry));
    }
    const draft = drafts.get(entry.id);

    metaHost.textContent = entry.host || 'download';
    metaSize.textContent = entry.totalBytes > 0 ? S.formatBytes(entry.totalBytes) : 'Unknown size';
    if (entry.mime) {
      metaMime.textContent = entry.mime;
      metaMime.hidden = false;
    } else {
      metaMime.hidden = true;
    }
    renderBrowserState(entry.browserState);

    urlInput.value = draft.url;
    outInput.value = draft.out;
    populateDirSelect(draft.dir);

    scheduleToggle.checked = Boolean(draft.scheduleEnabled);
    schedulePanel.hidden = !scheduleToggle.checked;
    scheduleAtInput.value = draft.scheduleAt || '';
    if (scheduleToggle.checked) refreshScheduleMin();
    updateSubmitLabel();

    forwardToggle.checked = Boolean(draft.forwardEnabled);
    if (draft.forwardEnabled && !draft.headersLoaded) {
      draft.headersLoaded = true;
      draft.headerRows = await collectBrowserHeadersForEntry(entry, draft.url);
    } else {
      await refreshCookiePermissionUI(draft.url);
    }
    renderHeaderRows();

    splitInput.value = draft.split;
    connInput.value = draft.maxConn;
    speedInput.value = draft.maxDownloadLimit;
    checksumInput.value = draft.checksum;

    renderDuplicateBanner(draft.duplicateInfo);
    showMessage('', '');
    updateQueueBar();
    updateBadges();
    updateScheduleExpiryNote();
    scheduleWindowFit();

    if (draft.duplicateInfo === null) {
      runDuplicateCheck(entry.id, draft.url).catch(() => {});
    }
  }

  async function loadPendingState({ pickFirstIfMissing = true } = {}) {
    const data = await chrome.storage.session.get(['pendingPrompts', 'promptOrder']);
    pendingPrompts = data.pendingPrompts && typeof data.pendingPrompts === 'object' ? data.pendingPrompts : {};
    const rawOrder = Array.isArray(data.promptOrder) ? data.promptOrder : [];
    promptOrder = rawOrder.filter((id) => Boolean(pendingPrompts[id]));
    for (const id of Object.keys(pendingPrompts)) {
      if (!promptOrder.includes(id)) promptOrder.push(id);
    }
    // Prune drafts for resolved prompts.
    for (const id of Array.from(drafts.keys())) {
      if (!pendingPrompts[id]) drafts.delete(id);
    }
    if (promptOrder.length === 0) {
      window.close();
      return;
    }
    if (!activePromptId || !pendingPrompts[activePromptId]) {
      activePromptId = pickFirstIfMissing ? promptOrder[0] : '';
      await renderActivePrompt();
    } else {
      renderBrowserState(pendingPrompts[activePromptId].browserState);
      updateQueueBar();
    }
  }

  async function checkAuthAndDirs(notify = false) {
    if (!gatewayUrl || !apiToken || !S.isHttpUrl(gatewayUrl)) {
      setConnPill('Setup needed', 'err');
      showMessage('Configure Gateway URL and API token in Extension Settings.', 'error');
      submitBtn.disabled = true;
      return;
    }
    try {
      const meRes = await fetch(`${gatewayUrl}/api/auth/me`, { headers: authHeaders() });
      if (!meRes.ok) {
        setConnPill(`HTTP ${meRes.status}`, 'err');
        showMessage('API token rejected or expired. Update it in Extension Settings.', 'error');
        submitBtn.disabled = true;
        return;
      }
      setConnPill('Connected', 'ok');
      submitBtn.disabled = false;

      const dirsRes = await fetch(`${gatewayUrl}/api/files/dirs`, { headers: authHeaders() });
      if (dirsRes.ok) {
        const groups = await dirsRes.json();
        const list = [];
        if (Array.isArray(groups)) {
          for (const group of groups) {
            if (!group?.root) continue;
            const root = String(group.root).replace(/\/+$/, '');
            const rootName = root.split('/').filter(Boolean).pop() || root;
            list.push({ value: root, label: `${rootName} (${root})` });
            if (Array.isArray(group.dirs)) {
              for (const sub of group.dirs) {
                list.push({ value: `${root}/${sub}`, label: `${rootName}/${sub}` });
              }
            }
          }
        }
        availableDirs = list;
        populateDirSelect(getActiveDraft()?.dir || defaultDir);
        if (notify) showMessage('Folder list updated.', 'success');
      }
    } catch {
      setConnPill('Offline', 'err');
      showMessage('Cannot reach Download Gateway server. You can retry or Keep in Browser.', 'error');
      submitBtn.disabled = false;
    }
  }

  async function parseApiError(res) {
    const errData = await res.json().catch(() => ({}));
    if (typeof errData?.detail === 'string' && errData.detail) return errData.detail;
    if (Array.isArray(errData?.detail) && errData.detail.length > 0) {
      return errData.detail.map((d) => String(d?.msg || d)).join('; ');
    }
    return `HTTP ${res.status}`;
  }

  async function resolveAndAdvance(promptId, action, info = {}) {
    await chrome.runtime.sendMessage({
      type: 'PROMPT_RESOLVE',
      promptId,
      action,
      info,
    });
    drafts.delete(promptId);
    delete pendingPrompts[promptId];
    promptOrder = promptOrder.filter((id) => id !== promptId);
    if (promptOrder.length === 0) {
      window.close();
      return;
    }
    activePromptId = promptOrder[0];
    await renderActivePrompt();
  }

  async function submitActive(forceDuplicate = false) {
    if (busy) return;
    const entry = getActiveEntry();
    const draft = getActiveDraft();
    if (!entry || !draft) return;

    syncDraftFromDom();
    const uri = draft.url.trim();
    if (!S.isDownloadableUri(uri)) {
      showMessage('Enter a valid http://, https://, ftp://, or magnet: URL.', 'error');
      return;
    }

    const isScheduled = Boolean(scheduleToggle.checked);
    let scheduleIso = '';
    if (isScheduled) {
      if (!scheduleAtInput.value) {
        showMessage('Choose a schedule date and time.', 'error');
        return;
      }
      const dt = new Date(scheduleAtInput.value);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        showMessage('Schedule time must be in the future.', 'error');
        return;
      }
      scheduleIso = dt.toISOString();
    }

    const rawHeaders = (draft.headerRows || [])
      .filter((r) => r.name.trim() || r.value.trim())
      .map((r) => `${r.name.trim()}: ${r.value.trim()}`);

    const built = S.buildDownloadRequestOptions({
      dir: draft.dir,
      out: draft.out,
      rawHeaders,
      split: draft.split,
      maxConn: draft.maxConn,
      maxDownloadLimit: draft.maxDownloadLimit,
      checksum: draft.checksum,
    });
    if (!built.ok) {
      showMessage(built.error, 'error');
      return;
    }

    busy = true;
    submitBtn.disabled = true;
    keepBtn.disabled = true;
    submitBtnLabel.textContent = isScheduled ? 'Scheduling…' : 'Sending…';
    showMessage('', '');

    try {
      const endpoint = isScheduled
        ? '/api/schedules'
        : `/api/downloads${forceDuplicate ? '' : '?reject_duplicates=true'}`;
      const body = isScheduled
        ? { uris: [uri], schedule_at: scheduleIso }
        : { uris: [uri] };
      if (Object.keys(built.options).length > 0) {
        body.options = built.options;
      }

      const res = await fetch(`${gatewayUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(body),
      });

      if (!isScheduled && res.status === 409) {
        const msg = await parseApiError(res);
        draft.duplicateInfo = { duplicate: true, source: 'queue', name: msg };
        renderDuplicateBanner(draft.duplicateInfo);
        showMessage('Already in Gateway queue — click Queue anyway or Discard duplicate.', 'warn');
        return;
      }

      if (!res.ok) {
        showMessage(`Gateway rejected download: ${await parseApiError(res)}`, 'error');
        return;
      }

      await resolveAndAdvance(entry.id, isScheduled ? 'scheduled' : 'sent', {
        filename: built.options.out || entry.filename,
        dir: built.options.dir || '',
        host: entry.host,
      });
    } catch (err) {
      showMessage(`Network error: ${err.message}. Download is still held here — retry or click Keep in Browser.`, 'error');
    } finally {
      busy = false;
      submitBtn.disabled = false;
      keepBtn.disabled = false;
      updateSubmitLabel();
    }
  }

  // Event listeners
  queuePrevBtn.addEventListener('click', () => {
    syncDraftFromDom();
    const idx = promptOrder.indexOf(activePromptId);
    if (idx > 0) {
      activePromptId = promptOrder[idx - 1];
      renderActivePrompt().catch(() => {});
    }
  });

  queueNextBtn.addEventListener('click', () => {
    syncDraftFromDom();
    const idx = promptOrder.indexOf(activePromptId);
    if (idx >= 0 && idx < promptOrder.length - 1) {
      activePromptId = promptOrder[idx + 1];
      renderActivePrompt().catch(() => {});
    }
  });

  refreshDirsBtn.addEventListener('click', () => checkAuthAndDirs(true));

  scheduleToggle.addEventListener('change', () => {
    schedulePanel.hidden = !scheduleToggle.checked;
    if (scheduleToggle.checked) refreshScheduleMin();
    updateScheduleExpiryNote();
    updateSubmitLabel();
    scheduleWindowFit();
  });

  schedulePresets.forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      let target;
      const preset = btn.dataset.preset;
      if (preset === '15m') target = new Date(now.getTime() + 15 * 60 * 1000);
      else if (preset === '1h') target = new Date(now.getTime() + 60 * 60 * 1000);
      else {
        target = new Date(now);
        target.setHours(2, 0, 0, 0);
        if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
      }
      refreshScheduleMin();
      scheduleAtInput.value = S.toLocalDatetimeInputValue(target);
      syncDraftFromDom();
      updateScheduleExpiryNote();
    });
  });

  urlInput.addEventListener('input', () => {
    syncDraftFromDom();
    updateScheduleExpiryNote();
    autoSizeUrlInput();
    scheduleWindowFit();
  });
  outInput.addEventListener('input', syncDraftFromDom);
  dirSelect.addEventListener('change', syncDraftFromDom);
  [splitInput, connInput, speedInput, checksumInput].forEach((el) => {
    el.addEventListener('input', () => {
      syncDraftFromDom();
      updateBadges();
    });
  });

  forwardToggle.addEventListener('change', async () => {
    const entry = getActiveEntry();
    const draft = getActiveDraft();
    if (!entry || !draft) return;
    draft.forwardEnabled = Boolean(forwardToggle.checked);
    if (draft.forwardEnabled) {
      draft.headersLoaded = true;
      draft.headerRows = await collectBrowserHeadersForEntry(entry, urlInput.value.trim() || entry.finalUrl);
    } else {
      draft.headersLoaded = false;
      draft.headerRows = [];
      cookiePermRow.hidden = true;
    }
    renderHeaderRows();
    updateBadges();
    updateScheduleExpiryNote();
  });

  toggleRevealBtn.addEventListener('click', () => {
    revealedValues = !revealedValues;
    toggleRevealBtn.textContent = revealedValues ? 'Hide values' : 'Show values';
    toggleRevealBtn.setAttribute('aria-pressed', String(revealedValues));
    renderHeaderRows();
  });

  // Synchronous permission request (no await before chrome.permissions.request).
  grantCookiesBtn.addEventListener('click', () => {
    const targetUrl = urlInput.value.trim() || getActiveEntry()?.finalUrl || '';
    const originPattern = S.toOriginPattern(targetUrl);
    const payload = originPattern
      ? { permissions: ['cookies'], origins: [originPattern] }
      : { permissions: ['cookies'] };
    chrome.permissions.request(payload)
      .then(async (granted) => {
        const entry = getActiveEntry();
        const draft = getActiveDraft();
        if (granted && entry && draft && forwardToggle.checked) {
          draft.headerRows = await collectBrowserHeadersForEntry(entry, targetUrl);
          renderHeaderRows();
          updateBadges();
          updateScheduleExpiryNote();
          showMessage('Cookie access granted and headers refreshed.', 'success');
        } else {
          await refreshCookiePermissionUI(targetUrl);
          showMessage('Cookie access denied — HttpOnly cookies will not be forwarded.', 'info');
        }
      })
      .catch((err) => {
        showMessage(`Could not request cookie access: ${err.message}`, 'error');
      });
  });

  addHeaderBtn.addEventListener('click', () => {
    const draft = getActiveDraft();
    if (!draft) return;
    draft.headerRows.push({ name: '', value: '' });
    renderHeaderRows();
    updateBadges();
  });

  reloadCookiesBtn.addEventListener('click', async () => {
    const entry = getActiveEntry();
    const draft = getActiveDraft();
    if (!entry || !draft) return;
    draft.forwardEnabled = true;
    forwardToggle.checked = true;
    draft.headersLoaded = true;
    draft.headerRows = await collectBrowserHeadersForEntry(entry, urlInput.value.trim() || entry.finalUrl);
    renderHeaderRows();
    updateBadges();
    updateScheduleExpiryNote();
  });

  toggleRawHeadersBtn.addEventListener('click', () => {
    rawHeadersPanel.hidden = !rawHeadersPanel.hidden;
    if (!rawHeadersPanel.hidden) rawHeadersInput.focus();
  });

  cancelRawHeadersBtn.addEventListener('click', () => {
    rawHeadersPanel.hidden = true;
    rawHeadersInput.value = '';
  });

  applyRawHeadersBtn.addEventListener('click', () => {
    const draft = getActiveDraft();
    if (!draft) return;
    const lines = rawHeadersInput.value.split(/\r?\n/);
    const parsed = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const idx = line.indexOf(':');
      if (idx <= 0) {
        showMessage(`Invalid header line (missing ":"): ${line.slice(0, 40)}`, 'error');
        return;
      }
      parsed.push({ name: line.slice(0, idx).trim(), value: line.slice(idx + 1).trim() });
    }
    draft.headerRows = parsed;
    rawHeadersPanel.hidden = true;
    rawHeadersInput.value = '';
    renderHeaderRows();
    updateBadges();
    updateScheduleExpiryNote();
  });

  submitBtn.addEventListener('click', () => submitActive(false));
  queueAnywayBtn.addEventListener('click', () => submitActive(true));
  markDupBtn.addEventListener('click', () => {
    const entry = getActiveEntry();
    if (entry && !busy) resolveAndAdvance(entry.id, 'dup', { filename: entry.filename, host: entry.host });
  });
  function keepEntry(entry) {
    syncDraftFromDom();
    const draft = getActiveDraft();
    const currentFilename = String(draft?.out ?? '').trim();
    const initialFilename = String(draft?.initialFilename ?? '').trim();
    const filenameEdited = Boolean(currentFilename !== initialFilename);
    return resolveAndAdvance(entry.id, 'keep', {
      url: draft?.url?.trim() || entry.finalUrl,
      filename: draft ? currentFilename : entry.filename,
      host: entry.host,
      filenameEdited,
    });
  }

  keepBtn.addEventListener('click', () => {
    const entry = getActiveEntry();
    if (entry && !busy) keepEntry(entry);
  });
  cancelDlBtn.addEventListener('click', () => {
    const entry = getActiveEntry();
    if (entry && !busy) resolveAndAdvance(entry.id, 'cancel', { filename: entry.filename, host: entry.host });
  });

  autoModeLinkBtn.addEventListener('click', async () => {
    if (!autoModeArmed) {
      autoModeArmed = true;
      autoModeLinkBtn.textContent = 'Click again to confirm';
      if (autoModeTimer) clearTimeout(autoModeTimer);
      autoModeTimer = setTimeout(() => {
        autoModeArmed = false;
        autoModeLinkBtn.textContent = 'Always auto-send';
      }, 4000);
      return;
    }
    if (autoModeTimer) clearTimeout(autoModeTimer);
    autoModeArmed = false;
    await chrome.storage.sync.set({ interceptPromptMode: 'auto' });
    autoModeLinkBtn.textContent = 'Switched to auto-send';
    autoModeLinkBtn.disabled = true;
    showMessage('Future captured downloads will be sent automatically. Change anytime in Settings.', 'info');
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitActive(false);
    } else if (e.key === 'Escape' && !busy) {
      const entry = getActiveEntry();
      if (entry) keepEntry(entry);
    }
  });

  if (chrome?.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'session' && (changes.pendingPrompts || changes.promptOrder)) {
        loadPendingState({ pickFirstIfMissing: true }).catch(() => {});
      }
    });
  }

  const headersDetailsEl = document.getElementById('headersDetails');
  const advancedDetailsEl = document.getElementById('advancedDetails');
  [headersDetailsEl, advancedDetailsEl].forEach((el) => {
    if (el) el.addEventListener('toggle', scheduleWindowFit);
  });

  if (typeof MutationObserver === 'function') {
    const mo = new MutationObserver(scheduleWindowFit);
    mo.observe(duplicateBanner, { attributes: true, attributeFilter: ['hidden'] });
    mo.observe(messageBanner, { attributes: true, attributeFilter: ['hidden', 'class'] });
  }

  await loadPendingState({ pickFirstIfMissing: true });
  await checkAuthAndDirs(false);
  scheduleWindowFit();
});
