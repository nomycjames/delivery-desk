# Response to CODE_REVIEW.md

Each finding from `CODE_REVIEW.md` and what changed. File references are to the new layout: `src/core.js` (pure helpers), `src/app.js` (UI and workspace) and `src/index.html` (shell and styles).

| # | Finding | Status | What changed |
| --- | --- | --- | --- |
| 1 | Reset wipes shared workspaces; Project 1 stuck read-only | Fixed | **Reset sample data** is hidden while a workspace is open and needs a second click. Sample data loaded into a workspace has no demo link, so no project is left read-only without controls. |
| 2 | Sync races, rollback ping-pong, swallowed import errors | Fixed | Every workspace read and write runs through one queue (`locked`). The data file has a `rev` number for conflict checks, and the first save wins, as the README now says. `openWS` writes pending edits to the old folder before switching, and clears errors and save state. Polling skips while edits are pending. Workbooks are re-read only when newer than the last read. `importFin` throws instead of swallowing errors, and failures show on the project and are retried. File handles in IndexedDB are keyed by workspace id. Closing the tab with unsaved edits warns and flushes. |
| 3 | Timezone and SheetJS date shifts | Fixed | Workbooks are read without `cellDates`. Serial dates go through `XLSX.SSF.parse_date_code`, honouring the 1904 date system. `YYYY-MM` text is handled before any `Date()` parsing. Tests pass in Toronto, Los Angeles, Paris, Shanghai and Auckland. |
| 4 | Empty dates counted from 1970 | Fixed | `daysBetween` returns `NaN` for missing dates, with guards at every call site. Timeline bounds use both planned and forecast dates, ignore blanks, and clamp marks to the track. |
| 5 | Security: SheetJS CVEs, `javascript:` links, unescaped ids, SRI | Fixed | Only `https:` links are rendered (`safeUrl`), opening in a new tab with `rel="noopener noreferrer"`. Every id is escaped, and loaded data is normalised to integer ids (`normalizeState`). SheetJS is loaded from `src/vendor/` with pinned SHA-256 checksums. The only CDN fallback, used by the online preview, carries an `integrity` hash and `crossorigin="anonymous"`. SheetJS is upgraded to 0.20.3, which was fetched from cdn.sheetjs.com and pinned by checksum. The 0.18.5 copy is kept only as a fallback for the online preview. |
| 6 | Import edge cases, non-atomic updates | Fixed | Both sheets are parsed and checked before anything changes. Duplicate milestone names are matched in order. `pick` never returns a value outside its options, and knows common words such as Completed, WIP and Billed. `parseNumber` handles `(5,000)`, `Rs. 5000`, `1.200.000` and `1.234,56`. File inputs reset, so the same file can be picked again. |
| 7 | `today` frozen across midnight | Fixed | `today` is recomputed every minute, and the screen refreshes when the date changes. |
| 8 | Business-logic edge cases | Fixed | An `Invoiced on` date closes a billing item, and an actual revenue figure is used for the gap. Cleared numbers stay blank. Editing closed items logs no delay. `next` is kept above every existing id, and orphan rows are dropped on load. |
| 9 | Re-render loses keyboard focus; arrow keys log many delays | Fixed | Rendering waits until focus has moved, then puts focus back on the same field. Repeated moves of one item on the same day update a single delay entry, or remove it when the date goes back. |
| 10 | Keyboard access and contrast | Fixed | File inputs sit inside their labels, visually hidden but focusable. Project and delay rows have real links. Colours were retuned to at least 4.5:1 for pill text in light and dark themes, and primary buttons use a lighter blue in dark mode. |
| 11 | Minor UI and copy issues | Fixed | Read-only footers name the right button. Prototype wording and the "setup guide" reference are gone. Row and project deletes need a second click. Reminder recipients have no dangling commas. Amounts under $1k and negatives format correctly. Sorts are stable, and `.xlsm` and `.xls` can be picked. |
| 12 | Build script hardening | Fixed | `build.py` uses paths from its own folder, validates inputs, creates `dist/`, escapes `</script`, verifies checksums, reads markers rather than code shapes, and drops web fonts from the offline file. |
| 13 | Readability, tests, IndexedDB connections | Fixed | The code is split into readable `core.js` and `app.js`. `tests/core.test.js` has 14 Node tests covering dates, numbers, parsing, delays, rules and state. Each IndexedDB call closes its connection. |

Browser checks (headless Chrome, simulated folder pickers) covered: focus after Tab, delay coalescing, empty due dates, cleared numbers, demo import, blocked `javascript:` links, reset confirmation, a new empty workspace, relative-path linking, first-save-wins conflicts, flushing on folder switch, picking up a changed workbook, and ignoring an older one.

## Follow-up review (comment on PR 2, reviewed at `4f7c2f3`)

| # | Finding | Status | What changed |
|---|---------|--------|--------------|
| 1 | Edit lost when made while a save is finishing | Fixed | Each edit bumps `editSeq`. A save only clears `dirty` if no edit arrived while it was writing; otherwise another write is queued. A failed write calls `abort()` on the stream. |
| 2 | 20 s check re-renders when nothing changed | Fixed | `setErr` compares `(srcErr[id] \|\| '')`, so a clean pass changes nothing. |
| 3 | Stale project across `await`; link set before the workbook is read | Fixed | `pickFin` and `readFin` look the project up again inside the lock. `pickFin` reads the workbook first and only then stores the link, so a bad file is never linked. |
| 4 | Click lost right after editing a field | Fixed | While a pointer is down, re-rendering waits for `pointerup` (or `pointercancel`), so the click reaches its button. |
| 5 | Recognized months stay in the revenue slip digest | Fixed | The digest skips `Recognized` months. The revenue table and KPIs still show the variance. The Power Automate guide uses the same rule. |
| 6 | `billingDelays`, `parseNumber`, `parseDate` edge cases | Fixed | Invoiced or paid rows log no delay. Grouping uses `Map` / `Object.create(null)`. `$(5,000)`, `(5,000) USD`, `-Rs. 5000` and `$.50` parse correctly. Calendar-invalid dates such as `2026-02-30` return `null`. |
| 7 | SheetJS 0.18.5 still vendored | Fixed | Removed from `src/vendor/`, `SHA256SUMS` and `build.py` (`--allow-old-sheetjs` is gone). The online-preview fallback now loads 0.20.3 from cdn.sheetjs.com with an SRI hash. |
| 8 | Dead code and polish | Fixed | Unused `escapeInlineScript` removed. Read-only tables drop the empty Actions column and right-align amounts. Undoing a same-day milestone move restores its earlier status. Deleting a project clears its error and stored file handle. Counts read "1 project" / "1 delay entry". An unknown project link shows Portfolio as active. PR 1 can be closed once this merges. |

Tests: 17 Node tests pass. Browser checks added for a click right after an edit, an unreadable workbook not being linked, an edit made during a slow save being written, and no re-render on an unchanged 20 s check.
