/** Storage keys and tunable constants shared by the background and the UI. */
import type { Appearance } from './types';

export const STORAGE_KEYS = {
  session: 'tf_session_v1',
  settings: 'tf_settings_v1',
  history: 'tf_history_v1',
  /** In-memory marker used to detect a browser restart. */
  live: 'tf_live_v1',
} as const;

export const ALARMS = {
  end: 'tf-end',
  borrow: 'tf-borrow',
  borrowWarn: 'tf-borrow-warn',
  heartbeat: 'tf-heartbeat',
} as const;

export const NOTIFICATION_IDS = {
  borrow: 'tf-borrow',
  borrowWarn: 'tf-borrow-warn',
} as const;

export const BORROW_MS = 5 * 60_000;
/** Fire a "one minute left" warning this long before the borrow expires. */
export const BORROW_WARN_MS = 60_000;
export const HOLD_MS = 2_000;

export const BADGE_COLORS = {
  focus: '#2f6fb0',
  paused: '#5b6b7c',
  borrow: '#c2741a',
} as const;

export const MIN_SESSION_MS = 60_000;
export const MAX_SESSION_MS = 10 * 60 * 60_000;

export const PRESET_MINUTES = [25, 50, 90] as const;
export const EXTEND_MINUTES = [5, 15, 25] as const;
/** Custom extensions accept whole minutes in this range. */
export const EXTEND_MIN_MINUTES = 1;
export const EXTEND_MAX_MINUTES = 120;

export const DEFAULT_ALLOWLIST = [
  'mail.google.com',
  'calendar.google.com',
  'docs.google.com',
  'localhost',
  '127.0.0.1',
];

export const APPEARANCES: readonly Appearance[] = ['system', 'light', 'dark'];

export const DEFAULT_SETTINGS = {
  allowlist: [...DEFAULT_ALLOWLIST],
  notifications: true,
  sounds: true,
  appearance: 'system' as Appearance,
  onboardingComplete: false,
};

/** Browsers clamp this to 30s (Chrome) or 1 minute (Firefox). */
export const HEARTBEAT_MINUTES = 0.5;

export const HISTORY_RETENTION_DAYS = 90;
export const HISTORY_MAX_ENTRIES = 500;

export const SHIELD_PING_DEBOUNCE_MS = 2_000;

export const SHIELD_PAGE = 'shield.html';
export const ONBOARDING_PAGE = 'onboarding.html';
export const OPTIONS_PAGE = 'options.html';

export const GOAL_MAX_LENGTH = 80;
