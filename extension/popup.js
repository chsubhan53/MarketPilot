chrome.runtime.sendMessage({ type: "MARKETPILOT_STATUS" }, status => {
  const el = document.getElementById("status");
  if (chrome.runtime.lastError) {
    el.textContent = "Extension is running";
    return;
  }
  el.textContent = status?.installed
    ? "Installed — waiting for MarketPilot pairing"
    : "Not connected";
});
