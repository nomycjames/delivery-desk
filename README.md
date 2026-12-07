# Delivery Desk

A delivery management tool for delivery managers. It tracks billing, revenue, delivery milestones, action items, risks and delays for each project. It flags revenue and billing slip, and it previews the reminder emails that are due.

## Run it

Open `dist/Delivery Desk.html` in Microsoft Edge or Google Chrome. There is nothing to install, and it works offline.

- **Sample mode:** with no folder chosen, it opens with sample projects. Edits stay in that browser.
- **Shared workspace:** select **Open shared Delivery Desk folder** and pick a SharePoint folder that is synced to the laptop through OneDrive. All data is saved to `delivery-desk-data.json` in that folder, so every manager who opens the same synced folder sees the same projects. Changes made by others load within about 20 seconds.

Firefox and Safari can't open local folders, so they run in sample mode only.

### When two people save at once

The data file carries a revision number. If someone else saved after you last loaded it, **the first save wins**. Your copy reloads with their changes, and you're asked to redo your last edit. Edits are written 0.4 seconds after you make them, and the browser warns you if you try to close the tab before that write finishes.

## Billing and revenue from Excel

On each project, select **Choose Excel file** and pick that project's workbook inside the synced folder. The link is stored as a path relative to the folder, so it works on every laptop. While the tool is open, it checks the workbook every 20 seconds and re-reads it when the file is newer than the last read. An older copy that is still syncing is ignored. If a read fails, nothing is changed, the error shows on the project, and the read is tried again.

A forecast date moved later on an open billing milestone is logged in the delay tracker.

The workbook needs two sheets (see `samples/sample-project-financials.xlsx`):

| Sheet | Columns |
| --- | --- |
| Billing | Milestone, Amount, Planned date, Forecast date, Invoiced on, Status, Owner |
| Revenue | Month, Planned, Forecast, Actual, Status |

Dates can be real Excel dates, `YYYY-MM-DD` or `YYYY-MM` text. Amounts can use formats such as `$1,200`, `(5,000)` or `1.234,56`.

Billing milestones can also be uploaded once from Excel, for projects that have no linked workbook. The upload uses the sheet named Billing, or else the first sheet, with the same columns as above. A row whose milestone name matches an existing one updates only the columns the sheet has, and a later forecast date is logged in the delay tracker. New names are added, and rows not in the sheet are kept. Projects with a linked workbook take billing from that file instead.

Action items can be uploaded from any Excel or CSV sheet with columns such as Action, Type, Severity, Urgency, Owner, Side, Created, Due date and Status.

## Reporting and search

- **Billing vs revenue**: on the portfolio and each project, the share of billing invoiced against the share of planned revenue recognized. The variance (billing % minus revenue %) is amber at 5 points and red at 10.
- **Summary**: pick a project (or all) and any of Billing, Revenue, Action item register and Delay tracker. **Copy for email** puts formatted tables on the clipboard for Outlook; **Print** prints only the summary.
- **Export to Excel**: Action items, Risks, Delay tracker (with a Change history sheet) and Customer stakeholders, per project; all delays from the Delays page; and filtered search results.
- **Search**: action items across projects filtered by owner, project, status and keyword, or a keyword search across every part of one project or all of them.
- **Customer stakeholders**: name, designation, email, contact number and time zone, with their local time.

## Screens and editing

- **Sidebar:** views (Portfolio, Delays, Reminders, Search, Summary, and Audit log for admins) and the project list with a health dot. The ☰ button collapses it to give tables more room. On a phone it becomes a top bar with a project picker; ☰ opens the menu.
- **Project page:** four headline cards (billing at risk, revenue vs billing, delivery and delays, actions and risks), then five tabs: Overview, Financials, Delivery, Actions & risks, and Stakeholders & details. A red badge on a tab counts what needs attention there.
- **Tables** show formatted values (currency, dates) that wrap rather than scroll. Status stays editable in the row, and delays keep **Reset forecast** and **History** in the row. To edit anything else, click the row or **Edit**: a side drawer opens with every field. **+ Add** opens the drawer for the new row. Delete is at the bottom of the drawer. Esc or **Done** closes it.
- **Colour** is kept for status and risk only, as soft pills with dark text (at least 5.5:1 contrast in light and dark modes).

## Sign-in and audit log

In a shared workspace everyone signs in with their work email and a PIN or password. The first person in a workspace creates the first account; others choose **Create your account**. Sample mode opens straight onto the example projects as a guest; **Sign in** at the bottom of the sidebar creates or uses an account there. Accounts are stored in `delivery-desk-data.json` with a salted PBKDF2 hash, never the PIN itself.

The first account in a workspace is an **admin**; admins can make others admin. Only admins see the Audit log. Every sign-in, failed sign-in, sign-out and change (field edits with old and new values, rows added or deleted, uploads, workbook reads, forecast resets) is written to the audit log. In a workspace each person appends to `audit/<their email>.jsonl` in the shared folder, so two laptops never write the same file. The **Audit log** screen merges them, filters by person, action or keyword, and downloads a CSV. It also lists the accounts, and lets you remove one (for example to reset a forgotten PIN).

This identifies who did what. It is not access control: anyone who can edit the SharePoint folder can edit the files. SharePoint folder permissions decide who gets in, and SharePoint's version history and Microsoft Purview audit are the tamper-proof records.

## Delay tracker

Moving an open milestone or billing forecast later logs a delay automatically. **+ Add delay** logs one by hand: the Logged date is today, you enter the original forecast, and the delay is calculated against the current forecast (today until you reset it). **Reset forecast** records a new date, or goes back to the original, and also moves the milestone or billing row the delay came from. Every change to an entry is kept in its history, shown with **History**.

## Project layout

| Path | What it is |
| --- | --- |
| `src/core.js` | Pure helpers (dates, numbers, workbook parsing, business rules). No DOM. Unit tested. |
| `src/app.js` | Screens, edits, Excel import and the shared workspace. |
| `src/index.html` | Page shell and styles. It loads `core.js` and `app.js`, and SheetJS from `src/vendor/` when an Excel file is read. |
| `src/vendor/` | SheetJS builds, with checksums in `SHA256SUMS`. |
| `dist/Delivery Desk.html` | Everything above in one offline file, made by `build.py`. |
| `tests/` | Unit tests for `core.js`. |
| `samples/` | An example financials workbook. |

## Build and test

```bash
node --test tests/*.test.js             # unit tests (Node 18+)
python3 build.py --fetch        # download SheetJS 0.20.3, pin its checksum, build dist/
python3 build.py                # rebuild dist/ once SheetJS 0.20.3 is in src/vendor/
```

The offline file uses SheetJS 0.20.3, which is pinned in `src/vendor/SHA256SUMS`. Newer SheetJS versions are published only on cdn.sheetjs.com, not npm. If `python3 build.py --fetch` gets HTTP 403, download the file with curl into `src/vendor/` and run `python3 build.py --fetch` again to pin and build. The older 0.18.5 release (the last on npm) has known issues (CVE-2023-30533, CVE-2024-22363) and is not used.

## Known limits

- Reminder emails are previewed in the app but not sent. Sending them is planned as a Power Automate flow that reads `delivery-desk-data.json`.
- Edits are not merged: when two people save at the same moment, the second person redoes their edit.

SheetJS Community Edition is used under the Apache 2.0 licence.
