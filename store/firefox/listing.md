# Firefox Add-ons (AMO) submission kit

Everything to paste into the [AMO Developer Hub](https://addons.mozilla.org/developers/) when
submitting TabFreezer as a listed add-on.

## Files to upload

Built with `npm run package:firefox`:

| File | Purpose |
| --- | --- |
| `.output/tabfreezer-0.1.0-firefox.zip` | **Add-on file** — upload on the "Upload Version" step. |
| `.output/tabfreezer-0.1.0-sources.zip` | **Source code archive** — upload when AMO asks for sources because the build is minified (WXT/Vite). |

The build is minified with standard Vite/WXT tooling; rebuild from the sources archive with:

```sh
npm ci
npm run build:firefox
```

## Listing fields

**Name**

```
TabFreezer
```

**Summary** (shown in search results)

```
Freeze every tab except the one you're focusing on. Timed focus sessions, a calm on-ice shield, and one 5-minute borrowed tab at a time. Local-only: no accounts, no analytics, no network requests.
```

Length: 195 characters (AMO limit is 250).

**Description**

```markdown
TabFreezer helps you stop tab-hopping and get one thing done. Start a timed focus session, and every other tab — in every window — is swapped for a calm "on ice" shield page. When the timer ends, every shield reloads the page it was hiding.

**What you get**

- **Named focus sessions** — describe what you're working on, then pick 25, 50 or 90 minutes, or a custom length from 1 minute to 10 hours. Forgot to name it? Rename the focus topic mid-session without disturbing the clock.
- **Freeze everything else** — every other tab in every window becomes an "on ice" shield. Pinned tabs, allowlisted sites (Gmail, Google Calendar, Google Drive by default) and the focus tab itself stay open. New tabs freeze as soon as they load a page.
- **Borrow one tab at a time** — hold the shield button for 2 seconds to borrow that tab for 5 minutes. Borrowing pauses the focus clock and shows a live countdown in the popup, on every frozen tab and on the toolbar badge. Borrowing a second tab re-freezes the first. Press **Freeze now** in the popup to end a borrow early.
- **Control the clock** — pause and resume, extend by +5, +15 or +25 minutes, type any custom amount from 1 to 120 minutes, or end early after a confirmation. Extend controls are hidden while a tab is borrowed.
- **Audible cues** — a soft bell when a focus session ends and a distinct beep pattern when borrowed time runs out. Both are generated locally and bundled with the extension; sounds can be switched off in settings.
- **Light and dark** — follows your system theme or can be forced to Light or Dark in settings.
- **Crash- and restart-safe** — if Firefox restarts mid-session, the session resumes from its last heartbeat when Firefox comes back. Time spent closed is not counted, and frozen tabs are frozen again.
- **Focus history** — today's focus time, a 7-day chart, recent sessions, distractions iced and tabs thawed, kept locally for 90 days. You can clear it at any time.
- **Quick tour** — a short onboarding page on first install, reopenable any time from settings.

**Your data stays yours**

TabFreezer is local-only. There are no accounts, no analytics, no ads and no network requests. It requests no host permissions and injects no content scripts. Everything — settings, the active session and history — is stored only in Firefox's extension storage on your device.

**Good to know**

- Thawing reloads a tab's page, so unsaved form text and scroll position are lost. That's the trade-off that guarantees frozen tabs cannot keep running or playing sound in the background.
- Only http and https pages are frozen. Browser pages, pinned tabs and allowlisted sites are left alone.
- Private windows are covered only after you allow the add-on to run in Private Windows (Firefox's Add-ons Manager → TabFreezer → Details → Run in Private Windows).
```

**Category**

Tabs (the AMO form lists one category; Tabs is the best fit for a tab-freezing
focus tool).

**Tags**

`focus`, `productivity`, `tabs`, `distraction blocker`, `timer`, `local-only`

**License**

Pick your preferred license in the AMO dashboard. If you want open source, MIT or MPL-2.0 fit
this codebase; "All Rights Reserved" is fine for a closed-source listing. If you choose an
open-source license, add a `LICENSE` file to the repo and link it.

**Privacy policy URL**

Host `privacy.md` at a public URL and paste it here — for example a GitHub Pages page
(`https://<user>.github.io/<repo>/privacy` if you rename the file to `privacy.md`), or a public
repo page. The contact email is already filled in as `yahyeabdihashi189@gmail.com`.

**Data collection consent**

The manifest declares `browser_specific_settings.gecko.data_collection_permissions.required =
["none"]`. On AMO's consent screen, select **"This add-on does not collect or transfer any
data"** — no additional data types.

**Support email / support URL**

Use a real contact email you monitor (`yahyeabdihashi189@gmail.com`), and optionally your public
repository URL.

## Version notes

Paste the text from `store/firefox/version-notes.md` into AMO's **Version notes** field.

## Reviewer notes

Paste this into the "Notes to Reviewer" field:

```
TabFreezer is a local-only focus timer. It requests tabs, storage, alarms and notifications.
There are no host permissions, no content scripts, no remote code and no network requests.
No account, sign-in or test credentials are required — every feature works completely offline
and can be tested with any ordinary https pages.

Build from source (the submitted build is minified by Vite/WXT):
1. Unzip the uploaded source archive.
2. Run `npm ci` (Node.js 20+ and npm).
3. Run `npm run build:firefox`.
4. The exact submitted files are produced in `.output/firefox-mv3/` (load its manifest.json
   temporarily with about:debugging, or zip its contents).

Quick test:
1. After install, finish or skip the onboarding tab.
2. Open two ordinary https tabs (e.g. example.com and example.org), click the TabFreezer toolbar
   icon on one of them, optionally type a topic, pick 25m, and press "Start focus session".
   The other tab is replaced by the "This tab is on ice." shield page; the focus tab stays.
3. On the shield tab, press and hold "Hold to thaw" for 2 seconds: the tab reloads for a 5-minute
   borrow, the focus clock pauses, and the popup shows a borrow countdown and "Freeze now".
   Leaving the tab or waiting for the borrow to expire freezes it again.
4. Press "Pause", "+5m", "Custom" (type 7 and press "Add time"), "Resume", "Edit" (rename the topic) and "End session" in the popup.
5. The options page (Allowlist & history) manages the allowlist, notifications, sounds,
   appearance and local history.

The submitted build is minified by Vite/WXT from the included source archive
(`npm ci && npm run build:firefox`). The same source is used for the Chrome build.
The bundled React DOM sets `dangerouslySetInnerHTML` through `Reflect.set` instead of an
`innerHTML` assignment; TabFreezer does not use `dangerouslySetInnerHTML` anywhere, and
`npm run lint:firefox` reports 0 errors and 0 warnings.
```

## Screenshots

Ready-made 1280×800 screenshots for the listing live in `store/firefox/screenshots/`.
Upload them in this order and paste each caption into AMO's **Caption** field (also in
`store/firefox/screenshots/captions.txt`):

1. `01-popup-idle-light.png`
   **Caption:** Start a focus session: name what you're working on and pick 25, 50, 90 minutes or a custom length.
2. `02-active-session-dark.png`
   **Caption:** While you focus, a calm clock shows time left — pause, extend by any amount from 1 to 120 minutes, or edit the focus topic.
3. `03-shield-on-ice-light.png`
   **Caption:** Every other tab becomes an on-ice shield page. Hold the button for 2 seconds to borrow it for 5 minutes.
4. `04-settings-light.png`
   **Caption:** Allowlist sites that never freeze, and see your local focus history — kept only in this browser.
5. `05-onboarding-light.png`
   **Caption:** The first-run quick tour: name one thing, freeze everything else, and hold 2 seconds to borrow a tab.

## After submission

- AMO review for a local-only extension is usually hours to a few days.
- Once approved, the public listing is `https://addons.mozilla.org/firefox/addon/tabfreezer/`
  (slug editable before approval).
- To ship an update: bump the version, run `npm run package:firefox`, and upload the new
  `-firefox.zip` under the same add-on. Keep the gecko ID in `wxt.config.ts` unchanged.
- Prefer link-only distribution? Submit as **"On your own"** (unlisted) instead — Mozilla signs
  the `.xpi` and you host it yourself; the same zip and source steps apply.
