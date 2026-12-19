# Version notes — TabFreezer 0.1.1

Paste this into AMO's **Version notes** field for 0.1.1.

```
First public release (0.1.1). Supersedes the 0.1.0 upload: this build adds custom session extensions and hides the extend controls while a tab is borrowed.

- Timed focus sessions: name what you're focusing on, then pick 25, 50 or 90 minutes, or a custom length from 1 minute to 10 hours.
- Freeze everything else: every other tab in every window is swapped for a calm "This tab is on ice." shield page. The focus tab, pinned tabs and allowlisted sites stay open; new tabs freeze as they load.
- Rename the focus topic mid-session from the popup (Edit) without resetting the clock, frozen tabs or shield pages.
- Borrow one tab at a time: press and hold the shield button for 2 seconds to borrow that tab for 5 minutes. The focus clock pauses while a tab is borrowed and resumes automatically when the borrow ends. Press "Freeze now" in the popup to end a borrow early.
- Clock controls: pause/resume, extend by +5, +15 or +25 minutes, add any custom amount from 1 to 120 minutes, and end early after one confirmation. Extend controls are hidden while a tab is borrowed.
- Audible cues: a soft rising bell when a session ends and a distinct urgent beep pattern when borrowed time runs out. Both are bundled locally and can be turned off in settings.
- Crash- and restart-safe: an interrupted session resumes after Firefox restarts without counting time spent closed, and eligible tabs are frozen again.
- Local-only focus history: today's focus time, a 7-day chart, recent sessions, distractions iced and tabs thawed; kept for 90 days in this browser and clearable at any time.
- Settings: editable allowlist (Gmail, Google Calendar, Google Drive, localhost and 127.0.0.1 by default), notification and sound toggles, System / Light / Dark appearance, and a link to replay the quick tour.
- First-run quick tour explaining naming a topic, freezing other tabs, and holding 2 seconds to borrow.
- Local-only privacy: no accounts, no analytics, no ads, no network requests, no host permissions and no content scripts. The manifest declares data_collection_permissions as none.
```
