# Chrome Web Store Listing — Download Gateway

> Last Updated: 2026-12-27

## Store Listing

**Extension Name** [REQUIRED]
Download Gateway

**Short Description** [REQUIRED] *(126 / 132 characters — matches `extension/manifest.json`)*
Send links, magnets, torrents, and page media to Download Gateway with auto-interception, scheduling, and a live status badge.

**Detailed Description** [REQUIRED]
Connect Chrome directly to your self-hosted Download Gateway server so downloads go straight to your home lab or NAS with one click.

Queue HTTP, HTTPS, FTP, magnet links, and .torrent files from the popup or right-click menu. Drag and drop .torrent files right into the popup—or pop open a dedicated browser tab so your file picker never closes the window—and schedule one-time downloads for a later time. Use the Scan tab to discover downloadable links, videos, audio, images, and magnets on the current page, filter by type or extension, and queue multiple items together.

Turn on optional automatic interception to hand matching browser downloads (by file extension or minimum size) to your Download Gateway server. Restrict interception to an allowlist of websites you add, or apply it everywhere except your excluded domains and paths. Downloads are only cancelled in Chrome after your server confirms receipt—if your server is offline or returns an error, Chrome keeps the download safely in your browser. Instant on-page toast nudges, a recent-item banner in the popup, and desktop notifications confirm every queued, duplicate, or fallback download. You can also enable an optional toolbar badge showing your active download count or VPN connection state.

How to get started:
1. Install the extension and open Extension Settings.
2. In your Download Gateway web dashboard, generate a revocable API token under Settings.
3. Paste your server URL and API token into the extension settings, click Test Connection, and save.
4. Optional: grant site display access to show floating confirmation nudges near the toolbar icon, or grant optional cookie access only if you want session cookies forwarded to your own server.

Privacy & transparency:
This extension has no ads, no analytics, and no tracking. It communicates solely with the self-hosted server URL you configure, and your preferences sync across your Chrome profile. Optional forwarding of page referrers and cookies is turned off by default and only sends data to your own server when you explicitly opt in.

Support & source code:
https://github.com/priyaranjankumar/DownloadGateway

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Sends web links, media, magnet URIs, .torrent files, and matching browser downloads to a user's self-hosted Download Gateway server.

**Primary Language** [REQUIRED]
English

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/icons/icon128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | Popup Add tab + stats |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | Popup Scan tab (Link Grabber) |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | Full-screen Extension Settings |
| Screenshot 4 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | On-page toast nudge after interception |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG/JPEG | ⬜ Not created | |

---

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `activeTab` | permissions | Reads the active tab's URL when the user clicks the extension icon to capture a link or scan the current page for downloadable media and links. |
| `contextMenus` | permissions | Adds a "Send to Download Gateway" right-click menu on links, media, selections, and pages so users can send items to their server with one click. |
| `storage` | permissions | Saves the user's self-hosted server URL, revocable API token, routing rules, interception preferences, and theme settings locally and across Chrome Sync. |
| `clipboardRead` | permissions | Reads a URL from the clipboard only when the user explicitly clicks the Paste button in the popup or invokes the context menu without a link/selection. |
| `scripting` | permissions | Runs on-demand page link scanning when the user clicks "Scan Page", displays the optional confirmation toast near the toolbar icon on permitted pages, and reads same-origin metadata only when header forwarding is enabled. |
| `downloads` | permissions | Powers optional automatic download interception (disabled by default): detects file extension/size, forwards matching downloads to the user's server, and cancels Chrome's copy only after the server confirms receipt. |
| `alarms` | permissions | Periodically polls the user's Download Gateway server (only when the optional live toolbar badge is enabled) and restores temporary badge feedback icons reliably. |
| `notifications` | permissions | Displays desktop notifications when a download is redirected to Download Gateway, skipped as already queued, or kept in Chrome due to an error. Users can toggle notifications off in Settings. |
| `cookies` | optional_permissions | Requested only if the user explicitly opts into forwarding session cookies (including HttpOnly cookies) to their own self-hosted Download Gateway server for authenticated downloads. |
| `http://*/*`, `https://*/*` | optional_host_permissions | Requested only on user gesture: either for the specific origin of the user's self-hosted Download Gateway server, for hosts selected during Link Grabber cookie forwarding, or across all sites only if the user clicks "Allow on all websites" for in-page toast nudges / background cookie access. |

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes *(strictly transmitted only to the user's own self-hosted server and Google's Chrome Sync for user preferences — zero developer-controlled servers or third parties).*

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | Yes | Yes (Chrome Sync + user's own server) | Stores the user's revocable API token; optional cookie forwarding sends site cookies to the user's own server only when opted in | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | Yes (opt-in) | Yes (user's own server only) | Sends download URLs, filenames, and optional Referer/User-Agent strictly to the user's self-hosted Download Gateway instance | No |
| Website content | Yes (on demand) | Yes (user's own server only) | Scans links/media on the active tab when the user clicks "Scan Page" and sends only the items the user selects to queue | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
⬜ Host a concise `PRIVACY.md` (e.g. via GitHub Pages or raw/blob URL) in `https://github.com/priyaranjankumar/DownloadGateway` explaining that the extension has no developer servers, no analytics, syncs preferences via Chrome Sync, and communicates exclusively with the user's self-hosted Download Gateway URL.

---

## Distribution

- **Visibility**: Public (or Unlisted while testing)
- **Regions**: All regions

## Developer Info

- **Publisher Name**: Priyaranjan Kumar
- **Contact Email**: *(fill in your monitored email in the Chrome Developer Dashboard)*
- **Support URL**: https://github.com/priyaranjankumar/DownloadGateway/issues
- **Homepage URL**: https://github.com/priyaranjankumar/DownloadGateway

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 2.2.0 | 2026-12-27 | Automatic download interception with all-sites toggle & allowlist, Link Grabber (`Scan`), `.torrent` drag-and-drop & tab upload, one-time scheduling, live toolbar badge, in-page toast nudges & OS notifications, redesigned popup & full-screen settings matching main app theme. | Draft |

---

## Review Notes

### Notes for Reviewers
- Download Gateway is an open-source self-hosted download manager (https://github.com/priyaranjankumar/DownloadGateway). Users supply their own server URL and revocable Bearer API token.
- Automatic download interception, header/cookie forwarding, and live badge polling are all **off by default** and opt-in.
- No remote code execution, no obfuscation, no analytics, no third-party servers.
