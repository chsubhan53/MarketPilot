# MarketPilot Command Center V3 — User Guide

**Owner:** Hafiz Subhan Ali  
**GitHub:** https://github.com/chsubhan53/MarketPilot

## 1. Introduction

MarketPilot is a Windows desktop application for managing multiple Facebook Marketplace profiles and preparing product listing drafts.

The Command Center manages Chrome profiles. Each profile has its own dashboard tab inside Chrome.

**Important:** MarketPilot does not automatically publish listings. You review and publish listings yourself on Facebook.

## 2. Requirements

- Windows 10 or Windows 11
- Google Chrome
- Internet connection for initial setup
- Node.js LTS 22 or newer (for running from source)

## 3. Install and start

### Run from source

1. Download or clone the MarketPilot repository.
2. Open PowerShell inside the project folder.
3. Run:

```powershell
npm install
npm start
```

For script-based setup:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup.ps1
npm start
```

### Windows installer

When a Windows installer is available in GitHub Releases:

1. Download the installer.
2. Double-click the `.exe` file.
3. Follow the setup wizard.
4. Launch MarketPilot from the installed shortcut.

## 4. First launch

1. Open MarketPilot Command Center.
2. Check that Google Chrome is detected.
3. Add a Facebook profile using one of the options below.
4. Launch the profile agent.
5. Use the dashboard tab opened in Chrome.

## 5. Add a Facebook profile

### Option A — Existing Chrome profile

1. Close Chrome completely before importing a profile from its normal User Data folder.
2. In MarketPilot choose **Add Profile → Existing Profile**.
3. Select the Chrome User Data folder or a specific profile folder.
4. Choose the detected profile.
5. Launch its agent.

Existing profiles are registered in place. MarketPilot does not copy or intentionally modify the imported Chrome profile folder.

### Option B — Create a new profile

1. Choose **Add Profile → Create New Profile (+)**.
2. Enter a profile name.
3. Let Chrome open the new isolated profile.
4. Sign in to Facebook yourself.
5. Use the dashboard tab opened by MarketPilot.

Keep Facebook accounts and their Chrome profiles separate. Do not share profile folders between accounts.

## 6. Launch and manage agents

- **Launch Agent:** Opens Facebook and the profile dashboard.
- **Open Dashboard:** Focuses the dashboard tab or opens a new one.
- **Stop Agent:** Ends that profile's dashboard session and closes only its dashboard tab.
- **Restart Agent:** Restarts the agent.
- **Launch Chrome:** Opens the profile's Chrome window.
- **Close Chrome:** Closes only Chrome started by MarketPilot.
- **Remove:** Removes the profile from MarketPilot's registry. It does not delete its Chrome folder or Facebook login.

If a Chrome window was started outside MarketPilot, MarketPilot will not close or restart it.

## 7. Use the profile dashboard

The dashboard contains these areas:

- **Overview:** Profile dashboard summary.
- **Products:** Manage product information.
- **Listings:** Review and manage listing drafts.
- **AI Agent:** Local template-based listing writer.
- **Images:** Manage listing images.
- **Activity Logs:** Review recorded activity.
- **Settings:** Configure available profile settings.

## 8. Create a listing

1. Open the required profile's dashboard.
2. Go to Products.
3. Add the product information and images.
4. Open Listings.
5. Use the draft listing workflow.
6. Review the generated title, description, price and other details.
7. Edit anything that needs correction.

The local AI Agent is a template writer; it is not a cloud AI model.

## 9. Listing status workflow

Listings use the following workflow:

1. **Needs Review:** A draft needs checking.
2. **Draft Ready:** The draft has been reviewed and prepared.
3. **Approved:** The listing has been approved for opening in Marketplace.

Editing a listing returns it to Needs Review.

## 10. Open Marketplace and publish manually

1. Open the approved listing.
2. Select **Open Marketplace**.
3. Confirm the native confirmation dialog.
4. Facebook's Create Listing page opens in that profile's Chrome.
5. Review the information and complete the publishing process yourself on Facebook.

MarketPilot does not automatically fill Facebook forms, bypass CAPTCHA, handle Facebook login, or publish listings for you.

## 11. Data and privacy

MarketPilot stores its application data under:

`%APPDATA%\marketpilot-command-center\`

This includes profile registry, products, listings, settings, logs and other local application data.

- Keep this folder private.
- Do not upload Chrome profiles, cookies, login databases or session folders to GitHub.
- Back up important data before major upgrades.
- Removing a profile from the application does not delete its Chrome folder.
- Uninstalling the application is configured not to delete application data.

## 12. Dashboard session ended

Dashboard sessions are stored in memory. If you close or restart the Command Center, an existing dashboard tab may show **session ended**.

Use **Launch Agent** again to create a fresh session.

## 13. Troubleshooting

| Problem | What to do |
|---|---|
| Chrome not detected | Open Settings and browse to chrome.exe |
| Dashboard says session ended | Launch Agent again |
| Link not valid | Use Open Dashboard to generate a fresh link |
| Port 47653 is busy | MarketPilot selects another available port |
| Chrome profile is already running | Close Chrome fully, including its tray/background process, before importing |
| PowerShell blocks scripts | Run Set-ExecutionPolicy -Scope Process Bypass in that PowerShell window |

## 14. Developer checks

From the project directory:

```powershell
npm test
npm run check
npm start
```

The automated test suite includes tests that may be skipped when real Chrome integration is unavailable.

## 15. Support and project

GitHub repository:

https://github.com/chsubhan53/MarketPilot

Owner: Hafiz Subhan Ali
Instagram: https://www.instagram.com/ch_subhan53/
