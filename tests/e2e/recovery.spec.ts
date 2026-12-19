import { test, expect } from '@playwright/test';
import {
  FIXTURE_HOSTS,
  closeOnboardingPages,
  getHistory,
  getState,
  launchBrowser,
  listTabs,
  makeUserDataDir,
  openExtensionPage,
  openFixturePage,
  readLocal,
  removeDir,
  remainingMs,
  send,
  startSession,
  startFixtureServer,
  tabIdByPath,
  waitForExtension,
  waitForFixture,
  waitForShield,
  writeLocal,
} from './helpers';
import { STORAGE_KEYS } from '../../src/lib/constants';
import type { Session } from '../../src/lib/types';

const MIN = 60_000;

test('resumes a session after the browser restarts, ignores time closed, and re-freezes tabs', async () => {
  const userDataDir = makeUserDataDir();
  const server = await startFixtureServer();
  let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;

  try {
    browser = await launchBrowser({ userDataDir });
    let extensionId = await waitForExtension(browser);
    await closeOnboardingPages(browser);

    const control = await openExtensionPage(browser, extensionId, 'popup.html');
    const focus = await openFixturePage(browser, server.url(FIXTURE_HOSTS.a));
    const other = await openFixturePage(browser, server.url(FIXTURE_HOSTS.b));
    const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);

    const started = await startSession(control, {
      goal: 'Persist through restart',
      durationMs: 25 * MIN,
      focusTabId: focusId,
    });
    expect(started.ok).toBe(true);
    await waitForShield(other, FIXTURE_HOSTS.b);
    expect((await getState(control)).session?.goal).toBe('Persist through restart');

    // Simulate the latest heartbeat: 5 minutes left when the browser closes.
    const stored = await readLocal<Session>(control, STORAGE_KEYS.session);
    expect(stored).toBeTruthy();
    await writeLocal(control, STORAGE_KEYS.session, {
      ...stored!,
      status: 'running',
      remainingMs: 5 * MIN,
      updatedAt: Date.now(),
      endsAt: Date.now() + 5 * MIN,
    });

    await browser.close();
    browser = null;

    // Time spent closed must not count against the session.
    await new Promise((resolve) => setTimeout(resolve, 8_000));

    browser = await launchBrowser({ userDataDir });
    extensionId = await waitForExtension(browser);
    await closeOnboardingPages(browser);

    const control2 = await openExtensionPage(browser, extensionId, 'popup.html');
    const resumed = await getState(control2);
    expect(resumed.session).not.toBeNull();
    expect(resumed.session?.goal).toBe('Persist through restart');
    expect(resumed.session?.status).toBe('running');
    expect(resumed.session?.endsAt).toBeTruthy();

    const left = remainingMs(resumed);
    // About five minutes left: the eight seconds spent closed were not charged.
    expect(left).toBeGreaterThan(4 * MIN + 57_000);
    expect(left).toBeLessThanOrEqual(5 * MIN);

    // The session was not recorded as finished.
    const history = await getHistory(control2);
    expect(history.entries).toHaveLength(0);

    // With no restored pages yet, the first real page to open becomes the focus
    // tab; the next new tab is frozen immediately.
    const newFocus = await openFixturePage(browser, server.url(FIXTURE_HOSTS.c));
    const newFocusId = await tabIdByPath(control2, FIXTURE_HOSTS.c).catch(async () => {
      const tabs = await listTabs(control2);
      return tabs.find((tab) => tab.url.includes(FIXTURE_HOSTS.c))?.id ?? -1;
    });
    expect(newFocusId).toBeGreaterThan(0);
    await expect
      .poll(async () => (await getState(control2)).session?.focusTabId, { timeout: 5_000 })
      .toBe(newFocusId);
    expect(newFocus.url()).toContain(FIXTURE_HOSTS.c);

    const late = await openFixturePage(browser, server.url(FIXTURE_HOSTS.d));
    await waitForShield(late, FIXTURE_HOSTS.d);
    expect(new URL(late.url()).pathname).toBe('/shield.html');

    const after = await getState(control2);
    expect(after.frozenCount).toBeGreaterThanOrEqual(1);

    // Tabs that still show the shield keep their original URL in the fragment.
    const tabs = await listTabs(control2);
    const shieldTabs = tabs.filter((tab) => tab.url.includes('shield.html'));
    for (const tab of shieldTabs) {
      expect(decodeURIComponent(tab.url.split('#')[1] ?? '')).toMatch(/^http:\/\//);
    }

    // Ending the recovered session thaws everything again.
    const ended = await send(control2, { type: 'tf:end-session' });
    expect(ended.ok).toBe(true);
    await waitForFixture(late, FIXTURE_HOSTS.d);
    expect(newFocus.url()).toContain(FIXTURE_HOSTS.c);
  } finally {
    if (browser) await browser.close().catch(() => undefined);
    await server.close();
    removeDir(userDataDir);
  }
});
