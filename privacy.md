# TabFreezer Privacy Policy

**Effective date:** 18 December 2026

TabFreezer is a local-only browser extension. It does **not** collect, transmit, sell, or share
any personal data.

## What TabFreezer does not do

- No accounts or sign-in.
- No analytics, telemetry, crash reporting, or usage statistics.
- No advertising or tracking.
- No network requests of any kind. Nothing ever leaves your browser.
- No host permissions and no content scripts: TabFreezer cannot read the content of the pages
  you visit.

## What stays on your device

TabFreezer saves the following in your browser's own extension storage, solely so the extension
can work:

- **Settings** — your allowlist of sites, notification and sound toggles, appearance choice, and
  whether you have seen the quick tour.
- **Active session** — the focus topic you type, session start/end times, the chosen duration,
  whether the session is paused, and which tab (if any) is currently borrowed.
- **Focus history** — for the last 90 days: the focus topic, start and end times, planned and
  focused minutes, how the session ended, and counts of frozen-tab views and borrowed tabs.
- **A temporary restart marker** in in-memory session storage.

This data never leaves your device. It is not sent to the developer or any third party. Removing
the extension (or clearing its data in your browser) deletes it.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `tabs` | Read tab URLs and pinned state, swap non-focus tabs for the "on ice" shield page, detect new and closed tabs, and restore pages when a session ends. |
| `storage` | Save your settings, active session, and local focus history. |
| `alarms` | End a session on time, expire a borrowed tab, schedule the one-minute borrow warning, and keep the session heartbeat. |
| `notifications` | Optional system notifications when a session finishes, a borrow starts, and one minute before a borrow ends. Can be turned off in settings. |

No host permissions are requested. Only `http:` and `https:` pages are ever replaced by the
shield page.

## Notifications and sound

Notifications are generated locally by your browser. The end-of-session and end-of-borrow chimes
are audio files bundled with the extension and played locally; they are not downloaded.

## Changes

If this policy changes, the updated version will be published at this same address. TabFreezer
will continue to collect no data.

## Contact

Questions about this policy: **yahyeabdihashi189@gmail.com**
