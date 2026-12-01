(() => {
  if (window.__MARKETPILOT_CONNECTOR_V2__) return;
  window.__MARKETPILOT_CONNECTOR_V2__ = true;

  function detectState() {
    const url = location.href.toLowerCase();
    if (/\/(login|checkpoint|recover)(\/|$|\?)/.test(url)) return "login_required";

    const loginForm = document.querySelector(
      'form input[name="email"], form input[name="pass"], input[name="email"], input[name="pass"]'
    );
    if (loginForm) return "login_required";

    const accountSignal = document.querySelector(
      '[aria-label*="Account"], [aria-label*="account"], [data-pagelet*="Profile"], a[href*="/me/"]'
    );
    if (accountSignal) return "logged_in";

    return "unknown";
  }

  function sendStatus() {
    try {
      chrome.runtime.sendMessage({
        type: "MP_FB_STATUS",
        state: detectState(),
        page: location.pathname
      });
    } catch (_) {}
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === "MP_REFRESH_STATUS") sendStatus();
  });

  sendStatus();
  setTimeout(sendStatus, 2500);
})();
