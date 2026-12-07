# UI & UX Review — Delivery Desk (`2e8f5ef`)

Reviewed commit `2e8f5ef` (`main`, through PR #4) across source code (`src/index.html`, `src/app.js`, `src/core.js`) and headless Chrome renders at desktop (`1366×860`, light & dark) and mobile (`390×844`), aligned against the requested non-bold typography preference and `MAVcollab` reference visual style.

## What Improved Since the Previous Review

- Zero horizontal table overflow across desktop and mobile views.
- Compact 61 px mobile header with `#jump` project switcher and zero page overflow.
- Balanced 4-card KPI strip, tabbed project pages, side-drawer editing, collapsible counted groups, and soft tinted status pills.

---

## 1. Typography: Remove Heavy Bold Weights Everywhere

A DOM audit of `2e8f5ef` shows **60–73 bold (`font-weight >= 600`) elements per screen** (and **200** on Summary), creating a heavy look compared to the airy `400` / `500` typography of the reference UI:

- **Accidental `font-weight: 900` (extra-black) on project names:** [`.rowlink`](src/index.html#L216) sets `font-weight: 600` while [`portfolio()`](src/app.js#L930) and [`customerHome()`](src/app.js#L860) wrap the title inside `<b>` (`bolder` on `600` computes to `900` in Chrome).
- **Every table primary column is bold:** [`VIEW`](src/app.js#L508-L543), [`delayTable`](src/app.js#L589), [`runway`](src/app.js#L825), and [`remindersView`](src/app.js#L1170-L1171) wrap every milestone, action, risk, month, stakeholder, delay, and reminder subject in `<b>` (`700`).
- **All UI chrome is `600`–`700`:** `h1` (`700`), `h2` (`650`), `.brand` (`700`), `th` (`600`), `.ghb` group headers (`650`), `nav .navh` / `nav a.on` (`600`), all buttons / `.btnlink` / `.upb` / `.tl` / `.xmenu summary` (`600`), `.pill` / `select.st` / `.chip` / `.shtag` (`600`), `.tab .bdg` (`700`), KPI `.fg em` (`600`) + `.fg b` (`700`), and form/filter/drawer labels (`.auditf label`, `label.chk`, `.df label`, all `600`).

### Target non-bold weight scale (`400` default, `500` max)

Eliminate all `<b>` tags used for UI styling and cap CSS font weights at `500`:

| Element | Current (`main`) | Target (non-bold, reference-matched) |
| --- | --- | --- |
| Table titles (Projects, Actions, Milestones, Risks, Delays) | `<b>` (`700`) or `.rowlink b` (`900`) | `font-weight: 400`, `13px`, `color: var(--link)` |
| Table column headers (`th`) | `600`, white background | `font-weight: 400`, `12px`, `color: #475569`, on `--thead-bg` (`#d8e2ec`) strip |
| Group headers (`.ghb`) | `650` + bright indigo bottom line | `font-weight: 500`, `13.5px`, muted `400` count (`7 of 15 done`) + inline trailing hairline rule |
| Sidebar nav & section labels | `500`–`600` uppercase | `font-weight: 400`, `13px`, sentence-case muted section headers (`Projects`, `Admin`) + thin `15px` outline icons |
| Page `h1` / Section `h2` | `700` / `650` | `font-weight: 500`, `20px` (`h1`) / `14px` (`h2`) |
| KPI card numbers & labels | `em` `600` + `b` `700` bold red | Label `12px` `400` muted; figure `19px` `500` neutral `--ink` (`tabular-nums`); red only inside a small status pill |
| Buttons, tabs, labels, pills | `600`–`700` | `400` for secondary buttons, tabs, form labels, neutral pills; `500` only on primary button, active tab, and colored status pills |

---

## 2. Usability Findings

### 2.1 Blocking auto-modal on project open + triple health controls
- **Location:** [`src/app.js#L1496`](src/app.js#L1496), [`src/app.js#L1017-L1026`](src/app.js#L1017-L1026), [`src/app.js#L1058-L1060`](src/app.js#L1058-L1060)
- Opening any project with unreviewed critical items (e.g., Harbor Bank `#p-2`) immediately dims and blocks the entire page with `#hmodal` before the user can inspect the project or switch tabs.
- Behind the modal, the Overview tab exposes **three redundant health update controls at once**: the header `Red` badge (`healthBtn`), a primary indigo `Update health` button in the header, and an always-expanded `Project health` form with a *second* primary `Update health` button.
- **Recommendation:** Replace the blocking auto-modal with a non-blocking top attention pill (e.g., `2 attention needed` in the top utility bar — clicking opens the review dialog or jumps to critical items). On Overview, replace the always-open inline form with a compact one-line latest health note + expandable history, letting the single `Update health` button / health pill open the update dialog.

### 2.2 Action items table repeats grouped info and creates tall rows (~78 px/row)
- **Location:** [`src/app.js#L523-L531`](src/app.js#L523-L531), [`src/app.js#L552`](src/app.js#L552)
- Action items on a project are grouped under collapsible `Responsible group` headers (`Data migration`, `Commercial`, `Customer sponsor office`), yet the `Responsible group` column repeats the exact same text on every row.
- Stacking `Title + Type + Customer view pill`, `Name + wrapped email`, `Due + late pill`, and `Sev. + Urg.` makes each row ~78 px tall, fitting only **3 actions** per laptop viewport (compared to 15+ single-line rows in the reference UI).
- **Recommendation:** Omit the redundant `Responsible group` column when grouped by group; move `Resource email` to a hover tooltip + Edit Drawer; place `Due` and `6d late` inline; replace the 2-line `Sev.`/`Urg.` stack with a single compact badge only for `Critical`/`High` (keeping full fields in the drawer). Target compact **34–38 px single-line rows**.

### 2.3 Portfolio buries the Projects table below the fold
- **Location:** [`src/app.js#L944-L947`](src/app.js#L944-L947)
- The `Projects` table sits ~1,100 px down below the Sample banner, tabs, filters, 4 KPI cards, Billing vs revenue, and a 9-row Billing runway.
- **Recommendation:** Place **Projects** directly below the 4 KPI cards (or group Portfolio sections under tabs: `Projects | Billing runway | Billing vs revenue`) so managers see their projects immediately above the fold.

### 2.4 Summary filter panel pushes the preview off-screen
- **Location:** [`src/app.js#L1297-L1302`](src/app.js#L1297-L1302)
- The Summary filter card renders ~360 px tall with **28 pill checkboxes** and **8 underlined `Open only` / `All` links**, pushing the Delivery Summary preview halfway off the screen.
- **Recommendation:** Keep `Project` + section toggles on one compact row, and tuck the per-section Status/Severity/Urgency/Root-cause filters inside a collapsible `"Filter items (default: open)"` disclosure that shows a quiet one-line summary of active filters when collapsed.

### 2.5 Search results cannot be edited directly
- **Location:** [`src/app.js#L1389-L1397`](src/app.js#L1389-L1397)
- Clicking an Action item row on Search does not open the Edit Drawer; users must navigate away to the project page and relocate the item. Allow clicking any action row in Search to open the Edit Drawer directly.

### 2.6 Duplicate "Sample mode / Open shared folder" prompts
- **Location:** [`src/app.js#L1494`](src/app.js#L1494), [`src/app.js#L2091-L2093`](src/app.js#L2091-L2093)
- Portfolio displays the same `Sample mode` badge and `Open shared folder` button twice simultaneously (in the sidebar footer and as an orange banner above the page title). Keep only one.

### 2.7 Edit Drawer save reassurance
- **Location:** [`src/app.js#L646`](src/app.js#L646)
- Add a quiet `"Changes save automatically"` / `"Saved"` hint in the Edit Drawer footer so users know edits are saved before clicking `Done`.

---

## 3. Concrete CSS Bugs to Fix

1. **Compact stylesheet overrides are clobbered by later Liquid Glass rules:**
   - [`src/index.html#L252-L254`](src/index.html#L252-L254) sets compact styles on `.xmenu summary` (`border-radius: 6px; min-height: 30px; font-size: 13px`), `.xm`, and `.fchip` (`min-height: 26px; font-size: 12.5px`), **but [`L325`](src/index.html#L325), [`L330`](src/index.html#L330), and [`L354`](src/index.html#L354) redefine those exact selectors later** with the larger Liquid Glass sizing (`border-radius: 12px/14px`, `min-height: 34px/30px`, `font-size: 13.5px`), breaking Compact mode.
   - Consolidate the three stacked CSS blocks (`L12–L218`, `L220–L266`, `L320–L360`) into a single clean base stylesheet, with all Liquid Glass overrides strictly scoped under `:root[data-look=glass]`.
2. **Undefined `--muted` variable & ghost layout gap on Health badge:**
   - [`src/index.html#L200`](src/index.html#L200) and [`L202`](src/index.html#L202) reference `var(--muted)`, but the defined token is `--mut`.
   - `.hpill .hpe` (`✎`) uses `opacity: 0` while occupying layout space, leaving an awkward blank gap between the `Red` pill and `Harbor Bank` on project headers.
3. **All 4 KPI cards turn red simultaneously:**
   - On Portfolio and Harbor Bank, all 4 cards get red left stripes and bold red headlines at once, erasing contrast between healthy and urgent metrics. Keep KPI numerals in neutral `--ink` (`font-weight: 500`) and reserve red/amber tinting for small status pills on the specific metric needing action.
4. **Inconsistent link styles on Overview callouts:**
   - [`src/app.js#L1067`](src/app.js#L1067) renders Overdue action and High risk items with underlined bold `.tl` buttons instead of the calmer `.rowlink` style used in tables.

---

## 4. Reference Style-Matching Specification (`MAVcollab` Look)

### 4.1 Color & Surface Tokens (Muted Steel-Blue + Soft Neutral Stone)

Replace electric indigo (`#4338ca`) with muted corporate steel-blue and warm neutral stone surfaces (all verified ≥ 5.5:1 AA contrast):

```css
:root {
  /* Surfaces */
  --bg:         light-dark(#f2f3f5, #11161f);
  --side:       light-dark(#f5f6f8, #141a24);
  --panel:      light-dark(#f9fafb, #171e2b);
  --row:        light-dark(#ffffff, #1b2332);
  --row-prog:   light-dark(#f7f1ea, #2a2118); /* subtle warm sand tint on active/in-progress rows */
  --row-hover:  light-dark(#e4edf6, #1f2e42); /* soft steel-blue hover/selected tint */
  --thead-bg:   light-dark(#d8e2ec, #202c3d); /* powder steel-blue column header strip */
  --line:       light-dark(#e0e4ea, #2a3444);

  /* Ink & brand accent */
  --ink:        light-dark(#1f2937, #e5e9f0);
  --mut:        light-dark(#64748b, #94a3b8);
  --link:       light-dark(#1f5682, #8bc0eb); /* regular-weight steel-blue item titles */
  --pri:        light-dark(#2c628e, #7ab3e0);
  --pri-bg:     light-dark(#3b6d96, #3b6d96); /* calm steel-blue button fill */

  /* Compact rounded status pills with 5px leading dot */
  --st-done-bg: light-dark(#286643, #1e4d33); --st-done-fg: #ffffff;          /* • Done / Invoiced / Green (6.7:1) */
  --st-prog-bg: light-dark(#8a5220, #73441b); --st-prog-fg: #ffffff;          /* • In progress / Amber (6.2:1) */
  --st-todo-bg: transparent;                  --st-todo-fg: light-dark(#475569, #cbd5e1); /* bordered neutral */
  --st-bad-bg:  light-dark(#f5e2e2, #3d1d22); --st-bad-fg:  light-dark(#9b2c2c, #fca5a5); /* • overdue / attention */
  --st-bad-bd:  light-dark(#e2baba, #6b3038);
}
```

### 4.2 Layout & Component Details

1. **Full-width slim 46 px top bar:**
   - **Left:** `Delivery Desk` wordmark (`font-weight: 500`, thin accent underline instead of the purple square blob).
   - **Right:** Utility cluster — soft blush `N attention needed` pill (with red dot), compact `Search` pill (`⌘K`), user avatar circle + name pill, and a single calm steel-blue `Sign out` (or `Open shared folder`) pill button.
   - Keeps the sidebar clean with only a quiet bottom sync timestamp (`• Saved Dec 7, 7:01 PM`).
2. **Clean icon sidebar (`210 px`, `#f5f6f8`):**
   - Add crisp 15 px inline SVG outline icons (`stroke-width="1.5"`) beside each view link (`Portfolio`, `Delays`, `Reminders`, `Search`, `Summary`, `Customer view`, `Settings`, `Audit log`), separated by subtle horizontal dividers (`1px solid var(--line)`), with a small collapse handle on the sidebar divider edge.
3. **Group headers with inline trailing hairline rule:**
   - Replace [`tr.gh td`](src/index.html#L256)'s thick indigo bottom border with a horizontal divider extending inline to the right of the group label and count:
     ```css
     .ghb { display: flex; width: 100%; align-items: center; gap: 8px; font-weight: 500; }
     .ghb::after { content: ""; flex: 1; height: 1px; background: var(--line); margin-left: 6px; }
     ```
4. **Compact single-line rows (`34–38 px`) with status shading & hover rail:**
   - Soft rounded powder-blue column header strip (`background: var(--thead-bg); border-radius: 6px`).
   - Apply `--row-prog` (`#f7f1ea`) to `Work in progress` / `In progress` / `At risk` rows, clean neutral white to `New` / `Done`, and `--row-hover` (`#e4edf6`) with a **3 px steel-blue left inset bar** (`box-shadow: inset 3px 0 0 var(--pri)`) on row hover/selection.
   - Compact pill capsules (`border-radius: 999px; font-size: 11.5px; padding: 2px 9px`) with a `5px` status dot (`• Done`, `• Work in progress`, `• New`).
   - Quiet neutral micro-chips for owners (`#edf2f7` internal, `#f5ebe1` customer/external, muted text when unassigned).
