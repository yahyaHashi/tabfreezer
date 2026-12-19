/**
 * Pure session state machine. No browser APIs live here so every rule is
 * unit-testable with an explicit clock.
 */
import {
  EXTEND_MAX_MINUTES,
  EXTEND_MIN_MINUTES,
  GOAL_MAX_LENGTH,
  MAX_SESSION_MS,
  MIN_SESSION_MS,
  SHIELD_PING_DEBOUNCE_MS,
} from './constants';
import type { EndReason, HistoryEntry, Session } from './types';

export interface CreateSessionInput {
  goal: string;
  durationMs: number;
  focusTabId: number;
  focusWindowId: number | null;
}

export function normalizeGoal(raw: string): string {
  const goal = raw.replace(/\s+/g, ' ').trim().slice(0, GOAL_MAX_LENGTH).trim();
  return goal || 'Focus';
}

export function isValidDuration(durationMs: number): boolean {
  return Number.isFinite(durationMs) && durationMs >= MIN_SESSION_MS && durationMs <= MAX_SESSION_MS;
}

export function isValidExtension(deltaMs: number): boolean {
  return (
    Number.isFinite(deltaMs) &&
    deltaMs >= EXTEND_MIN_MINUTES * 60_000 &&
    deltaMs <= EXTEND_MAX_MINUTES * 60_000
  );
}

export function makeId(now: number): string {
  return `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function totalPlannedMs(session: Session): number {
  return session.durationMs + session.extendedMs;
}

export function remainingAt(session: Session, now: number): number {
  if (session.status === 'paused') return Math.max(0, session.remainingMs);
  return Math.max(0, (session.endsAt ?? now) - now);
}

export function createSession(input: CreateSessionInput, now: number): Session {
  return {
    id: makeId(now),
    goal: normalizeGoal(input.goal),
    status: 'running',
    startedAt: now,
    endsAt: now + input.durationMs,
    remainingMs: input.durationMs,
    autoPaused: false,
    updatedAt: now,
    durationMs: input.durationMs,
    extendedMs: 0,
    focusTabId: input.focusTabId,
    focusWindowId: input.focusWindowId,
    borrow: null,
    thawCount: 0,
    resistedCount: 0,
    shieldPings: {},
  };
}

/** Rename the focus topic of a live session without touching its clock or state. */
export function renameSession(session: Session, rawGoal: string): Session {
  const goal = normalizeGoal(rawGoal);
  if (goal === session.goal) return session;
  return { ...session, goal };
}

/** Refresh the heartbeat; `completed` means the timer has run out. */
export function tickSession(session: Session, now: number): { session: Session; completed: boolean } {
  // A borrowed tab freezes the focus clock even if the stored session still
  // claims to be running.
  if (session.borrow || session.status === 'paused' || session.endsAt === null) {
    return { session, completed: false };
  }
  const remaining = session.endsAt - now;
  if (remaining <= 0) {
    return { session, completed: true };
  }
  if (session.remainingMs === remaining && session.updatedAt === now) {
    return { session, completed: false };
  }
  return { session: { ...session, remainingMs: remaining, updatedAt: now }, completed: false };
}

export function pauseSession(session: Session, now: number): Session {
  if (session.status === 'paused') {
    // Pausing an auto-paused (borrow) session by hand means it should stay
    // paused after the borrow ends.
    return session.autoPaused ? { ...session, autoPaused: false, updatedAt: now } : session;
  }
  const remaining = remainingAt(session, now);
  return {
    ...session,
    status: 'paused',
    endsAt: null,
    remainingMs: remaining,
    autoPaused: false,
    updatedAt: now,
  };
}

export function resumeSession(session: Session, now: number): Session {
  // The focus clock cannot run while a tab is borrowed.
  if (session.status === 'running' || session.borrow) return session;
  const remaining = Math.max(0, session.remainingMs);
  return {
    ...session,
    status: 'running',
    endsAt: now + remaining,
    remainingMs: remaining,
    autoPaused: false,
    updatedAt: now,
  };
}

export function extendSession(session: Session, deltaMs: number, now: number): Session {
  if (!isValidExtension(deltaMs)) return session;
  // Borrowed sessions count as paused, even if stale state says otherwise.
  if (session.status === 'running' && !session.borrow) {
    const endsAt = (session.endsAt ?? now) + deltaMs;
    return {
      ...session,
      endsAt,
      remainingMs: Math.max(0, endsAt - now),
      extendedMs: session.extendedMs + deltaMs,
      updatedAt: now,
    };
  }
  return {
    ...session,
    remainingMs: session.remainingMs + deltaMs,
    extendedMs: session.extendedMs + deltaMs,
    updatedAt: now,
  };
}

/**
 * While a tab is borrowed the focus clock must never run. Older builds (or a
 * state written mid-upgrade) could leave a borrowed session marked running;
 * fold it into the same auto-pause as a fresh borrow so the focus countdown
 * stops and only the borrow timer keeps counting.
 */
export function suspendBorrowedClock(session: Session, now: number): Session {
  if (!session.borrow || session.status !== 'running') return session;
  const remaining = Math.max(0, (session.endsAt ?? now) - now);
  return {
    ...session,
    status: 'paused',
    endsAt: null,
    remainingMs: remaining,
    autoPaused: true,
    updatedAt: now,
  };
}

export interface BorrowResult {
  session: Session;
  /** Tab that was borrowed before this call and must be re-frozen. */
  previousTabId: number | null;
  changed: boolean;
}

export function startBorrow(
  session: Session,
  tabId: number,
  host: string,
  now: number,
  borrowMs: number,
): BorrowResult {
  if (session.borrow && session.borrow.tabId === tabId) {
    return { session, previousTabId: null, changed: false };
  }
  const previousTabId = session.borrow?.tabId ?? null;
  // Borrowing stops the focus clock: the borrowed time is not charged against
  // the session, and the clock resumes from here when the borrow ends. If the
  // user had paused by hand, borrowing does not take over the auto-resume.
  const base: Session =
    session.status === 'running'
      ? {
          ...session,
          status: 'paused',
          endsAt: null,
          remainingMs: remainingAt(session, now),
          autoPaused: true,
          updatedAt: now,
        }
      : session;
  return {
    session: {
      ...base,
      borrow: { tabId, host, expiresAt: now + borrowMs },
      thawCount: session.thawCount + 1,
      shieldPings: withoutPing(session.shieldPings, tabId),
    },
    previousTabId,
    changed: true,
  };
}

/**
 * End the active borrow. If the focus clock was auto-paused for the borrow it
 * resumes from the remaining time; a session paused by hand stays paused.
 */
export function clearBorrow(session: Session, now: number): Session {
  if (!session.borrow) return session;
  const cleared: Session = { ...session, borrow: null };
  if (cleared.status === 'paused' && cleared.autoPaused) {
    const remaining = Math.max(0, cleared.remainingMs);
    return {
      ...cleared,
      status: 'running',
      endsAt: now + remaining,
      remainingMs: remaining,
      autoPaused: false,
      updatedAt: now,
    };
  }
  return cleared;
}

export function expireBorrow(
  session: Session,
  now: number,
): { session: Session; expiredTabId: number | null } {
  if (!session.borrow || session.borrow.expiresAt > now) {
    return { session, expiredTabId: null };
  }
  return { session: clearBorrow(session, now), expiredTabId: session.borrow.tabId };
}

/**
 * Count a distraction intercepted: the shield page became visible.
 * Repeated views of the same tab within the debounce window count once.
 */
export function recordShieldPing(
  session: Session,
  tabId: number,
  now: number,
  debounceMs: number = SHIELD_PING_DEBOUNCE_MS,
): Session {
  const key = String(tabId);
  const last = session.shieldPings[key];
  if (last !== undefined && now - last < debounceMs) return session;

  const shieldPings: Record<string, number> = withoutPing(session.shieldPings, tabId);
  shieldPings[key] = now;
  return { ...session, resistedCount: session.resistedCount + 1, shieldPings };
}

/** Forget ping bookkeeping for a tab that is no longer on ice. */
export function withoutPing(pings: Record<string, number>, tabId: number): Record<string, number> {
  const key = String(tabId);
  if (!(key in pings)) return pings;
  const next = { ...pings };
  delete next[key];
  return next;
}

/**
 * After a browser restart, the clock was stopped while the browser was closed:
 * resume from the last stored heartbeat, never from the wall-clock deadline.
 */
export function recoverSession(
  session: Session,
  now: number,
): { session: Session; expired: boolean } {
  if (session.status === 'paused') {
    if (!session.autoPaused) return { session, expired: false };
    // The borrow did not survive the restart, so its auto-pause ends too.
    const total = totalPlannedMs(session);
    const remaining = Math.min(total, Math.max(0, session.remainingMs));
    if (remaining <= 0) return { session, expired: true };
    return {
      session: {
        ...session,
        status: 'running',
        endsAt: now + remaining,
        remainingMs: remaining,
        autoPaused: false,
        updatedAt: now,
      },
      expired: false,
    };
  }
  const total = totalPlannedMs(session);
  const remaining = Math.min(total, Math.max(0, session.remainingMs));
  if (remaining <= 0) return { session, expired: true };
  return {
    session: { ...session, endsAt: now + remaining, remainingMs: remaining, updatedAt: now },
    expired: false,
  };
}

export function finishSession(
  session: Session,
  now: number,
  reason: EndReason,
): { session: null; entry: HistoryEntry } {
  const plannedMs = totalPlannedMs(session);
  const remaining = Math.min(plannedMs, remainingAt(session, now));
  const completed = reason === 'timer-complete';
  const focusedMs = completed ? plannedMs : Math.max(0, plannedMs - remaining);

  return {
    session: null,
    entry: {
      id: session.id,
      goal: session.goal,
      startedAt: session.startedAt,
      endedAt: now,
      plannedMs,
      focusedMs: Math.round(focusedMs),
      completed,
      reason,
      thawCount: session.thawCount,
      resistedCount: session.resistedCount,
    },
  };
}
