import {
  FIXTURE_HOSTS,
  expect,
  getHistory,
  getState,
  openExtensionPage,
  openFixturePage,
  send,
  startSession,
  tabIdByPath,
  test,
  waitForFixture,
  waitForShield,
} from './helpers';
import type { AppState } from '../../src/lib/types';

const MIN = 60_000;

test('options page manages the allowlist, preferences and history', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const options = await openExtensionPage(context, extensionId, 'options.html');

  await expect(options.locator('.page-title')).toHaveText('Settings & history');
  await expect(options.locator('.loading')).toHaveCount(0, { timeout: 10_000 });

  // Default allowlist is shown.
  const list = options.locator('.allow-list');
  for (const entry of [
    'mail.google.com',
    'calendar.google.com',
    'docs.google.com',
    'localhost',
    '127.0.0.1',
  ]) {
    await expect(list.locator('.allow-host', { hasText: new RegExp(`^${entry.replace(/\./g, '\\.')}$`) })).toHaveCount(1);
  }

  // Empty history state.
  await expect(options.locator('.stats-grid .stat-value').first()).toHaveText('0m');
  await expect(options.locator('.chart .bar-col')).toHaveCount(7);
  await expect(options.locator('.empty')).toContainText('No sessions yet');

  // Add a site using a full URL; it is normalized to its hostname.
  await options.locator('#allow-entry').fill('https://docs.example.com/guide');
  await options.getByRole('button', { name: 'Add site' }).click();
  await expect(list.locator('.allow-host', { hasText: 'docs.example.com' })).toHaveCount(1);
  expect((await getState(control)).settings.allowlist).toEqual([
    'mail.google.com',
    'calendar.google.com',
    'docs.google.com',
    'localhost',
    '127.0.0.1',
    'docs.example.com',
  ]);

  // Duplicates and malformed entries are rejected with a message.
  await options.locator('#allow-entry').fill('docs.example.com');
  await options.getByRole('button', { name: 'Add site' }).click();
  await expect(options.locator('.error')).toContainText('already on the list');
  await options.locator('#allow-entry').fill('not a host');
  await options.getByRole('button', { name: 'Add site' }).click();
  await expect(options.locator('.error')).toContainText('Enter a site like');

  // Removing an entry persists.
  await options.getByRole('button', { name: 'Remove docs.example.com from the allowlist' }).click();
  await expect(list.locator('.allow-host', { hasText: 'docs.example.com' })).toHaveCount(0);
  expect((await getState(control)).settings.allowlist).not.toContain('docs.example.com');

  // Reset restores the essentials.
  await options.locator('#allow-entry').fill('news.ycombinator.com');
  await options.getByRole('button', { name: 'Add site' }).click();
  await expect(list.locator('.allow-host', { hasText: 'news.ycombinator.com' })).toHaveCount(1);
  await options.getByRole('button', { name: 'Reset to essentials' }).click();
  await expect(list.locator('.allow-host', { hasText: 'news.ycombinator.com' })).toHaveCount(0);
  await expect(list.locator('.allow-item')).toHaveCount(5);

  // Notification toggle.
  const toggle = options.getByRole('switch', { name: /Notify me about sessions and borrowed tabs/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect((await getState(control)).settings.notifications).toBe(false);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');

  // Sound toggle.
  const soundToggle = options.getByRole('switch', {
    name: /Play a sound when a session or borrowed tab ends/,
  });
  await expect(soundToggle).toHaveAttribute('aria-checked', 'true');
  await soundToggle.click();
  await expect(soundToggle).toHaveAttribute('aria-checked', 'false');
  expect((await getState(control)).settings.sounds).toBe(false);
  await soundToggle.click();
  await expect(soundToggle).toHaveAttribute('aria-checked', 'true');
  expect((await getState(control)).settings.sounds).toBe(true);

  // Run a short session and end it early.
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const started = await startSession(control, {
    goal: 'Review the options page',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);
  await control.waitForTimeout(1100);
  const ended = await send<AppState>(control, { type: 'tf:end-session' });
  expect(ended.ok).toBe(true);
  await waitForFixture(other, FIXTURE_HOSTS.b);

  // History updates live while the options page is open.
  await expect(options.locator('.session-item')).toHaveCount(1);
  await expect(options.locator('.session-goal')).toHaveText('Review the options page');
  await expect(options.locator('.session-item .chip')).toHaveText('Ended early');
  await expect(options.locator('.session-meta')).toContainText('<1m of 25m');
  await expect(options.locator('.stats-grid .stat-value').nth(1)).not.toHaveText('0m');
  expect((await getHistory(control)).entries).toHaveLength(1);

  // Clearing history asks for confirmation and empties everything.
  await options.getByRole('button', { name: 'Clear history' }).click();
  const confirm = options.locator('.confirm-box');
  await expect(confirm).toContainText('Clear all history?');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  expect((await getHistory(control)).entries).toHaveLength(1);

  await options.getByRole('button', { name: 'Clear history' }).click();
  await options.locator('.confirm-box').getByRole('button', { name: 'Clear history' }).click();
  await expect(options.locator('.empty')).toContainText('No sessions yet');
  await expect(options.locator('.session-item')).toHaveCount(0);
  await expect(options.locator('.stats-grid .stat-value').nth(1)).toHaveText('0m');
  expect((await getHistory(control)).entries).toHaveLength(0);
});

test('onboarding tour marks itself complete and can be reopened from options', async ({
  context,
  extensionId,
}) => {
  await expect
    .poll(() => context.pages().some((page) => page.url().includes('onboarding.html')), {
      timeout: 15_000,
    })
    .toBe(true);
  const onboarding = context.pages().find((page) => page.url().includes('onboarding.html'))!;
  await expect(onboarding.locator('.onboard-title')).toContainText('Focus on one tab.');
  await expect(onboarding.locator('.step')).toHaveCount(3);
  await expect(onboarding.locator('.onboard-notes')).toContainText('mail.google.com');
  await expect(onboarding.locator('.onboard-notes')).toContainText('No accounts, no analytics');

  const control = await openExtensionPage(context, extensionId, 'popup.html');
  expect((await getState(control)).settings.onboardingComplete).toBe(false);

  // Clicking the CTA marks onboarding complete. The tour then tries to close its
  // own tab, which only works when it was opened as a regular tab.
  await onboarding.getByRole('button', { name: 'Got it — let’s focus' }).click();
  await expect.poll(async () => (await getState(control)).settings.onboardingComplete).toBe(true);

  // Reopen from options.
  const options = await openExtensionPage(context, extensionId, 'options.html');
  await expect(options.locator('.loading')).toHaveCount(0, { timeout: 10_000 });
  const opened = context.waitForEvent('page', { timeout: 10_000 });
  await options.getByRole('button', { name: 'Open tour' }).click();
  const reopened = await opened;
  await expect(reopened.locator('.onboard-title')).toContainText('Focus on one tab.');
});
