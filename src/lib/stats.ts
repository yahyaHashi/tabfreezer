/** Pure history and formatting helpers. */
import { HISTORY_MAX_ENTRIES, HISTORY_RETENTION_DAYS } from './constants';
import type { HistoryEntry } from './types';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addLocalDays(ts: number, days: number): number {
  const d = new Date(ts);
  d.setDate(d.getDate() + days);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function localDayKey(ts: number): string {
  const d = new Date(ts);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export interface DayFocus {
  key: string;
  label: string;
  start: number;
  ms: number;
  isToday: boolean;
}

/** Focus per local day for the trailing `days` days, oldest first. */
export function focusByDay(entries: readonly HistoryEntry[], now: number, days = 7): DayFocus[] {
  const todayStart = startOfLocalDay(now);
  const buckets = new Map<string, number>();
  for (const entry of entries) {
    const key = localDayKey(entry.startedAt);
    buckets.set(key, (buckets.get(key) ?? 0) + entry.focusedMs);
  }

  const result: DayFocus[] = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const start = addLocalDays(todayStart, -offset);
    const key = localDayKey(start);
    result.push({
      key,
      label: offset === 0 ? 'Today' : (WEEKDAYS[new Date(start).getDay()] ?? ''),
      start,
      ms: buckets.get(key) ?? 0,
      isToday: offset === 0,
    });
  }
  return result;
}

export function todayFocusMs(entries: readonly HistoryEntry[], now: number): number {
  const todayStart = startOfLocalDay(now);
  const tomorrowStart = addLocalDays(todayStart, 1);
  let total = 0;
  for (const entry of entries) {
    if (entry.startedAt >= todayStart && entry.startedAt < tomorrowStart) total += entry.focusedMs;
  }
  return total;
}

export function weekFocusMs(entries: readonly HistoryEntry[], now: number): number {
  return focusByDay(entries, now, 7).reduce((sum, day) => sum + day.ms, 0);
}

export function pruneHistory(
  entries: readonly HistoryEntry[],
  now: number,
  retentionDays: number = HISTORY_RETENTION_DAYS,
  maxEntries: number = HISTORY_MAX_ENTRIES,
): HistoryEntry[] {
  const cutoff = addLocalDays(startOfLocalDay(now), -(retentionDays - 1));
  return entries
    .filter((entry) => entry.startedAt >= cutoff && entry.endedAt <= now + 60_000)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, maxEntries);
}

export function appendHistory(
  entries: readonly HistoryEntry[],
  entry: HistoryEntry,
  now: number,
): HistoryEntry[] {
  return pruneHistory([entry, ...entries], now);
}

export interface HistorySummary {
  todayMs: number;
  weekMs: number;
  sessionsToday: number;
  completedToday: number;
  totalThawed: number;
  totalResisted: number;
}

export function summarizeHistory(entries: readonly HistoryEntry[], now: number): HistorySummary {
  const todayStart = startOfLocalDay(now);
  let sessionsToday = 0;
  let completedToday = 0;
  let totalThawed = 0;
  let totalResisted = 0;
  for (const entry of entries) {
    if (entry.startedAt >= todayStart) {
      sessionsToday += 1;
      if (entry.completed) completedToday += 1;
    }
    totalThawed += entry.thawCount;
    totalResisted += entry.resistedCount;
  }
  return {
    todayMs: todayFocusMs(entries, now),
    weekMs: weekFocusMs(entries, now),
    sessionsToday,
    completedToday,
    totalThawed,
    totalResisted,
  };
}

/** "24m", "1h 5m", "2h", "<1m", "0m". */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m';
  if (ms < 60_000) return '<1m';
  const totalMinutes = Math.round(ms / 60_000);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

/** "24:59" or "1:24:59" for a countdown. Rounds up so 0:00 only shows at the end. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

export function formatTimeOfDay(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatSessionDate(ts: number, now: number): string {
  const day = startOfLocalDay(ts);
  const today = startOfLocalDay(now);
  const time = formatTimeOfDay(ts);
  if (day === today) return `Today, ${time}`;
  if (day === addLocalDays(today, -1)) return `Yesterday, ${time}`;
  const date = new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${date}, ${time}`;
}
