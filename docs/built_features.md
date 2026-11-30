# Built features

Wishes that **left the Open board** and **shipped** on `experiment`. Technical detail stays in [`CHANGELOG.md`](CHANGELOG.md) — this file is the readable index (one row = one user-visible wish).

When something ships: copy from [`desirables.md`](desirables.md) Open (keeping the same **D-** id when it was parked) or register retroactively as **D-R** ids below. Add **Proof** link; optional **Visual** → [`presentation/shots/`](presentation/shots/) for live app captures.

| Id | Date done | Area | Wish (one sentence) | Proof | Visual (optional) |
| --- | --- | --- | --- | --- | --- |
| D-030 | 2026-11-30 | Events / Calendar | Add a manually selected Heaven category, shown in gold and never assigned automatically by the crawler. | [CHANGELOG — Add Heaven as a manual event category](CHANGELOG.md#2026-11-30--add-heaven-as-a-manual-event-category) | — |
| D-033 | 2026-11-29 | Insights | Show Reach KPI details by cell, provide clickable totals for all cell and member details, include every active role in login counts, and keep cell-specific member details readable. | [CHANGELOG — Reach drilldowns and immediate event feedback](CHANGELOG.md#2026-11-29--reach-drilldowns-collapsible-filters-and-immediate-event-feedback) | — |
| D-032 | 2026-11-28 | Import | Persist an admin-only, expandable history of imports with the same added and edited member details shown after the current import, using existing audit storage where practical. | [CHANGELOG — Insights drilldowns, login history and import history](CHANGELOG.md#2026-11-28--insights-drilldowns-login-history-and-import-history) | — |
| D-031 | 2026-11-28 | Insights | Add scoped KPI drilldowns, a durable login history for future active-member counts and percentages, alphabetic expandable cell attendance details, and exports/shares that reflect the selected Insights tab. | [CHANGELOG — Insights drilldowns, login history and import history](CHANGELOG.md#2026-11-28--insights-drilldowns-login-history-and-import-history) | — |
| D-R13 | 2026-11-26 | Attendance / Feedback | Let people confirm attendance and submit optional event feedback any time after the event finishes. | [CHANGELOG — Confirm attendance after an event ends](CHANGELOG.md#2026-11-26--confirm-attendance-after-an-event-ends) | — |
| D-R12 | 2026-11-19 | Insights / Attendance / Calendar | Show upcoming attendees and cell numbers, apply the agreed role rules for viewing, adding and removing attendees, and place date controls below the calendar time setting. | [CHANGELOG — Show attendees and booking controls consistently](CHANGELOG.md#2026-11-19--show-attendees-and-booking-controls-consistently) | — |
| D-029 | 2026-11-18 | Scraper / Pending | Configure Brave Eventbrite search timing, pages and query inputs with a formed-query preview and dedicated manual search; filter Pending by source platform. | [CHANGELOG — Configure Eventbrite discovery and filter Pending by platform](CHANGELOG.md#2026-11-18--configure-eventbrite-discovery-and-filter-pending-by-platform) | — |
| D-027 | 2026-11-17 | Calendar | Show a live current-time line in the Day and Week calendar grids when today is visible. | [CHANGELOG — Paste event details and show current time](CHANGELOG.md#2026-11-17--paste-event-details-and-show-current-time) | — |
| D-026 | 2026-11-17 | Events | Let an editor paste event-page content when a site blocks URL import, then preview, correct and save extracted details. | [CHANGELOG — Paste event details and show current time](CHANGELOG.md#2026-11-17--paste-event-details-and-show-current-time) | — |
| D-025 | 2026-11-17 | Events / Calendar | Cell leaders and admins can import a reviewed event from a public page and see category artwork before event titles in calendar views. | [CHANGELOG — Add events from a page and show category art on calendar events](CHANGELOG.md#2026-11-17--add-events-from-a-page-and-show-category-art-on-calendar-events) | — |
| D-024 | 2026-11-17 | Events | Edit a recurring series schedule by shifting the selected and later dates/times together. | [CHANGELOG — Shift recurring event schedules](CHANGELOG.md#2026-11-17--shift-recurring-event-schedules) | — |
| D-023 | 2026-11-17 | Calendar | Return to the same calendar view and day after adding or editing an event; default to Day at sign-in. | [CHANGELOG — Return to the same calendar place](CHANGELOG.md#2026-11-17--return-to-the-same-calendar-place) | — |
| D-022 | 2026-11-17 | Events | Edit a recurring event either for one occurrence or for that occurrence and later dates in its series. | [CHANGELOG — Edit one event or its series](CHANGELOG.md#2026-11-17--edit-one-event-or-its-series) | — |
| D-R11 | 2026-11-09 | Booking | Cell leaders can book people from their own cell onto an event (named list + Book on the event page). | [CHANGELOG — Book people in your cell](CHANGELOG.md) | — |
| D-R10 | 2026-11-09 | Members | Expert Members list for admin and cell leader: search, filter every column, A→Z / Z→A sort. | [CHANGELOG — Members expert list](CHANGELOG.md) | — |
| D-016 | 2026-11-09 | Home | Signed-in Home is one next event, then a list — not six empty bands. | [CHANGELOG — Formatting (D-016–D-019, D-021)](CHANGELOG.md) | — |
| D-017 | 2026-11-09 | Calendar | Month cells show dots, not a chopped clock like `14:0…`. Full titles live in the day agenda. | Same CHANGELOG section | — |
| D-018 | 2026-11-09 | Booking | After Attend, status is Going until the event ends (not unconfirmed). | Same CHANGELOG section | — |
| D-019 | 2026-11-09 | Event | Event page is title, when, where, I’m going; hide junk Place / form labels. | Same CHANGELOG section | — |
| D-021 | 2026-11-09 | Welcome | First paint must not ghost the brand (welcome animation from opacity 0). | Same CHANGELOG section | — |
| D-R01 | 2026-11-09 | Home | **For you** suggestions from bookings and attended events; after **I went**, loved/fine/not-for-me plus private note. | [CHANGELOG — For you + after-event feedback](CHANGELOG.md) | `presentation/shots/calendar-today.png` |
| D-R02 | 2026-11-09 | Mobile | Month day-agenda, tablet split, collapsible phone map, PWA manifest (no offline Attend), Playwright device matrix. | [CHANGELOG — Mobile UX max-out](CHANGELOG.md) · [MOBILE-MATRIX.md](MOBILE-MATRIX.md) | — |
| D-R03 | 2026-11-09 | Pending | Event Link new tab, tile → edit, hover preview, multi-approve/discard; **Time not listed** instead of fake midnight range. | [CHANGELOG — Pending polish + member feedback hub](CHANGELOG.md) | — |
| D-R04 | 2026-11-09 | Insights | Leaders and admins see member feedback ratings with filters and CSV export; comments stay private. | Same CHANGELOG section | `presentation/shots/insights-kpis.png` |
| D-R05 | 2026-11-09 | Members | Batch **Delete selected** with typed DELETE and count confirm; cannot delete self. | [CHANGELOG — 7 Nov Members](CHANGELOG.md) | — |
| D-R06 | 2026-11-09 | Pending | Queue only shows events that have not finished; past PENDING auto-discarded on open. | [CHANGELOG — Pending hides past events](CHANGELOG.md) | — |
| D-R07 | 2026-11-09 | Scraper | Priority box stores extras only; Run merges frozen Birmingham **discovery pack**; clearer last-scrape card. | [CHANGELOG — Scraper extras-only box](CHANGELOG.md) | — |
| D-R08 | 2026-11-09 | Scraper | Pending type/format filters; pack-first run; friendlier run summary. | [CHANGELOG — Pending filters + pack-first scrape](CHANGELOG.md) | — |
| D-R09 | 2026-11-08 | Scraper | Frozen Birmingham discovery pack (~1204 Nov / ~175 Christian live harvest). | [CHANGELOG — Frozen discovery pack](CHANGELOG.md) · [scraper-discovery.md](scraper-discovery.md) | — |

**D-R** = registered retroactively (wish was not parked with a `D-` id at the time). New ships should keep the original **D-xxx** from Open when possible.
