"use strict";

const PREFIX = "marketpilot_pair_";

async function getPair(profileId) {
  const key = PREFIX + profileId;
  const data = await chrome.storage.local.get(key);
  return data[key] || null;
}

async function reportStatus(pair, state, page) {
  try {
    await fetch(`${pair.serverBase}/p/${encodeURIComponent(pair.profileId)}/extension/status`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=UTF-8",
        "X-MP-Extension-Token": pair.token
      },
      body: JSON.stringify({ state, page: String(page || "").slice(0, 120) }),
      cache: "no-store"
    });
  } catch (_) {}
}

async function pollPair(pair) {
  try {
    const response = await fetch(
      `${pair.serverBase}/p/${encodeURIComponent(pair.profileId)}/extension/poll`,
      {
        headers: { "X-MP-Extension-Token": pair.token },
        cache: "no-store"
      }
    );
    if (!response.ok) return;
    const data = await response.json();

    // V2 command transport is active. Only explicitly supported safe commands
    // will be handled here; no publish action is implemented.
    if (data.command?.action === "refresh_status") {
      const tabs = await chrome.tabs.query({ url: ["https://www.facebook.com/*"] });
      for (const tab of tabs) {
        if (tab.id) chrome.tabs.sendMessage(tab.id, { type: "MP_REFRESH_STATUS" }).catch(() => {});
      }
    }
  } catch (_) {}
}

async function pollAll() {
  const data = await chrome.storage.local.get(null);
  for (const [key, pair] of Object.entries(data)) {
    if (key.startsWith(PREFIX) && pair?.token && pair?.serverBase) {
      await pollPair(pair);
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "MP_EXTENSION_PAIR") {
    (async () => {
      try {
        const senderUrl = new URL(sender.url || "");
        const pid = String(message.profileId || "");
        const token = String(message.token || "");

        if (sender.id !== chrome.runtime.id) throw new Error("Invalid extension sender.");
        if (!/^p_[a-zA-Z0-9_-]{6,80}$/.test(pid)) throw new Error("Invalid profile ID.");
        if (senderUrl.protocol !== "http:" ||
            !["127.0.0.1", "localhost"].includes(senderUrl.hostname)) {
          throw new Error("Pairing must start from the local dashboard.");
        }
        if (!senderUrl.pathname.startsWith(`/p/${pid}/`)) {
          throw new Error("Dashboard profile mismatch.");
        }
        if (token.length < 30 || token.length > 200) throw new Error("Invalid pairing token.");

        const pair = {
          profileId: pid,
          token,
          serverBase: senderUrl.origin,
          pairedAt: Date.now()
        };
        await chrome.storage.local.set({ [PREFIX + pid]: pair });
        sendResponse({ ok: true });
        pollPair(pair);
      } catch (error) {
        sendResponse({ ok: false, error: error.message });
      }
    })();
    return true;
  }

  if (message?.type === "MP_FB_STATUS") {
    (async () => {
      const data = await chrome.storage.local.get(null);
      for (const [key, pair] of Object.entries(data)) {
        if (key.startsWith(PREFIX) && pair?.token) {
          await reportStatus(pair, message.state, message.page);
        }
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === "MARKETPILOT_STATUS") {
    chrome.storage.local.get(null, data => {
      const pairs = Object.keys(data).filter(k => k.startsWith(PREFIX));
      sendResponse({ installed: true, pairedProfiles: pairs.length, version: "2.0.0" });
    });
    return true;
  }
});

chrome.alarms.create("marketpilot-bridge-poll", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "marketpilot-bridge-poll") pollAll();
});
