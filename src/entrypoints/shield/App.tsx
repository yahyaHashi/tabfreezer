import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { api } from '@/lib/api';
import { HOLD_MS, STORAGE_KEYS } from '@/lib/constants';
import { formatClock } from '@/lib/stats';
import type { ShieldInfo } from '@/lib/types';
import { LogoMark } from '@/ui/LogoMark';
import { toMessage } from '@/ui/errors';
import { useNow } from '@/ui/useNow';
import { HoldButton } from './HoldButton';
import './style.css';

export function App() {
  const [info, setInfo] = useState<ShieldInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [thawing, setThawing] = useState(false);
  const [thawError, setThawError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [focusError, setFocusError] = useState<string | null>(null);

  // Only a running, non-borrowed session counts down the focus clock.
  const running = info?.active === true && info.status === 'running' && info.borrowExpiresAt === null;
  const hasBorrow = info?.active === true && info.borrowExpiresAt !== null;
  const now = useNow(running || hasBorrow, 500);

  const load = useCallback(async () => {
    try {
      setInfo(await api.getShieldInfo());
      setLoadError(null);
    } catch (error) {
      setLoadError(toMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
    const poll = setInterval(() => void load(), 5000);
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (
        area === 'local' &&
        (STORAGE_KEYS.session in changes || STORAGE_KEYS.settings in changes)
      ) {
        void load();
      }
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      clearInterval(poll);
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, [load]);

  // Count a distraction intercepted whenever this shield page becomes visible.
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState === 'visible') {
        void api.shieldView().catch(() => undefined);
      }
    };
    ping();
    document.addEventListener('visibilitychange', ping);
    return () => document.removeEventListener('visibilitychange', ping);
  }, []);

  const thaw = useCallback(async () => {
    if (thawing) return;
    setThawing(true);
    setThawError(null);
    try {
      await api.thawTab();
      // The background navigates this tab back to the original page.
    } catch (error) {
      setThawError(toMessage(error));
      setThawing(false);
      setAttempt((value) => value + 1);
    }
  }, [thawing]);

  const goToFocusTab = async () => {
    setFocusError(null);
    try {
      await api.focusFocusTab();
    } catch (error) {
      setFocusError(toMessage(error));
    }
  };

  if (!info && !loadError) {
    return (
      <main className="shield">
        <p className="shield-loading">Checking this tab…</p>
      </main>
    );
  }

  if (!info) {
    return (
      <main className="shield">
        <section className="shield-card">
          <header className="shield-top">
            <LogoMark size={40} />
            <p className="eyebrow">TabFreezer</p>
          </header>
          <h1 className="display shield-title">This tab is on ice.</h1>
          <p className="error" role="alert">
            {loadError}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void load()}>
            Try again
          </button>
        </section>
      </main>
    );
  }

  if (!info.active) {
    return (
      <main className="shield">
        <section className="shield-card">
          <header className="shield-top">
            <LogoMark size={40} />
            <p className="eyebrow">TabFreezer</p>
          </header>
          <h1 className="display shield-title">This session has ended.</h1>
          <p className="shield-sub">
            <span className="domain">{info.host}</span> is free to use again.
          </p>
          {info.originalUrl ? (
            <a className="btn btn-primary" href={info.originalUrl}>
              Return to the page
            </a>
          ) : (
            <p className="shield-instruction">You can close this tab.</p>
          )}
        </section>
      </main>
    );
  }

  const borrowActive = info.borrowExpiresAt !== null;
  const paused = info.status === 'paused' || borrowActive;
  const remaining = paused ? info.remainingMs : Math.max(0, (info.endsAt ?? now) - now);
  const borrowLeft = borrowActive ? Math.max(0, (info.borrowExpiresAt as number) - now) : 0;

  return (
    <main className="shield">
      <section className="shield-card shield-card--active" aria-labelledby="shield-title">
        <div className="shield-main">
          <header className="shield-top">
            <LogoMark size={40} />
            <p className="eyebrow">TabFreezer · On ice</p>
          </header>

          <h1 id="shield-title" className="display shield-title">
            This tab is on ice.
          </h1>

          <p className="shield-domain">
            <span className="domain">{info.host}</span>
          </p>

          <p className="shield-goal">
            You’re focusing on <strong>“{info.goal}”</strong>.
          </p>

          {borrowActive && info.borrowHost && (
            <div className="shield-borrow" role="status" aria-label="Borrowed tab countdown">
              <p className="shield-borrow-head">
                <span className="shield-borrow-host">{info.borrowHost}</span> is borrowed
              </p>
              <p className="shield-borrow-count">
                <span className="shield-borrow-time num">{formatClock(borrowLeft)}</span>
                <span className="shield-borrow-caption">left — then it freezes again</span>
              </p>
              <p className="shield-borrow-note">
                {info.autoPaused
                  ? 'Your focus clock is paused while a tab is borrowed. It resumes automatically when the borrow ends.'
                  : 'Your focus clock is paused and will stay paused after this borrow.'}
              </p>
            </div>
          )}

          <div className="shield-clock">
            <span className="shield-time num">
              {paused && !borrowActive ? 'Paused' : formatClock(remaining)}
            </span>
            <span className="shield-time-caption">
              {borrowActive
                ? 'left in this session · focus clock paused during borrow'
                : paused
                  ? 'The clock is stopped; every frozen tab stays on ice'
                  : 'left in this session'}
            </span>
          </div>
        </div>

        <div className="shield-side">
          <div className="hold-wrap">
            <HoldButton
              key={attempt}
              holdMs={HOLD_MS}
              disabled={thawing}
              label="Hold to thaw"
              holdingLabel="Keep holding…"
              subLabel="5 minutes"
              onComplete={() => void thaw()}
            />
          </div>

          <p id="hold-instructions" className="shield-instruction">
            Press and hold for 2 seconds to borrow this tab for 5 minutes. The focus clock pauses
            while a tab is borrowed and resumes when the borrow ends. Only one borrowed tab at a
            time — borrowing another re-freezes this one.
          </p>
          <span className="sr-only" aria-live="polite">
            {thawing ? 'Thawing this tab' : ''}
          </span>

          {thawing && (
            <p className="shield-status" role="status">
              Thawing this tab…
            </p>
          )}
          {thawError && (
            <p className="error shield-error" role="alert">
              {thawError}
            </p>
          )}
          {focusError && (
            <p className="error shield-error" role="alert">
              {focusError}
            </p>
          )}

          <div className="shield-actions">
            {info.focusAvailable && (
              <button type="button" className="btn btn-primary" onClick={() => void goToFocusTab()}>
                Back to focus tab
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void browser.runtime.openOptionsPage()}
            >
              Allowlist &amp; history
            </button>
          </div>
        </div>

        <p className="shield-foot">
          {info.frozenCount === 1 ? '1 tab is' : `${info.frozenCount} tabs are`} on ice across your
          windows. Thawed tabs reload, so unsent text may be lost.
        </p>
      </section>
    </main>
  );
}
