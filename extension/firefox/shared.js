/* Shared pure helpers for Download Gateway extension (background script, popup, options) */

(() => {
  const DEFAULT_INTERCEPT_EXTENSIONS = [
    'zip', 'rar', '7z', 'tar', 'gz', 'xz', 'bz2', 'zst',
    'iso', 'img', 'exe', 'msi', 'dmg', 'pkg', 'deb', 'rpm', 'appimage',
    'mkv', 'mp4', 'avi', 'mov', 'webm', 'mp3', 'flac',
    'pdf', 'epub', 'torrent',
  ];

  const STORAGE_DEFAULTS = {
    gatewayUrl: '',
    apiToken: '',
    defaultDir: '',
    excludedDomains: '',
    autoSwitchActivity: true,
    forwardHeaders: false,
    themeMode: 'system',
    fontScale: 'normal',
    accentColor: 'indigo',
    interceptEnabled: false,
    interceptPromptMode: 'auto',
    interceptAllSites: true,
    allowedDomains: '',
    interceptMinSizeMb: 0,
    interceptExtensions: DEFAULT_INTERCEPT_EXTENSIONS.join(', '),
    interceptUnknownSize: true,
    inPageNudge: true,
    notifyOnIntercept: true,
    badgeMode: 'off',
    badgePollMinutes: 1,
  };

  const SYNC_STORAGE_KEYS = Object.keys(STORAGE_DEFAULTS);

  const FORBIDDEN_HEADERS = new Set([
    'host',
    'content-length',
    'transfer-encoding',
    'connection',
    'keep-alive',
    'te',
    'trailer',
    'upgrade',
    'expect',
  ]);

  const SENSITIVE_HEADERS = new Set([
    'authorization',
    'cookie',
    'proxy-authorization',
    'x-api-key',
  ]);

  const MAX_HEADERS = 20;
  const MAX_HEADER_CHARS = 4096;
  const MAX_TOTAL_HEADER_BYTES = 16384;
  const MAX_OUT_UTF8_BYTES = 255;

  const CHECKSUM_LENGTHS = {
    adler32: 8,
    md5: 32,
    'sha-1': 40,
    'sha-224': 56,
    'sha-256': 64,
    'sha-384': 96,
    'sha-512': 128,
  };

  const SPLIT_MIN = 1;
  const SPLIT_MAX = 64;
  const MAX_CONN_MIN = 1;
  const MAX_CONN_MAX = 16;

  const TORRENT_SOFT_WARN_BYTES = 5 * 1024 * 1024;
  const TORRENT_HARD_CAP_BYTES = 10 * 1024 * 1024;

  const BATCH_CHUNK_SIZE = 100;
  const MAX_SCAN_ITEMS = 500;
  const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  const CTL_RE = /[\x00-\x1f\x7f]/;
  const CTL_GLOBAL_RE = /[\x00-\x1f\x7f]+/g;
  const COUNTRY_CODE_RE = /^[A-Z]{2,3}$/;
  const HEX_RE = /^[0-9a-f]+$/;
  const ARCHIVE_MEDIA_FILE_EXTS = new Set(DEFAULT_INTERCEPT_EXTENSIONS);

  const MIME_EXTENSION_MAP = {
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
    'application/x-rar-compressed': 'rar',
    'application/vnd.rar': 'rar',
    'application/x-7z-compressed': '7z',
    'application/x-tar': 'tar',
    'application/gzip': 'gz',
    'application/x-gzip': 'gz',
    'application/x-xz': 'xz',
    'application/x-bzip2': 'bz2',
    'application/zstd': 'zst',
    'application/x-iso9660-image': 'iso',
    'application/x-cd-image': 'iso',
    'application/x-apple-diskimage': 'dmg',
    'application/x-msdownload': 'exe',
    'application/vnd.microsoft.portable-executable': 'exe',
    'application/x-msi': 'msi',
    'application/vnd.debian.binary-package': 'deb',
    'application/x-rpm': 'rpm',
    'application/x-bittorrent': 'torrent',
    'application/pdf': 'pdf',
    'application/epub+zip': 'epub',
    'video/x-matroska': 'mkv',
    'video/mp4': 'mp4',
    'video/x-msvideo': 'avi',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'audio/mpeg': 'mp3',
    'audio/flac': 'flac',
  };

  function utf8ByteLength(str) {
    return new TextEncoder().encode(String(str || '')).length;
  }

  function normalizeGatewayUrl(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return trimmed;
    } catch {
      return '';
    }
  }

  function isHttpUrl(raw) {
    try {
      const parsed = new URL(String(raw || '').trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function isLoopbackHttpUrl(raw) {
    try {
      const parsed = new URL(String(raw || '').trim());
      if (parsed.protocol === 'https:') return true;
      if (parsed.protocol !== 'http:') return false;
      const host = parsed.hostname.toLowerCase();
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
    } catch {
      return false;
    }
  }

  function isInterceptableScheme(raw) {
    try {
      const parsed = new URL(String(raw || '').trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'ftp:';
    } catch {
      return false;
    }
  }

  function isDownloadableUri(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return false;
    if (/^magnet:\?/i.test(trimmed)) return !/\s/.test(trimmed) && !CTL_RE.test(trimmed);
    return isInterceptableScheme(trimmed) && !/\s/.test(trimmed) && !CTL_RE.test(trimmed);
  }

  function toOriginPattern(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || '').trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      // Extension match patterns omit port numbers; hostname/* covers all ports on that host.
      return `${parsed.protocol}//${parsed.hostname}/*`;
    } catch {
      return '';
    }
  }

  function stripUrlFragment(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || '').trim());
      parsed.hash = '';
      return parsed.href;
    } catch {
      return '';
    }
  }

  function getTopLevelSite(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || '').trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return parsed.origin;
    } catch {
      return '';
    }
  }

  function parseLines(raw) {
    if (Array.isArray(raw)) {
      return raw.map((s) => String(s || '').trim()).filter(Boolean);
    }
    if (!raw || typeof raw !== 'string') return [];
    return raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }

  function parseExtensionsList(raw) {
    const items = Array.isArray(raw)
      ? raw
      : String(raw || '').split(/[\s,;]+/);
    const out = [];
    const seen = new Set();
    for (const entry of items) {
      const ext = String(entry || '').trim().toLowerCase().replace(/^\.+/, '');
      if (!ext || !/^[a-z0-9]+$/.test(ext)) continue;
      if (!seen.has(ext)) {
        seen.add(ext);
        out.push(ext);
      }
    }
    return out;
  }

  function hasEffectiveDomainRules(rawOrList) {
    return parseLines(rawOrList).some((line) => line && !line.startsWith('#'));
  }

  function matchesDomainList(rawUrl, rulesRawOrList) {
    if (!rawUrl) return false;
    let target;
    try {
      target = new URL(String(rawUrl).trim());
    } catch {
      return false;
    }
    const targetHost = target.hostname.toLowerCase();
    const targetPort = target.port;
    const targetPath = target.pathname || '/';
    if (!targetHost) return false;

    const rules = parseLines(rulesRawOrList);
    for (const rawRule of rules) {
      const line = rawRule.trim();
      if (!line || line.startsWith('#')) continue;

      let rule = line.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
      if (rule.startsWith('*.')) rule = rule.slice(2);
      const slashIdx = rule.indexOf('/');
      const rawHostPort = slashIdx >= 0 ? rule.slice(0, slashIdx) : rule;
      const rulePath = slashIdx >= 0 ? rule.slice(slashIdx).split(/[?#]/)[0] : '';
      const cleanHostPort = rawHostPort.split(/[?#]/)[0].trim();
      if (!cleanHostPort) continue;

      let parsedRule;
      try {
        // Normalize IDN to ASCII punycode and validate host/port per rule without breaking other rules.
        parsedRule = new URL(`https://${cleanHostPort}`);
      } catch {
        continue;
      }

      const ruleHost = parsedRule.hostname.toLowerCase();
      const rulePort = parsedRule.port;
      if (!ruleHost) continue;

      const hostMatches = targetHost === ruleHost || targetHost.endsWith(`.${ruleHost}`);
      if (!hostMatches) continue;
      if (rulePort && targetPort !== rulePort) continue;
      if (rulePath && rulePath !== '/' && !targetPath.startsWith(rulePath)) continue;
      return true;
    }
    return false;
  }

  function isExcludedUrl(rawUrl, excludedRawOrList) {
    return matchesDomainList(rawUrl, excludedRawOrList);
  }

  function isAllowedUrl(rawUrl, allowedRawOrList) {
    return matchesDomainList(rawUrl, allowedRawOrList);
  }

  function isInterceptionAllowedForDownload(candidate, config) {
    const urls = [candidate?.finalUrl, candidate?.url, candidate?.referrer].filter(Boolean);
    const excluded = config?.excludedDomains || '';
    if (urls.some((u) => isExcludedUrl(u, excluded))) {
      return { allowed: false, reason: 'excluded' };
    }
    if (config?.interceptAllSites === true) {
      return { allowed: true, reason: 'all_sites' };
    }
    const allowed = config?.allowedDomains || '';
    if (hasEffectiveDomainRules(allowed) && urls.some((u) => isAllowedUrl(u, allowed))) {
      return { allowed: true, reason: 'allowlist' };
    }
    return { allowed: false, reason: 'not_allowed' };
  }

  function sanitizeHeaderValue(value) {
    return String(value || '').replace(CTL_GLOBAL_RE, ' ').trim();
  }

  function buildSanitizedHeaders(rawHeaders) {
    if (!Array.isArray(rawHeaders)) return [];
    const byName = new Map();
    const order = [];
    for (const raw of rawHeaders) {
      const line = String(raw || '').replace(/[\r\n\x00]+/g, '').trim();
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const name = line.slice(0, colonIdx).trim();
      const rawValue = line.slice(colonIdx + 1);
      // Reject HTAB (0x09) and remaining CTL chars to match backend/frontend _has_ctl validation.
      if (CTL_RE.test(rawValue)) continue;
      const value = rawValue.trim();
      if (!name || !HEADER_NAME_RE.test(name)) continue;
      const lower = name.toLowerCase();
      if (FORBIDDEN_HEADERS.has(lower)) continue;
      const formatted = `${name}: ${value}`;
      if (formatted.length > MAX_HEADER_CHARS) continue;
      if (!byName.has(lower)) {
        order.push(lower);
      }
      byName.set(lower, formatted);
    }

    const result = [];
    let totalBytes = 0;
    for (const key of order) {
      if (result.length >= MAX_HEADERS) break;
      const entry = byName.get(key);
      const entryBytes = utf8ByteLength(entry);
      if (totalBytes + entryBytes > MAX_TOTAL_HEADER_BYTES) continue;
      result.push(entry);
      totalBytes += entryBytes;
    }
    return result;
  }

  function redactHeaderListForDisplay(rawHeaders) {
    if (!Array.isArray(rawHeaders)) return [];
    return rawHeaders.map((line) => {
      const idx = String(line || '').indexOf(':');
      if (idx <= 0) return String(line || '');
      const name = line.slice(0, idx).trim();
      if (SENSITIVE_HEADERS.has(name.toLowerCase())) {
        return `${name}: [REDACTED]`;
      }
      return line;
    });
  }

  function validateOutFilename(rawName) {
    const name = String(rawName ?? '');
    if (!name) return { ok: false, error: 'Filename is empty' };
    if (name === '.' || name === '..') return { ok: false, error: 'Filename cannot be . or ..' };
    if (name.includes('/') || name.includes('\\')) return { ok: false, error: 'Filename cannot contain path separators' };
    if (CTL_RE.test(name)) return { ok: false, error: 'Filename cannot contain control characters' };
    if (name.startsWith(' ') || name.endsWith(' ') || name.startsWith('.') || name.endsWith('.')) {
      return { ok: false, error: 'Filename cannot start or end with spaces or dots' };
    }
    if (utf8ByteLength(name) > MAX_OUT_UTF8_BYTES) {
      return { ok: false, error: 'Filename exceeds 255 UTF-8 bytes' };
    }
    return { ok: true };
  }

  function sanitizeFilename(rawPathOrName) {
    const raw = String(rawPathOrName || '');
    if (!raw) return '';
    const segments = raw.split(/[\\/]/);
    const base = segments[segments.length - 1] || '';
    if (!base || !validateOutFilename(base).ok) return '';
    return base;
  }

  const SPEED_LIMIT_RE = /^(?:0|[1-9][0-9]*[KMkm]?)$/;

  function validateSpeedLimit(raw) {
    const val = String(raw ?? '').trim();
    if (!val) return { ok: true, normalized: '' };
    if (!SPEED_LIMIT_RE.test(val)) {
      return { ok: false, error: "Speed limit must be '0' or a positive integer with optional K/M suffix." };
    }
    return { ok: true, normalized: val.toUpperCase() };
  }

  function hasExpiringQueryParams(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || '').trim());
      const keys = ['exp', 'expires', 'x-amz-expires', 'x-goog-expires', 'sig', 'signature', 'x-amz-signature', 'x-goog-signature', 'hdnts'];
      for (const k of parsed.searchParams.keys()) {
        if (keys.includes(k.toLowerCase())) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function validateIntOption(raw, label, lo, hi) {
    const val = String(raw ?? '').trim();
    if (!val) return { ok: true, normalized: '' };
    if (!/^[0-9]+$/.test(val)) {
      return { ok: false, error: `${label} must be an integer between ${lo} and ${hi}.` };
    }
    const n = Number(val);
    if (!Number.isInteger(n) || n < lo || n > hi) {
      return { ok: false, error: `${label} must be between ${lo} and ${hi}.` };
    }
    return { ok: true, normalized: String(n) };
  }

  function buildDownloadRequestOptions(input = {}) {
    const options = {};
    const warnings = [];

    const dir = String(input.dir || '').trim();
    if (dir) options.dir = dir;

    const out = String(input.out || '').trim();
    if (out) {
      const outCheck = validateOutFilename(out);
      if (!outCheck.ok) return { ok: false, error: outCheck.error };
      options.out = out;
    }

    if (Array.isArray(input.rawHeaders) && input.rawHeaders.length > 0) {
      const cleaned = buildSanitizedHeaders(input.rawHeaders);
      if (cleaned.length > 0) options.header = cleaned;
      if (cleaned.length < input.rawHeaders.filter((h) => String(h || '').trim()).length) {
        warnings.push('One or more invalid, forbidden, or oversized headers were skipped.');
      }
    }

    const splitCheck = validateIntOption(input.split, 'Split', SPLIT_MIN, SPLIT_MAX);
    if (!splitCheck.ok) return { ok: false, error: splitCheck.error };
    if (splitCheck.normalized) options.split = splitCheck.normalized;

    const connCheck = validateIntOption(input.maxConn, 'Max connections', MAX_CONN_MIN, MAX_CONN_MAX);
    if (!connCheck.ok) return { ok: false, error: connCheck.error };
    if (connCheck.normalized) options['max-connection-per-server'] = connCheck.normalized;

    const speedCheck = validateSpeedLimit(input.maxDownloadLimit);
    if (!speedCheck.ok) return { ok: false, error: speedCheck.error };
    if (speedCheck.normalized) options['max-download-limit'] = speedCheck.normalized;

    const rawChecksum = String(input.checksum || '').trim();
    if (rawChecksum) {
      const csCheck = validateChecksum(rawChecksum);
      if (!csCheck.ok) return { ok: false, error: csCheck.error };
      if (csCheck.normalized) options.checksum = csCheck.normalized;
    }

    return { ok: true, options, warnings };
  }

  function validateChecksum(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return { ok: true, normalized: '' };
    const parts = trimmed.split('=');
    if (parts.length !== 2) return { ok: false, error: 'Checksum must be TYPE=DIGEST' };
    const algo = parts[0].trim().toLowerCase();
    const digest = parts[1].trim().toLowerCase();
    const expectedLen = CHECKSUM_LENGTHS[algo];
    if (!expectedLen) {
      return { ok: false, error: `Unsupported checksum algorithm: ${algo}` };
    }
    if (!HEX_RE.test(digest) || digest.length !== expectedLen) {
      return { ok: false, error: `${algo} digest must be ${expectedLen} hex characters` };
    }
    return { ok: true, normalized: `${algo}=${digest}` };
  }

  function extractFilenameFromDisposition(disposition) {
    if (!disposition || typeof disposition !== 'string') return '';
    const utf8Match = disposition.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)/i);
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      } catch {
        return utf8Match[1].trim();
      }
    }
    const quotedMatch = disposition.match(/filename\s*=\s*"([^"]+)"/i);
    if (quotedMatch?.[1]) return quotedMatch[1].trim();
    const plainMatch = disposition.match(/filename\s*=\s*([^;\r\n]+)/i);
    if (plainMatch?.[1]) return plainMatch[1].trim().replace(/^["']|["']$/g, '');
    return '';
  }

  function extFromName(name) {
    const base = String(name || '').split(/[\\/]/).pop() || '';
    const dotIdx = base.lastIndexOf('.');
    if (dotIdx <= 0 || dotIdx === base.length - 1) return '';
    const ext = base.slice(dotIdx + 1).toLowerCase();
    return /^[a-z0-9]{1,12}$/.test(ext) ? ext : '';
  }

  function extractExtensionFromUrlOrMime(filename, rawUrl, mime) {
    const fromFilename = extFromName(filename);
    if (fromFilename) return fromFilename;

    if (rawUrl) {
      try {
        const parsed = new URL(String(rawUrl));
        const fromPath = extFromName(decodeURIComponent(parsed.pathname || ''));
        if (fromPath) return fromPath;

        const rcd = parsed.searchParams.get('response-content-disposition');
        if (rcd) {
          const dispName = extractFilenameFromDisposition(rcd);
          const fromDisp = extFromName(dispName);
          if (fromDisp) return fromDisp;
        }
        for (const key of ['filename', 'file', 'download']) {
          const param = parsed.searchParams.get(key);
          if (param) {
            const fromParam = extFromName(param);
            if (fromParam) return fromParam;
          }
        }
      } catch {
        // Ignore unparseable URL
      }
    }

    if (mime && typeof mime === 'string') {
      const cleanMime = mime.split(';')[0].trim().toLowerCase();
      if (MIME_EXTENSION_MAP[cleanMime]) return MIME_EXTENSION_MAP[cleanMime];
    }
    return '';
  }

  function shouldInterceptDownload(item, config) {
    if (!config?.interceptEnabled) return { match: false, reason: 'disabled' };
    const extList = parseExtensionsList(config.interceptExtensions);
    const extSet = new Set(extList);
    const detectedExt = extractExtensionFromUrlOrMime(
      item?.filename || '',
      item?.finalUrl || item?.url || '',
      item?.mime || ''
    );

    const totalBytes = Number(item?.totalBytes);
    const hasKnownSize = Number.isFinite(totalBytes) && totalBytes > 0;
    const minSizeMb = Number(config.interceptMinSizeMb) || 0;
    const minBytes = minSizeMb > 0 ? minSizeMb * 1024 * 1024 : 0;
    const sizeMatch = minBytes > 0 && hasKnownSize && totalBytes >= minBytes;

    const extMatch = Boolean(detectedExt) && extSet.has(detectedExt);
    const unknownSizeAllowed = config.interceptUnknownSize !== false;

    if (sizeMatch) return { match: true, reason: 'size', ext: detectedExt };
    if (extMatch && (hasKnownSize || unknownSizeAllowed)) {
      return { match: true, reason: 'extension', ext: detectedExt };
    }
    return { match: false, reason: 'no_match', ext: detectedExt };
  }

  function validateTorrentMeta(name, mimeType, size, firstByte) {
    const lowerName = String(name || '').toLowerCase();
    const cleanMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    if (!lowerName.endsWith('.torrent')) {
      return { ok: false, error: 'Please select a .torrent file.' };
    }
    if (cleanMime && cleanMime !== 'application/x-bittorrent' && cleanMime !== 'application/octet-stream') {
      return { ok: false, error: `Unexpected file type (${cleanMime}). Expected .torrent.` };
    }
    if (!Number.isFinite(size) || size <= 0) {
      return { ok: false, error: 'Selected .torrent file is empty.' };
    }
    if (size > TORRENT_HARD_CAP_BYTES) {
      return { ok: false, error: 'Torrent file exceeds the 10 MiB limit.' };
    }
    if (firstByte !== 0x64) {
      return { ok: false, error: 'File does not look like a valid bencoded .torrent file.' };
    }
    const warning = size > TORRENT_SOFT_WARN_BYTES
      ? 'Large .torrent file (>5 MiB): base64 payload will exceed ~6.7 MiB (10 MiB max).'
      : '';
    return { ok: true, warning };
  }

  function arrayBufferToBase64(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  function isRestrictedTabUrl(rawUrl) {
    const url = String(rawUrl || '').trim().toLowerCase();
    if (!url) return true;
    const blockedPrefixes = [
      'chrome://',
      'chrome-extension://',
      'chrome-search://',
      'chrome-untrusted://',
      'moz-extension://',
      'resource://',
      'edge://',
      'about:',
      'view-source:',
      'devtools://',
      'https://chromewebstore.google.com/',
      'https://chrome.google.com/webstore',
      'https://addons.mozilla.org/',
      'https://accounts.firefox.com/',
      'https://support.mozilla.org/',
    ];
    return blockedPrefixes.some((p) => url.startsWith(p));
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

  function formatEventMetaLine(evt) {
    const parts = [];
    const size = Number(evt?.sizeBytes);
    if (Number.isFinite(size) && size > 0) {
      parts.push(formatBytes(size));
    }
    if (evt?.dir) {
      parts.push(String(evt.dir));
    } else if (evt?.status === 'ok' || evt?.status === 'dup') {
      parts.push('Default folder');
    }
    if (evt?.host) {
      parts.push(String(evt.host));
    }
    if (evt?.note) {
      parts.push(String(evt.note));
    }
    return parts.join(' · ');
  }

  function formatRelativeAge(timestamp, now = Date.now()) {
    const diffSec = Math.max(0, Math.floor((now - Number(timestamp || 0)) / 1000));
    if (diffSec < 5) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    return `${diffHr}h ago`;
  }

  function chunk(arr, size = BATCH_CHUNK_SIZE) {
    const out = [];
    if (!Array.isArray(arr) || size <= 0) return out;
    for (let i = 0; i < arr.length; i += size) {
      out.push(arr.slice(i, i + size));
    }
    return out;
  }

  function toLocalDatetimeInputValue(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function formatActiveBadgeText(count) {
    if (!count || count <= 0) return '';
    return count > 99 ? '99+' : String(count);
  }

  function getVpnBadgeState(payload) {
    if (payload?.vpn_connected === true) {
      const code = String(payload.vpn_country || '').trim().toUpperCase();
      const text = COUNTRY_CODE_RE.test(code) ? code : 'ON';
      return {
        text,
        color: '#7fd962',
        textColor: '#11151d',
        title: COUNTRY_CODE_RE.test(code)
          ? `Download Gateway — VPN Connected (${code})`
          : 'Download Gateway — VPN Connected',
      };
    }
    if (payload?.vpn_connected === false) {
      return {
        text: 'OFF',
        color: '#f07178',
        textColor: '#11151d',
        title: 'Download Gateway — VPN Disconnected',
      };
    }
    return {
      text: '?',
      color: '#8f9bb0',
      textColor: '#11151d',
      title: 'Download Gateway — VPN status unknown',
    };
  }

  function getBadgeStateFromPayload(payload, badgeMode) {
    if (!payload || badgeMode === 'off') {
      return { text: '', color: '#61afef', textColor: '#11151d', title: 'Download Gateway' };
    }
    const numActive = Number(payload.num_active) || 0;
    const numWaiting = Number(payload.num_waiting) || 0;
    const downSpeed = Number(payload.download_speed) || 0;
    const aria2Ok = payload.aria2_ok !== false;

    if (badgeMode === 'vpn') {
      return getVpnBadgeState(payload);
    }

    if (badgeMode === 'active') {
      if (!aria2Ok) {
        return {
          text: '!',
          color: '#ffb454',
          textColor: '#11151d',
          title: 'Download Gateway — aria2 unreachable',
        };
      }
      const speedPart = downSpeed > 0 ? ` · ${formatBytes(downSpeed)}/s` : '';
      return {
        text: formatActiveBadgeText(numActive),
        color: '#61afef',
        textColor: '#11151d',
        title: `Download Gateway — ${numActive} active, ${numWaiting} queued${speedPart}`,
      };
    }

    // 'auto': active count when > 0, aria2 error if unhealthy, else VPN state
    if (!aria2Ok) {
      const vpnNote = payload.vpn_connected === true
        ? ' (VPN ON)'
        : payload.vpn_connected === false
          ? ' (VPN OFF)'
          : '';
      return {
        text: '!',
        color: '#ffb454',
        textColor: '#11151d',
        title: `Download Gateway — aria2 unreachable${vpnNote}`,
      };
    }
    if (numActive > 0) {
      const speedPart = downSpeed > 0 ? ` · ${formatBytes(downSpeed)}/s` : '';
      return {
        text: formatActiveBadgeText(numActive),
        color: '#61afef',
        textColor: '#11151d',
        title: `Download Gateway — ${numActive} active, ${numWaiting} queued${speedPart}`,
      };
    }
    return getVpnBadgeState(payload);
  }

  const api = {
    DEFAULT_INTERCEPT_EXTENSIONS,
    STORAGE_DEFAULTS,
    SYNC_STORAGE_KEYS,
    FORBIDDEN_HEADERS,
    SENSITIVE_HEADERS,
    MAX_HEADERS,
    MAX_HEADER_CHARS,
    MAX_TOTAL_HEADER_BYTES,
    MAX_OUT_UTF8_BYTES,
    CHECKSUM_LENGTHS,
    SPLIT_MIN,
    SPLIT_MAX,
    MAX_CONN_MIN,
    MAX_CONN_MAX,
    TORRENT_SOFT_WARN_BYTES,
    TORRENT_HARD_CAP_BYTES,
    BATCH_CHUNK_SIZE,
    MAX_SCAN_ITEMS,
    ARCHIVE_MEDIA_FILE_EXTS,
    MIME_EXTENSION_MAP,
    utf8ByteLength,
    normalizeGatewayUrl,
    isHttpUrl,
    isLoopbackHttpUrl,
    isInterceptableScheme,
    isDownloadableUri,
    toOriginPattern,
    stripUrlFragment,
    getTopLevelSite,
    parseLines,
    parseExtensionsList,
    hasEffectiveDomainRules,
    matchesDomainList,
    isExcludedUrl,
    isAllowedUrl,
    isInterceptionAllowedForDownload,
    sanitizeHeaderValue,
    buildSanitizedHeaders,
    redactHeaderListForDisplay,
    validateOutFilename,
    sanitizeFilename,
    validateChecksum,
    validateSpeedLimit,
    hasExpiringQueryParams,
    buildDownloadRequestOptions,
    extractFilenameFromDisposition,
    extractExtensionFromUrlOrMime,
    shouldInterceptDownload,
    validateTorrentMeta,
    arrayBufferToBase64,
    isRestrictedTabUrl,
    formatBytes,
    formatEta,
    formatEventMetaLine,
    formatRelativeAge,
    chunk,
    toLocalDatetimeInputValue,
    getBadgeStateFromPayload,
  };

  globalThis.dgShared = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
