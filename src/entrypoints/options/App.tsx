import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { browser } from 'wxt/browser';
import { api } from '@/lib/api';
import {
  APPEARANCES,
  DEFAULT_ALLOWLIST,
  HISTORY_RETENTION_DAYS,
  ONBOARDING_PAGE,
  STORAGE_KEYS,
} from '@/lib/constants';
import { focusByDay, formatDuration, formatSessionDate, summarizeHistory } from '@/lib/stats';
import type { Appearance, EndReason, HistoryPayload, Settings } from '@/lib/types';
import { normalizeAllowlistEntry } from '@/lib/urls';
import { LogoMark } from '@/ui/LogoMark';
import { toMessage } from '@/ui/errors';
import './style.css';

const REASON_LABEL: Record<EndReason, string> = {
  'timer-complete': 'Completed',
  'ended-early': 'Ended early',
  'focus-tab-closed': 'Focus tab closed',
  'recovered-expired': 'Expired while closed',
};

const APPEARANCE_LABEL: Record<Appearance, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

export function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [history, setHistory] = useState<HistoryPayload | null>(null);
  const [version, setVersion] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [state, payload] = await Promise.all([api.getState(), api.getHistory()]);
      setSettings(state.settings);
      setHistory(payload);
      setVersion(state.version);
      setLoadError(null);
    } catch (error) {
      setLoadError(toMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (
        area === 'local' &&
        (STORAGE_KEYS.settings in changes || STORAGE_KEYS.history in changes)
      ) {
        void load();
      }
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, [load]);

  const saveSettings = async (patch: Partial<Settings>): Promise<boolean> => {
    setActionError(null);
    try {
      const next = await api.updateSettings(patch);
      setSettings(next);
      return true;
    } catch (error) {
      setActionError(toMessage(error));
      return false;
    }
  };

  const onAppearanceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!settings) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const current = APPEARANCES.indexOf(settings.appearance);
    const nextIndex = (current + step + APPEARANCES.length) % APPEARANCES.length;
    const next = APPEARANCES[nextIndex] ?? 'system';
    if (next !== settings.appearance) void saveSettings({ appearance: next });
    const group = event.currentTarget;
    window.requestAnimationFrame(() => {
      group.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]?.focus();
    });
  };

  return (
    <div className="page">
      <header className="page-header">
        <div className="page-brand">
          <LogoMark size={46} />
          <div>
            <p className="eyebrow">TabFreezer</p>
            <h1 className="display page-title">Settings &amp; history</h1>
          </div>
        </div>
        <span className="chip">Local only</span>
      </header>

      {!settings && !loadError && <p className="loading">Loading…</p>}
      {!settings && loadError && (
        <p className="error" role="alert">
          {loadError}
        </p>
      )}

      {settings && history && (
        <div className="stack">
          {actionError && (
            <p className="error banner-error" role="alert">
              {actionError}
            </p>
          )}

          <AllowlistSection
            allowlist={settings.allowlist}
            onSave={(next) => saveSettings({ allowlist: next })}
          />

          <HistorySection history={history} onCleared={setHistory} />

          <section className="card section" aria-labelledby="prefs-title">
            <div className="section-head">
              <h2 id="prefs-title" className="section-title">
                Preferences
              </h2>
            </div>

            <div className="toggle-row">
              <div>
                <p className="toggle-label" id="notify-label">
                  Notify me about sessions and borrowed tabs
                </p>
                <p className="section-desc">
                  Uses your system notifications for completion, borrow start and the one-minute
                  borrow warning. Nothing leaves this browser.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.notifications}
                aria-labelledby="notify-label"
                className={`switch ${settings.notifications ? 'is-on' : ''}`}
                onClick={() => void saveSettings({ notifications: !settings.notifications })}
              >
                <span className="switch-knob" aria-hidden="true" />
              </button>
            </div>

            <div className="divider" />

            <div className="toggle-row">
              <div>
                <p className="toggle-label" id="sounds-label">
                  Play a sound when a session or borrowed tab ends
                </p>
                <p className="section-desc">
                  A soft rising bell plays when the focus timer finishes, and an urgent electronic
                  beep pattern plays when borrowed time runs out. The sounds are bundled with the
                  extension; nothing is downloaded.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.sounds}
                aria-labelledby="sounds-label"
                className={`switch ${settings.sounds ? 'is-on' : ''}`}
                onClick={() => void saveSettings({ sounds: !settings.sounds })}
              >
                <span className="switch-knob" aria-hidden="true" />
              </button>
            </div>

            <div className="divider" />

            <div className="toggle-row appearance-row">
              <div>
                <p className="toggle-label" id="appearance-label">
                  Appearance
                </p>
                <p className="section-desc">
                  Follow your system setting, or keep TabFreezer light or dark everywhere.
                </p>
              </div>
              <div
                className="segmented appearance-segmented"
                role="radiogroup"
                aria-labelledby="appearance-label"
                onKeyDown={onAppearanceKeyDown}
              >
                {APPEARANCES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={settings.appearance === option}
                    className={`segment ${settings.appearance === option ? 'is-active' : ''}`}
                    onClick={() => void saveSettings({ appearance: option })}
                  >
                    {APPEARANCE_LABEL[option]}
                  </button>
                ))}
              </div>
            </div>

            <div className="divider" />

            <div className="toggle-row">
              <div>
                <p className="toggle-label">Quick tour</p>
                <p className="section-desc">
                  A one-page refresher on freezing, borrowing and pinned tabs.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  void browser.tabs.create({
                    url: browser.runtime.getURL(`/${ONBOARDING_PAGE}`),
                  })
                }
              >
                Open tour
              </button>
            </div>
          </section>

          <p className="privacy">
            <strong>Private by design.</strong> No accounts, no analytics, no network requests.
            Settings, session state and history live in this browser’s extension storage, and
            uninstalling TabFreezer removes them.
          </p>
        </div>
      )}

      <footer className="page-footer">
        TabFreezer {version && <span className="num">{version}</span>} · Freezes every tab except
        the one you’re focusing on.
      </footer>
    </div>
  );
}

function AllowlistSection({
  allowlist,
  onSave,
}: {
  allowlist: string[];
  onSave: (next: string[]) => Promise<boolean>;
}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isDefault =
    allowlist.length === DEFAULT_ALLOWLIST.length &&
    DEFAULT_ALLOWLIST.every((entry, index) => allowlist[index] === entry);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const entry = normalizeAllowlistEntry(input);
    if (!entry) {
      setError('Enter a site like example.com or docs.example.com.');
      return;
    }
    if (allowlist.includes(entry)) {
      setError(`${entry} is already on the list.`);
      return;
    }
    setBusy(true);
    const saved = await onSave([...allowlist, entry]);
    setBusy(false);
    if (saved) setInput('');
  };

  const remove = async (entry: string) => {
    setError(null);
    setBusy(true);
    await onSave(allowlist.filter((item) => item !== entry));
    setBusy(false);
  };

  const reset = async () => {
    setError(null);
    setBusy(true);
    await onSave([...DEFAULT_ALLOWLIST]);
    setBusy(false);
  };

  return (
    <section className="card section" aria-labelledby="allowlist-title">
      <div className="section-head">
        <div>
          <h2 id="allowlist-title" className="section-title">
            Allowlist
          </h2>
          <p className="section-desc">
            These sites never freeze, even during a session. Subdomains match too —{' '}
            <code>example.com</code> also covers <code>docs.example.com</code>.
          </p>
        </div>
        {!isDefault && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => void reset()}
          >
            Reset to essentials
          </button>
        )}
      </div>

      <form className="allow-form" onSubmit={add}>
        <label className="sr-only" htmlFor="allow-entry">
          Add a site to the allowlist
        </label>
        <input
          id="allow-entry"
          className="input"
          type="text"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="example.com or https://docs.example.com/guide"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || input.trim() === ''}>
          Add site
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {allowlist.length === 0 ? (
        <p className="empty">
          Nothing is allowlisted. Every site except your focus tab and pinned tabs will freeze.
        </p>
      ) : (
        <ul className="allow-list">
          {allowlist.map((entry) => (
            <li key={entry} className="allow-item">
              <span className="allow-host">
                <span className="allow-bullet" aria-hidden="true" />
                {entry}
              </span>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove ${entry} from the allowlist`}
                title={`Remove ${entry}`}
                disabled={busy}
                onClick={() => void remove(entry)}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path
                    d="M3 3l8 8M11 3l-8 8"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HistorySection({
  history,
  onCleared,
}: {
  history: HistoryPayload;
  onCleared: (payload: HistoryPayload) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { entries, now } = history;
  const summary = summarizeHistory(entries, now);
  const days = focusByDay(entries, now, 7);
  const maxMs = Math.max(1, ...days.map((day) => day.ms));
  const recent = entries.slice(0, 12);

  const clear = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = await api.clearHistory();
      onCleared(payload);
      setConfirming(false);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card section" aria-labelledby="history-title">
      <div className="section-head">
        <div>
          <h2 id="history-title" className="section-title">
            Focus history
          </h2>
          <p className="section-desc">
            The last seven days at a glance. Sessions are kept for {HISTORY_RETENTION_DAYS} days,
            only in this browser.
          </p>
        </div>
        {entries.length > 0 && !confirming && (
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            Clear history
          </button>
        )}
      </div>

      {confirming && (
        <div className="confirm-box" role="group" aria-label="Confirm clearing history">
          <p className="confirm-text">Clear all history? This can’t be undone.</p>
          <div className="confirm-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={busy}
              onClick={() => void clear()}
            >
              {busy ? 'Clearing…' : 'Clear history'}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="stats-grid">
        <div className="stat">
          <span className="stat-value num">{formatDuration(summary.todayMs)}</span>
          <span className="stat-label">Today</span>
        </div>
        <div className="stat">
          <span className="stat-value num">{formatDuration(summary.weekMs)}</span>
          <span className="stat-label">Last 7 days</span>
        </div>
        <div className="stat">
          <span className="stat-value num">{summary.totalResisted}</span>
          <span className="stat-label">Distractions iced</span>
        </div>
        <div className="stat">
          <span className="stat-value num">{summary.totalThawed}</span>
          <span className="stat-label">Tabs thawed</span>
        </div>
      </div>

      <div className="chart-block">
        <div
          className="chart"
          role="img"
          aria-label={`Focus over the last seven days: ${days
            .map((day) => `${day.label} ${formatDuration(day.ms)}`)
            .join(', ')}`}
        >
          {days.map((day) => {
            const heightPct = day.ms > 0 ? Math.max(5, (day.ms / maxMs) * 100) : 0;
            return (
              <div
                key={day.key}
                className={`bar-col ${day.isToday ? 'is-today' : ''}`}
                title={`${day.label}: ${formatDuration(day.ms)}`}
              >
                <span className="bar-value num">{day.ms > 0 ? formatDuration(day.ms) : ''}</span>
                <div className="bar-track">
                  <div
                    className={`bar-fill ${day.ms > 0 ? '' : 'is-empty'}`}
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
                <span className="bar-label">{day.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {recent.length === 0 ? (
        <p className="empty">
          No sessions yet. Open the TabFreezer popup in your toolbar to start your first focus
          session.
        </p>
      ) : (
        <ul className="session-list">
          {recent.map((entry) => (
            <li key={entry.id} className="session-item">
              <div className="session-main">
                <p className="session-goal">{entry.goal}</p>
                <p className="session-meta">
                  {formatSessionDate(entry.startedAt, now)} ·{' '}
                  {formatDuration(entry.focusedMs)} of {formatDuration(entry.plannedMs)}
                  {entry.thawCount > 0 &&
                    ` · ${entry.thawCount} thaw${entry.thawCount === 1 ? '' : 's'}`}
                </p>
              </div>
              <span className={`chip ${entry.completed ? 'chip-mint' : 'chip-muted'}`}>
                {REASON_LABEL[entry.reason] ?? 'Ended'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
