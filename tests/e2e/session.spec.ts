import {
  FIXTURE_HOSTS,
  expect,
  getBadge,
  getHistory,
  getNotificationIds,
  getState,
  holdToThaw,
  listTabs,
  openExtensionPage,
  openFixturePage,
  readLocal,
  send,
  setPinned,
  startSession,
  tabIdByPath,
  test,
  updateSettings,
  waitForFixture,
  waitForShield,
  writeLocal,
} from './helpers';
import type { AppState, HistoryPayload, Session } from '../../src/lib/types';
import { STORAGE_KEYS } from '../../src/lib/constants';

const MIN = 60_000;

test('freezes every eligible tab, spares focus/pinned/allowlisted, and thaws on completion', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const pinned = await openFixturePage(context, server.url(FIXTURE_HOSTS.c));
  const allowed = await openFixturePage(context, server.url(FIXTURE_HOSTS.mail));

  const pinnedId = await tabIdByPath(control, FIXTURE_HOSTS.c);
  await setPinned(control, pinnedId, true);
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);

  const response = await startSession(control, {
    goal: '  Write the Q3 report ',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(response.ok).toBe(true);
  if (!response.ok) return;
  expect(response.data.session?.goal).toBe('Write the Q3 report');

  // Every non-exempt tab is replaced by the shield page.
  await waitForShield(other, FIXTURE_HOSTS.b);
  await expect(other.locator('#shield-title')).toHaveText('This tab is on ice.');
  await expect(other.locator('.shield-goal')).toContainText('Write the Q3 report');
  await expect(other.locator('.shield-time')).toHaveText(/24:5\d/);
  await expect(other.locator('.hold-btn')).toBeVisible();

  // The control tab, focus tab, pinned tab and allowlisted site are untouched.
  expect(focus.url()).toContain(FIXTURE_HOSTS.a);
  expect(focus.url()).not.toContain('shield.html');
  expect(pinned.url()).toContain(FIXTURE_HOSTS.c);
  expect(allowed.url()).toContain(FIXTURE_HOSTS.mail);
  expect(control.url()).toContain('popup.html');

  // New tabs freeze as soon as they try to load a page.
  const late = await openFixturePage(context, server.url(FIXTURE_HOSTS.d));
  await waitForShield(late, FIXTURE_HOSTS.d);

  const during = await getState(control);
  expect(during.session?.status).toBe('running');
  expect(during.frozenCount).toBe(2);

  // Shorten the deadline in storage; the next background pass completes the session.
  const stored = await readLocal<Session>(control, STORAGE_KEYS.session);
  expect(stored).toBeTruthy();
  await writeLocal(control, STORAGE_KEYS.session, {
    ...stored!,
    endsAt: Date.now() + 800,
  });

  await expect
    .poll(async () => (await getState(control)).session, { timeout: 15_000 })
    .toBeNull();

  // Every shield page is restored to the page it was hiding.
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await waitForFixture(late, FIXTURE_HOSTS.d);
  expect(other.url()).toContain('/');
  expect(focus.url()).toContain(FIXTURE_HOSTS.a);
  expect(pinned.url()).toContain(FIXTURE_HOSTS.c);
  expect(allowed.url()).toContain(FIXTURE_HOSTS.mail);

  const after = await getState(control);
  expect(after.frozenCount).toBe(0);
  expect(after.lastSession?.goal).toBe('Write the Q3 report');
  expect(after.lastSession?.completed).toBe(true);
  expect(after.lastSession?.reason).toBe('timer-complete');
  expect(after.lastSession?.plannedMs).toBe(25 * MIN);
  expect(after.todayFocusMs).toBeGreaterThan(0);

  const history: HistoryPayload = await getHistory(control);
  expect(history.entries).toHaveLength(1);
});

test('hold-to-thaw borrows one tab, pauses the focus clock, and resumes on expiry', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const first = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const second = await openFixturePage(context, server.url(FIXTURE_HOSTS.c));

  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const firstId = await tabIdByPath(control, FIXTURE_HOSTS.b);
  const secondId = await tabIdByPath(control, FIXTURE_HOSTS.c);

  const started = await startSession(control, {
    goal: 'Deep work',
    durationMs: 50 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);

  await waitForShield(first, FIXTURE_HOSTS.b);
  await waitForShield(second, FIXTURE_HOSTS.c);

  // A short press does not thaw the tab.
  const button = first.locator('.hold-btn');
  const box = await button.boundingBox();
  if (!box) throw new Error('Hold button is not visible.');
  await first.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await first.mouse.down();
  await first.waitForTimeout(500);
  await first.mouse.up();
  await first.waitForTimeout(300);
  expect(first.url()).toContain('shield.html');

  // Holding for two seconds borrows this tab for five minutes and auto-pauses
  // the focus clock without charging the borrowed time to the session.
  await holdToThaw(first);
  await waitForFixture(first, FIXTURE_HOSTS.b);

  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(firstId);
  let state = await getState(control);
  expect(state.session?.thawCount).toBe(1);
  expect(state.session?.borrow?.host).toBe(FIXTURE_HOSTS.b);
  expect(state.session?.status).toBe('paused');
  expect(state.session?.autoPaused).toBe(true);
  expect(state.session?.endsAt).toBeNull();
  const pausedRemaining = state.session?.remainingMs ?? 0;
  expect(pausedRemaining).toBeGreaterThan(49 * MIN);
  expect(pausedRemaining).toBeLessThanOrEqual(50 * MIN);
  const borrowWindow = (state.session?.borrow?.expiresAt ?? 0) - state.now;
  expect(borrowWindow).toBeGreaterThan(4 * MIN);
  expect(borrowWindow).toBeLessThanOrEqual(5 * MIN);

  // Borrowing notifies the user that the tab is out and the clock is paused.
  await expect
    .poll(async () => (await getNotificationIds(control)).includes('tf-borrow'), { timeout: 5_000 })
    .toBe(true);

  // The toolbar badge switches to an amber live borrow countdown with a tooltip.
  await expect.poll(async () => (await getBadge(control)).text).toMatch(/^\d:\d\d$/);
  const badge = await getBadge(control);
  expect(badge.color).toBe('#c2741a');
  expect(badge.title).toContain(FIXTURE_HOSTS.b);
  expect(badge.title).toContain('focus clock paused');
  // The badge countdown ticks down while the tab stays borrowed.
  await expect
    .poll(async () => (await getBadge(control)).text, { timeout: 6_000 })
    .not.toBe(badge.text);

  // The popup shows a prominent borrow countdown and the paused focus clock.
  await expect(control.locator('.status-chip')).toHaveText('Borrowed');
  await expect(control.locator('.borrow-panel')).toBeVisible();
  await expect(control.locator('.borrow-host')).toHaveText(FIXTURE_HOSTS.b);
  await expect(control.locator('.borrow-time')).toHaveText(/^\d:\d\d$/);
  await expect(control.locator('.borrow-note')).toContainText('Focus clock paused');
  await expect(control.locator('.borrow-note')).toContainText('resumes when the borrow ends');
  await expect(control.getByRole('button', { name: 'Freeze now' })).toBeVisible();
  await expect(control.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);
  // Extending is hidden while a tab is borrowed.
  await expect(control.locator('.extend-row')).toHaveCount(0);
  await expect(control.getByRole('button', { name: 'Custom', exact: true })).toHaveCount(0);
  const frozenFocusTimer = await control.locator('.timer').textContent();
  const firstBorrowClock = await control.locator('.borrow-time').textContent();
  await expect
    .poll(async () => control.locator('.borrow-time').textContent(), { timeout: 5_000 })
    .not.toBe(firstBorrowClock);
  expect(await control.locator('.timer').textContent()).toBe(frozenFocusTimer);

  // Frozen tabs show who is borrowed and how long is left.
  await expect(second.locator('.shield-borrow')).toBeVisible();
  await expect(second.locator('.shield-borrow-host')).toHaveText(FIXTURE_HOSTS.b);
  await expect(second.locator('.shield-borrow')).toContainText('is borrowed');
  await expect(second.locator('.shield-borrow-time')).toHaveText(/^\d:\d\d$/);
  await expect(second.locator('.shield-borrow-note')).toContainText('focus clock is paused');
  await expect(second.locator('.shield-time')).not.toHaveText('Paused');

  // Resuming by hand is refused while a tab is still borrowed.
  const refused = await send<AppState>(control, { type: 'tf:resume-session' });
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.error).toContain('paused while a tab is borrowed');
  expect((await getState(control)).session?.status).toBe('paused');

  // Borrowing a second tab puts the first one back on ice; the clock stays
  // paused at the same remaining time on a fresh five-minute borrow.
  await holdToThaw(second);
  await waitForFixture(second, FIXTURE_HOSTS.c);
  await waitForShield(first, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(secondId);
  state = await getState(control);
  expect(state.session?.thawCount).toBe(2);
  expect(state.session?.borrow?.host).toBe(FIXTURE_HOSTS.c);
  expect(state.session?.status).toBe('paused');
  expect(state.session?.autoPaused).toBe(true);
  expect(state.session?.remainingMs).toBe(pausedRemaining);
  expect((state.session?.borrow?.expiresAt ?? 0) - state.now).toBeGreaterThan(4 * MIN);
  await expect.poll(async () => (await getBadge(control)).title).toContain(FIXTURE_HOSTS.c);
  await expect(control.locator('.borrow-host')).toHaveText(FIXTURE_HOSTS.c);

  // Move the deadline to just over a minute away so the one-minute-left
  // warning fires; asking for state re-syncs the alarms to the new deadline.
  const storedForWarning = await readLocal<Session>(control, STORAGE_KEYS.session);
  const warningDeadline = Date.now() + 62_000;
  await writeLocal(control, STORAGE_KEYS.session, {
    ...storedForWarning!,
    borrow: { ...storedForWarning!.borrow!, expiresAt: warningDeadline },
  });
  await getState(control);
  await expect
    .poll(async () => (await getNotificationIds(control)).includes('tf-borrow-warn'), {
      timeout: 10_000,
    })
    .toBe(true);

  // When the borrow expires the borrowed tab freezes again and the focus clock
  // resumes with a deadline shifted later by the borrowed time.
  const stored = await readLocal<Session>(control, STORAGE_KEYS.session);
  const expiredAt = Date.now() - 500;
  await writeLocal(control, STORAGE_KEYS.session, {
    ...stored!,
    borrow: { ...stored!.borrow!, expiresAt: expiredAt },
  });
  // Asking for state also re-syncs the borrow alarm to the shortened deadline.
  await getState(control);

  await waitForShield(second, FIXTURE_HOSTS.c);
  await expect
    .poll(async () => (await getState(control)).session?.borrow, { timeout: 20_000 })
    .toBeNull();
  const resumed = await getState(control);
  expect(resumed.session?.status).toBe('running');
  expect(resumed.session?.autoPaused).toBe(false);
  expect(resumed.session?.endsAt).toBeTruthy();
  const left = (resumed.session?.endsAt ?? 0) - resumed.now;
  expect(Math.abs(left - pausedRemaining)).toBeLessThan(4_000);
  await expect
    .poll(async () => {
      const ids = await getNotificationIds(control);
      return ids.includes('tf-borrow') || ids.includes('tf-borrow-warn');
    })
    .toBe(false);
  await expect.poll(async () => (await getBadge(control)).color).toBe('#2f6fb0');
  await expect.poll(async () => (await getBadge(control)).text).toMatch(/^\d+$/);
  await expect.poll(async () => (await getBadge(control)).title).toContain('focusing on');
  await expect(control.locator('.status-chip')).toHaveText('Focusing');
  await expect(control.locator('.borrow-panel')).toHaveCount(0);
  await expect(control.locator('.timer-caption')).toHaveText('left');

  // Thawed tabs reload from their original page, not a stale shield URL.
  const tabs = await listTabs(control);
  const firstTab = tabs.find((tab) => tab.id === firstId);
  expect(firstTab?.url).toContain(`shield.html#${encodeURIComponent(server.url(FIXTURE_HOSTS.b))}`);
});

test('a borrowed session left running is normalized to a paused focus clock', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const otherId = await tabIdByPath(control, FIXTURE_HOSTS.b);

  await startSession(control, {
    goal: 'Legacy borrow state',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  await waitForShield(other, FIXTURE_HOSTS.b);
  await holdToThaw(other);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(otherId);

  // Simulate the stale shape written by an older background: the tab is
  // borrowed while the session is still marked running with an active deadline.
  const now = Date.now();
  const remaining = 20 * MIN + 30_000;
  const stored = await readLocal<Session>(control, STORAGE_KEYS.session);
  await writeLocal(control, STORAGE_KEYS.session, {
    ...stored!,
    status: 'running',
    endsAt: now + remaining,
    remainingMs: remaining,
    autoPaused: false,
    borrow: { tabId: otherId, host: FIXTURE_HOSTS.b, expiresAt: now + 3_500 },
  });

  // Asking for state folds it into the borrow auto-pause without losing time.
  const normalized = await getState(control);
  expect(normalized.session?.status).toBe('paused');
  expect(normalized.session?.autoPaused).toBe(true);
  expect(normalized.session?.endsAt).toBeNull();
  expect(normalized.session?.remainingMs).toBeLessThanOrEqual(remaining);
  expect(normalized.session?.remainingMs).toBeGreaterThan(remaining - 3_000);

  // The popup shows a frozen focus timer and only the borrow countdown ticks.
  await expect(control.locator('.timer-caption')).toHaveText('paused');
  await expect(control.locator('.borrow-panel')).toBeVisible();
  const frozenFocus = await control.locator('.timer').textContent();
  const firstBorrow = await control.locator('.borrow-time').textContent();
  await expect
    .poll(async () => control.locator('.borrow-time').textContent(), { timeout: 5_000 })
    .not.toBe(firstBorrow);
  expect(await control.locator('.timer').textContent()).toBe(frozenFocus);

  // Expiry re-freezes the tab and resumes the clock from the frozen remaining time.
  await waitForShield(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow, { timeout: 20_000 })
    .toBeNull();
  const resumed = await getState(control);
  expect(resumed.session?.status).toBe('running');
  expect(resumed.session?.autoPaused).toBe(false);
  const left = (resumed.session?.endsAt ?? 0) - resumed.now;
  expect(Math.abs(left - normalized.session!.remainingMs)).toBeLessThan(4_000);
  expect(focus.url()).not.toContain('shield.html');
});

test('Freeze now re-freezes the borrowed tab and resumes the focus clock', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const otherId = await tabIdByPath(control, FIXTURE_HOSTS.b);

  const started = await startSession(control, {
    goal: 'Ship the fix',
    durationMs: 50 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);

  await holdToThaw(other);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(otherId);
  const borrowed = await getState(control);
  expect(borrowed.session?.status).toBe('paused');
  expect(borrowed.session?.autoPaused).toBe(true);
  const remaining = borrowed.session?.remainingMs ?? 0;

  // One click re-freezes the borrowed tab immediately and restarts the clock
  // from the paused remaining time, not from an earlier deadline.
  await control.getByRole('button', { name: 'Freeze now' }).click();
  await expect(control.locator('.status-chip')).toHaveText('Focusing');
  await expect(control.locator('.borrow-panel')).toHaveCount(0);
  await expect(control.locator('.extend-row')).toBeVisible();
  await waitForShield(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow, { timeout: 10_000 })
    .toBeNull();

  const after = await getState(control);
  expect(after.session?.status).toBe('running');
  expect(after.session?.autoPaused).toBe(false);
  expect(after.session?.endsAt).toBeTruthy();
  const left = (after.session?.endsAt ?? 0) - after.now;
  expect(Math.abs(left - remaining)).toBeLessThan(4_000);
  expect(other.url()).toContain('shield.html');

  await expect.poll(async () => (await getBadge(control)).color).toBe('#2f6fb0');
  await expect.poll(async () => (await getBadge(control)).text).toMatch(/^\d+$/);
  await expect.poll(async () => (await getBadge(control)).title).toContain('focusing on');
  await expect(control.locator('.timer-caption')).toHaveText('left');

  const ended = await send<AppState>(control, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
});

test('closing the borrowed tab ends the borrow and resumes the focus clock', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const otherId = await tabIdByPath(control, FIXTURE_HOSTS.b);

  const started = await startSession(control, {
    goal: 'Close the borrowed tab',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);

  await holdToThaw(other);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(otherId);
  const borrowed = await getState(control);
  expect(borrowed.session?.status).toBe('paused');
  expect(borrowed.session?.autoPaused).toBe(true);
  const remaining = borrowed.session?.remainingMs ?? 0;

  await other.close();
  await expect
    .poll(async () => (await getState(control)).session?.borrow, { timeout: 10_000 })
    .toBeNull();
  const after = await getState(control);
  expect(after.session?.status).toBe('running');
  expect(after.session?.autoPaused).toBe(false);
  expect(after.session?.endsAt).toBeTruthy();
  const left = (after.session?.endsAt ?? 0) - after.now;
  expect(Math.abs(left - remaining)).toBeLessThan(4_000);
  await expect(control.locator('.status-chip')).toHaveText('Focusing');
  await expect(control.locator('.borrow-panel')).toHaveCount(0);
  await expect.poll(async () => (await getBadge(control)).color).toBe('#2f6fb0');

  const ended = await send<AppState>(control, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
});

test('a session paused by hand stays paused after a borrow ends', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const otherId = await tabIdByPath(control, FIXTURE_HOSTS.b);

  const started = await startSession(control, {
    goal: 'Paused before borrowing',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);

  await control.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(control.locator('.status-chip')).toHaveText('Paused');
  const paused = await getState(control);
  expect(paused.session?.autoPaused).toBe(false);
  const remaining = paused.session?.remainingMs ?? 0;

  await holdToThaw(other);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(otherId);
  const during = await getState(control);
  expect(during.session?.status).toBe('paused');
  expect(during.session?.autoPaused).toBe(false);
  expect(during.session?.remainingMs).toBe(remaining);
  await expect(control.locator('.status-chip')).toHaveText('Borrowed');
  await expect(control.locator('.borrow-note')).toContainText('Focus clock paused');
  await expect(control.locator('.borrow-note')).toContainText('stays paused after this borrow');

  await control.getByRole('button', { name: 'Freeze now' }).click();
  await waitForShield(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow, { timeout: 10_000 })
    .toBeNull();
  const after = await getState(control);
  expect(after.session?.status).toBe('paused');
  expect(after.session?.endsAt).toBeNull();
  expect(after.session?.remainingMs).toBe(remaining);
  await expect(control.locator('.status-chip')).toHaveText('Paused');
  await expect(control.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();

  const ended = await send<AppState>(control, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
});

test('closing the focus tab ends the session and thaws everything', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));

  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const started = await startSession(control, {
    goal: 'Close the focus tab',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);

  await focus.close();

  await expect
    .poll(async () => (await getState(control)).session, { timeout: 10_000 })
    .toBeNull();
  await waitForFixture(other, FIXTURE_HOSTS.b);

  const after = await getState(control);
  expect(after.frozenCount).toBe(0);
  expect(after.lastSession?.reason).toBe('focus-tab-closed');
  expect(after.lastSession?.completed).toBe(false);
});

test('allowlist edits apply to already-frozen tabs in both directions', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);

  const started = await startSession(control, {
    goal: 'Allowlist live edits',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);

  // Allowlisting the frozen site brings it back immediately.
  await updateSettings(control, {
    allowlist: ['mail.google.com', FIXTURE_HOSTS.b],
  });
  await waitForFixture(other, FIXTURE_HOSTS.b);
  expect((await getState(control)).frozenCount).toBe(0);

  // Removing it from the allowlist freezes it again.
  await updateSettings(control, { allowlist: ['mail.google.com'] });
  await waitForShield(other, FIXTURE_HOSTS.b);
  expect((await getState(control)).frozenCount).toBe(1);

  // Pinned frozen tabs are restored too.
  const otherId = await tabIdByPath(control, FIXTURE_HOSTS.b).catch(async () => {
    const tabs = await listTabs(control);
    return tabs.find((tab) => tab.url.includes(encodeURIComponent(FIXTURE_HOSTS.b)))?.id ?? -1;
  });
  expect(otherId).toBeGreaterThan(0);
  await setPinned(control, otherId, true);
  await waitForFixture(other, FIXTURE_HOSTS.b);

  const ended = await send<AppState>(control, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
});

test('popup starts a session, pauses, extends, resumes and confirms ending early', async ({
  context,
  extensionId,
  server,
}) => {
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  // Opening the popup page last makes it the active tab in its window, so it
  // becomes the focus tab when the form is submitted.
  const popup = await openExtensionPage(context, extensionId, 'popup.html');

  await expect(popup.locator('.idle-title')).toHaveText('What are you focusing on?');
  await popup.locator('#goal').fill('Draft the proposal');
  await popup.getByRole('button', { name: '50m' }).click();
  await popup.getByRole('button', { name: 'Start focus session' }).click();

  await expect(popup.locator('.goal')).toHaveText('Draft the proposal');
  await expect(popup.locator('.status-chip')).toHaveText('Focusing');
  await expect(popup.locator('.timer')).toHaveText(/49:5\d/);
  await waitForShield(other, FIXTURE_HOSTS.b);

  // Pause stops the clock but leaves tabs frozen.
  await popup.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(popup.locator('.status-chip')).toHaveText('Paused');
  await expect(popup.locator('.timer-caption')).toHaveText('paused');
  await expect(popup.locator('.hint')).toContainText('The clock is stopped');
  const pausedTimer = await popup.locator('.timer').textContent();
  await popup.waitForTimeout(1500);
  expect(await popup.locator('.timer').textContent()).toBe(pausedTimer);
  expect(other.url()).toContain('shield.html');

  // Extending while paused adds time and keeps it paused.
  const beforeExtend = await getState(popup);
  await popup.getByRole('button', { name: '+5m' }).click();
  await expect
    .poll(async () => (await getState(popup)).session?.extendedMs, { timeout: 5_000 })
    .toBe(5 * MIN);
  const extended = await getState(popup);
  expect(extended.session?.status).toBe('paused');
  expect((extended.session?.remainingMs ?? 0) - (beforeExtend.session?.remainingMs ?? 0)).toBe(5 * MIN);

  // Resuming continues from the remaining time.
  await popup.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(popup.locator('.status-chip')).toHaveText('Focusing');
  const resumed = await getState(popup);
  expect(resumed.session?.status).toBe('running');
  expect(resumed.session?.endsAt).toBeTruthy();

  // Ending early asks for confirmation first.
  await popup.getByRole('button', { name: 'End session', exact: true }).click();
  const confirm = popup.locator('.confirm');
  await expect(confirm).toContainText('End this session early?');
  await confirm.getByRole('button', { name: 'Keep going' }).click();
  await expect(popup.locator('.confirm')).toHaveCount(0);
  expect((await getState(popup)).session).not.toBeNull();

  await popup.getByRole('button', { name: 'End session', exact: true }).click();
  await popup.locator('.confirm').getByRole('button', { name: 'End session' }).click();
  await expect(popup.locator('.idle-title')).toBeVisible();
  await expect(popup.locator('.banner')).toContainText('Session ended');
  await waitForFixture(other, FIXTURE_HOSTS.b);

  const after = await getState(popup);
  expect(after.session).toBeNull();
  expect(after.lastSession?.completed).toBe(false);
  expect(after.lastSession?.reason).toBe('ended-early');
});

test('popup custom extend adds a chosen number of minutes and validates the range', async ({
  context,
  extensionId,
  server,
}) => {
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const popup = await openExtensionPage(context, extensionId, 'popup.html');

  await popup.locator('#goal').fill('Draft the proposal');
  await popup.getByRole('button', { name: '50m' }).click();
  await popup.getByRole('button', { name: 'Start focus session' }).click();
  await waitForShield(other, FIXTURE_HOSTS.b);

  await popup.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(popup.locator('.status-chip')).toHaveText('Paused');

  // Opening Custom focuses and selects the default amount, and flags the toggle open.
  const customToggle = popup.getByRole('button', { name: 'Custom', exact: true });
  await customToggle.click();
  const input = popup.getByLabel('Minutes to add');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('10');
  await expect(customToggle).toHaveAttribute('aria-expanded', 'true');

  // Out-of-range and fractional values disable Add time and show the range error.
  const addTime = popup.getByRole('button', { name: 'Add time' });
  for (const bad of ['0', '121', '2.5']) {
    await input.fill(bad);
    await expect(addTime).toBeDisabled();
    await expect(popup.locator('.extend-form .error')).toHaveText('1–120 minutes');
  }

  // Escape closes the form without extending and returns focus to Custom.
  await input.press('Escape');
  await expect(popup.locator('#custom-extend-form')).toHaveCount(0);
  await expect(customToggle).toBeFocused();
  await expect(customToggle).toHaveAttribute('aria-expanded', 'false');
  const before = await getState(popup);
  expect(before.session?.extendedMs).toBe(0);

  // Adding a custom amount works while paused and keeps the clock paused.
  await customToggle.click();
  await popup.getByLabel('Minutes to add').fill('7');
  await popup.getByRole('button', { name: 'Add time' }).click();
  await expect
    .poll(async () => (await getState(popup)).session?.extendedMs, { timeout: 5_000 })
    .toBe(7 * MIN);
  const after = await getState(popup);
  expect(after.session?.status).toBe('paused');
  expect((after.session?.remainingMs ?? 0) - (before.session?.remainingMs ?? 0)).toBe(7 * MIN);
  await expect(popup.locator('#custom-extend-form')).toHaveCount(0);
  await expect(customToggle).toBeFocused();

  // The extended session resumes normally.
  await popup.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(popup.locator('.status-chip')).toHaveText('Focusing');
  const resumed = await getState(popup);
  expect(resumed.session?.status).toBe('running');
  expect(resumed.session?.endsAt).toBeTruthy();

  await popup.getByRole('button', { name: 'End session', exact: true }).click();
  await popup.locator('.confirm').getByRole('button', { name: 'End session' }).click();
  await expect(popup.locator('.idle-title')).toBeVisible();
});

test('popup edits the focus topic mid-session without disturbing the clock', async ({
  context,
  extensionId,
  server,
}) => {
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const popup = await openExtensionPage(context, extensionId, 'popup.html');

  // Starting without a topic falls back to "Focus" and can be renamed later.
  await popup.getByRole('button', { name: 'Start focus session' }).click();
  await expect(popup.locator('.goal')).toHaveText('Focus');
  await waitForShield(other, FIXTURE_HOSTS.b);
  const before = await getState(popup);

  // Running state shows no live dot on the status chip.
  await expect(popup.locator('.status-chip')).toHaveText('Focusing');
  await expect(popup.locator('.status-chip .status-dot')).toHaveCount(0);
  await expect(popup.locator('.borrow-dot')).toHaveCount(0);

  await popup.getByRole('button', { name: 'Edit focus topic' }).click();
  const editInput = popup.getByLabel('Focus topic');
  await expect(editInput).toBeFocused();
  await expect(editInput).toHaveValue('Focus');

  // Escape cancels without changing the topic.
  await editInput.fill('Discarded topic');
  await editInput.press('Escape');
  await expect(popup.locator('.goal')).toHaveText('Focus');
  await expect(popup.getByRole('button', { name: 'Edit focus topic' })).toBeFocused();

  // Saving trims the topic, updates the popup and the frozen shield, and keeps the clock.
  await popup.getByRole('button', { name: 'Edit focus topic' }).click();
  await popup.getByLabel('Focus topic').fill('  Draft the Q3   report ');
  await popup.getByLabel('Focus topic').press('Enter');
  await expect(popup.locator('.goal')).toHaveText('Draft the Q3 report');
  await expect(popup.getByRole('button', { name: 'Edit focus topic' })).toBeFocused();
  await expect(other.locator('.shield-goal')).toContainText('Draft the Q3 report');

  const after = await getState(popup);
  expect(after.session?.goal).toBe('Draft the Q3 report');
  expect(after.session?.endsAt).toBe(before.session?.endsAt);
  expect(after.session?.status).toBe('running');

  // Blank topics cannot be saved; the Paused chip keeps its dot.
  await popup.getByRole('button', { name: 'Edit focus topic' }).click();
  await popup.getByLabel('Focus topic').fill('   ');
  await expect(popup.getByRole('button', { name: 'Save' })).toBeDisabled();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await popup.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(popup.locator('.status-chip')).toHaveText('Paused');
  await expect(popup.locator('.status-chip .status-dot')).toHaveCount(1);

  await popup.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(popup.locator('.status-chip .status-dot')).toHaveCount(0);

  const ended = await send<AppState>(popup, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
  await waitForFixture(other, FIXTURE_HOSTS.b);
});

test('shield page offers a way back to the focus tab and explains a finished session', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);

  const started = await startSession(control, {
    goal: 'Back to work',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);

  // Use a second window's shield to be sure the button works while the focus tab is elsewhere.
  await other.getByRole('button', { name: 'Back to focus tab' }).click();
  await expect
    .poll(async () => {
      const active = await control.evaluate(async () => {
        const chromeApi = (globalThis as unknown as {
          chrome: { tabs: { query: (q: object) => Promise<Array<{ active: boolean; id?: number }>> } };
        }).chrome;
        const tabs = await chromeApi.tabs.query({ active: true, lastFocusedWindow: true });
        return tabs[0]?.id ?? -1;
      });
      return active;
    }, { timeout: 5_000 })
    .toBe(focusId);

  // A shield page opened after the session has ended explains what happened and
  // links back to the page it is hiding.
  const ended = await send<AppState>(control, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
  await waitForFixture(other, FIXTURE_HOSTS.b);

  const originalUrl = server.url(FIXTURE_HOSTS.b);
  await other.goto(
    `chrome-extension://${extensionId}/shield.html#${encodeURIComponent(originalUrl)}`,
  );
  await expect(other.locator('.shield-title')).toHaveText('This session has ended.');
  await expect(other.locator('.shield-sub')).toContainText(FIXTURE_HOSTS.b);
  const returnLink = other.getByRole('link', { name: 'Return to the page' });
  await expect(returnLink).toBeVisible();
  await Promise.all([
    other.waitForURL(new RegExp(FIXTURE_HOSTS.b.replace(/\./g, '\\.'))),
    returnLink.click(),
  ]);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  expect(focus.url()).toContain(FIXTURE_HOSTS.a);
});
