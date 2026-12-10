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

### Any other layout: pick the columns

A workbook without Billing and Revenue sheets, such as a finance team's forecast that covers many projects, is read through a **column mapping**. When such a file is linked, or with **Map columns**, a window lists the sheet's columns and you choose:

- the sheet and its header row (title rows above the headers are fine),
- the project column and this project's value in it (Oracle number, project name and so on, suggested from the project's details), or the whole sheet,
- the layout: **one row per month** (a month column plus billing forecast, billing actual, revenue forecast and revenue actual columns, any of which can be left out), or **months across the columns** (month headers such as `Jan-27` or real dates, with an optional label column that says which rows are billing and which are revenue).

A preview shows how many billing and revenue months will be read before anything changes. The mapping is saved on the project and reused every time the file is re-read; the next project's mapping starts from the last one, so only the project value changes. Billing becomes one billing line per month, due on the month's last day, and a month with an actual amount counts as invoiced. Revenue keeps the planned figures already in the tool and takes the forecast and actuals from the sheet. The file is read in the browser on the PC: its contents are never sent anywhere, and nobody has to share its headers.

Billing milestones can also be uploaded once from Excel, for projects that have no linked workbook. The upload starts on the sheet named Billing, or else the first sheet; the columns can have any headers (see below). Billing milestones can be exported too. A row whose milestone name matches an existing one updates only the columns the sheet has, and a later forecast date is logged in the delay tracker. New names are added, and rows not in the sheet are kept. Projects with a linked workbook take billing from that file instead.

### Your own sheet format, and ready-to-fill templates

Every one-time import (billing milestones, action items, risks) opens an **Import** window before anything changes. It reads the file in the browser only, finds the header row (title rows above it are fine), and guesses which of your columns holds each field from the header names, for example *Issue Description* → Action or *Target Date* → Due date. Change any guess, or set a field to *Not in this sheet*. A preview shows how many rows will be imported. The choices are remembered on the project, and the next project starts from the last ones.

Under **Header format**, choose:

- **Keep my sheet's headers and layout:** exports of that table for the project, and its template, are written in your format: the same sheet name, title rows (and merged title cells), header names and column order, column widths, number formats such as `dd-mmm-yy`, and autofilter. Columns the tool doesn't use (such as *Sr No* or *Remarks*) are kept with each imported row, shown read-only in its drawer under *Other columns from your sheet*, and written back in the export. Colours and fonts can't be kept. Values the tool controls, such as Status, are written with the tool's names (Work in progress rather than WIP). The export menu still offers **Download in standard format**, and **Always use the standard format** switches back.
- **Use the standard Delivery Desk headers:** exports use the standard columns.

Customer view never shows your extra columns or title rows: an export in your format leaves them out, along with the Customer view column, and lists only shared rows.

**Download template** (next to each import) gives a ready-to-fill workbook with the standard headers, a Subtasks sheet for action items and risks, and an *Allowed values* sheet listing each list column's values, including the project's organizations and responsible groups. Once a project keeps its own format, **Template in my format** gives an empty copy of your layout, and **Standard template** the standard one.

Action items and risks can each be imported once from an Excel or CSV sheet, through the small **One-time import from Excel** link under each table. Action item columns: Action, Type, Severity, Priority, Owner organization, Responsible group, Owner(s), Owner email(s), Opened, Due date, Status and Customer view (Yes/No). Risk columns: Risk, Impact area, Probability, Impact, Mitigation, Owner, Status and Customer view. Imported rows are internal unless the Customer view column says Yes. To import subtasks too, add a second sheet named **Subtasks** with the columns Action (or Risk), Subtask, Owner, Due date, Status and Customer view: each row is added under the item with that title, from the same file or already on the project. Rows naming an item that doesn't exist are skipped and counted in the message.

## Projects, people and health

- Each project has a **project manager** and an **RVP** (with emails), next to the delivery manager. The portfolio filters by project manager, by RVP, or by any text (name, customer, PM, RVP, Oracle number), and the figures, runway and table follow the filter. Keyword search also finds projects by PM or RVP.
- **Health** is changed only through **Update health**, which needs a comment. Every update is kept, newest first, in the project's **Health history** with its date, time and who made it.
- **Update health** opens from the health pill in the project header, the **Update health** button in the Overview's Project health panel, and the health pill on each Portfolio row. It asks for the new health and a required comment. The Overview shows the latest health note, with the full history behind **Health history**.
- **Critical items:** when a project has open Critical action items, or open risks with High impact and High probability, a red bar at the top of the project page lists them and asks whether the health needs updating, without blocking the page. Choose **Update health** (comment required), **No change needed** (adds a "reviewed, no change" entry to the health history listing the items), or **Ask me later** (asks again in a new browser tab). It asks again whenever the set of critical items changes. The top bar shows **N attention needed** while any project has unreviewed critical items; select it to go there. None of this appears in customer view.
- **Responsible groups** are defined per project under **Details & setup** (one per line). A new project opens on that tab.

## Action items

Columns: action, type, severity, priority, **owner organization** (the internal organization, Mavenir by default, or the project's customer), **responsible group** (from the project's list), **owner(s)** and their emails (several separated by `;`), **opened** date, due date, status, and **customer view** (Internal only, or Shared with customer).

**Open items** above the register counts the open items by priority, by severity and by owner (an item with two owners counts for both). Select a count to list just those open items; select it again, or **Clear filters**, to show everything. The Owner filter and the Search page's Owner filter match any one of an item's owners.

Owner organization and responsible group are separate columns. Above each project's register, filter by owner organization and by responsible group (or groups not set); the Search page filters every project's actions by both too. Exports follow the filters.

## Subtasks

Action items and risks can hold subtasks. Open the item (click its row or ✎) and use **+ Add subtask** in the drawer; each subtask has a title, owner, due date, status (Open, In progress, Done, Cancelled) and its own **customer view** (Internal or Shared). In the register, subtasks show indented under their item with an inline status, and the item shows how many are done (for example `1/3 subtasks`). Adding, changing and deleting subtasks is recorded in the audit log.

**Comments:** under each subtask in the drawer, select **Comments** (or **Add a comment**), type, and select **Add comment**. Each comment is stamped with the date and time it was submitted and who added it, and is kept oldest first; comments can't be edited afterwards. The register shows how many comments a subtask has, with the latest on hover. Each comment is recorded in the audit log. Comments follow their subtask: on a shared subtask they show in customer view, and on an internal one they never do.

In customer view a subtask shows only when it is shared **and** its item is shared: internal subtasks never appear, and an internal item hides all of its subtasks. Subtasks added in customer view are shared. Exports of action items and risks add a **Subtasks** sheet (customer view: shared subtasks only, without the Customer view column) and a **Subtask comments** sheet with one row per comment: project, action or risk, subtask, date and time, added by and the comment and a Subtasks column such as `1 of 3 done`; the Summary lists subtasks under each item.

Statuses: New, Work in progress, Cancelled, Duplicate, Closed, Invalid, On hold. New, Work in progress and On hold count as open. Only New and Work in progress go late and get reminders. Older data is converted on load (Open → New, In progress → Work in progress, Done → Closed).

## Activities and versions

The **Activities & versions** tab of each project has two parts.

- **Activity tracker:** the work on each environment (installation, configuration, testing, upgrades and so on), with the component it touches, type, owner, start, end and status. Rows are grouped by environment; each group header shows the environment type and how many are done and late. The Component field suggests components already used in the project's activities and upgrades. Activities can be marked **Shared with customer** and then show in customer view.
- **Environments** are set per project under **Details & setup → Environments** (or **Edit environments** on this tab): each has a name and a type (Lab, Staging, Production, DR or Other), so a project can have several of a kind, for example Lab 1, Lab 2, Prod-East and Prod-West. Renaming an environment updates the activities and upgrades that use it. New projects start with Lab, Staging and Production. Excel exports of activities and upgrades include the environment type.
- **Versions and upgrades:** the current version of each component on each environment, taken from its latest upgrade. **History** opens every upgrade of that component in place. **Log upgrade** records the next one. The from-version is always the version of the previous upgrade of the same component on the same environment, and it updates by itself when upgrades are added, re-dated or deleted. **Full upgrade history** lists every upgrade, newest first. **Export** writes an Excel file with two sheets: Current versions and Upgrade history. Versions never show in customer view.

## Invoicing

When an open billing milestone is due within the reminder window (7 days by default; **Settings → Invoice email**), the project page shows an amber bar listing it, and the top bar shows **N invoices due**. Nothing blocks the page.

- **Create invoice email** opens a window filled from the invoice template. You can edit the To, CC, subject and message, then choose **Open in Outlook** (it starts a new email in your mail app), **Copy email**, or **Mark invoiced** (sets the status to Invoiced and the invoiced date to today).
- **Remind me later** hides the bar until you open Delivery Desk in a new browser tab.
- Billing rows also have an **Invoice** button.
- The template, the default recipients and the reminder window are set in **Settings → Invoice email**. The template uses these placeholders: {project} {customer} {milestone} {amount} {due} {planned} {oracle} {dynamics} {po} {dm} {pm} {me} {today}.
- Each project can set its customer PO number and its own recipients under **Details & setup → Invoicing**.
- For a project whose billing comes from a linked Excel file, mark the milestone invoiced in that file.

## Sales to operations handover

The **Handover** tab holds each project's handover checklist, with a progress bar and a count of overdue items. **Start from the standard checklist** adds the items from **Settings → Standard handover checklist**, one item per line. You can edit that list to match your company's process. Each project can add, remove or adjust items, and the status of each item can be set directly in its row. **Add the missing standard items** brings in anything added to the standard list later. Each item has a **Completed** date, filled in with today when its status is set to Done (and editable). The checklist can be exported to Excel.

## Customer view

For screen sharing with a customer. Choose **Customer view** in the sidebar and pick the customer. Only that customer's projects show, and only the action items, risks, delays and activities marked **Shared with customer**, with only their shared subtasks. Financials, health, internal IDs, value at risk, other customers and every cross-project page are hidden, and links to them go back to the customer's home. Anything added in customer view is shared with that customer. Customer view stays on after a reload in that tab until you select **Exit customer view**.

## Exports

Each table's **Export** button exports what is on the page: the rows you ticked, or all rows shown when none are ticked (in customer view, only the shared rows, without internal columns). Choose **Download to this PC**, or **Save to SharePoint folder**.

A page opened from a file on the PC cannot sign in to SharePoint, so it cannot upload there directly. **Save to SharePoint folder** writes the file into a folder that OneDrive syncs to SharePoint, and OneDrive uploads it. In a shared workspace that is the `Exports` subfolder of the workspace folder; under **Settings** you can rename it, choose a different synced folder on your laptop, and add the SharePoint folder link that the tool offers to open after each export.

## Look

The default look is calm and compact: muted steel-blue accents on soft stone surfaces, regular-weight text (nothing heavier than medium), a powder-blue table header strip, single-line rows with a warm tint on items in progress and a blue rail on hover, and small status pills with a leading dot. KPI figures stay neutral; a small **Needs action** or **Watch** pill marks the card that needs attention. Tables are split into collapsible groups, each with a header showing its count, how many are done and how many are late, followed by a hairline:

| Table | Grouped by |
| --- | --- |
| Portfolio | Project type |
| Delivery milestones | Phase |
| Action items | Responsible group |
| Risks | Status |
| Billing | To bill / invoiced and paid |
| Delay tracker | Area |

Folded groups are remembered in the browser. The tab or sidebar item under the pointer is highlighted.

**Settings → Look** switches, per browser, between the Clean and Liquid Glass styles (translucent, blurred panels over a soft colour background, with a segmented tab bar; surfaces turn solid when the system asks for reduced transparency) and between **System**, **Light**, and **Dark** themes.

## Reporting and search

- **Billing vs revenue**: on the portfolio and each project, the share of billing invoiced against the share of planned revenue recognized. The variance (billing % minus revenue %) is amber at 5 points and red at 10.
- **Summary**: pick a project (or all) and any of Billing, Revenue, Action item register and Delay tracker. **Copy for email** puts formatted tables on the clipboard for Outlook; **Print** prints only the summary.
- **Export to Excel**: Action items, Risks, Delay tracker (with a Change history sheet) and Customer stakeholders, per project; all delays from the Delays page; and filtered search results. See Exports above.
- **Search**: action items across projects filtered by owner, project, status and keyword, or a keyword search across every part of one project or all of them.
- **Customer stakeholders**: name, designation, email, contact number and time zone, with their local time.

## Screens and editing

- **Top bar:** Delivery Desk on the left; once signed in, the attention and invoice pills, Search, who is signed in with Sign out, and **Open shared folder** in sample mode.
- **Sidebar:** views with icons (Portfolio, Delays, Reminders, Search, Summary, Customer view, Settings, and Audit log for admins) and the project list with a health dot. The ☰ button collapses it to icons and project monograms. On a phone the top bar has a project picker; ☰ opens the menu.
- **Action rows** stay on one line: the responsible group is the group header (the column is hidden when grouped), the resource's email shows on hover and in the drawer, the late pill sits next to the due date, and **Priority** shows one badge only for Critical/High severity or High/Critical urgency.
- **Portfolio:** the Projects table comes right after the four cards, then billing vs revenue and the billing runway.
- **Search:** select any action row to edit it in the drawer. **Summary:** the per-section filters sit under **Filter items**, with a one-line summary when folded.
- **Project page:** four headline cards (billing at risk, revenue & billing, delivery and delays, actions and risks), then seven tabs: Overview (health, billing vs revenue, overdue actions, high risks, runways), Financials, Delivery, Actions & risks, Activities & versions, Handover, and Details & setup. A red badge on a tab counts what needs attention there.
- **Tables** show formatted values (currency, dates) that wrap rather than scroll. Status stays editable in the row, and delays keep **Reset forecast** and **History** in the row. To edit anything else, click the row or **Edit**: a side drawer opens with every field. **+ Add** opens the drawer for the new row. Delete is at the bottom of the drawer. Esc or **Done** closes it.
- **Colour** is kept for status and risk only, as soft pills with dark text (at least 5.5:1 contrast in light and dark modes). The drawer footer shows **Changes save automatically** (or **Saved** in a shared workspace).

## Sign-in and audit log

Everyone signs in with their work email and a PIN or password before any project detail is shown, in a shared workspace and in sample mode. The first person creates the first account; others choose **Create your account**. In sample mode the accounts are kept in the browser. Accounts are stored in `delivery-desk-data.json` with a salted PBKDF2 hash, never the PIN itself.

The first account in a workspace is an **admin**; admins can make others admin. Only admins see the Audit log. Every sign-in, failed sign-in, sign-out and change (field edits with old and new values, rows added or deleted, uploads, workbook reads, forecast resets) is written to the audit log. In a workspace each person appends to `audit/<their email>.jsonl` in the shared folder, so two laptops never write the same file. The **Audit log** screen merges them, filters by person, action or keyword, and downloads a CSV. It also lists the accounts, and lets you remove one (for example to reset a forgotten PIN).

**Deleting projects:** the person who created a project can delete it, and an admin can delete any project. Others see who can.

**RVP list:** admins keep the list of RVP names and emails under **Settings → RVPs** (**Add the RVPs already on projects** fills it from existing projects). On a project, picking an RVP from the drop-down fills in the email. Renaming an RVP in the list updates every project that uses it.

This identifies who did what. It is not access control: anyone who can edit the SharePoint folder can edit the files. SharePoint folder permissions decide who gets in, and SharePoint's version history and Microsoft Purview audit are the tamper-proof records.

## Delay tracker

Moving an open milestone or billing forecast later logs a delay automatically. **+ Add delay** logs one by hand: the Logged date is today, you enter the original forecast, and the delay is calculated against the current forecast (today until you reset it). **Reset forecast** records a new date, or goes back to the original, and also moves the milestone or billing row the delay came from. Every change to an entry is kept in its history, shown with **History**.

Root causes: Customer, Delayed delivery by R&D, Scope change, Third party, Resourcing, Requirement gap, Commercials / approvals (older entries are converted on load). **Reset original** changes the original forecast itself, for example after a re-baseline, with an optional reason that goes into the history. Above the tracker, filter by **Visible to the customer** and by root cause. The export menu has **Change history only**, an Excel file of every change to every delay shown.

## Milestones from the project plan

**Update from project plan** on the Delivery tab reads a Microsoft Project plan saved as Excel (File → Save As → Excel Workbook, keeping the default task fields; add the Milestone and Baseline Finish columns if your map leaves them out). Rows marked Milestone (or zero-duration tasks) become milestones, under the summary task above them as the phase. Planned is the baseline finish, forecast the finish, and actual the actual finish. Milestones match by name: changed dates and status are updated, a later forecast is logged in the delay tracker, new milestones are added, and milestones that are not in the plan are kept.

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

- Reminder emails are previewed in the app but sent by a Power Automate flow that reads `delivery-desk-data.json`. Its action filter must use the statuses New and Work in progress.
- Exports reach SharePoint through OneDrive sync, not a direct upload.
- Edits are not merged: when two people save at the same moment, the second person redoes their edit.
- Copilot is not used. Copilot in Excel can help tidy a sheet, but it cannot be called from this page, and the column mapping and plan import already read the files locally without sending them anywhere.

SheetJS Community Edition is used under the Apache 2.0 licence.
