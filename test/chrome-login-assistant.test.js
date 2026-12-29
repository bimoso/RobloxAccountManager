const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../chrome-login/login.js'), 'utf8');
const marker = '#ram=' + 'ab'.repeat(16);

async function form({ name = 'Example', passwordAutofilled = true, visible = true, approved = true,
  covered = false, origin = 'https://www.roblox.com', expected = 'Example' } = {}) {
  const win = new EventTarget();
  win.top = win;
  let clicks = 0;
  let tick;
  let now = 0;
  const events = [];
  const submit = {
    form: null,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 20, height: 20 }),
    contains: element => element === submit,
    click: () => { clicks++; },
  };
  const login = { getAttribute: () => null, querySelector: () => submit };
  submit.form = login;
  const fields = {
    '#login-username': {
      type: 'text', value: name, form: login, matches: () => Boolean(name),
      getBoundingClientRect: () => ({ x: 0, y: 20, width: 20, height: 20 }),
      dispatchEvent: e => events.push(e.type),
    },
    '#login-password[type="password"]': {
      get value() { throw new Error('Assistant must never read a password'); },
      set value(_) { throw new Error('Assistant must never write a password'); },
      form: login,
      matches: () => passwordAutofilled,
    },
  };
  const doc = {
    visibilityState: visible ? 'visible' : 'hidden', querySelector: s => fields[s],
    elementFromPoint: (_, y) => covered ? null : y > 20 ? fields['#login-username'] : submit,
  };
  await vm.runInNewContext(source, {
    window: win, document: doc, location: { origin, pathname: '/es/login', search: '', hash: marker },
    chrome: { runtime: { sendMessage: async () => approved ? expected : null } },
    Date: { now: () => now }, Event,
    AbortController, setTimeout: () => 1, clearTimeout: () => {},
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = undefined; },
  });
  return { win, doc, events, input: fields['#login-username'], poll: (ms = 300) => { now += ms; tick?.(); }, clicks: () => clicks };
}

test('fills a visible blank username only after giving Chrome time, leaving the password and submit alone', async () => {
  const page = await form({ name: '', passwordAutofilled: false });
  page.poll(600);
  assert.equal(page.input.value, '');
  page.poll();
  page.poll();
  assert.equal(page.input.value, 'Example');
  assert.deepEqual(page.events, ['input', 'change']);
  assert.equal(page.clicks(), 0);
});

test('a late-mounted Spanish login form receives a bubbling username edit even with a disabled submit', async () => {
  const frontend = require('node:module').createRequire(path.resolve(__dirname, '../frontend/package.json'));
  const { JSDOM } = frontend('jsdom');
  const dom = new JSDOM('<main id="login-base"></main>', {
    url: 'https://www.roblox.com/es/login' + marker, pretendToBeVisual: true,
  });
  const { window } = dom;
  const { document, location, Event, AbortController } = window;
  let now = 0;
  let tick;
  try {
    await vm.runInNewContext(source, {
      window, document, location, Event, AbortController, Date: { now: () => now },
      setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
      setTimeout: () => 2, clearTimeout: () => {},
      chrome: { runtime: { sendMessage: async () => 'DemoUser' } },
    });
    document.querySelector('main').innerHTML = `<form>
      <input type="text" name="username" autocomplete="username webauthn" id="login-username">
      <input type="password" name="password" autocomplete="current-password" id="login-password">
      <button type="submit" disabled>Iniciar sesión</button></form>`;
    const user = document.querySelector('#login-username');
    const pass = document.querySelector('#login-password');
    const edits = [];
    document.addEventListener('input', event => edits.push(event.target.id));
    // jsdom does not lay out controls or provide a native password manager.
    document.elementFromPoint = () => user;
    user.getBoundingClientRect = () => ({ x: 3, y: 15, width: 180, height: 34 });
    user.matches = pass.matches = () => false;
    tick();
    now += 1200;
    tick();
    assert.equal(user.value, 'DemoUser');
    assert.equal(pass.value, '');
    assert.deepEqual(edits, ['login-username']);
    assert.equal(tick, null);
  } finally {
    window.close();
  }
});

test('does not fill an unrelated, hidden, obstructed or unapproved form', async () => {
  for (const opts of [{ origin: 'https://example.org' }, { visible: false }, { covered: true }, { approved: false },
    { expected: 'bad:pair' }, { passwordAutofilled: true }]) {
    const page = await form({ name: '', passwordAutofilled: false, ...opts });
    page.poll(1200);
    assert.equal(page.input.value, '');
    assert.deepEqual(page.events, []);
    assert.equal(page.clicks(), 0);
  }
});

test('never overwrites edits or a name entered during the autofill grace period', async () => {
  const edited = await form({ name: '', passwordAutofilled: false });
  edited.input.value = 'MyChoice';
  edited.poll(1200);
  assert.equal(edited.input.value, 'MyChoice');
  for (const event of ['keydown', 'paste', 'drop', 'hashchange', 'pagehide', 'submit']) {
    const page = await form({ name: '', passwordAutofilled: false });
    page.win.dispatchEvent(new Event(event));
    page.poll(1200);
    assert.equal(page.input.value, '');
  }
});

test('submits one autofilled matching account without reading its password', async () => {
  const page = await form();
  page.poll();
  assert.equal(page.clicks(), 1);
});

test('requires both saved credentials, the selected account and a desktop request', async () => {
  for (const opts of [{ name: 'SomeoneElse' }, { passwordAutofilled: false }, { approved: false }]) {
    const page = await form(opts);
    page.poll();
    assert.equal(page.clicks(), 0);
  }
});

test('yields to the user before any later submit', async () => {
  const page = await form({ visible: false });
  page.win.dispatchEvent(new Event('keydown'));
  page.doc.visibilityState = 'visible';
  page.poll();
  assert.equal(page.clicks(), 0);
});

test('worker serializes simultaneous claims and rejects expired or unrelated requests', async () => {
  const token = marker.slice(5);
  let expires = Date.now() + 60000;
  let saved = {};
  let listener;
  const runtime = {
    id: 'fixture', getURL: path => 'chrome-extension://fixture/' + path,
    onMessage: { addListener: callback => { listener = callback; } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../chrome-login/worker.js'), 'utf8'), {
    URL, Date, chrome: { runtime, storage: { session: {
      get: async () => saved, set: async value => { saved = value; },
    } } },
    fetch: async url => {
      assert.equal(url, runtime.getURL('request.json'));
      return { ok: true, json: async () => ({ token, expires, username: 'Example' }) };
    },
  });
  const url = 'https://www.roblox.com/es/login' + marker;
  const attempt = (source = url, frameId = 0) => new Promise(resolve => {
    listener(token, { url: source, frameId, id: 'fixture', tab: { id: 7 } }, resolve);
  });
  assert.equal(await attempt(url, 1), null);
  assert.equal(await attempt('https://example.net/login' + marker), null);
  assert.deepEqual(await Promise.all([attempt(), attempt()]), ['Example', null]);
  saved = {};
  expires = Date.now() - 1;
  assert.equal(await attempt(), null);
});
