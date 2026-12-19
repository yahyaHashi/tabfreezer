/**
 * Hidden audio page used on Chrome, where the MV3 service worker has no DOM.
 * It plays the bundled chimes on request from the background controller.
 */
import { browser } from 'wxt/browser';
import { isAlertSound, SOUND_FILES, SOUND_MESSAGE_TYPE, type AlertSound } from '@/lib/sounds';

let current: HTMLAudioElement | null = null;

async function play(sound: AlertSound): Promise<boolean> {
  if (current) {
    current.pause();
    current = null;
  }
  const audio = new Audio(browser.runtime.getURL(SOUND_FILES[sound]));
  audio.preload = 'auto';
  audio.volume = 0.9;
  current = audio;
  try {
    await audio.play();
    return true;
  } catch {
    if (current === audio) current = null;
    return false;
  }
}

browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const data = message as { type?: unknown; sound?: unknown } | null;
  if (!data || data.type !== SOUND_MESSAGE_TYPE || !isAlertSound(data.sound)) return undefined;
  const sound = data.sound;
  void play(sound).then(
    (played) => sendResponse({ ok: true, played }),
    () => sendResponse({ ok: false, played: false }),
  );
  return true;
});
