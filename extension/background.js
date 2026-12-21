const ROOT_MENU_ID = 'send-to-gateway-root';
const DEFAULT_MENU_ID = 'send-to-gateway-default';
const DIR_MENU_PREFIX = 'send-to-gateway-dir:';
const MENU_CONTEXTS = ['page', 'selection', 'link', 'image', 'video', 'audio'];

async function rebuildContextMenus() {
  const { gatewayUrl, apiToken, defaultDir } = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
  ]);
  const cleanBase = normalizeGatewayUrl(gatewayUrl);

  let dirs = [];
  if (cleanBase && apiToken) {
    try {
      const res = await fetch(`${cleanBase}/api/files/dirs`, {
        headers: { Authorization: `Bearer ${apiToken}` },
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
    } catch {
      // Gateway may be offline when service worker wakes
    }
  }

  dirs = Array.from(new Set(dirs)).slice(0, 15);

  await new Promise((resolve) => chrome.contextMenus.removeAll(resolve));
  chrome.contextMenus.create({
    id: ROOT_MENU_ID,
    title: 'Send to Download Gateway',
    contexts: MENU_CONTEXTS,
  });
  chrome.contextMenus.create({
    id: DEFAULT_MENU_ID,
    parentId: ROOT_MENU_ID,
    title: defaultDir ? `Default (${defaultDir})` : 'Default Folder',
    contexts: MENU_CONTEXTS,
  });
  for (const fullPath of dirs) {
    chrome.contextMenus.create({
      id: `${DIR_MENU_PREFIX}${fullPath}`,
      parentId: ROOT_MENU_ID,
      title: fullPath,
      contexts: MENU_CONTEXTS,
    });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  rebuildContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  rebuildContextMenus();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'sync' && (changes.gatewayUrl || changes.apiToken || changes.defaultDir)) {
    rebuildContextMenus();
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const menuId = String(info.menuItemId || '');
  if (menuId !== DEFAULT_MENU_ID && !menuId.startsWith(DIR_MENU_PREFIX)) {
    return;
  }

  const config = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
    'excludedDomains',
    'forwardHeaders',
  ]);
  const cleanBase = normalizeGatewayUrl(config.gatewayUrl);
  const { apiToken, defaultDir, forwardHeaders } = config;
  const excludedDomains = parseExcludedDomains(config.excludedDomains);

  if (!cleanBase || !apiToken) {
    await showFeedback(tab?.id, '!', '#f07178', 'Download Gateway: configure URL and token in Settings');
    return;
  }

  let targetUrl = info.linkUrl || info.srcUrl;

  if (!targetUrl && info.selectionText) {
    const trimmed = info.selectionText.trim();
    if (isValidUrl(trimmed)) {
      targetUrl = trimmed;
    }
  }

  if (!targetUrl && tab?.id) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => navigator.clipboard.readText().catch(() => null),
      });
      const clipText = results?.[0]?.result;
      if (clipText && isValidUrl(clipText.trim())) {
        targetUrl = clipText.trim();
      }
    } catch {
      // Restricted pages (e.g. chrome://) disallow scripting
    }
  }

  if (!targetUrl && info.pageUrl && isDirectFileUrl(info.pageUrl, excludedDomains)) {
    targetUrl = info.pageUrl;
  }

  if (!targetUrl) {
    await showFeedback(tab?.id, '!', '#ffb454', 'Download Gateway: no downloadable URL found');
    return;
  }

  const options = {};
  const chosenDir = menuId.startsWith(DIR_MENU_PREFIX)
    ? menuId.slice(DIR_MENU_PREFIX.length)
    : defaultDir;
  if (chosenDir) {
    options.dir = chosenDir;
  }

  if (forwardHeaders && tab?.id) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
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
      if (headers.length > 0) {
        options.header = headers;
      }
    } catch {
      // Skip header capture if page cannot be scripted
    }
  }

  const payload = { uris: [targetUrl] };
  if (Object.keys(options).length > 0) {
    payload.options = options;
  }

  try {
    const response = await fetch(`${cleanBase}/api/downloads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      await showFeedback(tab?.id, '✓', '#7fd962', 'Download Gateway: queued successfully');
    } else if (response.status === 401 || response.status === 403) {
      await showFeedback(tab?.id, '401', '#f07178', 'Download Gateway: token rejected or revoked');
    } else {
      await showFeedback(tab?.id, '✗', '#f07178', `Download Gateway: failed (HTTP ${response.status})`);
    }
  } catch {
    await showFeedback(tab?.id, '✗', '#f07178', 'Download Gateway: server unreachable');
  }
});

function normalizeGatewayUrl(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : '';
}

function parseExcludedDomains(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(/\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function isValidUrl(str) {
  if (!str) return false;
  return /^(https?:\/\/|ftp:\/\/|magnet:\?)/i.test(str.trim());
}

function isDirectFileUrl(url, excludedDomains) {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (excludedDomains.some((entry) => lower.includes(entry))) {
    return false;
  }
  const cleanUrl = lower.split(/[?#]/)[0];
  return /\.(zip|rar|7z|tar|gz|xz|bz2|iso|exe|dmg|deb|rpm|appimage|mkv|mp4|avi|mov|mp3|flac|pdf|epub)$/i.test(
    cleanUrl
  );
}

async function showFeedback(tabId, text, color, title) {
  if (!tabId) return;
  try {
    await chrome.action.setBadgeText({ text, tabId });
    await chrome.action.setBadgeBackgroundColor({ color, tabId });
    await chrome.action.setTitle({ title, tabId });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '', tabId }).catch(() => {});
      chrome.action.setTitle({ title: 'Download Gateway', tabId }).catch(() => {});
    }, 3000);
  } catch {
    // Tab may have been closed before request finished
  }
}
