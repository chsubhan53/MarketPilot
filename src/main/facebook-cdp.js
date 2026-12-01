'use strict';

async function facebookLoginStatus(port) {
  if (!port) throw new Error('Is profile ka dedicated Chrome debugging connection available nahi. Agent ko Launch Agent se dobara start karein.');

  const base = `http://127.0.0.1:${port}`;
  const response = await fetch(`${base}/json/list`);
  if (!response.ok) throw new Error('Dedicated Chrome se connection nahi ho saka.');

  const targets = await response.json();
  const page = targets.find(t =>
    t.type === 'page' &&
    /^https:\/\/(www\.)?facebook\.com\//i.test(t.url || '') &&
    t.webSocketDebuggerUrl
  );

  if (!page) return false;
  if (typeof WebSocket === 'undefined') throw new Error('Node.js WebSocket support available nahi.');

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('Facebook status check timed out.'));
    }, 8000);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Network.getCookies',
        params: { urls: ['https://www.facebook.com'] }
      }));
    });

    ws.addEventListener('message', event => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.id !== 1) return;

      clearTimeout(timer);
      try { ws.close(); } catch {}

      if (message.error) {
        reject(new Error('Facebook login status read nahi ho saka.'));
        return;
      }

      const cookies = message.result?.cookies || [];
      resolve(cookies.some(c => c.name === 'c_user' && !!c.value));
    });

    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Chrome debugging connection failed.'));
    });
  });
}

module.exports = { facebookLoginStatus };
