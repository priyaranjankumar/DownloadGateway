if (typeof importScripts === 'function') importScripts('shared.js');

const S = globalThis.dgShared;

const ROOT_MENU_ID = 'send-to-gateway-root';
const DEFAULT_MENU_ID = 'send-to-gateway-default';
const DIR_MENU_PREFIX = 'send-to-gateway-dir:';
const MENU_CONTEXTS = ['page', 'selection', 'link', 'image', 'video', 'audio'];

const BADGE_POLL_ALARM = 'dg-badge-poll';
const BADGE_RESTORE_ALARM = 'dg-badge-restore';
const FEEDBACK_DURATION_MS = 5000;
const NUDGE_DURATION_MS = 5500;
const RECENT_EVENTS_TTL_MS = 10 * 60 * 1000;
const RECENT_EVENTS_MAX = 5;
const INTERCEPT_TIMEOUT_MS = 4000;
const BADGE_TIMEOUT_MS = 5000;
const SESSION_TTL_MS = 10 * 60 * 1000;
const SESSION_MAX_IDS = 200;

const DEFAULT_BADGE_SNAPSHOT = {
  text: '',
  color: '#61afef',
  textColor: '#11151d',
  title: 'Download Gateway',
};

// All MV3 event listeners must be registered synchronously at top level.
chrome.runtime.onInstalled.addListener((details) => {
  handleInstalled(details).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  handleStartup().catch(() => {});
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'sync') return;
  if (changes.gatewayUrl || changes.apiToken || changes.defaultDir) {
    rebuildContextMenus().catch(() => {});
  }
  if (changes.badgeMode || changes.badgePollMinutes || changes.gatewayUrl || changes.apiToken) {
    syncBadgeAlarm()
      .then(() => refreshBadge(true))
      .catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === BADGE_POLL_ALARM) {
    refreshBadge(false).catch(() => {});
  } else if (alarm?.name === BADGE_RESTORE_ALARM) {
    restoreBadgeIfExpired().catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.id !== chrome.runtime.id) return false;
  if (message?.type === 'BADGE_REFRESH') {
    (async () => {
      try {
        await refreshBadge(false);
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Badge refresh failed' });
      }
    })();
    return true;
  }
  if (message?.type === 'OPEN_GATEWAY_DOWNLOADS') {
    (async () => {
      await openGatewayDownloadsTab();
      sendResponse({ ok: true });
    })().catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === 'PROMPT_RESOLVE') {
    (async () => {
      const info = message.info && typeof message.info === 'object' ? { ...message.info } : {};
      if (message.filenameEdited !== undefined && info.filenameEdited === undefined) {
        info.filenameEdited = Boolean(message.filenameEdited);
      }
      const result = await resolveCapturePrompt(message.promptId, message.action, info);
      sendResponse(result);
    })().catch((err) => sendResponse({ ok: false, error: err?.message || 'Resolve failed' }));
    return true;
  }
  return false;
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  handleContextMenuClick(info, tab).catch(() => {});
});

chrome.downloads.onCreated.addListener((item) => {
  processInterception(item).catch(() => {});
});

chrome.downloads.onChanged.addListener((delta) => {
  if (delta?.state?.current === 'interrupted') {
    retryPendingErase(delta.id).catch(() => {});
  }
  if (delta?.state?.current === 'complete' || delta?.state?.current === 'interrupted') {
    updatePromptBrowserState(delta.id, delta.state.current).catch(() => {});
  }
  if (
    delta?.id !== undefined
    && (delta.filename?.current || delta.finalUrl?.current || Number(delta.totalBytes?.current) > 0)
  ) {
    retryInterceptionOnChanged(delta.id).catch(() => {});
  }
});

chrome.windows.onRemoved.addListener((windowId) => {
  handlePromptWindowRemoved(windowId).catch(() => {});
});

chrome.notifications.onClicked.addListener((notificationId) => {
  handleNotificationClick(notificationId).catch(() => {});
});

async function openGatewayDownloadsTab() {
  const config = await getConfig();
  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  if (cleanBase && S.isHttpUrl(cleanBase)) {
    try {
      await chrome.tabs.create({ url: `${cleanBase}/downloads` });
    } catch (err) {
      console.warn('Download Gateway tab open failed:', err);
    }
  }
}

async function handleNotificationClick(notificationId) {
  try {
    await chrome.notifications.clear(notificationId);
  } catch {
    // Ignore already-dismissed notification
  }
  await openGatewayDownloadsTab();
}

async function handleInstalled(details) {
  if (details?.reason === 'install' || details?.reason === 'update') {
    await ensureStorageDefaults();
  }
  await rebuildContextMenus();
  await syncBadgeAlarm();
  await refreshBadge(true);
}

async function handleStartup() {
  await rebuildContextMenus();
  await syncBadgeAlarm();
  await restoreBadgeIfExpired();
  await refreshBadge(false);
}

async function ensureStorageDefaults() {
  const existing = await chrome.storage.sync.get(S.SYNC_STORAGE_KEYS);
  const missing = {};
  for (const [key, value] of Object.entries(S.STORAGE_DEFAULTS)) {
    if (existing[key] === undefined) {
      missing[key] = value;
    }
  }
  if (Object.keys(missing).length > 0) {
    await chrome.storage.sync.set(missing);
  }
}

async function getConfig() {
  const stored = await chrome.storage.sync.get(S.SYNC_STORAGE_KEYS);
  return { ...S.STORAGE_DEFAULTS, ...stored };
}

let menuRebuildChain = Promise.resolve();

function rebuildContextMenus() {
  const next = menuRebuildChain.then(doRebuildContextMenus, doRebuildContextMenus);
  menuRebuildChain = next.catch(() => {});
  return next;
}

function createContextMenuItem(props) {
  return new Promise((resolve) => {
    try {
      chrome.contextMenus.create(props, () => {
        // Consume duplicate-ID or transient menu errors without rejecting.
        void chrome.runtime.lastError;
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

async function doRebuildContextMenus() {
  const config = await getConfig();
  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  const { apiToken, defaultDir } = config;

  let dirs = [];
  if (cleanBase && apiToken) {
    try {
      const hasPerm = await hasOriginPermission(cleanBase);
      if (hasPerm) {
        const res = await fetch(`${cleanBase}/api/files/dirs`, {
          headers: { Authorization: `Bearer ${apiToken}` },
          signal: AbortSignal.timeout(BADGE_TIMEOUT_MS),
        });
        if (res.ok) {
          const groups = await res.json();
          if (Array.isArray(groups)) {
            for (const group of groups) {
              if (!group?.root) continue;
              const root = String(group.root).replace(/\/+$/, '');
              dirs.push(root);
              if (Array.isArray(group.dirs)) {
                for (const sub of group.dirs.slice(0, 12)) {
                  dirs.push(`${root}/${sub}`);
                }
              }
            }
          }
        }
      }
    } catch {
      // Gateway may be offline when background script wakes
    }
  }

  dirs = Array.from(new Set(dirs)).slice(0, 15);

  try {
    await chrome.contextMenus.removeAll();
  } catch {
    // Ignore transient errors
  }

  await createContextMenuItem({
    id: ROOT_MENU_ID,
    title: 'Send to Download Gateway',
    contexts: MENU_CONTEXTS,
  });
  await createContextMenuItem({
    id: DEFAULT_MENU_ID,
    parentId: ROOT_MENU_ID,
    title: defaultDir ? `Default (${defaultDir})` : 'Default Folder',
    contexts: MENU_CONTEXTS,
  });
  for (const fullPath of dirs) {
    await createContextMenuItem({
      id: `${DIR_MENU_PREFIX}${fullPath}`,
      parentId: ROOT_MENU_ID,
      title: fullPath,
      contexts: MENU_CONTEXTS,
    });
  }
}

async function handleContextMenuClick(info, tab) {
  const menuId = String(info?.menuItemId || '');
  if (menuId !== DEFAULT_MENU_ID && !menuId.startsWith(DIR_MENU_PREFIX)) {
    return;
  }

  const config = await getConfig();
  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  const { apiToken, defaultDir, forwardHeaders, excludedDomains } = config;

  if (!cleanBase || !apiToken) {
    await showFeedback('!', '#f07178', 'Download Gateway: configure URL and token in Settings');
    return;
  }

  let targetUrl = info.linkUrl || info.srcUrl;

  if (!targetUrl && info.selectionText) {
    const trimmed = info.selectionText.trim();
    if (S.isDownloadableUri(trimmed)) {
      targetUrl = trimmed;
    }
  }

  if (!targetUrl) {
    if (tab?.id) {
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => navigator.clipboard.readText().catch(() => null),
        });
        const clipText = results?.[0]?.result;
        if (clipText && S.isDownloadableUri(clipText.trim())) {
          targetUrl = clipText.trim();
        }
      } catch {
        // Restricted pages (e.g. about:, chrome://, moz-extension://) disallow scripting
      }
    }
    if (!targetUrl && typeof navigator?.clipboard?.readText === 'function') {
      try {
        const bgClipText = await navigator.clipboard.readText();
        if (bgClipText && S.isDownloadableUri(bgClipText.trim())) {
          targetUrl = bgClipText.trim();
        }
      } catch {
        // Clipboard read may be unavailable or denied in background context
      }
    }
  }

  if (!targetUrl && info.pageUrl && isDirectFileUrl(info.pageUrl, excludedDomains)) {
    targetUrl = info.pageUrl;
  }

  if (!targetUrl || !S.isDownloadableUri(targetUrl)) {
    await showFeedback('!', '#ffb454', 'Download Gateway: no downloadable URL found');
    return;
  }

  const hasPerm = await hasOriginPermission(cleanBase);
  if (!hasPerm) {
    await showFeedback('!', '#ffb454', 'Download Gateway: grant host access in Settings');
    return;
  }

  const options = {};
  const chosenDir = menuId.startsWith(DIR_MENU_PREFIX)
    ? menuId.slice(DIR_MENU_PREFIX.length)
    : defaultDir;
  if (chosenDir) {
    options.dir = chosenDir;
  }

  if (forwardHeaders && !/^magnet:\?/i.test(targetUrl)) {
    const headers = await collectHeadersForUrl(targetUrl, info.pageUrl || tab?.url || '', tab?.id);
    if (headers.length > 0) {
      options.header = headers;
    }
  }

  const payload = { uris: [targetUrl] };
  if (Object.keys(options).length > 0) {
    payload.options = options;
  }

  const displayName = extractDisplayName(targetUrl);
  const targetHost = extractHost(targetUrl);
  const hasGatewayUrl = Boolean(cleanBase && S.isHttpUrl(cleanBase));

  try {
    const response = await fetch(`${cleanBase}/api/downloads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(BADGE_TIMEOUT_MS),
    });

    if (response.ok) {
      await emitOutcome(config, {
        badgeText: '✓',
        badgeColor: '#7fd962',
        status: 'ok',
        title: 'Sent to Download Gateway',
        filename: displayName,
        dir: chosenDir || '',
        host: targetHost,
        canOpen: hasGatewayUrl,
        tabId: tab?.id,
        notify: false,
      });
      refreshBadge(false).catch(() => {});
    } else if (response.status === 401 || response.status === 403) {
      await emitOutcome(config, {
        badgeText: '401',
        badgeColor: '#f07178',
        status: 'err',
        title: 'API token rejected or revoked',
        filename: displayName,
        host: targetHost,
        note: `HTTP ${response.status}`,
        canOpen: hasGatewayUrl,
        tabId: tab?.id,
        notify: false,
      });
    } else if (response.status === 507) {
      await emitOutcome(config, {
        badgeText: '507',
        badgeColor: '#f07178',
        status: 'err',
        title: 'Insufficient disk space on server',
        filename: displayName,
        host: targetHost,
        note: 'HTTP 507',
        canOpen: hasGatewayUrl,
        tabId: tab?.id,
        notify: false,
      });
    } else {
      await emitOutcome(config, {
        badgeText: '✗',
        badgeColor: '#f07178',
        status: 'err',
        title: `Failed to queue (HTTP ${response.status})`,
        filename: displayName,
        host: targetHost,
        canOpen: hasGatewayUrl,
        tabId: tab?.id,
        notify: false,
      });
    }
  } catch {
    await emitOutcome(config, {
      badgeText: '✗',
      badgeColor: '#f07178',
      status: 'err',
      title: 'Download Gateway unreachable',
      filename: displayName,
      host: targetHost,
      canOpen: hasGatewayUrl,
      tabId: tab?.id,
      notify: false,
    });
  }
}

async function processInterception(item) {
  // Never intercept downloads created by this extension.
  if (item.byExtensionId && item.byExtensionId === chrome.runtime.id) {
    return;
  }

  const targetUrl = item.finalUrl || item.url || '';
  if (!S.isInterceptableScheme(targetUrl)) {
    return;
  }

  const config = await getConfig();
  if (!config.interceptEnabled) {
    return;
  }

  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  const { apiToken, defaultDir, forwardHeaders } = config;
  if (!cleanBase || !apiToken) {
    await showFeedback('!', '#ffb454', 'Download Gateway: not configured — kept in browser');
    return;
  }

  // Loop prevention: do not intercept downloads served by the Gateway itself.
  let targetHost = '';
  try {
    const parsedTarget = new URL(targetUrl);
    targetHost = parsedTarget.hostname;
    if (parsedTarget.origin === new URL(cleanBase).origin) {
      return;
    }
  } catch {
    return;
  }

  // Site-scope check: exclusions always win; allowlist mode checks finalUrl, url, and referrer.
  const scopeDecision = S.isInterceptionAllowedForDownload(
    { finalUrl: item.finalUrl, url: item.url, referrer: item.referrer },
    config
  );
  if (!scopeDecision.allowed) {
    return;
  }

  const decision = S.shouldInterceptDownload(item, config);
  if (!decision.match) {
    return;
  }

  // Session-scoped dedupe against event-page replay or duplicate firing.
  const deduped = await claimInterceptedId(item.id);
  if (!deduped) {
    return;
  }

  const hasPerm = await hasOriginPermission(cleanBase);
  if (!hasPerm) {
    await showFeedback('!', '#ffb454', 'Download Gateway: grant host access in Settings — kept in browser');
    return;
  }

  if (config.interceptPromptMode === 'ask') {
    await openCapturePrompt(item, config, targetUrl, targetHost);
    return;
  }

  const options = {};
  if (defaultDir) {
    options.dir = defaultDir;
  }
  const safeOut = S.sanitizeFilename(item.filename || '');
  if (safeOut) {
    options.out = safeOut;
  }
  if (forwardHeaders) {
    const headers = await buildInterceptionHeaders(targetUrl, item.referrer || '');
    if (headers.length > 0) {
      options.header = headers;
    }
  }

  const payload = { uris: [targetUrl] };
  if (Object.keys(options).length > 0) {
    payload.options = options;
  }

  const displayName = safeOut || extractDisplayName(targetUrl);
  const sizeBytes = Number.isFinite(Number(item.totalBytes)) && Number(item.totalBytes) > 0
    ? Number(item.totalBytes)
    : 0;
  const hasGatewayUrl = Boolean(cleanBase && S.isHttpUrl(cleanBase));

  let response;
  try {
    response = await fetch(`${cleanBase}/api/downloads?reject_duplicates=true`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(INTERCEPT_TIMEOUT_MS),
    });
  } catch {
    await emitOutcome(config, {
      badgeText: '!',
      badgeColor: '#ffb454',
      status: 'warn',
      title: 'Kept in browser — Download Gateway unreachable',
      filename: displayName,
      sizeBytes,
      host: targetHost,
      canOpen: hasGatewayUrl,
      notify: true,
    });
    return;
  }

  if (response.ok) {
    await cancelAndEraseDownload(item.id);
    await emitOutcome(config, {
      badgeText: '✓',
      badgeColor: '#7fd962',
      status: 'ok',
      title: 'Sent to Download Gateway',
      filename: displayName,
      sizeBytes,
      dir: defaultDir || '',
      host: targetHost,
      canOpen: hasGatewayUrl,
      notify: true,
    });
    refreshBadge(false).catch(() => {});
    return;
  }

  if (response.status === 409) {
    await cancelAndEraseDownload(item.id);
    await emitOutcome(config, {
      badgeText: 'DUP',
      badgeColor: '#ffb454',
      status: 'dup',
      title: 'Already queued in Download Gateway',
      filename: displayName,
      sizeBytes,
      dir: defaultDir || '',
      host: targetHost,
      canOpen: hasGatewayUrl,
      notify: true,
    });
    return;
  }

  if (response.status === 401 || response.status === 403) {
    await emitOutcome(config, {
      badgeText: '401',
      badgeColor: '#f07178',
      status: 'err',
      title: 'Kept in browser — API token rejected',
      filename: displayName,
      sizeBytes,
      host: targetHost,
      note: `HTTP ${response.status}`,
      canOpen: hasGatewayUrl,
      notify: true,
    });
    return;
  }

  if (response.status === 507) {
    await emitOutcome(config, {
      badgeText: '507',
      badgeColor: '#f07178',
      status: 'err',
      title: 'Kept in browser — server disk full',
      filename: displayName,
      sizeBytes,
      host: targetHost,
      note: 'HTTP 507',
      canOpen: hasGatewayUrl,
      notify: true,
    });
    return;
  }

  await emitOutcome(config, {
    badgeText: '!',
    badgeColor: '#ffb454',
    status: 'warn',
    title: `Kept in browser — HTTP ${response.status}`,
    filename: displayName,
    sizeBytes,
    host: targetHost,
    canOpen: hasGatewayUrl,
    notify: true,
  });
}

async function cancelAndEraseDownload(downloadId) {
  try {
    await chrome.downloads.cancel(downloadId);
  } catch {
    // Download may already be interrupted
  }
  await setPendingErase(downloadId, true);
  try {
    const erased = await chrome.downloads.erase({ id: downloadId });
    if (Array.isArray(erased) && erased.includes(downloadId)) {
      await setPendingErase(downloadId, false);
    }
  } catch {
    // onChanged listener will retry once download transitions to 'interrupted'
  }
}

const inFlightInterceptIds = new Set();
let interceptedIdChain = Promise.resolve();

function withInterceptedIdLock(fn) {
  const next = interceptedIdChain.then(fn, fn);
  interceptedIdChain = next.catch(() => {});
  return next;
}

async function isDownloadIntercepted(downloadId) {
  const key = String(downloadId);
  if (inFlightInterceptIds.has(key)) return true;
  const now = Date.now();
  const { interceptedIds = {} } = await chrome.storage.session.get('interceptedIds');
  const entryTs = Number(interceptedIds?.[key] || 0);
  return entryTs > 0 && now - entryTs < SESSION_TTL_MS;
}

async function retryInterceptionOnChanged(downloadId) {
  if (await isDownloadIntercepted(downloadId)) return;
  const items = await chrome.downloads.search({ id: downloadId });
  const item = items?.[0];
  if (!item || item.state !== 'in_progress') return;
  await processInterception(item);
}

async function claimInterceptedId(downloadId) {
  const key = String(downloadId);
  if (inFlightInterceptIds.has(key)) return false;
  inFlightInterceptIds.add(key);

  try {
    return await withInterceptedIdLock(async () => {
      const now = Date.now();
      const { interceptedIds = {} } = await chrome.storage.session.get('interceptedIds');
      const next = pruneTimestampMap(interceptedIds, now);
      if (next[key]) return false;
      next[key] = now;
      await chrome.storage.session.set({ interceptedIds: next });
      return true;
    });
  } finally {
    inFlightInterceptIds.delete(key);
  }
}

async function setPendingErase(downloadId, add) {
  const key = String(downloadId);
  const now = Date.now();
  const { pendingErase = {} } = await chrome.storage.session.get('pendingErase');
  const next = pruneTimestampMap(pendingErase, now);
  if (add) {
    next[key] = now;
  } else {
    delete next[key];
  }
  await chrome.storage.session.set({ pendingErase: next });
}

async function retryPendingErase(downloadId) {
  const key = String(downloadId);
  const { pendingErase = {} } = await chrome.storage.session.get('pendingErase');
  if (!pendingErase[key]) return;
  try {
    await chrome.downloads.erase({ id: downloadId });
  } catch {
    // Ignore if already erased
  }
  await setPendingErase(downloadId, false);
}

// ---------------------------------------------------------------------------
// Interactive capture prompt queue ("Ask every time")
// ---------------------------------------------------------------------------

let promptQueueChain = Promise.resolve();

function withPromptLock(fn) {
  const next = promptQueueChain.then(fn, fn);
  promptQueueChain = next.catch(() => {});
  return next;
}

async function getPromptState() {
  const data = await chrome.storage.session.get(['pendingPrompts', 'promptOrder', 'promptWindowId']);
  return {
    pendingPrompts: data.pendingPrompts && typeof data.pendingPrompts === 'object' ? data.pendingPrompts : {},
    promptOrder: Array.isArray(data.promptOrder) ? data.promptOrder : [],
    promptWindowId: typeof data.promptWindowId === 'number' ? data.promptWindowId : null,
  };
}

async function savePromptState(state) {
  await chrome.storage.session.set({
    pendingPrompts: state.pendingPrompts,
    promptOrder: state.promptOrder,
    promptWindowId: state.promptWindowId,
  });
}

async function restartInBrowser(entry, info = {}) {
  const targetUrl = String(info.url || entry?.finalUrl || entry?.url || '').trim();
  if (!targetUrl || !S.isInterceptableScheme(targetUrl)) return;
  try {
    const opts = {
      url: targetUrl,
      conflictAction: 'uniquify',
      saveAs: false,
    };
    const shouldPassFilename = Boolean(entry?.hasExplicitFilename) || Boolean(info.filenameEdited);
    if (shouldPassFilename) {
      const rawFilename = info.filename !== undefined ? info.filename : entry?.filename;
      const safeName = S.sanitizeFilename(rawFilename || '');
      if (safeName) opts.filename = safeName;
    }
    const restartedId = await chrome.downloads.download(opts);
    if (typeof restartedId === 'number') {
      claimInterceptedId(restartedId).catch(() => {});
    }
  } catch (err) {
    console.warn('Download Gateway failed to restart download in browser:', err);
  }
}

async function openCapturePrompt(item, config, targetUrl, targetHost) {
  // Cancel & erase the browser download immediately when opening the capture prompt.
  await cancelAndEraseDownload(item.id);

  const promptId = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const safeOut = S.sanitizeFilename(item.filename || '');
  const hasExplicitFilename = Boolean(safeOut);
  const sizeBytes = Number.isFinite(Number(item.totalBytes)) && Number(item.totalBytes) > 0
    ? Number(item.totalBytes)
    : 0;
  const entry = {
    id: promptId,
    downloadId: item.id,
    url: item.url || targetUrl,
    finalUrl: targetUrl,
    referrer: item.referrer || '',
    filename: safeOut || extractDisplayName(targetUrl),
    hasExplicitFilename,
    totalBytes: sizeBytes,
    mime: item.mime || '',
    host: targetHost,
    createdAt: Date.now(),
    browserState: 'held',
  };

  let createdOrFocused = false;
  await withPromptLock(async () => {
    const state = await getPromptState();
    state.pendingPrompts[promptId] = entry;
    state.promptOrder = [...state.promptOrder.filter((id) => id !== promptId), promptId];

    let winExists = false;
    if (state.promptWindowId !== null) {
      try {
        await chrome.windows.get(state.promptWindowId);
        winExists = true;
      } catch {
        state.promptWindowId = null;
      }
    }

    await savePromptState(state);

    if (winExists) {
      try {
        await chrome.windows.update(state.promptWindowId, { focused: true });
        createdOrFocused = true;
        return;
      } catch {
        state.promptWindowId = null;
      }
    }

    try {
      const win = await chrome.windows.create({
        url: chrome.runtime.getURL('prompt.html'),
        type: 'popup',
        width: 560,
        height: 760,
        focused: true,
      });
      if (win?.id !== undefined) {
        state.promptWindowId = win.id;
        await savePromptState(state);
      }
      createdOrFocused = true;
    } catch (err) {
      console.warn('Download Gateway failed to open capture prompt:', err);
      delete state.pendingPrompts[promptId];
      state.promptOrder = state.promptOrder.filter((id) => id !== promptId);
      await savePromptState(state);
    }
  });

  if (!createdOrFocused) {
    // Safe fallback: never drop the download if popup creation fails.
    await restartInBrowser(entry);
    await emitOutcome(config, {
      badgeText: '!',
      badgeColor: '#ffb454',
      status: 'warn',
      title: 'Kept in browser — could not open prompt window',
      filename: entry.filename,
      sizeBytes: entry.totalBytes,
      host: entry.host,
      canOpen: Boolean(S.normalizeGatewayUrl(config.gatewayUrl)),
      notify: true,
    });
  }
}

async function resolveCapturePrompt(promptId, action, info = {}) {
  let entry = null;
  let remaining = 0;

  await withPromptLock(async () => {
    const state = await getPromptState();
    entry = state.pendingPrompts[promptId] || null;
    if (entry) {
      delete state.pendingPrompts[promptId];
    }
    state.promptOrder = state.promptOrder.filter((id) => id !== promptId && state.pendingPrompts[id]);
    remaining = state.promptOrder.length;
    await savePromptState(state);
  });

  if (!entry) {
    return { ok: true, remaining, missing: true };
  }

  const config = await getConfig();
  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  const hasGatewayUrl = Boolean(cleanBase && S.isHttpUrl(cleanBase));
  const filename = String(info.filename || entry.filename || 'download');
  const dir = String(info.dir || '');
  const host = String(info.host || entry.host || '');

  if (action === 'sent' || action === 'scheduled' || action === 'dup') {
    await emitOutcome(config, {
      badgeText: action === 'dup' ? 'DUP' : (action === 'scheduled' ? 'CLK' : '✓'),
      badgeColor: action === 'dup' ? '#ffb454' : '#7fd962',
      status: action === 'dup' ? 'dup' : 'ok',
      title: action === 'dup'
        ? 'Already queued in Download Gateway'
        : (action === 'scheduled' ? 'Scheduled in Download Gateway' : 'Sent to Download Gateway'),
      filename,
      sizeBytes: entry.totalBytes,
      dir,
      host,
      canOpen: hasGatewayUrl,
      notify: false,
    });
    refreshBadge(false).catch(() => {});
  } else if (action === 'cancel') {
    // Browser copy was already cancelled on capture.
  } else {
    // 'keep' (default safe action): restart in the browser using its native session (skipped by interceptor via byExtensionId).
    await restartInBrowser(entry, info);
  }

  return { ok: true, remaining };
}

async function handlePromptWindowRemoved(windowId) {
  let toRestart = [];
  await withPromptLock(async () => {
    const state = await getPromptState();
    if (state.promptWindowId !== windowId) return;
    state.promptWindowId = null;
    toRestart = Object.values(state.pendingPrompts).filter(Boolean);
    state.pendingPrompts = {};
    state.promptOrder = [];
    await savePromptState(state);
  });

  for (const entry of toRestart) {
    await restartInBrowser(entry);
  }
}

async function updatePromptBrowserState(downloadId, newState) {
  const { pendingErase = {} } = await chrome.storage.session.get('pendingErase');
  if (pendingErase[String(downloadId)]) return;

  await withPromptLock(async () => {
    const state = await getPromptState();
    let changed = false;
    for (const entry of Object.values(state.pendingPrompts)) {
      if (entry && entry.browserState !== 'held' && entry.downloadId === downloadId && entry.browserState !== newState) {
        entry.browserState = newState;
        changed = true;
      }
    }
    if (changed) {
      await savePromptState(state);
    }
  });
}

function pruneTimestampMap(mapObj, now) {
  const entries = Object.entries(mapObj || {}).filter(([, ts]) => now - Number(ts) < SESSION_TTL_MS);
  entries.sort((a, b) => Number(b[1]) - Number(a[1]));
  return Object.fromEntries(entries.slice(0, SESSION_MAX_IDS));
}

async function collectHeadersForUrl(targetUrl, referrerUrl, tabId) {
  const raw = [];
  const cleanRef = S.stripUrlFragment(referrerUrl);
  if (cleanRef && S.isHttpUrl(cleanRef)) {
    raw.push(`Referer: ${cleanRef}`);
  }
  if (navigator.userAgent) {
    raw.push(`User-Agent: ${navigator.userAgent}`);
  }

  if (S.isHttpUrl(targetUrl)) {
    const cookieHeader = await getCookiesHeader(targetUrl, referrerUrl);
    if (cookieHeader) {
      raw.push(`Cookie: ${cookieHeader}`);
    } else if (tabId && S.isHttpUrl(referrerUrl)) {
      // Fallback to document.cookie strictly for same-origin URLs only.
      try {
        if (new URL(targetUrl).origin === new URL(referrerUrl).origin) {
          const results = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => document.cookie,
          });
          const docCookie = results?.[0]?.result;
          if (docCookie) {
            raw.push(`Cookie: ${docCookie}`);
          }
        }
      } catch {
        // Ignore pages where scripting is disallowed
      }
    }
  }
  return S.buildSanitizedHeaders(raw);
}

async function buildInterceptionHeaders(targetUrl, referrerUrl) {
  const raw = [];
  const cleanRef = S.stripUrlFragment(referrerUrl);
  if (cleanRef && S.isHttpUrl(cleanRef)) {
    raw.push(`Referer: ${cleanRef}`);
  }
  if (navigator.userAgent) {
    raw.push(`User-Agent: ${navigator.userAgent}`);
  }
  if (S.isHttpUrl(targetUrl)) {
    const cookieHeader = await getCookiesHeader(targetUrl, referrerUrl);
    if (cookieHeader) {
      raw.push(`Cookie: ${cookieHeader}`);
    }
  }
  return S.buildSanitizedHeaders(raw);
}

async function getCookiesHeader(targetUrl, referrerUrl) {
  if (!S.isHttpUrl(targetUrl)) return '';
  const originPattern = S.toOriginPattern(targetUrl);
  if (!originPattern) return '';

  try {
    const allowed = await chrome.permissions.contains({
      permissions: ['cookies'],
      origins: [originPattern],
    });
    if (!allowed) return '';

    const cookies = await chrome.cookies.getAll({ url: targetUrl });
    const cookieMap = new Map();
    for (const c of cookies || []) {
      if (c?.name) cookieMap.set(`${c.name}\0${c.domain || ''}\0${c.path || ''}`, `${c.name}=${c.value}`);
    }

    // Attempt partitioned cookies (CHIPS / dFPI) when referrer origin differs.
    const topLevelSite = S.getTopLevelSite(referrerUrl);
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
        // Older browser versions ignore/reject partitionKey
      }
    }

    return Array.from(cookieMap.values()).join('; ');
  } catch {
    return '';
  }
}

async function hasOriginPermission(rawUrl) {
  const pattern = S.toOriginPattern(rawUrl);
  if (!pattern) return false;
  try {
    return await chrome.permissions.contains({ origins: [pattern] });
  } catch {
    return false;
  }
}

function isDirectFileUrl(url, excludedDomains) {
  if (!S.isInterceptableScheme(url)) return false;
  if (S.isExcludedUrl(url, excludedDomains)) return false;
  const ext = S.extractExtensionFromUrlOrMime('', url, '');
  return Boolean(ext && S.ARCHIVE_MEDIA_FILE_EXTS.has(ext));
}

async function syncBadgeAlarm() {
  const config = await getConfig();
  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  if (config.badgeMode === 'off' || !cleanBase || !config.apiToken) {
    await chrome.alarms.clear(BADGE_POLL_ALARM).catch(() => {});
    return;
  }
  const rawPeriod = Number(config.badgePollMinutes);
  const periodInMinutes = [0.5, 1, 5].includes(rawPeriod) ? rawPeriod : 1;
  await chrome.alarms.create(BADGE_POLL_ALARM, {
    periodInMinutes,
  });
}

async function refreshBadge(forceApply = false) {
  const config = await getConfig();
  const mode = ['off', 'active', 'vpn', 'auto'].includes(config.badgeMode)
    ? config.badgeMode
    : 'off';

  let snapshot = DEFAULT_BADGE_SNAPSHOT;

  if (mode === 'off') {
    await chrome.storage.session.set({ badgeSnapshot: snapshot, badgeFeedbackUntil: 0 });
    await chrome.alarms.clear(BADGE_RESTORE_ALARM).catch(() => {});
    await applyBadgeSnapshot(snapshot);
    return;
  }

  const cleanBase = S.normalizeGatewayUrl(config.gatewayUrl);
  if (!cleanBase || !config.apiToken) {
    snapshot = {
      text: '!',
      color: '#ffb454',
      textColor: '#11151d',
      title: 'Download Gateway: configure URL and token in Settings',
    };
  } else if (!(await hasOriginPermission(cleanBase))) {
    snapshot = {
      text: '!',
      color: '#ffb454',
      textColor: '#11151d',
      title: 'Download Gateway: grant host access in Settings',
    };
  } else {
    const includeVpn = mode !== 'active';
    try {
      const res = await fetch(
        `${cleanBase}/api/system/badge?include_vpn=${includeVpn}&include_killswitch=false`,
        {
          headers: { Authorization: `Bearer ${config.apiToken}` },
          signal: AbortSignal.timeout(BADGE_TIMEOUT_MS),
        }
      );
      if (res.status === 401 || res.status === 403) {
        snapshot = {
          text: '401',
          color: '#f07178',
          textColor: '#11151d',
          title: 'Download Gateway: API token rejected or revoked — open Settings',
        };
      } else if (!res.ok) {
        snapshot = {
          text: '×',
          color: '#8f9bb0',
          textColor: '#11151d',
          title: `Download Gateway: HTTP ${res.status}`,
        };
      } else {
        const data = await res.json();
        snapshot = S.getBadgeStateFromPayload(data, mode);
      }
    } catch {
      snapshot = {
        text: '×',
        color: '#8f9bb0',
        textColor: '#11151d',
        title: 'Download Gateway: server unreachable',
      };
    }
  }

  const { badgeFeedbackUntil = 0 } = await chrome.storage.session.get('badgeFeedbackUntil');
  await chrome.storage.session.set({ badgeSnapshot: snapshot });
  if (forceApply || Date.now() >= Number(badgeFeedbackUntil || 0)) {
    await applyBadgeSnapshot(snapshot);
  }
}

async function applyBadgeSnapshot(snapshot) {
  const s = snapshot || DEFAULT_BADGE_SNAPSHOT;
  try {
    await chrome.action.setBadgeText({ text: String(s.text || '') });
    await chrome.action.setBadgeBackgroundColor({ color: s.color || '#61afef' });
    if (typeof chrome.action.setBadgeTextColor === 'function') {
      try {
        await chrome.action.setBadgeTextColor({ color: s.textColor || '#11151d' });
      } catch {
        // Older browser versions lack setBadgeTextColor
      }
    }
    await chrome.action.setTitle({ title: s.title || 'Download Gateway' });
  } catch {
    // Action API unavailable during shutdown
  }
}

async function showFeedback(text, color, title) {
  const until = Date.now() + FEEDBACK_DURATION_MS;
  await chrome.storage.session.set({ badgeFeedbackUntil: until });
  await applyBadgeSnapshot({
    text,
    color,
    textColor: '#11151d',
    title,
  });

  // Fallback alarm guarantees restore even if the MV3 background suspends before setTimeout fires.
  try {
    await chrome.alarms.create(BADGE_RESTORE_ALARM, { delayInMinutes: 0.5 });
  } catch {
    // Ignore alarm error
  }

  setTimeout(() => {
    restoreBadgeIfExpired().catch(() => {});
  }, FEEDBACK_DURATION_MS + 50);
}

async function restoreBadgeIfExpired() {
  const { badgeFeedbackUntil = 0, badgeSnapshot } = await chrome.storage.session.get([
    'badgeFeedbackUntil',
    'badgeSnapshot',
  ]);
  if (!badgeFeedbackUntil || Date.now() < Number(badgeFeedbackUntil)) {
    return;
  }
  await chrome.storage.session.set({ badgeFeedbackUntil: 0 });
  await chrome.alarms.clear(BADGE_RESTORE_ALARM).catch(() => {});
  await applyBadgeSnapshot(badgeSnapshot || DEFAULT_BADGE_SNAPSHOT);
}

function extractDisplayName(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    if (parsed.protocol === 'magnet:') {
      return parsed.searchParams.get('dn') || 'magnet link';
    }
    const seg = decodeURIComponent(parsed.pathname || '').split('/').filter(Boolean).pop();
    if (seg) return seg;
  } catch {
    // Fallback below
  }
  return String(rawUrl || '').split(/[?#]/)[0].split('/').pop() || 'download';
}

function extractHost(rawUrl) {
  try {
    return new URL(String(rawUrl || '')).hostname || '';
  } catch {
    return '';
  }
}

async function emitOutcome(config, info) {
  const metaLine = S.formatEventMetaLine(info);
  const tooltipLines = [`${info.title}: ${info.filename || 'download'}`];
  if (metaLine) tooltipLines.push(metaLine);
  const event = {
    id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    status: info.status || 'ok',
    title: String(info.title || 'Download Gateway'),
    filename: String(info.filename || 'download'),
    sizeBytes: Number(info.sizeBytes) || 0,
    dir: String(info.dir || ''),
    host: String(info.host || ''),
    note: String(info.note || ''),
    metaLine,
    canOpen: Boolean(info.canOpen),
    timestamp: Date.now(),
  };

  await recordRecentEvent(event);
  await showFeedback(info.badgeText, info.badgeColor, tooltipLines.join('\n'));
  if (config?.inPageNudge !== false) {
    injectPageNudge(config, event, info.tabId).catch(() => {});
  }
  if (info.notify) {
    const notifyMsg = metaLine ? `${event.filename} · ${metaLine}` : event.filename;
    await maybeNotify(config, event.title, notifyMsg);
  }
}

async function recordRecentEvent(event) {
  try {
    const now = Date.now();
    const { recentEvents = [] } = await chrome.storage.session.get('recentEvents');
    const kept = (Array.isArray(recentEvents) ? recentEvents : [])
      .filter((e) => e?.id && now - Number(e.timestamp || 0) < RECENT_EVENTS_TTL_MS);
    const next = [event, ...kept].slice(0, RECENT_EVENTS_MAX);
    await chrome.storage.session.set({ recentEvents: next });
  } catch {
    // Ignore session storage errors
  }
}

async function injectPageNudge(config, event, explicitTabId) {
  try {
    let tab = null;
    if (explicitTabId) {
      tab = await chrome.tabs.get(explicitTabId).catch(() => null);
    }
    if (!tab) {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tab = tabs?.[0] || null;
    }
    if (!tab?.id || !tab.url || S.isRestrictedTabUrl(tab.url) || !S.isHttpUrl(tab.url)) {
      return;
    }
    if (!(await hasOriginPermission(tab.url))) {
      return;
    }

    const accentPalette = {
      indigo: '#61afef',
      emerald: '#7fd962',
      cyan: '#56b6c2',
      rose: '#f07178',
      amber: '#ffb454',
    };
    const accent = accentPalette[config?.accentColor] || accentPalette.indigo;
    const themeMode = ['system', 'dark', 'light'].includes(config?.themeMode)
      ? config.themeMode
      : 'system';

    await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: false },
      func: renderPageNudgeInTab,
      args: [event, { themeMode, accent, durationMs: NUDGE_DURATION_MS }],
    });
  } catch {
    // Page may be restricted, navigated away, or missing host access — badge + OS notify cover fallback.
  }
}

// Self-contained injected function: runs in extension isolated world inside active tab.
// Uses closed/open Shadow DOM + createElement/textContent exclusively (zero innerHTML).
function renderPageNudgeInTab(evt, opts) {
  if (!document?.documentElement) return;

  const HOST_ATTR = 'data-dg-nudge-root';
  const STACK_ID = 'dg-nudge-stack';
  const MAX_VISIBLE = 3;
  const durationMs = Math.max(2500, Number(opts?.durationMs) || 5500);
  const status = evt?.status === 'ok' ? 'ok' : evt?.status === 'dup' ? 'dup' : evt?.status === 'warn' ? 'warn' : 'err';
  const statusColor = status === 'ok' ? '#7fd962' : status === 'err' ? '#f07178' : '#ffb454';
  const accent = String(opts?.accent || '#61afef');
  const mode = opts?.themeMode === 'light'
    ? 'light'
    : opts?.themeMode === 'dark'
      ? 'dark'
      : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const isDark = mode === 'dark';

  let host = document.querySelector(`[${HOST_ATTR}="true"]`);
  if (!host) {
    host = document.createElement('div');
    host.setAttribute(HOST_ATTR, 'true');
    host.style.cssText = 'all:initial;position:fixed;top:10px;right:14px;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      #${STACK_ID} {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 8px;
        font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        pointer-events: none;
      }
      .dg-card {
        position: relative;
        width: min(330px, calc(100vw - 28px));
        box-sizing: border-box;
        border-radius: 12px;
        padding: 11px 12px 13px;
        pointer-events: auto;
        overflow: hidden;
        background: ${isDark ? 'rgba(21, 25, 34, 0.96)' : 'rgba(255, 255, 255, 0.98)'};
        color: ${isDark ? '#e6edf7' : '#161b26'};
        border: 1px solid ${isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(15, 23, 42, 0.14)'};
        box-shadow: ${isDark
          ? '0 14px 36px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(255, 255, 255, 0.04)'
          : '0 12px 30px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(15, 23, 42, 0.04)'};
        backdrop-filter: blur(12px);
        transform: translateY(-8px) scale(0.98);
        opacity: 0;
        transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 180ms ease;
      }
      .dg-card.show { transform: translateY(0) scale(1); opacity: 1; }
      .dg-card.hide { transform: translateY(-6px) scale(0.98); opacity: 0; }
      .dg-row {
        display: flex;
        align-items: flex-start;
        gap: 9px;
      }
      .dg-icon {
        width: 22px;
        height: 22px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        font-size: 12px;
        font-weight: 800;
        color: #11151d;
        margin-top: 1px;
      }
      .dg-body {
        flex: 1;
        min-width: 0;
      }
      .dg-title {
        font-size: 12.5px;
        font-weight: 700;
        line-height: 1.25;
        margin: 0;
      }
      .dg-file {
        font-size: 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        line-height: 1.35;
        margin: 3px 0 0;
        word-break: break-all;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        color: ${isDark ? '#cbd5e1' : '#334155'};
      }
      .dg-meta {
        font-size: 11px;
        line-height: 1.3;
        margin: 4px 0 0;
        color: ${isDark ? '#94a3b8' : '#64748b'};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .dg-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 8px;
      }
      .dg-open {
        border: 1px solid ${isDark ? 'rgba(148, 163, 184, 0.25)' : 'rgba(15, 23, 42, 0.16)'};
        background: ${isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.04)'};
        color: ${accent};
        font-size: 11px;
        font-weight: 700;
        padding: 4px 9px;
        border-radius: 7px;
        cursor: pointer;
      }
      .dg-open:hover {
        background: ${isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.08)'};
      }
      .dg-close {
        background: transparent;
        border: none;
        color: ${isDark ? '#94a3b8' : '#64748b'};
        width: 22px;
        height: 22px;
        border-radius: 6px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        font-size: 13px;
        line-height: 1;
        padding: 0;
      }
      .dg-close:hover {
        color: ${isDark ? '#f8fafc' : '#0f172a'};
        background: ${isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)'};
      }
      .dg-bar {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2.5px;
        transform-origin: left center;
      }
      @media (prefers-reduced-motion: reduce) {
        .dg-card { transition: none; transform: none; }
      }
    `;
    const stack = document.createElement('div');
    stack.id = STACK_ID;
    shadow.appendChild(style);
    shadow.appendChild(stack);
    document.documentElement.appendChild(host);
  }

  const stack = host.shadowRoot?.getElementById(STACK_ID);
  if (!stack) return;

  while (stack.children.length >= MAX_VISIBLE) {
    stack.lastElementChild?.remove();
  }

  const card = document.createElement('div');
  card.className = 'dg-card';
  card.setAttribute('role', 'status');
  card.setAttribute('aria-live', 'polite');

  const row = document.createElement('div');
  row.className = 'dg-row';

  const icon = document.createElement('span');
  icon.className = 'dg-icon';
  icon.style.background = statusColor;
  icon.textContent = status === 'ok' ? '✓' : status === 'dup' ? '≡' : '!';

  const body = document.createElement('div');
  body.className = 'dg-body';

  const titleEl = document.createElement('p');
  titleEl.className = 'dg-title';
  titleEl.textContent = String(evt?.title || 'Download Gateway');
  body.appendChild(titleEl);

  const fileEl = document.createElement('p');
  fileEl.className = 'dg-file';
  fileEl.textContent = String(evt?.filename || 'download');
  fileEl.title = String(evt?.filename || '');
  body.appendChild(fileEl);

  if (evt?.metaLine) {
    const metaEl = document.createElement('p');
    metaEl.className = 'dg-meta';
    metaEl.textContent = String(evt.metaLine);
    metaEl.title = String(evt.metaLine);
    body.appendChild(metaEl);
  }

  if (evt?.canOpen) {
    const actions = document.createElement('div');
    actions.className = 'dg-actions';
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'dg-open';
    openBtn.textContent = 'Open Downloads';
    openBtn.addEventListener('click', () => {
      try {
        chrome.runtime.sendMessage({ type: 'OPEN_GATEWAY_DOWNLOADS' }).catch(() => {});
      } catch {
        // Ignore if context invalidated
      }
      dismiss();
    });
    actions.appendChild(openBtn);
    body.appendChild(actions);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'dg-close';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.textContent = '×';

  row.appendChild(icon);
  row.appendChild(body);
  row.appendChild(closeBtn);
  card.appendChild(row);

  const bar = document.createElement('div');
  bar.className = 'dg-bar';
  bar.style.background = statusColor;
  bar.style.transform = 'scaleX(1)';
  card.appendChild(bar);

  stack.prepend(card);
  requestAnimationFrame(() => card.classList.add('show'));

  let dismissed = false;
  let remaining = durationMs;
  let startedAt = Date.now();
  let timerId = null;

  function dismiss() {
    if (dismissed) return;
    dismissed = true;
    if (timerId !== null) clearTimeout(timerId);
    card.classList.remove('show');
    card.classList.add('hide');
    setTimeout(() => {
      card.remove();
      if (stack.children.length === 0) {
        host.remove();
      }
    }, 190);
  }

  function startTimer() {
    startedAt = Date.now();
    bar.style.transition = `transform ${remaining}ms linear`;
    requestAnimationFrame(() => {
      bar.style.transform = 'scaleX(0)';
    });
    timerId = setTimeout(dismiss, remaining);
  }

  function pauseTimer() {
    if (dismissed || timerId === null) return;
    clearTimeout(timerId);
    timerId = null;
    remaining = Math.max(400, remaining - (Date.now() - startedAt));
    const ratio = Math.max(0, Math.min(1, remaining / durationMs));
    bar.style.transition = 'none';
    bar.style.transform = `scaleX(${ratio})`;
  }

  card.addEventListener('mouseenter', pauseTimer);
  card.addEventListener('mouseleave', () => {
    if (!dismissed && timerId === null) startTimer();
  });
  closeBtn.addEventListener('click', dismiss);

  startTimer();
}

async function maybeNotify(config, title, message) {
  if (config?.notifyOnIntercept === false) return;
  try {
    await chrome.notifications.create(`dg-${Date.now()}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: String(title || 'Download Gateway'),
      message: String(message || '').slice(0, 240),
    });
  } catch (err) {
    console.warn('Download Gateway notification failed:', err);
  }
}
