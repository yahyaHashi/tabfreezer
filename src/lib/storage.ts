/** Thin, typed wrappers around browser.storage. */
import { browser } from 'wxt/browser';
import { APPEARANCES, DEFAULT_SETTINGS, STORAGE_KEYS } from './constants';
import type { Appearance, HistoryEntry, Session, Settings } from './types';
import { normalizeAllowlist } from './urls';

export function normalizeAppearance(raw: unknown): Appearance {
  return APPEARANCES.includes(raw as Appearance) ? (raw as Appearance) : 'system';
}

export function defaultSettings(): Settings {
  return {
    allowlist: [...DEFAULT_SETTINGS.allowlist],
    notifications: DEFAULT_SETTINGS.notifications,
    sounds: DEFAULT_SETTINGS.sounds,
    appearance: DEFAULT_SETTINGS.appearance,
    onboardingComplete: DEFAULT_SETTINGS.onboardingComplete,
  };
}

export function normalizeSettings(raw: unknown): Settings {
  const value = (raw ?? {}) as Partial<Settings>;
  const allowlist = Array.isArray(value.allowlist)
    ? normalizeAllowlist(value.allowlist.filter((item): item is string => typeof item === 'string'))
    : [...DEFAULT_SETTINGS.allowlist];
  return {
    allowlist,
    notifications: typeof value.notifications === 'boolean' ? value.notifications : true,
    sounds: typeof value.sounds === 'boolean' ? value.sounds : true,
    appearance: normalizeAppearance(value.appearance),
    onboardingComplete: value.onboardingComplete === true,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSession(value: unknown): value is Session {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.goal === 'string' &&
    (value.status === 'running' || value.status === 'paused') &&
    typeof value.startedAt === 'number' &&
    (typeof value.endsAt === 'number' || value.endsAt === null) &&
    typeof value.remainingMs === 'number' &&
    typeof value.updatedAt === 'number' &&
    typeof value.durationMs === 'number' &&
    typeof value.extendedMs === 'number' &&
    typeof value.focusTabId === 'number'
  );
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.goal === 'string' &&
    typeof value.startedAt === 'number' &&
    typeof value.endedAt === 'number' &&
    typeof value.plannedMs === 'number' &&
    typeof value.focusedMs === 'number' &&
    typeof value.completed === 'boolean'
  );
}

function sanitizeSession(raw: unknown): Session | null {
  if (!isSession(raw)) return null;
  return {
    ...raw,
    focusWindowId: typeof raw.focusWindowId === 'number' ? raw.focusWindowId : null,
    autoPaused: raw.autoPaused === true,
    borrow:
      isRecord(raw.borrow) &&
      typeof raw.borrow.tabId === 'number' &&
      typeof raw.borrow.host === 'string' &&
      typeof raw.borrow.expiresAt === 'number'
        ? { tabId: raw.borrow.tabId, host: raw.borrow.host, expiresAt: raw.borrow.expiresAt }
        : null,
    thawCount: typeof raw.thawCount === 'number' ? raw.thawCount : 0,
    resistedCount: typeof raw.resistedCount === 'number' ? raw.resistedCount : 0,
    shieldPings: isRecord(raw.shieldPings) ? (raw.shieldPings as Record<string, number>) : {},
  };
}

export async function readSession(): Promise<Session | null> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.session);
  return sanitizeSession(stored[STORAGE_KEYS.session]);
}

export async function writeSession(session: Session | null): Promise<void> {
  if (session === null) {
    await browser.storage.local.remove(STORAGE_KEYS.session);
  } else {
    await browser.storage.local.set({ [STORAGE_KEYS.session]: session });
  }
}

export async function readSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.settings);
  const raw = stored[STORAGE_KEYS.settings];
  if (raw === undefined) {
    const defaults = defaultSettings();
    await writeSettings(defaults);
    return defaults;
  }
  return normalizeSettings(raw);
}

export async function writeSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.settings]: settings });
}

export async function readHistory(): Promise<HistoryEntry[]> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.history);
  const raw = stored[STORAGE_KEYS.history];
  if (!Array.isArray(raw)) return [];
  return raw.filter(isHistoryEntry);
}

export async function writeHistory(entries: HistoryEntry[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.history]: entries });
}

export interface LiveMarker {
  supported: boolean;
  id: string | null;
}

/**
 * storage.session lives only as long as the browser process. A missing or
 * different marker while a session is running means the browser restarted.
 */
export async function readLiveMarker(): Promise<LiveMarker> {
  try {
    const area = (browser.storage as { session?: typeof browser.storage.local }).session;
    if (!area) return { supported: false, id: null };
    const stored = await area.get(STORAGE_KEYS.live);
    const value: unknown = stored[STORAGE_KEYS.live];
    const id = isRecord(value) && typeof value.id === 'string' ? value.id : null;
    return { supported: true, id };
  } catch {
    return { supported: false, id: null };
  }
}

export async function writeLiveMarker(id: string): Promise<void> {
  try {
    const area = (browser.storage as { session?: typeof browser.storage.local }).session;
    if (!area) return;
    await area.set({ [STORAGE_KEYS.live]: { id } });
  } catch {
    // storage.session is optional; the session still works, restart recovery just pauses.
  }
}

export async function clearLiveMarker(): Promise<void> {
  try {
    const area = (browser.storage as { session?: typeof browser.storage.local }).session;
    if (!area) return;
    await area.remove(STORAGE_KEYS.live);
  } catch {
    // ignore
  }
}
