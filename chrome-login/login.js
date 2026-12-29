// A single request in a visible tab. RAM can suggest the public username.
// The password belongs exclusively to Chrome and the person signing in.
(async () => {
  const isLoginPage = () => window.top === window && location.origin === 'https://www.roblox.com' &&
    /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?login\/?$/i.test(location.pathname) && !location.search;
  if (!isLoginPage()) return;
  const marker = /^#ram=([0-9a-f]{32})$/.exec(location.hash);
  if (!marker) return;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const stop = () => controller.abort();
  // A click in a credential field can unlock Chrome's saved entry. Allow
  // that gesture; yield immediately to typing, navigation or a manual submit.
  window.addEventListener('pointerdown', (event) => {
    if (!event.target?.closest?.('#login-username, #login-password')) stop();
  }, options);
  for (const event of ['keydown', 'paste', 'drop', 'pagehide', 'hashchange', 'submit']) {
    window.addEventListener(event, stop, options);
  }
  const deadline = setTimeout(stop, 15000);
  let timer;
  controller.signal.addEventListener('abort', () => { clearTimeout(deadline); clearInterval(timer); });
  try {
    const expected = await chrome.runtime.sendMessage(marker[1]);
    if (typeof expected !== 'string' || !/^[a-z0-9_]{1,20}$/i.test(expected) || controller.signal.aborted) return stop();
    let emptySince;
    function checkForm() {
      if (controller.signal.aborted || !isLoginPage() || location.hash !== marker[0]) return stop();
      if (document.visibilityState !== 'visible') return;
      const user = document.querySelector('#login-username');
      const password = document.querySelector('#login-password[type="password"]');
      const form = user?.form;
      if (!form || password?.form !== form || form.getAttribute('aria-busy') === 'true') return;
      if (!user.value) {
        // Allow native autofill to run first, even if the form mounts late.
        if (user.matches(':-webkit-autofill') || password.matches(':-webkit-autofill') ||
            user.type !== 'text' || user.disabled || user.readOnly) return;
        const rect = user.getBoundingClientRect();
        if (!rect.width || !rect.height ||
            document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2) !== user) return;
        emptySince ??= Date.now();
        if (Date.now() - emptySince < 900) return;
        // Hand over to the user. Never submit a form that RAM has edited.
        stop();
        user.value = expected;
        user.dispatchEvent(new Event('input', { bubbles: true }));
        user.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      if (user.value.toLowerCase() !== expected.toLowerCase()) return stop();
      const submit = form.querySelector('button#login-button, button[type="submit"]');
      if (!submit || submit.form !== form || submit.disabled || submit.getAttribute('aria-disabled') === 'true' ||
          !user.matches(':-webkit-autofill') || !password.matches(':-webkit-autofill')) return;
      const bounds = submit.getBoundingClientRect();
      const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      if (!hit || !submit.contains(hit)) return;
      stop();
      submit.click();
    }
    timer = setInterval(checkForm, 300);
    checkForm();
  } catch { stop(); }
})();
