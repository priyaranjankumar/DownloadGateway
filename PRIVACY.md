# Privacy Policy for Download Gateway (Chrome & Firefox Extension)

**Last updated:** December 30, 2026

Download Gateway is an open-source companion extension for your own self-hosted [Download Gateway](https://github.com/priyaranjankumar/DownloadGateway) server. The developer does **not** operate any backend servers, collect analytics, serve ads, or track your browsing.

## What Data the Extension Handles

Depending on the features you configure and use, the extension processes:

- **Server connection & credentials** — Your configured Download Gateway URL and revocable Bearer API token.
- **Extension preferences** — Default download folder, excluded and allowed domain/path rules, automatic interception rules (minimum size, file extensions, site scope, and capture mode including **Ask every time**), notification and nudge toggles, live badge mode/interval, and appearance settings (theme, text size, accent color).
- **Download metadata (when queueing, intercepting, or prompting)** — Download URLs, magnet URIs, user-selected `.torrent` files (encoded as base64 in memory, never saved in extension storage), suggested filenames, and destination folders.
- **"Ask every time" capture prompt (v2.3.0+)** — When capture mode is set to **Ask every time**, starting a matching browser download opens a local extension confirmation window showing the URL, filename, destination folder, optional schedule, and optional header/cookie controls. Nothing is sent to your server unless you confirm **Start Download**; choosing **Keep in Browser** or **Cancel** keeps the download in your browser or discards the request. Pending prompt state is kept only temporarily in session storage/memory until you act or close the browser.
- **Active tab link scan data (on demand only)** — When you click **Scan Page**, the extension reads links and media URLs from the current tab in memory so you can pick which items to queue. Nothing is sent until you click **Queue Selected**.
- **Optional HTTP headers & cookies (off by default)** — If you explicitly enable header forwarding, the extension attaches `Referer` (fragment stripped), `User-Agent`, and accessible cookies solely for the URLs you send or intercept. Reading `HttpOnly` or cross-origin cookies additionally requires granting the optional `cookies` permission and matching host access.
- **Temporary UI state** — Draft URLs/folder/schedule timestamp (local), and recent event status banners, badge state snapshots, pending capture prompt metadata, and in-flight download IDs (session only, cleared when the browser closes).
- **Clipboard URL (on demand only)** — Read only when you click **Paste** in the popup or trigger the right-click menu with no link/selection.

## How Data Is Stored

- **Browser Sync (`storage.sync`)** — Stores your server URL, API token, routing rules, interception settings, badge preferences, and appearance settings.
  - On **Google Chrome**, `chrome.storage.sync` transmits these settings through Google's sync infrastructure if you are signed into Chrome with sync enabled.
  - On **Mozilla Firefox**, `storage.sync` transmits these settings through Firefox Sync (Mozilla Account) if you are signed into Firefox with sync enabled.
- **Local storage (`storage.local`)** — Stores popup drafts (`draftUrls`, `draftDir`, `draftScheduleAt`).
- **Session storage (`storage.session`)** — Stores short-lived status nudges, badge snapshots, pending capture prompt entries, and deduplication IDs (automatically cleared when Chrome or Firefox closes).
- **Your self-hosted server** — Queued downloads, filenames, schedules, and any forwarded headers/cookies are sent directly to the Download Gateway URL you configure.

No `.torrent` file contents, scanned page link lists, or forwarded cookies are persisted in browser extension storage.

## Firefox Built-In Data Collection Declaration

In Firefox, `extension/firefox/manifest.json` declares `browser_specific_settings.gecko.data_collection_permissions` as follows:

- **Required: `browsingActivity`** — Download URLs, magnet URIs, page links you explicitly scan, and optional `Referer` headers processed solely to queue, intercept, or confirm downloads with your configured Download Gateway server.
- **Optional: `authenticationInfo`** — Opt-in site cookie forwarding (only when you enable header/cookie forwarding and grant the optional `cookies` permission). Your user-entered Download Gateway Bearer API token is stored locally / in Browser Sync and sent exclusively to the self-hosted server URL you configure to authenticate your requests (it is not shared with any third party; if Mozilla reviewers ever prefer treating the Bearer token itself as required authentication data, `authenticationInfo` can be moved to `required`).

No required or optional data is sent to the developer, advertising networks, analytics providers, or third-party servers.

## How Data Is Used

Data is used strictly to perform the actions you request:
- Connecting to and authenticating with your self-hosted Download Gateway instance.
- Queueing, scheduling, pausing, resuming, and monitoring downloads.
- Optionally intercepting matching browser downloads (or prompting via **Ask every time**) and keeping the browser's copy if you choose **Keep in Browser** or if your server is unreachable or returns an error.
- Displaying toolbar badge status, in-page confirmation nudges, and desktop notifications.

## Third-Party Services & Data Sharing

- **No developer servers & no data sales** — Your data is never sent to the developer, sold, shared with advertisers, used for creditworthiness/lending, or used for purposes unrelated to the extension's core functionality.
- **Google Chrome Sync (Chrome only)** — If Chrome Sync is enabled in Chrome, synced preferences (listed above) are handled by Google under [Google's Privacy Policy](https://policies.google.com/privacy).
- **Firefox Sync / Mozilla Account (Firefox only)** — If Firefox Sync is enabled in Firefox, synced preferences (listed above) are handled by Mozilla under the [Mozilla Privacy Notice](https://www.mozilla.org/privacy/).
- **Your own server** — All download, scheduling, scanning, and optional header/cookie traffic goes exclusively to the server URL you configured. (Plain `http://` connections are warned about in Settings; HTTPS is recommended for non-local servers.)

## Data Retention & Deletion

- **In the browser** — Remove settings and drafts anytime via **Extension Settings**, clearing extension data in Chrome or Firefox, or uninstalling the extension. Session data clears automatically when the browser closes.
- **On your server** — Revoke your API token and remove download history or scheduled tasks anytime from your Download Gateway web dashboard.
- **Optional permissions** — Clicking **Revoke** next to cookie access in **Extension Settings** removes the optional **`cookies` permission only**. It does **not** automatically remove granted host/site access (`http://*/*` / `https://*/*`). You can manage or revoke host access anytime in:
  - **Firefox:** `about:addons` → Download Gateway → **Permissions**
  - **Chrome:** `chrome://extensions` → Download Gateway → **Details** → **Site access**

## Changes to This Policy

If the extension's data handling changes in a future release, this document and the **Last updated** date above will be updated in the repository alongside the extension's Chrome Web Store and Firefox Add-ons (AMO) disclosures.

## Contact

For privacy questions or reports, please open an issue at:
https://github.com/priyaranjankumar/DownloadGateway/issues
