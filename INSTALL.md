# Install, upgrade and run (Windows 10 / 11)

## Requirements
- **Node.js LTS 22+** - https://nodejs.org
- **Google Chrome** (or set its path later in Settings)
- Internet for the first `npm install` (Electron ~100 MB)

## Fresh install
```powershell
cd path\to\marketpilot-command-center
Set-ExecutionPolicy -Scope Process Bypass      # this window only, if scripts are blocked
.\scripts\setup.ps1
npm start
```
Manual alternative: `npm install`, `npm test`, `npm start`. After the first `npm install`, commit the generated `package-lock.json`.

## Upgrade from v2 (keeps all your data)
1. Close MarketPilot v2 and every Chrome started by it.
2. *(Optional extra safety)* copy `%APPDATA%\marketpilot-command-center` somewhere:
   ```powershell
   Copy-Item "$env:APPDATA\marketpilot-command-center" "$env:USERPROFILE\Desktop\marketpilot-backup" -Recurse -Exclude chrome
   ```
   (`-Exclude chrome` is only a hint; Chrome folders inside are large - you may skip them, v3 never modifies them.)
3. Replace the v2 project folder with the v3 one, then:
   ```powershell
   .\scripts\setup.ps1
   npm start
   ```
4. On first start v3 writes an automatic backup to `%APPDATA%\marketpilot-command-center\backups\pre-v3-<time>\` and keeps all profiles, products, listings, images, logs and settings.
5. Existing profiles show as **Agent stopped**. Click **Launch Agent** on each. Your Chrome folders are reused as they are.

Rollback: close v3, copy the files from the backup folder back into `%APPDATA%\marketpilot-command-center\`, run v2 again.

## First use
1. **Close Chrome completely** if you will import a profile from Chrome's normal data folder (also check the system tray).
2. **Add Profile -> Existing Profile**: pick `C:\Users\<you>\AppData\Local\Google\Chrome\User Data` and choose the profile (e.g. "FB Testing"), or pick a profile folder like `...\User Data\Profile 3`.
   **Add Profile -> Create New Profile**: type a name, Chrome opens, sign in to Facebook yourself.
3. Chrome opens with two tabs: Facebook and the MarketPilot dashboard.
4. Add images and products -> **Draft listing** -> review -> Mark Draft Ready -> Approve -> **Open Marketplace** (confirm in the dialog) and publish on Facebook yourself.

## Build the Windows installer
```powershell
.\scripts\build.ps1
```
Output: `dist\MarketPilot Command Center Setup 3.0.0.exe`. Put an `icon.ico` in `build\` to brand it.

## Publish to GitHub
```powershell
git init; git add .; git status        # confirm: no node_modules, profiles/, cookies
git commit -m "MarketPilot Command Center 3.0"
git remote add origin https://github.com/chsubhan53/<repo>.git
git push -u origin main
```

## Troubleshooting
| Problem | Fix |
|---|---|
| "Google Chrome was not found" | Settings -> Browse to `chrome.exe` |
| "Chrome is already running with this profile folder" (Launch Chrome) | Close every Chrome window and tray icon. Launch Agent still works: it adds the dashboard as a tab in that Chrome |
| Chrome seems closed but MarketPilot says "used outside MarketPilot" | Chrome "Continue running background apps" keeps a process alive: right-click Chrome tray icon -> Exit |
| Dashboard tab says "session ended" | Command Center was restarted or the agent stopped: **Launch Agent** / **Open Dashboard** |
| Dashboard says "link not valid" | Launch codes work once for 60 s; use Open Dashboard again |
| Port 47653 busy | App picks a free port automatically; old dashboard tabs then need Open Dashboard |
| Scripts blocked | `Set-ExecutionPolicy -Scope Process Bypass` |
