/** Shared definitions for the local end-of-session and end-of-borrow chimes. */

export type AlertSound = 'session-end' | 'borrow-end';

export const ALERT_SOUNDS: readonly AlertSound[] = ['session-end', 'borrow-end'];

/** Extension-root paths bundled with the extension. */
export const SOUND_FILES = {
  'session-end': '/sounds/session-end.wav',
  'borrow-end': '/sounds/borrow-end.wav',
} as const satisfies Record<AlertSound, string>;

/** Message the background sends to the offscreen audio page on Chrome. */
export const SOUND_MESSAGE_TYPE = 'tf:play-sound' as const;

export interface SoundMessage {
  type: typeof SOUND_MESSAGE_TYPE;
  sound: AlertSound;
}

export function isAlertSound(value: unknown): value is AlertSound {
  return typeof value === 'string' && (ALERT_SOUNDS as readonly string[]).includes(value);
}
