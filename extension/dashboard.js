"use strict";

(() => {
  if (!/^\/p\/[^/]+\/?$/.test(location.pathname)) return;
  if (!globalThis.chrome?.runtime?.sendMessage) return;

  const match = location.pathname.match(/^\/p\/([^/]+)/);
  if (!match) return;
  const profileId = match[1];

  const box = document.createElement("div");
  box.id = "marketpilot-extension-pair";
  box.innerHTML = `
    <div class="mp-pair-title">MarketPilot Chrome Connector</div>
    <div class="mp-pair-status">Extension ko is Chrome profile se connect karein.</div>
    <button type="button" class="mp-pair-button">Connect this profile</button>
  `;
  document.documentElement.appendChild(box);

  const button = box.querySelector("button");
  const status = box.querySelector(".mp-pair-status");

  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Secure pairing ho rahi hai...";

    try {
      const base = `/p/${encodeURIComponent(profileId)}/api`;
      const sessionResponse = await fetch(`${base}/session`, {
        credentials: "same-origin",
        cache: "no-store"
      });
      const session = await sessionResponse.json();

      if (!sessionResponse.ok || !session.csrf) {
        throw new Error(session.error || "Dashboard session unavailable.");
      }

      const response = await fetch(`${base}/extension/pair`, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "X-MP-CSRF": session.csrf
        },
        body: JSON.stringify({ confirm: true })
      });
      const result = await response.json();

      if (!response.ok || !result.token || result.profileId !== profileId) {
        throw new Error(result.error || "Pairing request failed.");
      }

      const saved = await chrome.runtime.sendMessage({
        type: "MP_EXTENSION_PAIR",
        profileId,
        token: result.token
      });

      if (!saved?.ok) throw new Error(saved?.error || "Extension token save nahi hua.");

      status.textContent = "Connected to this Chrome profile.";
      button.textContent = "Profile connected";
      button.classList.add("mp-pair-success");
    } catch (error) {
      status.textContent = error.message || "Pairing failed.";
      button.disabled = false;
    }
  });
})();
