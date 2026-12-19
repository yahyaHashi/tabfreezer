/** Shared domain types for TabFreezer. */

export type SessionStatus = 'running' | 'paused';

/** Appearance preference: follow the operating system, or force light or dark. */
export type Appearance = 'system' | 'light' | 'dark';

export interface Borrow {
  tabId: number;
  /** Host shown in the UI, captured when the tab was borrowed. */
  host: string;
  expiresAt: number;
}

export interface Session {
  id: string;
  goal: string;
  status: SessionStatus;
  startedAt: number;
  /** Wall-clock end time while running; null while paused. */
  endsAt: number | null;
  /** Remaining time at the last heartbeat. Authoritative while paused. */
  remainingMs: number;
  /** True when the session was paused automatically because a tab is borrowed. */
  autoPaused: boolean;
  /** When remainingMs was last refreshed. */
  updatedAt: number;
  /** Duration chosen at the start. */
  durationMs: number;
  /** Total time added with Extend. */
  extendedMs: number;
  focusTabId: number;
  focusWindowId: number | null;
  borrow: Borrow | null;
  thawCount: number;
  resistedCount: number;
  /** tabId -> last time a shield view was counted, used for debouncing. */
  shieldPings: Record<string, number>;
}

export type EndReason =
  | 'timer-complete'
  | 'ended-early'
  | 'focus-tab-closed'
  | 'recovered-expired';

export interface HistoryEntry {
  id: string;
  goal: string;
  startedAt: number;
  endedAt: number;
  plannedMs: number;
  focusedMs: number;
  completed: boolean;
  reason: EndReason;
  thawCount: number;
  resistedCount: number;
}

export interface Settings {
  allowlist: string[];
  notifications: boolean;
  /** Play the bundled end-of-session and end-of-borrow chimes. */
  sounds: boolean;
  appearance: Appearance;
  onboardingComplete: boolean;
}

/** Session shape safe to send to the UI. */
export interface SessionView {
  id: string;
  goal: string;
  status: SessionStatus;
  startedAt: number;
  endsAt: number | null;
  remainingMs: number;
  autoPaused: boolean;
  durationMs: number;
  extendedMs: number;
  focusTabId: number;
  borrow: Borrow | null;
  thawCount: number;
  resistedCount: number;
}

export interface AppState {
  session: SessionView | null;
  settings: Settings;
  frozenCount: number;
  /** Server-side clock so the UI can correct for drift. */
  now: number;
  lastSession: HistoryEntry | null;
  todayFocusMs: number;
  todaySessions: number;
  version: string;
}

export interface ShieldInfo {
  active: boolean;
  goal: string | null;
  status: SessionStatus | null;
  endsAt: number | null;
  remainingMs: number;
  autoPaused: boolean;
  host: string;
  originalUrl: string | null;
  borrowed: boolean;
  /** Host and deadline of whichever tab is currently borrowed, if any. */
  borrowHost: string | null;
  borrowExpiresAt: number | null;
  frozenCount: number;
  focusAvailable: boolean;
  now: number;
}

export interface StartSessionInput {
  goal: string;
  durationMs: number;
  focusTabId?: number;
  focusWindowId?: number | null;
}

export interface HistoryPayload {
  entries: HistoryEntry[];
  now: number;
}

export type Response<T> = { ok: true; data: T } | { ok: false; error: string };
