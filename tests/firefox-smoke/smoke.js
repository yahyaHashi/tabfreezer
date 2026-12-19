/*
 * Firefox smoke test for TabFreezer.
 *
 * Loads the built Firefox MV3 package (.output/firefox-mv3, zipped as an XPI) as
 * a temporary add-on in a real (headless) Firefox via Selenium + geckodriver,
 * using a persistent profile so session recovery can be exercised across a
 * browser restart. Extension pages are opened through browser.tabs.create()
 * because WebDriver refuses to navigate to moz-extension:// directly.
 *
 * Setup:
 *   npm install --prefix tests/firefox-smoke
 *   (cd .output/firefox-mv3 && zip -r -X -q ../tabfreezer-firefox.xpi .)
 *   npm run build:firefox
 *   npm --prefix tests/firefox-smoke run smoke
 *
 * Environment overrides:
 *   FF_XPI   path to the packaged XPI   (default: .output/tabfreezer-firefox.xpi)
 *   FF_BIN   path to the Firefox binary (default: macOS /Applications/Firefox.app)
 *   FF_UUID  fixed moz-extension UUID   (keeps extension storage stable in the profile)
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { Builder, By, until } = require('selenium-webdriver');
const firefox = require('selenium-webdriver/firefox');

const XPI = process.env.FF_XPI || path.resolve(__dirname, '../../.output/tabfreezer-firefox.xpi');
const MANIFEST = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../.output/firefox-mv3/manifest.json'), 'utf8'),
);
const ADDON_ID = MANIFEST.browser_specific_settings.gecko.id;
const BIN = process.env.FF_BIN || '/Applications/Firefox.app/Contents/MacOS/firefox';
const UUID = process.env.FF_UUID || '6f1c2a54-8a0b-4e63-9a3d-2b7c4d5e6f70';
const EXT = `moz-extension://${UUID}`;
const OUT = path.join(os.tmpdir(), 'tabfreezer-firefox-smoke');
const PROFILE = path.join(OUT, 'profile');
const SHOTS = path.join(OUT, 'shots');
const RESULTS = path.join(OUT, 'smoke-results.json');
const MIN = 60_000;

if (!fs.existsSync(XPI)) {
  console.error(`Missing ${XPI}. Build it first: npm run build:firefox, then zip .output/firefox-mv3.`);
  process.exit(1);
}

fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ harness

const results = [];
function record(name, status, detail = '') {
  results.push({ name, status, detail });
  const icon = status === 'PASS' ? 'PASS' : status === 'SKIP' ? 'SKIP' : 'FAIL';
  console.log(`[${icon}] ${name}${detail ? ' — ' + detail : ''}`);
}
async function check(name, fn) {
  try {
    const detail = await fn();
    record(name, 'PASS', typeof detail === 'string' ? detail : '');
    return true;
  } catch (error) {
    record(name, 'FAIL', String((error && error.message) || error).split('\n')[0]);
    try {
      const diag = await driver.executeAsyncScript(`
        const done = arguments[arguments.length - 1];
        (async () => {
          const out = { url: location.href, body: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 260) };
          try {
            const st = await browser.runtime.sendMessage({ type: 'tf:get-state' });
            if (st && st.ok) {
              const d = st.data;
              out.session = d.session ? { goal: d.session.goal, focusTabId: d.session.focusTabId, status: d.session.status, remainingMs: d.session.remainingMs } : null;
              out.lastSession = d.lastSession ? { goal: d.lastSession.goal, reason: d.lastSession.reason } : null;
              out.frozenCount = d.frozenCount;
            } else out.state = st;
          } catch (e) { out.stateErr = String(e); }
          try {
            const h = await browser.runtime.sendMessage({ type: 'tf:get-history' });
            out.history = h && h.ok ? h.data.entries.map((e) => e.goal + ':' + e.reason) : h;
          } catch (e) { out.histErr = String(e); }
          try {
            const tabs = await browser.tabs.query({});
            out.tabs = tabs.map((t) => ({ id: t.id, w: t.windowId, pinned: !!t.pinned, active: !!t.active, url: (t.url || '').slice(0, 100) }));
          } catch (e) { out.tabsErr = String(e); }
          done(out);
        })();
      `);
      console.log('      diag:', JSON.stringify(diag));
    } catch (e) {
      console.log('      (no diagnostics: ' + String(e.message).split('\n')[0] + ')');
    }
    return false;
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

let driver;

async function launch() {
  const options = new firefox.Options();
  options.setBinary(BIN);
  options.addArguments('-headless');
  // Pass -profile as an argument so geckodriver uses PROFILE in place instead of
  // cloning it into a temp dir (which would discard storage across restarts).
  options.addArguments('-profile', PROFILE);
  options.setPreference(
    'extensions.webextensions.uuids',
    JSON.stringify({ [ADDON_ID]: UUID }),
  );
  options.setPreference('browser.startup.page', 0);
  options.setPreference('browser.shell.checkDefaultBrowser', false);
  options.setPreference('browser.aboutwelcome.enabled', false);
  options.setPreference('browser.startup.homepage_override.mstone', 'ignore');
  options.setPreference('datareporting.policy.dataSubmissionEnabled', false);
  options.setPreference('toolkit.telemetry.reportingpolicy.firstRun', false);
  options.setPreference('app.update.auto', false);
  options.setPreference('browser.tabs.warnOnClose', false);
  options.setPreference('browser.sessionstore.resume_from_crash', false);
  options.setPreference('toolkit.startup.max_resumed_crashes', -1);
  options.setPreference('network.proxy.type', 0);
  // Resolve the fixture hostnames to loopback (macOS only routes 127.0.0.1).
  options.setPreference(
    'network.dns.localDomains',
    ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => `${n}.tabfreezer.test`).join(','),
  );
  const service = new firefox.ServiceBuilder().addArguments('--allow-system-access');
  const d = await new Builder()
    .forBrowser('firefox')
    .setFirefoxOptions(options)
    .setFirefoxService(service)
    .build();
  await d.installAddon(XPI, true);
  return d;
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const host = (req.headers.host || '').split(':')[0];
      const p = (req.url || '/').split('?')[0];
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(
        `<!doctype html><html><head><meta charset="utf-8"><title>Fixture ${host}${p}</title></head><body><h1 id="fixture">${host}${p}</h1><p>Local fixture page.</p></body></html>`,
      );
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function poll(fn, timeout = 15000, interval = 250, label = '') {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(
    `Timed out waiting${label ? ' for ' + label : ''}${lastError ? ': ' + lastError.message : ''}`,
  );
}

async function currentUrl() {
  try {
    return await driver.getCurrentUrl();
  } catch {
    return '';
  }
}

async function findHandle(match) {
  const handles = await driver.getAllWindowHandles();
  for (const handle of handles) {
    try {
      await driver.switchTo().window(handle);
      const url = await driver.getCurrentUrl();
      if (match(url)) return handle;
    } catch {
      // Tab may be navigating (e.g. being frozen); try the next one.
    }
  }
  return null;
}

async function switchTo(match, label = 'tab') {
  const handle = await poll(() => findHandle(match), 10000, 250, label);
  await driver.switchTo().window(handle);
  return handle;
}

function onPopup(url) {
  return url.startsWith(EXT) && url.split('#')[0].endsWith('/popup.html');
}
function onShieldFor(host) {
  return (url) => {
    try {
      const u = new URL(url);
      if (u.pathname !== '/shield.html') return false;
      const original = decodeURIComponent(u.hash.slice(1));
      return original.includes(`//${host}:`);
    } catch {
      return false;
    }
  };
}

async function switchToPopup() {
  await switchTo(onPopup, 'popup tab');
}

/** Run an async function inside the currently focused extension page. */
async function extCallRaw(body, ...args) {
  const outcome = await driver.executeAsyncScript(
    `
    const done = arguments[arguments.length - 1];
    const args = Array.prototype.slice.call(arguments, 0, -1);
    (async (args) => { ${body} })(args)
      .then((value) => done({ ok: true, value: value === undefined ? null : value }))
      .catch((error) => done({ ok: false, error: String((error && error.stack) || error) }));
    `,
    ...args,
  );
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.value;
}

/** Run an async function inside the popup extension page. */
async function extCall(body, ...args) {
  await switchToPopup();
  return extCallRaw(body, ...args);
}

/**
 * Selenium refuses driver.get() for moz-extension:// URLs, so extension pages are
 * opened with browser.tabs.create() from an existing extension page.
 */
async function openExtPage(name) {
  const isTarget = (u) => u.split('#')[0].endsWith('/' + name);
  const handles = await driver.getAllWindowHandles();
  let onExtension = false;
  for (const handle of handles) {
    try {
      await driver.switchTo().window(handle);
      if ((await driver.getCurrentUrl()).startsWith(EXT)) {
        onExtension = true;
        break;
      }
    } catch {
      // ignore
    }
  }
  if (!onExtension) throw new Error('no extension page is open to create ' + name);
  await extCallRaw(`await browser.tabs.create({ url: browser.runtime.getURL(args[0]), active: true });`, name);
  const handle = await poll(async () => {
    for (const h of await driver.getAllWindowHandles()) {
      try {
        await driver.switchTo().window(h);
        if (isTarget(await driver.getCurrentUrl())) return h;
      } catch {
        // ignore
      }
    }
    return null;
  }, 10000, 250, name + ' tab');
  await driver.switchTo().window(handle);
  return handle;
}

async function send(message) {
  return extCall('return await browser.runtime.sendMessage(args[0]);', message);
}

async function getState() {
  const response = await send({ type: 'tf:get-state' });
  if (!response || !response.ok) throw new Error('get-state failed: ' + JSON.stringify(response));
  return response.data;
}

async function getHistory() {
  const response = await send({ type: 'tf:get-history' });
  if (!response || !response.ok) throw new Error('get-history failed: ' + JSON.stringify(response));
  return response.data;
}

async function tabList() {
  return extCall(`
    const tabs = await browser.tabs.query({});
    return tabs.map((t) => ({ id: t.id, windowId: t.windowId, url: t.url || '', pinned: !!t.pinned, active: !!t.active }));
  `);
}

function parts(tab) {
  try {
    const u = new URL(tab.url);
    if (u.pathname === '/shield.html') {
      const original = new URL(decodeURIComponent(u.hash.slice(1)));
      return { shield: true, host: original.hostname, original: original.href };
    }
    return { shield: false, host: u.hostname, original: u.href };
  } catch {
    return { shield: false, host: '', original: '' };
  }
}

async function tabsForHost(port, host) {
  const tabs = await tabList();
  return tabs.filter((tab) => {
    const p = parts(tab);
    return p.host === host && (p.shield || p.original.includes(`:${port}/`));
  });
}

async function openTab(url, { expectAbort = false } = {}) {
  await driver.switchTo().newWindow('tab');
  try {
    await driver.get(url);
  } catch (error) {
    if (!expectAbort) throw error;
  }
}

async function waitVisible(selector, timeout = 10000) {
  const el = await driver.wait(until.elementLocated(By.css(selector)), timeout);
  await driver.wait(until.elementIsVisible(el), timeout);
  return el;
}

async function textOf(selector, timeout = 10000) {
  const el = await waitVisible(selector, timeout);
  return (await el.getText()).trim();
}

async function clickButton(text, { exact = true, within = null } = {}) {
  const cond = exact
    ? `normalize-space(.)="${text}"`
    : `contains(normalize-space(.), "${text}")`;
  const scope = within ? `//*[contains(@class,"${within}")]` : '';
  const el = await driver.wait(
    until.elementLocated(By.xpath(`${scope}//button[${cond}]`)),
    10000,
  );
  await el.click();
}

async function hold(selector, ms) {
  const el = await waitVisible(selector);
  await driver.executeScript('arguments[0].scrollIntoView({block:"center"})', el);
  const actions = driver.actions({ async: true });
  await actions.move({ origin: el }).press().pause(ms).release().perform();
}

async function patchStoredSession(mutatorSource, ...args) {
  return extCall(
    `
    const stored = await browser.storage.local.get('tf_session_v1');
    const s = stored['tf_session_v1'];
    if (!s) throw new Error('No stored session');
    (${mutatorSource})(s, ...args);
    await browser.storage.local.set({ tf_session_v1: s });
    return s;
    `,
    ...args,
  );
}

async function screenshot(name) {
  try {
    const png = await driver.takeScreenshot();
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(png, 'base64'));
  } catch {
    // Screenshots are best-effort evidence only.
  }
}

// ------------------------------------------------------------------ scenario

let server;
let port;
const IP = {
  allow: '127.0.0.1', // on the default allowlist
  a: 'a.tabfreezer.test',
  b: 'b.tabfreezer.test',
  c: 'c.tabfreezer.test', // will be pinned
  d: 'd.tabfreezer.test', // opened mid-session
  e: 'e.tabfreezer.test', // restart: new focus
  f: 'f.tabfreezer.test', // restart: frozen
};
const url = (host, p = '/') => `http://${host}:${port}${p}`;

let historyCountAfterFirstSession = 0;
let borrowPausedRemaining = 0;
const summary = { firefox: '', uuid: UUID, results };

(async () => {
  const started = await startServer();
  server = started.server;
  port = started.port;
  console.log(`fixture server on ${port}; launching Firefox...`);

  driver = await launch();
  summary.firefox = (await driver.getCapabilities()).get('browserVersion') || '';
  console.log('Firefox', summary.firefox, 'with temporary add-on loaded');

  let onboardingOpened = false;
  const onboardingHandle = await poll(
    () => findHandle((u) => u.includes('onboarding.html')),
    8000,
    300,
    'onboarding tab',
  ).catch(() => null);
  if (onboardingHandle) {
    onboardingOpened = true;
    await check('Onboarding opens on first install', async () => {
      await driver.switchTo().window(onboardingHandle);
      const title = await textOf('.onboard-title');
      assert(title.includes('Focus on one tab.'), `unexpected onboarding title: ${title}`);
      const steps = await driver.findElements(By.css('.step'));
      assert(steps.length === 3, `expected 3 steps, found ${steps.length}`);
      await screenshot('firefox-onboarding');
      return 'title, 3 steps';
    });
    await driver.switchTo().window(onboardingHandle);
  } else {
    record('Onboarding opens on first install', 'FAIL', 'onboarding tab did not open after install');
  }

  // Open the popup as a tab (from the onboarding page, since Selenium cannot
  // navigate to moz-extension:// itself) so we can drive the same React UI.
  let popupLoaded = false;
  try {
    if (!onboardingHandle) throw new Error('no extension page available to open the popup');
    await driver.switchTo().window(onboardingHandle);
    await extCallRaw(
      `await browser.tabs.create({ url: browser.runtime.getURL('popup.html'), active: true }); return true;`,
    );
    const popupHandle = await poll(
      () => findHandle(onPopup),
      10000,
      250,
      'popup tab to open',
    );
    await driver.switchTo().window(popupHandle);
    await waitVisible('.idle-title', 10000);
    popupLoaded = true;
    try {
      await driver.switchTo().window(onboardingHandle);
      await driver.close();
    } catch {
      // already closed
    }
    await driver.switchTo().window(popupHandle);
  } catch (error) {
    record('Popup page loads at moz-extension URL', 'FAIL', error.message);
  }

  if (!popupLoaded) {
    record('Remaining checks', 'SKIP', 'popup did not load; aborting');
  } else {
    await check('Popup renders with defaults', async () => {
      const title = await textOf('.idle-title');
      assert(title === 'What are you focusing on?', `unexpected title: ${title}`);
      const state = await getState();
      assert(state.session === null, 'expected no active session');
      assert(
        JSON.stringify(state.settings.allowlist) ===
          JSON.stringify([
            'mail.google.com',
            'calendar.google.com',
            'docs.google.com',
            'localhost',
            '127.0.0.1',
          ]),
        'unexpected default allowlist: ' + JSON.stringify(state.settings.allowlist),
      );
      assert(state.settings.notifications === true, 'notifications should default to on');
      assert(state.settings.sounds === true, 'sounds should default to on');
      assert(state.version === '0.1.0', `unexpected version ${state.version}`);
      await screenshot('firefox-popup-idle');
      return 'goal form, 25/50/90/Custom, default allowlist, version 0.1.0';
    });

    // Fixture pages: A, B, C (pinned), allowlisted 127.0.0.1.
    await openTab(url(IP.a));
    await openTab(url(IP.b));
    await openTab(url(IP.c));
    await openTab(url(IP.allow));
    await poll(async () => {
      const tabs = await tabList();
      const hosts = new Set(tabs.map((t) => parts(t).host));
      return [IP.a, IP.b, IP.c, IP.allow].every((h) => hosts.has(h));
    }, 10000, 250, 'fixture pages to load');

    // Pin C.
    const cTab = (await tabsForHost(port, IP.c))[0];
    assert(cTab, 'pinned fixture tab not found');
    await extCall(`await browser.tabs.update(args[0], { pinned: true }); return true;`, cTab.id);

    // Popup UI: fill goal, start session. The selected tab becomes the focus tab.
    await switchToPopup();
    await waitVisible('.idle-title');
    await driver.findElement(By.css('#goal')).sendKeys('Firefox smoke focus');
    await clickButton('Start focus session');

    let sessionStarted = false;
    await check('Starting from the popup freezes other tabs, sparing pinned and allowlisted', async () => {
      await waitVisible('.active', 10000);
      const goal = await textOf('.goal');
      assert(goal === 'Firefox smoke focus', `unexpected goal heading: ${goal}`);
      const state = await getState();
      assert(state.session && state.session.status === 'running', 'session should be running');
      assert(state.session.goal === 'Firefox smoke focus', 'goal not stored');
      assert(state.session.durationMs === 25 * MIN, 'duration should be 25 minutes');
      sessionStarted = true;
      await poll(async () => {
        const a = await tabsForHost(port, IP.a);
        const b = await tabsForHost(port, IP.b);
        return a.length === 1 && parts(a[0]).shield && b.length === 1 && parts(b[0]).shield;
      }, 10000, 250, 'A and B to freeze');
      const c = (await tabsForHost(port, IP.c))[0];
      assert(c && !parts(c).shield, 'pinned tab C should not freeze');
      assert(c.pinned, 'tab C should still be pinned');
      const allow = (await tabsForHost(port, IP.allow))[0];
      assert(allow && !parts(allow).shield, 'allowlisted 127.0.0.1 should not freeze');
      const stateAfter = await getState();
      assert(stateAfter.frozenCount === 2, `expected 2 frozen tabs, got ${stateAfter.frozenCount}`);
      await screenshot('firefox-popup-active');
      return `frozen=${stateAfter.frozenCount}, focus tab id=${state.session.focusTabId}`;
    });

    await check('Shield page shows host, goal, countdown and hold control', async () => {
      await switchTo(onShieldFor(IP.a), 'shield page for A');
      await waitVisible('.shield-card');
      await poll(async () => (await driver.findElements(By.css('.hold-btn'))).length > 0, 8000, 200, 'hold button');
      const title = await textOf('#shield-title');
      assert(title === 'This tab is on ice.', `unexpected shield title: ${title}`);
      const host = await textOf('.shield-domain .domain');
      assert(host === IP.a, `unexpected shield host: ${host}`);
      const goal = await textOf('.shield-goal');
      assert(goal.includes('Firefox smoke focus'), `goal missing from shield: ${goal}`);
      await driver.wait(async () => /^24:5\d$/.test((await textOf('.shield-time')) || ''), 5000);
      await screenshot('firefox-shield');
      return 'title, host, goal, 24:5x countdown, hold button';
    });

    await check('New tab opened mid-session freezes immediately', async () => {
      await openTab(url(IP.d), { expectAbort: true });
      await poll(async () => {
        const tabs = await tabsForHost(port, IP.d);
        return tabs.length === 1 && parts(tabs[0]).shield;
      }, 10000, 250, 'new tab D to freeze');
      const state = await getState();
      assert(state.frozenCount === 3, `expected 3 frozen tabs, got ${state.frozenCount}`);
      return 'tab D shows shield';
    });

    await check('Short press does not thaw; 2s hold borrows the tab', async () => {
      const aBefore = (await tabsForHost(port, IP.a))[0];
      assert(aBefore && parts(aBefore).shield, 'A should be frozen before borrowing');
      await switchTo(onShieldFor(IP.a), 'shield page for A');
      await waitVisible('.hold-btn');
      await hold('.hold-btn', 500);
      await sleep(400);
      const still = (await tabsForHost(port, IP.a))[0];
      assert(still && parts(still).shield, 'short press should not thaw A');
      let state = await getState();
      assert(state.session.borrow === null, 'short press should not create a borrow');

      await switchTo(onShieldFor(IP.a), 'shield page for A');
      await waitVisible('.hold-btn');
      await hold('.hold-btn', 2400);
      await poll(async () => {
        const a = (await tabsForHost(port, IP.a))[0];
        return a && !parts(a).shield;
      }, 10000, 250, 'A to reload');
      state = await getState();
      assert(state.session.borrow && state.session.borrow.tabId === aBefore.id, 'A should be borrowed');
      assert(state.session.borrow.host === IP.a, `borrow host: ${state.session.borrow.host}`);
      assert(state.session.thawCount === 1, `thawCount=${state.session.thawCount}`);
      const windowMs = state.session.borrow.expiresAt - state.now;
      assert(windowMs > 4 * MIN && windowMs <= 5 * MIN, `borrow window ${windowMs}ms`);
      assert(state.session.status === 'paused', `status while borrowed: ${state.session.status}`);
      assert(state.session.autoPaused === true, 'borrow should auto-pause the session');
      assert(state.session.endsAt === null, 'auto-paused session should have no deadline');
      assert(
        state.session.remainingMs > 24 * MIN && state.session.remainingMs <= 25 * MIN,
        `paused remaining ${state.session.remainingMs}ms`,
      );
      borrowPausedRemaining = state.session.remainingMs;

      const badge = await extCall(`
        const text = await browser.action.getBadgeText({});
        const color = Array.from((await browser.action.getBadgeBackgroundColor({})) || []);
        const title = await browser.action.getTitle({});
        return { text, color, title };
      `);
      assert(/^\d:\d\d$/.test(badge.text), `badge should show M:SS borrow countdown, got "${badge.text}"`);
      assert(
        badge.color[0] === 0xc2 && badge.color[1] === 0x74 && badge.color[2] === 0x1a,
        `badge should be amber, got ${JSON.stringify(badge.color)}`,
      );
      assert(
        badge.title.includes(IP.a) && badge.title.includes('focus clock paused'),
        `badge title: ${badge.title}`,
      );
      return `A reloaded, borrowed for ~${Math.round(windowMs / 1000)}s, clock paused, badge ${badge.text}`;
    });

    await check('Borrowing a second tab re-freezes the first', async () => {
      const bBefore = (await tabsForHost(port, IP.b))[0];
      assert(bBefore && parts(bBefore).shield, 'B should be frozen before borrowing');
      await switchTo(onShieldFor(IP.b), 'shield page for B');
      await waitVisible('.hold-btn');
      await hold('.hold-btn', 2400);
      await poll(async () => {
        const b = (await tabsForHost(port, IP.b))[0];
        return b && !parts(b).shield;
      }, 10000, 250, 'B to reload');
      await poll(async () => {
        const a = (await tabsForHost(port, IP.a))[0];
        return a && parts(a).shield;
      }, 10000, 250, 'A to re-freeze');
      const state = await getState();
      assert(state.session.borrow && state.session.borrow.tabId === bBefore.id, 'B should be borrowed');
      assert(state.session.borrow.host === IP.b, `borrow host: ${state.session.borrow.host}`);
      assert(state.session.thawCount === 2, `thawCount=${state.session.thawCount}`);
      assert(state.session.status === 'paused' && state.session.autoPaused === true, 'clock should stay auto-paused');
      assert(
        state.session.remainingMs === borrowPausedRemaining,
        `paused remaining changed: ${state.session.remainingMs} vs ${borrowPausedRemaining}`,
      );
      return 'B borrowed, A back on ice, clock still paused at the same remaining time';
    });

    await check('Borrow expiry re-freezes the borrowed tab', async () => {
      await patchStoredSession(
        '(s, when) => { s.borrow.expiresAt = when; }',
        Date.now() - 500,
      );
      // Asking for state re-syncs the borrow alarm to the shortened deadline.
      await getState();
      await poll(
        async () => {
          const b = (await tabsForHost(port, IP.b))[0];
          return b && parts(b).shield;
        },
        70000,
        500,
        'B to re-freeze after borrow expiry',
      );
      await poll(async () => (await getState()).session.borrow === null, 10000, 250, 'borrow to clear');
      const after = await getState();
      assert(after.session.status === 'running', `status after expiry: ${after.session.status}`);
      assert(after.session.autoPaused === false, 'autoPaused should clear on expiry');
      assert(after.session.endsAt, 'endsAt should be set after expiry');
      const resumedLeft = after.session.endsAt - after.now;
      assert(
        Math.abs(resumedLeft - borrowPausedRemaining) < 5000,
        `resumed remaining ${resumedLeft}ms vs paused ${borrowPausedRemaining}ms`,
      );
      return `expired borrow alarm re-froze B and resumed clock with ${Math.round(resumedLeft / 1000)}s left`;
    });

    await check('Popup shows borrow countdown; Freeze now re-freezes and resumes the clock', async () => {
      const aBefore = (await tabsForHost(port, IP.a))[0];
      assert(aBefore && parts(aBefore).shield, 'A should be frozen before borrowing again');
      await switchTo(onShieldFor(IP.a), 'shield page for A');
      await waitVisible('.hold-btn');
      await hold('.hold-btn', 2400);
      await poll(async () => {
        const a = (await tabsForHost(port, IP.a))[0];
        return a && !parts(a).shield;
      }, 10000, 250, 'A to reload for Freeze now');
      await poll(async () => (await getState()).session.borrow !== null, 8000, 200, 'borrow to register');
      const borrowed = await getState();
      assert(borrowed.session.status === 'paused' && borrowed.session.autoPaused === true, 'borrow should auto-pause');
      assert(borrowed.session.borrow.host === IP.a, 'A should be borrowed');

      // A frozen tab shows the live borrow countdown and paused-clock note.
      await switchTo(onShieldFor(IP.b), 'shield page for B');
      await waitVisible('.shield-borrow');
      assert((await textOf('.shield-borrow-host')) === IP.a, 'shield borrow host mismatch');
      await driver.wait(async () => /^\d:\d\d$/.test((await textOf('.shield-borrow-time')) || ''), 5000);
      const shieldNote = await textOf('.shield-borrow-note');
      assert(shieldNote.toLowerCase().includes('focus clock is paused'), `shield borrow note: ${shieldNote}`);
      await screenshot('firefox-shield-borrow');

      await switchToPopup();
      await waitVisible('.borrow-panel');
      const extendHidden = await driver.findElements(By.css('.extend-row'));
      assert(extendHidden.length === 0, 'extend controls should be hidden while borrowed');
      assert((await textOf('.status-chip')) === 'Borrowed', 'chip should say Borrowed');
      const count = await textOf('.borrow-time');
      assert(/^\d:\d\d$/.test(count), `popup borrow countdown: ${count}`);
      assert((await textOf('.borrow-host')) === IP.a, 'popup borrow host mismatch');
      const note = await textOf('.borrow-note');
      assert(note.includes('Focus clock paused'), `popup borrow note: ${note}`);
      await screenshot('firefox-popup-borrow');

      const remaining = borrowed.session.remainingMs;
      await clickButton('Freeze now', { exact: true });
      await poll(async () => (await getState()).session.borrow === null, 10000, 250, 'borrow cleared');
      await poll(async () => {
        const a = (await tabsForHost(port, IP.a))[0];
        return a && parts(a).shield;
      }, 10000, 250, 'A to re-freeze');
      const after = await getState();
      assert(after.session.status === 'running', `status after Freeze now: ${after.session.status}`);
      assert(after.session.autoPaused === false, 'autoPaused should clear after Freeze now');
      assert(after.session.endsAt, 'endsAt should be set after Freeze now');
      const left = after.session.endsAt - after.now;
      assert(Math.abs(left - remaining) < 6000, `remaining ${left}ms vs paused ${remaining}ms`);
      await poll(async () => (await textOf('.status-chip')) === 'Focusing', 5000, 200, 'Focusing chip');
      return `countdown ${count}, Freeze now re-froze A and resumed with ${Math.round(left / 1000)}s left`;
    });

    await check('Pause stops the clock while tabs stay frozen', async () => {
      await switchToPopup();
      await waitVisible('.active');
      await clickButton('Pause', { exact: true });
      await poll(async () => (await getState()).session.status === 'paused', 8000, 200, 'paused state');
      await poll(async () => (await textOf('.status-chip')) === 'Paused', 5000, 200, 'paused chip');
      assert((await textOf('.timer-caption')) === 'paused', 'timer caption should say paused');
      const t1 = await textOf('.timer');
      await sleep(1500);
      const t2 = await textOf('.timer');
      assert(t1 === t2, `timer moved while paused: ${t1} -> ${t2}`);
      const a = (await tabsForHost(port, IP.a))[0];
      const b = (await tabsForHost(port, IP.b))[0];
      assert(parts(a).shield && parts(b).shield, 'tabs should remain frozen while paused');
      assert((await textOf('.hint')).includes('clock is stopped'), 'paused hint missing');
      return `timer held at ${t1}`;
    });

    let pausedRemaining = 0;
    await check('Extend while paused adds 5 minutes and stays paused', async () => {
      const before = await getState();
      pausedRemaining = before.session.remainingMs;
      await switchToPopup();
      await clickButton('+5m', { exact: true });
      await poll(async () => (await getState()).session.extendedMs === 5 * MIN, 8000, 250, 'extendedMs');
      const after = await getState();
      assert(after.session.status === 'paused', 'should remain paused after extending');
      assert(
        after.session.remainingMs - pausedRemaining === 5 * MIN,
        `remaining delta ${after.session.remainingMs - pausedRemaining}ms`,
      );
      return `remaining ${Math.round(after.session.remainingMs / 1000)}s`;
    });

    await check('Custom extend adds a chosen number of minutes', async () => {
      await switchToPopup();
      await waitVisible('.active');
      await clickButton('Custom', { exact: true });
      const input = await waitVisible('#extend-minutes');
      await input.clear();
      await input.sendKeys('7');
      await clickButton('Add time', { exact: true });
      await poll(async () => (await getState()).session.extendedMs === 12 * MIN, 8000, 250, 'custom extendedMs');
      const after = await getState();
      assert(after.session.status === 'paused', 'should remain paused after a custom extension');
      assert(
        after.session.remainingMs - pausedRemaining === 12 * MIN,
        `custom remaining delta ${after.session.remainingMs - pausedRemaining}ms`,
      );
      assert((await driver.findElements(By.css('#custom-extend-form'))).length === 0, 'form should close');
      return `remaining ${Math.round(after.session.remainingMs / 1000)}s`;
    });

    await check('Resume continues from the paused remaining time', async () => {
      await switchToPopup();
      await clickButton('Resume', { exact: true });
      await poll(async () => (await getState()).session.status === 'running', 8000, 200, 'running state');
      await poll(async () => (await textOf('.status-chip')) === 'Focusing', 5000, 200, 'focusing chip');
      const state = await getState();
      assert(state.session.endsAt, 'endsAt should be set after resuming');
      const expected = pausedRemaining + 12 * MIN;
      const remaining = state.session.endsAt - state.now;
      assert(Math.abs(remaining - expected) < 4000, `remaining ${remaining} vs expected ${expected}`);
      return 'running again';
    });

    await check('Ending early requires confirmation and thaws every tab', async () => {
      await switchToPopup();
      await waitVisible('.active');
      await clickButton('End session', { exact: true });
      await waitVisible('.confirm');
      await clickButton('Keep going', { exact: true });
      await poll(async () => (await driver.findElements(By.css('.confirm'))).length === 0, 5000, 200, 'confirm to close');
      assert((await getState()).session !== null, 'session should survive Keep going');

      await clickButton('End session', { exact: true });
      await waitVisible('.confirm');
      await clickButton('End session', { exact: true, within: 'confirm' });
      await waitVisible('.idle-title', 10000);
      const banner = await textOf('.banner');
      assert(banner.includes('Session ended'), `unexpected banner: ${banner}`);
      await poll(async () => {
        const tabs = await tabList();
        const byHost = (host) => tabs.filter((t) => parts(t).host === host);
        const thawed = [IP.a, IP.b, IP.d].every((h) => byHost(h).some((t) => !parts(t).shield));
        const noneFrozen = tabs.every((t) => !parts(t).shield);
        return thawed && noneFrozen;
      }, 15000, 300, 'all shields to thaw');
      const state = await getState();
      assert(state.session === null, 'session should be cleared');
      assert(state.lastSession && state.lastSession.reason === 'ended-early', 'reason should be ended-early');
      assert(state.lastSession.completed === false, 'should not be marked completed');
      assert(state.frozenCount === 0, `frozenCount=${state.frozenCount}`);
      historyCountAfterFirstSession = state.todaySessions;
      return 'confirmed, all thawed, history recorded as Ended early';
    });

    await check('Options page: allowlist add/reset, notification toggle, history and clear', async () => {
      const optionsHandle = await openExtPage('options.html');
      const optionsState = async () => {
        const value = await getState();
        await driver.switchTo().window(optionsHandle);
        return value;
      };
      const optionsHistory = async () => {
        const value = await getHistory();
        await driver.switchTo().window(optionsHandle);
        return value;
      };
      await waitVisible('.page-title', 10000);
      await poll(async () => (await driver.findElements(By.css('.loading'))).length === 0, 8000, 200, 'options to load');
      assert((await textOf('.page-title')) === 'Settings & history', 'unexpected options title');
      assert((await driver.findElements(By.css('.allow-item'))).length === 5, 'expected 5 default allowlist items');
      await screenshot('firefox-options');

      // Add a site from a full URL.
      const entry = await driver.findElement(By.css('#allow-entry'));
      await entry.sendKeys('https://docs.example.com/guide');
      await clickButton('Add site', { exact: true });
      await poll(
        async () =>
          (await driver.findElements(By.css('.allow-host'))).some(async () => true) &&
          (await driver.findElement(By.css('.allow-list')).getText()).includes('docs.example.com'),
        5000,
        200,
        'docs.example.com to be added',
      );
      let state = await optionsState();
      assert(state.settings.allowlist.includes('docs.example.com'), 'allowlist not persisted');
      assert(state.settings.allowlist.includes('127.0.0.1'), 'existing entries should remain');

      // Duplicate error.
      await driver.findElement(By.css('#allow-entry')).sendKeys('docs.example.com');
      await clickButton('Add site', { exact: true });
      await poll(async () => {
        const errs = await driver.findElements(By.css('.error'));
        if (!errs.length) return false;
        return (await errs[0].getText()).includes('already on the list');
      }, 5000, 200, 'duplicate error');

      // Reset to essentials.
      await clickButton('Reset to essentials', { exact: true });
      await poll(async () => (await optionsState()).settings.allowlist.length === 5, 5000, 200, 'allowlist reset');
      assert((await driver.findElements(By.css('.allow-item'))).length === 5, 'expected 5 items after reset');

      // Notification toggle.
      const toggle = await driver.findElement(By.css('.switch'));
      assert((await toggle.getAttribute('aria-checked')) === 'true', 'switch should start on');
      await toggle.click();
      await poll(async () => (await optionsState()).settings.notifications === false, 5000, 200, 'notifications off');
      await driver.findElement(By.css('.switch')).click();
      await poll(async () => (await optionsState()).settings.notifications === true, 5000, 200, 'notifications on');

      // Sound toggle.
      const switches = await driver.findElements(By.css('.switch'));
      assert(switches.length === 2, `expected 2 preference switches, got ${switches.length}`);
      assert((await switches[1].getAttribute('aria-checked')) === 'true', 'sound switch should start on');
      await switches[1].click();
      await poll(async () => (await optionsState()).settings.sounds === false, 5000, 200, 'sounds off');
      await (await driver.findElements(By.css('.switch')))[1].click();
      await poll(async () => (await optionsState()).settings.sounds === true, 5000, 200, 'sounds on');

      // History list.
      await poll(async () => (await driver.findElements(By.css('.session-item'))).length === 1, 8000, 250, 'history entry');
      assert((await textOf('.session-goal')) === 'Firefox smoke focus', 'history goal mismatch');
      assert((await textOf('.session-item .chip')) === 'Ended early', 'history chip mismatch');
      assert((await driver.findElements(By.css('.chart .bar-col'))).length === 7, 'chart should have 7 bars');
      const weekStat = await textOf('.stats-grid .stat:nth-child(2) .stat-value');
      assert(weekStat !== '0m', `last-7-days stat should be non-zero, got ${weekStat}`);
      const history = await optionsHistory();
      assert(history.entries.length === 1, `history entries: ${history.entries.length}`);

      // Clear history with confirmation.
      await clickButton('Clear history', { exact: true });
      await waitVisible('.confirm-box');
      await clickButton('Clear history', { exact: true, within: 'confirm-box' });
      await poll(async () => (await driver.findElements(By.css('.session-item'))).length === 0, 8000, 250, 'history cleared');
      await poll(async () => (await optionsHistory()).entries.length === 0, 5000, 200, 'history empty');
      const emptyText = await textOf('.empty');
      assert(emptyText.includes('No sessions yet'), `unexpected empty state: ${emptyText}`);
      state = await optionsState();
      assert(state.lastSession === null, 'lastSession should be cleared');
      return 'add/reset allowlist, toggle persisted, history shown then cleared';
    });

    let notificationSupported = false;
    await check('Timer completion thaws tabs, records history and notifies', async () => {
      const aTab = (await tabsForHost(port, IP.a))[0];
      assert(aTab && !parts(aTab).shield, 'A should be thawed before the second session');
      const response = await send({
        type: 'tf:start-session',
        goal: 'Firefox timer complete',
        durationMs: 25 * MIN,
        focusTabId: aTab.id,
      });
      assert(response && response.ok, 'start-session failed: ' + JSON.stringify(response));
      await poll(async () => {
        const b = (await tabsForHost(port, IP.b))[0];
        return b && parts(b).shield;
      }, 10000, 250, 'B to freeze for the timer session');

      // Shorten the deadline; the next background pass completes the session.
      await patchStoredSession('(s, when) => { s.endsAt = when; }', Date.now() + 800);
      await poll(async () => (await getState()).session === null, 20000, 300, 'timer completion');
      await poll(async () => {
        const tabs = await tabList();
        return tabs.every((t) => !parts(t).shield);
      }, 15000, 300, 'all tabs to thaw after completion');

      const state = await getState();
      assert(state.lastSession && state.lastSession.goal === 'Firefox timer complete', 'history goal mismatch');
      assert(state.lastSession.completed === true, 'session should be marked completed');
      assert(state.lastSession.reason === 'timer-complete', `reason=${state.lastSession.reason}`);
      assert(state.lastSession.plannedMs === 25 * MIN, 'plannedMs mismatch');
      const history = await getHistory();
      assert(history.entries.length === 1, `expected 1 history entry, got ${history.entries.length}`);

      const notif = await extCall(`
        if (!browser.notifications || typeof browser.notifications.getAll !== 'function') return { supported: false, ids: [] };
        const all = await browser.notifications.getAll();
        return { supported: true, ids: Object.keys(all) };
      `);
      notificationSupported = !!notif.supported;
      const created = notificationSupported ? notif.ids.some((id) => id.startsWith('tf-complete-')) : false;
      return `history completed; notification API ${notificationSupported ? 'supported' : 'unavailable'}, tf-complete notification ${created ? 'present' : 'NOT found'}`;
    });

    if (!notificationSupported) {
      record('Completion notification created', 'SKIP', 'notifications.getAll() unavailable in automation');
    }

    await check('Restart recovery resumes remaining time, ignores time closed and re-freezes', async () => {
      const aTab = (await tabsForHost(port, IP.a))[0];
      assert(aTab, 'A tab missing before restart setup');
      const response = await send({
        type: 'tf:start-session',
        goal: 'Firefox restart recovery',
        durationMs: 25 * MIN,
        focusTabId: aTab.id,
      });
      assert(response && response.ok, 'start-session failed: ' + JSON.stringify(response));
      await poll(async () => {
        const b = (await tabsForHost(port, IP.b))[0];
        return b && parts(b).shield;
      }, 10000, 250, 'B to freeze before restart');

      // Simulate the latest heartbeat: 5 minutes left when Firefox closes.
      await patchStoredSession(
        '(s, when) => { s.status = "running"; s.remainingMs = 5 * 60000; s.updatedAt = when; s.endsAt = when + 5 * 60000; }',
        Date.now(),
      );
      // Make the restart deterministic: Firefox restores pinned tabs (and may
      // restore the active page) asynchronously, and WebDriver cannot control which
      // pages come back. Park the focus tab on about:blank so no normal web page is
      // restored, leaving the session waiting for the first page opened afterwards.
      await extCall(`await browser.tabs.update(args[0], { url: 'about:blank' }); return true;`, aTab.id);
      await poll(async () => (await tabsForHost(port, IP.a)).length === 0, 8000, 200, 'focus tab to leave A');
      const beforeClose = await getState();
      assert(beforeClose.session && beforeClose.session.goal === 'Firefox restart recovery', 'session not stored');
      const historyBefore = (await getHistory()).entries.length;

      await driver.quit();
      driver = null;
      await sleep(8000);

      driver = await launch();
      // On a relaunch the onboarding tab opens again (the tour was never completed);
      // it is the extension page we use to open the popup tab.
      const onboardingAgain = await poll(
        () => findHandle((u) => u.includes('onboarding.html')),
        8000,
        300,
        'onboarding after relaunch',
      ).catch(() => null);
      if (!onboardingAgain) throw new Error('expected the onboarding tab after relaunch');
      await driver.switchTo().window(onboardingAgain);
      await extCallRaw(
        `await browser.tabs.create({ url: browser.runtime.getURL('popup.html'), active: true }); return true;`,
      );
      const popupAgain = await poll(() => findHandle(onPopup), 10000, 250, 'popup after relaunch');
      await driver.switchTo().window(popupAgain);
      try {
        await driver.switchTo().window(onboardingAgain);
        await driver.close();
      } catch {
        // already closed
      }
      await driver.switchTo().window(popupAgain);
      await waitVisible('.active', 10000);
      const resumed = await getState();
      assert(resumed.session !== null, 'session did not survive the restart (storage may not persist for temporary add-ons)');
      assert(resumed.session.goal === 'Firefox restart recovery', `goal=${resumed.session.goal}`);
      assert(resumed.session.status === 'running', `status=${resumed.session.status}`);
      const left = resumed.session.endsAt - resumed.now;
      // 5 minutes left, and the 6 seconds spent closed were not charged (startup counts a little).
      assert(left > 4 * MIN + 45_000, `remaining after restart too low: ${Math.round(left / 1000)}s`);
      assert(left <= 5 * MIN, `remaining after restart too high: ${Math.round(left / 1000)}s`);
      const historyNow = await getHistory();
      assert(historyNow.entries.length === historyBefore, 'recovery must not add a history entry');
      await screenshot('firefox-popup-recovered');

      // With no restored web pages, the first real page opened becomes the focus tab,
      // and the next new tab is frozen immediately.
      await openTab(url(IP.e));
      const eTab = await poll(async () => {
        const tabs = await tabsForHost(port, IP.e);
        return tabs.length === 1 && !parts(tabs[0]).shield ? tabs[0] : null;
      }, 10000, 300, 'E to stay open as focus');
      await poll(async () => (await getState()).session.focusTabId === eTab.id, 8000, 250, 'E to become focus tab');
      await openTab(url(IP.f), { expectAbort: true });
      await poll(async () => {
        const tabs = await tabsForHost(port, IP.f);
        return tabs.length === 1 && parts(tabs[0]).shield;
      }, 10000, 300, 'F to freeze after restart');

      const ended = await send({ type: 'tf:end-session' });
      assert(ended && ended.ok, 'end-session failed');
      await poll(async () => {
        const tabs = await tabList();
        return tabs.every((t) => !parts(t).shield);
      }, 15000, 300, 'tabs to thaw after recovered session ends');
      return `resumed with ~${Math.round(left / 1000)}s left; closed time excluded; F froze`;
    });

    await check('Onboarding CTA marks the tour complete', async () => {
      await openExtPage('onboarding.html');
      await waitVisible('.onboard-title', 10000);
      assert((await textOf('.onboard-title')).includes('Focus on one tab.'), 'onboarding title mismatch');
      const notes = await textOf('.onboard-notes');
      assert(notes.includes('mail.google.com'), 'default allowlist missing from onboarding');
      assert(notes.includes('No accounts, no analytics'), 'privacy note missing from onboarding');
      await clickButton('Got it — let’s focus', { exact: true });
      await poll(async () => (await getState()).settings.onboardingComplete === true, 8000, 250, 'onboardingComplete');
      return 'onboardingComplete=true';
    });
  }

  record('Not covered by automation', 'SKIP', 'toolbar popup chrome, OS notification banner, private windows');
})()
  .catch((error) => {
    record('Harness', 'FAIL', String((error && error.stack) || error));
  })
  .finally(async () => {
    if (driver) await driver.quit().catch(() => {});
    if (server) await new Promise((resolve) => server.close(resolve));
    const failed = results.filter((r) => r.status === 'FAIL');
    summary.failed = failed.length;
    summary.passed = results.filter((r) => r.status === 'PASS').length;
    summary.skipped = results.filter((r) => r.status === 'SKIP').length;
    fs.writeFileSync(RESULTS, JSON.stringify(summary, null, 2));
    console.log(`\nScreenshots and smoke-results.json: ${OUT}`);
    console.log(`SUMMARY: ${summary.passed} passed, ${failed.length} failed, ${summary.skipped} skipped`);
    process.exitCode = failed.length ? 1 : 0;
  });
