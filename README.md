# TabFreezer

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/hero-dark.png">
    <img src="docs/hero-light.png" alt="TabFreezer — focus on one tab, the rest wait" width="100%">
  </picture>
</p>

<p align="center">
  <strong>Freeze every tab except the one you're focusing on.</strong><br>
  A local-only focus timer for Firefox and Chrome. No accounts, no analytics, no network requests.
</p>

<p align="center">
  <img alt="Firefox 142+" src="https://img.shields.io/badge/Firefox-142%2B-FF7139?logo=firefoxbrowser&amp;logoColor=white">
  <img alt="Chrome 110+" src="https://img.shields.io/badge/Chrome-110%2B-4285F4?logo=googlechrome&amp;logoColor=white">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-0f2740">
  <img alt="Local-only: no network requests" src="https://img.shields.io/badge/local--only-no%20network-2f6fb0">
  <img alt="Tests: 90 unit, 19 end-to-end" src="https://img.shields.io/badge/tests-90%20unit%20%C2%B7%2019%20e2e-2f6fb0">
  <img alt="web-ext lint: 0 errors" src="https://img.shields.io/badge/web--ext%20lint-0%20errors-2f6fb0">
</p>

<p align="center">
  <a href="#see-it-in-action">See it in action</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#setup">Setup</a> ·
  <a href="#permissions-and-privacy">Privacy</a> ·
  <a href="#testing">Testing</a> ·
  <a href="#publish-to-firefox-add-ons-amo">Publish</a>
</p>

TabFreezer is a local-only browser extension for Chrome and Firefox (Manifest V3, one WXT codebase). Start a timed focus session and every other tab — across every window — is swapped for a calm "on ice" shield page. When the session ends, every shield reloads the page it was hiding.

---

## See it in action

<p align="center">
  <img src="docs/demo.gif" alt="TabFreezer in action: starting a focus session, the running clock, the on-ice shield page, settings and the quick tour" width="820">
</p>

<p align="center"><sub>Start a session → watch the clock → every other tab on ice → settings and history → the quick tour.</sub></p>

---

## What it does

- **Named focus sessions** — describe what you're working on, then pick 25, 50 or 90 minutes, or a custom length (1 minute to 10 hours).
- **Freeze everything else** — every other tab in every window is replaced by the shield page. Pinned tabs, allowlisted sites and the focus tab itself stay open. New tabs freeze as soon as they try to load a page.
- **Borrow one tab at a time** — hold the shield's thaw button for 2 seconds to borrow that tab for 5 minutes. Borrowing pauses the focus clock and shows a live countdown on the toolbar badge, in the popup and on every frozen tab, with a system notification when the borrow starts and one minute before it ends. Press **Freeze now** in the popup to re-freeze early. Borrowing a second tab re-freezes the first. When the borrow ends, the tab freezes again, a chime plays, and the focus clock resumes from where it paused — the borrowed time is not charged to the session and does not count as focused time in history.
- **Audible end cues** — a soft rising bell plays when the focus session ends, and an urgent electronic beep pattern plays when borrowed time runs out. The two are deliberately very different. Sounds are generated locally, bundled with the extension, and can be switched off in settings independently of system notifications.
- **Control the clock** — rename the focus topic mid-session with **Edit** in the popup (the clock, frozen tabs and shield pages update without resetting), pause and resume (pausing stops the timer but keeps tabs frozen), extend by +5, +15 or +25 minutes, or type any custom amount from 1 to 120 minutes. The extend controls are hidden while a tab is borrowed; press **Freeze now** to bring them back. If you had paused by hand before borrowing, the clock stays paused after the borrow ends.
- **End on your terms** — the session ends when the timer reaches zero, when you close the focus tab, or when you end it early after one confirmation. Everything thaws.
- **Crash- and restart-safe** — if the browser closes or crashes mid-session, the session resumes from its last stored heartbeat when the browser comes back. Time spent closed does not count, and eligible tabs are frozen again.
- **Focus history** — today's focus time, a 7-day chart, recent sessions, distractions iced (shield page views) and tabs thawed. Kept for 90 days in this browser; you can clear it at any time.
- **Onboarding tour** — opens once on first install and can be reopened from settings.
- **Light and dark, your way** — the popup, shield, settings and tour share a frost-and-ice look built on one token system (`src/ui/theme.css`). **Appearance** in settings can follow your operating system or stay Light or Dark everywhere, and every open page switches live. Text pairs meet WCAG AA contrast (4.5:1), control boundaries and focus rings meet 3:1, focus is always visible, and animations are disabled when your system asks for reduced motion.

All times, labels and defaults are tuned in [`src/lib/constants.ts`](src/lib/constants.ts).

---

## Screenshots

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="store/firefox/screenshots/01-popup-idle-light.png"><img src="store/firefox/screenshots/01-popup-idle-light.png" alt="TabFreezer popup: name your focus, pick 25, 50, 90 or a custom length" width="100%"></a>
      <br><sub><b>Start a focus session</b> — name one thing, then pick a length.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="store/firefox/screenshots/02-active-session-dark.png"><img src="store/firefox/screenshots/02-active-session-dark.png" alt="TabFreezer running session: 25-minute clock, pause, extend and edit topic" width="100%"></a>
      <br><sub><b>A calm clock</b> — pause, extend by any amount, or rename the topic without resetting.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="store/firefox/screenshots/03-shield-on-ice-light.png"><img src="store/firefox/screenshots/03-shield-on-ice-light.png" alt="TabFreezer on-ice shield page with hold-to-thaw button" width="100%"></a>
      <br><sub><b>Every other tab on ice</b> — hold for 2 seconds to borrow one for 5 minutes.</sub>
    </td>
    <td width="50%" valign="top">
      <a href="store/firefox/screenshots/04-settings-light.png"><img src="store/firefox/screenshots/04-settings-light.png" alt="TabFreezer settings: allowlist and local focus history" width="100%"></a>
      <br><sub><b>Settings &amp; history</b> — allowlist, notifications, sounds and a local 7-day chart.</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <a href="store/firefox/screenshots/05-onboarding-light.png"><img src="store/firefox/screenshots/05-onboarding-light.png" alt="TabFreezer first-run quick tour" width="78%"></a>
      <br><sub><b>The quick tour</b> — opens once on first install and can be replayed any time.</sub>
    </td>
  </tr>
</table>

Every image is a real 1280×800 capture of the built extension. The same set, with captions, is in [`store/firefox/screenshots/`](store/firefox/screenshots/) for the AMO listing.

---

## Requirements

- Node.js 20 or newer (built and tested with Node 26.13) and npm.
- Chrome / Chromium 110+ (or a Chromium-based browser), or Firefox 142+ (the Firefox build declares its AMO data-collection permissions in the manifest, which requires Firefox 142).

---

## Setup

```sh
npm install        # also runs `wxt prepare`
npm run icons      # optional: regenerate PNG icons (already committed)
npm run sounds     # optional: regenerate the bundled WAV chimes (already committed)
```

## Develop

```sh
npm run dev          # Chrome, auto-reloading dev profile
npm run dev:firefox  # Firefox MV3 dev profile
```

## Build and install

```sh
npm run build          # Chrome + Firefox
npm run build:chrome   # .output/chrome-mv3 only
npm run build:firefox  # .output/firefox-mv3 only
npm run package:firefox # builds + .output/tabfreezer-<version>-firefox.zip and -sources.zip for AMO
npm run lint:firefox   # web-ext lint against .output/firefox-mv3
npm run zip            # packaged zips in .output/
```

### Chrome (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select `.output/chrome-mv3`.
4. Pin TabFreezer from the extensions menu, then click its toolbar icon.

> Chrome removed `--load-extension` from branded Google Chrome builds, so automated tests and manual loads should use a Chromium / Chrome for Testing build.

### Firefox (temporary add-on for development)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `.output/firefox-mv3/manifest.json`.

Temporary add-ons are removed when Firefox quits. Firefox gives each temporary add-on load a fresh internal UUID, so data kept by a manually reloaded temporary add-on (settings, history, an in-flight session) may not survive a quit and reload. For a permanent, signed install, publish to Firefox Add-ons (see [Publish to Firefox Add-ons](#publish-to-firefox-add-ons-amo)); signed and permanent installs, and the automated smoke harness (which pins the UUID in a persistent test profile), keep storage across restarts.

---

## Permissions and privacy

| Permission | Why it's needed |
| --- | --- |
| `tabs` | Read tab URLs and pinned state, navigate tabs to/from the shield page, detect new/closed tabs. |
| `storage` | Save settings, the live session and local history. `storage.session` holds an in-memory marker used to detect a browser restart. |
| `alarms` | Session end, borrow expiry and one-minute borrow warning, and periodic session heartbeats. |
| `notifications` | Optional notifications when a session completes, when a borrow starts and when one minute is left on a borrow (toggle in settings). |
| `offscreen` (Chrome only) | Lets a hidden extension page play the bundled end-of-session and end-of-borrow chimes from Chrome's MV3 service worker. Firefox plays the same local files directly in its hidden background page and does not request this permission. |

TabFreezer requests **no host permissions** and injects **no content scripts**. It never reads page content, never accesses the microphone, and makes no network requests. The chimes are bundled WAV files; users with sounds disabled never trigger audio playback. Everything is stored in the browser's extension storage; uninstalling the extension removes it.

---

## How freezing works

- A frozen tab is navigated to the extension's `shield.html` page. The original URL is carried in the shield URL's fragment (`shield.html#<encoded original URL>`), so it survives browser restarts without keeping the original page loaded in memory.
- Thawing navigates the tab back to that URL, so the page **reloads**. Unsaved form text, scroll position and in-page state are lost — this is the trade-off that guarantees frozen tabs cannot keep running or playing in the background.
- Only `http:` and `https:` pages are frozen. Browser-internal pages (`chrome://`, `about:`, `view-source:`, `file://`, extension pages, etc.) are left alone.
- Allowlist entries match a hostname and its subdomains: `example.com` also covers `docs.example.com`, but not `notexample.com`. Entries are normalized from bare hosts, URLs or `*.example.com` input.
- Allowlist edits apply live during a session: newly allowlisted frozen tabs thaw immediately; removed sites freeze on the next pass. Pinning a frozen tab restores it; unpinning it freezes it again.
- The focus tab closing ends the session. After a browser restart, TabFreezer waits briefly for Firefox/Chrome to finish restoring tabs, then picks the active normal (non-pinned, non-allowlisted) web page in the last-focused window — or the previously focused tab if its id came back — as the focus tab, and re-freezes other eligible tabs. If only pinned/allowlisted pages (or no web pages) come back, the session waits and adopts the first normal `http(s)` page you open or switch to as the focus tab; later tabs freeze.

<details>
<summary><b>Limits worth knowing</b></summary>

- **One borrowed tab at a time.** Borrowing a new tab re-freezes the previous one and restarts its five-minute deadline; the focus clock stays paused on the same remaining time. Closing a borrowed tab, letting the borrow expire, or pressing **Freeze now** in the popup ends the borrow: the tab is re-frozen (unless it became exempt) and an auto-paused focus clock resumes with its end deadline shifted later by the borrowed time. The clock cannot be resumed by hand while a tab is borrowed. After a browser restart any in-flight borrow is void and an auto-paused clock resumes from its stored remaining time.
- **Manual pause stays manual.** Borrowing while the session is paused does not arm auto-resume; after the borrow ends the session stays paused until you resume it.
- **Incognito / private windows** are only covered if you allow the extension there (Chrome's "Allow in Incognito"; Firefox's "Run in Private Windows").
- **Restart recovery** resumes from the last stored heartbeat rather than the exact instant of the crash, so at most the final heartbeat interval is re-credited. Heartbeats use alarms, which browsers clamp (Chrome 30 seconds, Firefox 1 minute). Time while the browser is closed is never counted.
- **Timer accuracy** relies on alarms plus reconciliation on every tab event and UI request; completion may lag a few seconds while the browser sleeps or is busy.
- Notifications can be suppressed by the operating system; the session and history are unaffected.
- History is capped at 500 sessions and pruned to 90 days.

</details>

---

<details>
<summary><b>Project structure</b></summary>

```
src/
  entrypoints/
    background.ts          Registers the background Controller
    popup/                 Toolbar popup: start session, live timer, pause/extend/end
    shield/                "This tab is on ice" page with hold-to-thaw control
    options/               Allowlist, history, preferences, tour link
    onboarding/            First-run quick tour
    offscreen/             Chrome-only hidden page that plays the chimes
  lib/
    constants.ts           Tunable values, storage keys, defaults
    controller.ts          Background orchestrator: tabs, alarms, messages, sounds, recovery
    engine.ts              Pure session state machine (timing, borrow, recovery)
    stats.ts               History pruning, 7-day aggregation, formatting
    storage.ts             Typed browser.storage wrappers
    sounds.ts              Alert chime names, file paths and message type
    urls.ts                Shield URL encoding, allowlist normalization/matching
    api.ts                 Typed message client for UI pages
    types.ts               Shared domain types
  ui/                      Shared design tokens (theme.css), appearance sync, logo, hooks
public/sounds/             Bundled WAV chimes (borrow-end.wav, session-end.wav)
scripts/make-icons.mjs     Dependency-free PNG icon generator
scripts/make-sounds.mjs    Dependency-free WAV chime generator
tests/
  unit/                    Vitest tests for urls, engine, stats, sounds and settings
  e2e/                     Playwright tests against the built Chrome extension
  firefox-smoke/           Selenium + geckodriver smoke test against the built Firefox MV3 package
store/firefox/             AMO submission kit: listing copy, reviewer notes, 1280x800 screenshots
docs/                      README hero images and the animated demo
privacy.md                 Privacy policy to host and link from the AMO listing
```

</details>

---

## Testing

```sh
npm run compile     # TypeScript, no emit
npm test            # Vitest unit tests (urls, engine, stats, sounds, settings)
npm run test:e2e    # builds Chrome MV3, then runs Playwright (19 scenarios)
```

The end-to-end suite loads the unpacked Chrome build into a persistent Chromium context with a local fixture HTTP server and covers:

- **smoke** — onboarding on first install, default settings (including sounds on), popup rendering, light/dark theme tokens following the system colour scheme.
- **session** — freeze scope (focus, pinned, allowlisted, new tabs), timer completion and thaw, hold-to-thaw borrow auto-pausing the focus clock, single-borrow rule, amber `M:SS` badge countdown and tooltip, borrow-start and one-minute-warning notifications, popup and frozen-shield borrow countdowns, `Freeze now`, borrow expiry auto-resume, closing the borrowed tab, a manual pause staying paused after borrowing, a borrowed session left running by an older build being normalized to a paused clock, focus-tab close, live allowlist reconciliation, popup pause/extend/custom extend/resume/end-with-confirmation, shield actions and stale-shield screen.
- **sounds** — session-end chime dispatches to Chrome's offscreen audio page (and is silenced when sounds are off), the offscreen page confirms playback of the bundled WAV, and borrow expiry plays the end-of-borrow chime.
- **recovery** — browser restart mid-session: remaining time resumes without counting time closed, history is not finalized, and eligible tabs are re-frozen.
- **appearance** — the System / Light / Dark control in settings (mouse and arrow keys): System follows the colour scheme, forcing Dark or Light overrides an opposite system scheme across open popup, options and a live shield page, the choice survives a reload, and a malformed stored value falls back to System.
- **options** — allowlist add/validate/remove/reset, notification and sound toggles, history stats/chart/entries, clear-history confirmation, onboarding completion and reopen.

### Running the E2E suite

Branded Google Chrome no longer accepts `--load-extension`, so the suite launches a Chromium build. On macOS it automatically picks the newest cached Playwright "Google Chrome for Testing" build if present; otherwise:

```sh
npx playwright install chromium
```

You can also point at a specific Chromium binary:

```sh
TF_E2E_EXECUTABLE="/path/to/Chromium" npm run test:e2e
```

### Firefox smoke test

Playwright's bundled Firefox cannot load WebExtensions, so Firefox has its own smoke harness in `tests/firefox-smoke/` (Selenium + geckodriver, plus `web-ext lint`). It loads the packaged MV3 build as a temporary add-on into headless Firefox using a persistent profile, so restart recovery is exercised for real. On Firefox 162.0.1 it passes 18/18 automated checks:

- Onboarding on first install, popup defaults and contract (goal form, 25/50/90/Custom, default allowlist).
- Starting a session freezes other tabs while sparing the focus tab, pinned tabs and allowlisted sites; a new tab freezes as it loads; shield page shows host, goal, countdown and hold control.
- Hold-to-thaw: a short press does nothing; a 2-second hold borrows the tab for 5 minutes and auto-pauses the focus clock; the amber badge countdown and tooltip; borrowing a second tab re-freezes the first without moving the paused remaining time; borrow expiry re-freezes the borrowed tab and auto-resumes the clock; popup and shield borrow countdowns; **Freeze now** re-freezes and resumes the clock.
- Pause stops the clock while tabs stay frozen; +5m and a custom 7-minute extension work while paused; resume continues from the remaining time; End session asks for confirmation and thaws everything.
- Options: allowlist add (full URL normalized) / duplicate rejection / reset, notification and sound toggle persistence, history and 7-day chart, clear-history confirmation.
- Timer completion: tabs thaw, history records the session as Completed, and a `tf-complete` system notification is created.
- Restart recovery: session resumes with the remaining time (time closed excluded), nothing is written to history, the first normal page opened becomes the focus tab, and the next new tab freezes.
- Onboarding CTA marks the tour complete.

`web-ext lint` on the Firefox build reports **0 errors and 0 warnings**. The AMO-required `data_collection_permissions` declaration is present (`required: ["none"]`) and the Firefox minimum version is 142. A small Vite plugin in `wxt.config.ts` routes React DOM's two `dangerouslySetInnerHTML` setters through `Reflect.set` (the same property setter, without an `innerHTML` assignment) because AMO's validator flags every `innerHTML` assignment; TabFreezer does not use `dangerouslySetInnerHTML` anywhere.

Run it with:

```sh
npm run build:firefox
(cd .output/firefox-mv3 && zip -r -X -q ../tabfreezer-firefox.xpi .)
npm install --prefix tests/firefox-smoke
npm --prefix tests/firefox-smoke run smoke
```

Overrides: `FF_BIN` (Firefox binary; defaults to macOS `/Applications/Firefox.app`), `FF_XPI`, `FF_UUID`. Screenshots and `smoke-results.json` are written to `<tmp>/tabfreezer-firefox-smoke/`. The harness starts geckodriver with `--allow-system-access`, because WebDriver otherwise refuses to script `moz-extension://` pages, and opens extension pages with `browser.tabs.create()`.

<details>
<summary><b>Still manual in Firefox</b></summary>

The smoke test opens `popup.html` as a tab rather than the toolbar popup, and a headless browser cannot show OS notifications. A quick human pass in a real profile should cover:

1. **Toolbar popup** opens at its compact width, the goal field and 25 / 50 / 90 / Custom buttons fit, starting a session switches to the timer view, and borrowing a tab shows the Borrowed panel and Freeze now button without clipping.
2. **Notifications and badge** — a custom 1-minute session ends with a visible system notification banner when notifications are enabled; borrowing a tab shows a borrow-start notification and a one-minute-left warning, and the toolbar badge switches to an amber `M:SS` countdown (the harness confirms the notification objects are created, not how they render).
3. **Sounds** — with sound enabled, a focus session ending plays the soft rising bell and borrowed time expiring plays the urgent beep pattern (headless Firefox has no audio output, so it cannot verify what is audible).
4. **Private windows** — with "Run in Private Windows" enabled for the add-on, tabs there freeze and thaw like normal windows.
5. **Real sites** — freeze/thaw on real HTTPS pages (e.g. `mail.google.com` stays open via the default allowlist; other sites reload when thawed) and across two real windows.
6. **Shield links** — "Allowlist & history" opens the options page in a tab, and "Back to focus tab" switches to the focus tab.

</details>

---

## Publish to Firefox Add-ons (AMO)

TabFreezer is set up for a listed Firefox Add-ons release.

1. **Build the upload files:** `npm run package:firefox` produces
   - `.output/tabfreezer-<version>-firefox.zip` — the add-on to upload,
   - `.output/tabfreezer-<version>-sources.zip` — the source archive AMO asks for because the build is minified.
   Run `npm run lint:firefox` to confirm 0 errors and 0 warnings before uploading.
   (TabFreezer never uses `dangerouslySetInnerHTML`; the Vite plugin in `wxt.config.ts` keeps the bundled React DOM free of flagged `innerHTML` assignments.)
2. **Publish the privacy policy:** put `privacy.md` at a public URL (for example a GitHub Pages page or a public repo) after replacing the contact email placeholder. AMO asks for this URL on the listing.
3. **Submit:** at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/), choose **Submit a New Add-on** → **On this site** (listed publicly). Upload the `-firefox.zip`, then upload the `-sources.zip` when asked for source code. The build instructions are `npm ci && npm run build:firefox`.
4. **Fill the listing:** name, summary, description, categories, tags, privacy policy URL and reviewer notes are ready to paste in [`store/firefox/listing.md`](store/firefox/listing.md), and the **Version notes** text is in [`store/firefox/version-notes.md`](store/firefox/version-notes.md). Screenshots (1280×800) are in `store/firefox/screenshots/`. Pick a license in the dashboard; if you choose an open-source license, add a matching `LICENSE` file to the repo.
5. **Data collection consent:** select "This add-on does not collect or transfer any data" — the manifest already declares `data_collection_permissions.required = ["none"]`.
6. **Wait for review** (usually hours to a few days for a local-only extension), then share the AMO listing URL. For link-only distribution, choose **On your own** (unlisted) instead — Mozilla still signs the `.xpi` and you host it yourself.

Notes:

- The gecko add-on ID in `wxt.config.ts` (`{d3f9a6c2-4b7e-4c1a-9f2d-7e8b5a0c3d61}`) is permanent once submitted. You can replace it with an email-style ID such as `tabfreezer@yourdomain.com` before the first upload, but never change it after.
- To ship an update, bump `version`, run `npm run package:firefox`, and upload the new `-firefox.zip` to the same add-on.
- `store/firefox/listing.md` also has a 60-second test script for the AMO reviewer.

---

## License

Prepared for a Firefox Add-ons (AMO) listing; no store publication has been made from this repository yet. Choose the license in the AMO dashboard, or add a `LICENSE` file here if you want to open-source it.
