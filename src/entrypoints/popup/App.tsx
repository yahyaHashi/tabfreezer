import { useEffect, useRef, useState, type FormEvent } from 'react';
import { browser } from 'wxt/browser';
import { api } from '@/lib/api';
import {
  BORROW_MS,
  EXTEND_MAX_MINUTES,
  EXTEND_MIN_MINUTES,
  EXTEND_MINUTES,
  GOAL_MAX_LENGTH,
  MAX_SESSION_MS,
  ONBOARDING_PAGE,
  PRESET_MINUTES,
} from '@/lib/constants';
import { formatClock, formatDuration } from '@/lib/stats';
import type { AppState, SessionView } from '@/lib/types';
import { LogoMark } from '@/ui/LogoMark';
import { toMessage } from '@/ui/errors';
import { useAppState } from '@/ui/useAppState';
import { useNow } from '@/ui/useNow';
import './style.css';

const MAX_MINUTES = MAX_SESSION_MS / 60_000;

export function App() {
  const { state, error: loadError, refresh } = useAppState();
  const [banner, setBanner] = useState<string | null>(null);
  const previousSession = useRef<SessionView | null>(null);

  // Announce the end of a session when it finishes while the popup is open.
  useEffect(() => {
    if (!state) return;
    const previous = previousSession.current;
    if (previous && !state.session) {
      const last = state.lastSession;
      if (last) {
        setBanner(
          last.completed
            ? `Session complete — ${formatDuration(last.focusedMs)} on “${last.goal}”.`
            : `Session ended — ${formatDuration(last.focusedMs)} focused on “${last.goal}”.`,
        );
      }
    }
    previousSession.current = state.session;
  }, [state]);

  const session = state?.session ?? null;

  return (
    <div className="popup">
      <header className="pop-header">
        <div className="brand">
          <LogoMark size={28} />
          <span className="brand-name">TabFreezer</span>
        </div>
        {session && (
          <span
            className={`status-chip ${
              session.borrow ? 'is-borrowed' : session.status === 'paused' ? 'is-paused' : ''
            }`}
          >
            {!session.borrow && session.status === 'paused' && (
              <span className="status-dot" aria-hidden="true" />
            )}
            {session.borrow ? 'Borrowed' : session.status === 'paused' ? 'Paused' : 'Focusing'}
          </span>
        )}
      </header>

      <main>
        {!state && !loadError && <p className="loading">Checking your tabs…</p>}
        {!state && loadError && (
          <p className="error" role="alert">
            {loadError}
          </p>
        )}
        {state && !session && <IdleView state={state} banner={banner} onChanged={refresh} />}
        {state && session && <ActiveView state={state} session={session} refresh={refresh} />}
      </main>

      <footer className="pop-footer">
        <button
          type="button"
          className="link-btn"
          onClick={() => void browser.runtime.openOptionsPage()}
        >
          Allowlist &amp; history
        </button>
        <span className="footer-dot" aria-hidden="true">
          ·
        </span>
        <button
          type="button"
          className="link-btn"
          onClick={() =>
            void browser.tabs.create({ url: browser.runtime.getURL(`/${ONBOARDING_PAGE}`) })
          }
        >
          Quick tour
        </button>
      </footer>
    </div>
  );
}

function IdleView({
  state,
  banner,
  onChanged,
}: {
  state: AppState;
  banner: string | null;
  onChanged: () => Promise<void>;
}) {
  const [goal, setGoal] = useState('');
  const [choice, setChoice] = useState<number | 'custom'>(25);
  const [custom, setCustom] = useState('30');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const customMinutes = Number(custom);
  const durationMinutes = choice === 'custom' ? customMinutes : choice;
  const durationValid =
    choice !== 'custom' ||
    (Number.isInteger(customMinutes) && customMinutes >= 1 && customMinutes <= MAX_MINUTES);
  const durationMs = durationValid ? durationMinutes * 60_000 : 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !durationValid) return;
    setBusy(true);
    setError(null);
    try {
      // In the real popup this is the page behind the popup, which becomes the focus tab.
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      await api.startSession({
        goal,
        durationMs,
        focusTabId: tab?.id,
        focusWindowId: tab?.windowId ?? null,
      });
      await onChanged();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="idle">
      {banner && (
        <p className="banner" role="status">
          {banner}
        </p>
      )}

      <div className="idle-hero">
        <p className="eyebrow">One thing at a time</p>
        <h1 className="display idle-title">What are you focusing on?</h1>
      </div>

      <form onSubmit={submit} className="idle-form">
        <label className="sr-only" htmlFor="goal">
          What are you focusing on?
        </label>
        <input
          id="goal"
          className="input goal-input"
          type="text"
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          placeholder="e.g. Write the Q3 report"
          maxLength={GOAL_MAX_LENGTH}
          autoFocus
          autoComplete="off"
        />

        <div className="duration-block">
          <span className="field-label" id="duration-label">
            Length
          </span>
          <div className="segmented" role="group" aria-labelledby="duration-label">
            {PRESET_MINUTES.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className={`segment ${choice === minutes ? 'is-active' : ''}`}
                aria-pressed={choice === minutes}
                onClick={() => setChoice(minutes)}
              >
                {minutes}
                <span className="segment-unit">m</span>
              </button>
            ))}
            <button
              type="button"
              className={`segment ${choice === 'custom' ? 'is-active' : ''}`}
              aria-pressed={choice === 'custom'}
              onClick={() => setChoice('custom')}
            >
              Custom
            </button>
          </div>
        </div>

        {choice === 'custom' && (
          <div className="custom-row">
            <label className="sr-only" htmlFor="custom-minutes">
              Custom minutes
            </label>
            <input
              id="custom-minutes"
              className="input custom-input num"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_MINUTES}
              step={1}
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
              autoFocus
            />
            <span className="custom-suffix">minutes</span>
            {!durationValid && <span className="error">1–{MAX_MINUTES} minutes</span>}
          </div>
        )}

        <button type="submit" className="btn btn-primary btn-block start-btn" disabled={busy || !durationValid}>
          {busy ? 'Freezing tabs…' : 'Start focus session'}
        </button>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </form>

      <p className="footnote">
        Freezes every other tab, including new ones, in all windows. Pinned tabs and allowlisted
        sites stay available.
      </p>

      {state.todayFocusMs > 0 && (
        <p className="today-line">
          Today: <strong className="num">{formatDuration(state.todayFocusMs)}</strong> focused ·{' '}
          {state.todaySessions} {state.todaySessions === 1 ? 'session' : 'sessions'}
        </p>
      )}
    </div>
  );
}

function ActiveView({
  state,
  session,
  refresh,
}: {
  state: AppState;
  session: SessionView;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(session.goal);
  const goalInputRef = useRef<HTMLInputElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const wasEditingGoal = useRef(false);
  const [customExtendOpen, setCustomExtendOpen] = useState(false);
  const [extendDraft, setExtendDraft] = useState('10');
  const extendInputRef = useRef<HTMLInputElement>(null);
  const customExtendButtonRef = useRef<HTMLButtonElement>(null);
  const wasCustomExtendOpen = useRef(false);
  const extendMinutes = Number(extendDraft);
  const extendValid =
    Number.isInteger(extendMinutes) &&
    extendMinutes >= EXTEND_MIN_MINUTES &&
    extendMinutes <= EXTEND_MAX_MINUTES;
  const running = session.status === 'running';
  const borrowed = session.borrow !== null;
  // While a tab is borrowed only the borrow timer counts; the focus clock stays frozen.
  const clockRunning = running && !borrowed;
  const now = useNow(clockRunning || borrowed, 300);

  const remaining = clockRunning
    ? Math.max(0, (session.endsAt ?? now) - now)
    : session.remainingMs;
  const planned = session.durationMs + session.extendedMs;
  const pct = planned > 0 ? Math.min(100, Math.max(0, (1 - remaining / planned) * 100)) : 0;
  const borrowLeft = borrowed ? Math.max(0, session.borrow!.expiresAt - now) : 0;
  const borrowRemainingPct = borrowed
    ? Math.min(100, Math.max(0, (borrowLeft / BORROW_MS) * 100))
    : 0;

  const run = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  };

  // Select the current topic as soon as the inline editor opens.
  useEffect(() => {
    if (!editingGoal) return;
    goalInputRef.current?.focus();
    goalInputRef.current?.select();
  }, [editingGoal]);

  // Return focus to the Edit button after saving or cancelling.
  useEffect(() => {
    if (wasEditingGoal.current && !editingGoal) editButtonRef.current?.focus();
    wasEditingGoal.current = editingGoal;
  }, [editingGoal]);

  // Select the current amount as soon as the custom extend form opens.
  useEffect(() => {
    if (!customExtendOpen) return;
    extendInputRef.current?.focus();
    extendInputRef.current?.select();
  }, [customExtendOpen]);

  // Return focus to the Custom button after adding time or cancelling.
  useEffect(() => {
    if (wasCustomExtendOpen.current && !customExtendOpen) customExtendButtonRef.current?.focus();
    wasCustomExtendOpen.current = customExtendOpen;
  }, [customExtendOpen]);

  // A borrow hides the extend controls, so close any open custom form.
  useEffect(() => {
    if (borrowed) setCustomExtendOpen(false);
  }, [borrowed]);

  const startEditGoal = () => {
    setError(null);
    setGoalDraft(session.goal);
    setEditingGoal(true);
  };

  const cancelEditGoal = () => {
    if (busy !== null) return;
    setEditingGoal(false);
  };

  const saveGoal = async (event: FormEvent) => {
    event.preventDefault();
    const nextGoal = goalDraft.replace(/\s+/g, ' ').trim();
    if (busy !== null || !nextGoal) return;
    setBusy('goal');
    setError(null);
    try {
      await api.updateGoal(nextGoal);
      await refresh();
      setEditingGoal(false);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const openCustomExtend = () => {
    if (borrowed) return;
    setError(null);
    setCustomExtendOpen(true);
  };

  const cancelCustomExtend = () => {
    if (busy !== null) return;
    setCustomExtendOpen(false);
  };

  const saveCustomExtend = async (event: FormEvent) => {
    event.preventDefault();
    if (busy !== null || !extendValid || borrowed) return;
    setBusy('extend-custom');
    setError(null);
    try {
      await api.extend(extendMinutes);
      await refresh();
      setCustomExtendOpen(false);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="active">
      <div className="goal-head">
        <p className="eyebrow">Focusing on</p>
        {!editingGoal && (
          <button
            ref={editButtonRef}
            type="button"
            className="goal-edit"
            onClick={startEditGoal}
            disabled={busy !== null}
            aria-label="Edit focus topic"
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false">
              <path
                d="M11.6 1.7a1.7 1.7 0 0 1 2.4 0l.3.3a1.7 1.7 0 0 1 0 2.4l-8 8-3.2.8.8-3.2 7.7-8.3Zm1.2 1.2-1.3 1.3 2.3 2.3 1.3-1.3-2.3-2.3Zm-2.4 2.4-5.8 6.2-.4 1.5 1.5-.4 5.9-6.1-1.2-1.2Z"
                fill="currentColor"
              />
            </svg>
            Edit
          </button>
        )}
      </div>

      {editingGoal ? (
        <form className="goal-form" onSubmit={saveGoal}>
          <label className="sr-only" htmlFor="edit-goal">
            Focus topic
          </label>
          <input
            id="edit-goal"
            ref={goalInputRef}
            className="input goal-edit-input"
            type="text"
            value={goalDraft}
            maxLength={GOAL_MAX_LENGTH}
            autoComplete="off"
            onChange={(event) => setGoalDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                cancelEditGoal();
              }
            }}
          />
          <div className="goal-form-actions">
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={busy !== null || !goalDraft.trim()}
            >
              {busy === 'goal' ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy !== null}
              onClick={cancelEditGoal}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <h1 className="display goal">{session.goal}</h1>
      )}

      <div className="timer-panel">
        <div className="timer-row">
          <span className="timer num" aria-label={`${formatClock(remaining)} remaining`}>
            {formatClock(remaining)}
          </span>
          <span className="timer-caption">{clockRunning ? 'left' : 'paused'}</span>
        </div>

        <div
          className="meter"
          role="progressbar"
          aria-label="Session progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <span className="meter-fill" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="facts">
        <span className="fact">{state.frozenCount === 1 ? '1 tab on ice' : `${state.frozenCount} tabs on ice`}</span>
      </div>

      {borrowed && session.borrow && (
        <section className="borrow-panel" aria-label="Borrowed tab countdown">
          <p className="borrow-head">
            <span>Borrowed</span>
            <span className="borrow-host" title={session.borrow.host}>
              {session.borrow.host}
            </span>
          </p>
          <div className="borrow-count-row">
            <span className="borrow-time num" aria-label={`${formatClock(borrowLeft)} left on the borrowed tab`}>
              {formatClock(borrowLeft)}
            </span>
            <span className="borrow-caption">to get the work done</span>
          </div>
          <div
            className="borrow-meter"
            role="progressbar"
            aria-label="Borrow time remaining"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(borrowRemainingPct)}
          >
            <span className="borrow-meter-fill" style={{ width: `${borrowRemainingPct}%` }} />
          </div>
          <p className="borrow-note">
            {session.autoPaused
              ? 'Focus clock paused — resumes when the borrow ends.'
              : 'Focus clock paused — stays paused after this borrow.'}
          </p>
        </section>
      )}

      {!clockRunning && !borrowed && (
        <p className="hint">The clock is stopped. Every frozen tab stays on ice.</p>
      )}

      {!borrowed && (
        <>
          <div className="extend-row">
            <span className="extend-label">Extend</span>
            {EXTEND_MINUTES.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy !== null}
                onClick={() => void run(`extend-${minutes}`, () => api.extend(minutes))}
              >
                +{minutes}m
              </button>
            ))}
            <button
              ref={customExtendButtonRef}
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy !== null}
              aria-expanded={customExtendOpen}
              aria-controls="custom-extend-form"
              onClick={customExtendOpen ? cancelCustomExtend : openCustomExtend}
            >
              Custom
            </button>
          </div>

          {customExtendOpen && (
            <form id="custom-extend-form" className="extend-form" onSubmit={saveCustomExtend}>
              <label className="sr-only" htmlFor="extend-minutes">
                Minutes to add
              </label>
              <input
                id="extend-minutes"
                ref={extendInputRef}
                className="input extend-input num"
                type="number"
                inputMode="numeric"
                min={EXTEND_MIN_MINUTES}
                max={EXTEND_MAX_MINUTES}
                step={1}
                value={extendDraft}
                onChange={(event) => setExtendDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelCustomExtend();
                  }
                }}
              />
              <span className="custom-suffix">minutes</span>
              <button
                type="submit"
                className="btn btn-secondary btn-sm"
                disabled={busy !== null || !extendValid}
              >
                {busy === 'extend-custom' ? 'Adding…' : 'Add time'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy !== null}
                onClick={cancelCustomExtend}
              >
                Cancel
              </button>
              {!extendValid && (
                <span className="error">1–{EXTEND_MAX_MINUTES} minutes</span>
              )}
            </form>
          )}
        </>
      )}

      <div className="actions">
        {borrowed ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void run('freeze', api.freezeBorrowedTab)}
          >
            {busy === 'freeze' ? 'Freezing…' : 'Freeze now'}
          </button>
        ) : running ? (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy !== null}
            onClick={() => void run('pause', api.pause)}
          >
            {busy === 'pause' ? 'Pausing…' : 'Pause'}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void run('resume', api.resume)}
          >
            {busy === 'resume' ? 'Resuming…' : 'Resume'}
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy !== null}
          onClick={() => void run('focus', api.focusFocusTab)}
        >
          Go to focus tab ↗
        </button>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="end-row">
        {!confirming ? (
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            disabled={busy !== null}
            onClick={() => setConfirming(true)}
          >
            End session
          </button>
        ) : (
          <div className="confirm" role="group" aria-label="Confirm ending the session">
            <p className="confirm-text">End this session early? Every frozen tab will thaw.</p>
            <div className="confirm-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy !== null}
                onClick={() => setConfirming(false)}
              >
                Keep going
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                disabled={busy !== null}
                onClick={() => void run('end', api.endEarly)}
              >
                {busy === 'end' ? 'Ending…' : 'End session'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
