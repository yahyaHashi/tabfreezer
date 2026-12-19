import {
  FIXTURE_HOSTS,
  expect,
  getState,
  hasOffscreenDocument,
  holdToThaw,
  openExtensionPage,
  openFixturePage,
  readLocal,
  send,
  sendSoundMessage,
  startSession,
  tabIdByPath,
  test,
  updateSettings,
  waitForFixture,
  waitForShield,
  writeLocal,
} from './helpers';
import type { AppState, Session } from '../../src/lib/types';
import { STORAGE_KEYS } from '../../src/lib/constants';

const MIN = 60_000;

test('plays the bundled chime when a focus session ends, unless sounds are off', async ({
  context,
  extensionId,
  server,
}) => {
  const control = await openExtensionPage(context, extensionId, 'popup.html');
  const focus = await openFixturePage(context, server.url(FIXTURE_HOSTS.a));
  const other = await openFixturePage(context, server.url(FIXTURE_HOSTS.b));
  const focusId = await tabIdByPath(control, FIXTURE_HOSTS.a);

  // Sounds default to on and no audio page exists until a sound is needed.
  expect((await getState(control)).settings.sounds).toBe(true);
  expect(await hasOffscreenDocument(control)).toBe(false);

  // With sounds off, ending a session plays nothing and opens no audio page.
  await updateSettings(control, { sounds: false });
  await startSession(control, { goal: 'Muted session', durationMs: 25 * MIN, focusTabId: focusId });
  await waitForShield(other, FIXTURE_HOSTS.b);
  const muted = await send<AppState>(control, { type: 'tf:end-session' });
  expect(muted.ok).toBe(true);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await control.waitForTimeout(700);
  expect(await hasOffscreenDocument(control)).toBe(false);

  // Turn sounds back on and let a session finish: the chime goes through the
  // offscreen audio page and the bundled WAV plays.
  await updateSettings(control, { sounds: true });
  const restarted = await startSession(control, {
    goal: 'Chimed session',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  expect(restarted.ok).toBe(true);
  await waitForShield(other, FIXTURE_HOSTS.b);
  const stored = await readLocal<Session>(control, STORAGE_KEYS.session);
  await writeLocal(control, STORAGE_KEYS.session, {
    ...stored!,
    endsAt: Date.now() + 800,
  });
  await expect
    .poll(async () => (await getState(control)).session, { timeout: 15_000 })
    .toBeNull();
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await expect.poll(async () => hasOffscreenDocument(control), { timeout: 5_000 }).toBe(true);

  // The offscreen page accepts the play request and confirms playback.
  await expect
    .poll(async () => (await sendSoundMessage(control, 'session-end'))?.ok, { timeout: 5_000 })
    .toBe(true);
  const reply = await sendSoundMessage(control, 'borrow-end');
  expect(reply?.ok).toBe(true);
  expect(reply?.played).toBe(true);
  expect(focus.url()).toContain(FIXTURE_HOSTS.a);
});

test('plays the chime when borrowed time expires and the tab freezes again', async ({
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
    goal: 'Borrow chime',
    durationMs: 25 * MIN,
    focusTabId: focusId,
  });
  await waitForShield(other, FIXTURE_HOSTS.b);
  await holdToThaw(other);
  await waitForFixture(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow?.tabId, { timeout: 10_000 })
    .toBe(otherId);

  // Borrowing itself is silent: no offscreen audio page yet.
  expect(await hasOffscreenDocument(control)).toBe(false);

  // Move the borrow deadline close; expiry re-freezes the tab and plays the chime.
  const stored = await readLocal<Session>(control, STORAGE_KEYS.session);
  await writeLocal(control, STORAGE_KEYS.session, {
    ...stored!,
    borrow: { ...stored!.borrow!, expiresAt: Date.now() + 1_500 },
  });
  await getState(control); // resyncs the borrow alarm to the shorter deadline

  await waitForShield(other, FIXTURE_HOSTS.b);
  await expect
    .poll(async () => (await getState(control)).session?.borrow, { timeout: 20_000 })
    .toBeNull();
  await expect.poll(async () => hasOffscreenDocument(control), { timeout: 5_000 }).toBe(true);
  expect(focus.url()).toContain(FIXTURE_HOSTS.a);
});
