# Windows verification checklist (do this once on your PC)

The automated tests and my own browser runs were done on **Linux with Chromium**, not on Windows with Google Chrome. These steps check the parts that only real Windows Chrome can prove. Tick each one.

Setup: `.\scripts\setup.ps1`, then `npm start`.

| # | Step | Expected |
|---|---|---|
| 1 | Settings page | "Chrome found", server address `http://127.0.0.1:<port>` |
| 2 | Add Profile -> Create New Profile "Test A" | One Chrome window opens with **two tabs**: facebook.com and `127.0.0.1:<port>/p/p_...` dashboard showing "Test A"; no extra Electron window appears |
| 3 | Add Profile -> Create New Profile "Test B" | A **second, separate** Chrome window with its own two tabs; B's dashboard shows "Test B" |
| 4 | In A's dashboard add a product; look at B's dashboard | Product only in A |
| 5 | In A's dashboard tab press F12 -> Console: `fetch('/p/<B-id>/api/products').then(r=>r.status)` (id from B's tab URL) | `401` |
| 6 | Command Center -> Stop Agent on A | A's dashboard tab closes; A's Facebook tab and Chrome stay open |
| 7 | Launch Agent on A | Dashboard tab reappears in the **same** Chrome window |
| 8 | Open Dashboard on A (tab open, then with tab closed) | Focuses the tab / opens a new one |
| 9 | Restart Agent on A | Chrome for A closes and reopens with both tabs |
| 10 | Close Chrome on A | Window closes, agent shows stopped, B unaffected, `...\profiles\<A-id>\chrome` still exists |
| 11 | Close ALL Chrome. Add Profile -> Existing Profile -> `...\Chrome\User Data` -> "FB Testing" | Registered, Chrome opens that profile with Facebook + dashboard tabs; your Facebook login is intact |
| 12 | With Chrome already open on that profile (opened by you), click Launch Agent | Dashboard opens as a new tab in your Chrome; Close Chrome button is refused ("not started by MarketPilot") |
| 13 | Approve a listing -> Open Marketplace | A native dialog appears; after confirming, Facebook's Create listing opens; nothing is submitted for you |
| 14 | Remove profile | Entry disappears; Chrome folder still on disk |
| 15 | `npm run dist` | `dist\MarketPilot Command Center Setup 3.0.0.exe` is created and installs |

Report any failing step with the text shown in the toast/log (Activity Logs page).
