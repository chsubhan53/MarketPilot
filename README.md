# MarketPilot Command Center  (v3 - browser-based agents)

Windows desktop app for running several Facebook Marketplace profiles side by side.

- **Main Command Center** = the only Electron window. It manages profiles and Chrome.
- **Profile Agent Dashboards** = web pages served by a local MarketPilot server and opened as a **tab inside the same Chrome profile** as that Facebook account. There are **no Electron windows for agents**.

```
Chrome profile "Facebook Store A"          Chrome profile "UK Marketplace B"
  tab 1: facebook.com/marketplace            tab 1: facebook.com/marketplace
  tab 2: 127.0.0.1:47653/p/<A-id>/           tab 2: 127.0.0.1:47653/p/<B-id>/
        \                                           /
         +------- MarketPilot local server -------+        <- started by the Command Center (Electron)
                  (127.0.0.1 only, one session per profile)
```

Owner: **Hafiz Subhan Ali** - [Instagram @ch_subhan53](https://www.instagram.com/ch_subhan53/) - [GitHub chsubhan53](https://github.com/chsubhan53)

## How it works

| Command Center button | What it does |
|---|---|
| **Add Profile -> Existing Profile** | Native folder picker, validated read-only, profile names detected (e.g. "FB Testing"), registered **in place** (never copied/modified), then the agent launches. |
| **Add Profile -> Create New Profile (+)** | New isolated Chrome folder, Chrome opens, you sign in to Facebook yourself, the dashboard is the second tab. |
| **Launch Agent** | Opens that profile's Chrome with a Facebook tab and its dashboard tab. If MarketPilot already owns that Chrome, it adds/refreshes just the dashboard tab. |
| **Open Dashboard** | Focuses the dashboard tab (via Chrome's local debug port); opens a fresh one if it is gone. |
| **Stop Agent** | Ends the dashboard sessions on the server and closes **only the dashboard tab**. Chrome, the Facebook tab and all Chrome data stay. |
| **Restart Agent** | Stop, restart Chrome only if MarketPilot started it, then launch again. |
| **Launch Chrome / Close Chrome** | Chrome with just Facebook / close the Chrome MarketPilot started (graceful, force only after 8 s). |
| **Remove** | Deletes only MarketPilot's registry entry. Chrome folder and Facebook login stay on disk. |

If Chrome is already running on a profile folder **but was not started by MarketPilot**, Launch Agent opens the dashboard as a new tab in that Chrome. MarketPilot never closes or restarts a Chrome it does not own (Close Chrome is refused with an explanation).

**Dashboard (in Chrome):** Overview, Products, Listings, AI Agent, Images, Activity Logs, Settings. Listing workflow `Needs Review -> Draft Ready -> Approved`; editing always returns a listing to `Needs Review`.

## Security model

- Local server binds to **127.0.0.1 only** (default port 47653, falls back to a free port; `serverPort` in `config.json`). `Host` must be `127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding).
- A dashboard is opened with a **one-time launch code** (256-bit, 60 s, single use) in the URL the Command Center opens. Redeeming it creates a **server-side session bound to exactly one profile**; the browser gets an `HttpOnly; SameSite=Strict` cookie scoped to `/p/<profile-id>`.
- The profile id in the URL is **never trusted**: every request needs a valid session whose bound profile equals the URL profile, and all data access uses the **session's** profile. Ids in bodies/queries are ignored.
- Writes also require a per-session **CSRF header** and a same-origin `Origin`/`Sec-Fetch-Site`.
- Stop Agent, removing a profile, or Chrome closing revokes sessions at once.
- Strict CSP (no inline script/style, `connect-src 'self'`, `frame-ancestors 'none'`), `nosniff`, `no-store`, fixed asset whitelist, upload type check by magic bytes, 15 MB image / 1 MB JSON limits.
- **Marketplace opening needs a native confirmation dialog owned by Electron** - dashboard JavaScript cannot click it.
- Electron is unchanged: `contextIsolation`, no `nodeIntegration`, `sandbox`, strict CSP, navigation/`window.open` blocked, permissions denied, one window only.
- Passwords, cookies and tokens are never read, copied, logged or uploaded. The only Chrome file read is the small `Local State` JSON (profile display names) when importing. Facebook status reads only open **tab URLs** from Chrome's local debug port.

## Honest limits

- **MarketPilot does not post to Facebook for you.** "Open Marketplace" (Approved listings only, after confirmation) copies the listing text and opens Facebook's *Create listing* page in that profile's Chrome. You review and publish it yourself. No form filling, no login/CAPTCHA handling.
- The "AI Agent" is a **local template writer**, not a cloud model.
- Chrome 136+ disables the debug port for Chrome's **default** data folder (`...\Google\Chrome\User Data`). Imported profiles living there still get their dashboard tab, but "Open Dashboard" cannot focus an existing tab and Facebook status is not shown; it opens a new tab instead. New isolated profiles get full status.
- Dashboard sessions live in memory: if you quit the Command Center, open dashboard tabs show "session ended". Data is safe; use Launch Agent again.
- The UI is plain HTML/CSS/JS, not React/Vite (no build step, low memory on a 4 GB PC).

## Data and migration

Data folder: `%APPDATA%\marketpilot-command-center\`. **No file format changed** from v2 (`profiles.json`, per-profile `products.json`, `listings.json`, `settings.json`, `logs.jsonl`, `images\`, Chrome folders). `config.json` only gains optional `serverPort`.
On first start of v3 the app copies the small JSON/log files to `backups\pre-v3-<timestamp>\` (Chrome folders and images are never copied or touched) and writes `schema.json`. To roll back: close the app, copy files from the backup folder back, and install v2.

## Develop

```powershell
.\scripts\setup.ps1     # npm install + self-checks
npm start               # or .\scripts\run.ps1 / double-click start.bat
npm test                # 59 automated checks (no Electron, no real Chrome needed)
npm run check           # syntax check
.\scripts\build.ps1     # Windows installer -> .\dist
```

See [INSTALL.md](INSTALL.md) and [WINDOWS-VERIFY.md](WINDOWS-VERIFY.md).

## Layout

```
main.js                  Electron main process: the ONE window, IPC, starts the server
preload.js               bridge for the Command Center window
src/server/server.js     local 127.0.0.1 server: sessions, API, assets
src/main/agents.js       per-profile agent + Chrome lifecycle (no windows)
src/main/chrome.js       Chrome detect/launch/close, debug-port tab probe/activate/close
src/main/store.js        persistent per-profile storage + v3 backup/migration
src/main/analyzer.js     read-only Chrome folder inspection
src/main/listing.js      local listing draft generator
src/renderer/            Command Center UI
src/agent/               Dashboard UI that runs in Chrome (agent.html, agent.js, api.js)
src/shared/              shared CSS + helpers
test/                    automated tests (node:test)
```

## User documentation

- [Quick Start Guide](QUICK-START.md) — get started in a few minutes.
- [Complete User Guide](USER-GUIDE.md) — profiles, products, listings, publishing workflow, privacy and troubleshooting.
