import {
  closeOnboardingPages,
  expect,
  getState,
  openExtensionPage,
  test,
} from './helpers';

test('opens the quick tour on first install and renders the popup', async ({ context, extensionId }) => {
  await expect
    .poll(() => context.pages().some((page) => page.url().includes('onboarding.html')), {
      timeout: 15_000,
    })
    .toBe(true);

  const onboarding = context.pages().find((page) => page.url().includes('onboarding.html'));
  expect(onboarding).toBeTruthy();
  await expect(onboarding!.locator('.onboard-title')).toContainText('Focus on one tab.');

  await closeOnboardingPages(context);

  const popup = await openExtensionPage(context, extensionId, 'popup.html');
  await expect(popup.locator('.idle-title')).toHaveText('What are you focusing on?');
  await expect(popup.locator('.brand-name')).toHaveText('TabFreezer');

  const state = await getState(popup);
  expect(state.session).toBeNull();
  expect(state.settings.allowlist).toEqual([
    'mail.google.com',
    'calendar.google.com',
    'docs.google.com',
    'localhost',
    '127.0.0.1',
  ]);
  expect(state.settings.notifications).toBe(true);
  expect(state.settings.sounds).toBe(true);
  expect(state.version).toBe('0.1.1');

  // Appearance follows the operating system's colour scheme through CSS tokens.
  const readTheme = () =>
    popup.evaluate(() => ({
      scheme: getComputedStyle(document.documentElement).colorScheme,
      text: getComputedStyle(document.body).color,
    }));

  await popup.emulateMedia({ colorScheme: 'dark' });
  expect(await readTheme()).toEqual({ scheme: 'dark', text: 'rgb(233, 242, 250)' });

  await popup.emulateMedia({ colorScheme: 'light' });
  expect(await readTheme()).toEqual({ scheme: 'light', text: 'rgb(16, 35, 58)' });
});
