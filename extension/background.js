const ROOT_MENU_ID = 'send-to-gateway-root';
const DEFAULT_MENU_ID = 'send-to-gateway-default';
const DIR_MENU_PREFIX = 'send-to-gateway-dir:';

async function rebuildContextMenus() {
  const { gatewayUrl, apiToken, defaultDir } = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
  ]);

  let dirs = [];
  if (gatewayUrl && apiToken) {
    try {
      const res = await fetch(`${gatewayUrl}/api/files/dirs`, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      if (res.ok) {
        const groups = await res.json();
        if (Array.isArray(groups)) {
          for (const group of groups) {
            if (!group || !group.root) continue;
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
      // Gateway may be offline when service worker wakes up
    }
  }

  dirs = Array.from(new Set(dirs)).slice(0, 15);

  chrome.contextMenus.removeAll(() => {
    const contexts = ['page', 'selection', 'link', 'image', 'video', 'audio'];
    chrome.contextMenus.create({
      id: ROOT_MENU_ID,
      title: 'Send to Download Gateway',
      contexts,
    });
    chrome.contextMenus.create({
      id: DEFAULT_MENU_ID,
      parentId: ROOT_MENU_ID,
      title: defaultDir ? `Default (${defaultDir})` : 'Default Folder',
      contexts,
    });
    for (const fullPath of dirs) {
      chrome.contextMenus.create({
        id: `${DIR_MENU_PREFIX}${fullPath}`,
        parentId: ROOT_MENU_ID,
        title: fullPath,
        contexts,
      });
    }
  });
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
  const { gatewayUrl, apiToken, defaultDir, forwardHeaders } = config;
  const excludedDomains = parseExcludedDomains(config.excludedDomains);

  if (!gatewayUrl || !apiToken) {
    showBadge(tab?.id, '!', '#ef4444');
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
      // Ignore scripting restriction errors on chrome:// pages
    }
  }

  if (!targetUrl && info.pageUrl && isDirectFileUrl(info.pageUrl, excludedDomains)) {
    targetUrl = info.pageUrl;
  }

  if (!targetUrl) {
    showBadge(tab?.id, '!', '#ef4444');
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
      if (meta?.ua) {
        headers.push(`User-Agent: ${meta.ua}`);
      }
      if (meta?.cookie) {
        headers.push(`Cookie: ${meta.cookie}`);
      }
      if (headers.length > 0) {
        options.header = headers;
      }
    } catch {
      // Skip header forwarding when page cannot be inspected
    }
  }

  const payload = { uris: [targetUrl] };
  if (Object.keys(options).length > 0) {
    payload.options = options;
  }

  try {
    const response = await fetch(`${gatewayUrl}/api/downloads`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      showBadge(tab?.id, '✓', '#10b981');
    } else {
      showBadge(tab?.id, '✗', '#ef4444');
    }
  } catch {
    showBadge(tab?.id, '✗', '#ef4444');
  }
});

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

function showBadge(tabId, text, color) {
  if (!tabId) return;
  chrome.action.setBadgeText({ text, tabId });
  chrome.action.setBadgeBackgroundColor({ color, tabId });
  setTimeout(() => {
    chrome.action.setBadgeText({ text: '', tabId });
  }, 3000);
}
