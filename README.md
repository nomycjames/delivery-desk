# Delivery Desk

A single-file delivery management tool for delivery managers. It tracks billing, revenue, delivery milestones, action items, risks and delays for each project. It flags revenue and billing slip, and it previews the reminder emails that are due.

## Run it

Open `dist/Delivery Desk.html` in Microsoft Edge or Google Chrome. There is nothing to install, and it works offline.

- **Sample mode:** with no folder chosen, it opens with sample projects. Edits stay in that browser.
- **Shared workspace:** select **Open shared Delivery Desk folder** and pick a SharePoint folder that is synced to the laptop through OneDrive. All data is saved to `delivery-desk-data.json` in that folder, so every manager who opens the same synced folder sees the same projects. Changes made by others load within about 20 seconds.

Firefox and Safari can't open local folders, so they run in sample mode only.

## Billing and revenue from Excel

On each project, select **Choose Excel file** and pick that project's workbook inside the synced folder. The link is stored as a path relative to the folder, so it works on every laptop. While the tool is open, it re-reads the workbook every 20 seconds whenever the file changes. A forecast date moved later is logged in the delay tracker.

The workbook needs two sheets (see `samples/sample-project-financials.xlsx`):

| Sheet | Columns |
| --- | --- |
| Billing | Milestone, Amount, Planned date, Forecast date, Invoiced on, Status, Owner |
| Revenue | Month, Planned, Forecast, Actual, Status |

Action items can be uploaded from any Excel sheet with columns such as Action, Type, Severity, Urgency, Owner, Side, Created, Due date and Status.

## Project layout

- `src/index.html`: the app. It loads SheetJS from cdnjs when needed.
- `dist/Delivery Desk.html`: the same app with SheetJS inlined for offline use.
- `build.py`: rebuilds `dist/` from `src/`.
- `samples/`: an example financials workbook.

## Known limits

- When two people save at the same moment, the last save wins and the other person is asked to redo their edit.
- Reminder emails are previewed in the app but not sent yet. Sending them is planned as a Power Automate flow that reads `delivery-desk-data.json`.

SheetJS Community Edition is used under the Apache 2.0 licence.
