# Code Review — Delivery Desk

Reviewed commit `1b80034` (`src/index.html`, `build.py`, `dist/Delivery Desk.html`, `samples/sample-project-financials.xlsx`, `README.md`).

## Summary

The single-file offline architecture, File System Access + relative SharePoint path design (`WS.resolve`), baseline HTML escaping (`esc`), and responsive card layout are pragmatic and well-suited to the constraints. `dist/Delivery Desk.html` is in sync with `src/index.html`, and `samples/sample-project-financials.xlsx` matches the documented schema.

The findings below are ordered by severity.

---

## Critical / High Severity

### 1. Unconfirmed "Reset sample data" wipes live shared workspaces and traps Project 1 read-only
- **Location:** [`src/index.html#L218`](src/index.html#L218), [`src/index.html#L262`](src/index.html#L262)
- **Details:**
  - The **Reset sample data** button on the Reminders page remains visible when connected to a shared workspace (`WS`) and has no confirmation dialog. One click overwrites the shared `delivery-desk-data.json` with sample projects.
  - Unlike `#loadSample` ([`src/index.html#L254`](src/index.html#L254)), `#reset` does not strip `p.src` from sample Project 1. Project 1 then enters a contradictory state where `linked(p)` ([`src/index.html#L315`](src/index.html#L315)) renders Billing and Revenue read-only while `srcPanelWS` ([`src/index.html#L364`](src/index.html#L364)) renders it as unlinked with no Unlink or Refresh control.
- **Recommendation:** Hide `#reset` whenever `WS` is active (or require explicit confirmation and clear `src`/`srcFile`/`srcRead`).

### 2. Multi-laptop OneDrive sync races, rollback ping-pong, and swallowed import errors
- **Location:** [`save`](src/index.html#L125), [`importFin`](src/index.html#L284-L303), [`writeWS`](src/index.html#L317-L324), [`openWS`](src/index.html#L325-L330), [`syncSources`](src/index.html#L335-L346), [`readFin`](src/index.html#L355-L361), [`setInterval`](src/index.html#L380-L384)
- **Details:**
  - **Stale-file rollback and duplicate delay loop ([`L342`](src/index.html#L342)):** Checking `f.lastModified !== p.srcMod` (rather than `>`) triggers on *older* local workbooks. If `delivery-desk-data.json` syncs to Laptop B before OneDrive finishes syncing an updated `.xlsx`, Laptop B re-imports its stale `.xlsx`, reverts Billing/Revenue data, and writes `srcMod` backwards. Twenty seconds later, Laptop A sees the mismatch, re-imports the newer `.xlsx`, and logs duplicate delay entries on every cycle.
  - **Failed Excel imports marked as synced ([`L302`](src/index.html#L302), [`L342`](src/index.html#L342), [`L359`](src/index.html#L359)):** `importFin` catches and swallows all exceptions without rethrowing, so `syncSources` and `readFin` still execute `p.srcMod = f.lastModified; delete srcErr[p.id]; save()`. A failed import (e.g., transient OneDrive file lock or missing column) is silently marked synced and never retried. In addition, `syncSources` never calls `rerender()` after setting `srcErr[p.id]`.
  - **Unsynchronized `save` / `openWS` / `setInterval` races ([`L125`](src/index.html#L125), [`L317-L330`](src/index.html#L317-L330), [`L380-L384`](src/index.html#L380-L384)):**
    - `openWS` does not cancel or flush a pending `wsTimer`. Switching folders within 400 ms of an edit can fire `writeWS` against the newly opened workspace while `S` still holds the previous workspace's data, clobbering the new folder's JSON.
    - `setInterval` can overwrite `S` during the 400 ms debounce window without clearing `wsTimer`, and closing the tab within 400 ms silently drops unsaved edits (no `beforeunload` flush/guard).
    - `writeWS` has no in-flight serialization lock, and `cur.lastModified > wsMod + 1000` silently clobbers concurrent edits within 1 second. Note also that [`README.md#L36`](README.md#L36) states *"the last save wins"*, whereas line 320 aborts the later write so **the first save wins**.
  - **Cross-workspace state leakage ([`L325-L330`](src/index.html#L325-L330), [`L351`](src/index.html#L351)):** Switching workspaces does not clear `srcErr` or `wsSaved`, and external file handles in IndexedDB (`'src-' + pid`) are not scoped per workspace, causing collisions across workspaces with the same numeric project IDs.
- **Recommendation:** Serialize workspace reads/writes with a single async queue/mutex, cancel/flush `wsTimer` in `openWS`, rethrow errors from `importFin`, only auto-import when `f.lastModified > p.srcMod` (or compare a content hash), add a monotonic revision number to the JSON for conflict detection, and reset workspace-scoped UI state when switching folders.

### 3. Timezone & SheetJS date bugs shift dates by 1 day and revenue months by 1 month
- **Location:** [`toD`](src/index.html#L267), [`importX`](src/index.html#L271), [`importFin`](src/index.html#L286-L299)
- **Details:**
  - **`YYYY-MM` Revenue strings off by 1 month west of UTC ([`L267`](src/index.html#L267), [`L298`](src/index.html#L298)):** Strings such as `"2026-11"` do not match the `YYYY-MM-DD` regex in `toD`, fall through to `new Date("2026-11")` (parsed as UTC midnight), and are formatted in local time via `iso()`. In Americas timezones (`America/Toronto`, `America/New_York`, `America/Los_Angeles`), `"2026-11"` becomes `"2026-10"` and `"2027-01"` becomes `"2026-12"`.
  - **SheetJS 0.18.5 `{cellDates: true}` historical-LMT bug ([`L271`](src/index.html#L271), [`L286`](src/index.html#L286)):** Verified against `samples/sample-project-financials.xlsx` using the bundled SheetJS 0.18.5 — in timezones such as `Europe/Paris` and `Asia/Shanghai`, `cellDates: true` produces local timestamps like `23:59:39` of the *previous* day (`2026-11-16` instead of `2026-11-17`, and `2026-10` instead of `2026-11`), shifting every Billing date back 1 day and every Revenue month back 1 month.
- **Recommendation:** Avoid `cellDates: true` and parse Excel date serials with `XLSX.SSF.parse_date_code` (respecting `wb.Workbook?.WBProps?.date1904`), and explicitly handle `^\d{4}-\d{1,2}$` before falling back to `new Date()`.

### 4. Missing dates coerce `null` to 1970, producing `20793d late` badges and collapsing the runway
- **Location:** [`pd`](src/index.html#L104), [`dd`](src/index.html#L105), [`stats`](src/index.html#L138), [`sch.actions`](src/index.html#L148), [`runway`](src/index.html#L165-L171), [`delays`](src/index.html#L221-L227)
- **Details:** `pd('')` returns `null`, which JavaScript coerces to `0` (`1970-01-01`) during subtraction in `dd`, yielding `±20793` days; meanwhile `"" < today` evaluates to `true`.
  - **Runway ([`L167`](src/index.html#L167)):** Any open milestone or billing item with an empty `planned` date sets `lo` to `-20796`, stretching the axis across ~57 years and squishing all items into 0.3% of the track. In addition, `lo` ignores `forecast` and `hi` ignores `planned`, so early forecasts or far-future planned dates overflow outside `[0%, 100%]`.
  - **Actions table ([`L148`](src/index.html#L148)):** Open actions with no due date display a red **`20793d late`** pill (missing `a.due &&`).
  - **Delays view ([`L221-L222`](src/index.html#L221-L222), [`L227`](src/index.html#L227)):** A delay entry missing `from` inflates totals by ~20,793 days and displays `20793d` (missing `d.from && d.to`).
  - **Milestones KPI ([`L138`](src/index.html#L138)):** `openM(m) && m.forecast < today` counts milestones with an empty `forecast` date as late (missing `m.forecast &&`).
- **Recommendation:** Guard `dd(a, b)` to return `NaN`/`null` when either date is empty/invalid, and add truthy guards at all four call sites (plus include both `planned` and `forecast` in `lo`/`hi` bounds).

### 5. Security: Vulnerable SheetJS 0.18.5, `javascript:` link XSS, unescaped IDs, missing SRI
- **SheetJS 0.18.5 CVEs ([`src/index.html#L268`](src/index.html#L268), [`build.py#L2`](build.py#L2), `dist/Delivery Desk.html`):** Version `0.18.5` (March 2022) has known high-severity Prototype Pollution (`CVE-2023-30533`) and ReDoS (`CVE-2024-22363`) vulnerabilities. Upgrade to SheetJS CE `0.20.x` (Apache-2.0 via `cdn.sheetjs.com`), and add `integrity` + `crossorigin="anonymous"` to CDN script loading in `src/index.html`.
- **`javascript:` URL injection ([`src/index.html#L186`](src/index.html#L186)):** `href="${esc(p.src)}"` does not validate the URL scheme at render time—only on form submission ([`L247`](src/index.html#L247)). A crafted `p.src` in shared JSON or `localStorage` executes arbitrary JavaScript on click (with access to the File System Access handle). Valid SharePoint links should also include `target="_blank" rel="noopener noreferrer"` so clicking them does not navigate away from the app.
- **Unescaped IDs in HTML attributes ([`L153`](src/index.html#L153), [`L160`](src/index.html#L160), [`L180`](src/index.html#L180), [`L227`](src/index.html#L227), [`L234`](src/index.html#L234), [`L364-L365`](src/index.html#L364-L365)):** `r.id`, `p.id`, and `d.pid` are interpolated into attributes without `esc()`, which allows attribute breakout if external tooling or hand-edited JSON introduces non-numeric IDs.

---

## Medium Severity

### 6. Excel import edge cases & non-atomic updates
- **Non-atomic mutation on error ([`src/index.html#L290-L299`](src/index.html#L290-L299)):** `S.billing` and `S.delays` are modified in place before parsing the `Revenue` sheet. If `Revenue` throws, in-memory state is left half-updated until the next unrelated save persists it. Parse and validate both sheets before committing.
- **Duplicate milestone names log repeated delays ([`L294`](src/index.html#L294)):** `old.find(b => norm(b.name) === norm(r.name))` always matches the first row with that name, logging a new delay on every refresh whenever two billing rows share a name with different dates.
- **`pick()` can return invalid options ([`L266`](src/index.html#L266)):** `'In progress'` is returned for `"WIP"`/`"In progress"` without checking `opts.includes('In progress')`, storing an invalid status on Billing/Revenue rows. Also, `"Complete"`/`"Completed"` on a Billing row falls back to `'Not started'`.
- **`num()` misparses formatted numbers ([`L283`](src/index.html#L283)):** Accounting negatives like `"(5,000)"` become `+5000`; currency prefixes with dots like `"Rs. 5000"` become `0.5`; European thousands `"1.200.000"` become `0`; and `num(NaN)` returns `NaN`.
- **Re-picking the same file after a failed import does nothing ([`L304-L305`](src/index.html#L304-L305)):** `e.target.value` is not cleared, so fixing the workbook and selecting it again does not fire `change`.

### 7. `today` and `T0` never update across midnight
- **Location:** [`src/index.html#L102-L106`](src/index.html#L102-L106)
- **Details:** Because the app is intended to remain open for live 20-second polling, leaving the tab open overnight freezes `today`, overdue badges, `next30`, runway markers, `logged` delay dates, `srcRead` dates, and reminders on the day the tab was opened. Compute the current date dynamically via helper functions.

### 8. Business logic & schema edge cases
- **Status vs. `actual` mismatch:** Unlike milestones (`openM` checks `!m.actual`), `openB` ([`L129`](src/index.html#L129)) ignores `b.actual` (`Invoiced on`), and `gap` ([`L133`](src/index.html#L133)) ignores `r.actual`, so manually filling in an invoice date or actual revenue leaves the item flagged as slipped/overdue unless `Status` is also changed.
- **Clearing numeric inputs saves `0` ([`L241`](src/index.html#L241)):** `Number('') === 0`, preventing users from clearing Revenue `Actual` back to blank once touched.
- **Editing completed items logs delays ([`L242`](src/index.html#L242)):** Updating `forecast` on an already-invoiced billing item or completed milestone still appends a delay entry.
- **External JSON compatibility:** If `delivery-desk-data.json` is edited externally (e.g., by Power Automate) without updating `next`, `S.next++` can collide with existing IDs. Orphaned child rows (nonexistent `pid`) are also still counted in `stats(null)` when `ptype === 'All'` ([`L128`](src/index.html#L128)).

---

## UX & Accessibility

### 9. Full `innerHTML` re-render on every `change` destroys keyboard focus
- **Location:** [`src/index.html#L240-L243`](src/index.html#L240-L243)
- **Details:** Replacing `app.innerHTML` on every field `change` drops focus back to `<body>` whenever a user tabs between fields or steps a `<input type="date">` with arrow keys (which also logs one delay per arrow step).

### 10. Keyboard accessibility & contrast gaps
- **Unreachable file inputs ([`L85`](src/index.html#L85), [`L186`](src/index.html#L186), [`L198`](src/index.html#L198)):** `<input type="file" hidden>` is `display: none` (removed from tab order) and sits outside `<label class="upb">`, so `.upb:focus-within` never matches. Use visually-hidden CSS inside `<label>` or trigger the input from a `<button>`.
- **Clickable `<tr>` rows ([`L180`](src/index.html#L180), [`L227`](src/index.html#L227)):** Project and delay rows lack `<a>` links or keyboard handlers, blocking keyboard users from opening projects from tables.
- **Contrast ratios ([`L12`](src/index.html#L12), [`L67-L69`](src/index.html#L67-L69)):** `--acc` (`#e0115f`) is not lightened in dark mode (3.58:1 on `#0e1a3d`, 3.31:1 on `.p-bad`), and light-mode `.p-bad` (3.70:1) / `.p-amb` (3.38:1) fall below WCAG AA 4.5:1 for 13px text. `button.pri` (`#0b1f4b`) also nearly blends into dark panels (`#0e1a3d`).

### 11. Minor UI / copy inconsistencies
- Read-only table footer says *"select Refresh"* ([`L160`](src/index.html#L160)) while workspace mode labels the button **Read now** ([`L365`](src/index.html#L365)).
- Prototype wording remains in `dist/Delivery Desk.html` (Firefox/Safari banner on [`L371`](src/index.html#L371) and Reminders subtitle referencing a nonexistent *"setup guide"* on [`L209`](src/index.html#L209)).
- Row deletion ([`L258`](src/index.html#L258)) has no confirmation or undo; empty `owner`/`stake` leaves dangling commas/`CC ` in reminder previews ([`L205-L208`](src/index.html#L205-L208)); `mk()` renders `<$500` as `$0k` and negatives as `$-12k` ([`L109`](src/index.html#L109)); sort comparators on [`L165`](src/index.html#L165) and [`L227`](src/index.html#L227) never return `0`; and `pickFin` ([`L349`](src/index.html#L349)) omits `.xls`/`.csv` even though SheetJS supports them.

---

## Build & Maintainability

### 12. Build script hardening
- **Location:** [`build.py#L1-L11`](build.py#L1-L11)
- **Details:** Does not escape `</script` when inlining external JS (safe by coincidence for SheetJS 0.18.5, but fragile when upgrading), uses CWD-relative paths and a brittle `<script>\n{` anchor, lacks CLI argument validation, `dist/` directory creation, and checksum verification, and hardcodes the `0.18.5` comment.
- `dist/Delivery Desk.html` still loads Google Fonts over HTTPS ([`src/index.html#L4`](src/index.html#L4)) despite being packaged for offline use.

### 13. Source readability, resource cleanup & automated tests
- `src/index.html` is hand-minified in source (single-letter identifiers, 1,000+ character lines), which directly contributed to inconsistent guards across repeated expressions (`a.due &&`, `m.forecast &&`, `d.from && d.to`). Formatting `src/index.html` cleanly and adding a lightweight Node.js unit test suite for the pure date, import, and metric helpers would catch regressions early.
- [`idb`](src/index.html#L312) opens a fresh `IndexedDB` connection on every `kvGet`/`kvSet` without closing it (`r.result.close()`).
