import type { Page } from '@playwright/test';
import {
  FIXTURE_HOSTS,
  closeOnboardingPages,
  endSession,
  expect,
  getState,
  openExtensionPage,
  openFixturePage,
  startSession,
  tabIdByPath,
  test,
  waitForFixture,
  waitForShield,
  writeLocal,
} from './helpers';

const MIN = 60_000;

const readTheme = (page: Page) =>
  page.evaluate(() => ({
    theme: document.documentElement.dataset.theme ?? null,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    text: getComputedStyle(document.body).color,
  }));

const DARK = { scheme: 'dark', text: 'rgb(233, 242, 250)' };
const LIGHT = { scheme: 'light', text: 'rgb(16, 35, 58)' };

test('appearance setting overrides the system theme across popup, options and shield', async ({
  context,
  extensionId,
  server,
}) => {
  await closeOnboardingPages(context);
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const options = await openExtensionPage(context, extensionId, 'options.html');
  await expect(options.locator('.loading')).toHaveCount(0, { timeout: 10_000 });

  const group = options.getByRole('radiogroup', { name: 'Appearance' });
  const systemRadio = group.getByRole('radio', { name: 'System' });
  const lightRadio = group.getByRole('radio', { name: 'Light' });
  const darkRadio = group.getByRole('radio', { name: 'Dark' });

  // Default: "System" follows the operating system's preference on every page.
  expect((await getState(control)).settings.appearance).toBe('system');
  await expect(systemRadio).toHaveAttribute('aria-checked', 'true');
  await expect(lightRadio).toHaveAttribute('aria-checked', 'false');
  await expect(darkRadio).toHaveAttribute('aria-checked', 'false');

  await options.emulateMedia({ colorScheme: 'light' });
  await control.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => readTheme(options)).toEqual({ theme: 'system', ...LIGHT });
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'system', ...LIGHT });

  await options.emulateMedia({ colorScheme: 'dark' });
  await control.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => readTheme(options)).toEqual({ theme: 'system', ...DARK });
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'system', ...DARK });

  // Choose Dark while the OS is light: every open page switches immediately.
  await options.emulateMedia({ colorScheme: 'light' });
  await control.emulateMedia({ colorScheme: 'light' });
  await darkRadio.click();
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('dark');
  await expect(darkRadio).toHaveAttribute('aria-checked', 'true');
  await expect(systemRadio).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => readTheme(options)).toEqual({ theme: 'dark', ...DARK });
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'dark', ...DARK });

  // The saved preference survives a reload of a page.
  await options.reload();
  await expect(options.locator('.loading')).toHaveCount(0, { timeout: 10_000 });
  await expect(darkRadio).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => readTheme(options)).toEqual({ theme: 'dark', ...DARK });

  // A frozen tab's shield page picks up the forced dark theme too.
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  await other.emulateMedia({ colorScheme: 'light' });
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);
  const started = await startSession(control, {
    goal: 'Ship the appearance setting',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(started.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);
  await expect.poll(() => readTheme(other)).toEqual({ theme: 'dark', ...DARK });
  await endSession(control);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await focus.close();
  await other.close();

  // Choose Light while the OS is dark: pages switch to the light palette.
  await options.emulateMedia({ colorScheme: 'dark' });
  await control.emulateMedia({ colorScheme: 'dark' });
  await lightRadio.click();
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('light');
  await expect(lightRadio).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => readTheme(options)).toEqual({ theme: 'light', ...LIGHT });
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'light', ...LIGHT });

  // Back to System: the OS preference takes over again, live.
  await systemRadio.click();
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('system');
  await expect(systemRadio).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'system', ...DARK });
  await control.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'system', ...LIGHT });

  // Keyboard: arrow keys move through the radiogroup, wrap around and persist.
  await options.emulateMedia({ colorScheme: 'light' });
  await systemRadio.focus();
  await systemRadio.press('ArrowRight');
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('light');
  await expect(lightRadio).toBeFocused();
  await expect.poll(() => readTheme(control)).toEqual({ theme: 'light', ...LIGHT });

  await lightRadio.press('ArrowRight');
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('dark');
  await expect(darkRadio).toBeFocused();

  await darkRadio.press('ArrowRight');
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('system');
  await expect(systemRadio).toBeFocused();

  await systemRadio.press('ArrowLeft');
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('dark');
  await expect(darkRadio).toBeFocused();

  await systemRadio.click();
  await expect.poll(async () => (await getState(control)).settings.appearance).toBe('system');

  // A malformed stored value is treated as System rather than breaking the UI.
  const stored = await getState(control);
  await writeLocal(control, 'tf_settings_v1', { ...stored.settings, appearance: 'neon' });
  await options.reload();
  await expect(options.locator('.loading')).toHaveCount(0, { timeout: 10_000 });
  await expect(systemRadio).toHaveAttribute('aria-checked', 'true');
  await options.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => readTheme(options)).toEqual({ theme: 'system', ...LIGHT });
});
