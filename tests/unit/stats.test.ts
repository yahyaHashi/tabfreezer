import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../../src/lib/types';
import {
  addLocalDays,
  appendHistory,
  focusByDay,
  formatClock,
  formatDuration,
  formatSessionDate,
  formatTimeOfDay,
  localDayKey,
  pruneHistory,
  startOfLocalDay,
  summarizeHistory,
  todayFocusMs,
  weekFocusMs,
} from '../../src/lib/stats';

const MIN = 60_000;
const NOW = new Date(2026, 11, 17, 12, 0, 0).getTime(); // Thursday, Dec 17 2026, local noon

let counter = 0;
function entry(overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  counter += 1;
  const startedAt = overrides.startedAt ?? NOW;
  return {
    id: `s${counter}`,
    goal: 'Task',
    startedAt,
    endedAt: startedAt + 25 * MIN,
    plannedMs: 25 * MIN,
    focusedMs: 25 * MIN,
    completed: true,
    reason: 'timer-complete',
    thawCount: 0,
    resistedCount: 0,
    ...overrides,
  };
}

function dayAt(daysAgo: number, hour = 10): number {
  return addLocalDays(startOfLocalDay(NOW), -daysAgo) + hour * 60 * MIN;
}

describe('local day helpers', () => {
  it('starts at local midnight', () => {
    const start = startOfLocalDay(NOW);
    expect(new Date(start).getHours()).toBe(0);
    expect(new Date(start).getMinutes()).toBe(0);
    expect(new Date(start).getSeconds()).toBe(0);
  });

  it('formats a sortable day key', () => {
    expect(localDayKey(NOW)).toBe('2026-12-17');
    expect(localDayKey(startOfLocalDay(NOW))).toBe('2026-12-17');
  });

  it('adds calendar days across month and year boundaries', () => {
    const newYearsEve = new Date(2026, 11, 31, 15, 30).getTime();
    expect(localDayKey(addLocalDays(newYearsEve, 1))).toBe('2027-01-01');
    expect(new Date(addLocalDays(newYearsEve, 1)).getHours()).toBe(0);
    const marchFirst = new Date(2026, 2, 1, 9, 0).getTime();
    expect(localDayKey(addLocalDays(marchFirst, -1))).toBe('2026-02-28');
  });
});

describe('focusByDay', () => {
  it('returns seven days oldest first, ending with today', () => {
    const days = focusByDay([], NOW);
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.key)).toEqual([
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
    ]);
    expect(days.at(-1)?.label).toBe('Today');
    expect(days.at(-1)?.isToday).toBe(true);
    expect(days.slice(0, 6).every((d) => !d.isToday)).toBe(true);
    expect(days.every((d) => d.ms === 0)).toBe(true);
  });

  it('sums sessions by the day they started and ignores older ones', () => {
    const entries = [
      entry({ startedAt: dayAt(0, 9), focusedMs: 25 * MIN }),
      entry({ startedAt: dayAt(0, 11), focusedMs: 10 * MIN }),
      entry({ startedAt: dayAt(1, 14), focusedMs: 50 * MIN }),
      entry({ startedAt: dayAt(6, 8), focusedMs: 5 * MIN }),
      entry({ startedAt: dayAt(7, 8), focusedMs: 90 * MIN }), // 8 days ago: outside the window
    ];
    const days = focusByDay(entries, NOW);
    expect(days.at(-1)?.ms).toBe(35 * MIN);
    expect(days.at(-2)?.ms).toBe(50 * MIN);
    expect(days[0]?.ms).toBe(5 * MIN);
    expect(days.slice(1, 5).every((d) => d.ms === 0)).toBe(true);
    expect(days.reduce((sum, d) => sum + d.ms, 0)).toBe(90 * MIN);
  });

  it('attributes a session to its start day even when it crosses midnight', () => {
    // Started at 23:30 yesterday and ran past midnight.
    const late = entry({ startedAt: dayAt(1, 23) + 30 * MIN, focusedMs: 50 * MIN });
    const days = focusByDay([late], NOW);
    expect(days.at(-2)?.ms).toBe(50 * MIN);
    expect(days.at(-1)?.ms).toBe(0);
  });
});

describe('todayFocusMs and weekFocusMs', () => {
  const entries = [
    entry({ startedAt: dayAt(0, 8), focusedMs: 25 * MIN }),
    entry({ startedAt: dayAt(1, 8), focusedMs: 40 * MIN }),
    entry({ startedAt: dayAt(6, 8), focusedMs: 15 * MIN }),
    entry({ startedAt: dayAt(7, 8), focusedMs: 60 * MIN }),
  ];

  it('counts only today for todayFocusMs', () => {
    expect(todayFocusMs(entries, NOW)).toBe(25 * MIN);
    expect(todayFocusMs([], NOW)).toBe(0);
  });

  it('counts the trailing seven days for weekFocusMs', () => {
    expect(weekFocusMs(entries, NOW)).toBe(80 * MIN);
  });
});

describe('pruneHistory and appendHistory', () => {
  it('drops entries older than the retention window', () => {
    const fresh = entry({ startedAt: dayAt(10) });
    const edge = entry({ startedAt: dayAt(89) });
    const stale = entry({ startedAt: dayAt(90) });
    const result = pruneHistory([stale, fresh, edge], NOW, 90);
    expect(result.map((e) => e.id)).toEqual([fresh.id, edge.id]);
  });

  it('sorts newest first and caps the number of entries', () => {
    const entries = [entry({ startedAt: dayAt(5) }), entry({ startedAt: dayAt(1) }), entry({ startedAt: dayAt(3) })];
    expect(pruneHistory(entries, NOW).map((e) => e.startedAt)).toEqual([
      dayAt(1),
      dayAt(3),
      dayAt(5),
    ]);
    expect(pruneHistory(entries, NOW, 90, 2)).toHaveLength(2);
  });

  it('ignores entries claiming to end in the future', () => {
    const future = entry({ startedAt: NOW + 60 * MIN, endedAt: NOW + 120 * MIN });
    expect(pruneHistory([future], NOW)).toEqual([]);
  });

  it('prepends a new entry and prunes in one step', () => {
    const existing = [entry({ startedAt: dayAt(1) })];
    const added = entry({ startedAt: NOW - 30 * MIN, endedAt: NOW - 5 * MIN });
    const result = appendHistory(existing, added, NOW);
    expect(result.map((e) => e.id)).toEqual([added.id, existing[0]!.id]);
  });
});

describe('summarizeHistory', () => {
  it('summarizes today, the week and lifetime counters', () => {
    const entries = [
      entry({ startedAt: dayAt(0, 9), focusedMs: 25 * MIN, completed: true, thawCount: 1, resistedCount: 3 }),
      entry({ startedAt: dayAt(0, 11), focusedMs: 10 * MIN, completed: false, reason: 'ended-early', thawCount: 0, resistedCount: 2 }),
      entry({ startedAt: dayAt(2, 9), focusedMs: 50 * MIN, completed: true, thawCount: 2, resistedCount: 4 }),
    ];
    const summary = summarizeHistory(entries, NOW);
    expect(summary).toEqual({
      todayMs: 35 * MIN,
      weekMs: 85 * MIN,
      sessionsToday: 2,
      completedToday: 1,
      totalThawed: 3,
      totalResisted: 9,
    });
  });

  it('returns zeros for an empty history', () => {
    expect(summarizeHistory([], NOW)).toEqual({
      todayMs: 0,
      weekMs: 0,
      sessionsToday: 0,
      completedToday: 0,
      totalThawed: 0,
      totalResisted: 0,
    });
  });
});

describe('formatting', () => {
  it('formats durations compactly', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(-5)).toBe('0m');
    expect(formatDuration(30_000)).toBe('<1m');
    expect(formatDuration(60_000)).toBe('1m');
    expect(formatDuration(24 * MIN)).toBe('24m');
    expect(formatDuration(60 * MIN)).toBe('1h');
    expect(formatDuration(65 * MIN)).toBe('1h 5m');
    expect(formatDuration(125 * MIN)).toBe('2h 5m');
  });

  it('formats countdowns, rounding up partial seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(-1000)).toBe('0:00');
    expect(formatClock(1)).toBe('0:01');
    expect(formatClock(24 * MIN + 59_000)).toBe('24:59');
    expect(formatClock(59 * MIN + 1)).toBe('59:01');
    expect(formatClock(60 * MIN)).toBe('1:00:00');
    expect(formatClock(90 * MIN)).toBe('1:30:00');
  });

  it('labels session dates relative to today', () => {
    expect(formatSessionDate(dayAt(0, 14) + 5 * MIN, NOW)).toBe(`Today, ${formatTimeOfDay(dayAt(0, 14) + 5 * MIN)}`);
    expect(formatSessionDate(dayAt(1, 9), NOW).startsWith('Yesterday, ')).toBe(true);
    const older = formatSessionDate(new Date(2026, 11, 10, 9, 0).getTime(), NOW);
    expect(older).not.toContain('Today');
    expect(older).not.toContain('Yesterday');
  });
});
