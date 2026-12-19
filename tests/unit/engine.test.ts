import { describe, expect, it } from 'vitest';
import {
  clearBorrow,
  createSession,
  expireBorrow,
  extendSession,
  finishSession,
  isValidDuration,
  isValidExtension,
  normalizeGoal,
  pauseSession,
  recordShieldPing,
  recoverSession,
  remainingAt,
  renameSession,
  resumeSession,
  startBorrow,
  suspendBorrowedClock,
  tickSession,
  totalPlannedMs,
  withoutPing,
} from '../../src/lib/engine';
import { BORROW_MS, MAX_SESSION_MS, MIN_SESSION_MS, SHIELD_PING_DEBOUNCE_MS } from '../../src/lib/constants';

const NOW = 1_700_000_000_000;
const MIN = 60_000;

function makeSession(overrides: Partial<Parameters<typeof createSession>[0]> = {}) {
  return createSession(
    { goal: 'Write the report', durationMs: 25 * MIN, focusTabId: 10, focusWindowId: 1, ...overrides },
    NOW,
  );
}

describe('normalizeGoal', () => {
  it('collapses whitespace and trims', () => {
    expect(normalizeGoal('  Write   the\nreport  ')).toBe('Write the report');
  });

  it('falls back to Focus when empty', () => {
    expect(normalizeGoal('')).toBe('Focus');
    expect(normalizeGoal('    ')).toBe('Focus');
  });

  it('caps length at 80 characters', () => {
    const goal = normalizeGoal('a'.repeat(200));
    expect(goal).toHaveLength(80);
  });
});

describe('validation', () => {
  it('accepts durations between 1 minute and 10 hours', () => {
    expect(isValidDuration(MIN_SESSION_MS)).toBe(true);
    expect(isValidDuration(25 * MIN)).toBe(true);
    expect(isValidDuration(MAX_SESSION_MS)).toBe(true);
    expect(isValidDuration(MIN_SESSION_MS - 1)).toBe(false);
    expect(isValidDuration(MAX_SESSION_MS + 1)).toBe(false);
    expect(isValidDuration(Number.NaN)).toBe(false);
    expect(isValidDuration(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('accepts extensions between 1 and 120 minutes', () => {
    expect(isValidExtension(5 * MIN)).toBe(true);
    expect(isValidExtension(MIN)).toBe(true);
    expect(isValidExtension(120 * MIN)).toBe(true);
    expect(isValidExtension(30_000)).toBe(false);
    expect(isValidExtension(121 * MIN)).toBe(false);
    expect(isValidExtension(-5 * MIN)).toBe(false);
    expect(isValidExtension(Number.NaN)).toBe(false);
  });
});

describe('createSession', () => {
  it('starts running with a wall-clock deadline', () => {
    const session = makeSession();
    expect(session.status).toBe('running');
    expect(session.startedAt).toBe(NOW);
    expect(session.endsAt).toBe(NOW + 25 * MIN);
    expect(session.remainingMs).toBe(25 * MIN);
    expect(session.extendedMs).toBe(0);
    expect(session.focusTabId).toBe(10);
    expect(session.borrow).toBeNull();
    expect(session.thawCount).toBe(0);
    expect(session.resistedCount).toBe(0);
    expect(session.id).toBeTruthy();
  });

  it('normalizes the goal', () => {
    expect(makeSession({ goal: '  Deep   work ' }).goal).toBe('Deep work');
    expect(makeSession({ goal: '' }).goal).toBe('Focus');
  });
});

describe('ticking', () => {
  it('refreshes the heartbeat while running', () => {
    const session = makeSession();
    const { session: next, completed } = tickSession(session, NOW + 10_000);
    expect(completed).toBe(false);
    expect(next.remainingMs).toBe(25 * MIN - 10_000);
    expect(next.updatedAt).toBe(NOW + 10_000);
    expect(next.endsAt).toBe(session.endsAt);
  });

  it('reports completion once the deadline is reached', () => {
    const session = makeSession();
    expect(tickSession(session, NOW + 25 * MIN).completed).toBe(true);
    expect(tickSession(session, NOW + 26 * MIN).completed).toBe(true);
    expect(tickSession(session, NOW + 25 * MIN - 1).completed).toBe(false);
  });

  it('does not tick or complete a paused session', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    const { session: next, completed } = tickSession(paused, NOW + 500 * MIN);
    expect(completed).toBe(false);
    expect(next).toBe(paused);
  });
});

describe('pause and resume', () => {
  it('freezes the remaining time and clears the deadline', () => {
    const session = makeSession();
    const paused = pauseSession(session, NOW + 5 * MIN);
    expect(paused.status).toBe('paused');
    expect(paused.endsAt).toBeNull();
    expect(paused.remainingMs).toBe(20 * MIN);
    expect(paused.updatedAt).toBe(NOW + 5 * MIN);
    expect(remainingAt(paused, NOW + 900 * MIN)).toBe(20 * MIN);
  });

  it('pausing twice is a no-op', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    expect(pauseSession(paused, NOW + 6 * MIN)).toBe(paused);
  });

  it('resumes from the paused remaining time, not the old deadline', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    const resumedAt = NOW + 60 * MIN;
    const resumed = resumeSession(paused, resumedAt);
    expect(resumed.status).toBe('running');
    expect(resumed.endsAt).toBe(resumedAt + 20 * MIN);
    expect(resumed.remainingMs).toBe(20 * MIN);
    expect(remainingAt(resumed, resumedAt + 3 * MIN)).toBe(17 * MIN);
  });

  it('resuming a running session is a no-op', () => {
    const session = makeSession();
    expect(resumeSession(session, NOW + MIN)).toBe(session);
  });
});

describe('extend', () => {
  it('pushes the deadline while running', () => {
    const session = makeSession();
    const next = extendSession(session, 15 * MIN, NOW + 5 * MIN);
    expect(next.endsAt).toBe(NOW + 40 * MIN);
    expect(next.extendedMs).toBe(15 * MIN);
    expect(next.remainingMs).toBe(35 * MIN);
    expect(totalPlannedMs(next)).toBe(40 * MIN);
  });

  it('adds to remaining time while paused', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    const next = extendSession(paused, 10 * MIN, NOW + 50 * MIN);
    expect(next.status).toBe('paused');
    expect(next.endsAt).toBeNull();
    expect(next.remainingMs).toBe(30 * MIN);
    expect(next.extendedMs).toBe(10 * MIN);
  });

  it('ignores invalid extension amounts', () => {
    const session = makeSession();
    expect(extendSession(session, 0, NOW)).toBe(session);
    expect(extendSession(session, -5 * MIN, NOW)).toBe(session);
    expect(extendSession(session, 500 * MIN, NOW)).toBe(session);
    expect(isValidExtension(MIN)).toBe(true);
    expect(isValidExtension(120 * MIN)).toBe(true);
    expect(isValidExtension(121 * MIN)).toBe(false);
    expect(isValidExtension(0.5 * MIN)).toBe(false);
  });
});

describe('renameSession', () => {
  it('normalizes the new topic and leaves the clock untouched', () => {
    const session = makeSession();
    const renamed = renameSession(session, '  Draft   the\nproposal ');
    expect(renamed.goal).toBe('Draft the proposal');
    expect(renamed.endsAt).toBe(session.endsAt);
    expect(renamed.remainingMs).toBe(session.remainingMs);
    expect(renamed.status).toBe(session.status);
    expect(renamed.startedAt).toBe(session.startedAt);
  });

  it('returns the same session when the topic is unchanged', () => {
    const session = makeSession();
    expect(renameSession(session, 'Write the report')).toBe(session);
    expect(renameSession(session, '  Write   the report ')).toBe(session);
  });

  it('falls back to Focus when emptied and caps length', () => {
    const session = makeSession();
    expect(renameSession(session, '   ').goal).toBe('Focus');
    expect(renameSession(session, 'b'.repeat(200)).goal).toHaveLength(80);
  });
});

describe('borrowing a frozen tab', () => {
  it('thaws one tab for five minutes and counts it', () => {
    const session = makeSession();
    const result = startBorrow(session, 22, 'docs.example.com', NOW + MIN, BORROW_MS);
    expect(result.changed).toBe(true);
    expect(result.previousTabId).toBeNull();
    expect(result.session.borrow).toEqual({
      tabId: 22,
      host: 'docs.example.com',
      expiresAt: NOW + MIN + BORROW_MS,
    });
    expect(result.session.thawCount).toBe(1);
  });

  it('borrowing another tab reports the previous tab so it can be re-frozen', () => {
    const first = startBorrow(makeSession(), 22, 'a.test', NOW, BORROW_MS);
    const second = startBorrow(first.session, 33, 'b.test', NOW + MIN, BORROW_MS);
    expect(second.changed).toBe(true);
    expect(second.previousTabId).toBe(22);
    expect(second.session.borrow?.tabId).toBe(33);
    expect(second.session.thawCount).toBe(2);
  });

  it('borrowing the same tab again changes nothing', () => {
    const first = startBorrow(makeSession(), 22, 'a.test', NOW, BORROW_MS);
    const again = startBorrow(first.session, 22, 'a.test', NOW + MIN, BORROW_MS);
    expect(again.changed).toBe(false);
    expect(again.previousTabId).toBeNull();
    expect(again.session).toBe(first.session);
  });

  it('expires the borrow only after its deadline', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW, BORROW_MS).session;
    const early = expireBorrow(borrowed, NOW + BORROW_MS - 1);
    expect(early.expiredTabId).toBeNull();
    expect(early.session).toBe(borrowed);

    const late = expireBorrow(borrowed, NOW + BORROW_MS);
    expect(late.expiredTabId).toBe(22);
    expect(late.session.borrow).toBeNull();
    expect(late.session.thawCount).toBe(1);
  });

  it('expiring with no borrow is a no-op', () => {
    const session = makeSession();
    const result = expireBorrow(session, NOW + 99 * MIN);
    expect(result.expiredTabId).toBeNull();
    expect(result.session).toBe(session);
  });

  it('clears a borrow without touching counters', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW, BORROW_MS).session;
    const cleared = clearBorrow(borrowed, NOW + BORROW_MS);
    expect(cleared.borrow).toBeNull();
    expect(cleared.thawCount).toBe(1);
    expect(clearBorrow(cleared, NOW + BORROW_MS + MIN)).toBe(cleared);
  });
});

describe('borrowing pauses the focus clock', () => {
  it('auto-pauses the clock and freezes the remaining time when a borrow starts', () => {
    const session = makeSession();
    const borrowed = startBorrow(session, 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    expect(borrowed.status).toBe('paused');
    expect(borrowed.autoPaused).toBe(true);
    expect(borrowed.endsAt).toBeNull();
    expect(borrowed.remainingMs).toBe(20 * MIN);
    expect(borrowed.updatedAt).toBe(NOW + 5 * MIN);
    expect(remainingAt(borrowed, NOW + 60 * MIN)).toBe(20 * MIN);
  });

  it('resumes on borrow expiry with the deadline shifted by the borrowed time', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const expired = expireBorrow(borrowed, NOW + 5 * MIN + BORROW_MS);
    expect(expired.expiredTabId).toBe(22);
    expect(expired.session.borrow).toBeNull();
    expect(expired.session.status).toBe('running');
    expect(expired.session.autoPaused).toBe(false);
    expect(expired.session.remainingMs).toBe(20 * MIN);
    expect(expired.session.endsAt).toBe(NOW + 5 * MIN + BORROW_MS + 20 * MIN);
  });

  it('resumes from the actual borrow end when the borrow is cleared early', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const cleared = clearBorrow(borrowed, NOW + 7 * MIN);
    expect(cleared.borrow).toBeNull();
    expect(cleared.status).toBe('running');
    expect(cleared.endsAt).toBe(NOW + 7 * MIN + 20 * MIN);
  });

  it('keeps the clock paused for a single auto-pause when borrowing another tab', () => {
    const first = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const second = startBorrow(first, 33, 'b.test', NOW + 6 * MIN, BORROW_MS).session;
    expect(second.status).toBe('paused');
    expect(second.autoPaused).toBe(true);
    expect(second.remainingMs).toBe(20 * MIN);
    expect(second.endsAt).toBeNull();
    expect(second.borrow?.tabId).toBe(33);
  });

  it('resumes automatically after expiry even when several tabs were borrowed in turn', () => {
    const first = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const second = startBorrow(first, 33, 'b.test', NOW + 6 * MIN, BORROW_MS).session;
    const expired = expireBorrow(second, NOW + 6 * MIN + BORROW_MS);
    expect(expired.session.status).toBe('running');
    expect(expired.session.endsAt).toBe(NOW + 6 * MIN + BORROW_MS + 20 * MIN);
  });

  it('does not resume a session that was paused by hand before borrowing', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    const borrowed = startBorrow(paused, 22, 'a.test', NOW + 10 * MIN, BORROW_MS).session;
    expect(borrowed.status).toBe('paused');
    expect(borrowed.autoPaused).toBe(false);
    expect(borrowed.remainingMs).toBe(20 * MIN);

    const cleared = clearBorrow(borrowed, NOW + 12 * MIN);
    expect(cleared.borrow).toBeNull();
    expect(cleared.status).toBe('paused');
    expect(cleared.endsAt).toBeNull();
    expect(cleared.remainingMs).toBe(20 * MIN);
    expect(cleared.autoPaused).toBe(false);
  });

  it('treats a manual pause during a borrow as a decision to stay paused', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const manual = pauseSession(borrowed, NOW + 6 * MIN);
    expect(manual.autoPaused).toBe(false);
    expect(manual.remainingMs).toBe(20 * MIN);

    const expired = expireBorrow(manual, NOW + 10 * MIN + BORROW_MS);
    expect(expired.session.status).toBe('paused');
    expect(expired.session.endsAt).toBeNull();
    expect(expired.session.remainingMs).toBe(20 * MIN);
  });

  it('auto-pauses a stale borrowed session that was left running', () => {
    const running = makeSession();
    const stale: typeof running = {
      ...running,
      borrow: { tabId: 22, host: 'a.test', expiresAt: NOW + BORROW_MS },
    };
    const suspended = suspendBorrowedClock(stale, NOW + 5 * MIN);
    expect(suspended.status).toBe('paused');
    expect(suspended.autoPaused).toBe(true);
    expect(suspended.endsAt).toBeNull();
    expect(suspended.remainingMs).toBe(20 * MIN);
    expect(suspendBorrowedClock(suspended, NOW + 6 * MIN)).toBe(suspended);
    expect(suspendBorrowedClock(running, NOW + 5 * MIN)).toBe(running);
  });

  it('never ticks or completes the focus clock while a tab is borrowed', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const staleRunning = {
      ...borrowed,
      status: 'running' as const,
      endsAt: NOW + 5 * MIN + 1000,
      remainingMs: 1000,
    };
    const ticked = tickSession(staleRunning, NOW + 5 * MIN + 2000);
    expect(ticked.session).toBe(staleRunning);
    expect(ticked.completed).toBe(false);
  });

  it('refuses to resume while a tab is still borrowed', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    expect(resumeSession(borrowed, NOW + 6 * MIN)).toBe(borrowed);
  });

  it('pausing an auto-paused session by hand keeps it paused after the borrow', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const manual = pauseSession(borrowed, NOW + 5 * MIN + 1000);
    expect(manual.autoPaused).toBe(false);
    expect(pauseSession(manual, NOW + 6 * MIN)).toBe(manual);
  });

  it('does not charge borrowed time to focused time in history', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const whileBorrowed = finishSession(borrowed, NOW + 8 * MIN, 'ended-early');
    expect(whileBorrowed.entry.focusedMs).toBe(5 * MIN);
  });

  it('resumes an auto-paused session after a restart because the borrow is void', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const restartedAt = NOW + 120 * MIN;
    const { session: recovered, expired } = recoverSession(borrowed, restartedAt);
    expect(expired).toBe(false);
    expect(recovered.status).toBe('running');
    expect(recovered.autoPaused).toBe(false);
    expect(recovered.remainingMs).toBe(20 * MIN);
    expect(recovered.endsAt).toBe(restartedAt + 20 * MIN);
  });

  it('keeps a manually paused session paused after a restart', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    const borrowed = startBorrow(paused, 22, 'a.test', NOW + 10 * MIN, BORROW_MS).session;
    const result = recoverSession(borrowed, NOW + 120 * MIN);
    expect(result.session.status).toBe('paused');
    expect(result.session.autoPaused).toBe(false);
    expect(result.session.remainingMs).toBe(20 * MIN);
  });

  it('can extend the session while a borrow holds the clock', () => {
    const borrowed = startBorrow(makeSession(), 22, 'a.test', NOW + 5 * MIN, BORROW_MS).session;
    const extended = extendSession(borrowed, 15 * MIN, NOW + 6 * MIN);
    expect(extended.status).toBe('paused');
    expect(extended.autoPaused).toBe(true);
    expect(extended.remainingMs).toBe(35 * MIN);
    const cleared = clearBorrow(extended, NOW + 10 * MIN);
    expect(cleared.status).toBe('running');
    expect(cleared.endsAt).toBe(NOW + 10 * MIN + 35 * MIN);
  });
});

describe('counting distractions intercepted', () => {
  it('counts a visible shield view once per debounce window', () => {
    const session = makeSession();
    const first = recordShieldPing(session, 7, NOW);
    expect(first.resistedCount).toBe(1);

    const repeat = recordShieldPing(first, 7, NOW + SHIELD_PING_DEBOUNCE_MS - 1);
    expect(repeat).toBe(first);

    const later = recordShieldPing(first, 7, NOW + SHIELD_PING_DEBOUNCE_MS);
    expect(later.resistedCount).toBe(2);
  });

  it('tracks tabs independently', () => {
    const first = recordShieldPing(makeSession(), 7, NOW);
    const second = recordShieldPing(first, 8, NOW + 100);
    expect(second.resistedCount).toBe(2);
    expect(second.shieldPings).toMatchObject({ 7: NOW, 8: NOW + 100 });
  });

  it('forgets a tab when it is thawed or removed', () => {
    const pinged = recordShieldPing(makeSession(), 7, NOW);
    expect(withoutPing(pinged.shieldPings, 7)).toEqual({});
    expect(withoutPing(pinged.shieldPings, 99)).toBe(pinged.shieldPings);

    const borrowed = startBorrow(pinged, 7, 'a.test', NOW + 100, BORROW_MS).session;
    expect(borrowed.shieldPings).toEqual({});
    expect(borrowed.resistedCount).toBe(1);
  });
});

describe('recovery after a browser restart', () => {
  it('resumes from the stored heartbeat rather than the wall-clock deadline', () => {
    const session = makeSession();
    const heartbeat = tickSession(session, NOW + 5 * MIN).session; // 20 minutes left
    const restartedAt = NOW + 300 * MIN; // browser was closed for hours
    const { session: recovered, expired } = recoverSession(heartbeat, restartedAt);
    expect(expired).toBe(false);
    expect(recovered.status).toBe('running');
    expect(recovered.remainingMs).toBe(20 * MIN);
    expect(recovered.endsAt).toBe(restartedAt + 20 * MIN);
    expect(recovered.updatedAt).toBe(restartedAt);
  });

  it('reports expiry when no time was left in the heartbeat', () => {
    const heartbeat = { ...makeSession(), remainingMs: 0 };
    expect(recoverSession(heartbeat, NOW + 999 * MIN).expired).toBe(true);
  });

  it('keeps a paused session paused', () => {
    const paused = pauseSession(makeSession(), NOW + 5 * MIN);
    const result = recoverSession(paused, NOW + 500 * MIN);
    expect(result.expired).toBe(false);
    expect(result.session).toBe(paused);
  });
});

describe('finishing a session', () => {
  it('records a completed session with the full planned time', () => {
    const session = extendSession(makeSession(), 5 * MIN, NOW + MIN); // 30 planned
    const { session: cleared, entry } = finishSession(session, NOW + 30 * MIN, 'timer-complete');
    expect(cleared).toBeNull();
    expect(entry.completed).toBe(true);
    expect(entry.reason).toBe('timer-complete');
    expect(entry.plannedMs).toBe(30 * MIN);
    expect(entry.focusedMs).toBe(30 * MIN);
    expect(entry.startedAt).toBe(NOW);
    expect(entry.endedAt).toBe(NOW + 30 * MIN);
    expect(entry.id).toBe(session.id);
  });

  it('records only the time spent when ended early', () => {
    const session = makeSession();
    const { entry } = finishSession(session, NOW + 10 * MIN, 'ended-early');
    expect(entry.completed).toBe(false);
    expect(entry.focusedMs).toBe(10 * MIN);
    expect(entry.plannedMs).toBe(25 * MIN);
  });

  it('uses paused remaining time for early ends and ignores time spent paused', () => {
    const paused = pauseSession(makeSession(), NOW + 10 * MIN);
    const { entry } = finishSession(paused, NOW + 120 * MIN, 'focus-tab-closed');
    expect(entry.focusedMs).toBe(10 * MIN);
    expect(entry.reason).toBe('focus-tab-closed');
    expect(entry.completed).toBe(false);
  });

  it('carries counters into history', () => {
    let session = startBorrow(makeSession(), 22, 'a.test', NOW + MIN, BORROW_MS).session;
    session = startBorrow(session, 33, 'b.test', NOW + 2 * MIN, BORROW_MS).session;
    session = recordShieldPing(session, 44, NOW + 3 * MIN);
    const { entry } = finishSession(session, NOW + 4 * MIN, 'ended-early');
    expect(entry.thawCount).toBe(2);
    expect(entry.resistedCount).toBe(1);
  });

  it('clamps overrun and paused overshoot', () => {
    const session = makeSession();
    const late = finishSession(session, NOW + 99 * MIN, 'timer-complete');
    expect(late.entry.focusedMs).toBe(25 * MIN);

    const paused = { ...session, status: 'paused' as const, endsAt: null, remainingMs: 99 * MIN };
    const overshoot = finishSession(paused, NOW + MIN, 'ended-early');
    expect(overshoot.entry.focusedMs).toBe(0);
  });
});
