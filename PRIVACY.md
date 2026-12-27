# Privacy Policy for Download Gateway (Chrome Extension)

**Last updated:** December 27, 2026

Download Gateway is an open-source companion extension for your own self-hosted [Download Gateway](https://github.com/priyaranjankumar/DownloadGateway) server. The developer does **not** operate any backend servers, collect analytics, serve ads, or track your browsing.

## What Data the Extension Handles

Depending on the features you configure and use, the extension processes:

- **Server connection & credentials** — Your configured Download Gateway URL and revocable Bearer API token.
- **Extension preferences** — Default download folder, excluded and allowed domain/path rules, automatic interception rules (minimum size, file extensions, site scope), notification and nudge toggles, live badge mode/interval, and appearance settings (theme, text size, accent color).
- **Download metadata (when queueing or intercepting)** — Download URLs, magnet URIs, user-selected `.torrent` files (encoded as base64 in memory, never saved in extension storage), suggested filenames, and destination folders.
- **Active tab link scan data (on demand only)** — When you click **Scan Page**, the extension reads links and media URLs from the current tab in memory so you can pick which items to queue. Nothing is sent until you click **Queue Selected**.
- **Optional HTTP headers & cookies (off by default)** — If you explicitly enable header forwarding, the extension attaches `Referer` (fragment stripped), `User-Agent`, and accessible cookies solely for the URLs you send or intercept. Reading `HttpOnly` or cross-origin cookies additionally requires granting the optional `cookies` permission.
- **Temporary UI state** — Draft URLs/folder/schedule timestamp (local), and recent event status banners, badge state snapshots, and in-flight download IDs (session only, cleared when the browser closes).
- **Clipboard URL (on demand only)** — Read only when you click **Paste** in the popup or trigger the right-click menu with no link/selection.

## How Data Is Stored

- **Chrome Sync (`chrome.storage.sync`)** — Stores your server URL, API token, routing rules, interception settings, badge preferences, and appearance settings. Chrome Sync transmits these settings through Google's sync infrastructure if you are signed into Chrome with sync enabled.
- **Local storage (`chrome.storage.local`)** — Stores popup drafts (`draftUrls`, `draftDir`, `draftScheduleAt`).
- **Session storage (`chrome.storage.session`)** — Stores short-lived status nudges, badge snapshots, and deduplication IDs (automatically cleared when Chrome closes).
- **Your self-hosted server** — Queued downloads, filenames, schedules, and any forwarded headers/cookies are sent directly to the Download Gateway URL you configure.

No `.torrent` file contents, scanned page link lists, or forwarded cookies are persisted in Chrome extension storage.

## How Data Is Used

Data is used strictly to perform the actions you request:
- Connecting to and authenticating with your self-hosted Download Gateway instance.
- Queueing, scheduling, pausing, resuming, and monitoring downloads.
- Optionally intercepting matching browser downloads and keeping Chrome's copy if your server is unreachable or returns an error.
- Displaying toolbar badge status, in-page confirmation nudges, and desktop notifications.

## Third-Party Services & Data Sharing

- **No developer servers & no data sales** — Your data is never sent to the developer, sold, shared with advertisers, used for creditworthiness/lending, or used for purposes unrelated to the extension's core functionality.
- **Google Chrome Sync** — If Chrome Sync is enabled in your browser, synced preferences (listed above) are handled by Google under [Google's Privacy Policy](https://policies.google.com/privacy).
- **Your own server** — All download, scheduling, scanning, and optional header/cookie traffic goes exclusively to the server URL you configured. (Plain `http://` connections are warned about in Settings; HTTPS is recommended for non-local servers.)

## Data Retention & Deletion

- **In the browser** — Remove settings and drafts anytime via **Extension Settings**, clearing extension data in Chrome, or uninstalling the extension. Session data clears automatically when Chrome closes.
- **On your server** — Revoke your API token and remove download history or scheduled tasks anytime from your Download Gateway web dashboard.
- **Optional permissions** — You can revoke optional `cookies` access anytime inside **Extension Settings** or `chrome://extensions`.

## Changes to This Policy

If the extension's data handling changes in a future release, this document and the **Last updated** date above will be updated in the repository alongside the extension's Chrome Web Store disclosure.

## Contact

For privacy questions or reports, please open an issue at:
https://github.com/priyaranjankumar/DownloadGateway/issues
