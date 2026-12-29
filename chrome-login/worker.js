// Each account installs its own local extension directory. Its one outstanding
// request is written by the desktop app. Only the worker can read that file.
let pending = Promise.resolve();
async function claim(token, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab ||
      typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) return null;
  const page = new URL(sender.url);
  if (page.origin !== 'https://www.roblox.com' || !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?login\/?$/i.test(page.pathname) ||
      page.search || page.hash !== '#ram=' + token) return null;
  const response = await fetch(chrome.runtime.getURL('request.json'), { cache: 'no-store' });
  if (!response.ok) return null;
  const request = await response.json();
  const remaining = request.expires - Date.now();
  if (request.token !== token || !Number.isFinite(remaining) || remaining <= 0 || remaining > 90000 ||
      typeof request.username !== 'string' || !/^[a-z0-9_]{1,20}$/i.test(request.username)) return null;
  if ((await chrome.storage.session.get('consumed')).consumed === token) return null;
  await chrome.storage.session.set({ consumed: token });
  return request.username;
}
chrome.runtime.onMessage.addListener((token, sender, reply) => {
  const result = pending.then(() => claim(token, sender)).catch(() => null);
  pending = result.then(() => {});
  result.then(reply);
  return true;
});
