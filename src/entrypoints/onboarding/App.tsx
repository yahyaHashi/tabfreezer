import { useState } from 'react';
import { browser } from 'wxt/browser';
import { api } from '@/lib/api';
import { BORROW_MS, DEFAULT_ALLOWLIST, HOLD_MS } from '@/lib/constants';
import { LogoMark } from '@/ui/LogoMark';
import { toMessage } from '@/ui/errors';
import './style.css';

export function App() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const holdSeconds = Math.round(HOLD_MS / 1000);
  const borrowLabel = BORROW_MS === 300_000 ? '5 minutes' : `${Math.round(BORROW_MS / 60_000)} minutes`;

  const finish = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.updateSettings({ onboardingComplete: true });
      setDone(true);
      // Works when the tour was opened in its own tab; otherwise the message stays visible.
      window.setTimeout(() => window.close(), 50);
    } catch (err) {
      setError(toMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboard">
      <header className="onboard-top">
        <div className="brand">
          <LogoMark size={36} />
          <span className="brand-name">TabFreezer</span>
        </div>
        <span className="chip">Local only · No account</span>
      </header>

      <main className="onboard-main">
        <section className="onboard-hero">
          <p className="eyebrow">A calmer way to focus</p>
          <h1 className="display onboard-title">
            Focus on one tab.
            <br />
            <em>The rest wait.</em>
          </h1>
          <p className="onboard-lead">
            Start a timed focus session and every other tab becomes a calm “on ice” page — across
            every window. When the timer ends, everything thaws.
          </p>
        </section>

        <ol className="steps">
          <li className="step">
            <span className="step-num num" aria-hidden="true">
              1
            </span>
            <h2 className="step-title">Name one thing</h2>
            <p>
              Open the toolbar popup, type what you’re working on, and pick 25, 50, 90, or a
              custom length.
            </p>
          </li>
          <li className="step">
            <span className="step-num num" aria-hidden="true">
              2
            </span>
            <h2 className="step-title">Everything else freezes</h2>
            <p>
              Other tabs are iced right away, and new tabs freeze as they load. Pinned tabs and
              allowlisted sites stay open.
            </p>
          </li>
          <li className="step">
            <span className="step-num num" aria-hidden="true">
              3
            </span>
            <h2 className="step-title">Hold {holdSeconds} seconds to borrow</h2>
            <p>
              Need a frozen tab? Hold its thaw button for {holdSeconds} seconds to borrow it for{' '}
              {borrowLabel}. The focus clock pauses while it’s borrowed and resumes with a chime
              when the borrow ends — the toolbar badge, popup and frozen tabs count down, and
              Freeze now in the popup ends the borrow early. Only one borrowed tab at a time —
              borrowing another re-freezes the first.
            </p>
          </li>
        </ol>

        <div className="onboard-notes">
          <div className="note">
            <h3>When the timer ends</h3>
            <p>
              Every tab thaws, a chime and notification tell you how it went, and a simple 7-day
              history is saved in this browser.
            </p>
          </div>
          <div className="note">
            <h3>Allowlisted from the start</h3>
            <div className="note-body">
              <ul className="note-chips" aria-label="Sites that never freeze">
                {DEFAULT_ALLOWLIST.map((entry) => (
                  <li key={entry}>
                    <code>{entry}</code>
                  </li>
                ))}
              </ul>
              <p>Add or remove any site in settings.</p>
            </div>
          </div>
          <div className="note">
            <h3>Yours alone</h3>
            <p>
              No accounts, no analytics, no network requests. Freezing navigates tabs to an
              extension page, so TabFreezer never reads page content.
            </p>
          </div>
        </div>

        <div className="onboard-cta">
          <button type="button" className="btn btn-primary btn-lg" onClick={() => void finish()} disabled={busy}>
            {busy ? 'Saving…' : 'Got it — let’s focus'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void browser.runtime.openOptionsPage()}
          >
            Open settings
          </button>
        </div>

        {done && (
          <p className="done" role="status">
            You’re all set. Close this tab and click the TabFreezer icon in your toolbar to start
            your first session.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </main>
    </div>
  );
}
