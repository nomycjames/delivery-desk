/*
 * Delivery Desk app.
 * Renders the screens, handles edits, Excel imports and the shared workspace folder.
 * Pure logic lives in core.js (window.DDCore) so it can be unit tested.
 */
(function () {
  'use strict';

  const C = window.DDCore;
  const { esc, fmtDate, money, moneyShort, daysBetween, OPTIONS: O } = C;
  const STORAGE_KEY = 'dd-proto-v2';
  const DATA_FILE = 'delivery-desk-data.json';
  const POLL_MS = 20000;
  const SAVE_DEBOUNCE_MS = 400;

  const app = document.getElementById('app');
  const nav = document.getElementById('nav');
  const jumpbox = document.getElementById('jumpbox');
  const topbar = document.getElementById('top');
  const sidebar = document.getElementById('side');
  const toastEl = document.getElementById('toast');

  /* ---------- diagnostics log ----------
   * A short log kept in this browser (last 400 entries) of each step of reading a workbook, how long it took, any
   * error and any time the page was busy for seconds. It holds sizes, counts and timings only, never cell values,
   * column names or sheet names (quoted text is blanked), so it can be shared for debugging. Settings → Diagnostics
   * downloads it. Each step is written before it starts, so after a freeze the last entry shows where it stopped. */
  const DIAG_KEY = 'dd-diag';
  let diagStep = '';
  const scrub = (m) => String(m == null ? '' : m)
    .replace(/“[^”]{0,200}”/g, '“…”')
    .replace(/"[^"\n]{0,200}"/g, '“…”')
    .replace(/‘[^’]{0,200}’/g, '“…”')
    .replace(/(?:^|[\s(:[\-])'[^'\n]{0,200}'(?=$|[\s),;:\].!?])/g, (s) => (s[0] === "'" ? '“…”' : s[0] + '“…”'))
    .replace(/file:\/\/\/?(?:[A-Za-z]:)?[^\n\r:)]*\/([^/\n\r:)]+)/gi, '$1')
    .replace(/https?:\/\/\S*\/([^/\s:)]+)/gi, '$1')
    .replace(/[A-Za-z]:\\[^\n\r"':)]*\\([^\\\n\r"':)]+)/g, '$1')
    .slice(0, 400);
  function diagRead() { try { return JSON.parse(localStorage.getItem(DIAG_KEY) || '[]'); } catch (e) { return []; } }
  function diag(kind, msg, extra) {
    const e = Object.assign({ at: new Date().toISOString(), kind, msg: scrub(msg) }, extra || {});
    if (kind === 'step') diagStep = e.msg;
    try { const l = diagRead(); l.push(e); localStorage.setItem(DIAG_KEY, JSON.stringify(l.slice(-400))); } catch (err) { /* storage full or blocked */ }
  }
  const diagErr = (where, err) => diag('error', `${where}: ${err && err.message ? err.message : err}`, { stack: scrub(String((err && err.stack) || '').split('\n').slice(1, 5).join(' | ')) });
  window.addEventListener('error', (e) => diag('error', `${e.message} (${scrub(e.filename || '')}:${e.lineno || ''})`));
  window.addEventListener('unhandledrejection', (e) => diagErr('Unhandled', e.reason));
  // Busy detector: a gap of 3 s or more between ticks means the page could not respond for that long.
  let diagBeat = Date.now();
  setInterval(() => { const n = Date.now(), gap = n - diagBeat; diagBeat = n; if (gap > 4000 && !document.hidden) diag('busy', `Page did not respond for ${(gap / 1000).toFixed(1)} s`, { during: diagStep }); }, 1000);
  diag('start', `Delivery Desk opened (${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/g)?.join(' ') || 'browser'})`);

  /* ---------- today, with midnight rollover ---------- */

  let today = C.todayISO();
  const t = (n) => C.addDays(n);
  setInterval(() => {
    const now = C.todayISO();
    if (now !== today) { today = now; queueRender(); }
  }, 60000);

  /* ---------- toast ---------- */

  let toastTimer = null;
  let pendingToast = '';
  function say(msg, link) {
    toastEl.textContent = msg;
    const url = link && C.safeUrl(link.href);
    if (url) {
      const a = document.createElement('a');
      a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = link.text;
      toastEl.append(' ', a);
    }
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, url ? 12000 : 6000);
  }

  /* ---------- sample data ---------- */

  function sample(forWorkspace) {
    const mail = (n) => n.replace(/[^A-Za-z]+/g, '.').replace(/^\.|\.$/g, '').toLowerCase() + '@company.com';
    const at = (n, h) => new Date(C.parseDate(t(n)).getTime() + h * 36e5).toISOString();
    const HL = {
      1: [['Green', 'Kick-off done and plan baselined.', -60], ['Amber', 'UAT test data is two weeks late from the customer; go-live date holds for now.', -4]],
      2: [['Amber', 'Design approval is waiting on the sponsor.', -20], ['Red', 'Three extra source systems added; migration re-planned and billing moved by three weeks.', -2]],
      3: [['Green', 'Sprints on track; acceptance demo next week.', -10]],
      4: [['Amber', 'Hardware shipping delay for wave 1.', -9], ['Green', 'Second supplier confirmed; pilot back on plan.', -1]],
    };
    const P = [
      [1, 'Northwind ERP rollout', 'Northwind Logistics', 'A. Patel', 'Amber', 1200000, 'Ratable', 'S. Kumar', 'J. Morales', ['Delivery', 'Integration', 'Customer IT', 'Customer PMO']],
      [2, 'Harbor Bank CRM migration', 'Harbor Bank', 'R. Chen', 'Red', 900000, 'CC/Manual', 'L. Fischer', 'J. Morales', ['Delivery', 'Data migration', 'Commercial', 'Customer sponsor office']],
      [3, 'Cedar Health data platform', 'Cedar Health', 'M. Okafor', 'Green', 650000, 'POC', 'K. Osei', 'T. Nakamura', ['Delivery', 'Platform', 'Customer IT security']],
      [4, 'Lakeside Retail POS upgrade', 'Lakeside Retail', 'A. Patel', 'Green', 420000, 'CC/Manual', 'S. Kumar', 'T. Nakamura', ['Delivery', 'Logistics', 'Store operations']],
    ].map(([id, name, customer, dm, health, value, ptype, pm, rvp, groups]) => ({
      id, name, customer, dm, health, value, ptype, dmEmail: mail(dm), pm, pmEmail: mail(pm), rvp, rvpEmail: mail(rvp), groups,
      systems: id === 1 ? [{ name: 'Lab 1', type: 'Lab' }, { name: 'Lab 2', type: 'Lab' }, { name: 'Staging', type: 'Staging' }, { name: 'Prod-East', type: 'Production' }, { name: 'Prod-West', type: 'Production' }]
        : id === 3 ? [{ name: 'Lab', type: 'Lab' }, { name: 'Production', type: 'Production' }] : C.DEFAULT_SYSTEMS.map((x) => Object.assign({}, x)), po: 'PO-' + (45000 + id * 113), invTo: 'billing@company.com', invCc: '',
      healthLog: HL[id].map(([h, note, n], k, a) => ({ at: at(n, 9 + k), health: h, from: k ? a[k - 1][0] : '', note, by: dm })),
      start: t(-120), end: t(150), stake: 'finance@company.com; sponsor@company.com',
      oracle: 'PRJ-' + (24010 + id * 37), dyn: 'OPP-' + (88120 + id * 211), funding: Math.round(value * 0.92),
      // The demo link only makes sense outside a workspace, where links are SharePoint URLs.
      src: !forWorkspace && id === 1 ? 'https://yourcompany.sharepoint.com/sites/Delivery/Shared Documents/Northwind/Northwind financials.xlsx' : '',
      srcFile: !forWorkspace && id === 1 ? 'Northwind financials.xlsx' : '',
      srcRead: !forWorkspace && id === 1 ? fmtDate(t(-1)) + ', 8:05 AM' : '',
    }));
    const dm = (pid) => P[pid - 1].dm;
    const dmEmail = (pid) => P[pid - 1].dmEmail;
    let i = 101;
    const B = [
      [1, 'Phase 1 sign-off', 120000, -20, -20, 'Invoiced', -18], [1, 'UAT complete', 180000, 5, 19, 'Not started'],
      [1, 'Go-live', 150000, 60, 60, 'Not started'], [2, 'Design approval', 90000, -12, -3, 'Ready to bill'],
      [2, 'Data migration', 210000, 25, 46, 'At risk'], [2, 'Hypercare', 60000, 90, 90, 'Not started'],
      [3, 'Sprint 4 acceptance', 75000, 7, 7, 'Ready to bill'], [3, 'Platform live', 140000, 40, 40, 'Not started'],
      [4, 'Store pilot', 50000, 2, 2, 'Ready to bill'], [4, 'Rollout wave 1', 95000, 30, 37, 'Not started'],
    ].map(([pid, name, amount, a, b, status, inv]) => ({
      id: i++, pid, name, amount, planned: t(a), forecast: t(b), actual: inv == null ? '' : t(inv), status, owner: dm(pid), ownerEmail: dmEmail(pid),
    }));
    const R = [];
    // Two closed months per project, so billing vs revenue has recognized revenue to compare.
    [[1, [120, 130], [120, 115]], [2, [100, 110], [70, 80]], [3, [60, 70], [60, 72]], [4, [30, 40], [30, 40]]]
      .forEach(([pid, pl, ac]) => pl.forEach((v, k) => R.push({
        id: i++, pid, period: C.monthFromNow(k - 2), planned: v * 1000, forecast: ac[k] * 1000, actual: ac[k] * 1000, status: 'Recognized',
      })));
    [[1, [140, 160, 180], [140, 120, 150]], [2, [110, 130, 90], [80, 95, 90]], [3, [70, 80, 80], [70, 80, 85]], [4, [40, 50, 60], [40, 50, 48]]]
      .forEach(([pid, pl, fc]) => pl.forEach((v, k) => R.push({
        id: i++, pid, period: C.monthFromNow(k), planned: v * 1000, forecast: fc[k] * 1000, actual: '',
        status: fc[k] < v ? 'At risk' : 'On track',
      })));
    const SH = 'Shared with customer', IN = 'Internal only';
    const A = [
      [1, 'Customer to provide UAT test data', 'Northwind PMO', 'Customer', -3, 'New', 'Action', 'High', 'High', 14, 'Customer PMO', SH],
      [1, 'Confirm cutover window with infra team', 'A. Patel; L. Grant', 'Internal', 2, 'Work in progress', 'Dependency', 'Medium', 'High', 9, 'Integration', SH],
      [1, 'Send steering committee deck', 'A. Patel', 'Internal', 0, 'New', 'Action', 'Low', 'Medium', 5, 'Delivery', IN],
      [1, 'Agree internal margin recovery plan', 'J. Morales', 'Internal', 6, 'On hold', 'Decision', 'High', 'Medium', 3, 'Delivery', IN],
      [2, 'Sign design approval letter', 'Harbor Bank sponsor', 'Customer', -6, 'New', 'Decision', 'Critical', 'High', 20, 'Customer sponsor office', SH],
      [2, 'Re-plan data migration waves', 'R. Chen; S. Iyer', 'Internal', 4, 'Work in progress', 'Action', 'High', 'Medium', 6, 'Data migration', SH],
      [2, 'Raise change request for extra data sources', 'R. Chen', 'Internal', -1, 'New', 'Issue', 'Medium', 'High', 3, 'Commercial', IN],
      [3, 'Book acceptance demo', 'M. Okafor', 'Internal', 5, 'New', 'Action', 'Low', 'Low', 4, 'Delivery', SH],
      [3, 'Share security review', 'Cedar IT', 'Customer', -9, 'Closed', 'Dependency', 'Medium', 'Low', 25, 'Customer IT security', SH],
      [4, 'Return pilot store feedback form', 'Lakeside ops', 'Customer', 2, 'New', 'Request', 'Low', 'Medium', 7, 'Store operations', SH],
    ].map(([pid, title, owner, side, d, status, type, severity, urgency, age, group, share]) => ({
      id: i++, pid, title, type, severity, urgency, created: t(-age), owner, side, due: t(d), status, group, share,
      org: side === 'Customer' ? P[pid - 1].customer : C.DEFAULT_ORG,
      ownerEmail: side === 'Customer' ? owner.split(' ')[0].toLowerCase() + '.pm@' + P[pid - 1].customer.split(' ')[0].toLowerCase() + '.example' : dmEmail(pid),
    }));
    const M = [
      [1, 'Design', 'Solution design approved', -40, -40, -38, 'Complete'], [1, 'Build', 'UAT complete', 5, 19, null, 'Delayed'],
      [1, 'Deploy', 'Go-live', 60, 60, null, 'Not started'], [2, 'Design', 'Design approval', -12, -3, null, 'Delayed'],
      [2, 'Build', 'Data migration complete', 25, 46, null, 'Delayed'], [3, 'Build', 'Sprint 4 accepted', 7, 7, null, 'In progress'],
      [3, 'Deploy', 'Platform live', 40, 40, null, 'Not started'], [4, 'Pilot', 'Store pilot live', 2, 2, null, 'In progress'],
      [4, 'Rollout', 'Wave 1 stores live', 30, 37, null, 'Not started'],
    ].map(([pid, phase, name, a, b, c, status]) => ({
      id: i++, pid, phase, name, planned: t(a), forecast: t(b), actual: c == null ? '' : t(c), status, owner: dm(pid), ownerEmail: dmEmail(pid),
    }));
    const D = [
      [1, 'Milestone', 'UAT complete', 5, 19, 'Customer dependency', 'UAT test data arrived 2 weeks late', 180000, 'Masked production extract as fallback', -4],
      [2, 'Billing', 'Design approval', -12, -3, 'Customer dependency', 'Sponsor on leave; approval letter unsigned', 90000, 'Escalated through account lead', -8],
      [2, 'Milestone', 'Data migration complete', 25, 46, 'Scope change', '3 extra source systems added', 210000, 'Change request raised; re-planned waves', -2],
      [4, 'Milestone', 'Wave 1 stores live', 30, 37, 'Third party', 'Hardware vendor shipping delay', 95000, 'Second supplier for pilot spares', -1],
    ].map(([pid, kind, item, a, b, reason, detail, impact, recovery, l]) => ({
      id: i++, pid, kind, item, from: t(a), to: t(b), reason, detail, impact, owner: dm(pid), recovery, logged: t(l), share: pid === 1 || pid === 4 ? 'Shared with customer' : 'Internal only',
      history: [{ at: t(l), what: 'Logged automatically', from: t(a), to: t(b), note: 'Forecast moved' }],
    }));
    D[2].history[0].to = t(39);
    D[2].history.push({ at: t(-1), what: 'Forecast reset', from: t(39), to: t(46), note: 'Two more waves after the change request' });
    const K = [
      [2, 'Slow customer approvals are blocking billing', 'Billing', 'High', 'High', 'Weekly sponsor call; escalate through account lead', 'R. Chen', 'Open'],
      [1, 'UAT test data arriving late', 'Revenue', 'Medium', 'High', 'Use masked production extract as fallback', 'A. Patel', 'Mitigating'],
      [4, 'Hardware delivery delay for wave 1', 'Schedule', 'Medium', 'Medium', 'Order pilot spares from second supplier', 'A. Patel', 'Open'],
    ].map(([pid, title, area, prob, impact, mitigation, owner, status], k) => ({ id: i++, pid, title, area, prob, impact, mitigation, owner, status, share: k === 0 ? 'Internal only' : 'Shared with customer' }));
    const CT = [
      [1, 'Dana Whitfield', 'IT Director', 'd.whitfield@northwind.example', '+1 416 555 0142', 'America/Toronto'],
      [1, 'Priya Raman', 'ERP Program Manager', 'northwind.pm@northwind.example', '+1 416 555 0177', 'America/Toronto'],
      [2, 'Tom Becker', 'Head of CRM', 'harbor.pm@harbor.example', '+44 20 7946 0321', 'Europe/London'],
      [3, 'Mei Tan', 'Data Platform Lead', 'm.tan@cedarhealth.example', '+65 6555 0199', 'Asia/Singapore'],
      [4, 'Luis Ortega', 'Store Operations Manager', 'lakeside.pm@lakeside.example', '+1 312 555 0110', 'America/Chicago'],
    ].map(([pid, name, designation, email, phone, tz]) => ({ id: i++, pid, name, designation, email, phone, tz }));
    const ops = sampleOps(i, dm);
    return C.normalizeState(Object.assign({ projects: P, billing: B, revenue: R, actions: A, risks: K, milestones: M, delays: D, contacts: CT }, ops.rows, { next: ops.next }));
  }
  /** Sample activities, upgrades and handover checklists, numbered from `i`. */
  function sampleOps(i, dm) {
    const AC = [
      [1, 'Install ERP integration adapters', 'Lab 1', 'Integration adapter', 'Installation', -14, -10, 'Done', 'Shared with customer'],
      [1, 'Configure finance interfaces', 'Lab 1', 'Finance connector', 'Configuration', -8, 2, 'In progress', 'Shared with customer'],
      [1, 'Regression run on adapter 4.2.1', 'Lab 2', 'Integration adapter', 'Testing', -2, 4, 'In progress', 'Internal only'],
      [1, 'End-to-end UAT run 1', 'Staging', '', 'Testing', 3, 12, 'Planned', 'Shared with customer'],
      [1, 'Production cutover rehearsal', 'Prod-East', 'Integration adapter', 'Migration', 40, 42, 'Planned', 'Internal only'],
      [1, 'Install adapters in the West region', 'Prod-West', 'Integration adapter', 'Installation', 45, 47, 'Planned', 'Internal only'],
      [2, 'Load sample CRM data into lab', 'Lab', 'CRM core', 'Migration', -20, -6, 'Done', 'Internal only'],
      [2, 'Apply security patch to CRM core', 'Lab', 'CRM core', 'Upgrade', -5, -2, 'In progress', 'Shared with customer'],
      [2, 'Performance test with 3 extra sources', 'Staging', 'CRM core', 'Testing', 6, 15, 'Planned', 'Internal only'],
      [3, 'Provision data lake workspace', 'Production', 'Data lake runtime', 'Installation', -30, -25, 'Done', 'Shared with customer'],
      [4, 'Pilot store POS image refresh', 'Lab', 'POS image', 'Upgrade', -3, 1, 'In progress', 'Shared with customer'],
    ].map(([pid, title, system, component, type, a, b, status, share]) => ({ id: i++, pid, title, system, component, type, owner: dm(pid), start: t(a), end: t(b), status, notes: '', share }));
    const UP = [
      [1, 'Integration adapter', 'Lab 1', '', '4.1.0', -60], [1, 'Integration adapter', 'Lab 1', '4.1.0', '4.2.1', -12], [1, 'Integration adapter', 'Lab 2', '', '4.2.1', -4],
      [1, 'Integration adapter', 'Prod-East', '', '4.1.0', -55], [1, 'Finance connector', 'Lab 1', '', '2.0.3', -30], [1, 'Finance connector', 'Lab 1', '2.0.3', '2.1.0', -3],
      [2, 'CRM core', 'Lab', '', '11.4', -40], [2, 'CRM core', 'Lab', '11.4', '11.5 SP1', -2], [2, 'CRM core', 'Production', '', '11.4', -35],
      [3, 'Data lake runtime', 'Production', '', '3.3', -25], [4, 'POS image', 'Lab', '', '2026.09', -50], [4, 'POS image', 'Lab', '2026.09', '2026.11', -1],
    ].map(([pid, component, system, fromVer, version, d]) => ({ id: i++, pid, component, system, fromVer, version, date: t(d), by: dm(pid), notes: '' }));
    const items = C.DEFAULT_HANDOVER.split('\n');
    const HO = [];
    [[1, 10], [2, 7], [3, 13]].forEach(([pid, done]) => items.forEach((item, k) => HO.push({
      id: i++, pid, item, status: k < done ? 'Complete' : k === done ? 'In progress' : 'Not started', owner: k < 4 ? 'Sales' : dm(pid), due: t(k < done ? -30 : k - done - 2), completed: k < done ? t(-32 + k) : '', notes: '',
    })));
    return { rows: { activities: AC, upgrades: UP, handover: HO }, next: i };
  }

  /* ---------- state ---------- */

  function loadLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && Array.isArray(raw.projects) && Array.isArray(raw.delays)) {
        const st = C.normalizeState(raw);
        if (!Array.isArray(raw.activities) && st.projects.some((p) => p.id >= 1 && p.id <= 4)) { // sample data saved before these registers existed
          const ops = sampleOps(st.next, (pid) => (st.projects.find((p) => p.id === pid) || {}).dm || '');
          for (const k of Object.keys(ops.rows)) st[k] = ops.rows[k].filter((r) => st.projects.some((p) => p.id === r.pid));
          st.next = ops.next;
          for (const p of st.projects) if (!p.invTo) p.invTo = 'billing@company.com';
        }
        return st;
      }
    } catch (e) { /* storage unavailable or corrupt: fall back to sample data */ }
    return sample(false);
  }

  let S = loadLocal();
  let ptype = 'All';

  const proj = (id) => S.projects.find((p) => p.id === Number(id));
  /** A project can be deleted by the person who created it, or by an admin. */
  const canDeleteProject = (p) => !!p && !!me && (isAdmin() || (!!p.createdBy && lc(p.createdBy) === lc(me.email)));
  const userName = (email) => ((S.users || []).find((u) => lc(u.email) === lc(email)) || {}).name || email;
  const lc = (x) => String(x == null ? '' : x).toLowerCase();
  /* Portfolio filters: project manager, RVP and free text. They apply to the portfolio figures, runway and table. */
  const pf = { pm: '', rvp: '', q: '' };
  const matchesFilter = (p) => (!pf.pm || lc(p.pm).trim() === pf.pm) && (!pf.rvp || lc(p.rvp).trim() === pf.rvp)
    && (!pf.q.trim() || lc([p.name, p.customer, p.pm, p.rvp, p.dm, p.oracle, p.dyn].join(' ')).includes(lc(pf.q).trim()));
  const inType = (pid) => {
    const p = proj(pid);
    if (!p) return false;
    if (cust) return p.customer === cust && !(cvo().off || []).includes(p.id);
    return (ptype === 'All' || p.ptype === ptype) && matchesFilter(p);
  };

  /* ---------- customer view ----------
   * Used while screen sharing with a customer. Only that customer's projects show, and only action items, risks and
   * delays marked "Shared with customer". Financials, health, internal IDs and every cross-project view are hidden.
   * Anything added here is shared with the customer. Kept per tab, so a reload stays in customer view. */
  let cust = '';
  try { cust = sessionStorage.getItem('dd-cust') || ''; } catch (e) { /* storage blocked */ }
  const SHARED = C.SHARED;
  const SHARE_COLLS = new Set(['actions', 'risks', 'delays', 'activities']);
  function setCust(name) {
    cust = name || '';
    toastEl.style.display = 'none'; // never carry an internal message onto the shared screen
    try { if (cust) sessionStorage.setItem('dd-cust', cust); else sessionStorage.removeItem('dd-cust'); } catch (e) { /* storage blocked */ }
    if (typeof custHidden !== 'undefined') { custHidden.clear(); saveCustHidden(); }
    for (const k of Object.keys(crmDraft)) delete crmDraft[k];
  }
  /** Whether a row may be shown right now. Outside customer view, everything. */
  function visible(coll, r) {
    if (!cust) return true;
    const p = proj(coll === 'projects' ? r.id : r.pid);
    if (!p || p.customer !== cust || (cvo().off || []).includes(p.id)) return false;
    if (coll !== 'projects' && custHidden.has(coll + '|' + r.id)) return false;
    const o = cvo();
    if ((coll === 'risks' && !o.risks) || (coll === 'delays' && !o.delays)) return false;
    if (SHARE_COLLS.has(coll)) return C.isShared(r);
    if (coll === 'billing') return o.invoicing;
    return coll === 'projects' || coll === 'milestones' || coll === 'contacts';
  }
  /** Customer view options for the customer on screen (set on the Customer view page, kept in the shared settings). */
  const cvo = () => C.custViewOf(S.settings, cust);
  /* Items taken off the shared screen for this session only ("coll|id"). They are not deleted or changed. */
  const custHidden = new Set((() => { try { return JSON.parse(sessionStorage.getItem('dd-custhide') || '[]'); } catch (e) { return []; } })());
  const saveCustHidden = () => { try { sessionStorage.setItem('dd-custhide', JSON.stringify([...custHidden])); } catch (e) { /* storage blocked */ } };
  const hideBtn = (coll, r) => (cust ? `<button class="x" data-chide="${esc(coll + '|' + r.id)}" title="Take this off the screen for this session; nothing is deleted">Hide</button>` : '');
  /** "n items hidden" with Show again, while in customer view. */
  function custHiddenBar(pid) {
    const off = cvo().off || [];
    const n = [...custHidden].filter((k) => {
      const [c, id] = k.split('|');
      const r = (S[c] || []).find((x) => String(x.id) === id);
      const p = r && proj(r.pid);
      return r && p && p.customer === cust && !off.includes(p.id) && (pid == null || r.pid === pid);
    }).length;
    return n ? `<p class="cs noprint custhid">${plural(n, 'item')} hidden from this screen. <button class="tl" data-cshow="${pid == null ? '' : esc(pid)}">Show again</button></p>` : '';
  }
  const custProjects = () => { const off = cvo().off || []; return S.projects.filter((p) => p.customer === cust && !off.includes(p.id)); };
  /* Action register filters per project: owner organization and responsible group ('-' = no group). This browser only. */
  const actF = {};
  const actPass = (r) => { const f = actF[r.pid] || {}; return (!f.org || r.org === f.org) && (!f.group || (f.group === '-' ? !r.group : r.group === f.group))
    && (!f.owner || (f.owner === '~none' ? !C.ownerList(r.owner).length : C.ownerList(r.owner).some((o) => lc(o) === f.owner))) && (!f.severity || r.severity === f.severity) && (!f.urgency || r.urgency === f.urgency)
    && (!f.open || C.isOpenAction(r)); };
  /** A row shows on its project page: allowed in this view and, for action items, passing the register filters. */
  const shownRow = (coll, r) => visible(coll, r) && (coll !== 'actions' || actPass(r)) && colPass(coll, r);

  /* ---------- column filters ----------
   * Every column of a register can filter it: list columns (status, severity, owner, group…) by ticking one or more
   * values, dates and amounts by a from–to range, long text by words it contains. Per project, this browser only. */
  const colF = {};          // 'coll|pid' -> { field: { vals: [..] } | { from, to } | { q } }
  const cfOpen = new Set(); // ids of filter panels left open
  const MULTI_SEP = /\s*[;\n]\s*/;
  /** The name a project uses for its milestone groups (Phase by default; Stage, Workstream… from its own plan style). */
  const msLabel = (pid) => { const p = proj(pid); return (p && p.planOpts && p.planOpts.groupLabel) || 'Phase'; };
  const withLabel = (coll, c, pid) => (coll === 'milestones' && c.k === 'phase' ? Object.assign({}, c, { l: msLabel(pid) }) : c);
  const filterCols = (coll, pid) => (SCHEMA[coll] || []).filter((c) => c.k && !c.nofilter && !(cust && CUST_HIDDEN.has(c.k))).map((c) => withLabel(coll, c, pid));
  const fKind = (c) => (c.t === 'date' || c.t === 'month' ? 'date' : c.t === 'num' ? 'num' : LONG_K.has(c.k) && !c.o ? 'text' : 'set');
  /** The values of a row for a list filter ('' = blank). Owners and impact areas can hold several. */
  function fVals(coll, r, c) {
    const v = r[c.k];
    if (coll === 'actions' && c.k === 'owner') { const l = C.ownerList(v); return l.length ? l : ['']; }
    if (c.multi) { const l = String(v == null ? '' : v).split(MULTI_SEP).filter(Boolean); return l.length ? l : ['']; }
    return [v == null ? '' : String(v)];
  }
  const fLabel = (coll, c, v, pid) => (v === '' ? (c.blank || 'Blank') : c.k === 'org' ? orgText(v, pid) : c.t === 'date' ? fmtDate(v) : v);
  const fActive = (x) => !!x && ((x.vals && x.vals.length) || x.from || x.to || (x.q && x.q.trim()) || x.min !== undefined && x.min !== '' || x.max !== undefined && x.max !== '');
  function colPass(coll, r) {
    const f = colF[coll + '|' + r.pid];
    if (!f) return true;
    for (const c of filterCols(coll)) {
      const x = f[c.k];
      if (!fActive(x)) continue;
      const v = r[c.k];
      if (x.vals && x.vals.length) { const mine = fVals(coll, r, c).map((s) => lc(s).trim()); if (!x.vals.some((s) => mine.includes(lc(s).trim()))) return false; }
      if (x.from || x.to) {
        const d = String(v || '').slice(0, c.t === 'month' ? 7 : 10);
        if (!d || (x.from && d < x.from.slice(0, d.length)) || (x.to && d > x.to.slice(0, d.length))) return false;
      }
      if (x.min !== undefined && x.min !== '' && !(Number(v) >= C.parseNumber(x.min))) return false;
      if (x.max !== undefined && x.max !== '' && !(Number(v) <= C.parseNumber(x.max))) return false;
      if (x.q && x.q.trim() && !lc(v).includes(lc(x.q).trim())) return false;
    }
    return true;
  }
  /** Quick choices for status filters. */
  const OPEN_SETS = { actions: O.actionStatus.filter((s) => C.isOpenAction({ status: s })), risks: ['Open', 'Mitigating'], milestones: ['Not started', 'In progress', 'Delayed'],
    billing: ['Not started', 'Ready to bill', 'At risk'], activities: ['Planned', 'In progress', 'On hold'], handover: ['Not started', 'In progress'] };
  /** A drop-down of tick boxes, used by the column filters and the search page. */
  function msel(id, label, opts, picked, attrs, extra) {
    const on = opts.filter(([v]) => picked.includes(v));
    const sum = !on.length ? 'All' : on.length <= 2 ? on.map(([, l]) => l).join(', ') : on.length + ' selected';
    return `<details class="msel" id="${esc(id)}"${cfOpen.has(id) ? ' open' : ''}><summary><span class="ml">${esc(label)}</span> <span class="mv${on.length ? ' on' : ''}">${esc(sum)}</span></summary><div class="mopts" role="group" aria-label="${esc(label)}">`
      + opts.map(([v, l]) => `<label class="mo"><input type="checkbox" ${attrs} value="${esc(v)}"${picked.includes(v) ? ' checked' : ''}> ${esc(l)}</label>`).join('')
      + (extra || '') + '</div></details>';
  }
  /** The filter bar of one register: active filters as chips, and a panel with a filter for every column. */
  function colFilterBar(coll, pid) {
    const key = coll + '|' + pid, f = colF[key] || {};
    const all = S[coll].filter((r) => r.pid === pid && visible(coll, r));
    if (!all.length) return '';
    const cols = filterCols(coll, pid);
    const n = all.filter((r) => shownRow(coll, r)).length;
    const a = (k) => `data-cf="${esc(key)}" data-cfk="${esc(k)}"`;
    const chips = cols.filter((c) => fActive(f[c.k])).map((c) => {
      const x = f[c.k];
      const v = x.vals && x.vals.length ? x.vals.map((s) => fLabel(coll, c, s, pid)).join(', ') : x.q ? '“' + x.q + '”'
        : x.from || x.to ? (x.from ? (c.t === 'month' ? x.from : fmtDate(x.from)) : '…') + ' – ' + (x.to ? (c.t === 'month' ? x.to : fmtDate(x.to)) : '…') : (x.min || '…') + ' – ' + (x.max || '…');
      return `<span class="fchip on">${esc(c.l)}: ${esc(v)}<button class="cfx" data-cfclr="${esc(key)}" data-cfk="${esc(c.k)}" aria-label="Remove the ${esc(c.l)} filter">×</button></span>`;
    }).join('');
    // Always in view: Status on every register; on action items also owner, organization, severity and priority, combined.
    const PIN = coll === 'actions' ? ['owner', 'org', 'status', 'severity', 'urgency'] : ['status'];
    const pinned = PIN.map((k) => cols.find((c) => c.k === k && fKind(c) === 'set')).filter(Boolean);
    const ctlOf = (c) => {
      const kind = fKind(c), x = f[c.k] || {};
      if (kind === 'set') {
        const seen = new Map();
        const base = c.o ? (typeof c.o === 'function' ? (all[0] ? optsOf(c, all[0]) : []) : c.o) : [];
        for (const v of base) seen.set(lc(v).trim(), v);
        for (const r of all) for (const v of fVals(coll, r, c)) if (!seen.has(lc(v).trim())) seen.set(lc(v).trim(), v);
        let vals = [...seen.values()];
        if (!c.o) vals.sort((p, q) => (p === '' ? 1 : q === '' ? -1 : String(p).localeCompare(String(q))));
        if (vals.length > 80) return `<label class="cft">${esc(c.l)} <input type="search" ${a(c.k)} data-cft="1" value="${esc(x.q || '')}" placeholder="Contains…"></label>`;
        const pre = c.k === 'status' && OPEN_SETS[coll] ? `<div class="mpre"><button type="button" class="tl" data-cfpre="${esc(key)}" data-cfk="status" data-v="open">Open only</button><button type="button" class="tl" data-cfpre="${esc(key)}" data-cfk="status" data-v="">All</button></div>` : '';
        return msel(`cf-${coll}-${pid}-${c.k}`, c.l, vals.map((v) => [v, fLabel(coll, c, v, pid)]), x.vals || [], a(c.k) + ' data-cfv="1"', pre);
      }
      if (kind === 'date' || kind === 'num') {
        const ty = kind === 'num' ? 'text" inputmode="decimal' : c.t === 'month' ? 'month' : 'date';
        const lo = kind === 'num' ? 'min' : 'from', hi = kind === 'num' ? 'max' : 'to';
        return `<fieldset class="cfr"><legend>${esc(c.l)}</legend><input type="${ty}" ${a(c.k)} data-cfr="${lo}" value="${esc(x[lo] || '')}" aria-label="${esc(c.l)} ${kind === 'num' ? 'at least' : 'from'}" placeholder="${kind === 'num' ? 'Min' : ''}"><span aria-hidden="true">–</span><input type="${ty}" ${a(c.k)} data-cfr="${hi}" value="${esc(x[hi] || '')}" aria-label="${esc(c.l)} ${kind === 'num' ? 'at most' : 'to'}" placeholder="${kind === 'num' ? 'Max' : ''}"></fieldset>`;
      }
      return `<label class="cft">${esc(c.l)} <input type="search" ${a(c.k)} data-cft="1" value="${esc(x.q || '')}" placeholder="Contains…"></label>`;
    };
    const ctl = cols.filter((c) => !pinned.includes(c)).map(ctlOf).join('');
    const pid0 = `cfp-${coll}-${pid}`;
    // Pinned filters are always in view (tick several values in each; they combine); every other column is under Filter by column.
    return `<div class="cfbar${pinned.length > 1 ? ' cfpin' : ''}">${pinned.map(ctlOf).join('')}${chips}${chips ? `<span class="cs-i">Showing ${n} of ${all.length}</span><button class="x" data-cfall="${esc(key)}">Clear filters</button>` : ''}`
      + `<details class="cfp" id="${pid0}"${cfOpen.has(pid0) ? ' open' : ''}><summary>Filter by column</summary><div class="cfgrid">${ctl}</div><p class="cs">Tick one or more values in a list to show only those rows. Filters apply to this browser only.</p></details></div>`;
  }
  // A tick-box drop-down closes when you click anywhere else.
  document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('details.msel[open]')) if (!d.contains(e.target)) d.open = false; }, true);
  /** Change a column filter from its control. */
  function cfChange(el) {
    const key = el.dataset.cf, k = el.dataset.cfk, f = colF[key] || (colF[key] = {}), x = f[k] || (f[k] = {});
    if (el.dataset.cfv) {
      const box = el.closest('.mopts');
      x.vals = [...box.querySelectorAll('input[data-cfv]:checked')].map((i) => i.value);
    } else if (el.dataset.cfr) x[el.dataset.cfr] = el.value;
    else if (el.dataset.cft) x.q = el.value;
  }
  const orgName = () => (S.settings && S.settings.orgName) || C.DEFAULT_ORG;
  const linked = (p) => !!(p && (p.src || p.srcRel || p.srcLocal));
  /** Billing or revenue comes from the linked workbook (a mapping may read only revenue, leaving billing editable here). */
  const linkedColl = (p, coll) => linked(p) && (!p.finMap || C.finReads(p.finMap)[coll]);
  const nextId = () => S.next++;
  const stamp = () => today + ' ' + new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  /* ---------- sign-in ----------
   * Accounts live in the shared data file as { email, name, salt, hash } (PBKDF2-SHA-256). This identifies who is
   * making changes; it is not access control. Anyone who can edit the SharePoint folder can edit the files, so
   * folder permissions decide who gets in, and SharePoint version history is the tamper-proof record. */
  let me = null;                      // { email, name, ws } of the person signed in on this tab
  let authMode = 'signin';            // 'signin' | 'register'
  let authMsg = '';
  let failCount = 0, lockUntil = 0;
  const authDraft = { name: '', email: '' };  // kept when a sign-in fails, so only the PIN is typed again
  const wrongPin = {};                        // email -> wrong PINs in a row on this tab
  let lastResetCode = null;                   // { email, code } shown to the admin who just started a reset
  try {
    const lk = JSON.parse(sessionStorage.getItem('dd-auth-lock') || '{}');
    failCount = Number(lk.failCount) || 0;
    lockUntil = Number(lk.lockUntil) || 0;
  } catch (e) { /* storage blocked */ }
  function saveLock() {
    try { sessionStorage.setItem('dd-auth-lock', JSON.stringify({ failCount, lockUntil })); } catch (e) { /* storage blocked */ }
  }
  const wsKey = () => 'dd-me-' + (S.wsId || 'local');
  const findUser = (email) => (S.users || []).find((u) => u.email === String(email || '').trim().toLowerCase());
  const byName = () => (me ? me.name : '');
  const isAdmin = () => !!(me && (findUser(me.email) || {}).admin);
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function pinHash(pin, saltHex, iter) {
    if (!window.crypto || !window.crypto.subtle) throw new Error('Sign-in needs a secure browser context (open Delivery Desk as a local file or over HTTPS).');
    const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
  }
  function signedIn() {
    if (me && (me.ws !== wsKey() || !findUser(me.email))) me = null;
    if (!me) {
      let e = '';
      try { e = sessionStorage.getItem(wsKey()) || ''; } catch (err) { /* storage blocked */ }
      const u = e && findUser(e);
      if (u) me = { email: u.email, name: u.name, ws: wsKey() };
    }
    return me;
  }
  function setMe(u) {
    me = u ? { email: u.email, name: u.name, ws: wsKey() } : null;
    try { if (u) sessionStorage.setItem(wsKey(), u.email); else sessionStorage.removeItem(wsKey()); } catch (err) { /* storage blocked */ }
  }
  /** Clear all in-memory modals, drafts, filters, selections, customer view and audit cache (on sign-out or workspace switch). */
  function resetUiState() {
    drawer = null; hmodal = null; invm = null; crm = null; mapper = null; importer = null; dialogBack = null;
    lastResetCode = null; wbCache = null; mergeNote = null; copyNote = []; pendingToast = ''; expWhere = '';
    authDraft.name = ''; authDraft.email = ''; sumOpt.pid = 'all';
    setCust('');
    auditCache = null;
    auditFilter.user = ''; auditFilter.action = ''; auditFilter.text = '';
    pf.pm = ''; pf.rvp = ''; pf.q = '';
    srch.mode = 'actions'; srch.q = ''; srch.owner = ''; srch.org = ''; srch.group = ''; srch.pid = ''; srch.st = OPEN_SETS.actions.slice(); srch.late = false; srch.kq = ''; srch.kpid = '';
    for (const o of [actF, delF, healthDraft, invDraft, subCmDraft, attnOpen, colF, cmDraft, reopenDraft, wrongPin, crmDraft, progDraft, bulkDraft, projWid, projTab, srcFailed]) for (const k of Object.keys(o)) delete o[k];
    for (const s of [openHistory, resetOpen, resetOrig, upgOpen, subCmOpen, askLater, invLater, gridOn, cfOpen, sOpen, progPickOpen, ...Object.values(sel)]) s.clear();
    try { sessionStorage.removeItem('dd-later'); sessionStorage.removeItem('dd-invlater'); } catch (e) { /* storage blocked */ }
    document.body.classList.remove('menu-open', 'wfull');
  }

  /* ---------- audit log ----------
   * Sample mode keeps it in this browser. In a workspace each person appends to audit/<their email>.jsonl in the
   * shared folder, so laptops never write the same file at once; the Audit log screen merges every file. */
  const AUDIT_DIR = 'audit';
  const AUDIT_LOCAL = 'dd-audit-v1';
  let auditQ = [], auditTimer = null, auditCache = null, auditLoading = false;
  const auditFilter = { user: '', action: '', text: '' };
  function audit(action, detail, pid, who) {
    const u = who || me || {};
    const p = pid ? proj(pid) : null;
    const e = { at: new Date().toISOString(), user: u.email || '', name: u.name || '', action, project: p ? p.name : '', detail: detail || '' };
    if (auditCache) auditCache.unshift(e);
    if (!WS) {
      try {
        const list = JSON.parse(localStorage.getItem(AUDIT_LOCAL) || '[]');
        list.push(e);
        localStorage.setItem(AUDIT_LOCAL, JSON.stringify(list.slice(-5000)));
      } catch (err) { /* storage blocked */ }
      return;
    }
    auditQ.push(e);
    clearTimeout(auditTimer);
    auditTimer = setTimeout(() => { auditTimer = null; locked(flushAudit); }, 1000);
  }
  /** Append queued entries to each person's audit file. Runs inside the workspace lock. */
  async function flushAudit() {
    if (!WS || !auditQ.length) return;
    const items = auditQ;
    auditQ = [];
    try {
      const dir = await WS.getDirectoryHandle(AUDIT_DIR, { create: true });
      const groups = new Map();
      for (const e of items) {
        const f = C.auditFile(e.user);
        if (!groups.has(f)) groups.set(f, []);
        groups.get(f).push(e);
      }
      for (const [name, list] of groups) {
        const fh = await dir.getFileHandle(name, { create: true });
        const size = (await fh.getFile()).size;
        const w = await fh.createWritable({ keepExistingData: true });
        try {
          await w.seek(size);
          await w.write(list.map((e) => JSON.stringify(e)).join('\n') + '\n');
          await w.close();
        } catch (err) {
          await w.abort().catch(() => {});
          throw err;
        }
      }
    } catch (err) {
      auditQ = items.concat(auditQ); // keep them and try again
      clearTimeout(auditTimer);
      auditTimer = setTimeout(() => { auditTimer = null; locked(flushAudit); }, 5000);
    }
  }
  async function loadAudit() {
    let list = [];
    if (!WS) {
      try { list = C.parseAudit((JSON.parse(localStorage.getItem(AUDIT_LOCAL) || '[]')).map((e) => JSON.stringify(e)).join('\n')); } catch (err) { list = []; }
    } else {
      await locked(async () => {
        try {
          const dir = await WS.getDirectoryHandle(AUDIT_DIR, { create: true });
          for await (const [name, h] of dir.entries()) {
            if (h.kind === 'file' && name.endsWith('.jsonl') && (isAdmin() || (me && name === C.auditFile(me.email)))) list = list.concat(C.parseAudit(await (await h.getFile()).text()));
          }
        } catch (err) { /* folder not synced yet */ }
      });
      list = list.concat(auditQ);
    }
    return list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  }
  function refreshAudit() {
    if (auditLoading) return;
    auditLoading = true;
    loadAudit().then((list) => { auditCache = list; }, () => { auditCache = []; }).then(() => {
      auditLoading = false;
      if (location.hash === '#audit' && !typing()) rerender();
    });
  }
  /** A short label for a row in an audit entry. */
  const rowLabel = (coll, r) => String(r.name || r.title || r.item || r.period || (r.component ? r.component + (r.version ? ' ' + r.version : '') : '') || ADD_LABEL[coll] || coll);
  const auditVal = (v) => (v === '' || v == null ? '(blank)' : C.isDate(v) ? fmtDate(v) : String(v));
  const historyOf = (d) => (Array.isArray(d.history) ? d.history : (d.history = []));
  /** Fiscal quarter label of a date, from the quarter settings ('' for no date). */
  const fq = (date) => { const q = C.fiscalQuarter(date, S.settings); return q ? q.label : ''; };
  /** A delay's quarter: the original forecast's quarter, and the current one when it moved into another quarter. */
  function delayQuarter(d) {
    const a = fq(d.from), b = fq(d.to);
    if (!a && !b) return '–';
    return !a || !b || a === b ? esc(a || b) : `${esc(a)} → ${pill('p-bad', b)}`;
  }
  const delayQuarterText = (d) => { const a = fq(d.from), b = fq(d.to); return !a || !b || a === b ? a || b : a + ' → ' + b; };
  /** Every forecast a delay has had after the original, oldest first: { date, at, note, by }. */
  const revisions = (d) => historyOf(d).filter((h) => C.isDate(h.to) && !/original/i.test(h.what || '')).map((h) => ({ date: h.to, at: h.at, note: h.note, by: h.by }))
    .filter((x, i, a) => i === 0 || x.date !== a[i - 1].date);
  /** Changes to the original forecast, oldest first. */
  const origChanges = (d) => historyOf(d).filter((h) => /original/i.test(h.what || ''));
  /** Add a delay entry, logged today, with the first line of its change history. */
  function addDelay(pid, d, what, note) {
    S.delays.push(Object.assign({ id: nextId(), pid, logged: today }, d, { history: [{ at: stamp(), what, from: d.from, to: d.to, note: note || '', by: byName() }] }));
  }

  function save() {
    if (WS) { scheduleWrite(); return; }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(S)); } catch (e) { /* private mode: edits last for this session */ }
  }

  /* ---------- derived figures ---------- */

  const billSlip = (b) => C.slipDays(b, C.isOpenBilling);
  const billLate = (b) => C.isOverdue(b, C.isOpenBilling, today);
  const msSlip = (m) => C.slipDays(m, C.isOpenMilestone);
  const msLate = (m) => C.isOverdue(m, C.isOpenMilestone, today);
  const actLate = (a) => C.isActiveAction(a) && C.isDate(a.due) && a.due < today;

  /** Rows of one project (id), several (an array of ids, a program) or the portfolio (null). */
  const pidFilter = (pid) => (Array.isArray(pid) ? ((x) => pid.includes(x.pid)) : pid == null ? ((x) => inType(x.pid)) : ((x) => x.pid === pid));
  function stats(pid) {
    const f = pidFilter(pid);
    const B = S.billing.filter(f), R = S.revenue.filter(f), A = S.actions.filter(f);
    const K = S.risks.filter(f), M = S.milestones.filter(f), D = S.delays.filter(f);
    const sum = (xs, fn) => xs.reduce((s, x) => s + fn(x), 0);
    const slipped = B.filter((b) => billSlip(b) > 0), overdue = B.filter(billLate);
    return {
      slipAmt: sum(slipped, (b) => +b.amount || 0), slipN: slipped.length,
      slipProjects: new Set(slipped.map((b) => b.pid)).size,
      ovAmt: sum(overdue, (b) => +b.amount || 0), ovN: overdue.length,
      next30: sum(B.filter((b) => C.isOpenBilling(b) && C.isDate(b.forecast) && b.forecast >= today && daysBetween(today, b.forecast) <= 30), (b) => +b.amount || 0),
      gap: sum(R, C.revenueGap),
      actOver: A.filter(actLate).length, actOpen: A.filter(C.isOpenAction).length,
      risk: K.filter((k) => k.status !== 'Closed' && k.impact === 'High').length,
      msLate: M.filter((m) => msSlip(m) > 0 || msLate(m)).length, msOpen: M.filter(C.isOpenMilestone).length,
      delN: D.length, delDays: sum(D, C.delayDays),
    };
  }

  /* ---------- editable tables ---------- */

  const pill = (cls, text) => `<span class="pill ${cls}">${esc(text)}</span>`;
  /** Status and risk columns render as soft tinted pills; descriptive fields (side, area, root cause) stay neutral. */
  const ST_KEYS = new Set(['status', 'severity', 'urgency', 'prob', 'impact', 'health', 'rag']);
  const ST_COLORS = {
    green: ['Done', 'Complete', 'Paid', 'Invoiced', 'Recognized', 'Closed', 'On track', 'Green'],
    orange: ['Amber', 'High', 'On hold'],
    grey: ['Planned', 'Not started', 'Not applicable', 'Cancelled'],
    red: ['At risk', 'Delayed', 'Slipped', 'Red', 'Critical'],
    blue: ['Open', 'In progress', 'Mitigating', 'New', 'Work in progress'],
    purple: ['Ready to bill'],
  };
  const stColor = (v) => Object.keys(ST_COLORS).find((c) => ST_COLORS[c].includes(v)) || 'grey';

  const SCHEMA = {
    milestones: [
      { k: 'phase', l: 'Phase' }, { k: 'name', l: 'Milestone' }, { k: 'planned', l: 'Planned', t: 'date' },
      { k: 'forecast', l: 'Forecast', t: 'date' }, { k: 'actual', l: 'Actual', t: 'date' },
      { k: 'status', l: 'Status', o: O.milestoneStatus }, { k: 'owner', l: 'Owner' }, { k: 'ownerEmail', l: 'Owner email', t: 'email' },
      { l: 'Variance', c: (m) => {
        if (!C.isOpenMilestone(m)) {
          const late = daysBetween(m.planned, m.actual);
          return late > 0 ? pill('p-amb', `Done +${late}d`) : pill('p-ok', 'Done');
        }
        if (msLate(m)) return pill('p-bad', `Overdue ${daysBetween(m.forecast, today)}d`);
        const s = msSlip(m);
        return s > 0 ? pill('p-bad', `+${s} days`) : C.isDate(m.forecast) ? pill('p-ok', 'On plan') : '';
      } },
    ],
    billing: [
      { k: 'name', l: 'Milestone' }, { k: 'task', l: 'Task number' }, { k: 'event', l: 'Event number' }, { k: 'amount', l: 'Amount', t: 'num' }, { k: 'planned', l: 'Planned', t: 'date' },
      { k: 'forecast', l: 'Forecast', t: 'date' }, { k: 'actual', l: 'Invoiced on', t: 'date' },
      { k: 'status', l: 'Status', o: O.billingStatus }, { k: 'rag', l: 'RAG', o: O.health }, { k: 'owner', l: 'Billing owner' }, { k: 'ownerEmail', l: 'Owner email', t: 'email' }, { k: 'notes', l: 'Comments' },
      { l: 'Slip', c: (b) => {
        if (!C.isOpenBilling(b)) return pill('p-mut', 'Done');
        if (billLate(b)) return pill('p-bad', `Overdue ${daysBetween(b.forecast, today)}d`);
        const s = billSlip(b);
        return s > 0 ? pill('p-bad', `+${s} days`) : C.isDate(b.forecast) ? pill('p-ok', 'On plan') : '';
      } },
    ],
    revenue: [
      { k: 'period', l: 'Month', t: 'month' }, { k: 'planned', l: 'Planned', t: 'num' }, { k: 'forecast', l: 'Forecast', t: 'num' },
      { k: 'actual', l: 'Actual', t: 'num' }, { k: 'status', l: 'Status', o: O.revenueStatus },
      { l: 'Gap', c: (r) => (C.revenueGap(r) > 0 ? pill('p-bad', '−' + money(C.revenueGap(r))) : pill('p-ok', 'None')) },
    ],
    actions: [
      { k: 'title', l: 'Action' }, { k: 'type', l: 'Type', o: O.actionType }, { k: 'severity', l: 'Severity', o: O.severity },
      { k: 'urgency', l: 'Priority', o: O.urgency },
      { k: 'org', l: 'Owner organization', o: (r) => orgOptions(r.pid), lab: (o, r) => orgText(o, r.pid) }, { k: 'group', l: 'Responsible group', o: (r) => groupOptions(r.pid), blank: 'Not set' },
      { k: 'owner', l: 'Owner(s)' }, { k: 'ownerEmail', l: 'Owner email(s)' },
      { k: 'created', l: 'Opened', t: 'date' }, { k: 'due', l: 'Due', t: 'date' }, { k: 'status', l: 'Status', o: O.actionStatus }, { k: 'closed', l: 'Closed on', t: 'date' },
      { k: 'share', l: 'Customer view', o: O.share },
      { l: '', c: (a) => (actLate(a) ? pill('p-bad', `${daysBetween(a.due, today)}d late`)
        : C.isOpenAction(a) && a.due === today ? pill('p-amb', 'Due today') : '') },
    ],
    risks: [
      { k: 'title', l: 'Risk' }, { k: 'area', l: 'Impact area', o: O.riskArea, multi: true }, { k: 'prob', l: 'Probability', o: O.level },
      { k: 'impact', l: 'Impact', o: O.level }, { k: 'mitigation', l: 'Mitigation' }, { k: 'owner', l: 'Owner' },
      { k: 'status', l: 'Status', o: O.riskStatus }, { k: 'created', l: 'Created', t: 'date' }, { k: 'closed', l: 'Closed on', t: 'date' }, { k: 'share', l: 'Customer view', o: O.share },
    ],
    contacts: [
      { k: 'name', l: 'Name' }, { k: 'designation', l: 'Designation' }, { k: 'email', l: 'Email', t: 'email' },
      { k: 'phone', l: 'Contact number', t: 'tel' }, { k: 'tz', l: 'Time zone', list: 'tzlist' },
      { k: 'report', l: 'Customer report email', o: O.report },
      { l: 'Local time now', c: (r) => esc(localTime(r.tz)) },
    ],
    delays: [
      { k: 'kind', l: 'Area', o: O.delayArea }, { k: 'item', l: 'What slipped' }, { k: 'from', l: 'Original forecast', t: 'date' },
      { k: 'to', l: 'Current forecast', t: 'date' },
      { l: 'Delay', c: (d) => (C.isDate(d.from) && C.isDate(d.to) ? pill(C.delayDays(d) > 0 ? 'p-bad' : 'p-ok', `${daysBetween(d.from, d.to)} days`) : '') },
      { l: 'Quarter', c: (d) => delayQuarter(d) },
      { k: 'reason', l: 'Root cause', o: O.delayReason }, { k: 'detail', l: 'Detail' }, { k: 'revAmt', l: 'Revenue affected', t: 'num' }, { k: 'billAmt', l: 'Billing affected', t: 'num' },
      { k: 'owner', l: 'Owner' }, { k: 'recovery', l: 'Recovery action' }, { k: 'logged', l: 'Logged', t: 'date' },
      { k: 'share', l: 'Customer view', o: O.share },
    ],
  };
  SCHEMA.activities = [
    { k: 'title', l: 'Activity' }, { k: 'system', l: 'Environment', o: (r) => systemOptions(r.pid, r.system) }, { k: 'component', l: 'Component', list: 'complist' }, { k: 'type', l: 'Type', o: O.activityType },
    { k: 'owner', l: 'Owner' }, { k: 'start', l: 'Start', t: 'date' }, { k: 'end', l: 'End', t: 'date' }, { k: 'status', l: 'Status', o: O.activityStatus },
    { k: 'notes', l: 'Notes' }, { k: 'share', l: 'Customer view', o: O.share },
  ];
  SCHEMA.upgrades = [
    { k: 'component', l: 'Component', list: 'complist' }, { k: 'system', l: 'Environment', o: (r) => systemOptions(r.pid, r.system) },
    { k: 'fromVer', l: 'From version' }, { k: 'version', l: 'Version' }, { k: 'date', l: 'Upgraded on', t: 'date' }, { k: 'by', l: 'By' }, { k: 'notes', l: 'Notes' },
  ];
  SCHEMA.handover = [
    { k: 'item', l: 'Checklist item' }, { k: 'status', l: 'Status', o: O.handoverStatus }, { k: 'owner', l: 'Owner' }, { k: 'due', l: 'Due', t: 'date' }, { k: 'completed', l: 'Date closed', t: 'date' }, { k: 'notes', l: 'Comments' },
    { k: 'links', l: 'Links to artifacts', nofilter: true },
  ];
  /** Systems (Lab, Production…) are defined per project, under Details & setup. */
  const sysNames = (pid) => ((proj(pid) || {}).systems || []).map((x) => x.name);
  const sysType = (pid, name) => { const x = ((proj(pid) || {}).systems || []).find((s) => s.name === name); return x ? x.type : ''; };
  const sysLabel = (pid, name) => { const ty = sysType(pid, name); return name ? name + (ty && ty !== name ? ` (${ty})` : '') : ''; };
  const systemOptions = (pid, cur) => { const l = sysNames(pid); if (cur && !l.includes(cur)) l.unshift(cur); return l.length ? l : ['']; };
  /** Components named in this project's upgrades and activities, offered while typing. */
  /* Component suggestions. In customer view only the shared activities on screen count: upgrades and internal activities stay off the shared screen. */
  const compList = (pid) => `<datalist id="complist">${[...new Set((cust ? S.activities.filter((a) => visible('activities', a)) : S.upgrades.concat(S.activities)).filter((u) => u.pid === pid && u.component).map((u) => u.component))].sort().map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`;
  const actLateOps = (a) => (a.status === 'Planned' || a.status === 'In progress' || a.status === 'On hold') && C.isDate(a.end) && a.end < today;
  const hoOpen = (h) => h.status !== 'Complete';
  const hoLate = (h) => hoOpen(h) && C.isDate(h.due) && h.due < today;
  /** Owner organization: the internal organization or the project's customer. */
  const orgOptions = (pid) => { const c = (proj(pid) || {}).customer; return [orgName(), c, c ? C.BOTH : ''].filter((x, i, a) => x && a.indexOf(x) === i); };
  /** Display text of an owner organization; "Both" names the two organizations. */
  const orgText = (v, pid) => (v === C.BOTH ? `${orgName()} and ${(proj(pid) || {}).customer || 'customer'}` : String(v == null ? '' : v));
  /** Responsible groups are defined per project, under Details & setup. */
  const groupOptions = (pid) => [''].concat((proj(pid) || {}).groups || []);
  const optsOf = (c, r) => (typeof c.o === 'function' ? c.o(r) : c.o);
  const optTag = (o, v, c, r) => `<option value="${esc(o)}"${o === v ? ' selected' : ''}>${o === '' ? esc(c.blank || '–') : esc(c.lab && r ? c.lab(o, r) : o)}</option>`;
  /** Columns that never show in customer view. */
  const CUST_HIDDEN = new Set(['share', 'revAmt', 'billAmt']);

  const BLANK = {
    billing: () => ({ name: 'New billing milestone', task: '', event: '', notes: '', amount: 0, planned: t(30), forecast: t(30), actual: '', status: 'Not started', rag: 'Green', owner: '', ownerEmail: '' }),
    revenue: () => ({ period: C.monthFromNow(0), planned: 0, forecast: 0, actual: '', status: 'On track' }),
    actions: () => ({ title: 'New action', type: 'Action', severity: 'Medium', urgency: 'Medium', created: today, org: orgName(), group: '', owner: '', ownerEmail: '', side: 'Internal', due: t(7), status: 'New', share: 'Internal only', subs: [] }),
    risks: () => ({ title: 'New risk', area: 'Billing', prob: 'Medium', impact: 'Medium', mitigation: '', owner: '', status: 'Open', created: today, closed: '', share: 'Internal only', subs: [] }),
    milestones: () => ({ phase: '', name: 'New milestone', planned: t(30), forecast: t(30), actual: '', status: 'Not started', owner: '', ownerEmail: '' }),
    contacts: () => ({ name: '', designation: '', email: '', phone: '', tz: '', report: 'Not included' }),
    delays: () => ({ kind: 'Milestone', item: '', from: '', to: today, reason: 'Not set', detail: '', revAmt: 0, billAmt: 0, owner: '', recovery: '', logged: today, share: 'Internal only',
      history: [{ at: stamp(), what: 'Delay added', note: 'Logged today. Enter the original forecast to calculate the delay.', by: byName() }] }),
  };
  BLANK.activities = () => ({ title: 'New activity', system: '', component: '', type: 'Configuration', owner: '', start: today, end: t(7), status: 'Planned', notes: '', share: 'Internal only' });
  BLANK.upgrades = () => ({ component: '', system: '', fromVer: '', version: '', date: today, by: byName(), notes: '' });
  BLANK.handover = () => ({ item: 'New checklist item', status: 'Not started', owner: '', due: t(7), completed: '', notes: '', links: '' });
  const ADD_LABEL = { billing: 'billing milestone', revenue: 'month', actions: 'action', risks: 'risk', milestones: 'milestone', delays: 'delay', contacts: 'stakeholder',
    activities: 'activity', upgrades: 'upgrade', handover: 'checklist item' };
  /** Current time in a contact's time zone, e.g. "Tue 9:05 AM". */
  function localTime(tz) {
    if (!tz) return '–';
    try { return new Date().toLocaleString('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return 'Unknown time zone'; }
  }
  let tzOptions = null;
  const tzList = () => {
    if (!tzOptions) {
      let zones = [];
      try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) { zones = ['America/Toronto', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney']; }
      tzOptions = `<datalist id="tzlist">${zones.map((z) => `<option value="${esc(z)}">`).join('')}</datalist>`;
    }
    return tzOptions;
  };

  function inputCell(e, r, c) {
    const a = `id="g-${esc(e)}-${esc(r.id)}-${esc(c.k)}" data-e="${esc(e)}" data-id="${esc(r.id)}" data-k="${esc(c.k)}" aria-label="${esc(c.l)}"`;
    const v = r[c.k] == null ? '' : r[c.k];
    if (c.o && !c.multi) {
      const o0 = optsOf(c, r), opts = o0.includes(v) ? o0 : (o0.includes('') ? ['', v, ...o0.filter((x) => x !== '')] : [v, ...o0]);
      if (ST_KEYS.has(c.k)) return `<select ${a} class="st st-${stColor(v)}">${opts.map((o) => optTag(o, v, c, r)).join('')}</select>`;
      return `<select ${a}>${opts.map((o) => optTag(o, v, c, r)).join('')}</select>`;
    }
    if (c.t === 'num') return `<input ${a} type="text" inputmode="decimal" class="money" value="${v === '' ? '' : esc(money(v))}">`;
    if (c.k === 'links') return `<textarea ${a} rows="2">${esc(v)}</textarea>`;
    return `<input ${a} type="${c.t || 'text'}" value="${esc(v)}"${c.list ? ` list="${c.list}"` : ''}>`;
  }

  function readOnlyCell(r, c) {
    const v = r[c.k];
    if (v === '' || v == null) return '–';
    if (c.t === 'num') return esc(money(v));
    if (c.t === 'date') return esc(fmtDate(v));
    if (c.o && ST_KEYS.has(c.k)) return pill('st-' + stColor(v), v);
    return esc(v);
  }

  const openHistory = new Set();   // delay ids whose history is expanded (this browser only)
  const resetOpen = new Set();     // delay ids showing the reset-forecast form
  const fmtAt = (a) => { a = String(a || ''); return /^\d{4}-\d\d-\d\dT/.test(a) ? when(a) : C.isDate(a.slice(0, 10)) ? fmtDate(a.slice(0, 10)) + (a.length > 10 ? ',' + a.slice(10) : '') : a; };

  /* ---------- comments, change history and reopening ----------
   * Action items, risks, milestones, billing, activities, handover items and delays keep a history: every field change
   * and every comment, each stamped with the date and time and who made it. A closed item can be reopened with a
   * comment, which is recorded too. History and comments are internal: never shown in customer view. */
  const HIST_COLLS = new Set(['actions', 'risks', 'milestones', 'billing', 'activities', 'handover', 'delays']);
  /** Whether an item counts as closed, per register. */
  const CLOSED = {
    actions: (r) => !C.isOpenAction(r), risks: (r) => r.status === 'Closed', milestones: (r) => !C.isOpenMilestone(r), billing: (r) => !C.isOpenBilling(r),
    activities: (r) => r.status === 'Done' || r.status === 'Cancelled', handover: (r) => r.status === 'Done' || r.status === 'Complete' || r.status === 'Not applicable',
  };
  const isClosedRow = (e, r) => !!(CLOSED[e] && CLOSED[e](r));
  /** Statuses a closed item can go back to, the first one suggested. */
  const REOPEN_TO = { actions: ['Work in progress', 'New', 'On hold'], risks: ['Open', 'Mitigating'], milestones: ['In progress', 'Not started', 'Delayed'],
    billing: ['Not started', 'Ready to bill', 'At risk'], activities: ['In progress', 'Planned', 'On hold'], handover: ['In progress', 'Not started'] };
  const reopenDraft = {};   // 'coll|id' -> { status, note }
  const cmDraft = {};       // 'coll|id' -> comment typed but not added yet
  const addHist = (r, h) => { historyOf(r).push(Object.assign({ at: new Date().toISOString(), by: byName() }, h)); };
  /** Comments and change history of an item, newest first, with a box to add a comment and, when closed, to reopen it. */
  function histBlock(e, r) {
    const key = e + '|' + r.id, h = historyOf(r);
    const ro = e === 'billing' && linkedColl(proj(r.pid), 'billing');
    let reopen = '';
    if (isClosedRow(e, r) && !ro) {
      const dr = reopenDraft[key] || { status: REOPEN_TO[e][0], note: '' };
      reopen = `<div class="reopen" id="reopen"><label for="ro-st">Reopen this ${esc(ADD_LABEL[e])}</label><div class="reset"><select id="ro-st" data-rokey="${esc(key)}">${REOPEN_TO[e].map((s) => `<option${s === dr.status ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>`
        + `<textarea id="ro-note" data-rokey="${esc(key)}" rows="2" placeholder="Why it is being reopened (required)" aria-label="Reason for reopening">${esc(dr.note || '')}</textarea><button class="pri" data-reopen="${esc(key)}">Reopen</button></div><p id="ro-msg" class="cs err" role="alert"></p></div>`;
    }
    const items = h.slice().reverse().map((x) => {
      const isC = x.what === 'Comment';
      return `<li class="${isC ? 'hc' : x.what === 'Reopened' ? 'hr' : ''}"><span class="cs-i nw">${esc(fmtAt(x.at))}${x.by ? ' · ' + esc(x.by) : ''}</span> `
        + (isC ? `<div class="cmt">${esc(x.note || '')}</div>` : `<span>${esc(x.what || '')}</span>${x.from !== undefined || x.to !== undefined ? ` ${esc(histVal(x.from))} → ${esc(histVal(x.to))}` : ''}${x.note ? `<div class="cmt">${esc(x.note)}</div>` : ''}`) + '</li>';
    }).join('');
    const nC = h.filter((x) => x.what === 'Comment').length;
    return reopen + `<div class="df full"><label for="cm-new">Comments and history <span class="cs-i">· ${plural(nC, 'comment')}, ${plural(h.length - nC, 'change')}</span></label>`
      + `<div class="cmadd"><textarea id="cm-new" rows="2" data-cmkey="${esc(key)}" placeholder="Add a comment: an update, a decision, a next step">${esc(cmDraft[key] || '')}</textarea><button data-cmadd="${esc(key)}">Add comment</button></div>`
      + `<ul class="hlist hcm">${items || '<li class="cs-i">No comments or changes yet.</li>'}</ul><span class="cs">Internal: comments and history never show in customer view.</span></div>`;
  }
  /** Set the closed date when an item closes and clear it when it opens again. */
  function syncClosed(e, r, wasClosed) {
    if (!CLOSED[e] || !('closed' in r || e === 'actions' || e === 'risks')) return;
    const now = isClosedRow(e, r);
    if (now && !wasClosed && !r.closed) r.closed = today;
    if (!now && wasClosed) r.closed = '';
  }
  function reopenItem(key) {
    const [e, id] = key.split('|'), r = (S[e] || []).find((x) => x.id === Number(id));
    if (!r || !visible(e, r) || !isClosedRow(e, r)) return;
    const st = (document.getElementById('ro-st') || {}).value || REOPEN_TO[e][0];
    const note = ((document.getElementById('ro-note') || {}).value || '').trim();
    if (note.length < 3) { const m = document.getElementById('ro-msg'); if (m) m.textContent = 'Add a comment that says why it is being reopened.'; const t = document.getElementById('ro-note'); if (t) t.focus(); return; }
    if (!REOPEN_TO[e].includes(st)) return;
    const from = r.status;
    r.status = st;
    if ((e === 'milestones' || e === 'billing') && r.actual) { addHist(r, { what: (e === 'billing' ? 'Invoiced on' : 'Actual') + ' cleared', from: r.actual, to: '' }); r.actual = ''; }
    if (e === 'handover') r.completed = '';
    if ('closed' in r || e === 'actions' || e === 'risks') r.closed = '';
    addHist(r, { what: 'Reopened', from, to: st, note });
    delete reopenDraft[key];
    save();
    audit('Reopened', `${ADD_LABEL[e]} “${rowLabel(e, r)}”: ${from} → ${st}. ${note}`, r.pid);
    pendingToast = `Reopened: ${rowLabel(e, r)} is ${st} again.`;
    rerender();
  }
  function addComment(key) {
    const [e, id] = key.split('|'), r = (S[e] || []).find((x) => x.id === Number(id));
    if (!r || !visible(e, r) || cust) return;
    const t = document.getElementById('cm-new'), c = C.newComment(t ? t.value : cmDraft[key], byName());
    if (!c) { if (t) t.focus(); return; }
    historyOf(r).push({ at: c.at, what: 'Comment', note: c.text, by: c.by });
    delete cmDraft[key];
    save();
    audit('Comment added', `${ADD_LABEL[e]} “${rowLabel(e, r)}”: ${c.text.length > 200 ? c.text.slice(0, 200) + '…' : c.text}`, r.pid);
    rerender();
    const t2 = document.getElementById('cm-new'); if (t2) t2.focus();
  }
  const histVal = (v) => (C.isDate(v) ? fmtDate(v) : v === '' || v == null ? '–' : typeof v === 'number' ? String(v) : v);

  /* Tables show formatted, wrapping text. Status stays editable in the row (and Reset forecast on delays);
   * everything else is edited in the side drawer, opened by clicking a row, Edit, or + Add. */
  const fd = (v) => (C.isDate(v) ? esc(fmtDate(v)) : '–');
  const fm = (v) => (v === '' || v == null ? '–' : esc(money(v)));
  const tx = (v) => (v === '' || v == null ? '–' : esc(v));
  const cs = (h) => (h ? `<div class="cs">${h}</div>` : '');
  const stPill = (v) => (v ? pill('st-' + stColor(v), v) : '–');
  const kv = (l, v) => `<div class="kv"><span>${esc(l)}</span>${stPill(v)}</div>`;
  const fmtMonth = (m) => { const d = C.isDate(m + '-01') ? new Date(m + '-01T00:00:00') : null; return d ? d.toLocaleString('en-US', { month: 'short', year: 'numeric' }) : tx(m); };
  const ownerCell = (r) => person(r.owner, r.ownerEmail);
  /** Item title in regular weight; extra detail (type, area) goes in the tooltip, not a second line. */
  const tt = (v, tip) => `<span class="tt"${tip ? ` title="${esc(tip)}"` : ''}>${tx(v)}</span>`;
  /** A person's name; the email shows on hover and in the edit drawer. */
  const person = (n, email) => (n ? `<span${email ? ` title="${esc(email)}"` : ''}>${esc(n)}</span>` : '<span class="cs-i">Unassigned</span>');
  /** Quiet chip for the owner organization: internal vs customer. */
  const orgChip = (o, pid) => (o === C.BOTH ? `<span class="oc">${esc(orgName())}</span> <span class="oc ext">${esc((proj(pid) || {}).customer || 'Customer')}</span>`
    : o ? `<span class="oc${lc(o).trim() === lc(orgName()).trim() ? '' : ' ext'}">${esc(o)}</span>` : '–');
  /** One compact badge: only Critical/High severity and High/Critical urgency are called out. */
  const prio = (r) => [r.severity === 'Critical' ? pill('p-bad', 'Critical') : r.severity === 'High' ? pill('p-amb', 'High') : '',
    r.urgency === 'High' ? pill('p-mut', 'High priority') : ''].filter(Boolean).join(' ') || '<span class="cs-i">–</span>';
  const lvl = (v) => (v === 'High' ? pill('p-bad', 'High') : v === 'Medium' ? pill('p-amb', 'Med') : v ? pill('p-mut', v) : '–');
  /** Rows in progress get a soft warm tint. */
  const progRow = (r) => /^(Work in progress|In progress|At risk|Mitigating)$/.test(String(r.status || ''));
  const calcCol = (e, l) => SCHEMA[e].find((c) => c.l === l && c.c).c;
  const VIEW = {
    milestones: [
      { l: 'Milestone', cls: 'wide', h: (r) => tt(r.name) }, { l: 'Status', st: 1 }, { l: 'Owner', h: ownerCell },
      { l: 'Planned', h: (r) => fd(r.planned) }, { l: 'Forecast', h: (r) => fd(r.forecast) }, { l: 'Actual', h: (r) => fd(r.actual) },
      { l: 'Variance', h: (r) => calcCol('milestones', 'Variance')(r) },
    ],
    billing: [
      { l: 'Milestone', cls: 'wide', h: (r) => tt(r.name, r.notes) + ((r.task || r.event) && r.name !== C.billingName({ task: r.task, event: r.event }) ? cs(esc(C.billingName({ task: r.task, event: r.event }))) : '') }, { l: 'Amount', n: 1, h: (r) => fm(r.amount) },
      { l: 'Plan / forecast date', cls: 'nw', h: (r) => {
        const f = C.isDate(r.forecast) ? r.forecast : r.planned;
        if (!C.isDate(f)) return '–';
        return esc(C.fmtDateFull(f)) + (C.isDate(r.planned) && C.isDate(r.forecast) && r.planned !== r.forecast ? cs('Plan ' + esc(C.fmtDateFull(r.planned))) : '');
      } }, { l: 'Invoiced on', cls: 'nw', h: (r) => (C.isDate(r.actual) ? esc(C.fmtDateFull(r.actual)) : '–') },
      { l: 'Billing owner', h: ownerCell }, { l: 'Status', st: 1 }, { l: 'RAG', h: (r) => pill(healthClass(r.rag), r.rag || 'Green') }, { l: 'Slip', h: (r) => calcCol('billing', 'Slip')(r) },
    ],
    revenue: [
      { l: 'Month', h: (r) => `<span class="tt">${fmtMonth(r.period)}</span>` }, { l: 'Planned', n: 1, h: (r) => fm(r.planned) }, { l: 'Forecast', n: 1, h: (r) => fm(r.forecast) },
      { l: 'Actual', n: 1, h: (r) => fm(r.actual) },
      { l: 'YTD', n: 1, h: (r) => { const t = revTD(r.pid).get(r.period); return t && t.ytd != null ? esc(money(t.ytd)) : '–'; } },
      { l: 'ITD', n: 1, h: (r) => { const t = revTD(r.pid).get(r.period); return t && t.itd != null ? esc(money(t.itd)) : '–'; } },
      { l: 'Status', st: 1 }, { l: 'Gap', h: (r) => calcCol('revenue', 'Gap')(r) },
    ],
    actions: [
      { l: 'Action', cls: 'wide', h: (r) => tt(r.title, r.type) + shareTag(r) + subBadge(r) },
      { l: 'Status', st: 1 },
      { l: 'Owner(s)', h: (r) => person(C.ownerList(r.owner).join(', '), r.ownerEmail) },
      { l: 'Owner organization', h: (r) => orgChip(r.org, r.pid) },
      { l: 'Responsible group', ed: 'group' },
      { l: 'Opened', cls: 'nw', h: (r) => fd(r.created) + (r.closed && !C.isOpenAction(r) ? cs('Closed ' + fd(r.closed)) : '') + lastCm(r) },
      { l: 'Due', cls: 'nw', h: (r) => fd(r.due) + (actLate(r) ? ' ' + pill('p-bad', daysBetween(r.due, today) + 'd late') : C.isOpenAction(r) && r.due === today ? ' ' + pill('p-amb', 'Due today') : '') },
      { l: 'Severity / priority', cls: 'nw', h: prio },
    ],
    risks: [
      { l: 'Risk', cls: 'wide', h: (r) => tt(r.title, r.area ? r.area + ' impact' : '') + shareTag(r) + subBadge(r) + lastCm(r) },
      { l: 'Status', st: 1 }, { l: 'Owner', h: (r) => tx(r.owner) },
      { l: 'Prob. / impact', h: (r) => `<span class="pi">${lvl(r.prob)}<span class="cs-i">/</span>${lvl(r.impact)}</span>` },
      { l: 'Created / closed', cls: 'nw', h: (r) => fd(r.created) + (r.closed ? cs('Closed ' + fd(r.closed)) : '') },
      { l: 'Mitigation', cls: 'wide', h: (r) => tx(r.mitigation) },
    ],
    activities: [
      { l: 'Activity', cls: 'wide', h: (r) => tt(r.title, r.notes) + shareTag(r) }, { l: 'Status', st: 1 }, { l: 'Component', h: (r) => (r.component ? esc(r.component) : '<span class="cs-i">–</span>') }, { l: 'Type', h: (r) => tx(r.type) },
      { l: 'Owner', h: (r) => person(r.owner) }, { l: 'Start', cls: 'nw', h: (r) => fd(r.start) },
      { l: 'End', cls: 'nw', h: (r) => fd(r.end) + (actLateOps(r) ? ' ' + pill('p-bad', daysBetween(r.end, today) + 'd late') : '') },
    ],
    handover: [
      { l: 'Checklist item', cls: 'wide', h: (r) => tt(r.item, r.notes) }, { l: 'Status', st: 1 }, { l: 'Owner', h: (r) => person(r.owner) },
      { l: 'Due', cls: 'nw', h: (r) => fd(r.due) + (hoLate(r) ? ' ' + pill('p-bad', daysBetween(r.due, today) + 'd late') : '') },
      { l: 'Date closed', cls: 'nw', h: (r) => (r.completed ? fd(r.completed) : '–') },
      { l: 'Comments', h: (r) => (r.notes ? `<span class="cs-i">${esc(r.notes)}</span>` : '') + lastCm(r) },
      { l: 'Links', h: (r) => artifactLinks(r.links) },
    ],
    contacts: [
      { l: 'Name', cls: 'mid', h: (r) => tt(r.name) + cs(esc(r.designation || '')) },
      { l: 'Email', h: (r) => { const e = C.emailOrBlank(r.email); return e ? `<span class="nw"><a href="mailto:${esc(encodeURIComponent(e).replace(/%40/g, '@'))}">${esc(e)}</a> ${cpy(e)}</span>` : tx(r.email); } },
      { l: 'Contact number', h: (r) => tx(r.phone) }, { l: 'Time zone', h: (r) => tx(r.tz) }, { l: 'Local time now', h: (r) => esc(localTime(r.tz)) },
      { l: 'Report email', h: (r) => (r.report === 'To' || r.report === 'CC' ? pill(r.report === 'To' ? 'p-ok' : 'p-mut', r.report) : '<span class="cs-i">Not included</span>') },
    ],
  };
  /* ---------- collapsible groups ----------
   * Tables are split into groups with a header row: the group name, how many items, how many are done and how many
   * are late. Clicking the header folds the group away (remembered in this browser). */
  const folded = new Set((() => { try { return JSON.parse(localStorage.getItem('dd-folded') || '[]'); } catch (e) { return []; } })());
  const saveFolded = () => { try { localStorage.setItem('dd-folded', JSON.stringify([...folded].slice(-300))); } catch (e) { /* storage blocked */ } };
  /** How each table is grouped: group name for a row, order of groups, and what counts as done and late. */
  const GROUPING = {
    milestones: { of: (r) => r.phase || 'No phase', done: (r) => !C.isOpenMilestone(r), late: (r) => msSlip(r) > 0 || msLate(r), lateWord: 'late', unit: 'milestone' },
    actions: { of: (r) => r.group || 'No group', order: (pid) => ((proj(pid) || {}).groups || []).concat('No group'), done: (r) => !C.isOpenAction(r), late: actLate, unit: 'action' },
    risks: { of: (r) => r.status || 'Open', order: () => O.riskStatus, late: (r) => r.status !== 'Closed' && r.impact === 'High', lateWord: 'high impact', unit: 'risk' },
    billing: { of: (r) => (C.isOpenBilling(r) ? 'To bill' : 'Invoiced and paid'), order: () => ['To bill', 'Invoiced and paid'], late: (r) => billSlip(r) > 0 || billLate(r), lateWord: 'slipped', unit: 'milestone' },
    delays: { of: (r) => r.kind || 'Other', order: () => O.delayArea, unit: 'delay' },
    activities: { of: (r) => r.system || 'No environment', label: (n, pid) => sysType(pid, n), order: (pid) => sysNames(pid).concat('No environment'), done: (r) => r.status === 'Done' || r.status === 'Cancelled', late: actLateOps, unit: 'activity' },
  };
  /** Group rows and render them with header rows. rowHtml(r) returns one or more <tr>. */
  function grouped(coll, pid, rows, rowHtml, span) {
    const g = GROUPING[coll];
    if (!g || !rows.length) return rows.map(rowHtml).join('');
    const names = [];
    for (const r of rows) { const n = g.of(r); if (!names.includes(n)) names.push(n); }
    if (g.order) { const ord = g.order(pid), at = (n) => (ord.indexOf(n) < 0 ? 999 : ord.indexOf(n)); names.sort((a, b) => at(a) - at(b)); }
    if (names.length < 2 && /^No /.test(names[0])) return rows.map(rowHtml).join('');
    return names.map((n) => {
      const rs = rows.filter((r) => g.of(r) === n), key = `${coll}|${pid}|${n}`, open = !folded.has(key);
      const done = g.done ? rs.filter(g.done).length : null, late = g.late ? rs.filter(g.late).length : 0;
      const count = done == null ? plural(rs.length, g.unit) : `${done} of ${rs.length} done`;
      return `<tr class="gh"><td colspan="${span}"><button class="ghb" data-fold="${esc(key)}" aria-expanded="${open}"><i class="chev" aria-hidden="true"></i>${esc(n)}${g.label && g.label(n, pid) && g.label(n, pid) !== n ? ` <span class="gtype">${esc(g.label(n, pid))}</span>` : ''} <span class="ghn">${count}</span>${late ? pill('p-bad', late + ' ' + (g.lateWord || 'overdue')) : ''}</button></td></tr>`
        + (open ? rs.map(rowHtml).join('') : '');
    }).join('');
  }

  /** Small copy button for an email address (or a list of them). */
  const ICON_COPY = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>';
  const cpy = (v, what) => { const e = String(v == null ? '' : v).trim(); return e ? `<button type="button" class="cpy" data-copy="${esc(e)}" title="Copy ${esc(what || 'email')}" aria-label="Copy ${esc(what || 'email')} ${esc(e)}">${ICON_COPY}</button>` : ''; };
  /** Copy button that copies whatever is typed in a field. */
  const cpyFrom = (id, what) => `<button type="button" class="cpy" data-copyfrom="${esc(id)}" title="Copy ${esc(what || 'email')}" aria-label="Copy ${esc(what || 'email')}">${ICON_COPY}</button>`;
  /** Fields that hold email addresses. */
  const EMAIL_KEYS = new Set(['email', 'ownerEmail', 'pmEmail', 'dmEmail', 'rvpEmail', 'stake', 'invTo', 'invCc']);

  /** A small note of the latest comment, with the comment on hover. Internal only. */
  const lastCm = (r) => { if (cust) return ''; const c = (r.history || []).filter((x) => x.what === 'Comment').pop(); return c ? ` <span class="cmn" title="${esc('Latest: ' + fmtAt(c.at) + (c.by ? ' · ' + c.by : '') + ': ' + c.note)}">${plural((r.history || []).filter((x) => x.what === 'Comment').length, 'comment')}</span>` : ''; };

  /** Outside customer view, a small tag marks rows the customer can see. */
  const shareTag = (r) => (!cust && C.isShared(r) ? ' <span class="shtag" title="Shown in customer view">Shared</span>' : '');
  const editBtn = (e, r) => `<button class="x edb" data-edit="${esc(e)}" data-id="${esc(r.id)}" aria-label="Edit ${esc(rowLabel(e, r))}" title="Edit">✎</button>`;

  /** Delay tracker: logged date and current forecast are set by the tool; the delay is calculated. */
  function delayTable(pid) {
    const rows = S.delays.filter((d) => d.pid === pid && shownRow('delays', d));
    const span = cust ? 9 : 10;
    const body = grouped('delays', pid, rows, (d) => {
      const id = esc(d.id), h = historyOf(d);
      const n = C.isDate(d.from) && C.isDate(d.to) ? daysBetween(d.from, d.to) : NaN;
      const delay = isFinite(n) ? pill(n > 0 ? 'p-bad' : 'p-ok', `${n} day${Math.abs(n) === 1 ? '' : 's'}`) : '<span class="cs">Enter the original forecast</span>';
      const inDrawer = drawer && drawer.e === 'delays' && drawer.id === d.id;
      const revs = revisions(d), prevRevs = revs.filter((x) => x.date !== d.to);
      const revNote = prevRevs.length ? `<div class="cs" title="${esc(revs.map((x) => fmtDate(x.date) + (x.at ? ' (set ' + fmtAt(x.at) + ')' : '')).join(' → '))}">Revised ${plural(revs.length, 'time')}: ${esc(revs.map((x) => fmtDate(x.date)).join(' → '))}</div>` : '';
      const oc = origChanges(d), ocLast = oc[oc.length - 1];
      const origNote = !cust && ocLast ? `<div class="cs" title="${esc(oc.map((h) => fmtAt(h.at) + ': ' + histVal(h.from) + ' → ' + histVal(h.to) + (h.note ? ' (' + h.note + ')' : '')).join('\n'))}">Original reset ${plural(oc.length, 'time')}, last ${esc(fmtAt(ocLast.at))}${ocLast.by ? ' by ' + esc(ocLast.by) : ''}</div>` : '';
      const fc = resetOpen.has(d.id) && !inDrawer ? resetForm(d) : `${fd(d.to)}${revNote}<div><button class="tl" data-rsopen="${id}">Reset forecast</button>${!cust && C.isDate(d.to) && d.to !== d.from ? `<button class="tl" data-rsetorig="${id}" title="Make the current forecast the new original; the delay starts again from zero">Set as original</button>` : ''}</div>`;
      const fo = resetOrig.has(d.id) && !inDrawer ? origForm(d) : `${fd(d.from)}${origNote}${cust ? '' : `<div><button class="tl" data-ropen="${id}">Reset original</button></div>`}`;
      const hist = !cust && openHistory.has(d.id) ? `<tr class="hist"><td colspan="${span}">${histList(d)}</td></tr>` : '';
      return `<tr class="click" data-edit="delays" data-id="${id}">${selCell('delays', d)}<td data-l="What slipped" class="wide">${tt(d.item, d.kind)}${shareTag(d)}</td>`
        + `<td data-l="Original forecast">${fo}</td><td data-l="Current forecast">${fc}</td><td data-l="Delay">${delay}${cs('Logged ' + fd(d.logged))}</td>`
        + `<td data-l="Root cause" class="mid">${!d.reason || d.reason === 'Not set' ? pill('p-amb', 'Not set') : esc(d.reason)}${cs(esc(d.detail || ''))}</td>`
        + `<td data-l="Quarter" class="nw">${delayQuarter(d)}</td>`
        + (cust ? '' : `<td data-l="Revenue / billing" class="n">${d.revAmt ? '<div>' + fm(d.revAmt) + cs('revenue') + '</div>' : ''}${d.billAmt ? '<div>' + fm(d.billAmt) + cs('billing') + '</div>' : ''}${!d.revAmt && !d.billAmt ? '–' : ''}</td>`)
        + `<td data-l="Owner / recovery" class="mid">${tx(d.owner)}${cs(d.recovery ? 'Recovery: ' + esc(d.recovery) : '')}</td>`
        + `<td data-l=""><div class="up">${cust ? '' : `<button class="tl" data-hist="${id}" aria-expanded="${openHistory.has(d.id)}">${openHistory.has(d.id) ? 'Hide history' : 'History'} (${h.length})</button>`}${hideBtn('delays', d)}${editBtn('delays', d)}</div></td></tr>${hist}`;
    }, span) || `<tr><td class="empty" colspan="${span}">${S.delays.some((d) => d.pid === pid && visible('delays', d)) ? 'No delays match these filters.' : 'Nothing yet.'}</td></tr>`;
    const head = selHead('delays', rows) + ['What slipped', 'Original forecast', 'Current forecast', 'Delay', 'Root cause', 'Quarter'].concat(cust ? [] : ['Revenue / billing'], ['Owner / recovery'])
      .map((l) => `<th${l === 'Revenue / billing' ? ' class="n"' : ''}>${l}</th>`).join('') + '<th><span class="vh">Actions</span></th>';
    return `<div class="scroll"><table class="stack ed sel"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
      + `<p><button data-add="delays" data-pid="${esc(pid)}">+ Add ${cust ? 'shared ' : ''}delay</button></p>`;
  }
  const resetOrig = new Set();    // delay ids showing the reset-original form
  function origForm(d) {
    const id = esc(d.id);
    const revs = revisions(d).filter((x) => x.date !== d.from);
    const pickRev = revs.length ? `<select id="ro-rev-${id}" data-rorev="${id}" aria-label="Use a revised forecast as the original"><option value="">Use a revised forecast…</option>${revs.map((x) => `<option value="${esc(x.date)}">${esc(fmtDate(x.date))}${x.at ? ' (set ' + esc(fmtAt(x.at)) + ')' : ''}</option>`).join('')}</select>` : '';
    return `<div class="reset"><input type="date" id="ro-date-${id}" aria-label="New original forecast" value="${esc(d.from || today)}">${pickRev}<input id="ro-note-${id}" aria-label="Reason for resetting the original" placeholder="Why (optional), e.g. re-baselined"><button class="pri" data-rosave="${id}">Save</button><button class="x" data-rocancel="${id}">Cancel</button></div>`;
  }
  /** Delay tracker filters per project: customer visibility and root cause. This browser only. */
  const delF = {};
  const delPass = (r) => { const f = delF[r.pid] || {}; return (!f.share || r.share === f.share) && (!f.reason || (r.reason || 'Not set') === f.reason); };
  function delayFilters(pid) {
    return colFilterBar('delays', pid);
  }
  function resetForm(d) {
    const id = esc(d.id);
    return `<div class="reset"><input type="date" id="rs-date-${id}" aria-label="New forecast" value="${esc(d.to || today)}"><input id="rs-note-${id}" aria-label="Reason for the change" placeholder="Why it moved (optional)">`
      + `<button class="pri" data-rssave="${id}">Save</button>${C.isDate(d.from) ? `<button data-rsorig="${id}">Back to original</button>` : ''}<button class="x" data-rscancel="${id}">Cancel</button></div>`;
  }
  function histList(d) {
    return `<ul class="hlist">${historyOf(d).slice().reverse().map((x) => `<li><span class="cs-i">${esc(fmtAt(x.at))}</span> <span>${esc(x.what || '')}</span>`
      + `${x.from !== undefined || x.to !== undefined ? ` ${esc(histVal(x.from))} → ${esc(histVal(x.to))}` : ''}${x.note ? ` <span class="cs-i">· ${esc(x.note)}</span>` : ''}${x.by ? ` <span class="cs-i">· by ${esc(x.by)}</span>` : ''}</li>`).join('') || '<li class="cs-i">No changes recorded.</li>'}</ul>`;
  }

  /* ---------- edit drawer ---------- */

  let drawer = null;   // { e: collection, id } of the row open in the side drawer
  let dialogBack = null; // CSS selector of the control that opened the current drawer/modal
  function rememberDialogBack() {
    if (!dialogBack) dialogBack = focusKey(document.activeElement);
  }
  function restoreDialogBack(fallbackSel) {
    const selKey = dialogBack || fallbackSel;
    dialogBack = null;
    if (!selKey) return;
    try {
      const el = document.querySelector(selKey);
      if (el) el.focus({ preventScroll: true });
    } catch (e) { /* invalid selector */ }
  }
  const DRAWER_TITLE = { billing: 'Billing milestone', revenue: 'Revenue month', actions: 'Action item', risks: 'Risk', milestones: 'Milestone', delays: 'Delay', contacts: 'Customer stakeholder',
    activities: 'Activity', upgrades: 'Upgrade', handover: 'Checklist item' };
  const LONG_K = new Set(['title', 'name', 'item', 'mitigation', 'detail', 'recovery', 'notes', 'links']);
  /** Links to handover artifacts (https only), shown by their file or page name. */
  function artifactLinks(v) {
    const l = String(v || '').split(/\s+/).map(C.safeUrl).filter(Boolean);
    return l.map((u) => { let n = u; try { const x = new URL(u); n = decodeURIComponent(x.pathname.split('/').filter(Boolean).pop() || x.hostname); } catch (e) { /* keep the link */ } return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="${esc(u)}" class="alink">${esc(n.length > 40 ? n.slice(0, 38) + '…' : n)}</a>`; }).join('<br>') || '–';
  }
  function drawerInput(e, r, c) {
    const a = `id="dr-${esc(c.k)}" data-e="${esc(e)}" data-id="${esc(r.id)}" data-k="${esc(c.k)}"`;
    const v = r[c.k] == null ? '' : r[c.k];
    if (c.multi) {
      // Several values can be ticked, e.g. a risk that hits revenue and schedule.
      const cur = String(v).split(MULTI_SEP).filter(Boolean), opts = optsOf(c, r).concat(cur.filter((x) => !optsOf(c, r).includes(x)));
      return `<div class="mchk" role="group" aria-labelledby="dr-${esc(c.k)}-l">${opts.map((o, i) => `<label class="fchip"><input type="checkbox"${i ? '' : ` id="dr-${esc(c.k)}"`} data-e="${esc(e)}" data-id="${esc(r.id)}" data-k="${esc(c.k)}" data-multi="1" value="${esc(o)}"${cur.includes(o) ? ' checked' : ''}>${esc(o)}</label>`).join('')}</div>`;
    }
    if (c.o) {
      const o0 = optsOf(c, r), opts = o0.includes(v) ? o0 : (o0.includes('') ? ['', v, ...o0.filter((x) => x !== '')] : [v, ...o0]);
      return `<select ${a}>${opts.map((o) => optTag(o, v, c, r)).join('')}</select>`;
    }
    if (c.t === 'num') return `<input ${a} type="text" inputmode="decimal" class="money" value="${v === '' ? '' : esc(money(v))}">`;
    if (LONG_K.has(c.k) && e !== 'contacts') return `<textarea ${a} rows="2">${esc(v)}</textarea>`;
    return `<input ${a} type="${c.t || 'text'}" value="${esc(v)}"${c.list ? ` list="${c.list}"` : ''}>`;
  }
  function drawerHtml() {
    if (!drawer) return '';
    const e = drawer.e, r = (S[e] || []).find((x) => x.id === drawer.id), p = r && proj(r.pid);
    if (!r || !p || !visible(e, r) || ((e === 'billing' || e === 'revenue') && linkedColl(p, e))) { drawer = null; return ''; }
    const cols = SCHEMA[e].filter((c) => c.k && !(e === 'delays' && (c.k === 'to' || c.k === 'logged')) && !(cust && CUST_HIDDEN.has(c.k))).map((c) => withLabel(e, c, r.pid));
    const hint = (c) => (c.k === 'group' && !(p.groups || []).length ? '<span class="cs">No groups yet. Add them under Details &amp; setup.</span>'
      : c.k === 'share' ? '<span class="cs">Shared rows show in customer view; internal ones never do.</span>' : '');
    const inp = (c) => (EMAIL_KEYS.has(c.k) ? `<div class="cpw">${drawerInput(e, r, c)}${cpyFrom('dr-' + c.k, c.l.toLowerCase())}</div>` : drawerInput(e, r, c));
    const fields = cols.map((c) => `<div class="df${(LONG_K.has(c.k) && e !== 'contacts') || c.multi ? ' full' : ''}"><label for="dr-${esc(c.k)}" id="dr-${esc(c.k)}-l">${esc(c.l)}${c.multi ? ' <span class="cs-i">(tick all that apply)</span>' : ''}</label>${inp(c)}${hint(c)}</div>`).join('');
    let extra = '';
    if (e === 'delays') {
      const n = C.isDate(r.from) && C.isDate(r.to) ? daysBetween(r.from, r.to) : NaN;
      extra = `<div class="df full"><label>Current forecast</label><div class="dval">${fd(r.to)} ${isFinite(n) ? pill(n > 0 ? 'p-bad' : 'p-ok', `${n} day${Math.abs(n) === 1 ? '' : 's'} delay`) : ''} <span class="cs-i">· logged ${fd(r.logged)}</span></div>`
        + (resetOpen.has(r.id) ? resetForm(r) : `<button class="tl" data-rsopen="${esc(r.id)}">Reset forecast</button>`) + '</div>'
        + `<div class="df full"><label>Change history</label>${cust ? '<p class="cs-i">Kept internal.</p>' : histList(r)}</div>`;
    }
    if (SUB_COLLS.has(e)) extra = subEditor(e, r);
    if (!cust && r.xc && Object.keys(r.xc).length) extra = xcList(p, e, r) + extra;
    if (e === 'contacts') extra = `<div class="df full"><label>Local time now</label><div class="dval">${esc(localTime(r.tz))}</div></div>${tzList()}`;
    if (e === 'activities') extra = compList(r.pid) + (r.system ? `<div class="df full"><label>Environment type</label><div class="dval">${esc(sysType(r.pid, r.system) || 'Not in this project\u2019s environments list')}</div></div>` : '');
    if (e === 'upgrades') extra = compList(r.pid)
      + `<div class="df full"><label>Upgrade history of this component</label>${upgradeHist(r.pid, r.component, r.system, r.id)}</div>`;
    if (HIST_COLLS.has(e) && !cust) extra += e === 'delays' ? histBlock(e, r).replace(/<ul class="hlist hcm">[\s\S]*$/, '</div>') : histBlock(e, r);
    return `<div class="scrim" data-drclose="1"></div><aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-labelledby="drh-title">`
      + `<div class="drh"><div><div class="cs">${esc(p.name)} · ${esc(DRAWER_TITLE[e])}</div><h2 id="drh-title">${esc(rowLabel(e, r) || 'Untitled')}</h2></div><button class="ic" data-drclose="1" aria-label="Close">×</button></div>`
      + `<div class="drb">${fields}${extra}</div>`
      + `<div class="drf"><span class="saved cs-i" aria-live="polite">${WS ? (dirty ? 'Saving…' : 'Saved') : 'Changes save automatically'}</span><button class="pri" data-drclose="1">Done</button><button class="x" data-del="${esc(e)}" data-id="${esc(r.id)}">Delete ${esc(ADD_LABEL[e])}</button></div></aside>`;
  }
  /** Columns from the user's own sheet that the tool doesn't use, shown read-only and written back in exports. */
  function xcList(p, e, r) {
    const l = layoutOf(p, e), fm = (l && l.fmts) || {};
    const show = (h, v) => (typeof v === 'number' && /[dy]/i.test(fm[h] || '') && !/[#0]/.test(fm[h] || '') ? fd(C.excelSerialToISO(v)) : esc(String(v)));
    return `<div class="df full"><label>Other columns from your sheet</label><dl class="xcl">${Object.entries(r.xc).map(([h, v]) => `<dt>${esc(h)}</dt><dd>${show(h, v)}</dd>`).join('')}</dl>`
      + '<span class="cs">Kept as imported and written back when you export in your sheet’s format. Never shown in customer view.</span></div>';
  }
  function openDrawer(e, id, select) {
    rememberDialogBack();
    drawer = { e, id };
    rerender();
    const f = document.querySelector('#drawer .drb input, #drawer .drb textarea, #drawer .drb select');
    if (f) { f.focus(); if (select && f.select) f.select(); }
  }
  function closeDrawer() {
    if (!drawer) return;
    const fallback = `button[data-edit="${CSS.escape(drawer.e)}"][data-id="${CSS.escape(String(drawer.id))}"]`;
    drawer = null;
    rerender();
    restoreDialogBack(fallback);
  }

  /* ---------- Excel export ---------- */

  const exportVal = (c, v) => {
    if (v === '' || v == null) return '';
    if (c.t === 'date' && C.isDate(v)) return C.parseDate(v);
    if (c.t === 'num') return Number(v) || 0;
    return v;
  };
  /** Rows for one collection as plain objects keyed by column label, with the project name first. */
  function exportRows(coll, list) {
    const cols = SCHEMA[coll].filter((c) => c.k && !(cust && CUST_HIDDEN.has(c.k)));
    return list.map((r) => {
      const o = { Project: (proj(r.pid) || {}).name || '' };
      for (const c of cols) o[c.l] = exportVal(c, r[c.k]);
      if (coll === 'actions') o['Days late'] = actLate(r) ? daysBetween(r.due, today) : '';
      if (SUB_COLLS.has(coll)) { const pr = C.subProgress(subsOf(r)); o.Subtasks = pr.total ? `${pr.done} of ${pr.total} done` : ''; }
      if (coll === 'delays') o['Delay (days)'] = C.isDate(r.from) && C.isDate(r.to) ? daysBetween(r.from, r.to) : '';
      if (coll === 'delays') o.Logged = exportVal({ t: 'date' }, r.logged);
      if (coll === 'contacts') o['Local time now'] = localTime(r.tz);
      if (coll === 'activities' || coll === 'upgrades') o['Environment type'] = sysType(r.pid, r.system);
      if (coll === 'activities') o['Days late'] = actLateOps(r) ? daysBetween(r.end, today) : '';
      return o;
    });
  }
  const EXPORT_NAMES = { milestones: 'Delivery milestones', billing: 'Billing milestones', actions: 'Action items', risks: 'Risks', delays: 'Delay tracker', contacts: 'Customer stakeholders', activities: 'Activity tracker', upgrades: 'Versions and upgrades', handover: 'Checklist' };
  /* Row selection for export: ticked rows of each table, this browser only. */
  const sel = { actions: new Set(), risks: new Set(), delays: new Set(), contacts: new Set(), activities: new Set() };
  const selCell = (coll, r) => `<td data-l="Select" class="selc"><input type="checkbox" data-sel="${coll}" data-id="${esc(r.id)}" aria-label="Select ${esc(rowLabel(coll, r))}"${sel[coll].has(r.id) ? ' checked' : ''}></td>`;
  const selHead = (coll, rows) => `<th class="selc"><input type="checkbox" data-selall="${coll}" aria-label="Select all"${rows.length && rows.every((r) => sel[coll].has(r.id)) ? ' checked' : ''}></th>`;
  /** What an export holds: the rows on the page (customer view and filters applied), and of those only the ticked ones if any are ticked. */
  function exportList(coll, pid) {
    if (coll === 'search') return actionResults();
    const shown = S[coll].filter((r) => (pid === 'all' ? !!proj(r.pid) : r.pid === Number(pid)) && (pid === 'all' ? visible(coll, r) : shownRow(coll, r)));
    const picked = sel[coll] ? shown.filter((r) => sel[coll].has(r.id)) : [];
    return picked.length ? picked : shown;
  }
  /** Export button with a choice of where the file goes. */
  function exportMenu(coll, pid) {
    const shown = coll === 'search' ? actionResults().length : S[coll].filter((r) => (pid === 'all' ? !!proj(r.pid) : r.pid === Number(pid)) && (pid === 'all' ? visible(coll, r) : shownRow(coll, r))).length;
    const n = exportList(coll, pid).length, picked = coll !== 'search' && sel[coll] && n < shown;
    const b = (dest, l, std) => `<button data-export="${coll}" data-pid="${esc(pid)}" data-dest="${dest}"${std ? ' data-std="1"' : ''}>${l}</button>`;
    const hist = coll === 'delays' && !cust ? `<button data-export="delays" data-pid="${esc(pid)}" data-dest="pc" data-histonly="1">Change history only (to this PC)</button>` : '';
    // A project whose sheet layout was kept at import exports in that layout, with the standard one a click away.
    const mine = pid !== 'all' && coll !== 'search' && keptLayout(proj(pid), coll);
    const std = mine ? b('pc', 'Download in standard format', true) + (cust ? '' : `<button data-layoutstd="${coll}" data-pid="${esc(pid)}">Always use the standard format</button>`) : '';
    const sp = cust ? '' : b('sp', 'Save to SharePoint folder');
    return `<details class="xmenu"><summary>Export ${picked ? n + ' selected' : 'all (' + n + ')'}</summary><div class="xm">${mine ? '<span class="cs">In your sheet’s format</span>' : ''}${b('pc', 'Download to this PC')}${sp}${hist}${std}</div></details>`;
  }
  async function exportExcel(coll, pid, given, label, dest, histOnly, std) {
    if (histOnly && cust) return;
    try {
      await loadSheetJS();
      const list = given || exportList(coll, pid);
      const p = pid === 'all' ? null : proj(pid);
      const wb = XLSX.utils.book_new();
      const lay = !std && !histOnly && p ? keptLayout(p, coll) : null;
      if (lay) XLSX.utils.book_append_sheet(wb, layoutSheet(lay, coll, list), (lay.sheetName || EXPORT_NAMES[coll]).slice(0, 31));
      else if (histOnly) { /* delays: only the change history sheet */ } else if (coll === 'upgrades') {
        // First sheet: the latest version of each component on each environment. Second: every upgrade, newest first.
        const cur = C.latestVersions(list).map((v) => ({ Project: (proj(v.row.pid) || {}).name || '', Component: v.component, Environment: v.system, 'Environment type': sysType(v.row.pid, v.system), 'Current version': v.version,
          'Upgraded on': exportVal({ t: 'date' }, v.date), By: v.row.by || '', Upgrades: v.count }));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cur, { cellDates: true }), 'Current versions');
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows(coll, list.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))), { cellDates: true }), 'Upgrade history');
      } else XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows(coll, list), { cellDates: true }), EXPORT_NAMES[coll].slice(0, 31));
      if (SUB_COLLS.has(coll) && !histOnly) {
        // One row per subtask, naming its parent by title so the file can be imported again. Customer view: shared only.
        const parentCol = coll === 'actions' ? 'Action' : 'Risk', subs = [], cms = [];
        for (const r of list) for (const x of subsOf(r)) {
          const o = { Project: (proj(r.pid) || {}).name || '', [parentCol]: r.title || '', Subtask: x.title, Owner: x.owner, 'Due date': exportVal({ t: 'date' }, x.due), Status: x.status };
          if (!cust) o['Customer view'] = x.share;
          o.Comments = (x.comments || []).length;
          subs.push(o);
          // Every comment on its own row, with the date and time it was added.
          for (const c of x.comments || []) cms.push({ Project: o.Project, [parentCol]: r.title || '', Subtask: x.title, 'Date and time': new Date(c.at), 'Added by': c.by, Comment: c.text });
        }
        if (subs.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(subs, { cellDates: true }), 'Subtasks');
        if (cms.length) {
          const ws = XLSX.utils.json_to_sheet(cms, { cellDates: true, dateNF: 'yyyy-mm-dd hh:mm' });
          ws['!cols'] = [{ wch: 24 }, { wch: 36 }, { wch: 28 }, { wch: 17 }, { wch: 18 }, { wch: 70 }];
          ws['!autofilter'] = { ref: ws['!ref'] };
          XLSX.utils.book_append_sheet(wb, ws, 'Subtask comments');
        }
      }
      if (HIST_COLLS.has(coll) && coll !== 'delays' && !histOnly && !cust) {
        const hist = [];
        for (const r of list) for (const x of historyOf(r)) hist.push({ Project: (proj(r.pid) || {}).name || '', Item: rowLabel(coll, r), When: /T/.test(x.at || '') ? new Date(x.at) : x.at || '',
          Kind: x.what === 'Comment' ? 'Comment' : x.what === 'Reopened' ? 'Reopened' : 'Change', Change: x.what === 'Comment' ? '' : x.what || '', From: x.from == null ? '' : x.from, To: x.to == null ? '' : x.to, Comment: x.note || '', By: x.by || '' });
        if (hist.length) {
          const ws = XLSX.utils.json_to_sheet(hist, { cellDates: true, dateNF: 'yyyy-mm-dd hh:mm' });
          ws['!cols'] = [{ wch: 24 }, { wch: 36 }, { wch: 17 }, { wch: 10 }, { wch: 22 }, { wch: 16 }, { wch: 16 }, { wch: 60 }, { wch: 18 }];
          XLSX.utils.book_append_sheet(wb, ws, 'Comments and history');
        }
      }
      if (coll === 'delays' && !cust) {
        const hist = [];
        // Newest change first within each delay, with the delay's current dates alongside.
        for (const d of list) for (const h of historyOf(d)) {
          hist.push({ Project: (proj(d.pid) || {}).name || '', Delay: d.item || '', 'Root cause': d.reason || '', 'Original forecast': exportVal({ t: 'date' }, d.from), 'Current forecast': exportVal({ t: 'date' }, d.to), Quarter: delayQuarterText(d), When: h.at || '', Change: h.what || '', From: h.from == null ? '' : h.from, To: h.to == null ? '' : h.to, Note: h.note || '', By: h.by || '' });
        }
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hist), 'Change history');
      }
      const safe = (x) => String(x).replace(/[\\/:*?"<>|]+/g, ' ').trim();
      const name = safe(`${histOnly ? 'Delay change history' : EXPORT_NAMES[coll]} - ${label || (p ? p.name : 'All projects')} - ${today}.xlsx`);
      if (dest === 'sp' && !cust) {
        const where = await saveToSharePoint(name, XLSX.write(wb, { type: 'array', bookType: 'xlsx', cellDates: true }), coll);
        if (!where) return;
        say(`Saved ${name} to ${where}. OneDrive uploads it to SharePoint within a minute or so.`, S.settings.spUrl ? { href: S.settings.spUrl, text: 'Open the SharePoint folder' } : null);
        audit('Exported', `${EXPORT_NAMES[coll]} (${plural(list.length, 'row')}) to ${where}`, p ? p.id : null);
        return;
      }
      XLSX.writeFile(wb, name, { cellDates: true });
      audit('Exported', `${EXPORT_NAMES[coll]} (${plural(list.length, 'row')}) to Excel`, p ? p.id : null);
    } catch (e) {
      say('Could not export: ' + e.message);
    }
  }

  /**
   * "Upload to SharePoint" from a file opened on the PC: the page can't sign in to SharePoint, so it writes the file
   * into a folder that OneDrive syncs to SharePoint, and OneDrive uploads it. In a workspace that is the export
   * subfolder of the shared folder (or a synced folder chosen once on this laptop); in sample mode it is a folder
   * chosen once. Returns a description of where the file went, or '' when nothing was saved.
   */
  const exportKey = () => 'exportdir-' + (S.wsId || 'local');
  async function exportDir(ask) {
    if (!FS) throw new Error('This browser can’t write to folders. Use Microsoft Edge or Google Chrome, or choose Download to this PC');
    let h = await kvGet(exportKey());
    if (h && h.requestPermission && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') h = null;
    if (h) return { dir: h, where: `the ${h.name} folder` };
    if (WS && !ask) {
      const name = S.settings.exportDir || 'Exports';
      return { dir: await WS.getDirectoryHandle(name, { create: true }), where: `${wsName}/${name}` };
    }
    say('Choose the OneDrive-synced SharePoint folder for exports. Delivery Desk remembers it on this laptop.');
    h = await window.showDirectoryPicker({ id: 'dd-export', mode: 'readwrite' });
    await kvSet(exportKey(), h);
    return { dir: h, where: `the ${h.name} folder` };
  }
  /** The subfolder for a kind of export, when exports are split by type. */
  const spSubOf = (coll) => (S.settings.spSplit && EXPORT_NAMES[coll] ? S.settings.spSub[coll] || EXPORT_NAMES[coll] : '');
  async function saveToSharePoint(name, bytes, coll) {
    let target;
    try { target = await exportDir(false); } catch (e) {
      if (e.name === 'AbortError') return '';
      throw e;
    }
    const sub = spSubOf(coll);
    if (sub) target = { dir: await target.dir.getDirectoryHandle(sub, { create: true }), where: target.where + '/' + sub };
    const fh = await target.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try { await w.write(bytes); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
    return target.where;
  }

  /** Move a delay's current forecast, record it, and move the milestone or billing row it came from too. */
  function resetForecast(d, to, note) {
    if (!C.isDate(to) || to === d.to) return '';
    historyOf(d).push({ at: stamp(), what: 'Forecast reset', from: d.to, to, note: note || '', by: byName() });
    d.to = to;
    const src = d.srcId && (d.kind === 'Milestone' ? S.milestones : d.kind === 'Billing' ? S.billing : []).find((x) => x.id === d.srcId && x.pid === d.pid);
    if (src && !(d.kind === 'Billing' && linkedColl(proj(d.pid), 'billing'))) {
      src.forecast = to;
      return `Forecast reset. “${src.name}” now shows ${fmtDate(to)} too.`;
    }
    return 'Forecast reset.';
  }

  /* ---------- subtasks ----------
   * Action items and risks hold subtasks (r.subs), each with its own customer view flag. Tables list them under
   * their parent with an inline status; everything else is edited in the parent's drawer. In customer view only
   * shared subtasks of shared parents show, and anything added there is shared. */
  const SUB_COLLS = new Set(['actions', 'risks']);
  const subsOf = (r) => C.visibleSubs(r, !!cust);
  const subLate = (x) => C.isOpenSub(x) && C.isDate(x.due) && x.due < today;
  /** Small "1 of 3 subtasks done" note for the parent row. */
  function subBadge(r) {
    const list = subsOf(r);
    if (!list.length) return '';
    const pr = C.subProgress(list);
    return ` <span class="subn" title="Subtasks done">${pr.done}/${pr.total} subtask${pr.total === 1 ? '' : 's'}</span>`;
  }
  const subStatusSel = (e, r, x, attrs) => `<select class="st st-${stColor(x.status)}" data-sube="${esc(e)}" data-subp="${esc(r.id)}" data-subid="${esc(x.id)}" data-subk="status" aria-label="Status of subtask ${esc(x.title || 'untitled')}"${attrs || ''}>${O.subStatus.map((o) => `<option${o === x.status ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  /** Rows under a parent in the register table. */
  function subRows(e, r, span, pick) {
    return subsOf(r).map((x) => `<tr class="subr click" data-edit="${esc(e)}" data-id="${esc(r.id)}">${pick ? '<td class="selc"></td>' : ''}<td colspan="${span - (pick ? 1 : 0)}" data-l="Subtask"><div class="subl">`
      + `<span class="subi" aria-hidden="true">↳</span>${subStatusSel(e, r, x)}<span class="subt">${tx(x.title)}${shareTag(x)}</span>`
      + `<span class="cs-i">${x.owner ? esc(x.owner) : 'Unassigned'}</span><span class="cs-i nw">${x.due ? 'Due ' + fd(x.due) : 'No due date'}${subLate(x) ? ' ' + pill('p-bad', daysBetween(x.due, today) + 'd late') : ''}</span>`
      + (x.comments && x.comments.length ? `<span class="cs-i nw" title="${esc(lastComment(x))}">${plural(x.comments.length, 'comment')}</span>` : '')
      + '</div></td></tr>').join('');
  }
  const lastComment = (x) => { const c = x.comments[x.comments.length - 1]; return c ? `${when(c.at)}${c.by ? ' · ' + c.by : ''}: ${c.text}` : ''; };
  /* Subtask comments: open in the drawer per subtask; typed text is kept while the page re-renders. */
  const subCmOpen = new Set(), subCmDraft = {};
  const subKey = (e, r, x) => `${e}|${r.id}|${x.id}`;
  function subComments(e, r, x) {
    const key = subKey(e, r, x), list = x.comments || [], open = subCmOpen.has(key);
    const btn = `<button class="tl" data-subcm="${esc(key)}" aria-expanded="${open}">${open ? 'Hide comments' : list.length ? `Comments (${list.length})` : 'Add a comment'}</button>`;
    if (!open) return `<div class="subcm">${btn}</div>`;
    const items = list.map((c) => `<li><span class="cs-i nw">${esc(when(c.at))}${c.by ? ' · ' + esc(c.by) : ''}</span><div class="cmt">${esc(c.text)}</div></li>`).join('');
    return `<div class="subcm">${btn}${items ? `<ul class="cmts">${items}</ul>` : ''}`
      + `<div class="cmadd"><textarea rows="2" data-subc="${esc(key)}" aria-label="New comment on ${esc(x.title || 'subtask')}" placeholder="Write a comment">${esc(subCmDraft[key] || '')}</textarea>`
      + `<button data-subcadd="${esc(key)}">Add comment</button></div>`
      + (!cust && x.share === SHARED && C.isShared(r) ? '<span class="cs">This subtask is shared, so its comments show in customer view.</span>' : '') + '</div>';
  }
  /** The Subtasks block in an action item's or risk's drawer. */
  function subEditor(e, r) {
    const list = subsOf(r);
    const a = (x, k) => `data-sube="${esc(e)}" data-subp="${esc(r.id)}" data-subid="${esc(x.id)}" data-subk="${k}"`;
    const rows = list.map((x) => `<li class="sube"><input ${a(x, 'title')} value="${esc(x.title)}" aria-label="Subtask" placeholder="Subtask">`
      + `<input ${a(x, 'owner')} value="${esc(x.owner)}" aria-label="Owner" placeholder="Owner"><input type="date" ${a(x, 'due')} value="${esc(x.due)}" aria-label="Due date">`
      + subStatusSel(e, r, x)
      + (cust ? '' : `<select ${a(x, 'share')} aria-label="Customer view">${O.share.map((o) => `<option value="${esc(o)}"${o === x.share ? ' selected' : ''}>${o === SHARED ? 'Shared' : 'Internal'}</option>`).join('')}</select>`)
      + `<button class="x" data-subdel="${esc(e)}|${esc(r.id)}|${esc(x.id)}" aria-label="Delete subtask ${esc(x.title || 'untitled')}" title="Delete subtask">×</button>`
      + subComments(e, r, x) + '</li>').join('');
    const pr = C.subProgress(list);
    const note = cust ? '' : `<span class="cs">Each subtask has its own customer view. Internal subtasks never show in customer view${C.isShared(r) ? '' : ', and while this ' + ADD_LABEL[e] + ' is internal none of its subtasks do'}.</span>`;
    return `<div class="df full"><label>Subtasks${list.length ? ` <span class="cs-i">· ${pr.done} of ${pr.total} done</span>` : ''}</label>`
      + (rows ? `<ul class="subs">${rows}</ul>` : '<p class="cs-i" style="margin:2px 0">No subtasks yet.</p>')
      + `<p style="margin:4px 0"><button data-subadd="${esc(e)}|${esc(r.id)}">+ Add ${cust ? 'shared ' : ''}subtask</button></p>${note}</div>`;
  }
  /** Find a parent row and one of its subtasks from data attributes. Hidden subtasks are out of reach in customer view. */
  function subRef(e, pid, sid) {
    if (!SUB_COLLS.has(e)) return {};
    const r = S[e].find((x) => x.id === Number(pid));
    if (!r || !visible(e, r)) return {};
    const x = sid == null ? null : subsOf(r).find((y) => y.id === Number(sid));
    return { r, x };
  }
  function onSubChange(el) {
    const { r, x } = subRef(el.dataset.sube, el.dataset.subp, el.dataset.subid);
    const k = el.dataset.subk;
    if (!r || !x || !['title', 'owner', 'due', 'status', 'share'].includes(k)) return;
    const old = x[k];
    let v = el.value;
    if (k === 'title' || k === 'owner') v = v.trim();
    if (k === 'due' && v && !C.isDate(v)) return;
    if (k === 'status' && !O.subStatus.includes(v)) return;
    if (k === 'share' && !O.share.includes(v)) return;
    if (String(old) === String(v)) return;
    x[k] = v;
    const label = { title: 'Subtask', owner: 'Owner', due: 'Due', status: 'Status', share: 'Customer view' }[k];
    audit('Changed', `${ADD_LABEL[el.dataset.sube]} “${rowLabel(el.dataset.sube, r)}”, subtask “${x.title || 'untitled'}”: ${label} ${auditVal(old)} → ${auditVal(v)}`, r.pid);
    save();
    queueRender();
  }

  function editTable(e, pid) {
    const rows = S[e].filter((r) => r.pid === pid && shownRow(e, r));
    const pick = !!sel[e];
    const ro = (e === 'billing' || e === 'revenue') && linkedColl(proj(pid), e);
    const grid = !ro && gridOn.has(e + '|' + pid);
    // Grid mode: every field is a column you edit in place. Otherwise the compact read view, with status (and
    // responsible group for action items) editable in the row.
    const view = grid ? SCHEMA[e].filter((c) => c.k && !(cust && CUST_HIDDEN.has(c.k)) && !(e === 'delays' && c.k === 'logged')).map((c) => ({ l: withLabel(e, c, pid).l, ed: c.k, cls: LONG_K.has(c.k) ? 'gwide' : '' }))
      : VIEW[e];
    const st = SCHEMA[e].find((c) => c.k === 'status');
    const cell = (v, r) => (v.st ? (ro ? stPill(r.status) : inputCell(e, r, st)) : v.ed ? (ro || (cust && CUST_HIDDEN.has(v.ed)) ? readOnlyCell(r, SCHEMA[e].find((c) => c.k === v.ed)) : inputCell(e, r, SCHEMA[e].find((c) => c.k === v.ed))) : v.h(r));
    const cls = (v) => (v.n ? ' class="n"' : v.cls ? ` class="${v.cls}"` : '');
    const head = (pick ? selHead(e, rows) : '') + view.map((v) => `<th${v.n ? ' class="n"' : ''}>${esc(v.l)}</th>`).join('') + (ro ? '' : '<th><span class="vh">Edit</span></th>');
    const span = view.length + (ro ? 0 : 1) + (pick ? 1 : 0);
    const body = grouped(e, pid, rows, (r) => `<tr class="${ro ? '' : 'click'}${progRow(r) ? ' rp' : ''}"${ro ? '' : ` data-edit="${esc(e)}" data-id="${esc(r.id)}"`}>${pick ? selCell(e, r) : ''}${view.map((v) => `<td data-l="${esc(v.l)}"${cls(v)}>${cell(v, r)}</td>`).join('')}`
      + (ro ? '' : `<td data-l=""><div class="up nw">${e === 'billing' && C.isOpenBilling(r) && !cust ? `<button class="x" data-inv="${esc(r.id)}" title="Create the invoice email">Invoice</button>` : ''}${hideBtn(e, r)}${editBtn(e, r)}</div></td>`) + '</tr>'
      + (SUB_COLLS.has(e) ? subRows(e, r, span, pick) : ''), span)
      || `<tr><td class="empty" colspan="${view.length + (ro ? 0 : 1) + (pick ? 1 : 0)}">${cust && SHARE_COLLS.has(e) ? 'Nothing shared yet.' : 'Nothing yet.'}</td></tr>`;
    const foot = ro
      ? `<p class="sub">Read from the linked Excel file. ${WS ? 'Edit the file and the tool picks up the change, or select Read now.' : 'Edit the file, then select Refresh from file.'}</p>`
      : `<p class="up"><button data-add="${esc(e)}" data-pid="${esc(pid)}">+ Add ${cust && SHARE_COLLS.has(e) ? 'shared ' : ''}${esc(ADD_LABEL[e])}</button>${rows.length ? `<button class="x" data-grid="${esc(e + '|' + pid)}" aria-pressed="${grid}">${grid ? 'Back to the compact table' : 'Edit all columns in the table'}</button>` : ''}</p>`;
    return bulkBar(e, pid) + `<div class="scroll${grid ? ' gridw' : ''}"><table class="stack ed${pick ? ' sel' : ''}${grid ? ' grid' : ''}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${foot}`;
  }

  /* ---------- timeline ---------- */

  const legend = '<div class="legend"><span><i style="border:2px solid var(--mut)"></i>Planned</span><span><i style="background:var(--blue)"></i>Forecast on plan</span><span><i style="background:var(--acc)"></i>Forecast slipped</span></div>';

  function runway(pid, milestones) {
    const coll = milestones ? 'milestones' : 'billing';
    const src = milestones ? S.milestones : S.billing;
    const open = milestones ? C.isOpenMilestone : C.isOpenBilling;
    const slip = milestones ? msSlip : billSlip;
    const late = milestones ? msLate : billLate;
    const items = src
      .filter((b) => open(b) && visible(coll, b) && (pid == null ? inType(b.pid) : b.pid === pid) && C.isDate(b.forecast))
      .sort((a, b) => a.forecast.localeCompare(b.forecast) || String(a.name).localeCompare(String(b.name)));
    if (!items.length) return '<p class="empty">Nothing open.</p>';
    const { lo, span } = C.runwayBounds(items, today);
    const x = (s) => Math.min(100, Math.max(0, ((daysBetween(today, s) - lo) / span) * 100)).toFixed(2);
    const todayX = ((-lo / span) * 100).toFixed(2);
    let ticks = '';
    for (let k = 0; k < 6; k++) {
      const d = C.addDays(lo + Math.round((span * (k + 0.5)) / 6));
      const dist = Math.abs(Number(x(d)) - Number(todayX));
      if (dist < 9) continue; // leave room for the Today label
      const mobHide = dist < 20 || k % 2 === 1 ? ' class="t-mob-hide"' : '';
      ticks += `<span${mobHide} style="left:${x(d)}%">${esc(fmtDate(d))}</span>`;
    }
    const axis = `<div class="tl-axis"><div class="tl-lab"></div><div class="ax">${ticks}<span style="left:${todayX}%;font-weight:500;color:var(--ink)">Today</span></div></div>`;
    return axis + items.map((b) => {
      const s = slip(b), ov = late(b), hasPlan = C.isDate(b.planned);
      const a = hasPlan ? x(b.planned) : null, f = x(b.forecast);
      const sub = (pid == null ? esc((proj(b.pid) || {}).name || '') + ' · ' : '') + (milestones ? esc(b.phase || '') : esc(money(b.amount))) + ' · ' + esc(b.status);
      return `<div class="tl-row"><div class="tl-lab"><span class="tt">${esc(b.name)}</span><span>${sub}</span></div><div class="tl-tr"><i class="today" style="left:${todayX}%"></i>`
        + (s > 0 && hasPlan ? `<span class="seg" style="left:${a}%;width:${(f - a).toFixed(2)}%"></span>` : '')
        + (hasPlan ? `<i class="dot pl" style="left:${a}%" title="Planned ${esc(fmtDate(b.planned))}"></i>` : '')
        + `<i class="dot fc${s > 0 ? ' late' : ''}${ov ? ' over' : ''}" style="left:${f}%" title="Forecast ${esc(fmtDate(b.forecast))}"></i>`
        + (s > 0 || ov ? `<em style="left:${f}%"${f > 85 ? ' class="flip"' : ''}>${ov ? 'overdue' : '+' + s + 'd'}</em>` : '') + '</div></div>';
    }).join('');
  }

  /* ---------- screens ---------- */

  /** Four KPI cards, each pairing a headline figure with its supporting numbers. */
  function figs(st, pid) {
    const v = bvrFor(pid);
    const card = (cls, label, big, text) => `<div class="fg"><em>${esc(label)}${cls === 'bad' ? pill('p-bad', 'Needs action') : cls === 'amb' ? pill('p-amb', 'Watch') : ''}</em><div class="fgv">${esc(big)}</div><span>${esc(text)}</span></div>`;
    const pts = v.variance == null ? '' : ` · ${v.variance > 0 ? '+' : v.variance < 0 ? '−' : ''}${Math.abs(Math.round(v.variance))} pts`;
    return '<div class="figs">'
      + card(st.ovN ? 'bad' : st.slipN ? 'amb' : '', 'Billing at risk', st.slipN ? moneyShort(st.slipAmt) + ' slipped' : 'On plan',
        `${moneyShort(st.ovAmt)} overdue · ${moneyShort(st.next30)} due in 30 days`)
      + card(v.level === 'bad' ? 'bad' : v.level === 'amb' || st.gap ? 'amb' : '', 'Revenue & billing', st.gap ? moneyShort(st.gap) + ' revenue gap' : 'No revenue gap',
        v.variance == null ? 'Add billing and revenue to compare' : `${pct(v.billPct)} billed vs ${pct(v.revPct)} recognized${pts}`)
      + card(st.msLate ? 'bad' : '', 'Delivery and delays', `${st.msLate} of ${st.msOpen} milestones late`,
        `${st.delDays}d logged across ${plural(st.delN, 'entry', 'entries')}`)
      + card(st.actOver ? 'bad' : '', 'Actions and risks', plural(st.actOver, 'overdue action'), `${st.actOpen} open · ${plural(st.risk, 'high risk')}`)
      + '</div>';
  }

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const healthClass = (h) => (h === 'Red' ? 'p-bad' : h === 'Amber' ? 'p-amb' : 'p-ok');

  /** Customer view home: that customer's projects with what is shared. */
  function customerHome() {
    const ps = custProjects();
    const rows = ps.map((p) => {
      const A = S.actions.filter((a) => a.pid === p.id && visible('actions', a));
      const next = S.milestones.filter((m) => m.pid === p.id && visible('milestones', m) && C.isOpenMilestone(m) && C.isDate(m.forecast)).sort((a, b) => a.forecast.localeCompare(b.forecast))[0];
      return `<tr class="click" data-go="p-${esc(p.id)}"><td data-l="Project"><a class="rowlink" href="#p-${esc(p.id)}">${esc(p.name)}</a></td><td data-l="Operations PM">${tx(p.pm)}</td>`
        + `<td data-l="Next milestone">${next ? esc(next.name) + cs(fd(next.forecast)) : '–'}</td><td class="n" data-l="Open actions">${A.filter(C.isOpenAction).length || '–'}</td><td class="n" data-l="Overdue actions">${A.filter(actLate).length || '–'}</td></tr>`;
    }).join('');
    const o = cvo(), all = S.projects.filter((p) => p.customer === cust);
    const pick = all.length > 1 ? `<details class="hhist noprint" id="cvpick"><summary>Projects in this view: ${ps.length} of ${all.length}</summary><div class="up" style="margin-top:6px">${all.map((p) => `<label class="fchip"><input type="checkbox" data-cvp="${esc(p.id)}" data-cname="${esc(cust)}"${ps.includes(p) ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}</div></details>` : '';
    const A = S.actions.filter((a) => ps.some((p) => p.id === a.pid) && visible('actions', a) && C.isOpenAction(a));
    const glance = A.length ? `<section class="pnl"><div class="ph"><h2>Open action items</h2>${chartSwitch('cust-actions')}</div>${chart('Open action items', ps.map((p, i) => [p.name, A.filter((a) => a.pid === p.id).length, null, `data-go="p-${esc(p.id)}"`]).filter((x) => x[1]), null)}</section>` : '';
    const emptyMsg = 'No projects are currently included in this customer view.';
    const body = listMode.cust === 'table'
      ? `<section class="pnl"><div class="ph"><h2>Projects</h2>${lmodeSwitch('cust')}</div><div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Project manager</th><th>Next milestone</th><th class="n">Open actions</th><th class="n">Overdue actions</th></tr></thead><tbody>${rows || `<tr><td class="empty" colspan="5">${emptyMsg}</td></tr>`}</tbody></table></div></section>`
      : `<section class="pnl"><div class="ph"><h2>Projects</h2>${lmodeSwitch('cust')}</div>${ps.length ? projectWidgets(ps) : `<p class="empty">${emptyMsg}</p>`}</section>`;
    return `<div class="head"><div><h1>${esc(cust)}</h1><p class="sub">${plural(ps.length, 'project')} · as of ${esc(fmtDate(today))}</p></div><div class="up noprint">${ps.length ? '<button data-crm="">Email this report</button>' : ''}</div></div>`
      + custHiddenBar(null) + pick + body + glance
      + (o.runway && ps.length ? `<section class="pnl"><div class="ph"><h2>Delivery runway</h2>${legend}</div>${runway(null, true)}</section>` : '')
      + (o.invoicing && ps.length ? `<section class="pnl"><div class="ph"><h2>Billing runway</h2>${legend}</div>${runway(null)}</section>` : '');
  }

  /** Pick the customer to screen-share with. */
  function customerPicker() {
    const names = [...new Set(S.projects.map((p) => String(p.customer || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const cards = names.map((n) => {
      const ps = S.projects.filter((p) => p.customer === n), ids = new Set(ps.map((p) => p.id));
      const count = (k) => S[k].filter((r) => ids.has(r.pid) && C.isShared(r)).length;
      const hidden = ['actions', 'risks', 'delays'].reduce((t, k) => t + S[k].filter((r) => ids.has(r.pid) && !C.isShared(r)).length, 0);
      const o = C.custViewOf(S.settings, n);
      const opt = (k, l, hint) => `<label class="fchip" title="${esc(hint)}"><input type="checkbox" data-cvo="${k}" data-cname="${esc(n)}"${o[k] ? ' checked' : ''}${k === 'callout' && !o.risks ? ' disabled' : ''}> ${l}</label>`;
      const mails = S.contacts.filter((c) => ids.has(c.pid) && (c.report === 'To' || c.report === 'CC') && C.emailOrBlank(c.email)).length;
      const projPick = `<fieldset class="cvo"><legend class="cs-i">Projects in the view</legend>${ps.map((p) => `<label class="fchip"><input type="checkbox" data-cvp="${esc(p.id)}" data-cname="${esc(n)}"${o.off.includes(p.id) ? '' : ' checked'}> ${esc(p.name)}</label>`).join('')}</fieldset>`;
      return `<div class="pnl ccard"><h2>${esc(n)}</h2>${projPick}<p class="cs">${plural(ps.length, 'project')} · shared: ${plural(count('actions'), 'action')}, ${plural(count('risks'), 'risk')}, ${plural(count('delays'), 'delay')} · ${hidden} internal item${hidden === 1 ? '' : 's'} hidden</p>`
        + `<fieldset class="cvo"><legend class="cs-i">Also show</legend>${opt('runway', 'Delivery runway', 'Timeline of open delivery milestones')}${opt('invoicing', 'Invoicing details', 'Billing milestones with dates, amounts and invoice status, and the billing runway')}`
        + `${opt('risks', 'Shared risks', 'Risks marked Shared with customer')}${opt('callout', 'Call out risks on the overview', 'List every open shared risk at the top of the project overview')}${opt('delays', 'Delay tracker', 'Delays marked Shared with customer')}</fieldset>`
        + `<p class="cs">Report email: ${mails ? plural(mails, 'stakeholder') + ' set to To or CC' : 'no stakeholders set to To or CC yet (set it on each stakeholder)'}</p><button class="pri" data-cust="${esc(n)}">Start customer view</button></div>`;
    }).join('');
    return `<div class="head"><div><h1>Customer view</h1><p class="sub">For screen sharing with a customer. It shows only that customer's projects, and only the action items, risks and delays marked “Shared with customer”. Financials, health, internal IDs, other customers and all internal items are hidden. Choose below what else each customer sees. Anything you add in customer view is shared with that customer; <b>Hide</b> on a row takes it off the screen for this session without changing it.</p></div></div>`
      + `<div class="cgrid">${cards || '<p class="empty">Add a customer name to a project first.</p>'}</div>`;
  }

  /** Shared settings, and where exports go on this laptop. */
  function settingsView() {
    const st = S.settings;
    const lk = document.documentElement.dataset.look === 'glass' ? 'glass' : 'compact';
    const th = document.documentElement.dataset.theme || 'auto';
    const lb = (v, l) => `<button data-look="${v}"${lk === v ? ' class="pri" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`;
    const tb = (v, l) => `<button data-theme="${v}"${th === v ? ' class="pri" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`;
    return `<div class="head"><div><h1>Settings</h1><p class="sub">Saved in the shared data file, so they apply to everyone${WS ? ' in ' + esc(wsName) : ''}, except the look and theme, which are per browser.</p></div></div>`
      + `<section class="pnl"><h2>Look and theme</h2><p class="up">${lb('compact', 'Compact (default)')}${lb('glass', 'Liquid Glass')}</p><p class="cs">Compact: light, dense rows and collapsible groups. Liquid Glass: translucent panels over a soft colour background.</p>`
      + `<p class="up" style="margin-top:10px">${tb('auto', 'System theme')}${tb('light', 'Light')}${tb('dark', 'Dark')}</p></section>`
      + `<section class="pnl"><h2>Internal organization</h2><div class="grid2"><div><label for="set-orgName">Name used for “Owner organization”</label><input id="set-orgName" data-set="orgName" value="${esc(st.orgName)}"></div></div>`
      + `<p class="cs">Action items are owned either by this organization or by the project's customer.</p></section>`
      + rvpSettings()
      + `<section class="pnl" id="s-invtpl"><h2>Invoice email</h2><p class="cs" style="margin-top:0">When a billing milestone is due, its project page shows a reminder with <b>Create invoice email</b>, filled from this template. Projects can override the recipients and set their PO number under Details &amp; setup.</p>`
      + `<div class="grid2"><div><label for="set-invoiceTo">Send to (default)</label><div class="cpw"><input id="set-invoiceTo" data-set="invoiceTo" value="${esc(st.invoiceTo)}" placeholder="billing@company.com">${cpyFrom('set-invoiceTo')}</div></div>`
      + `<div><label for="set-invoiceCc">CC (default)</label><div class="cpw"><input id="set-invoiceCc" data-set="invoiceCc" value="${esc(st.invoiceCc)}">${cpyFrom('set-invoiceCc')}</div></div>`
      + `<div><label for="set-invoiceLead">Remind this many days before the milestone date</label><input id="set-invoiceLead" data-set="invoiceLead" type="number" min="0" max="90" value="${esc(st.invoiceLead)}"></div></div>`
      + `<div style="margin-top:10px"><label for="set-invoiceSubject">Subject</label><input id="set-invoiceSubject" data-set="invoiceSubject" value="${esc(st.invoiceSubject)}"></div>`
      + `<div style="margin-top:10px"><label for="set-invoiceBody">Message</label><textarea id="set-invoiceBody" data-set="invoiceBody" rows="12">${esc(st.invoiceBody)}</textarea></div>`
      + `<p class="cs">Placeholders: {project} {customer} {milestone} {task} {event} {amount} {due} {planned} {oracle} {dynamics} {po} {pm} (operations project manager) {me} {today}</p><p><button class="x" id="set-invreset">Reset to the default template</button></p></section>`
      + fiscalSettings()
      + `<section class="pnl" id="s-hotpl"><h2>Standard checklist</h2><p class="cs" style="margin-top:0">One item per line. A project's Checklist tab can start from this list; each project can then add, remove or adjust items.</p>`
      + `<label class="vh" for="set-handoverItems">Standard checklist items, one per line</label><textarea id="set-handoverItems" data-set="handoverItems" rows="10">${esc(st.handoverItems)}</textarea></section>`
      + `<section class="pnl"><h2>Exports to SharePoint</h2>`
      + `<p class="cs" style="margin-top:0">Delivery Desk runs as a file on your PC, so it can't sign in to SharePoint and upload directly. <b>Save to SharePoint folder</b> writes the export into a folder that OneDrive syncs to SharePoint, and OneDrive uploads it, usually within a minute.</p>`
      + `<div class="grid2"><div><label for="set-spUrl">SharePoint folder link (opened after an export)</label><input id="set-spUrl" data-set="spUrl" type="url" placeholder="https://yourcompany.sharepoint.com/sites/Delivery/Shared Documents/Exports" value="${esc(st.spUrl)}"></div>`
      + `<div><label for="set-exportDir">Export folder inside the shared workspace folder</label><input id="set-exportDir" data-set="exportDir" value="${esc(st.exportDir)}"></div></div>`
      + `<p class="cs">On this laptop exports go to: <b id="exp-where">${esc(expWhere || (WS ? wsName + '/' + st.exportDir : 'a folder you choose on the first export'))}</b></p>`
      + `<p class="up"><button id="exp-pick">Choose a different synced folder</button>${expWhere ? '<button class="x" id="exp-reset">Use the default</button>' : ''}</p>`
      + `<p class="cs">To find the synced folder: in SharePoint open the folder, select <b>Sync</b> (or <b>Add shortcut to My files</b>), and it appears under your company's OneDrive in File Explorer.</p>`
      + `<p><label class="fchip"><input type="checkbox" id="set-spSplit"${st.spSplit ? ' checked' : ''}> Put each kind of export in its own subfolder</label></p>`
      + (st.spSplit ? `<div class="grid2">${Object.entries(EXPORT_NAMES).map(([k, l]) => `<div><label for="sp-sub-${k}">${esc(l)} folder</label><input id="sp-sub-${k}" data-spsub="${k}" value="${esc(st.spSub[k] || l)}"></div>`).join('')}</div><p class="cs">Folders are created inside the export folder the first time something is saved there.</p>` : '')
      + '</section>' + finSrcSettings() + remRulesSettings() + diagSettings();
  }
  /** Fiscal quarters: the month Q1 starts and how the fiscal year is named. Default: Mavenir (Q1 Feb-Apr, FY named by the year it ends). */
  function fiscalSettings() {
    const st = S.settings, mon = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const isDef = st.fyStart === C.DEFAULT_FY.fyStart && st.fyName === C.DEFAULT_FY.fyName;
    const q = C.fiscalQuarter(today, st);
    return `<section class="pnl" id="s-fy"><h2>Fiscal quarters</h2><p class="cs" style="margin-top:0">Used for the quarter on delays. ${isDef ? 'Set to the Mavenir default.' : ''}</p>`
      + `<div class="grid2"><div><label for="set-fyStart">Q1 starts in</label><select id="set-fyStart" data-set="fyStart">${mon.map((m, i) => `<option value="${i + 1}"${st.fyStart === i + 1 ? ' selected' : ''}>${m}</option>`).join('')}</select></div>`
      + `<div><label for="set-fyName">Fiscal year is named by</label><select id="set-fyName" data-set="fyName"><option value="end"${st.fyName === 'end' ? ' selected' : ''}>The calendar year it ends in</option><option value="start"${st.fyName === 'start' ? ' selected' : ''}>The calendar year it starts in</option></select></div></div>`
      + `<p class="cs">${C.quarterMonths(st).map((m, i) => `Q${i + 1} ${m.replace('-', '–')}`).join(' · ')} · today is ${esc(q.label)}</p>`
      + (isDef ? '' : '<p><button class="x" id="set-fyreset">Reset to the Mavenir default</button></p>') + '</section>';
  }
  /** The default finance workbook: change its location, refresh every project that uses it, or read an uploaded copy. */
  function finSrcSettings() {
    const f = defFin(), users = S.projects.filter((p) => p.srcDefault || (p.finMap && !linked(p)));
    const list = users.length ? `<p class="cs">Used by ${users.map((p) => `<a href="#p-${esc(p.id)}">${esc(p.name)}</a>${srcErr[p.id] ? ' ' + pill('p-bad', 'Problem') : ''}`).join(', ')}.</p>` : '<p class="cs">No project uses it yet. On a project’s Financials tab, choose Use the finance workbook.</p>';
    const where = WS
      ? (f ? `<p><b style="overflow-wrap:anywhere">${esc(f.rel || f.file)}</b>${f.rel ? ` in ${esc(wsName)}` : ' (outside the workspace folder, so each laptop chooses it once)'}</p>` : '<p class="cs-i">Not set. The first workbook a project links becomes the default.</p>')
        + `<div class="up"><button data-findefpick="1">${f ? 'Change file location' : 'Choose the finance workbook'}</button>${f ? `<button class="pri" data-findefread="1">Refresh all projects now</button>` : ''}<label class="upb sec">Upload a copy for all projects<input type="file" class="vh" id="findefup" accept=".xlsx,.xlsm,.xls"></label></div>`
      : `<div class="up"><input id="set-finpath" type="url" aria-label="Link to the finance workbook" placeholder="https://yourcompany.sharepoint.com/sites/…/revenue.xlsx" value="${esc((S.settings.finSrc && S.settings.finSrc.path) || '')}" style="flex:1 1 22em"><button data-finpathsave="1">Save link</button><label class="upb sec">Upload the file to refresh all projects<input type="file" class="vh" id="findefup" accept=".xlsx,.xlsm,.xls"></label></div>`;
    return `<section class="pnl" id="s-finsrc"><h2>Finance workbook (default)</h2><p class="cs" style="margin-top:0">One workbook that covers many projects, such as the finance team’s revenue file. Each project picks its own row and columns once (Map columns); after that, changing the file here or refreshing reads it for every project that uses it. It is read on this PC only.</p>`
      + where + list + '<p id="findefmsg" class="sub" role="status"></p></section>';
  }
  function diagSettings() {
    const l = diagRead(), errs = l.filter((e) => e.kind === 'error' || e.kind === 'busy').length;
    return `<section class="pnl" id="s-diag"><h2>Diagnostics</h2><p class="cs" style="margin-top:0">A log kept in this browser of reading Excel files (sizes, counts, timings), errors, and times the page stopped responding. It holds no cell values, column names or sheet names. If something fails or freezes, download it and share it with whoever is fixing Delivery Desk.</p>`
      + `<p class="cs">${plural(l.length, 'entry', 'entries')}${errs ? ` · ${plural(errs, 'problem')}` : ''}${l.length ? ' · latest ' + esc(fmtAt(l[l.length - 1].at)) : ''}</p>`
      + `<p class="up"><button id="diag-dl"${l.length ? '' : ' disabled'}>Download log</button><button id="diag-copy"${l.length ? '' : ' disabled'}>Copy log</button><button class="x" id="diag-clear"${l.length ? '' : ' disabled'}>Clear</button></p></section>`;
  }
  const diagText = () => 'Delivery Desk diagnostics log\n' + diagRead().map((e) => `${e.at}\t${e.kind}\t${e.msg}${e.during ? '\tduring: ' + e.during : ''}${e.stack ? '\t' + e.stack : ''}`).join('\n') + '\n';
  /** Look: the compact default, or the Liquid Glass style. Per browser. */
  function setLook(v) {
    const look = v === 'glass' ? 'glass' : 'compact';
    if (look === 'glass') document.documentElement.dataset.look = 'glass'; else delete document.documentElement.dataset.look;
    try { localStorage.setItem('dd-look', look); } catch (e) { /* storage blocked */ }
  }
  /** Theme: system default, light, or dark. Per browser. */
  function setTheme(v) {
    const theme = v === 'light' || v === 'dark' ? v : 'auto';
    if (theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('dd-theme', theme); } catch (e) { /* storage blocked */ }
  }
  try { setLook(localStorage.getItem('dd-look')); setTheme(localStorage.getItem('dd-theme')); } catch (e) { /* storage blocked */ }
  let expWhere = '';   // name of the export folder chosen on this laptop, if any
  const refreshExpWhere = () => kvGet(exportKey()).then((h) => { const n = h ? h.name : ''; if (n !== expWhere) { expWhere = n; if (location.hash === '#settings') rerender(); } });

/* ---------- pie or list ---------- */

  let chartMode = 'pie';
  try { chartMode = localStorage.getItem('dd-chart') === 'list' ? 'list' : 'pie'; } catch (e) { /* storage blocked */ }
  const PIE_COL = ['#3d6fa8', '#d9902b', '#5a9e6f', '#8a64b0', '#c4574b', '#2f9a99', '#a7865a', '#7b8794', '#c06c9a', '#6b8e23'];
  const PIE_NAMED = { Green: '#3f9a5c', Amber: '#d9902b', Red: '#c4413b', Critical: '#c4413b', High: '#d9702b', Medium: '#d9b02b', Low: '#8a96a3', 'No type': '#8a96a3', Unassigned: '#8a96a3', 'Not set': '#8a96a3' };
  const chartSwitch = (key) => `<div class="pmseg sm noprint" role="group" aria-label="Show as"><button data-chart="pie" aria-pressed="${chartMode === 'pie'}" class="${chartMode === 'pie' ? 'on' : ''}">Pie</button><button data-chart="list" aria-pressed="${chartMode === 'list'}" class="${chartMode === 'list' ? 'on' : ''}">List</button></div>`;
  /** A pie with its legend, or the plain list. items: [[label, count, colour?, attributes for a clickable label?, label html?]]. */
  function chart(title, items, listHtml, fmtVal) {
    const fv = fmtVal || ((v) => String(v));
    const neg = items.filter((x) => x[1] < 0);
    items = items.filter((x) => x[1] > 0);
    const tot = items.reduce((a, x) => a + x[1], 0);
    const col = (x, i) => x[2] || (Object.prototype.hasOwnProperty.call(PIE_NAMED, x[0]) ? PIE_NAMED[x[0]] : PIE_COL[i % PIE_COL.length]);
    const lab = (x) => x[3] ? `<button class="rowbtn" ${x[3]}>${x[4] || esc(x[0])}</button>` : (x[4] || esc(x[0]));
    if (chartMode === 'list') {
      if (!tot && !neg.length) return '<p class="cs-i">Nothing to show.</p>';
      return listHtml || `<ul class="mini">${items.concat(neg).map((x) => `<li><span>${lab(x)}</span><span class="n">${esc(fv(x[1]))}</span></li>`).join('')}</ul>`;
    }
    if (!tot) {
      return neg.length
        ? `<p class="cs-i">Negative totals (${esc(neg.map((x) => x[0] + ' ' + fv(x[1])).join(', '))}) cannot be shown as a pie; switch to List.</p>`
        : '<p class="cs-i">Nothing to show.</p>';
    }
    let a = -Math.PI / 2, paths = '';
    items.forEach((x, i) => {
      const f = x[1] / tot;
      if (f >= 0.9999) { paths += `<circle r="1" fill="${col(x, i)}"><title>${esc(x[0])}: ${esc(fv(x[1]))}</title></circle>`; return; }
      const b = a + f * 2 * Math.PI, big = f > 0.5 ? 1 : 0;
      paths += `<path d="M0 0L${Math.cos(a).toFixed(4)} ${Math.sin(a).toFixed(4)}A1 1 0 ${big} 1 ${Math.cos(b).toFixed(4)} ${Math.sin(b).toFixed(4)}Z" fill="${col(x, i)}"><title>${esc(x[0])}: ${esc(fv(x[1]))}</title></path>`;
      a = b;
    });
    return `<div class="piew"><svg viewBox="-1.05 -1.05 2.1 2.1" class="pie" role="img" aria-label="${esc(title)}: ${esc(items.map((x) => x[0] + ' ' + fv(x[1])).join(', '))}">${paths}</svg>`
      + `<ul class="leg">${items.map((x, i) => `<li><i style="background:${col(x, i)}" aria-hidden="true"></i><span>${lab(x)}</span><span class="n">${esc(fv(x[1]))} <span class="cs-i">${Math.round((x[1] / tot) * 100)}%</span></span></li>`).join('')}</ul></div>`
      + (neg.length ? `<p class="cs">Excluded negative totals: ${esc(neg.map((x) => x[0] + ' ' + fv(x[1])).join(', '))}</p>` : '');
  }
  /** At a glance: health of the projects, open action items by status, and billing by status, as pies or lists. */
  function glancePanel(pids, key) {
    if (!pids.length) return '';
    const P = pids.map(proj).filter(Boolean);
    const A = S.actions.filter((a) => pids.includes(a.pid) && C.isOpenAction(a));
    const B = S.billing.filter((b) => pids.includes(b.pid));
    const by = (xs, k, opts) => opts.map((v) => [v, xs.filter((x) => (x[k] || opts[0]) === v).length]);
    const amt = O.billingStatus.map((v) => [v, Math.round(B.filter((b) => b.status === v).reduce((t, b) => t + (+b.amount || 0), 0))]);
    const box = (h, inner) => `<div class="glb"><h3>${h}</h3>${inner}</div>`;
    return `<section class="pnl glance"><div class="ph"><h2>At a glance</h2>${chartSwitch(key)}</div><div class="glg">`
      + box('Project health', chart('Project health', by(P, 'health', O.health)))
      + box('Open action items by status', chart('Open action items by status', by(A, 'status', O.actionStatus.filter((x) => C.isOpenAction({ status: x })))))
      + box('Billing by status (amount)', chart('Billing by status', amt, `<ul class="mini">${amt.filter((x) => x[1]).map((x) => `<li><span>${esc(x[0])}</span><span class="n">${esc(money(x[1]))}</span></li>`).join('')}</ul>`, moneyShort))
      + '</div></section>';
  }

  /* ---------- widgets on lists (portfolio, customer view, programs) ---------- */

  const listMode = { portfolio: 'table', cust: 'widgets', programs: 'widgets' };
  try { Object.assign(listMode, JSON.parse(localStorage.getItem('dd-lmode') || '{}')); } catch (e) { /* storage blocked */ }
  const lmodeSwitch = (page) => { const w = listMode[page] === 'widgets'; return `<div class="pmseg sm noprint" role="group" aria-label="Show as"><button data-lmode="${page}:table" aria-pressed="${!w}" class="${w ? '' : 'on'}">List</button><button data-lmode="${page}:widgets" aria-pressed="${w}" class="${w ? 'on' : ''}">Widgets</button></div>`; };
  /** One card per project with a quick summary; selecting it opens the project. Customer view shows only shared, non-financial figures. */
  function projectWidgets(ps) {
    if (!ps.length) return '<p class="empty">No projects.</p>';
    const line = (k, v) => `<li><span>${k}</span><span class="n">${v}</span></li>`;
    return `<div class="wgrid" role="list" aria-label="Projects">${ps.map((p) => {
      const A = S.actions.filter((a) => a.pid === p.id && visible('actions', a)), st = stats(p.id);
      const nm = S.milestones.filter((m) => m.pid === p.id && visible('milestones', m) && C.isOpenMilestone(m) && C.isDate(m.forecast)).sort((a, b) => a.forecast.localeCompare(b.forecast))[0];
      const late = A.filter(actLate).length;
      return `<article class="wcard" role="listitem"><div class="wh"><button type="button" class="wtrig" data-go="p-${esc(p.id)}">${esc(p.name)}</button>${cust ? '' : pill(healthClass(p.health), p.health || 'Green')}<span class="cs-i wgo" aria-hidden="true">Open ⤢</span></div>`
        + `<ul class="wl">${cust ? '' : line('Customer', esc(p.customer || '–'))}${line('Next milestone', nm ? esc(nm.name) + ' · ' + fd(nm.forecast) : '–')}${line('Open action items', A.filter(C.isOpenAction).length)}${line('Overdue', late ? pill('p-bad', late) : 0)}`
        + (cust ? '' : line('Billing slipped', st.slipAmt ? esc(moneyShort(st.slipAmt)) : 'On plan') + line('High risks', st.risk)) + '</ul></article>';
    }).join('')}</div>`;
  }

  /* ---------- programs ---------- */

  const programs = () => S.settings.programs || [];
  const prog = (id) => programs().find((g) => g.id === Number(id));
  const progPids = (g) => g.pids.filter((id) => proj(id));
  const worstHealth = (ps) => (ps.some((p) => p.health === 'Red') ? 'Red' : ps.some((p) => p.health === 'Amber') ? 'Amber' : 'Green');
  const progDraft = {}; // program id -> { health, note } typed but not saved
  const progPickOpen = new Set(); // program ids with "Choose projects" open
  function programsView() {
    const G = programs();
    const card = (g) => {
      const ids = progPids(g), st = stats(ids), ps = ids.map(proj);
      const line = (k, v) => `<li><span>${k}</span><span class="n">${v}</span></li>`;
      return `<article class="wcard" role="listitem"><div class="wh"><button type="button" class="wtrig" data-go="prog-${g.id}">${esc(g.name)}</button>${pill(healthClass(g.health), g.health)}<span class="cs-i wgo" aria-hidden="true">Open ⤢</span></div><ul class="wl">`
        + line('Projects', ids.length) + line('Project health', ['Red', 'Amber', 'Green'].map((h) => ps.filter((p) => (p.health || 'Green') === h).length + ' ' + h.toLowerCase()).join(' · '))
        + line('Billing slipped', st.slipAmt ? esc(moneyShort(st.slipAmt)) : 'On plan') + line('Overdue action items', st.actOver ? pill('p-bad', st.actOver) : 0) + line('High risks', st.risk) + '</ul></article>';
    };
    const rows = G.map((g) => { const ids = progPids(g), st = stats(ids); return `<tr class="click" data-go="prog-${g.id}"><td data-l="Program"><a class="rowlink" href="#prog-${g.id}">${esc(g.name)}</a></td><td data-l="Health">${pill(healthClass(g.health), g.health)}</td><td class="n" data-l="Projects">${ids.length}</td><td class="n" data-l="Billing slipped">${st.slipAmt ? esc(money(st.slipAmt)) : '–'}</td><td class="n" data-l="Overdue actions">${st.actOver || '–'}</td><td class="n" data-l="High risks">${st.risk || '–'}</td></tr>`; }).join('');
    return `<div class="head"><div><h1>Programs</h1><p class="sub">Groups of projects with their own status. ${plural(G.length, 'program')}.</p></div><button class="pri" data-newprog="1">+ New program</button></div>`
      + (G.length ? `<section class="pnl"><div class="ph"><h2>All programs</h2>${lmodeSwitch('programs')}</div>` + (listMode.programs === 'widgets' ? `<div class="wgrid" role="list" aria-label="Programs">${G.map(card).join('')}</div>`
        : `<div class="scroll"><table class="stack"><thead><tr><th>Program</th><th>Health</th><th class="n">Projects</th><th class="n">Billing slipped</th><th class="n">Overdue actions</th><th class="n">High risks</th></tr></thead><tbody>${rows}</tbody></table></div>`) + '</section>'
        : '<p class="empty">No programs yet. Select + New program, then choose its projects.</p>');
  }
  function programView(g) {
    const ids = progPids(g), ps = ids.map(proj), st = stats(ids), dr = progDraft[g.id] || {};
    const log = g.healthLog.slice().reverse(), last = log[0];
    const opts = O.health.map((h) => `<option${(dr.health || g.health) === h ? ' selected' : ''}>${h}</option>`).join('');
    const members = ps.map((p) => { const s2 = stats(p.id); return `<tr class="click" data-go="p-${esc(p.id)}"><td data-l="Project"><a class="rowlink" href="#p-${esc(p.id)}">${esc(p.name)}</a><span class="cs-i"> · ${esc(p.customer || '')}</span></td><td data-l="Health">${pill(healthClass(p.health), p.health || 'Green')}</td><td class="n" data-l="Billing slipped">${s2.slipAmt ? esc(money(s2.slipAmt)) : '–'}</td><td class="n" data-l="Overdue actions">${s2.actOver || '–'}</td><td class="n" data-l="High risks">${s2.risk || '–'}</td></tr>`; }).join('');
    return `<a href="#programs" class="crumb">← Programs</a><div class="head"><div><h1>${esc(g.name)}</h1><p class="sub">${pill(healthClass(g.health), g.health)} ${plural(ids.length, 'project')}${g.owner ? ' · owner ' + esc(g.owner) : ''}${ids.length ? ' · projects are ' + worstHealth(ps).toLowerCase() + ' at worst' : ''}</p></div><div class="up"><a class="btnlink pri" href="#summary-g${g.id}">Program status</a></div></div>`
      + figs(st, ids)
      + `<section class="pnl" id="s-pghealth"><div class="ph"><h2>Program health ${pill(healthClass(g.health), g.health)}</h2></div><p class="hnow">${last ? `${esc(last.note)} <span class="cs-i">· ${esc(when(last.at))}${last.by ? ' · ' + esc(last.by) : ''}</span>` : '<span class="cs-i">No program health updates yet.</span>'}</p>`
      + `<div class="up"><label>Health <select id="pg-h" data-pg="${g.id}">${opts}</select></label><label style="flex:1 1 20em">Comment (required) <input id="pg-note" data-pg="${g.id}" value="${esc(dr.note || '')}" placeholder="What changed and why"></label><button class="pri" data-pghsave="${g.id}">Update program health</button></div>`
      + `<details class="hhist"><summary>Health history (${log.length})</summary><ul class="hlog">${log.map((h) => `<li><div class="hl-top">${pill(healthClass(h.health), h.health)}<span class="cs-i">${esc(when(h.at))}${h.by ? ' · ' + esc(h.by) : ''}</span></div><div>${esc(h.note)}</div></li>`).join('') || '<li class="cs-i">None yet.</li>'}</ul></details></section>`
      + glancePanel(ids, 'prog')
      + `<section class="pnl"><div class="ph"><h2>Projects in this program</h2></div><div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Health</th><th class="n">Billing slipped</th><th class="n">Overdue actions</th><th class="n">High risks</th></tr></thead><tbody>${members || '<tr><td class="empty" colspan="5">No projects yet. Choose them below.</td></tr>'}</tbody></table></div>`
      + `<details class="hhist" data-pgpick="${g.id}"${!ids.length || progPickOpen.has(g.id) ? ' open' : ''}><summary>Choose projects (${ids.length} of ${S.projects.length})</summary><div class="up" style="margin-top:6px">${S.projects.map((p) => `<label class="fchip"><input type="checkbox" data-pgp="${esc(p.id)}" data-pg="${g.id}"${ids.includes(p.id) ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}</div></details></section>`
      + `<section class="pnl"><h2>Program details</h2><div class="grid2"><div><label for="pg-name">Program name</label><input id="pg-name" data-pgk="name" data-pg="${g.id}" value="${esc(g.name)}"></div><div><label for="pg-owner">Owner</label><input id="pg-owner" data-pgk="owner" data-pg="${g.id}" value="${esc(g.owner)}"></div></div>`
      + `<div style="margin-top:10px"><label for="pg-notes">Notes</label><textarea id="pg-notes" data-pgk="notes" data-pg="${g.id}" rows="3">${esc(g.notes)}</textarea></div><p class="up"><button class="x" data-pgdel="${g.id}">Delete program</button><span class="cs-i">Deleting a program keeps its projects.</span></p></section>`;
  }
  const saveProgs = (list) => { S.settings = C.normalizeSettings(Object.assign({}, S.settings, { programs: list })); save(); };

  function portfolio() {
    if (cust) return customerHome();
    if (!S.projects.length) {
      return '<div class="head"><div><h1>No projects yet</h1><p class="sub">Add your first project, or load the sample projects to look around.</p></div></div>'
        + '<p class="up"><button class="pri" id="addP">+ New project</button><button id="loadSample">Load sample projects</button></p>';
    }
    const st = stats(null);
    const shown = S.projects.filter((p) => inType(p.id));
    const people = (k) => [...new Map(S.projects.filter((p) => String(p[k] || '').trim()).map((p) => [lc(p[k]).trim(), String(p[k]).trim()])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const fsel = (id, k, l) => `<label>${l} <select id="${id}"><option value="">Everyone</option>${people(k).map(([v, n]) => `<option value="${esc(v)}"${v === pf[k] ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
    const filtered = pf.pm || pf.rvp || pf.q.trim();
    const filters = `<div class="up auditf fbar">${fsel('fl-pm', 'pm', 'Operations project manager')}${fsel('fl-rvp', 'rvp', 'RVP')}<label style="flex:1 1 14em">Find a project <input id="fl-q" type="search" value="${esc(pf.q)}" placeholder="Name, customer, operations PM, RVP, Oracle number…"></label>${filtered ? '<button class="x" id="fl-clear">Clear filters</button>' : ''}</div>`;
    const title = st.slipN
      ? `${moneyShort(st.slipAmt)} of billing has slipped across ${st.slipProjects} project${st.slipProjects === 1 ? '' : 's'}`
      : 'All billing is on plan';
    const tabs = ['All', ...O.projectType].map((k) => {
      const n = k === 'All' ? S.projects.length : S.projects.filter((p) => p.ptype === k).length;
      return `<button role="tab" aria-selected="${k === ptype}" class="tab${k === ptype ? ' on' : ''}" data-pt="${esc(k)}">${esc(k)} <span>${n}</span></button>`;
    }).join('');
    const slug = (t) => String(t || 'none').replace(/[^A-Za-z]/g, '') || 'none';
    const rowFor = (p) => {
      const s = stats(p.id);
      return `<tr class="click gp-${slug(p.ptype)}" data-go="p-${esc(p.id)}"><td data-l="Project"><a class="rowlink" href="#p-${esc(p.id)}">${esc(p.name)}</a><span class="cs-i" title="${esc(p.oracle ? 'Oracle ' + p.oracle : '')}"> · ${esc(p.customer)}</span></td>`
        + `<td data-l="Type">${esc(p.ptype || '–')}</td><td data-l="Ops PM / RVP" class="nw">${tx(p.pm)}${p.rvp ? ` <span class="cs-i">· ${esc(p.rvp)}</span>` : ''}</td><td data-l="Health">${healthBtn(p)}</td>`
        + `<td class="n" data-l="Billing slipped">${s.slipAmt ? esc(money(s.slipAmt)) : '–'}</td><td class="n" data-l="Revenue gap">${s.gap ? esc(money(s.gap)) : '–'}</td>`
        + `<td class="n" data-l="Overdue actions">${s.actOver || '–'}</td><td class="n" data-l="High risks">${s.risk || '–'}</td>`
        + `<td class="n" data-l="Billed vs revenue">${(() => { const v = bvrFor(p.id); return v.variance == null ? '–' : `${pct(v.billPct)} / ${pct(v.revPct)} ${bvrPill(v)}`; })()}</td></tr>`;
    };
    // Grouped by project type, each group with its own colour.
    const groups = [...O.projectType, ''].map((t) => [t, shown.filter((p) => (O.projectType.includes(p.ptype) ? p.ptype : '') === t)]).filter(([, ps]) => ps.length);
    const rows = groups.map(([t, ps]) => {
      const key = `pf||${t}`, open = !folded.has(key), red = ps.filter((p) => p.health === 'Red').length;
      return `<tr class="gh g-${slug(t)}"><td colspan="9"><button class="ghb" data-fold="${esc(key)}" aria-expanded="${open}"><i class="chev" aria-hidden="true"></i>${esc(t || 'No type')} <span class="ghn">${plural(ps.length, 'project')}</span>${red ? pill('p-bad', red + ' red') : ''}</button></td></tr>` + (open ? ps.map(rowFor).join('') : '');
    }).join('');
    const who = [pf.pm && people('pm').find(([v]) => v === pf.pm), pf.rvp && people('rvp').find(([v]) => v === pf.rvp)].filter(Boolean).map(([, n]) => n);
    return `<div class="head"><div><h1>${esc(title)}</h1><p class="sub">${ptype === 'All' ? 'Portfolio' : esc(ptype) + ' projects'}${who.length ? ' for ' + esc(who.join(' and ')) : ''}: ${plural(shown.length, 'project')} · as of ${esc(fmtDate(today))}</p></div><button class="pri" id="addP">+ New project</button></div>`
      + `<div class="tabs" role="tablist" aria-label="Project type">${tabs}</div><div role="tabpanel">${figs(st, null)}`
      + glancePanel(shown.map((p) => p.id), 'portfolio')
      + (listMode.portfolio === 'widgets' ? `<section class="pnl"><div class="ph"><h2>Projects</h2>${lmodeSwitch('portfolio')}</div>${filters}${projectWidgets(shown)}</section>` : '')
      + (listMode.portfolio === 'widgets' ? '' : `<section class="pnl"><div class="ph"><h2>Projects</h2>${lmodeSwitch('portfolio')}</div>${filters}<div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Type</th><th>Ops PM / RVP</th><th>Health</th><th class="n">Billing slipped</th><th class="n">Revenue gap</th><th class="n">Overdue actions</th><th class="n">High risks</th><th class="n">Billed / revenue</th></tr></thead><tbody>${rows || `<tr><td class="empty" colspan="9">${filtered ? 'No projects match these filters.' : 'No projects of this type.'}</td></tr>`}</tbody></table></div></section>`)
      + bvrPanel(null)
      + `<section class="pnl"><div class="ph"><h2>Billing runway</h2>${legend}</div>${runway(null)}</section></div>`;
  }

  /* ---------- billing vs revenue ---------- */

  const bvrFor = (pid) => {
    const f = pidFilter(pid);
    return C.billingVsRevenue(S.billing.filter(f), S.revenue.filter(f));
  };
  const pct = (x) => (x == null ? '–' : Math.round(x) + '%');
  function bvrText(v) {
    if (v.variance == null) return 'Add billing amounts and planned revenue to compare them.';
    const pts = Math.abs(Math.round(v.variance));
    if (pts < 1) return 'Billing and revenue are in step.';
    return v.variance > 0
      ? `Billing is ${pts} points ahead of revenue: ${money(v.unearned)} billed but not yet recognized.`
      : `Revenue is ${pts} points ahead of billing: ${money(v.unbilled)} recognized but not yet billed.`;
  }
  const bvrPill = (v) => (v.variance == null ? '' : pill(v.level === 'bad' ? 'p-bad' : v.level === 'amb' ? 'p-amb' : 'p-ok', `${v.variance > 0 ? '+' : v.variance < 0 ? '−' : ''}${Math.abs(Math.round(v.variance))} pts`));
  /** Year-to-date and inception-to-date actual revenue per month of a project (recomputed per render pass). */
  let revTDCache = new Map(); // cleared on every render, since rows are edited in place
  function revTD(pid) {
    if (!revTDCache.has(pid)) revTDCache.set(pid, C.revenueToDate(S.revenue.filter((x) => x.pid === pid), S.settings));
    return revTDCache.get(pid);
  }
  /** Revenue recognized so far: inception to date and this fiscal year to date (actuals only). */
  function revToDateLine(pid) {
    const R = S.revenue.filter(pidFilter(pid));
    if (!R.length) return '';
    const itd = C.revenueITD(R);
    const fy = C.fiscalQuarter(today, S.settings);
    const fyStartP = (() => { const st = S.settings.fyStart || 2, [y, m] = today.split('-').map(Number); const sy = m >= st ? y : y - 1; return sy + '-' + String(st).padStart(2, '0'); })();
    const ytd = C.revenueITD(R.filter((r) => String(r.period) >= fyStartP && String(r.period) <= today.slice(0, 7)));
    return `<div class="rtd"><div><em>Revenue ITD</em><b>${esc(money(itd))}</b><span class="cs-i">actual, inception to date</span></div><div><em>Revenue YTD</em><b>${esc(money(ytd))}</b><span class="cs-i">actual, ${esc(fy ? 'FY' + String(fy.fy).slice(-2) : 'this fiscal year')} to date</span></div></div>`;
  }
  function bvrPanel(pid) {
    const v = bvrFor(pid);
    const bar = (label, p, detail) => `<div class="br"><span>${label}</span><div class="tr"><i style="width:${Math.min(100, p || 0).toFixed(1)}%"></i></div><span class="v"><b>${pct(p)}</b> · ${esc(detail)}</span></div>`;
    return `<section class="pnl bvr bvr-${v.level || 'none'}" id="s-bvr"><div class="ph"><h2>Billing vs revenue</h2>${bvrPill(v)}</div>`
      + revToDateLine(pid)
      + `<div class="bars">${bar('Billing completed', v.billPct, `${money(v.billed)} of ${money(v.billTotal)} invoiced`)}${bar('Revenue recognized', v.revPct, `${money(v.recognized)} of ${money(v.revTotal)} planned`)}</div>`
      + `<p class="verdict">${esc(bvrText(v))}</p><p class="cs" style="margin:0">Variance is billing % minus revenue %; 5 points or more is amber, 10 or more is red.</p></section>`;
  }

  function finTemplateButton() { return '<button class="x" id="fintpl">Copy sheet headers</button>'; }

  /** Billing and revenue source panel, sample mode (SharePoint URL plus a picked copy of the file). */
  /** The default finance workbook, when one is set for this workspace (a synced path) or this browser (sample mode link). */
  const defFin = () => { const f = S.settings.finSrc; return f && (WS ? f.rel || f.local : f.path) ? f : null; };
  const uploadCopy = (p) => `<label class="upb sec" title="Read a downloaded copy once; the link, if any, stays as it is">Upload a file<input type="file" class="vh" id="fin" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls"></label>`;
  const chgLine = (p) => (p.chgLog || []).length ? `<p class="lowp"><button class="tl" data-chglog="${esc(p.id)}">Download the change log (${plural(p.chgLog.length, 'change')})</button><span class="cs-i"> · every value an upload or refresh changed, with old and new values</span></p>` : '';
  function srcPanelDemo(p) {
    const nb = S.billing.filter((b) => b.pid === p.id).length, nr = S.revenue.filter((r) => r.pid === p.id).length;
    const head = '<h2>Billing and revenue source</h2>';
    if (p.src && !p.srcEdit) {
      const url = C.safeUrl(p.src);
      const link = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--blue);overflow-wrap:anywhere">${esc(url)}</a>` : `<span style="overflow-wrap:anywhere">${esc(p.src)}</span>`;
      return `<section class="pnl" id="s-fin"><div class="srcstrip"><div><h2>Workbook ${pill('p-ok', 'Linked')}</h2><div class="cs" style="overflow-wrap:anywhere">${link}</div>`
        + `<div class="cs">${p.srcRead ? `Last read ${esc(p.srcRead)} from ${esc(p.srcFile || 'the file')}` : 'Not read yet'} · ${nb} billing milestones · ${nr} revenue months · sample mode asks you to pick the downloaded file</div>${mapSummary(p)}</div>`
        + `<div class="up"><label class="upb">Refresh from file<input type="file" class="vh" id="fin" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls"></label><label class="upb sec">Map columns<input type="file" class="vh" id="finmapf" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls"></label><button data-srcedit="${esc(p.id)}">Change path</button><button class="x" data-unlink="${esc(p.id)}">Unlink</button>${finTemplateButton()}</div></div>`
        + `${busyLine(p)}<p id="finmsg" class="sub" role="status"></p>${chgLine(p)}</section>`;
    }
    return `<section class="pnl" id="s-fin">${head}<p class="sub" style="margin-top:0">Paste the SharePoint link to this project's billing and revenue workbook. Sheets named Billing and Revenue are read as they are; for any other layout, such as a finance sheet covering many projects, you pick the columns. The file is read on this PC only.</p>`
      + `<div class="up"><input id="srcpath" type="url" aria-label="SharePoint link to the workbook" placeholder="https://yourcompany.sharepoint.com/sites/…/Project financials.xlsx" value="${esc(p.src || (S.settings.finSrc && S.settings.finSrc.path) || '')}" style="flex:1 1 22em"><label class="upb sec" title="Choose the workbook on this PC (for example in your OneDrive-synced SharePoint folder); it is read and linked">Browse…<input type="file" class="vh" id="finbrowse" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls"></label><button class="pri" data-srcsave="${esc(p.id)}">Link file</button>${p.src ? `<button class="x" data-srccancel="${esc(p.id)}">Cancel</button>` : ''}${uploadCopy(p)}</div><p id="srcmsg" class="sub" role="status"></p>${busyLine(p)}<p id="finmsg" class="sub" role="status"></p>${chgLine(p)}</section>`;
  }

  /** Billing and revenue source panel, workspace mode (a synced file inside the shared folder). */
  function srcPanelWS(p) {
    const head = '<h2>Billing and revenue source</h2>', err = srcErr[p.id];
    const nb = S.billing.filter((b) => b.pid === p.id).length, nr = S.revenue.filter((r) => r.pid === p.id).length;
    if (!p.srcRel && !p.srcLocal) {
      return `<section class="pnl" id="s-fin">${head}<p class="sub" style="margin-top:0">Choose this project's billing and revenue workbook from your synced SharePoint folder. Sheets named Billing and Revenue are read as they are; for any other layout, such as a finance sheet covering many projects, you pick the columns. The file is read on this PC only and re-read whenever it changes.</p>`
        + `<div class="up">${defFin() ? `<button class="pri" data-usedef="${esc(p.id)}">Use the finance workbook (${esc(defFin().file)})</button><button data-pickfin="${esc(p.id)}">Browse for another file…</button>` : `<button class="pri" data-pickfin="${esc(p.id)}">Browse for the workbook…</button>`}${uploadCopy(p)}${finTemplateButton()}</div>${busyLine(p)}<p id="finmsg" class="sub" role="status"></p>${chgLine(p)}</section>`;
    }
    return `<section class="pnl" id="s-fin"><div class="srcstrip"><div><h2>Workbook ${err ? pill('p-bad', 'Problem') : pill('p-ok', 'Linked')}</h2><div class="cs"><b style="overflow-wrap:anywhere">${esc(p.srcRel || p.srcFile)}</b>${p.srcRel ? ` in ${esc(wsName)}` : ' (outside the workspace folder, so each laptop chooses it once)'}${p.srcDefault ? ' · the default finance workbook (change it in <a href="#settings">Settings</a>)' : ''}</div>`
      + `<div class="cs">${p.srcRead ? `Last read ${esc(p.srcRead)}` : 'Not read yet'} · ${nb} billing milestones · ${nr} revenue months · checked every 20 seconds</div>${mapSummary(p)}</div>`
      + `<div class="up"><button data-readfin="${esc(p.id)}">Refresh now</button><button data-finmap="${esc(p.id)}">Map columns</button><button data-pickfin="${esc(p.id)}">Change file (browse)…</button>${uploadCopy(p)}<button class="x" data-unlink="${esc(p.id)}">Unlink</button>${finTemplateButton()}</div></div>`
      + (err ? `<p class="sub err" role="alert">${esc(err)}</p>` : '') + `${busyLine(p)}<p id="finmsg" class="sub" role="status"></p>${chgLine(p)}</section>`;
  }

  const PTABS = [['overview', 'Overview'], ['financials', 'Financials'], ['delivery', 'Delivery'], ['actions', 'Actions & risks'], ['ops', 'Activities & versions'], ['handover', 'Checklist'], ['people', 'Details & setup']];
  // Customer view: no financials, and the last tab holds only the customer stakeholders.
  const PTABS_CUST = [['overview', 'Overview'], ['delivery', 'Delivery'], ['invoicing', 'Invoicing'], ['actions', 'Actions & risks'], ['ops', 'Activities'], ['people', 'Stakeholders']];
  const SEC_TAB = { 's-bvr': 'overview', 's-health': 'overview', 's-fin': 'financials', 's-billing': 'financials', 's-revenue': 'financials', 's-milestones': 'delivery', 's-delays': 'delivery', 's-actions': 'actions', 's-risks': 'actions', 's-contacts': 'people', 's-details': 'people', 's-activities': 'ops', 's-upgrades': 'ops', 's-handover': 'handover', 's-systems': 'people', 's-invoice': 'people' };
  const projTab = {};   // project id -> open tab (this browser only)
  const healthDraft = {}; // project id -> { health, note } typed but not saved yet

  /** Long local date and time for history entries, e.g. "Dec 7, 2026, 9:05 AM". */
  const when = (iso) => { const d = new Date(iso); return isNaN(d) ? String(iso || '') : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };

  /** Health with a required comment; every update is kept with its timestamp. */
  function healthPanel(p) {
    const log = (p.healthLog || []).slice().reverse();
    const items = log.map((h) => `<li><div class="hl-top">${pill(healthClass(h.health), h.health)}${h.from && h.from !== h.health ? `<span class="cs-i">from ${esc(h.from)}</span>` : ''}<span class="cs-i">${esc(when(h.at))}${h.by ? ' · ' + esc(h.by) : ''}</span></div><div>${esc(h.note)}</div></li>`).join('');
    const last = log[0];
    return `<section class="pnl" id="s-health"><div class="ph"><h2>Project health ${pill(healthClass(p.health), p.health || 'Green')}</h2><button data-health="${esc(p.id)}">Update health</button></div>`
      + `<p class="hnow">${last ? `${esc(last.note)} <span class="cs-i">· ${esc(when(last.at))}${last.by ? ' · ' + esc(last.by) : ''}</span>` : '<span class="cs-i">No health updates yet.</span>'}</p>`
      + `<details class="hhist"><summary>Health history (${log.length})</summary><ul class="hlog">${items || '<li class="cs-i">No health updates recorded yet.</li>'}</ul></details></section>`;
  }

  /** One-time Excel import, kept small and out of the way. */
  /** Template links: the standard one, and the project's own sheet format when it was kept at import. */
  const tplLinks = (coll, pid, cls) => {
    const b = (mine, l) => `<button class="${cls}" data-tpl="${coll}" data-pid="${esc(pid)}"${mine ? ' data-mine="1"' : ''}>${l}</button>`;
    return keptLayout(proj(pid), coll) ? b(true, 'Template in my format') + (cls === 'tl' ? '<span aria-hidden="true">·</span>' : '') + b(false, 'Standard template') : b(false, 'Download template');
  };
  const lowImport = (id, pid, coll) => cust ? '' : `<p class="lowp"><label class="tl">One-time import from Excel<input type="file" class="vh" id="${id}" data-pid="${esc(pid)}" accept=".xlsx,.xlsm,.xls,.csv"></label><span aria-hidden="true">·</span>${tplLinks(coll, pid, 'tl')}<span id="${id}msg" role="status"></span></p>`;

  /** Filters above a project's action register: owner organization and responsible group. */
  function actionFilters(p) {
    const f = actF[p.id] || (actF[p.id] = { org: '', group: '' });
    const all = S.actions.filter((a) => a.pid === p.id && visible('actions', a));
    const n = all.filter((r) => shownRow('actions', r)).length;
    const owners = [...new Map(all.flatMap((a) => C.ownerList(a.owner)).map((x) => [lc(x), x])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const quick = f.owner || f.severity || f.urgency || f.open;
    return colFilterBar('actions', p.id)
      + (quick ? `<div class="up auditf fbar"><span class="cs-i">From the open-items counts: showing ${n} of ${all.length}${[f.open ? 'open' : '', f.owner ? 'owner ' + esc((owners.find(([k2]) => k2 === f.owner) || [])[1] || 'unassigned') : '', f.severity ? 'severity ' + esc(f.severity) : '', f.urgency ? 'priority ' + esc(f.urgency) : ''].filter(Boolean).map((x) => ' · ' + x).join('')}</span><button class="x" id="ai-clear" data-pid="${esc(p.id)}">Clear</button></div>` : '')
      + openBreakdown(p, all);
  }

  /** Open action items counted by priority, severity and owner; each count filters the register. */
  function openBreakdown(p, all) {
    const open = all.filter(C.isOpenAction), f = actF[p.id] || {};
    if (!open.length) return '';
    const cell = (k, v, label, n) => `<li><button class="rowbtn${f[k] === v && f.open ? ' on' : ''}" data-aik="${k}" data-aiv="${esc(v)}" data-pid="${esc(p.id)}" aria-pressed="${f[k] === v && !!f.open}">${label}</button><span class="n">${n}</span></li>`;
    const by = (key, opts) => opts.map((v) => [v, open.filter((a) => a[key] === v).length]).filter(([, n]) => n);
    const ownerCounts = [...open.reduce((m, a) => { for (const o of C.ownerList(a.owner).length ? C.ownerList(a.owner) : ['Unassigned']) { const k = o === 'Unassigned' && !C.ownerList(a.owner).length ? '~none' : lc(o); m.set(k, [o, (m.get(k) || [o, 0])[1] + 1]); } return m; }, new Map()).entries()]
      .sort((a, b) => b[1][1] - a[1][1] || a[1][0].localeCompare(b[1][0]));
    const sev = by('severity', O.severity), pri = by('urgency', O.urgency);
    const attrs = (k, v) => `data-aik="${k}" data-aiv="${esc(v)}" data-pid="${esc(p.id)}" aria-pressed="${f[k] === v && !!f.open}"${f[k] === v && f.open ? ' data-on="1"' : ''}`;
    const priL = `<ul class="mini">${pri.map(([v, n]) => cell('urgency', v, (v === 'High' ? pill('p-bad', v) : v === 'Medium' ? pill('p-amb', v) : pill('p-mut', v)), n)).join('')}</ul>`;
    const sevL = `<ul class="mini">${sev.map(([v, n]) => cell('severity', v, (v === 'Critical' ? pill('p-bad', v) : v === 'High' ? pill('p-amb', v) : pill('p-mut', v)), n)).join('')}</ul>`;
    const ownL = `<ul class="mini">${ownerCounts.map(([k, [name, n]]) => cell('owner', k, esc(name), n)).join('')}</ul>`;
    return `<details class="obk" id="obk"${obkOpen ? ' open' : ''}><summary>Open items: ${open.length} <span class="cs-i">by priority, severity and owner</span></summary><div class="ph" style="margin:4px 0 0">${chartSwitch('obk')}</div><div class="obk-g">`
      + `<div><h3>By priority</h3>${chart('Open items by priority', pri.map(([v, n]) => [v, n, null, attrs('urgency', v)]), priL)}</div>`
      + `<div><h3>By severity</h3>${chart('Open items by severity', sev.map(([v, n]) => [v, n, null, attrs('severity', v)]), sevL)}</div>`
      + `<div><h3>By owner</h3>${chart('Open items by owner', ownerCounts.map(([k, [name, n]]) => [name, n, null, attrs('owner', k)]), ownL)}</div>`
      + `</div><p class="cs">Select a count or a name to list those open items in the action register; select it again to clear.</p></details>`;
  }
  let obkOpen = true;

  function project(p) {
    const st = stats(p.id);
    const tabsList = cust ? PTABS_CUST.filter(([k]) => k !== 'invoicing' || cvo().invoicing) : PTABS;
    const tab = tabsList.some(([k]) => k === projTab[p.id]) ? projTab[p.id] : 'overview';
    const useWidgets = projMode === 'widgets';
    const wid = useWidgets && tabsList.some(([k]) => k === projWid[p.id]) ? projWid[p.id] : null;
    document.body.classList.toggle('wfull', !!wid);
    const field = (k, l, type) => `<div><label for="pf-${k}">${esc(l)}</label>${type === 'money'
      ? `<input id="pf-${k}" data-e="projects" data-id="${esc(p.id)}" data-k="${k}" type="text" inputmode="decimal" class="money" value="${p[k] === '' || p[k] == null ? '' : esc(money(p[k]))}">`
      : EMAIL_KEYS.has(k) ? `<div class="cpw"><input id="pf-${k}" data-e="projects" data-id="${esc(p.id)}" data-k="${k}" type="${type || 'text'}" value="${esc(p[k] == null ? '' : p[k])}">${cpyFrom('pf-' + k, l.toLowerCase())}</div>`
      : `<input id="pf-${k}" data-e="projects" data-id="${esc(p.id)}" data-k="${k}" type="${type || 'text'}" value="${esc(p[k] == null ? '' : p[k])}">`}</div>`;
    const select = (k, l, opts, blankLabel) => `<div><label for="pf-${k}">${esc(l)}</label><select id="pf-${k}" data-e="projects" data-id="${esc(p.id)}" data-k="${k}">${(blankLabel ? [''] : []).concat(opts).map((o) => `<option value="${esc(o)}"${o === (p[k] || '') ? ' selected' : ''}>${o ? esc(o) : esc(blankLabel)}</option>`).join('')}</select></div>`;
    const badge = cust ? {} : { financials: st.ovN, delivery: st.msLate, actions: st.actOver + st.risk,
      ops: S.activities.filter((a) => a.pid === p.id && actLateOps(a)).length, handover: S.handover.filter((h) => h.pid === p.id && hoLate(h)).length };
    const tabs = tabsList.map(([k, l]) => `<button role="tab" aria-selected="${k === tab}" class="tab${k === tab ? ' on' : ''}" data-ptab="${k}" data-pid="${esc(p.id)}">${l}${badge[k] ? `<span class="bdg" title="Needs attention">${badge[k]}</span>` : ''}</button>`).join('');
    const people = [p.dm ? 'Operations PM ' + esc(p.dm) : '', !cust && p.rvp ? 'RVP ' + esc(p.rvp) : ''].filter(Boolean).join(' · ');
    const head = `<a href="#portfolio" class="crumb">← ${cust ? esc(cust) : 'Portfolio'}</a><div class="head"><div><h1>${esc(p.name)}</h1>`
      + (cust
        ? `<p class="sub">${esc(p.customer || '')}${people ? ' · ' + people : ''}</p></div><div class="up noprint">${modeSwitch(p.id)}<button data-crm="${esc(p.id)}">Email this report</button></div></div>${custHiddenBar(p.id)}`
        : `<p class="sub">${healthBtn(p)} ${esc(p.customer || 'No customer')} · ${esc(p.ptype || 'No type')}${people ? ' · ' + people : ''}</p>`
          + `<p class="cs">Oracle ${esc(p.oracle || '–')} · Dynamics ${esc(p.dyn || '–')} · Delivery funding ${p.funding ? esc(money(p.funding)) : '–'}</p></div>`
          + `<div class="up">${modeSwitch(p.id)}<a href="#summary-${esc(p.id)}" class="btnlink">Summary</a><a href="#search" class="btnlink" data-ksearch="${esc(p.id)}">Search this project</a></div></div>`
          + undoBar(p) + attnBar(p) + invoiceBar(p) + figs(st, p.id))
      + (useWidgets ? '' : `<div class="tabs" role="tablist" aria-label="Project sections">${tabs}</div>`);
    const bodyFor = (tab) => {
    let body = '';
    if (tab === 'overview') {
      const late = S.actions.filter((a) => a.pid === p.id && visible('actions', a) && actLate(a)).sort((a, b) => String(a.due).localeCompare(String(b.due))).slice(0, 5);
      const risks = S.risks.filter((k) => k.pid === p.id && visible('risks', k) && k.status !== 'Closed' && (k.impact === 'High' || k.prob === 'High')).slice(0, 5);
      const li = (e, r, right) => `<li><button class="rowbtn" data-edit="${e}" data-id="${esc(r.id)}">${esc(rowLabel(e, r))}</button><span>${right}</span></li>`;
      const o = cust ? cvo() : { runway: true, invoicing: true, risks: true, callout: false };
      const callout = cust && o.risks && o.callout ? S.risks.filter((k) => k.pid === p.id && visible('risks', k) && k.status !== 'Closed') : [];
      const allA = S.actions.filter((a) => a.pid === p.id && visible('actions', a));
      body = (cust ? '' : healthPanel(p) + bvrPanel(p.id))
        + (allA.some(C.isOpenAction) ? `<section class="pnl" id="s-openitems">${openBreakdown(p, allA)}</section>` : '')
        + (callout.length ? `<section class="pnl callout" id="s-callout"><h2>Risks we're calling out</h2><ul class="mini">${callout.map((k) => li('risks', k, `<span class="cs-i">${esc(k.mitigation || k.owner || '')}</span> <span class="cs-i">Impact</span> ${lvl(k.impact)}`)).join('')}</ul></section>` : '')
        + `<div class="cols2"><section class="pnl"><h2>Overdue actions</h2><ul class="mini">${late.map((a) => li('actions', a, `${tx(a.owner)} ${pill('p-bad', daysBetween(a.due, today) + 'd late')}`)).join('') || '<li class="cs-i">None overdue.</li>'}</ul></section>`
        + (o.risks && !callout.length ? `<section class="pnl"><h2>High risks</h2><ul class="mini">${risks.map((k) => li('risks', k, '<span class="cs-i">Impact</span> ' + lvl(k.impact))).join('') || '<li class="cs-i">No open high risks.</li>'}</ul></section>` : '') + '</div>'
        + (o.runway ? `<section class="pnl"><div class="ph"><h2>Delivery runway</h2>${legend}</div>${runway(p.id, true)}</section>` : '')
        + (o.invoicing ? `<section class="pnl"><div class="ph"><h2>Billing runway</h2>${legend}</div>${runway(p.id)}</section>` : '');
    } else if (tab === 'financials') {
      body = (WS ? srcPanelWS(p) : srcPanelDemo(p))
        + `<section class="pnl" id="s-billing"><div class="ph"><h2>Billing milestones</h2>${linkedColl(p, 'billing') ? '' : `<div class="up"><label class="upb">Upload from Excel<input type="file" class="vh" id="xlb" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls,.csv"></label>${tplLinks('billing', p.id, 'x')}${exportMenu('billing', p.id)}</div>`}</div><p id="xlbmsg" class="sub" role="status"></p>${colFilterBar('billing', p.id)}${editTable('billing', p.id)}</section>`
        + `<section class="pnl" id="s-revenue"><h2>Revenue by month</h2>${editTable('revenue', p.id)}</section>`;
    } else if (tab === 'delivery') {
      const po = p.planOpts;
      body = `<section class="pnl" id="s-milestones"><div class="ph"><h2>Delivery milestones</h2>${cust ? '' : `<div class="up"><label class="upb sec" title="A Microsoft Project plan saved as Excel, or the plan template">${po && po.file ? 'Re-sync from updated plan' : 'Import project plan'}<input type="file" class="vh" id="xlp" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls,.csv"></label>${tplLinks('milestones', p.id, 'x')}${exportMenu('milestones', p.id)}</div>`}</div>`
        + (cust ? '' : `${po && po.file ? `<p class="cs" style="margin:0 0 8px">Last synced from ${esc(po.file)}${po.at ? ' on ' + esc(fmtAt(po.at)) : ''}${po.by ? ' by ' + esc(po.by) : ''}. Upload the updated plan to re-sync: same columns, matched by task ID, then name.</p>` : ''}<p id="xlpmsg" class="sub" role="status"></p>`) + `${colFilterBar('milestones', p.id)}${editTable('milestones', p.id)}</section>`
        + (cust && !cvo().delays ? '' : `<section class="pnl" id="s-delays"><div class="ph"><h2>Delay tracker</h2><div class="up">${delSelBtn('delays', p.id)}${exportMenu('delays', p.id)}</div></div>`
        + (cust ? '' : '<p class="cs" style="margin:0 0 10px">Moving an open milestone or billing forecast later adds an entry here. + Add delay logs one today: enter the original forecast and the delay is worked out. Use Reset forecast when the date moves again; every change is kept in History. Tick rows to export only those.</p>')
        + `${delayFilters(p.id)}${delayTable(p.id)}</section>`);
    } else if (tab === 'invoicing') {
      body = custBilling(p);
    } else if (tab === 'actions') {
      body = `<section class="pnl" id="s-actions"><div class="ph"><h2>Action items</h2><div class="up">${delSelBtn('actions', p.id)}${exportMenu('actions', p.id)}</div></div>${actionFilters(p)}${editTable('actions', p.id)}${lowImport('xl', p.id, 'actions')}</section>`
        + (cust && !cvo().risks ? '' : `<section class="pnl" id="s-risks"><div class="ph"><h2>Risks</h2><div class="up">${delSelBtn('risks', p.id)}${exportMenu('risks', p.id)}</div></div>${colFilterBar('risks', p.id)}${editTable('risks', p.id)}${lowImport('xlr', p.id, 'risks')}</section>`);
    } else if (tab === 'ops') {
      body = `<section class="pnl" id="s-activities"><div class="ph"><h2>Activity tracker</h2><div class="up">${delSelBtn('activities', p.id)}${exportMenu('activities', p.id)}</div></div>`
        + (cust ? '' : `<p class="cs" style="margin:0 0 10px">Work on each environment, grouped by environment. This project's environments (${esc((p.systems || []).map((x) => sysLabel(p.id, x.name)).join(', ') || 'none yet')}) are set under Details &amp; setup.</p><p class="lowp" style="margin:-6px 0 10px"><button class="tl" data-ptab="people" data-pid="${esc(p.id)}" data-go-sys="1">Edit environments</button></p>`)
        + `${colFilterBar('activities', p.id)}${editTable('activities', p.id)}</section>`
        + (cust ? '' : upgradesPanel(p));
    } else if (tab === 'handover') {
      body = handoverPanel(p);
    } else {
      const mails = S.contacts.filter((c) => c.pid === p.id && visible('contacts', c)).map((c) => C.emailOrBlank(c.email)).filter(Boolean);
      const contacts = `<section class="pnl" id="s-contacts"><div class="ph"><h2>Customer stakeholders</h2><div class="up">${mails.length ? `<button data-copy="${esc(mails.join('; '))}">Copy all emails (${mails.length})</button>` : ''}${delSelBtn('contacts', p.id)}${exportMenu('contacts', p.id)}</div></div><p class="cs" style="margin:0 0 10px">People on the customer side. Type a time zone such as America/Toronto or Asia/Kolkata to see their local time.</p>${colFilterBar('contacts', p.id)}${editTable('contacts', p.id)}</section>`;
      body = cust ? contacts
        : `<section class="pnl" id="s-details"><h2>Project details</h2><div class="grid2">${field('name', 'Project name')}${field('customer', 'Customer')}${select('ptype', 'Project type', O.projectType, 'Choose…')}`
        + `${field('dm', 'Operations project manager')}${field('dmEmail', 'Operations project manager email', 'email')}${rvpField(p)}`
        + `${field('oracle', 'Oracle project number')}${field('dyn', 'Dynamics ID')}`
        + `${field('value', 'Contract value', 'money')}${field('funding', 'Delivery funding', 'money')}${field('start', 'Start', 'date')}${field('end', 'End', 'date')}${field('stake', 'Stakeholder emails (digest)')}`
        + `<div><label>Health</label><div class="dval">${pill(healthClass(p.health), p.health || 'Green')} <button class="tl" data-health="${esc(p.id)}">Update with a comment</button></div></div></div></section>`
        + `<section class="pnl" id="s-groups"><h2>Responsible groups</h2><p class="cs" style="margin:0 0 10px">The teams an action item can be assigned to on this project, one per line, for example RAN integration, Core, Customer IT. Action items pick from this list.</p>`
        + `<textarea id="pf-groups" data-e="projects" data-id="${esc(p.id)}" data-k="groups" rows="4" aria-label="Responsible groups, one per line">${esc((p.groups || []).join('\n'))}</textarea></section>`
        + sysEditor(p)
        + `<section class="pnl" id="s-invoice"><h2>Invoicing</h2><p class="cs" style="margin:0 0 10px">Used in this project's invoice emails. Leave the recipients blank to use the defaults in Settings.</p><div class="grid2">`
        + `${field('po', 'Customer PO number')}${field('invTo', 'Invoice email to', 'email')}${field('invCc', 'Invoice email CC')}</div>`
        + `<details class="hhist"${p.invSubject || p.invBody ? ' open' : ''}><summary>Invoice email template for this project${p.invSubject || p.invBody ? ' (own template)' : ' (using the default)'}</summary>`
        + `<p class="cs">Leave blank to use the template in Settings. Placeholders: {project} {customer} {milestone} {task} {event} {amount} {due} {planned} {oracle} {dynamics} {po} {pm} (operations project manager) {me} {today}</p>`
        + `<div><label for="pf-invSubject">Subject</label><input id="pf-invSubject" data-e="projects" data-id="${esc(p.id)}" data-k="invSubject" value="${esc(p.invSubject || '')}" placeholder="${esc(S.settings.invoiceSubject)}"></div>`
        + `<div style="margin-top:10px"><label for="pf-invBody">Message</label><textarea id="pf-invBody" data-e="projects" data-id="${esc(p.id)}" data-k="invBody" rows="10" placeholder="${esc(S.settings.invoiceBody)}">${esc(p.invBody || '')}</textarea></div>`
        + `<p class="up">${p.invSubject || p.invBody ? `<button class="x" data-invtplclr="${esc(p.id)}">Use the default template again</button>` : `<button class="x" data-invtplcopy="${esc(p.id)}">Start from the default template</button>`}</p></details></section>`
        + remRulesProject(p)
        + contacts
        + `<section class="pnl"><h2>Delete project</h2><p class="cs" style="margin:0 0 10px">Moves the project, with all its milestones, billing, revenue, actions, risks, delays, stakeholders, activities, upgrades and checklist, to <a href="#deleted">Deleted projects</a>. It can be restored there for ${plural(S.settings.trashDays, 'day')}.</p>`
        + (canDeleteProject(p) ? `<button class="x" data-delp="${esc(p.id)}">Delete project</button>` : `<p class="cs-i">Only ${p.createdBy ? esc(userName(p.createdBy)) + ', who created it, or ' : ''}an admin can delete this project.</p>`) + '</section>';
    }
    return body;
    };
    if (useWidgets && wid) {
      // One widget opened full screen: the sidebar and project header step aside; Esc or the back button returns.
      const label = (tabsList.find(([k]) => k === wid) || [])[1];
      const others = tabsList.map(([k, l]) => `<option value="${k}"${k === wid ? ' selected' : ''}>${esc(l)}</option>`).join('');
      return `<div class="wfbar"><button class="pri" data-wback="${esc(p.id)}" title="Back to all widgets (Esc)">← All widgets</button><h1>${esc(p.name)} <span class="cs-i">· ${esc(label)}</span></h1>`
        + `<label class="vh" for="wf-sw">Show another section</label><select id="wf-sw" data-pid="${esc(p.id)}">${others}</select></div>`
        + undoBar(p) + `<div role="region" aria-label="${esc(label)}">${bodyFor(wid)}</div>`;
    }
    return head + (useWidgets ? widgetGrid(p, st, tabsList, badge) : `<div role="tabpanel">${bodyFor(tab)}</div>`);
  }

  /* ---------- project page as widgets ---------- */

  let projMode = 'tabs';
  try { projMode = localStorage.getItem('dd-pmode') === 'widgets' ? 'widgets' : 'tabs'; } catch (e) { /* storage blocked */ }
  const projWid = {}; // project id -> widget open full screen (this browser only)
  /** Leave a full-screen widget and return focus to its card. */
  function closeWidget(pid) {
    const k = projWid[pid]; delete projWid[pid]; drawer = null; render();
    const c = document.querySelector(`[data-wopen="${k}"]`); if (c) { c.scrollIntoView({ block: 'center' }); c.focus({ preventScroll: true }); }
  }
  const setProjMode = (m) => { projMode = m; try { localStorage.setItem('dd-pmode', m); } catch (e) { /* storage blocked */ } };
  const modeSwitch = (pid) => `<div class="pmseg" role="group" aria-label="Project page layout"><button data-pmode="tabs" data-pid="${esc(pid)}" aria-pressed="${projMode !== 'widgets'}" class="${projMode !== 'widgets' ? 'on' : ''}">Tabs</button><button data-pmode="widgets" data-pid="${esc(pid)}" aria-pressed="${projMode === 'widgets'}" class="${projMode === 'widgets' ? 'on' : ''}">Widgets</button></div>`;

  /** A quick summary card for each project section; selecting one opens that section full screen. */
  function widgetGrid(p, st, tabsList, badge) {
    const mine = (coll) => S[coll].filter((x) => x.pid === p.id && visible(coll, x));
    const line = (k, v) => `<li><span>${k}</span><span class="n">${v}</span></li>`;
    const nextOf = (rows, open) => rows.filter((r) => open(r) && C.isDate(r.forecast)).sort((a, b) => a.forecast.localeCompare(b.forecast))[0];
    const M = mine('milestones'), A = mine('actions'), K = mine('risks'), D = mine('delays'), V = mine('activities'), U = mine('upgrades'), H = S.handover.filter((h) => h.pid === p.id), Cs = mine('contacts');
    const nm = nextOf(M, C.isOpenMilestone);
    const openA = A.filter(C.isOpenAction), lateA = A.filter(actLate);
    const hiK = K.filter((k) => k.status !== 'Closed' && (k.impact === 'High' || k.prob === 'High'));
    const cnt = (xs, key, v) => xs.filter((a) => a[key] === v).length;
    const body = {
      overview: () => {
        const last = (p.healthLog || [])[p.healthLog ? p.healthLog.length - 1 : 0];
        return (cust ? '' : `<p>${pill(healthClass(p.health), p.health || 'Green')} ${last ? esc(String(last.note || '').length > 90 ? String(last.note).slice(0, 90) + '…' : String(last.note || '')) : '<span class="cs-i">No health updates yet.</span>'}</p>`)
          + `<ul class="wl">${line('Next milestone', nm ? esc(nm.name) + ' · ' + fd(nm.forecast) : '–')}${line('Open action items', openA.length)}${line('Overdue action items', lateA.length ? pill('p-bad', lateA.length) : 0)}${cust && !cvo().risks ? '' : line('Open high risks', hiK.length)}</ul>`;
      },
      financials: () => {
        const v = bvrFor(p.id);
        return `<ul class="wl">${line('Billing slipped', st.slipN ? esc(moneyShort(st.slipAmt)) + ' · ' + plural(st.slipN, 'milestone') : 'On plan')}${line('Billing overdue', st.ovN ? pill('p-bad', moneyShort(st.ovAmt)) : '–')}${line('Due in 30 days', esc(moneyShort(st.next30)))}${line('Revenue gap', st.gap ? esc(moneyShort(st.gap)) : 'None')}${line('Billed vs recognized', v.variance == null ? '–' : `${pct(v.billPct)} vs ${pct(v.revPct)}`)}</ul>`;
      },
      delivery: () => `<ul class="wl">${line('Milestones late', M.filter((m) => msSlip(m) > 0 || msLate(m)).length ? pill('p-bad', `${M.filter((m) => msSlip(m) > 0 || msLate(m)).length} of ${M.filter(C.isOpenMilestone).length}`) : `0 of ${M.filter(C.isOpenMilestone).length}`)}${line('Next milestone', nm ? esc(nm.name) + ' · ' + fd(nm.forecast) : '–')}${cust && !cvo().delays ? '' : line('Delays logged', D.length ? `${plural(D.length, 'entry', 'entries')} · ${D.reduce((s, d) => s + C.delayDays(d), 0)}d` : 'None')}</ul>`,
      invoicing: () => { const B = mine('billing'), nb = nextOf(B, C.isOpenBilling); return `<ul class="wl">${line('Billing milestones', B.length)}${line('Next', nb ? esc(nb.name) + ' · ' + fd(nb.forecast) : '–')}</ul>`; },
      actions: () => `<ul class="wl">${line('Open action items', openA.length)}${line('Overdue', lateA.length ? pill('p-bad', lateA.length) : 0)}${line('High priority open', cnt(openA, 'urgency', 'High'))}${line('Critical severity open', cnt(openA, 'severity', 'Critical') ? pill('p-bad', cnt(openA, 'severity', 'Critical')) : 0)}${cust && !cvo().risks ? '' : line('Open risks', `${K.filter((k) => k.status !== 'Closed').length}${hiK.length ? ' · ' + hiK.length + ' high' : ''}`)}</ul>`,
      ops: () => `<ul class="wl">${line('Activities open', V.filter((a) => a.status === 'Planned' || a.status === 'In progress' || a.status === 'On hold').length)}${line('Past their end date', V.filter(actLateOps).length ? pill('p-bad', V.filter(actLateOps).length) : 0)}${cust ? '' : line('Version changes', U.length)}${line('Environments', (p.systems || []).length)}</ul>`,
      handover: () => { const done = H.filter((h) => !hoOpen(h)).length, late = H.filter(hoLate).length, pc = H.length ? Math.round(done / H.length * 100) : 0;
        return H.length ? `<div class="bars"><div class="br"><span>${done} of ${H.length} complete</span><div class="tr"><i style="width:${pc}%"></i></div><span class="v">${pc}%</span></div></div><ul class="wl">${line('Overdue items', late ? pill('p-bad', late) : 0)}${line('Status', esc(handoverStatus(p.id)))}</ul>` : '<p class="cs-i">No checklist yet.</p>'; },
      people: () => `<ul class="wl">${cust ? '' : line('Customer', esc(p.customer || '–')) + line('Operations project manager', esc(p.dm || '–'))}${line('Customer stakeholders', Cs.length)}</ul>`,
    };
    const cards = tabsList.map(([k, l]) => `<article class="wcard" role="listitem"><div class="wh"><button type="button" class="wtrig" data-wopen="${k}" data-pid="${esc(p.id)}">${esc(l)}</button>${badge[k] ? `<span class="bdg" title="Needs attention">${badge[k]}</span>` : ''}<span class="cs-i wgo" aria-hidden="true">Open ⤢</span></div>${(body[k] || (() => ''))()}</article>`).join('');
    return `<div class="wgrid" role="list" aria-label="Project sections">${cards}</div><p class="cs">Select a widget to open that section full screen. Press Esc or ← All widgets to come back.</p>`;
  }

  function delaysView() {
    const D = S.delays.filter((d) => proj(d.pid));
    const total = D.reduce((s, d) => s + C.delayDays(d), 0);
    const by = Object.create(null);
    for (const d of D) {
      const r = d.reason || 'Not set';
      by[r] = by[r] || { n: 0, days: 0, val: 0 };
      by[r].n++; by[r].days += C.delayDays(d); by[r].val += (+d.revAmt || 0) + (+d.billAmt || 0);
    }
    const rows = Object.entries(by).sort((a, b) => b[1].days - a[1].days || a[0].localeCompare(b[0]));
    const max = Math.max(1, ...rows.map((r) => r[1].days));
    const top = rows.find((r) => r[0] !== 'Not set') || rows[0];
    const title = !D.length ? 'No delays logged'
      : `${total} days of delay logged; ${!top || top[0] === 'Not set' ? 'root causes still to fill in' : top[0].toLowerCase() + ' causes the most'}`;
    const bars = rows.map(([k, v]) => `<div class="br"><span>${esc(k)}</span><div class="tr"><i style="width:${((v.days / max) * 100).toFixed(1)}%"></i></div><span class="v">${v.days}d · ${v.n} ${v.n > 1 ? 'entries' : 'entry'}${v.val ? ' · ' + esc(moneyShort(v.val)) : ''}</span></div>`).join('');
    const log = D.slice().sort((a, b) => String(b.logged || '').localeCompare(String(a.logged || '')) || b.id - a.id).map((d) => {
      const p = proj(d.pid), n = daysBetween(d.from, d.to);
      return `<tr class="click" data-go="p-${esc(d.pid)}"><td data-l="Logged">${esc(fmtDate(d.logged)) || '–'}</td><td data-l="Project"><a class="rowlink" href="#p-${esc(d.pid)}">${esc(p.name)}</a></td><td data-l="Area">${esc(d.kind)}</td><td data-l="What slipped">${esc(d.item)}</td>`
        + `<td class="n" data-l="Delay">${isFinite(n) ? n + 'd' : '–'}</td><td data-l="Root cause">${d.reason === 'Not set' || !d.reason ? pill('p-amb', 'Not set') : esc(d.reason)}</td>`
        + `<td data-l="Quarter" class="nw">${delayQuarter(d)}</td><td class="n" data-l="Revenue affected">${d.revAmt ? esc(money(d.revAmt)) : '–'}</td><td class="n" data-l="Billing affected">${d.billAmt ? esc(money(d.billAmt)) : '–'}</td><td data-l="Recovery action">${esc(d.recovery) || '–'}</td></tr>`;
    }).join('');
    const rv = D.reduce((s, d) => s + (+d.revAmt || 0), 0), bv = D.reduce((s, d) => s + (+d.billAmt || 0), 0);
    const qMoved = D.filter((d) => fq(d.from) && fq(d.to) && fq(d.from) !== fq(d.to)).length;
    return `<div class="head"><div><h1>${esc(title)}</h1><p class="sub">${plural(D.length, 'delay entry', 'delay entries')} across ${plural(new Set(D.map((d) => d.pid)).size, 'project')} · ${esc(money(rv))} revenue and ${esc(money(bv))} billing affected · ${plural(qMoved, 'entry', 'entries')} moved to another quarter</p></div><div class="up">${exportMenu('delays', 'all')}</div></div>`
      + `<section class="pnl"><div class="ph"><h2>Days of delay by root cause</h2>${chartSwitch('delays')}</div>${rows.length ? chart('Days of delay by root cause', rows.map(([k, v]) => [k, v.days]), `<div class="bars">${bars}</div>`) : '<p class="empty">Nothing yet.</p>'}</section>`
      + `<section class="pnl"><h2>Delay log</h2><div class="scroll"><table class="stack"><thead><tr><th>Logged</th><th>Project</th><th>Area</th><th>What slipped</th><th>Delay</th><th>Root cause</th><th>Quarter</th><th>Revenue affected</th><th>Billing affected</th><th>Recovery action</th></tr></thead><tbody>${log || '<tr><td class="empty" colspan="10">Nothing yet.</td></tr>'}</tbody></table></div><p class="sub">Open a project to edit its delay entries.</p></section>`;
  }

  /**
   * Reminder preview. Mirrors the Power Automate flow: daily emails for actions, billing and milestones,
   * and a Monday digest per project for billing and revenue slip.
   */
  function remindersView() {
    const daily = [];
    let missing = 0;
    const who = (email, name) => {
      const valid = C.emailList(email);
      if (valid) return valid;
      missing++;
      return (name || 'owner') + ' (no email)';
    };
    const ccList = (to, ...parts) => {
      const seen = new Set([String(to || '').toLowerCase()]);
      return parts.join(';').split(/[;,]/).map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).join('; ');
    };
    const add = (kind, cls, to, cc, subject) => daily.push({ kind, cls, to, cc: ccList(to, cc || ''), subject });
    for (const a of S.actions.filter(C.isActiveAction)) {
      const p = proj(a.pid); if (!p) continue;
      const d = daysBetween(today, a.due), r = C.ruleReminder(d, rulesFor(p).actions);
      if (!r) continue;
      add(r === 'overdue' ? 'Overdue action' : 'Action due', r === 'overdue' ? 'p-bad' : 'p-amb', who(a.ownerEmail || p.dmEmail, a.owner || p.dm),
        a.side === 'Customer' ? p.dmEmail : '', `${r === 'overdue' ? 'Overdue ' + -d + 'd' : d ? 'Due in ' + d + ' days' : 'Due today'}: ${a.title} (${p.name})`);
    }
    for (const b of S.billing.filter(C.isOpenBilling)) {
      const p = proj(b.pid); if (!p) continue;
      const d = daysBetween(today, b.forecast), r = C.ruleReminder(d, rulesFor(p).billing);
      if (r === 'due') add('Billing due', 'p-amb', who(b.ownerEmail || p.dmEmail, b.owner || p.dm), p.dmEmail, `Billing in ${d} days: ${b.name} (${p.name}) ${money(b.amount)}`);
      if (r === 'overdue') add('Billing overdue', 'p-bad', who(b.ownerEmail || p.dmEmail, b.owner || p.dm), C.recipients(p.dmEmail, p.stake), `OVERDUE billing: ${b.name} (${p.name}) ${money(b.amount)}`);
    }
    for (const m of S.milestones.filter(C.isOpenMilestone)) {
      const p = proj(m.pid); if (!p) continue;
      const d = daysBetween(today, m.forecast), r = C.ruleReminder(d, rulesFor(p).milestones);
      if (r === 'due') add('Milestone due', 'p-amb', who(m.ownerEmail || p.dmEmail, m.owner || p.dm), '', `Milestone in ${d} days: ${m.name} (${p.name})`);
      if (r === 'overdue') add('Milestone overdue', 'p-bad', who(m.ownerEmail || p.dmEmail, m.owner || p.dm), p.stake, `OVERDUE milestone: ${m.name} (${p.name})`);
    }
    const digests = S.projects.filter((p) => rulesFor(p).digest.on).map((p) => {
      const lines = [];
      for (const b of S.billing.filter((x) => x.pid === p.id && billSlip(x) > 0)) lines.push(`Billing slip: ${b.name} moved ${billSlip(b)} days (${money(b.amount)})`);
      for (const r of S.revenue.filter((x) => x.pid === p.id && x.status !== 'Recognized' && C.revenueGap(x) > 0)) lines.push(`Revenue slip: ${r.period} down ${money(C.revenueGap(r))}`);
      return lines.length ? { p, lines, to: who(p.dmEmail, p.dm) } : null;
    }).filter(Boolean);
    const queue = daily.map((r) => `<div class="rem">${pill(r.cls, r.kind)}<div><span class="tt">${esc(r.subject)}</span><div class="to">To ${esc(r.to)}${r.cc ? ' · CC ' + esc(r.cc) : ''}</div></div></div>`).join('');
    const digestHtml = digests.map((g) => `<div class="rem">${pill('p-bad', 'Slip digest')}<div><span class="tt">${esc(g.p.name)}: ${g.lines.length} item${g.lines.length > 1 ? 's' : ''} below plan</span><div class="to">To ${esc(g.to)}${ccList(g.to, g.p.stake || '') ? ' · CC ' + esc(ccList(g.to, g.p.stake || '')) : ''}</div><div class="to">${g.lines.map(esc).join('<br>')}</div></div></div>`).join('');
    const rule = (a, b, c) => `<tr><td data-l="Reminder">${a}</td><td data-l="When">${b}</td><td data-l="Who">${c}</td></tr>`;
    const R = S.settings.remRules, own = S.projects.filter((p) => p.remRules).length;
    const remWhen = (r, d) => {
      if (!r.on) return 'Off';
      if (!r.before.length) return 'No due reminders';
      const pos = r.before.filter((n) => n > 0), list = pos.length > 1 ? pos.slice(0, -1).join(', ') + ' and ' + pos[pos.length - 1] : String(pos[0] || '');
      const before = pos.length ? `${list} ${pos.length === 1 && pos[0] === 1 ? 'day' : 'days'} before` : '';
      return r.before.includes(0) ? (before ? `${before} and on the ${d}` : `On the ${d}`) : `${before} the ${d}`;
    };
    const remOver = (r) => (!r.on || !r.every ? 'Off' : `Every ${plural(r.every, 'day')} while overdue`);
    return `<div class="head"><div><h1>${daily.length} reminder${daily.length === 1 ? '' : 's'} due today</h1><p class="sub">A preview of the emails the Power Automate reminder flow sends, using the rules below.</p></div></div>`
      + (missing ? `<p class="sub err" role="alert">${missing} recipient${missing > 1 ? 's have' : ' has'} no email address, so ${missing > 1 ? 'those emails' : 'that email'} won't be sent. Add owner emails on the project pages.</p>` : '')
      + `<section class="pnl"><h2>Today's emails</h2>${queue || '<p class="empty">Nothing due today.</p>'}</section>`
      + `<section class="pnl"><h2>Monday slip digest</h2><p class="sub" style="margin-top:0">Sent each Monday to the operations project manager, with stakeholders in CC.</p>${digestHtml || '<p class="empty">No billing or revenue slip.</p>'}</section>`
      + '<section class="pnl"><h2>Rules</h2><div class="scroll"><table class="stack"><thead><tr><th>Reminder</th><th>When</th><th>Who</th></tr></thead><tbody>'
      + rule('Action due', remWhen(R.actions, 'due date'), 'Owner email; manager in CC for customer-owned actions')
      + rule('Action overdue', remOver(R.actions), 'Owner email; manager in CC for customer-owned actions')
      + rule('Billing due', remWhen(R.billing, 'forecast date'), 'Billing owner email, manager in CC')
      + rule('Billing overdue', remOver(R.billing) + (R.billing.on && R.billing.every ? ', until invoiced' : ''), 'Billing owner email, manager and stakeholders in CC')
      + rule('Milestone due', remWhen(R.milestones, 'forecast date'), 'Milestone owner email (or the manager)')
      + rule('Milestone overdue', remOver(R.milestones), 'Milestone owner email, stakeholders in CC')
      + rule('Slip digest', R.digest.on ? 'Mondays, for any billing slip or revenue below plan' : 'Off', 'Manager, stakeholders in CC')
      + `</tbody></table></div><p class="cs">Workspace rules${own ? `; ${plural(own, 'project')} use${own === 1 ? 's' : ''} its own (see Details &amp; setup)` : ''}. ${isAdmin() ? '<a href="#settings">Change the rules</a>' : 'An admin can change them in Settings.'}</p>${WS ? '' : '<p><button id="reset">Reset sample data</button></p>'}</section>`;
  }

  /* ---------- rendering, keeping keyboard focus ---------- */

  function focusKey(el) {
    if (!el || el === document.body || !el.closest) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const d = el.dataset || {};
    if (el.type === 'radio' && el.name) return `input[type="radio"][name="${CSS.escape(el.name)}"][value="${CSS.escape(el.value)}"]`;
    if (d.sumf) return `[data-sumf="${CSS.escape(d.sumf)}"][value="${CSS.escape(el.value)}"]`;
    if (d.sumown) return `[data-sumown="${CSS.escape(d.sumown)}"][value="${CSS.escape(el.value)}"]`;
    if (d.sumpre) return `[data-sumpre="${CSS.escape(d.sumpre)}"]`;
    if (d.cf && d.cfk) return `[data-cf="${CSS.escape(d.cf)}"][data-cfk="${CSS.escape(d.cfk)}"]` + (d.cfr ? `[data-cfr="${CSS.escape(d.cfr)}"]` : '') + (el.type === 'checkbox' ? `[value="${CSS.escape(el.value)}"]` : '');
    if (d.sst != null) return `input[data-sst][value="${CSS.escape(el.value)}"]`;
    if (d.multi && d.e) return `[data-e="${CSS.escape(d.e)}"][data-id="${CSS.escape(d.id)}"][data-k="${CSS.escape(d.k)}"][value="${CSS.escape(el.value)}"]`;
    if (d.sube && d.subp && d.subid && d.subk) return `[data-sube="${CSS.escape(d.sube)}"][data-subp="${CSS.escape(d.subp)}"][data-subid="${CSS.escape(d.subid)}"][data-subk="${CSS.escape(d.subk)}"]`;
    if (d.subc) return `[data-subc="${CSS.escape(d.subc)}"]`;
    if (d.rvpname != null) return `[data-rvpname="${CSS.escape(d.rvpname)}"]`;
    if (d.rvpemail != null) return `[data-rvpemail="${CSS.escape(d.rvpemail)}"]`;
    if (d.aik && d.aiv != null) return `[data-aik="${CSS.escape(d.aik)}"][data-aiv="${CSS.escape(d.aiv)}"]` + (d.pid ? `[data-pid="${CSS.escape(d.pid)}"]` : '');
    if (d.rr && d.rk && d.rf) return `[data-rr="${CSS.escape(d.rr)}"][data-rk="${CSS.escape(d.rk)}"][data-rf="${CSS.escape(d.rf)}"]`;
    if (d.cvp && d.cname) return `[data-cvp="${CSS.escape(d.cvp)}"][data-cname="${CSS.escape(d.cname)}"]`;
    if (d.cvo && d.cname) return `[data-cvo="${CSS.escape(d.cvo)}"][data-cname="${CSS.escape(d.cname)}"]`;
    if (d.pgp && d.pg) return `[data-pgp="${CSS.escape(d.pgp)}"][data-pg="${CSS.escape(d.pg)}"]`;
    if (d.cfclr && d.cfk) return `[data-cfclr="${CSS.escape(d.cfclr)}"][data-cfk="${CSS.escape(d.cfk)}"]`;
    if (d.cfpre != null && d.cfk) return `[data-cfpre="${CSS.escape(d.cfpre)}"][data-cfk="${CSS.escape(d.cfk)}"]` + (d.v != null ? `[data-v="${CSS.escape(d.v)}"]` : '');
    if (d.e && d.id && d.k) return `[data-e="${CSS.escape(d.e)}"][data-id="${CSS.escape(d.id)}"][data-k="${CSS.escape(d.k)}"]`;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    for (const a of ['health', 'fold', 'look', 'theme', 'del', 'add', 'go', 'sc', 'pt', 'pickfin', 'readfin', 'unlink', 'srcedit', 'hist', 'rsopen', 'sel', 'selall', 'ptab', 'inv', 'edit', 'finmap', 'smode', 'crm', 'chart', 'lmode', 'grid', 'pmode', 'wopen', 'chide', 'cshow', 'sstpre', 'cfall']) {
      if (d[a] != null) return `${tag}[data-${a}="${CSS.escape(d[a])}"]` + (d.id ? `[data-id="${CSS.escape(d.id)}"]` : '') + (d.pid ? `[data-pid="${CSS.escape(d.pid)}"]` : '');
    }
    return null;
  }

  /* ---------- summary for email or print ---------- */

  const sumOpt = { pid: 'all', billing: true, revenue: true, actions: true, risks: true, delays: true, ownactions: true, ownrisks: true };
  /* Owner summary (items per owner by severity) for actions and risks, with its own severity selection. Risks use impact. */
  const SUM_OWN = { actions: ['severity', 'Severity', O.severity], risks: ['impact', 'Impact', O.level] };
  const sumOwn = { actions: new Set(O.severity), risks: new Set(O.level) };
  /* Per-section filters for the summary: which statuses, severities and so on to include. All ticked = no filter. */
  const SUMF = {
    billing: [['status', 'Status', O.billingStatus]],
    actions: [['status', 'Status', O.actionStatus], ['severity', 'Severity', O.severity], ['urgency', 'Priority', O.urgency]],
    risks: [['status', 'Status', O.riskStatus], ['impact', 'Impact', O.level], ['prob', 'Probability', O.level]],
    delays: [['reason', 'Root cause', O.delayReason]],
  };
  const SUM_OPEN = {
    billing: O.billingStatus.filter((x) => x !== 'Invoiced' && x !== 'Paid'),
    actions: O.actionStatus.filter((x) => C.isOpenAction({ status: x })),
    risks: O.riskStatus.filter((x) => x !== 'Closed'),
  };
  const SUM_LABEL = { billing: 'Billing', actions: 'Action item register', risks: 'Risks', delays: 'Delay tracker' };
  const sumF = {};
  for (const [sec, fs] of Object.entries(SUMF)) {
    sumF[sec] = {};
    for (const [k, , opts] of fs) sumF[sec][k] = new Set(k === 'status' && SUM_OPEN[sec] ? SUM_OPEN[sec] : opts);
  }
  /** Whether a row passes its summary section's filters. */
  const sumPass = (sec, r) => SUMF[sec].every(([k, , opts]) => { const set = sumF[sec][k]; return set.size === opts.length || set.has(r[k]); });
  /** Short text of the active filters, e.g. "New, Work in progress · Critical". */
  const sumFilterText = (sec) => SUMF[sec].map(([k, l, opts]) => {
    const set = sumF[sec][k];
    if (set.size === opts.length) return '';
    if (k === 'status' && SUM_OPEN[sec] && set.size === SUM_OPEN[sec].length && SUM_OPEN[sec].every((o) => set.has(o))) return 'open';
    return l.toLowerCase() + ' ' + (opts.filter((o) => set.has(o)).join(', ') || 'none');
  }).filter(Boolean).join(' · ');
  /** Email-friendly HTML (inline styles only) for the chosen projects and sections. */
  function summaryHtml() {
    const sg = /^g\d+$/.test(String(sumOpt.pid)) ? prog(String(sumOpt.pid).slice(1)) : null;
    const ps = sg ? progPids(sg).map(proj) : sumOpt.pid === 'all' ? S.projects.filter((p) => ptype === 'All' || p.ptype === ptype) : [proj(sumOpt.pid)].filter(Boolean);
    const th = 'style="text-align:left;border-bottom:1px solid #999;padding:4px 8px;font-size:13px"';
    const td = 'style="border-bottom:1px solid #ddd;padding:4px 8px;font-size:13px;vertical-align:top"';
    const tdr = 'style="border-bottom:1px solid #ddd;padding:4px 8px;font-size:13px;text-align:right;white-space:nowrap"';
    const red = (x) => `<span style="color:#b00c4c;font-weight:500">${x}</span>`;
    const table = (heads, rows, right) => rows.length
      ? `<table style="border-collapse:collapse;margin:4px 0 12px;font-family:Segoe UI,Arial,sans-serif">`
        + `<tr>${heads.map((h, i) => `<th ${th}>${esc(h)}</th>`).join('')}</tr>`
        + rows.map((r) => `<tr>${r.map((c, i) => `<td ${(right || []).includes(i) ? tdr : td}>${c}</td>`).join('')}</tr>`).join('') + '</table>'
      : '<p style="margin:2px 0 12px;font-size:13px;color:#555">None.</p>';
    const h3 = (t) => `<h3 style="margin:12px 0 4px;font-size:15px">${esc(t)}</h3>`;
    const d = (x) => esc(C.isDate(x) ? fmtDate(x) : x || '–');
    // Subtasks as a short list under the item's title, with owner, due date and status.
    const sumSubs = (r) => { const l = subsOf(r); return l.length ? `<ul style="margin:2px 0 0;padding-left:18px;font-size:12px;color:#333">${l.map((x) => `<li>${esc(x.title || 'Untitled')} · ${esc(x.owner || 'Unassigned')}${x.due ? ' · due ' + d(x.due) : ''} · ${subLate(x) ? red(esc(x.status) + ', late') : esc(x.status)}</li>`).join('')}</ul>` : ''; };
    // Items per owner, one column per selected severity (impact for risks), plus a total and, for actions, how many are late.
    const ownerSummary = (sec, rows) => {
      if (!sumOpt['own' + sec]) return '';
      const [k, l, levels] = SUM_OWN[sec], pick = levels.filter((x) => sumOwn[sec].has(x));
      const lvOf = (r) => r[k] || 'Medium';
      const by = new Map();
      for (const r of rows.filter((x) => sumOwn[sec].has(lvOf(x)))) {
        const owners = sec === 'actions' ? C.ownerList(r.owner) : [String(r.owner || '').trim()].filter(Boolean);
        for (const o of owners.length ? owners : ['Unassigned']) {
          const e = by.get(o) || { n: 0, late: 0, lv: {} };
          e.n++; e.lv[lvOf(r)] = (e.lv[lvOf(r)] || 0) + 1; if (sec === 'actions' && actLate(r)) e.late++;
          by.set(o, e);
        }
      }
      const list = [...by.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
      const cap = `<p style="margin:2px 0 2px;font-size:13px;color:#333">By owner${pick.length < levels.length ? ` (${l.toLowerCase()} ${esc(pick.join(', ') || 'none')})` : ''}</p>`;
      const heads = ['Owner'].concat(pick, sec === 'actions' ? ['Overdue', 'Total'] : ['Total']);
      return cap + table(heads, list.map(([o, e]) => [esc(o)].concat(pick.map((x) => (e.lv[x] ? (x === 'Critical' || (sec === 'risks' && x === 'High') ? red(e.lv[x]) : String(e.lv[x])) : '–')),
        sec === 'actions' ? [e.late ? red(e.late) : '–', String(e.n)] : [String(e.n)])), heads.map((_, i) => i).slice(1));
    };
    let out = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#111"><h2 style="margin:0 0 4px;font-size:18px">${sg ? 'Program status: ' + esc(sg.name) : 'Delivery summary' + (ps.length === 1 ? ': ' + esc(ps[0].name) : '')}</h2>`
      + `<p style="margin:0 0 10px;font-size:13px;color:#555">As of ${esc(fmtDate(today))}${me ? ' · prepared by ' + esc(me.name) : ''}</p>`;
    if (sg) {
      const st = stats(progPids(sg)), last = sg.healthLog[sg.healthLog.length - 1];
      const hc = (h) => (h === 'Red' ? '#b00c4c' : h === 'Amber' ? '#a35b00' : '#1d7a3e');
      out += `<p style="margin:4px 0;font-size:14px"><b>Program health: <span style="color:${hc(sg.health)}">${esc(sg.health)}</span></b>${last ? ' · ' + esc(last.note) + ` <span style="color:#555">(${esc(when(last.at))})</span>` : ''}</p>`
        + `<p style="margin:4px 0 10px;font-size:13px">${plural(ps.length, 'project')}: ${['Red', 'Amber', 'Green'].map((h) => ps.filter((p) => (p.health || 'Green') === h).length + ' ' + h.toLowerCase()).join(', ')} · billing slipped ${esc(money(st.slipAmt))} · ${esc(money(st.ovAmt))} overdue · ${plural(st.actOver, 'overdue action item')} · ${plural(st.risk, 'high risk')} · ${st.msLate} of ${st.msOpen} milestones late</p>`
        + (sg.notes ? `<p style="margin:0 0 10px;font-size:13px;color:#333">${esc(sg.notes)}</p>` : '');
    }
    for (const p of ps) {
      const pid = p.id;
      out += ps.length > 1 ? `<h2 style="margin:16px 0 2px;font-size:16px;border-top:2px solid #0b1f4b;padding-top:8px">${esc(p.name)}</h2><p style="margin:0 0 6px;font-size:13px;color:#555">${esc(p.customer || '')} · ${esc(p.dm || '')} · Health ${esc(p.health || 'Green')}</p>` : '';
      if (sumOpt.billing || sumOpt.revenue) {
        const v = bvrFor(pid);
        if (v.variance != null) out += `<p style="margin:6px 0;font-size:13px"><b>Billing vs revenue:</b> billing ${pct(v.billPct)} complete, revenue ${pct(v.revPct)} recognized. ${v.level === 'bad' ? red(esc(bvrText(v))) : esc(bvrText(v))}</p>`;
      }
      if (sumOpt.billing) {
        const B = S.billing.filter((b) => b.pid === pid && sumPass('billing', b));
        const all = S.billing.filter((b) => b.pid === pid), sum = (xs) => xs.reduce((a, b) => a + (+b.amount || 0), 0);
        out += h3(`Billing (${money(sum(all.filter((b) => !C.isOpenBilling(b))))} invoiced of ${money(sum(all))})${sumFilterText('billing') ? ': ' + sumFilterText('billing') : ''}`)
          + table(['Milestone', 'Task / event', 'Amount', 'Plan / forecast date', 'Status', 'RAG', 'Slip'], B.map((b) => [esc(b.name), esc([b.task, b.event].filter(Boolean).join(' / ') || '–'), esc(money(b.amount)),
            esc(C.fmtDateFull(C.isDate(b.forecast) ? b.forecast : b.planned) || '–') + (C.isDate(b.planned) && C.isDate(b.forecast) && b.planned !== b.forecast ? `<br><span style="color:#555;font-size:12px">Plan ${esc(C.fmtDateFull(b.planned))}</span>` : ''), esc(b.status), esc(b.rag || 'Green'),
            billLate(b) ? red(`Overdue ${daysBetween(b.forecast, today)}d`) : billSlip(b) > 0 ? red(`+${billSlip(b)} days`) : C.isOpenBilling(b) ? 'On plan' : 'Done']), [2]);
      }
      if (sumOpt.revenue) {
        const R = S.revenue.filter((r) => r.pid === pid).sort((a, b) => String(a.period).localeCompare(String(b.period)));
        const gap = R.reduce((a, r) => a + C.revenueGap(r), 0);
        out += h3(`Revenue by month${gap ? ` (${money(gap)} below plan)` : ''}`)
          + `<p style="margin:2px 0 6px;font-size:13px">Revenue ITD (actual, inception to date): <b style="font-weight:500">${esc(money(C.revenueITD(R)))}</b></p>`
          + table(['Month', 'Planned', 'Forecast', 'Actual', 'YTD', 'ITD', 'Status', 'Gap'], R.map((r) => { const t = revTD(pid).get(r.period) || {}; const mo = (v) => (v === '' || v == null ? '–' : esc(money(v)));
            return [fmtMonth(r.period), esc(money(r.planned)), esc(money(r.forecast)), mo(r.actual), mo(t.ytd), mo(t.itd), esc(r.status),
            C.revenueGap(r) > 0 ? red('−' + esc(money(C.revenueGap(r)))) : 'None']; }), [1, 2, 3, 4, 5, 7]);
      }
      if (sumOpt.actions) {
        const A = S.actions.filter((a) => a.pid === pid && sumPass('actions', a))
          .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
        out += h3(`Action items${sumFilterText('actions') ? ' (' + sumFilterText('actions') + ')' : ''}: ${A.length}`) + ownerSummary('actions', A)
          + table(['Action', 'Owner organization', 'Responsible group', 'Owner(s)', 'Opened', 'Due', 'Status', 'Severity'], A.map((a) => [esc(a.title) + sumSubs(a), esc(orgText(a.org, a.pid) || '–'), esc(a.group || '–'), esc(C.ownerList(a.owner).join(', ') || '–'), fd(a.created),
            actLate(a) ? red(d(a.due) + ` (${daysBetween(a.due, today)}d late)`) : d(a.due), esc(a.status), a.severity === 'Critical' ? red(esc(a.severity)) : esc(a.severity || '')]));
      }
      if (sumOpt.risks) {
        const K = S.risks.filter((k) => k.pid === pid && sumPass('risks', k));
        out += h3(`Risks${sumFilterText('risks') ? ' (' + sumFilterText('risks') + ')' : ''}: ${K.length}`) + ownerSummary('risks', K)
          + table(['Risk', 'Impact area', 'Probability', 'Impact', 'Mitigation', 'Owner', 'Status'], K.map((k) => [esc(k.title) + sumSubs(k), esc(k.area || '–'), esc(k.prob || ''),
            k.impact === 'High' ? red(esc(k.impact)) : esc(k.impact || ''), esc(k.mitigation || '–'), esc(k.owner || '–'), esc(k.status || '')]));
      }
      if (sumOpt.delays) {
        const D = S.delays.filter((x) => x.pid === pid && sumPass('delays', x));
        out += h3(`Delay tracker${sumFilterText('delays') ? ' (' + sumFilterText('delays') + ')' : ''}: ${plural(D.length, 'entry', 'entries')}`)
          + table(['What slipped', 'Original', 'Current', 'Delay', 'Quarter', 'Root cause', 'Revenue / billing', 'Recovery action'], D.map((x) => [esc(x.item || '–'), d(x.from), d(x.to),
            C.isDate(x.from) && C.isDate(x.to) ? red(daysBetween(x.from, x.to) + ' days') : '–', esc(delayQuarterText(x)), esc(x.reason || ''),
            [x.revAmt ? money(x.revAmt) + ' revenue' : '', x.billAmt ? money(x.billAmt) + ' billing' : ''].filter(Boolean).map(esc).join('<br>') || '–', esc(x.recovery || '')]), [6]);
      }
    }
    return out + '</div>';
  }

  let sumFOpen = false;   // the Summary's per-section filters are folded away until opened
  document.addEventListener('toggle', (e) => {
    if (!e.target) return;
    if (e.target.id === 'obk') obkOpen = e.target.open;
    if (e.target.id === 'sumfd') sumFOpen = e.target.open;
    if (e.target.id === 'upg-all') upgAllOpen = e.target.open;
    if (e.target.id && /^sg-/.test(e.target.id)) { if (e.target.open) sOpen.add(e.target.id); else sOpen.delete(e.target.id); }
    if (e.target.id && /^(cf|cfp|sst)-/.test(e.target.id)) { if (e.target.open) cfOpen.add(e.target.id); else cfOpen.delete(e.target.id); }
    if (e.target.dataset && e.target.dataset.attnd) attnOpen[e.target.dataset.attnd] = e.target.open;
    if (e.target.dataset && e.target.dataset.pgpick) { const gid = Number(e.target.dataset.pgpick); if (e.target.open) progPickOpen.add(gid); else progPickOpen.delete(gid); }
  }, true);
  function summaryView() {
    const chk = (k, l) => `<label class="chk"><input type="checkbox" data-sum="${k}"${sumOpt[k] ? ' checked' : ''}> ${l}</label>`;
    const projOpts = `<option value="all">All ${ptype === 'All' ? '' : esc(ptype) + ' '}projects</option>` + (programs().length ? `<optgroup label="Programs">${programs().map((g) => `<option value="g${g.id}"${String(sumOpt.pid) === 'g' + g.id ? ' selected' : ''}>Program: ${esc(g.name)}</option>`).join('')}</optgroup><optgroup label="Projects">` : '') + S.projects.map((p) => `<option value="${esc(p.id)}"${String(sumOpt.pid) === String(p.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('') + (programs().length ? '</optgroup>' : '');
    return `<div class="head noprint"><div><h1>Summary</h1><p class="sub">Pick the project and sections, then copy it into an email or print it.</p></div><div class="up"><button class="pri" id="sum-copy">Copy for email</button><button id="sum-print">Print</button></div></div>`
      + `<section class="pnl noprint"><div class="up auditf"><label>Project <select id="sum-pid">${projOpts}</select></label>`
      + `${chk('billing', 'Billing')}${chk('revenue', 'Revenue')}${chk('actions', 'Action item register')}${chk('risks', 'Risks')}${chk('delays', 'Delay tracker')}</div>`
      + (Object.keys(SUMF).some((sec) => sumOpt[sec]) ? `<details class="sfdet" id="sumfd"${sumFOpen ? ' open' : ''}><summary><i class="chev" aria-hidden="true"></i>Filter items <span class="cs-i">${esc(Object.keys(SUMF).filter((sec) => sumOpt[sec]).map((sec) => SUM_LABEL[sec] + ': ' + (sumFilterText(sec) || 'all')).join(' · '))}</span></summary>` : '')
      + Object.keys(SUMF).filter((sec) => sumOpt[sec]).map((sec) => `<div class="sfrow"><span class="sfl">${SUM_LABEL[sec]}</span>${SUMF[sec].map(([k, l, opts]) => `<div class="sfg" role="group" aria-label="${esc(SUM_LABEL[sec] + ' ' + l)}"><span class="cs-i">${l}</span>`
        + opts.map((o) => `<label class="fchip"><input type="checkbox" data-sumf="${sec}.${k}" value="${esc(o)}"${sumF[sec][k].has(o) ? ' checked' : ''}>${esc(o)}</label>`).join('')
        + (k === 'status' && SUM_OPEN[sec] ? `<button class="tl" data-sumpre="${sec}.${k}.open">Open only</button>` : '') + `<button class="tl" data-sumpre="${sec}.${k}.all">All</button></div>`).join('')}</div>`).join('')
      + ['actions', 'risks'].filter((sec) => sumOpt[sec]).map((sec) => { const [, l, levels] = SUM_OWN[sec]; return `<div class="sfrow"><span class="sfl">${sec === 'actions' ? 'Action owners' : 'Risk owners'}</span><div class="sfg" role="group" aria-label="${esc(SUM_LABEL[sec])} owner summary"><label class="fchip"><input type="checkbox" data-sum="own${sec}"${sumOpt['own' + sec] ? ' checked' : ''}>Owner summary</label>`
        + (sumOpt['own' + sec] ? `<span class="cs-i">${l}</span>` + levels.map((o) => `<label class="fchip"><input type="checkbox" data-sumown="${sec}" value="${esc(o)}"${sumOwn[sec].has(o) ? ' checked' : ''}>${esc(o)}</label>`).join('') + `<button class="tl" data-sumownall="${sec}">All</button>` : '') + '</div></div>'; }).join('')
      + (Object.keys(SUMF).some((sec) => sumOpt[sec]) ? '</details>' : '') + '</section>'
      + `<section class="pnl printable" id="sumdoc">${summaryHtml()}</section>`;
  }

  async function copySummary() {
    const el = document.getElementById('sumdoc');
    const html = el.innerHTML, text = el.innerText;
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      } else {
        const r = document.createRange(); r.selectNodeContents(el);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        document.execCommand('copy'); sel.removeAllRanges();
      }
      say('Summary copied. Paste it into an Outlook email.');
      audit('Copied summary', summaryLabel());
    } catch (e) {
      say('Could not copy automatically. Select the summary and press Ctrl+C.');
    }
  }
  const summaryLabel = () => ['billing', 'revenue', 'actions', 'risks', 'delays'].filter((k) => sumOpt[k]).map((k) => k + (SUMF[k] && sumFilterText(k) ? ' (' + sumFilterText(k) + ')' : '')).join(', ') + ' for ' + (sumOpt.pid === 'all' ? 'all projects' : /^g\d+$/.test(String(sumOpt.pid)) ? 'program ' + ((prog(String(sumOpt.pid).slice(1)) || {}).name || '') : (proj(sumOpt.pid) || {}).name);

  /* ---------- search ---------- */

  const srch = { mode: 'actions', q: '', owner: '', org: '', group: '', pid: '', st: OPEN_SETS.actions.slice(), late: false, kq: '', kpid: '' };
  /** Escape text and wrap matches of q in <mark>. */
  function hl(text, q) {
    const t = String(text == null ? '' : text);
    if (!q) return esc(t);
    const i = t.toLowerCase().indexOf(q);
    if (i < 0) return esc(t);
    return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
  }
  function actionResults() {
    const q = lc(srch.q).trim();
    return S.actions.filter((a) => proj(a.pid)
      && (!srch.pid || a.pid === Number(srch.pid))
      && (!srch.owner || C.ownerList(a.owner).some((o) => lc(o) === srch.owner))
      && (!srch.org || lc(a.org).trim() === srch.org)
      && (!srch.group || (srch.group === '-' ? !String(a.group || '').trim() : lc(a.group).trim() === srch.group))
      && (!srch.st.length || srch.st.includes(a.status)) && (!srch.late || actLate(a))
      && (!q || lc([a.title, a.owner, a.ownerEmail, a.org, a.group, a.type, a.severity, a.status, (proj(a.pid) || {}).name].join(' ')).includes(q)))
      .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
  }
  const subSearchText = (r) => (r.subs || []).flatMap((x) => [x.title, x.owner].concat((x.comments || []).map((c) => c.text))).concat((r.history || []).filter((h) => h.what === 'Comment' || h.what === 'Reopened').map((h) => h.note));
  const SEARCH_AREAS = [
    ['projects', 'Project details', (r) => [r.name, r.customer, r.pm, r.pmEmail, r.rvp, r.rvpEmail, r.dm, r.dmEmail, r.oracle, r.dyn, r.po, r.ptype, r.stake].concat(r.groups || [], (r.systems || []).map((s) => s.name), (r.healthLog || []).map((h) => h.note)), (r) => r.name, 's-details'],
    ['milestones', 'Milestones', (r) => [r.phase, r.name, r.status, r.owner, r.ownerEmail], (r) => r.name, 's-milestones'],
    ['billing', 'Billing', (r) => [r.name, r.status, r.owner, r.ownerEmail, r.amount], (r) => r.name, 's-billing'],
    ['revenue', 'Revenue', (r) => [r.period, r.status], (r) => r.period, 's-revenue'],
    ['actions', 'Action items', (r) => [r.title, r.type, r.severity, r.org, r.group, r.owner, r.ownerEmail, r.status].concat(subSearchText(r)), (r) => r.title, 's-actions'],
    ['risks', 'Risks', (r) => [r.title, r.area, r.mitigation, r.owner, r.status].concat(subSearchText(r)), (r) => r.title, 's-risks'],
    ['delays', 'Delays', (r) => [r.item, r.kind, r.reason, r.detail, r.owner, r.recovery].concat(historyOf(r).map((h) => h.note)), (r) => r.item, 's-delays'],
    ['activities', 'Activities', (r) => [r.title, r.system, r.component, r.type, r.owner, r.status, r.notes], (r) => r.title, 's-activities'],
    ['upgrades', 'Versions and upgrades', (r) => [r.component, r.system, r.fromVer, r.version, r.by, r.notes], (r) => (r.component ? r.component + ' ' + r.version : r.version), 's-upgrades'],
    ['handover', 'Checklist', (r) => [r.item, r.owner, r.status, r.notes], (r) => r.item, 's-handover'],
    ['contacts', 'Customer stakeholders', (r) => [r.name, r.designation, r.email, r.phone, r.tz], (r) => r.name, 's-contacts'],
  ];
  function keywordResults() {
    const q = lc(srch.kq).trim();
    if (q.length < 2) return null;
    const out = [];
    for (const [coll, label, fields, title, sec] of SEARCH_AREAS) {
      for (const r of S[coll] || []) {
        const pid = coll === 'projects' ? r.id : r.pid;
        if (!proj(pid) || (srch.kpid && pid !== Number(srch.kpid))) continue;
        const hit = fields(r).map((x) => String(x == null ? '' : x)).find((x) => x.toLowerCase().includes(q));
        if (hit != null) out.push({ coll, label, pid, title: title(r) || '(untitled)', hit, sec });
      }
    }
    return out;
  }
  /* Keyword results fold into groups: one per project when matches come from several projects (with its count per
   * part, e.g. "Action items 13 · Risks 4"), and inside it one per part of the project. Folded until opened. */
  const sOpen = new Set();
  function searchGroups(res, q) {
    if (!res.length) return '<p class="sub">Nothing found.</p>';
    const pids = [...new Set(res.map((r) => r.pid))];
    const det = (id, sum, body) => `<details class="sgrp" id="${esc(id)}"${sOpen.has(id) ? ' open' : ''}><summary><i class="chev" aria-hidden="true"></i>${sum}</summary>${body}</details>`;
    const areas = (xs, pre, showProj) => SEARCH_AREAS.map(([coll, label]) => [coll, label, xs.filter((r) => r.coll === coll)]).filter(([, , l]) => l.length)
      .map(([coll, label, l]) => det(`sg-${pre}-${coll}`, `${esc(label)} <span class="sgn">${l.length}</span>`, `<ul class="hits">${l.map((r) => `<li><a class="rowlink" href="#p-${esc(r.pid)}" data-goto-sec="${esc(r.sec)}" data-pid="${esc(r.pid)}">${esc(r.title)}</a>${showProj ? ` <span class="sub">· ${esc(proj(r.pid).name)}</span>` : ''}<div>${hl(r.hit, q)}</div></li>`).join('')}</ul>`)).join('');
    const counts = (xs) => SEARCH_AREAS.map(([coll, label]) => [label, xs.filter((r) => r.coll === coll).length]).filter(([, n]) => n).map(([l, n]) => `${esc(l)} ${n}`).join(' · ');
    const tools = `<p class="up sgt"><span class="sub">${plural(res.length, 'match', 'matches')}${pids.length > 1 ? ' in ' + plural(pids.length, 'project') : ''}</span><button class="tl" data-sgall="1">Expand all</button><button class="tl" data-sgall="">Collapse all</button></p>`;
    if (pids.length === 1) return tools + `<div class="sgl">${areas(res, 'p' + pids[0], false)}</div>`;
    const byProj = pids.map((pid) => [pid, res.filter((r) => r.pid === pid)]).sort((a, b) => b[1].length - a[1].length || proj(a[0]).name.localeCompare(proj(b[0]).name));
    return tools + `<div class="sgl">${byProj.map(([pid, xs]) => det(`sg-p${pid}`, `${esc(proj(pid).name)} <span class="sgn">${plural(xs.length, 'match', 'matches')}</span> <span class="cs-i">${counts(xs)}</span>`, `<div class="sgin">${areas(xs, 'p' + pid, false)}</div>`)).join('')}</div>`;
  }
  /** A filter select of the distinct values of one action field, across the projects in view. */
  function distinctSel(id, label, allLabel, k, withBlank) {
    const vals = new Map();
    for (const a of S.actions) if (proj(a.pid) && String(a[k] || '').trim()) vals.set(lc(a[k]).trim(), String(a[k]).trim());
    const cur = srch[k];
    const o = (v, l) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
    return `<label>${label} <select id="${id}">${o('', allLabel)}${[...vals].sort((a, b) => a[1].localeCompare(b[1])).map(([v, l]) => o(v, l)).join('')}${withBlank ? o('-', 'Not set') : ''}</select></label>`;
  }

  function searchView() {
    const tab = (m, l) => `<button role="tab" aria-selected="${srch.mode === m}" class="tab${srch.mode === m ? ' on' : ''}" data-smode="${m}">${l}</button>`;
    const projOpt = (cur) => `<option value="">All projects</option>` + S.projects.map((p) => `<option value="${esc(p.id)}"${String(cur) === String(p.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    let body;
    if (srch.mode === 'actions') {
      const ownerMap = new Map(S.actions.flatMap((a) => C.ownerList(a.owner)).map((x) => [lc(x), x]));
      const owners = [...ownerMap.keys()].sort();
      const ownerName = (o) => ownerMap.get(o) || o;
      const rows = actionResults(), q = lc(srch.q).trim();
      const tr = rows.map((a) => `<tr class="click${progRow(a) ? ' rp' : ''}" data-edit="actions" data-id="${esc(a.id)}"><td data-l="Project"><a class="rowlink" href="#p-${esc(a.pid)}" data-goto-sec="s-actions" data-pid="${esc(a.pid)}">${esc(proj(a.pid).name)}</a></td><td data-l="Action" class="wide"><span class="tt" title="${esc(a.type || '')}">${hl(a.title, q)}</span>${shareTag(a)}</td><td data-l="Owner organization">${hl(orgText(a.org, a.pid) || '–', q)}</td><td data-l="Responsible group">${hl(a.group || '–', q)}</td><td data-l="Owner(s)">${hl(C.ownerList(a.owner).join(', ') || '–', q)}</td>`
        + `<td data-l="Due" class="nw">${fd(a.due)}${actLate(a) ? ' ' + pill('p-bad', daysBetween(a.due, today) + 'd late') : ''}</td><td data-l="Status">${stPill(a.status)}</td><td data-l="Severity">${stPill(a.severity)}</td></tr>`).join('')
        || '<tr><td class="empty" colspan="8">No action items match.</td></tr>';
      body = `<section class="pnl"><div class="up auditf"><label>Owner <select id="s-owner"><option value="">Everyone</option>${owners.map((o) => `<option value="${esc(o)}"${o === srch.owner ? ' selected' : ''}>${esc(ownerName(o))}</option>`).join('')}</select></label>`
        + distinctSel('s-org', 'Owner organization', 'All organizations', 'org') + distinctSel('s-group', 'Responsible group', 'All groups', 'group', true)
        + `<label>Project <select id="s-pid">${projOpt(srch.pid)}</select></label>${msel('sst-status', 'Status', O.actionStatus.map((x) => [x, x]), srch.st, 'data-sst="1"', `<div class="mpre"><button type="button" class="tl" data-sstpre="open">Open only</button><button type="button" class="tl" data-sstpre="">All</button></div>`)}<label class="chk"><input type="checkbox" id="s-late"${srch.late ? ' checked' : ''}> Overdue only</label>`
        + `<label style="flex:1 1 14em">Keyword <input id="s-q" type="search" value="${esc(srch.q)}" placeholder="Words in the action, resource, group, organization…"></label></div>`
        + `<div class="ph"><p class="sub">${plural(rows.length, 'action item')}</p>${exportMenu('search', 'all')}</div>`
        + `<div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Action</th><th>Owner organization</th><th>Responsible group</th><th>Owner(s)</th><th>Due</th><th>Status</th><th>Severity</th></tr></thead><tbody>${tr}</tbody></table></div></section>`;
    } else {
      const res = keywordResults(), q = lc(srch.kq).trim();
      let list = '<p class="sub">Type at least 2 characters.</p>';
      if (res) {
        list = searchGroups(res, q);
      }
      body = `<section class="pnl"><div class="up auditf"><label style="flex:1 1 18em">Search for <input id="s-kq" type="search" value="${esc(srch.kq)}" placeholder="Any word: a name, an email, a milestone, a version, a root cause…"></label>`
        + `<label>In <select id="s-kpid">${projOpt(srch.kpid)}</select></label></div>${list}</section>`;
    }
    return `<div class="head"><div><h1>Search</h1><p class="sub">Find action items across projects or by owner, or search every part of one project or all of them.</p></div></div>`
      + `<div class="tabs" role="tablist" aria-label="Search type">${tab('actions', 'Action items')}${tab('keyword', 'Keyword search')}</div><div role="tabpanel">${body}</div>`;
  }

  function loginView() {
    const first = !(S.users || []).length;
    const reg = first || authMode === 'register';
    const where = WS ? `the <b>${esc(wsName)}</b> workspace` : 'sample mode (this browser only)';
    const msg = authMsg ? `<p class="sub err" role="alert">${esc(authMsg)}</p>` : '';
    const keep = { 'au-name': authDraft.name, 'au-email': authDraft.email };
    const f = (id, l, type, extra) => `<div><label for="${id}">${l}</label><input id="${id}" type="${type}" ${extra || ''}${keep[id] ? ` value="${esc(keep[id])}"` : ''} required></div>`;
    if (authMode === 'reset') {
      return `<section class="pnl authbox"><h1>Reset your PIN</h1><p class="sub">${WS
        ? 'Ask an admin for a reset code: in Delivery Desk they open <b>Audit log</b>, find you under <b>People with an account</b> and select <b>Reset PIN</b>. The code works once, for 24 hours.'
        : 'In sample mode accounts are kept in this browser, so you can set a new PIN here.'}</p>`
        + `<form id="authform" data-mode="reset" class="auth">${f('au-email', 'Work email', 'email', 'autocomplete="username"')}${WS ? f('au-code', 'Reset code from the admin', 'text', 'inputmode="numeric" autocomplete="one-time-code"') : ''}`
        + `${f('au-pin', 'New PIN or password (at least 4 characters)', 'password', 'autocomplete="new-password" minlength="4"')}${f('au-pin2', 'Repeat it', 'password', 'autocomplete="new-password" minlength="4"')}`
        + `${msg}<p class="up"><button class="pri" type="submit">Set the new PIN and sign in</button><button type="button" id="au-tosignin">Back to sign in</button></p></form></section>`;
    }
    const body = reg
      ? `<h1>${first ? 'Create the first account' : 'Create your account'}</h1><p class="sub">Sign-in for ${where}. ${first ? 'No one has an account here yet.' : ''}</p>`
        + `<form id="authform" data-mode="register" class="auth">${f('au-name', 'Your name', 'text', 'autocomplete="name"')}${f('au-email', 'Work email', 'email', 'autocomplete="email"')}`
        + `${f('au-pin', 'PIN or password (at least 4 characters; 8+ recommended for admins)', 'password', 'autocomplete="new-password" minlength="4"')}${f('au-pin2', 'Repeat it', 'password', 'autocomplete="new-password" minlength="4"')}`
        + `${msg}<p class="up"><button class="pri" type="submit">Create account and sign in</button>${first ? '' : '<button type="button" id="au-tosignin">I already have an account</button>'}</p></form>`
      : `<h1>Sign in</h1><p class="sub">Sign in to ${where}.</p>`
        + `<form id="authform" data-mode="signin" class="auth">${f('au-email', 'Work email', 'email', 'autocomplete="username"')}${f('au-pin', 'PIN or password', 'password', 'autocomplete="current-password"')}`
        + `${msg}<p class="sub">Forgotten your PIN? <button type="button" class="tl" id="au-toreset">Reset your PIN</button></p><p class="up"><button class="pri" type="submit">Sign in</button><button type="button" id="au-toreg">New here? Create your account</button></p></form>`;
    return `<section class="pnl authbox">${body}<p class="sub">Project details show only after sign-in. Sign-in also records who makes each change in the audit log. Who can open the files at all is controlled by the SharePoint folder's permissions.${WS ? '' : ' In sample mode accounts are kept in this browser.'}</p></section>`;
  }

  function auditView() {
    // Admins see everyone's actions; everyone else sees only their own.
    const admin = isAdmin(), mine = (e) => admin || (me && lc(e.user) === lc(me.email));
    const all = (auditCache || []).filter(mine);
    const f = auditFilter, q = f.text.trim().toLowerCase();
    const rows = all.filter((e) => (!f.user || e.user === f.user) && (!f.action || e.action === f.action)
      && (!q || (e.name + ' ' + e.user + ' ' + e.action + ' ' + e.project + ' ' + e.detail).toLowerCase().includes(q)));
    const users = [...new Set(all.map((e) => e.user).filter(Boolean))].sort();
    const actions = [...new Set(all.map((e) => e.action))].sort();
    const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
    const shown = rows.slice(0, 500);
    const table = shown.map((e) => `<tr><td data-l="When">${esc(when(e.at))}</td><td data-l="Who">${esc(e.name || e.user || '–')}<div class="sub">${esc(e.user)}</div></td>`
      + `<td data-l="Action">${pill(/fail|removed|deleted/i.test(e.action) ? 'p-bad' : /sign/i.test(e.action) ? 'p-ok' : 'p-amb', e.action)}</td><td data-l="Project">${esc(e.project || '–')}</td><td data-l="Detail">${esc(e.detail)}</td></tr>`).join('')
      || `<tr><td class="empty" colspan="5">${auditCache ? 'No entries match.' : 'Loading…'}</td></tr>`;
    const lastIn = (email) => { const e = all.find((x) => x.user === email && x.action === 'Signed in'); return e ? when(e.at) : '–'; };
    const admins = (S.users || []).filter((u) => u.admin).length;
    const userRows = (S.users || []).map((u) => {
      const activeReset = !!(u.reset && Number.isFinite(Date.parse(u.reset.until)) && Date.parse(u.reset.until) > Date.now());
      return `<tr><td data-l="Name">${esc(u.name)}</td><td data-l="Email">${esc(u.email)} ${cpy(u.email)}</td><td data-l="Role">${u.admin ? pill('p-ok', 'Admin') : pill('p-mut', 'Member')}</td><td data-l="Account created">${esc(u.created ? fmtDate(u.created.slice(0, 10)) : '–')}</td><td data-l="Last sign-in">${esc(lastIn(u.email))}</td>`
        + `<td data-l=""><div class="up">${u.admin && admins < 2 ? '<span class="cs-i">Only admin</span>' : `<button class="x" data-role="${esc(u.email)}">${u.admin ? 'Remove admin' : 'Make admin'}</button>`}`
        + `${me && u.email === me.email ? '<span class="cs-i">· You</span>' : `<button class="x" data-pinreset="${esc(u.email)}">Reset PIN</button><button class="x" data-rmuser="${esc(u.email)}">Remove</button>`}</div>`
        + (activeReset && lastResetCode && lastResetCode.email === u.email ? `<div class="cs">Give ${esc(u.name)} this one-time code: <b class="code">${esc(lastResetCode.code)}</b> (valid 24 hours). They choose <b>Reset your PIN</b> on the sign-in page.</div>` : activeReset ? `<div class="cs-i">PIN reset code issued, valid until ${esc(when(u.reset.until))}</div>` : '')
        + '</td></tr>';
    }).join('');
    return `<div class="head"><div><h1>Audit log</h1><p class="sub">${admin ? 'Every sign-in and change by everyone' : 'Your own sign-ins and changes. Admins see everyone’s'}, newest first${WS ? `, from the audit folder in ${esc(wsName)}` : ', kept in this browser (sample mode)'}.</p></div><div class="up"><button id="au-refresh">Refresh</button><button id="au-csv">Download CSV</button></div></div>`
      + `<section class="pnl"><div class="up auditf">${admin ? `<label>User <select id="af-user"><option value="">Everyone</option>${users.map((u) => opt(u, u, f.user)).join('')}</select></label>` : ''}`
      + `<label>Action <select id="af-action"><option value="">All actions</option>${actions.map((a) => opt(a, a, f.action)).join('')}</select></label>`
      + `<label style="flex:1 1 16em">Search <input id="af-text" type="search" value="${esc(f.text)}" placeholder="Project, field, value…"></label></div>`
      + `<p class="sub">${rows.length > shown.length ? `Showing the newest 500 of ${rows.length} entries. Download CSV for all of them.` : plural(rows.length, 'entry', 'entries')}</p>`
      + `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Project</th><th>Detail</th></tr></thead><tbody>${table}</tbody></table></div></section>`
      + (!admin ? '' : `<section class="pnl"><h2>People with an account</h2><p class="sub" style="margin-top:0">Only admins see this section. Removing an account signs that person out; they can create a new one, for example to reset a forgotten PIN. There is always at least one admin.</p>`
      + `<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Account created</th><th>Last sign-in</th><th><span class="vh">Actions</span></th></tr></thead><tbody>${userRows}</tbody></table></div></section>`);
  }

  /** 15 px outline icons for the sidebar and top bar. */
  const svg = (d) => `<svg class="ico" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICON = {
    portfolio: svg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
    delays: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    programs: svg('<rect x="3" y="4" width="18" height="5" rx="1.5"/><rect x="6" y="12" width="15" height="4" rx="1.5"/><rect x="6" y="18" width="15" height="3" rx="1"/><path d="M4 9v10.5h2M4 14h2"/>'),
    reminders: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
    summary: svg('<path d="M7 3h7l4 4v14H7z"/><path d="M10 12h5M10 16h5M14 3v4h4"/>'),
    customer: svg('<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21 20c0-2.6-1.6-4.8-4-5.6"/>'),
    settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
    audit: svg('<path d="M5 4h14v16H5z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
  };

  const projIni = (n) => {
    const words = String(n || '?').trim().split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : String(words[0] || '?').slice(0, 2)).toUpperCase();
  };
  /** Lock background scroll and mark background landmarks inert whenever a drawer or modal is open. */
  function syncOverlays() {
    const dlg = app.querySelector('#drawer, #hmodal, #invm, #crm, #mapm, #imm');
    const open = !!dlg;
    document.body.classList.toggle('modal-open', open);
    if (topbar) topbar.inert = open;
    if (sidebar) sidebar.inert = open;
    for (const ch of app.children) {
      ch.inert = open && ch !== dlg && !ch.classList.contains('scrim');
    }
  }

  function render() {
    const authed = !!signedIn();
    document.body.classList.toggle('signedout', !authed);
    hdr();
    let h = location.hash.slice(1) || 'portfolio';
    // Project details show only after sign-in, in a shared workspace and in sample mode.
    if (!authed) { nav.innerHTML = ''; jumpbox.innerHTML = ''; document.body.classList.remove('custmode', 'menu-open', 'wfull'); app.innerHTML = loginView(); syncOverlays(); return; }
    if (h === 'signin') { h = 'portfolio'; history.replaceState(null, '', '#portfolio'); }
    const p = h.startsWith('p-') ? proj(h.slice(2)) : null;
    if (h.startsWith('summary-')) {
      const v = h.slice(8); sumOpt.pid = /^g\d+$/.test(v) && prog(v.slice(1)) ? v : Number(v) || 'all'; h = 'summary';
      history.replaceState(null, '', '#summary'); // so changing the project on the page sticks
    }
    if (!cust) purgeTrash();
    revTDCache = new Map();
    const g = h.startsWith('prog-') ? prog(h.slice(5)) : null;
    if (g) h = 'prog';
    if (!p && !['reminders', 'delays', 'audit', 'summary', 'search', 'customer', 'settings', 'deleted', 'programs', 'prog'].includes(h)) h = 'portfolio'; // unknown or deleted project: show the portfolio
    // Customer view: only the customer's home and their own included projects can be reached (never auto-exit onto internal data).
    if (cust && (p ? p.customer !== cust || (cvo().off || []).includes(p.id) : h !== 'portfolio')) { h = 'portfolio'; history.replaceState(null, '', '#portfolio'); return render(); }
    const navLink = (id, l) => `<a href="#${id}" class="${h === id ? 'on' : ''}"${h === id ? ' aria-current="page"' : ''} title="${esc(l)}">${ICON[id] || ''}<span>${l}</span></a>`;
    const health = { Green: 'var(--s-green)', Amber: 'var(--s-orange)', Red: 'var(--s-red)' };
    const hname = { Green: 'healthy', Amber: 'amber', Red: 'red' };
    const navProjects = cust ? custProjects() : S.projects;
    nav.innerHTML = (cust
      ? `<div class="navh">${esc(cust)}</div>` + navLink('portfolio', 'Customer home')
      : navLink('portfolio', 'Portfolio') + navLink('programs', 'Programs') + navLink('delays', 'Delays') + navLink('reminders', 'Reminders') + navLink('search', 'Search') + navLink('summary', 'Summary')
        + '<hr>' + navLink('customer', 'Customer view') + navLink('settings', 'Settings') + navLink('audit', isAdmin() ? 'Audit log' : 'My audit log')
        + ((S.trash || []).length ? navLink('deleted', `Deleted projects (${S.trash.length})`) : ''))
      + `<hr><div class="navh">Projects</div>`
      + navProjects.map((x) => `<a href="#p-${esc(x.id)}" class="pj${p && p.id === x.id ? ' on' : ''}"${p && p.id === x.id ? ' aria-current="page"' : ''} title="${esc(x.name)}${cust ? '' : ` (${hname[x.health] || 'healthy'})`}"><b class="pj-ini" aria-hidden="true">${esc(projIni(x.name))}</b>${cust ? '' : `<i class="hd" style="background:${health[x.health] || health.Green}"></i>`}<span>${esc(x.name)}</span></a>`).join('');
    jumpbox.innerHTML = `<select id="jump" aria-label="Open project"><option value="">Open project…</option>${navProjects.map((x) => `<option value="${esc(x.id)}"${p && p.id === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
    document.body.classList.toggle('custmode', !!cust);
    document.body.classList.remove('wfull'); // a project widget opened full screen sets it again
    if (h === 'audit') { if (!auditCache) refreshAudit(); app.innerHTML = auditView(); }
    else if (h === 'customer') app.innerHTML = customerPicker();
    else if (h === 'deleted') app.innerHTML = trashView();
    else if (h === 'settings') { refreshExpWhere(); app.innerHTML = settingsView(); }
    else if (h === 'summary') app.innerHTML = summaryView();
    else if (h === 'search') app.innerHTML = searchView();
    else if (h === 'reminders') app.innerHTML = remindersView();
    else if (h === 'delays') app.innerHTML = delaysView();
    else if (h === 'programs') app.innerHTML = programsView();
    else if (h === 'prog') app.innerHTML = programView(g);
    else if (p) app.innerHTML = project(p);
    else app.innerHTML = portfolio();
    if (!cust) app.insertAdjacentHTML('afterbegin', mergeBar());
    app.insertAdjacentHTML('beforeend', drawerHtml());
    app.insertAdjacentHTML('beforeend', healthModalHtml());
    app.insertAdjacentHTML('beforeend', invoiceModalHtml());
    app.insertAdjacentHTML('beforeend', crmModalHtml());
    app.insertAdjacentHTML('beforeend', mapperHtml());
    app.insertAdjacentHTML('beforeend', importerHtml());
    syncOverlays();
    if (hmFocus && hmodal) { hmFocus = false; const f = document.getElementById(hmodal.critical ? 'hm-save' : 'hm-val'); if (f) setTimeout(() => f.focus(), 0); }
  }

  function rerender() {
    const y = window.scrollY;
    const key = focusKey(document.activeElement);
    const drb = document.querySelector('#drawer .drb'), dy = drb ? drb.scrollTop : 0;
    render();
    window.scrollTo(0, y);
    const drb2 = document.querySelector('#drawer .drb');
    if (drb2) drb2.scrollTop = dy;
    if (key) {
      const el = document.querySelector(key);
      if (el) {
        el.focus({ preventScroll: true });
        if (el.type === 'search' || el.type === 'text') try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* not selectable */ }
      }
    }
    if (pendingToast) { say(pendingToast); pendingToast = ''; }
  }

  // Re-render after the browser has moved focus (a change event fires before focus moves on Tab).
  // While a mouse button or finger is down, wait for it to lift: re-rendering mid-click would remove the button
  // being clicked, and the browser would then never send the click.
  let renderQueued = false, pressing = false, renderAfterPress = false;
  function queueRender() {
    if (pressing) { renderAfterPress = true; return; }
    if (renderQueued) return;
    renderQueued = true;
    setTimeout(() => { renderQueued = false; rerender(); }, 0);
  }
  document.addEventListener('pointerdown', () => { pressing = true; }, true);
  const pressEnded = () => {
    if (!pressing) return;
    pressing = false;
    // The click event follows pointerup in the same task, so a zero-delay render runs after it.
    if (renderAfterPress) { renderAfterPress = false; queueRender(); }
  };
  document.addEventListener('pointerup', pressEnded, true);
  document.addEventListener('pointercancel', pressEnded, true);

  const typing = () => {
    const a = document.activeElement;
    return !!a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'file';
  };

  /* ---------- edits ---------- */

  /**
   * Log a delay when an open item's forecast moves later. Repeated moves of the same item on the same day
   * (for example arrow keys stepping a date) update one entry instead of adding many.
   */
  function logForecastMove(kind, r, oldVal, newVal) {
    const before = Object.assign({}, r, { forecast: oldVal });
    const wasOpen = kind === 'Billing' ? C.isOpenBilling(before) : C.isOpenMilestone(before);
    if (!wasOpen || !C.isDate(oldVal) || !C.isDate(newVal)) return '';
    const prev = S.delays.find((d) => d.pid === r.pid && d.kind === kind && d.srcId === r.id && d.logged === today && d.reason === 'Not set' && d.to === oldVal);
    if (prev) {
      if (daysBetween(prev.from, newVal) > 0) {
        historyOf(prev).push({ at: stamp(), what: 'Forecast moved', from: prev.to, to: newVal, note: `${kind} forecast edited`, by: byName() });
        prev.to = newVal; return `Updated the delay for “${r.name}” to ${daysBetween(prev.from, newVal)} days.`; }
      S.delays = S.delays.filter((d) => d !== prev);
      if (kind === 'Milestone' && r.status === 'Delayed' && prev.prevStatus) r.status = prev.prevStatus;
      return `“${r.name}” is back on its earlier date, so its delay entry was removed.`;
    }
    if (daysBetween(oldVal, newVal) <= 0) return '';
    audit('Delay logged', `${kind} “${r.name}” moved ${auditVal(oldVal)} → ${auditVal(newVal)}`, r.pid);
    addDelay(r.pid, { srcId: r.id, kind, item: r.name, from: oldVal, to: newVal, reason: 'Not set', detail: '',
      revAmt: kind === 'Billing' ? 0 : +r.amount || 0, billAmt: kind === 'Billing' ? +r.amount || 0 : 0, owner: r.owner || '', recovery: '', prevStatus: r.status }, 'Logged automatically', `${kind} forecast moved later`);
    if (kind === 'Milestone' && r.status !== 'Complete') r.status = 'Delayed';
    return `Logged a ${daysBetween(oldVal, newVal)}-day delay for “${r.name}” in the delay tracker.`;
  }

  /** The from-version of each upgrade is the version of the previous upgrade of the same component on the same environment. */
  function chainUpgrades(pid) {
    const by = new Map();
    for (const u of S.upgrades.filter((x) => x.pid === pid).sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id - b.id)) {
      const key = C.norm(u.component) + '|' + C.norm(u.system);
      if (!String(u.component || '').trim()) continue;
      if (by.has(key)) u.fromVer = by.get(key);
      if (u.version) by.set(key, u.version);
    }
  }
  function onFieldChange(el, batch) {
    const coll = el.dataset.e, k = el.dataset.k;
    const r = (S[coll] || []).find((x) => x.id === Number(el.dataset.id));
    if (!r) return false;
    const col = (SCHEMA[coll] || []).find((c) => c.k === k);
    const old = Array.isArray(r[k]) ? r[k].join(', ') : r[k];
    if (coll === 'projects' && k === 'name' && !el.value.trim()) { el.value = r.name; return false; } // a project always has a name
    const wasClosed = isClosedRow(coll, r);
    if (k === 'status' && wasClosed && CLOSED[coll] && !isClosedRow(coll, Object.assign({}, r, { status: el.value, actual: '' }))
      && !(coll === 'billing' && linkedColl(proj(r.pid), 'billing'))) {
      // Reopening a closed item asks why: put the status back and open the reopen box in its drawer.
      reopenDraft[coll + '|' + r.id] = { status: REOPEN_TO[coll].includes(el.value) ? el.value : REOPEN_TO[coll][0], note: '' };
      el.value = r.status;
      if (cust) { say('Reopen it outside customer view.'); return false; }
      openDrawer(coll, r.id);
      const t2 = document.getElementById('ro-note'); if (t2) { t2.focus(); t2.scrollIntoView({ block: 'center' }); }
      say('Add a comment to reopen it.');
      return false;
    }
    if (el.dataset.multi) {
      const picked = [...document.querySelectorAll(`input[data-multi][data-e="${CSS.escape(coll)}"][data-id="${CSS.escape(String(r.id))}"][data-k="${CSS.escape(k)}"]:checked`)].map((x) => x.value);
      if (!picked.length) { el.checked = true; say('Keep at least one ticked.'); return false; }
      el.value = picked.join('; ');
    }
    const isSingleEmail = (coll === 'projects' && ['pmEmail', 'dmEmail', 'rvpEmail'].includes(k))
      || (coll === 'contacts' && k === 'email') || ((coll === 'billing' || coll === 'milestones') && k === 'ownerEmail');
    const isMultiEmail = (coll === 'actions' && k === 'ownerEmail') || (coll === 'projects' && ['invTo', 'invCc', 'stake'].includes(k));
    if (isSingleEmail) {
      const cleaned = C.emailOrBlank(el.value);
      if (el.value.trim() && !cleaned) { say('That doesn\u2019t look like an email address.'); el.setAttribute('aria-invalid', 'true'); el.value = old == null ? '' : old; return false; }
      el.removeAttribute('aria-invalid');
      r[k] = cleaned;
    } else if (isMultiEmail) {
      const cleaned = C.emailList(el.value);
      if (el.value.trim() && !cleaned) { say('Enter at least one valid email address.'); el.setAttribute('aria-invalid', 'true'); el.value = old == null ? '' : old; return false; }
      el.removeAttribute('aria-invalid');
      r[k] = cleaned;
    } else if (col && col.multi && !el.dataset.multi) {
      const allowed = optsOf(col, r) || O.riskArea;
      const cleaned = C.pickMany(el.value, allowed, '');
      if (!cleaned) { say('Choose one or more valid values: ' + allowed.join(', ')); el.setAttribute('aria-invalid', 'true'); el.value = old == null ? '' : old; return false; }
      el.removeAttribute('aria-invalid');
      r[k] = cleaned;
      el.value = cleaned;
    } else if (coll === 'projects' && (k === 'groups' || k === 'systems')) {
      r[k] = el.value.split(/[\n;]/).map((g) => g.trim()).filter((g, i, a) => g && a.indexOf(g) === i);
    } else {
      r[k] = el.classList.contains('money') ? (el.value.trim() === '' ? '' : C.parseNumber(el.value))
        : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
    }
    if (coll === 'handover' && k === 'status') { if (r.status === 'Complete' && !r.completed) r.completed = today; if (r.status !== 'Complete') r.completed = ''; }
    if (coll === 'handover' && k === 'completed' && r.completed && r.status !== 'Complete') r.status = 'Complete';
    if (coll === 'handover' && k === 'links') {
      const raw = String(r.links || '').split(/\s+/).filter(Boolean), ok = raw.map(C.safeUrl).filter(Boolean);
      r.links = ok.join('\n');
      if (ok.length < raw.length) say('Only links that start with https:// are kept.');
    }
    if (coll === 'upgrades' && ['component', 'system', 'date', 'version'].includes(k)) chainUpgrades(r.pid);
    if (coll === 'projects' && (k === 'dm' || k === 'dmEmail')) { r.pm = r.dm; r.pmEmail = r.dmEmail; } // one role: operations project manager
    if (coll === 'actions' && k === 'org') r.side = r.org === orgName() ? 'Internal' : 'Customer'; // the reminder flow CCs the manager on customer-owned actions
    if (coll === 'projects' && k === 'customer') {
      // Keep customer-owned actions pointing at the renamed customer.
      for (const a of S.actions) if (a.pid === r.id && a.org === old && a.org !== orgName()) a.org = r.customer;
    }
    const now = Array.isArray(r[k]) ? r[k].join(', ') : r[k];
    if (String(old == null ? '' : old) !== String(now)) {
      const lab = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
      const field = col ? col.l : lab ? lab.textContent : el.getAttribute('aria-label') || k;
      if (coll === 'delays') historyOf(r).push({ at: stamp(), what: field + ' changed', from: old == null ? '' : old, to: r[k], by: byName() });
      else if (HIST_COLLS.has(coll)) addHist(r, { what: field + ' changed', from: old == null ? '' : old, to: r[k] });
      if (k === 'status' || k === 'actual') {
        const c0 = r.closed;
        syncClosed(coll, r, wasClosed);
        if ((r.closed || '') !== (c0 || '') && HIST_COLLS.has(coll) && coll !== 'delays') addHist(r, { what: 'Closed on ' + (r.closed ? 'set' : 'cleared'), from: c0 || '', to: r.closed || '' });
      }
      audit('Changed', `${coll === 'projects' ? 'Project details' : ADD_LABEL[coll] + ' “' + rowLabel(coll, r) + '”'}: ${field} ${auditVal(old)} → ${auditVal(now)}`, coll === 'projects' ? r.id : r.pid);
    }
    if (k === 'forecast' && (coll === 'milestones' || coll === 'billing')) {
      const msg = logForecastMove(coll === 'billing' ? 'Billing' : 'Milestone', r, old, r[k]);
      if (msg && !cust) pendingToast = msg; // the delay is logged as internal: don't mention it on a customer's screen
    }
    if (!batch) {
      save();
      queueRender();
    }
    return true;
  }

  /* ---------- Excel reading ---------- */

  // The offline build inlines SheetJS, so this only runs from src/ or the online preview. Both sources are
  // SheetJS 0.20.3; the CDN copy is pinned with Subresource Integrity, so a changed file is refused.
  const SHEETJS_FILES = [
    { src: 'vendor/xlsx-0.20.3.full.min.js' },
    { src: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js', integrity: 'sha384-EnyY0/GSHQGSxSgMwaIPzSESbqoOLSexfnSMN2AP+39Ckmn92stwABZynq1JyzdT' },
  ];
  function loadScript(file) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = file.src;
      if (file.integrity) { s.integrity = file.integrity; s.crossOrigin = 'anonymous'; }
      s.onload = () => resolve();
      s.onerror = () => { s.remove(); reject(new Error('not found')); };
      document.head.appendChild(s);
    });
  }
  async function loadSheetJS() {
    for (const file of SHEETJS_FILES) {
      if (window.XLSX) return;
      try { await loadScript(file); } catch (e) { /* try the next file */ }
    }
    if (!window.XLSX) throw new Error('Could not load the Excel reader');
  }

  /** Read a File into {sheets by name, opts for date parsing}. Dates come back as Excel serials (no cellDates). */
  /* Limits checked before and after reading a workbook, so a very large file stops with a clear message instead of
   * freezing the page. Formatting applied to whole columns makes Excel report a used range of a million rows;
   * the range is trimmed to the cells that hold something before any sheet is read. */
  const MAX_FILE_MB = 30, MAX_SHEET_CELLS = 1500000;
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  /* The last workbook read, kept for two minutes: refreshing several projects from one finance file parses it once. */
  let wbCache = null;
  async function readWorkbook(file, why) {
    const key = [file.name, file.size, file.lastModified].join('|');
    if (wbCache && wbCache.key === key && Date.now() - wbCache.t < 120000) { diag('step', `Reused the workbook read ${Math.round((Date.now() - wbCache.t) / 1000)} s ago for ${why || 'import'}`); return wbCache.out; }
    const out = await readWorkbookFresh(file, why);
    wbCache = { key, t: Date.now(), out };
    return out;
  }
  async function readWorkbookFresh(file, why) {
    await loadSheetJS();
    const what = why || 'import';
    diag('step', `Read workbook for ${what}: ${mb(file.size)}, ${(file.name.match(/\.\w+$/) || [''])[0]}`);
    if (file.size > MAX_FILE_MB * 1048576) {
      diag('error', `Stopped: file is ${mb(file.size)}, over the ${MAX_FILE_MB} MB limit`);
      throw new Error(`This file is ${mb(file.size)}. Delivery Desk reads Excel files up to ${MAX_FILE_MB} MB. Save a copy with only the sheets it needs (pictures and pivot caches make files large) and use that`);
    }
    await new Promise((r) => setTimeout(r, 30)); // let "Reading…" show before the browser is busy
    const t0 = performance.now();
    const buf = await file.arrayBuffer();
    diag('step', `Parsing workbook (${mb(buf.byteLength)})`);
    let wb;
    try { wb = window.XLSX.read(buf, { type: 'array', cellStyles: false, bookVBA: false }); } catch (e) { diagErr('Parse', e); throw e; }
    const XL = window.XLSX, sizes = [];
    for (const name of wb.SheetNames) {
      const ws = wb.Sheets[name];
      if (!ws) continue;
      let r1 = -1, c1 = -1, n = 0;
      for (const k in ws) {
        if (k[0] === '!') continue;
        const cell = ws[k];
        if (!cell || cell.v === undefined || cell.v === '' || cell.v === null) continue;
        const a = XL.utils.decode_cell(k);
        if (a.r > r1) r1 = a.r; if (a.c > c1) c1 = a.c; n++;
      }
      const before = ws['!ref'] || '';
      ws['!ref'] = r1 < 0 ? 'A1:A1' : XL.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r1, c: c1 } });
      ws['!ddcells'] = (r1 + 1) * (c1 + 1);
      sizes.push(`${r1 + 1} rows x ${c1 + 1} cols (${n} filled${before && before.includes(':') && before !== ws['!ref'] ? ', range trimmed from ' + before.split(':')[1] : ''})`);
    }
    diag('step', `Parsed in ${Math.round(performance.now() - t0)} ms: ${wb.SheetNames.length} sheets: ${sizes.join('; ')}`);
    const props = (wb.Workbook && wb.Workbook.WBProps) || {};
    const opts = { date1904: !!props.date1904, SSF: window.XLSX.SSF };
    const rows = (name) => { checkSheet(wb, name); return window.XLSX.utils.sheet_to_json(wb.Sheets[name], { raw: true, defval: '' }); };
    return { wb, opts, rows };
  }
  function checkSheet(wb, name) {
    const n = (wb.Sheets[name] || {})['!ddcells'] || 0;
    if (n > MAX_SHEET_CELLS) {
      diag('error', `Stopped: a sheet has ${n} cells, over the ${MAX_SHEET_CELLS} limit`);
      throw new Error(`The sheet “${name}” is too large to read here (${n.toLocaleString('en-US')} cells; the limit is ${MAX_SHEET_CELLS.toLocaleString('en-US')}). Copy the rows and columns Delivery Desk needs into a smaller sheet`);
    }
  }
  /* Rows of a sheet as arrays, read once per workbook and sheet (the column windows re-render on every choice). */
  const aoaCache = new WeakMap();
  function sheetArrays(wb, name) {
    let m = aoaCache.get(wb);
    if (!m) aoaCache.set(wb, (m = new Map()));
    if (!m.has(name)) {
      checkSheet(wb, name);
      const t0 = performance.now();
      m.set(name, window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }));
      diag('step', `Sheet rows read: ${m.get(name).length} in ${Math.round(performance.now() - t0)} ms`);
    }
    return m.get(name);
  }

  /* ---------- column mapping for any finance sheet ----------
   * When a workbook has no Billing and Revenue sheets (or the user asks), a window lists the sheet's columns and the
   * user picks which hold the project, the months and the amounts. Everything is read in this browser: the sheet's
   * contents never leave the PC. The mapping is saved on the project and reused on every re-read. */
  let mapper = null; // { pid, ctx: {file, wb, opts}, map, onDone }
  const MAP_LABELS = { billF: 'Billing forecast', billA: 'Billing actual (invoiced)', revF: 'Revenue forecast', revA: 'Revenue actual (recognized)', nameCol: 'Billing milestone name (optional)' };
  function guessMap(p, wb, opts, pickSheet) {
    let last = S.settings.lastFinMap || {};
    const sheet = pickSheet || (wb.SheetNames.includes(last.sheet) ? last.sheet : wb.SheetNames[0]);
    if (last.sheet && last.sheet !== sheet) last = {}; // different sheet or different workbook: guess afresh for it
    const aoa = sheetArrays(wb, sheet);
    const m = Object.assign({ layout: 'rows', headerRow: C.guessHeaderRow(aoa) }, last, { sheet, projVal: '' });
    if (last.sheet !== sheet) m.headerRow = C.guessHeaderRow(aoa);
    const t = C.sheetTable(aoa, m.headerRow), H = t.headers, has = (h) => h && H.includes(h);
    const find = (re, not) => H.find((h) => re.test(h) && !(not && not.test(h))) || '';
    if (!has(m.projCol)) m.projCol = find(/oracle|project\s*(no|num|#|id|code)/i) || find(/project/i);
    if (!last.sheet) {
      m.layout = C.periodColumns(t, S.settings).filter((c) => c.kind === 'q').length >= 2 ? 'periods' : C.monthColumns(t, opts).length >= 2 ? 'columns' : 'rows';
      m.monthCol = find(/month|period/i);
      m.billF = find(/bill|invoic/i, /actual|invoiced/i); m.billA = find(/(bill|invoic).*actual|actual.*(bill|invoic)|invoiced/i);
      m.revF = find(/rev/i, /actual|recogni/i); m.revA = find(/rev.*(actual|recogni)|(actual|recogni).*rev/i);
      m.labelCol = H.find((h) => C.distinctValues(t.rows, h, 50).some((v) => /bill|rev/i.test(v))) || '';
    }
    for (const k of ['monthCol', 'billF', 'billA', 'revF', 'revA', 'nameCol', 'labelCol']) if (!has(m[k])) m[k] = '';
    if (m.labelCol) {
      const vals = C.distinctValues(t.rows, m.labelCol, 200);
      if (!vals.includes(m.billLabel)) m.billLabel = vals.find((v) => /bill|invoic/i.test(v)) || '';
      if (!vals.includes(m.revLabel)) m.revLabel = vals.find((v) => /rev/i.test(v)) || '';
    }
    if (m.projCol) {
      // The project's value in that column is its Oracle project number; other names are only a fallback for projects without one.
      const ora = C.norm(p.oracle), ids = [p.dyn, p.name, p.customer].map((x) => C.norm(x)).filter(Boolean);
      const vals = C.distinctValues(t.rows, m.projCol, 2000);
      m.projVal = (ora && (vals.find((v) => C.norm(v) === ora) || vals.find((v) => C.norm(v).includes(ora))))
        || (!ora && (vals.find((v) => ids.includes(C.norm(v))) || vals.find((v) => ids.some((id) => id.length > 3 && C.norm(v).includes(id))))) || '';
    }
    if (p.finMap && p.finMap.sheet === sheet) Object.assign(m, p.finMap);
    return C.normalizeFinMap(m);
  }
  function openMapper(pid, ctx, onDone) {
    const p = proj(pid);
    if (!p || cust) return;
    rememberDialogBack();
    mapper = { pid, ctx, map: guessMap(p, ctx.wb, ctx.opts), onDone: onDone || null };
    drawer = null; hmodal = null; invm = null;
    rerender();
    const f = document.getElementById('mp-sheet'); if (f) f.focus();
  }
  function closeMapper() {
    if (!mapper) return;
    mapper = null;
    rerender();
    restoreDialogBack();
  }
  function mapperHtml() {
    if (!mapper) return '';
    try { return mapperHtmlInner(); } catch (e) {
      diagErr('Column window', e);
      const msg = e.message; mapper = null;
      pendingToast = 'Could not show the columns: ' + msg + '. Details are in Settings → Diagnostics.';
      return '';
    }
  }
  function mapperHtmlInner() {
    const p = proj(mapper.pid);
    if (!p || cust) { mapper = null; return ''; }
    const { wb, opts, file } = mapper.ctx, m = mapper.map;
    const aoa = sheetArrays(wb, m.sheet), t = C.sheetTable(aoa, m.headerRow);
    const mine = m.projCol ? t.rows.filter((r) => C.norm(r[m.projCol]) === C.norm(m.projVal)) : t.rows;
    const ex = (h) => { const r = mine.find((x) => String(x[h]).trim() !== '') ; const v = r ? String(r[h]).trim() : ''; return v ? ` (e.g. ${v.length > 24 ? v.slice(0, 24) + '…' : v})` : ''; };
    const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label == null ? v : label)}</option>`;
    const colSel = (k, label, none) => `<div><label for="mp-${k}">${esc(label)}</label><select id="mp-${k}" data-mp="${k}">${opt('', m[k], none || 'Not in this sheet')}${t.headers.map((h) => opt(h, m[k], h + ex(h))).join('')}</select></div>`;
    const valSel = (k, col, label) => `<div><label for="mp-${k}">${esc(label)}</label><select id="mp-${k}" data-mp="${k}">${opt('', m[k], 'Choose…')}${C.distinctValues(t.rows, col, 2000).map((v) => opt(v, m[k])).join('')}</select></div>`;
    let preview = '', ok = false;
    try {
      const r = C.readMapped(aoa, m, Object.assign({}, opts, { fy: S.settings }));
      const sum = (a, f) => a.reduce((n, x) => n + (Number(f(x)) || 0), 0);
      const { billing: wantB, revenue: wantR } = C.finReads(m);
      const parts = [];
      if (wantB) parts.push(`${r.billing.length} billing month${r.billing.length === 1 ? '' : 's'} (${money(sum(r.billing, (x) => x.amount))})`);
      if (wantR) parts.push(`${r.revenue.length} revenue month${r.revenue.length === 1 ? '' : 's'} (${money(sum(r.revenue, (x) => x.forecast))} forecast)`);
      if (!parts.length) throw new Error('Pick at least one billing or revenue column');
      if (!r.billing.length && !r.revenue.length) throw new Error('No amounts found with these choices');
      ok = true;
      preview = `Will read ${parts.join(' and ')} from ${r.matched} row${r.matched === 1 ? '' : 's'}.`;
      if (r.revenue.length) preview = `Will read ${parts.join(' and ')} from ${r.matched} row${r.matched === 1 ? '' : 's'}, ${monthLabel(r.revenue[0].period)} to ${monthLabel(r.revenue[r.revenue.length - 1].period)}.`;
    } catch (e) { preview = e.message + '.'; }
    const months = m.layout === 'columns' ? C.monthColumns(t, opts) : [];
    return `<div class="scrim" data-mpclose="1"></div><div class="hmodal mapm" id="mapm" role="dialog" aria-modal="true" aria-labelledby="mp-title">`
      + `<div class="ph"><h2 id="mp-title">Choose the columns to read</h2><button class="ic" data-mpclose="1" aria-label="Close">×</button></div>`
      + `<p class="cs-i" style="margin:2px 0 10px">${esc(file.name)} for ${esc(p.name)}. The file is read in this browser only and never leaves your PC. Your choices are saved on the project and used each time the file is read.</p>`
      + `<div class="grid2"><div><label for="mp-sheet">Sheet</label><select id="mp-sheet" data-mp="sheet">${wb.SheetNames.map((n) => opt(n, m.sheet)).join('')}</select></div>`
      + `<div><label for="mp-headerRow">Header row</label><select id="mp-headerRow" data-mp="headerRow">${aoa.slice(0, 30).map((r, i) => opt(String(i), String(m.headerRow), `Row ${i + 1}: ${(r || []).map((v) => String(v).trim()).filter(Boolean).slice(0, 4).join(' | ').slice(0, 60) || '(blank)'}`)).join('')}</select></div>`
      + colSel('projCol', 'Project column', 'The whole sheet is this project') + (m.projCol ? valSel('projVal', m.projCol, p.oracle ? `Oracle project number (${p.oracle})` : 'Oracle project number in that column') : '<div></div>') + '</div>'
      + `<fieldset class="mpl"><legend>Layout</legend><label><input type="radio" name="mp-layout" data-mp="layout" value="rows"${m.layout === 'rows' ? ' checked' : ''}> One row per month</label><label><input type="radio" name="mp-layout" data-mp="layout" value="columns"${m.layout === 'columns' ? ' checked' : ''}> Months across the columns</label><label><input type="radio" name="mp-layout" data-mp="layout" value="periods"${m.layout === 'periods' ? ' checked' : ''}> One row per project, months or quarters across the columns (finance revenue sheets)</label></fieldset>`
      + (m.layout === 'periods' ? periodPicker(t, m)
        : m.layout === 'rows'
        ? `<div class="grid2">${colSel('monthCol', 'Month column', 'Choose…')}${colSel('nameCol', MAP_LABELS.nameCol)}${colSel('billF', MAP_LABELS.billF)}${colSel('billA', MAP_LABELS.billA)}${colSel('revF', MAP_LABELS.revF)}${colSel('revA', MAP_LABELS.revA)}</div>`
        : `<p class="cs">${months.length ? `${months.length} month columns found: ${esc(monthLabel(months[0].period))} to ${esc(monthLabel(months[months.length - 1].period))}.` : 'No month columns in this header row. Try another header row.'} Amounts are read as forecasts.</p>`
          + `<div class="grid2">${colSel('labelCol', 'Row label column (Billing / Revenue)', 'None: every row is revenue')}<div></div>`
          + (m.labelCol ? valSel('billLabel', m.labelCol, 'Billing rows are labelled') + valSel('revLabel', m.labelCol, 'Revenue rows are labelled') : '') + '</div>')
      + `<p class="mpprev ${ok ? 'ok' : 'err'}" role="status">${esc(preview)}</p>`
      + `<div class="hmf"><button class="pri" id="mp-save"${ok ? '' : ' disabled'}>Save and read</button><button class="x" data-mpclose="1">Cancel</button></div>`
      + `<p class="cs">Billing becomes one billing line per month, due on the month’s last day; a month with an actual amount counts as invoiced. Revenue keeps your planned figures and takes the forecast and actuals from the sheet.</p></div>`;
  }
  /** Period columns of a finance sheet, each read as a forecast, an actual or not at all. */
  function periodPicker(t, m) {
    const cols = C.periodColumns(t, S.settings);
    if (!cols.length) return '<p class="cs">No month or quarter columns in this header row. Try another header row.</p>';
    const span = (c) => c.kind === 'q' ? `${monthLabel(c.from)} to ${monthLabel(c.to)} (${fq(c.to + '-01')}), shown on ${monthLabel(c.to)}` : monthLabel(c.period);
    const others = t.headers.filter((h) => !C.periodOfHeader(h, S.settings) && /^\d{4}\+$|unforecast/i.test(h.trim()));
    const rows = cols.map((c) => {
      const role = m.qCols && Object.prototype.hasOwnProperty.call(m.qCols, c.h) ? m.qCols[c.h] : c.role;
      return `<tr><td>${esc(c.h)}</td><td class="cs-i">${esc(span(c))}</td><td><select data-mpq="${esc(c.h)}" aria-label="Read ${esc(c.h)} as"><option value="f"${role === 'f' ? ' selected' : ''}>Forecast</option><option value="a"${role === 'a' ? ' selected' : ''}>Actual</option><option value=""${role === '' ? ' selected' : ''}>Don't read</option></select></td></tr>`;
    }).join('');
    return `<p class="cs">Each project row is summed (several rows with the same project number are added up). Quarter labels such as Q4'26 are read as the quarter starting in 2026, using the fiscal quarters in Settings; a quarter's amount goes on its last month. Columns about hours, backlog, budget, POC %, variance or inception to date are not read unless you choose them.</p>`
      + `<div class="scroll" style="max-height:260px"><table class="stack"><thead><tr><th>Column</th><th>Period</th><th>Read as</th></tr></thead><tbody>${rows}</tbody></table></div>`
      + (others.length ? `<p class="cs">Not read (no single period): ${esc(others.join(', '))}.</p>` : '');
  }
  const monthLabel = (period) => { const [y, mo] = period.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }); };
  function mapperChange(el) {
    const k = el.dataset.mp, m = mapper.map;
    m[k] = el.value;
    if (k === 'sheet') { mapper.map = C.normalizeFinMap(guessMap(proj(mapper.pid), mapper.ctx.wb, mapper.ctx.opts, el.value)); rerender(); const f = document.getElementById('mp-sheet'); if (f) f.focus(); return; }
    if (k === 'sheet' || k === 'headerRow') {
      const t = C.sheetTable(sheetArrays(mapper.ctx.wb, m.sheet), Number(m.headerRow));
      for (const c of ['projCol', 'monthCol', 'billF', 'billA', 'revF', 'revA', 'nameCol', 'labelCol']) if (!t.headers.includes(m[c])) m[c] = '';
      m.qCols = null;
    }
    if (k === 'projCol') {
      // Pre-select this project's Oracle project number in the newly chosen column.
      const pr = proj(mapper.pid), ora = C.norm(pr && pr.oracle);
      const vals = m.projCol && ora ? C.distinctValues(C.sheetTable(sheetArrays(mapper.ctx.wb, m.sheet), Number(m.headerRow)).rows, m.projCol, 2000) : [];
      m.projVal = (ora && (vals.find((v) => C.norm(v) === ora) || vals.find((v) => C.norm(v).includes(ora)))) || '';
    }
    if (k === 'labelCol') { m.billLabel = ''; m.revLabel = ''; }
    mapper.map = C.normalizeFinMap(m);
    rerender();
    const f = el.type === 'radio' ? document.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"][value="${CSS.escape(el.value)}"]`) : document.getElementById(el.id);
    if (f) f.focus();
  }
  async function mapperSave() {
    const { pid, ctx, map, onDone } = mapper;
    const p = proj(pid);
    if (!p) { closeMapper(); return; }
    const before = p.finMap;
    p.finMap = map;
    try {
      const note = await importFin(ctx.file, pid);
      S.settings.lastFinMap = Object.assign({}, map, { projVal: '' });
      if (map.projCol && map.projVal && !String(p.oracle || '').trim()) p.oracle = String(map.projVal).trim(); // the value picked is this project's Oracle number
      audit('Changed', `Billing and revenue columns mapped: sheet “${map.sheet}”, ${map.projCol ? map.projCol + ' = ' + map.projVal : 'whole sheet'}`, pid);
      mapper = null; dialogBack = null;
      if (onDone) await onDone(note); else { pendingToast = note; save(); }
    } catch (e) {
      p.finMap = before;
      const pr = document.querySelector('.mpprev'); if (pr) { pr.textContent = 'Could not read: ' + e.message + '.'; pr.className = 'mpprev err'; }
      return;
    }
    queueRender();
  }
  /** Re-open the mapping for a linked or uploaded file. */
  async function remapFin(pid, file) {
    const p = proj(pid), msg = document.getElementById('finmsg');
    try {
      if (!file) {
        const fh = await srcHandle(p);
        if (!fh) throw new Error('This file was linked on another laptop. Select Change file to choose it here');
        if (fh.requestPermission && (await fh.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Permission to read the file was not given');
        file = await fh.getFile();
      }
      const { wb, opts } = await readWorkbook(file, 'billing and revenue columns');
      openMapper(pid, { file, wb, opts }, async (note) => {
        const q = proj(pid);
        if (q && WS && (q.srcRel || q.srcLocal)) q.srcMod = file.lastModified;
        pendingToast = note; delete srcErr[pid]; save();
      });
    } catch (e) { diagErr('Map columns', e); if (msg) msg.textContent = 'Could not read the file: ' + e.message + '.'; }
  }
  function mapSummary(p) {
    const m = p.finMap;
    if (!m) return '';
    const lay = m.layout === 'periods' ? 'months or quarters across the columns' : m.layout === 'columns' ? 'months across the columns' : 'one row per month';
    return `<div class="cs">Columns: sheet “${esc(m.sheet)}”${m.projCol ? `, ${esc(m.projCol)} = ${esc(m.projVal)}` : ''}, ${lay} · <button class="btnlink" data-finunmap="${esc(p.id)}">Stop using the mapping</button></div>`;
  }

  /** Keep what an import or refresh changed, so it can be downloaded from the Financials tab. Added rows are kept only when existing data also changed. */
  function logChanges(p, entries, file) {
    if (!p || !entries.length || !entries.some((x) => x.what !== 'Added' || S[x.coll === 'Revenue' ? 'revenue' : 'billing'].some((r) => r.pid === p.id))) return;
    const at = new Date().toISOString(), by = byName();
    p.chgLog = C.normalizeChangeLog((p.chgLog || []).concat(entries.map((x) => Object.assign({ at, by, file }, x))));
  }
  function downloadChangeLog(pid) {
    const p = proj(pid); if (!p) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + C.changeLogCsv(p.chgLog || [], p.name)], { type: 'text/csv' }));
    a.download = `${p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'project'} change log ${today}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    audit('Downloaded', 'billing and revenue change log', pid);
  }
  /** Read a project's financials workbook and apply it in one step. Throws on any problem, changing nothing. */
  /** While a workbook is read, its project's Financials tab says so (the page can be busy for a few seconds). */
  const srcBusy = {};
  function setBusy(pid, text) {
    if (text) srcBusy[pid] = text; else delete srcBusy[pid];
    const el = document.getElementById('finbusy');
    if (el && Number(el.dataset.pid) === Number(pid)) { el.textContent = text || ''; el.hidden = !text; }
  }
  const busyLine = (p) => `<p id="finbusy" class="sub busy" role="status" data-pid="${esc(p.id)}"${srcBusy[p.id] ? '' : ' hidden'}>${esc(srcBusy[p.id] || '')}</p>`;
  async function importFin(file, pid) {
    setBusy(pid, `Reading ${file.name}… a large workbook can take a few seconds.`);
    await new Promise((r) => setTimeout(r, 40)); // let the status paint before the page gets busy
    try { return await importFinNow(file, pid); } finally { setBusy(pid, ''); }
  }
  async function importFinNow(file, pid) {
    const p = proj(pid);
    if (!p) throw new Error('That project no longer exists');
    const { wb, opts, rows } = await readWorkbook(file, 'billing and revenue source');
    const ctx = { file, wb, opts };
    const needMap = (why) => Object.assign(new Error(why), { needMap: ctx });
    const own = { defaultOwner: p.dm || '', defaultOwnerEmail: p.dmEmail || '' };
    let parsed;
    if (p.finMap) {
      // Read through the columns the user picked (any layout, e.g. a finance team's sheet that covers many projects).
      if (!wb.SheetNames.includes(p.finMap.sheet)) throw needMap(`The sheet “${p.finMap.sheet}” is no longer in “${file.name}”. Select Map columns to pick it again`);
      const r = C.readMapped(sheetArrays(wb, p.finMap.sheet), p.finMap, Object.assign(own, opts, { fy: S.settings }));
      const plannedOf = new Map(S.revenue.filter((x) => x.pid === pid).map((x) => [x.period, x.planned]));
      parsed = {
        billing: C.finReads(p.finMap).billing ? r.billing : null,
        revenue: C.finReads(p.finMap).revenue ? r.revenue.map((x) => {
          const planned = plannedOf.has(x.period) && plannedOf.get(x.period) !== '' ? plannedOf.get(x.period) : x.forecast;
          return Object.assign(x, { planned, status: x.actual !== '' ? 'Recognized' : x.forecast < planned ? 'At risk' : 'On track' });
        }) : null,
      };
      if (!parsed.billing && !parsed.revenue) throw needMap('The mapping picks no billing or revenue columns');
    } else {
      const billingName = wb.SheetNames.find((n) => /bill/i.test(n));
      const revenueName = wb.SheetNames.find((n) => /rev/i.test(n));
      if (!billingName && !revenueName) throw needMap('Choose which columns hold this project’s billing and revenue');
      try {
        parsed = C.parseFinancials(
          { billing: billingName ? rows(billingName) : null, revenue: revenueName ? rows(revenueName) : null },
          Object.assign(own, opts),
        );
      } catch (e) {
        // Sheets that only look like Billing or Revenue by name (e.g. a finance team's revenue file): pick the columns instead.
        if (/needs a|No sheet/.test(e.message)) throw needMap(e.message + '. Choose which columns hold this project’s figures');
        throw e;
      }
    }
    // Everything parsed: now commit in one go.
    const notes = [];
    let delays = [];
    const chg = [];
    if (parsed.billing) chg.push(...C.diffRows('billing', S.billing.filter((b) => b.pid === pid), parsed.billing).map((x) => Object.assign(x, { coll: 'Billing' })));
    if (parsed.revenue) chg.push(...C.diffRows('revenue', S.revenue.filter((r) => r.pid === pid), parsed.revenue).map((x) => Object.assign(x, { coll: 'Revenue' })));
    logChanges(p, chg, file.name);
    if (parsed.billing) {
      const old = S.billing.filter((b) => b.pid === pid);
      delays = C.billingDelays(old, parsed.billing, { file: file.name });
      S.billing = S.billing.filter((b) => b.pid !== pid).concat(parsed.billing.map((b) => Object.assign({ id: nextId(), pid }, b)));
      notes.push(`${parsed.billing.length} billing milestones`);
    }
    if (parsed.revenue) {
      S.revenue = S.revenue.filter((r) => r.pid !== pid).concat(parsed.revenue.map((r) => Object.assign({ id: nextId(), pid }, r)));
      notes.push(`${parsed.revenue.length} revenue months`);
    }
    for (const d of delays) addDelay(pid, d, 'Logged automatically', 'Forecast moved in ' + file.name);
    p.srcFile = file.name;
    p.srcRead = fmtDate(today) + ', ' + new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    save();
    audit('Workbook read', `${notes.join(' and ')} from ${file.name}` + (delays.length ? `, ${delays.length} delay${delays.length > 1 ? 's' : ''} logged` : ''), pid);
    const nChg = chg.filter((x) => x.what !== 'Added').length;
    return `Read ${notes.join(' and ')} from ${file.name}.` + (nChg ? ` ${plural(nChg, 'existing value')} changed (see the change log).` : '') + (delays.length ? ` Logged ${delays.length} new billing delay${delays.length > 1 ? 's' : ''}.` : '');
  }

  /**
   * Update milestones from a Microsoft Project plan saved as Excel (File > Save As > Excel workbook, or Export).
   * Milestones match by name: dates and status are updated, forecast moves are logged in the delay tracker, and new
   * milestones are added. Milestones that are not in the plan are kept.
   */
  /**
   * Read the workbook's Subtasks sheet, if it has one, and attach each row to the imported item (or else the
   * project's existing item) with the same title. Returns text for the message and the audit log.
   */
  function importSubs(wb, rows, opts, coll, pid, added) {
    const name = wb.SheetNames.find((n) => /sub.?task/i.test(n));
    if (!name) return { text: '', audit: '' };
    const data = rows(name);
    if (!data.length) return { text: '', audit: '' };
    const res = C.parseSubtasks(data, opts);
    const missed = C.attachSubtasks(res.items, added.concat(S[coll].filter((r) => r.pid === pid)));
    const n = res.items.length - missed.length;
    const miss = missed.length ? `; ${plural(missed.length, 'subtask')} skipped because no ${ADD_LABEL[coll]} is called ${[...new Set(missed.map((x) => '“' + x.parent + '”'))].slice(0, 3).join(', ')}` : '';
    return { text: ` and ${plural(n, 'subtask')}${miss}`, audit: `, ${plural(n, 'subtask')}${missed.length ? `, ${missed.length} skipped` : ''}` };
  }

  /* ---------- one-time import from a sheet with any headers ----------
   * Choosing a file opens a window that matches the sheet's columns to the tool's fields (guessed from the headers,
   * then from the choice saved last time). The user can keep the sheet's own layout: its header names and order, title
   * rows, column widths, number formats and the columns the tool doesn't use are saved on the project, and the
   * template and exports are written in that layout. The file is read in this browser only. */
  let importer = null; // { coll, pid, file, wb, opts, sheet, headerRow, cols, keep }
  const IMPORT_NAME = { actions: 'action items', risks: 'risks', billing: 'billing milestones', milestones: 'milestones' };
  const IMPORT_MSG = { actions: 'xlmsg', risks: 'xlrmsg', billing: 'xlbmsg', milestones: 'xlpmsg' };
  const IMPORT_SHEET = { actions: /action/i, risks: /risk/i, billing: /bill/i, milestones: /task|plan|milestone/i };
  const TEMPLATE_SHEET = { actions: 'Action items', risks: 'Risks', billing: 'Billing', milestones: 'Project plan' };
  /** A project's plan import choices: which rows are milestones, what to do with milestones the plan no longer has, group label. */
  const planOpts = (p) => Object.assign({ which: 'flag', missing: 'keep', groupLabel: 'Phase' }, (p && p.planOpts) || {});
  /** The saved layout of this project's sheet for a collection, or null. */
  const layoutOf = (p, coll) => (p && p.layouts && p.layouts[coll]) || null;
  const keptLayout = (p, coll) => { const l = layoutOf(p, coll); return l && l.keep ? l : null; };

  async function startImport(coll, file, pid) {
    const msg = document.getElementById(IMPORT_MSG[coll]);
    if (msg) msg.textContent = 'Reading ' + file.name + '…';
    try {
      const p = proj(pid);
      if (!p) throw new Error('That project no longer exists');
      if (coll === 'billing' && linkedColl(p, 'billing')) throw new Error('Billing for this project comes from its linked workbook. Edit that file instead');
      const { wb, opts, rows } = await readWorkbook(file, IMPORT_NAME[coll] + ' import');
      const saved = layoutOf(p, coll) || (S.settings.lastLayouts || {})[coll] || null;
      const sheet = (saved && wb.SheetNames.includes(saved.sheetName) && saved.sheetName)
        || wb.SheetNames.find((n) => IMPORT_SHEET[coll].test(n) && !/sub.?task|comment/i.test(n)) || wb.SheetNames[0];
      rememberDialogBack();
      importer = { coll, pid, file, wb, opts, rows, sheet, keep: saved ? !!saved.keep : false, saved };
      if (coll === 'milestones') Object.assign(importer, planOpts(p));
      importerSheet();
      if (msg) msg.textContent = '';
      drawer = null; hmodal = null; invm = null; mapper = null;
      rerender();
      const f = document.getElementById('im-save') || document.getElementById('im-sheet'); if (f) f.focus();
    } catch (err) {
      diagErr('Import ' + coll, err);
      if (msg) msg.textContent = 'Import failed: ' + err.message + '. Details are in Settings → Diagnostics.';
    }
  }
  function closeImporter() {
    if (!importer) return;
    importer = null;
    rerender();
    restoreDialogBack();
  }
  /** Pick the header row (the saved one when its headers still match) and guess the columns for the chosen sheet. */
  function importerSheet(keepRow) {
    const im = importer, saved = im.saved;
    const aoa = sheetArrays(im.wb, im.sheet);
    if (!keepRow) {
      const row = saved ? saved.title.length : -1;
      const same = row >= 0 && saved.headers.every((h) => C.sheetTable(aoa, row).headers.includes(h));
      im.headerRow = same ? row : C.guessHeaderRow(aoa);
    }
    const t = C.sheetTable(aoa, im.headerRow);
    im.cols = C.guessColumns(im.coll, t.headers, saved && saved.cols);
    return t;
  }
  /** Parse the mapped rows with the collection's own rules. Returns {items, extras}. Throws a readable error. */
  function importerParse() {
    const im = importer, p = proj(im.pid);
    const t = C.sheetTable(sheetArrays(im.wb, im.sheet), im.headerRow);
    const reqs = C.IMPORT_FIELDS[im.coll].filter((f) => f.req);
    if (!reqs.some((f) => im.cols[f.k])) throw new Error(`Choose the column that holds the ${reqs.map((f) => f.l).join(' or the ')}`);
    const a = C.applyColumns(im.coll, t, im.cols);
    if (!a.rows.length) throw new Error(`No rows have a value in “${reqs.filter((f) => im.cols[f.k]).map((f) => im.cols[f.k]).join('” or “')}”`);
    let items;
    if (im.coll === 'actions') items = C.parseActions(a.rows, Object.assign({ today, orgName: orgName(), customer: p.customer || '', groups: p.groups || [] }, im.opts)).items;
    else if (im.coll === 'risks') items = C.parseRisks(a.rows, im.opts).items;
    else if (im.coll === 'milestones') {
      items = C.parsePlan(a.rows, Object.assign({ which: im.which }, im.opts)).milestones;
      if (!items.length) throw new Error(im.which === 'all' ? 'No task rows were found' : 'No rows are flagged as milestones. Choose the Milestone flag column, or import every task row');
    } else {
      const parsed = C.parseFinancials({ billing: a.rows, revenue: null }, Object.assign({ defaultOwner: p.dm || '', defaultOwnerEmail: p.dmEmail || '' }, im.opts));
      items = parsed.billing; items.fields = parsed.billingColumns.fields;
    }
    return { items, extras: a.extras, other: a.other, table: t };
  }
  function importerHtml() {
    if (!importer) return '';
    try { return importerHtmlInner(); } catch (e) {
      diagErr('Import window', e);
      const msg = e.message; importer = null;
      pendingToast = 'Could not read the sheet: ' + msg + '. Details are in Settings → Diagnostics.';
      return '';
    }
  }
  function importerHtmlInner() {
    const im = importer, p = proj(im.pid);
    if (!p || cust) { importer = null; return ''; }
    const aoa = sheetArrays(im.wb, im.sheet), t = C.sheetTable(aoa, im.headerRow);
    const ex = (h) => { const r = t.rows.find((x) => String(x[h]).trim() !== ''); const v = r ? String(r[h]).trim() : ''; return v ? ` (e.g. ${v.length > 24 ? v.slice(0, 24) + '…' : v})` : ''; };
    const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label == null ? v : label)}</option>`;
    const taken = new Set(Object.values(im.cols));
    const fields = C.IMPORT_FIELDS[im.coll].map((f) => `<div><label for="im-c-${f.k}">${esc(f.l)}${f.req ? (C.IMPORT_FIELDS[im.coll].filter((x) => x.req).length > 1 ? ' (this or another starred field) *' : ' (required)') : ''}</label><select id="im-c-${f.k}" data-imcol="${f.k}">`
      + opt('', im.cols[f.k] || '', 'Not in this sheet')
      + t.headers.map((h) => opt(h, im.cols[f.k] || '', h + (taken.has(h) && im.cols[f.k] !== h ? ' (used)' : '') + ex(h))).join('') + '</select></div>').join('');
    let preview = '', ok = false, other = [];
    try {
      const r = importerParse();
      other = r.other;
      ok = true;
      if (im.coll === 'milestones') {
        const mg = C.mergePlan(S.milestones.filter((m) => m.pid === p.id), r.items);
        preview = `Found ${plural(r.items.length, 'milestone')}: ${mg.adds.length} new, ${mg.updates.length} with changes`
          + (mg.missing.length ? `; ${plural(mg.missing.length, 'milestone')} in Delivery Desk ${mg.missing.length === 1 ? 'is' : 'are'} not in this plan and will be ${im.missing === 'remove' ? 'removed' : 'kept'}` : '') + '.';
      } else preview = `Will import ${plural(r.items.length, IMPORT_NAME[im.coll].replace(/s$/, ''))}`
        + (im.coll === 'billing' ? ' (matching milestone names are updated, new ones added)' : '') + '.';
    } catch (e) { preview = e.message + '.'; other = t.headers.filter((h) => !taken.has(h)); }
    const otherNote = !other.length ? '' : im.keep
      ? `<p class="cs">Columns the tool doesn’t use are kept with each row and written back in exports: ${esc(other.join(', '))}. They never show in customer view.</p>`
      : `<p class="cs">Not imported: ${esc(other.join(', '))}.</p>`;
    return `<div class="scrim" data-imclose="1"></div><div class="hmodal mapm" id="imm" role="dialog" aria-modal="true" aria-labelledby="im-title">`
      + `<div class="ph"><h2 id="im-title">Import ${esc(IMPORT_NAME[im.coll])}</h2><button class="ic" data-imclose="1" aria-label="Close">×</button></div>`
      + `<p class="cs-i" style="margin:2px 0 10px">${esc(im.file.name)} for ${esc(p.name)}. The file is read in this browser only and never leaves your PC. Pick the column that holds each field; your choices are remembered for the next import.</p>`
      + `<div class="grid2"><div><label for="im-sheet">Sheet</label><select id="im-sheet" data-im="sheet">${im.wb.SheetNames.map((n) => opt(n, im.sheet)).join('')}</select></div>`
      + `<div><label for="im-headerRow">Header row</label><select id="im-headerRow" data-im="headerRow">${aoa.slice(0, 30).map((r, i) => opt(String(i), String(im.headerRow), `Row ${i + 1}: ${(r || []).map((v) => String(v).trim()).filter(Boolean).slice(0, 4).join(' | ').slice(0, 60) || '(blank)'}`)).join('')}</select></div></div>`
      + `<div class="grid2">${fields}</div>`
      + (im.coll === 'milestones' ? `<fieldset class="mpl"><legend>Which rows are milestones</legend>`
        + `<label><input type="radio" name="im-which" data-im="which" value="flag"${im.which !== 'all' ? ' checked' : ''}> Rows flagged as milestones (Milestone flag = Yes, or zero duration)</label>`
        + `<label><input type="radio" name="im-which" data-im="which" value="all"${im.which === 'all' ? ' checked' : ''}> Every task row (summary rows become groups)</label></fieldset>`
        + `<fieldset class="mpl"><legend>Milestones that are no longer in the plan</legend>`
        + `<label><input type="radio" name="im-missing" data-im="missing" value="keep"${im.missing !== 'remove' ? ' checked' : ''}> Keep them</label>`
        + `<label><input type="radio" name="im-missing" data-im="missing" value="remove"${im.missing === 'remove' ? ' checked' : ''}> Remove them (Undo puts them back)</label></fieldset>`
        + `<div class="grid2"><div><label for="im-glabel">Name for milestone groups</label><input id="im-glabel" data-im="glabel" value="${esc(im.groupLabel || 'Phase')}" placeholder="Phase, Stage, Workstream…"></div></div>`
        + '<p class="cs">These choices and the columns are saved with the project, so the next upload of the updated plan re-syncs the same way: milestones are matched by the plan’s task ID, then by name.</p>' : '')
      + `<fieldset class="mpl"><legend>Header format</legend>`
      + `<label><input type="radio" name="im-keep" data-im="keep" value="1"${im.keep ? ' checked' : ''}> Keep my sheet’s headers and layout</label>`
      + `<label><input type="radio" name="im-keep" data-im="keep" value=""${im.keep ? '' : ' checked'}> Use the standard Delivery Desk headers</label></fieldset>`
      + `<p class="cs">${im.keep ? 'Exports and the template for this project use your header names, column order, title rows, column widths and number formats. Colours and fonts aren’t kept.' : 'Exports and the template use the standard headers. You can switch to your format at any later import.'}</p>`
      + otherNote
      + `<p class="mpprev ${ok ? 'ok' : 'err'}" role="status">${esc(preview)}</p>`
      + `<div class="hmf"><button class="pri" id="im-save"${ok ? '' : ' disabled'}>Import</button><button class="x" data-imclose="1">Cancel</button></div></div>`;
  }
  function importerChange(el) {
    const im = importer;
    if (el.dataset.im === 'sheet') { im.sheet = el.value; importerSheet(); }
    else if (el.dataset.im === 'headerRow') { im.headerRow = Number(el.value); importerSheet(true); }
    else if (el.dataset.im === 'keep') im.keep = !!el.value;
    else if (el.dataset.im === 'which') im.which = el.value === 'all' ? 'all' : 'flag';
    else if (el.dataset.im === 'missing') im.missing = el.value === 'remove' ? 'remove' : 'keep';
    else if (el.dataset.im === 'glabel') im.groupLabel = el.value.trim().slice(0, 40) || 'Phase';
    else if (el.dataset.imcol) {
      const k = el.dataset.imcol;
      // A column holds one field: picking it here clears it from the other field.
      for (const [f, h] of Object.entries(im.cols)) if (h === el.value && f !== k) delete im.cols[f];
      if (el.value) im.cols[k] = el.value; else delete im.cols[k];
    }
    rerender();
    const f = el.type === 'radio' ? document.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"][value="${CSS.escape(el.value)}"]`) : document.getElementById(el.id);
    if (f) f.focus();
  }
  /** What to save about the sheet: header names and order, title rows, widths, number formats, merged title cells. */
  async function captureLayout(im, t) {
    const XL = window.XLSX;
    // Read once more for number formats and column widths only when keeping the sheet's own format.
    let ws = im.wb.Sheets[im.sheet];
    if (im.keep) {
      try { ws = XL.read(await im.file.arrayBuffer(), { type: 'array', cellNF: true, cellStyles: true, bookVBA: false }).Sheets[im.sheet] || ws; } catch (e) { /* keep the plain read */ }
    }
    const range = XL.utils.decode_range(ws['!ref'] || 'A1');
    const aoa = sheetArrays(im.wb, im.sheet);
    const colInfo = ws['!cols'] || [];
    const widths = t.headers.map((h, i) => { const c = colInfo[range.s.c + i]; return c ? (c.wch || (c.wpx ? c.wpx / 7 : 0) || c.width || 0) : 0; });
    const fmts = {};
    t.headers.forEach((h, i) => {
      for (let r = im.headerRow + 1; r < Math.min(aoa.length, im.headerRow + 60); r++) {
        const cell = ws[XL.utils.encode_cell({ r: range.s.r + r, c: range.s.c + i })];
        if (cell && cell.t === 'n' && cell.z && cell.z !== 'General') { fmts[h] = String(cell.z); break; }
      }
    });
    const txt = (v) => (v instanceof Date ? C.iso(v) : String(v == null ? '' : v));
    const title = aoa.slice(0, im.headerRow).map((r) => t.headers.map((h, i) => txt((r || [])[i])));
    const merges = (ws['!merges'] || []).map((m) => ({ s: { r: m.s.r - range.s.r, c: m.s.c - range.s.c }, e: { r: m.e.r - range.s.r, c: m.e.c - range.s.c } }));
    return C.normalizeLayout({ keep: im.keep, sheetName: im.sheet, headers: t.headers, cols: im.cols, widths, fmts, title, merges, filter: !!ws['!autofilter'] }, im.coll);
  }
  async function importerSave() {
    const im = importer, p = proj(im.pid);
    if (!p) { closeImporter(); return; }
    let r;
    try { r = importerParse(); } catch (e) {
      const pr = document.querySelector('#imm .mpprev'); if (pr) { pr.textContent = e.message + '.'; pr.className = 'mpprev err'; }
      return;
    }
    const layout = await captureLayout(im, r.table);
    const xc = (i) => (im.keep && Object.keys(r.extras[i] || {}).length ? r.extras[i] : null);
    const cols = Object.entries(im.cols).map(([k, h]) => h + ' → ' + (C.IMPORT_FIELDS[im.coll].find((f) => f.k === k) || {}).l).join(', ');
    const snap = snapRows(p.id, [im.coll, 'delays']);
    let note, what;
    if (im.coll === 'milestones') {
      const { updates, adds, missing } = C.mergePlan(S.milestones.filter((m) => m.pid === p.id), r.items);
      let moved = 0;
      for (const { row, changes } of updates) {
        const old = row.forecast;
        Object.assign(row, changes);
        if (changes.forecast && logForecastMove('Milestone', row, old, changes.forecast)) moved++;
      }
      for (const m of adds) S.milestones.push(Object.assign({ id: nextId(), pid: p.id, owner: p.dm || '', ownerEmail: p.dmEmail || '' }, m));
      const gone = im.missing === 'remove' ? new Set(missing.map((m) => m.id)) : new Set();
      if (gone.size) S.milestones = S.milestones.filter((m) => !(m.pid === p.id && gone.has(m.id)));
      p.planOpts = { which: im.which, missing: im.missing, groupLabel: im.groupLabel || 'Phase', file: im.file.name, at: new Date().toISOString(), by: byName() };
      const summary = `${adds.length} added, ${updates.length} updated${gone.size ? `, ${gone.size} removed` : missing.length ? `, ${missing.length} not in the plan kept` : ''}`;
      audit('Uploaded plan', `${im.file.name}: ${summary}`, p.id);
      what = `Updated milestones from the project plan: ${summary}`;
      note = `Project plan ${im.file.name}: ${summary}` + (moved ? `, ${moved} forecast move${moved === 1 ? '' : 's'} logged in the delay tracker` : '') + '.';
    } else if (im.coll === 'billing') {
      if (linkedColl(p, 'billing')) { importer = null; dialogBack = null; say('Billing for this project comes from its linked workbook.'); rerender(); return; }
      const old = S.billing.filter((b) => b.pid === p.id);
      r.items.forEach((b, i) => { const x = xc(i); if (x) b.xc = x; });
      const delays = C.billingDelays(old, r.items, { file: im.file.name });
      let added = 0, updated = 0;
      const chg = [];
      for (const { prev, row } of C.mergeBilling(old, r.items, r.items.fields.concat(im.keep ? ['xc'] : []))) {
        if (prev) {
          chg.push(...C.diffRows('billing', [prev], [Object.assign({}, prev, row)]).filter((x) => x.what === 'Changed').map((x) => Object.assign(x, { coll: 'Billing' })));
          Object.assign(prev, row); updated++;
        } else { S.billing.push(Object.assign({ id: nextId(), pid: p.id }, row)); added++; }
      }
      logChanges(p, chg, im.file.name);
      for (const d of delays) addDelay(p.id, d, 'Logged automatically', 'Forecast moved in ' + im.file.name);
      audit('Uploaded billing', `${im.file.name}: ${added} added, ${updated} updated`, p.id);
      what = `Imported billing: ${added} added, ${updated} updated`;
      note = `Billing from ${im.file.name}: ${added} added, ${updated} updated${chg.length ? ` (${plural(chg.length, 'value')} changed, in the change log)` : ''}`
        + (delays.length ? `, ${delays.length} forecast move${delays.length > 1 ? 's' : ''} logged in the delay tracker` : '') + '.';
    } else {
      const added = r.items.map((it, i) => { const o = Object.assign({ id: nextId(), pid: p.id, subs: [] }, it); const x = xc(i); if (x) o.xc = x; return o; });
      const subNote = importSubs(im.wb, im.rows, im.opts, im.coll, p.id, added);
      for (const it of added) S[im.coll].push(it);
      audit(im.coll === 'actions' ? 'Uploaded actions' : 'Uploaded risks', `${plural(added.length, IMPORT_NAME[im.coll].replace(/s$/, ''))} from ${im.file.name}${subNote.audit}`, p.id);
      note = `Imported ${plural(added.length, IMPORT_NAME[im.coll].replace(/s$/, ''))} from ${im.file.name}${subNote.text}.`;
      what = `Imported ${plural(added.length, IMPORT_NAME[im.coll].replace(/s$/, ''))}`;
    }
    recordUndo(p.id, snap, what, im.file.name);
    p.layouts = Object.assign({}, p.layouts, { [im.coll]: layout });
    S.settings.lastLayouts = Object.assign({}, S.settings.lastLayouts, { [im.coll]: layout });
    pendingToast = `${note} Columns: ${cols}.${im.keep ? ' Exports and the template now use your sheet’s format.' : ''}`;
    importer = null; dialogBack = null;
    save();
    queueRender();
  }

  /* ---------- undo the last import or bulk delete ----------
   * Before an import (or a delete of several rows) the project's rows in the registers it touches are noted. After it,
   * the project keeps what changed: the ids it added and the rows as they were before. Undo puts them back in one step,
   * instead of deleting imported rows one by one. Kept in the data file until the next import, Undo or Keep. */
  function snapRows(pid, colls) {
    const m = {};
    for (const c of colls) m[c] = new Map(S[c].filter((x) => x.pid === pid).map((x) => [x.id, JSON.stringify(x)]));
    return m;
  }
  function recordUndo(pid, snap, what, file) {
    const p = proj(pid);
    if (!p) return;
    const colls = {};
    for (const [c, before] of Object.entries(snap)) {
      const now = new Map(S[c].filter((x) => x.pid === pid).map((x) => [x.id, x]));
      const added = [...now.keys()].filter((id) => !before.has(id));
      const prev = [];
      for (const [id, js] of before) if (!now.has(id) || JSON.stringify(now.get(id)) !== js) prev.push(JSON.parse(js));
      if (added.length || prev.length) colls[c] = { added, prev };
    }
    p.lastImport = Object.keys(colls).length ? { at: new Date().toISOString(), by: byName(), what, file: file || '', colls } : null;
  }
  function undoImport(pid) {
    const p = proj(pid), u = p && p.lastImport;
    if (!u) return;
    let n = 0;
    for (const [c, ch] of Object.entries(u.colls || {})) {
      if (!C.COLLECTIONS.includes(c) || c === 'projects') continue;
      const gone = new Set(ch.added || []);
      n += S[c].filter((x) => x.pid === pid && gone.has(x.id)).length;
      S[c] = S[c].filter((x) => !(x.pid === pid && gone.has(x.id)));
      for (const row of ch.prev || []) {
        if (!row || row.pid !== pid) continue;
        const i = S[c].findIndex((x) => x.id === row.id);
        if (i >= 0) S[c][i] = row; else { S[c].push(row); S.next = Math.max(S.next, row.id + 1); }
        n++;
      }
    }
    p.lastImport = null;
    for (const s of Object.values(sel)) s.clear();
    save();
    audit('Undid import', `${u.what}${u.file ? ' from ' + u.file : ''}`, pid);
    pendingToast = `Undone: ${u.what}. ${plural(n, 'row')} put back as they were.`;
    rerender();
  }
  /** Bar on the project page offering to undo the last import or bulk delete. */
  function undoBar(p) {
    const u = p.lastImport;
    if (cust || !u || !u.colls) return '';
    return `<section class="attn imp noprint" id="undobar"><div class="attn-t"><div><h2>${esc(u.what)}${u.file ? ' from ' + esc(u.file) : ''}</h2>`
      + `<p class="cs-i">${esc(when(u.at))}${u.by ? ' · ' + esc(u.by) : ''}. Undo removes the rows it added and puts back the rows it changed or deleted. Edits made since then to those rows are lost.</p></div>`
      + `<div class="up"><button class="pri" id="undo-imp" data-pid="${esc(p.id)}">Undo</button><button class="x" id="undo-keep" data-pid="${esc(p.id)}">Keep it</button></div></div></section>`;
  }
  /** "Delete selected" for registers with ticked rows. */
  /* ---------- edit in the table, and change many rows at once ---------- */
  const gridOn = new Set();   // "coll|pid" registers shown with every column editable (this browser only)
  const bulkDraft = {};       // "coll|pid" -> { k, v, note }
  const BULK_SKIP = new Set(['title', 'name', 'item', 'mitigation', 'detail', 'recovery', 'notes', 'links', 'logged']);
  const bulkFields = (coll) => SCHEMA[coll].filter((c) => c.k && !BULK_SKIP.has(c.k) && !c.multi && !(cust && CUST_HIDDEN.has(c.k)));
  const selRows = (coll, pid) => (sel[coll] ? S[coll].filter((x) => x.pid === pid && sel[coll].has(x.id) && shownRow(coll, x)) : []);
  function bulkBar(coll, pid) {
    const rows = selRows(coll, pid);
    if (!rows.length || (cust && !SHARE_COLLS.has(coll))) return '';
    const key = coll + '|' + pid, fs = bulkFields(coll), b = bulkDraft[key] || (bulkDraft[key] = { k: fs.some((c) => c.k === 'status') ? 'status' : fs[0].k, v: '', note: '' });
    const c = fs.find((x) => x.k === b.k) || fs[0], r0 = rows[0];
    const opts = c.o ? optsOf(c, r0) : null;
    const val = opts ? `<select id="bk-v-${esc(coll)}" data-bv="${esc(key)}" aria-label="New value"><option value="">Choose…</option>${opts.map((o) => `<option value="${esc(o)}"${o === b.v ? ' selected' : ''}>${esc(c.lab ? c.lab(o, r0) : o === '' ? (c.blank || 'Not set') : o)}</option>`).join('')}</select>`
      : `<input id="bk-v-${esc(coll)}" data-bv="${esc(key)}" type="${c.t === 'date' ? 'date' : 'text'}"${c.t === 'num' ? ' inputmode="decimal"' : ''} value="${esc(b.v)}" aria-label="New value">`;
    return `<div class="bulk" role="group" aria-label="Change the selected rows"><span>${plural(rows.length, 'row')} selected · Set</span>`
      + `<select id="bk-k-${esc(coll)}" data-bk="${esc(key)}" aria-label="Field to change">${fs.map((x) => `<option value="${esc(x.k)}"${x.k === c.k ? ' selected' : ''}>${esc(withLabel(coll, x, pid).l)}</option>`).join('')}</select><span>to</span>${val}`
      + (cust ? '' : `<input id="bk-n-${esc(coll)}" data-bn="${esc(key)}" value="${esc(b.note)}" placeholder="Comment (needed to reopen closed items)" aria-label="Comment added to each row">`)
      + `<button class="pri" data-bapply="${esc(key)}">Apply to ${rows.length}</button><button class="x" data-bclear="${esc(coll)}">Clear selection</button></div>`;
  }
  function bulkApply(key) {
    const [coll, pidS] = key.split('|'), pid = Number(pidS), b = bulkDraft[key], rows = selRows(coll, pid);
    const c = b && bulkFields(coll).find((x) => x.k === b.k);
    if (!c || !rows.length) return;
    if (c.o && !b.v && !(optsOf(c, rows[0]) || []).includes('')) { say('Choose the new value first.'); return; }
    const note = cust ? '' : (b.note || '').trim();
    const reopening = c.k === 'status' && CLOSED[coll] ? rows.filter((r) => isClosedRow(coll, r) && !isClosedRow(coll, Object.assign({}, r, { status: b.v, actual: '' }))) : [];
    if (reopening.length && cust) { say('Reopen closed items outside customer view.'); return; }
    if (reopening.length && note.length < 3) { say(`${plural(reopening.length, 'selected row is', 'selected rows are')} closed. Add a comment that says why ${reopening.length === 1 ? 'it is' : 'they are'} being reopened.`); const n = document.getElementById('bk-n-' + coll); if (n) n.focus(); return; }
    const snap = snapRows(pid, [coll]);
    let n = 0, failed = 0;
    for (const r of rows) {
      const isRe = reopening.includes(r);
      if (isRe) {
        // Same as Reopen in the drawer: the comment goes into the history.
        const from = r.status; r.status = b.v;
        if ((coll === 'milestones' || coll === 'billing') && r.actual) r.actual = '';
        if (coll === 'handover') r.completed = '';
        if ('closed' in r) r.closed = '';
        addHist(r, { what: 'Reopened', from, to: b.v, note });
        audit('Reopened', `${ADD_LABEL[coll]} “${rowLabel(coll, r)}”: ${from} → ${b.v}. ${note}`, r.pid);
        n++; continue;
      }
      const before = JSON.stringify(r);
      const fake = { dataset: { e: coll, k: c.k, id: String(r.id) }, value: c.t === 'num' ? String(b.v) : b.v, type: '', id: '', classList: { contains: (x) => x === 'money' && c.t === 'num' }, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; } };
      if (!onFieldChange(fake, true)) { failed++; continue; }
      if (note && HIST_COLLS.has(coll)) addHist(r, { what: 'Comment', note });
      if (JSON.stringify(r) !== before) n++;
    }
    if (!n) {
      if (!failed) say('No rows changed.');
      return;
    }
    recordUndo(pid, snap, `Changed ${plural(n, 'row')}: ${c.l}`, '');
    b.note = '';
    save();
    pendingToast = `${c.l} set on ${plural(n, 'row')}.` + (failed ? ` (${plural(failed, 'row')} skipped)` : '');
    rerender();
  }
  function delSelBtn(coll, pid) {
    if (cust || !sel[coll]) return '';
    const n = S[coll].filter((x) => x.pid === pid && sel[coll].has(x.id) && shownRow(coll, x)).length;
    return n ? `<button class="x" data-delsel="${coll}" data-pid="${esc(pid)}">Delete ${n} selected</button>` : '';
  }

  /** Write items into a sheet in the saved layout of the user's own file. */
  function layoutSheet(layout, coll, items) {
    const XL = window.XLSX;
    const sch = {};
    for (const c of SCHEMA[coll]) if (c.k) sch[c.k] = c;
    const valueOf = (r, k) => (k === 'due' || k === 'created' || k === 'planned' || k === 'forecast' || k === 'actual'
      ? exportVal({ t: 'date' }, r[k]) : exportVal(sch[k] || {}, r[k]));
    const extraOf = (r, h) => (r.xc && r.xc[h] != null ? r.xc[h] : '');
    const L = C.layoutAoa(layout, items, valueOf, extraOf, { hide: cust ? [...CUST_HIDDEN] : [], omitExtras: cust });
    const ws = XL.utils.aoa_to_sheet(L.aoa, { dateNF: 'yyyy-mm-dd' });
    L.headers.forEach((h, c) => {
      const z = L.fmts[h];
      if (!z) return;
      for (let r = L.headerRow + 1; r < L.aoa.length; r++) { const cell = ws[XL.utils.encode_cell({ r, c })]; if (cell && cell.t === 'n') cell.z = z; }
    });
    if (L.widths.some(Boolean)) ws['!cols'] = L.widths.map((w) => ({ wch: w || 12 }));
    if (L.merges.length) ws['!merges'] = L.merges;
    if (layout.filter) ws['!autofilter'] = { ref: XL.utils.encode_range({ s: { r: L.headerRow, c: 0 }, e: { r: Math.max(L.headerRow, L.aoa.length - 1), c: Math.max(0, L.headers.length - 1) } }) };
    return ws;
  }

  /**
   * A ready-to-fill workbook: the standard headers (with a sheet of allowed values and, for action items and risks,
   * a Subtasks sheet), or the project's own saved layout with no rows.
   */
  /** Example rows in the project plan template: replace them with your own plan. */
  const PLAN_EXAMPLE = [
    { id: 1, phase: 'Initiation', name: 'Kick-off held', baseline: '2027-01-15', finish: '2027-01-15', pct: 0, milestone: 'Yes' },
    { id: 2, phase: 'Design', name: 'Solution design signed off', baseline: '2027-02-12', finish: '2027-02-19', pct: 0, milestone: 'Yes' },
    { id: 3, phase: 'Build', name: 'Lab environment ready', baseline: '2027-03-05', finish: '2027-03-05', pct: 0, milestone: 'Yes' },
    { id: 4, phase: 'Build', name: 'Configure core network functions', baseline: '2027-03-26', finish: '2027-03-26', pct: 0, milestone: 'No' },
    { id: 5, phase: 'Test', name: 'UAT complete', baseline: '2027-04-23', finish: '2027-04-30', pct: 0, milestone: 'Yes' },
    { id: 6, phase: 'Launch', name: 'Go-live', baseline: '2027-05-14', finish: '2027-05-14', pct: 0, milestone: 'Yes' },
  ];
  async function downloadTemplate(coll, pid, mine) {
    try {
      await loadSheetJS();
      const XL = window.XLSX, p = proj(pid), wb = XL.utils.book_new();
      const lay = mine ? keptLayout(p, coll) : null;
      if (lay) XL.utils.book_append_sheet(wb, layoutSheet(lay, coll, []), lay.sheetName || TEMPLATE_SHEET[coll]);
      else {
        const F = C.IMPORT_FIELDS[coll].filter((f) => f.tpl !== false);
        const ex = coll === 'milestones' ? PLAN_EXAMPLE.map((r) => F.map((f) => (r[f.k] == null ? '' : r[f.k]))) : [];
        const ws = XL.utils.aoa_to_sheet([F.map((f) => f.l)].concat(ex));
        ws['!cols'] = F.map((f) => ({ wch: f.req ? 40 : f.t ? 14 : 20 }));
        XL.utils.book_append_sheet(wb, ws, TEMPLATE_SHEET[coll]);
      }
      if (SUB_COLLS.has(coll)) {
        const ws = XL.utils.aoa_to_sheet([[coll === 'actions' ? 'Action' : 'Risk', 'Subtask', 'Owner', 'Due date', 'Status', 'Customer view']]);
        ws['!cols'] = [{ wch: 40 }, { wch: 36 }, { wch: 20 }, { wch: 14 }, { wch: 14 }, { wch: 22 }];
        XL.utils.book_append_sheet(wb, ws, 'Subtasks');
      }
      // Allowed values for each list column, with this project's organizations and groups.
      const lists = C.IMPORT_FIELDS[coll].filter((f) => f.o).map((f) => [f.l, C.OPTIONS[f.o]]);
      if (coll === 'actions') lists.splice(4, 0, ['Owner organization', orgOptions(pid)], ['Responsible group', (p && p.groups) || []]);
      if (SUB_COLLS.has(coll)) lists.push(['Subtask status', C.OPTIONS.subStatus]);
      const rows = Math.max(...lists.map((l) => l[1].length), 0);
      const aoa = [lists.map((l) => l[0])];
      for (let i = 0; i < rows; i++) aoa.push(lists.map((l) => l[1][i] || ''));
      aoa.push([], [coll === 'milestones'
        ? 'Dates: a real Excel date or YYYY-MM-DD. Baseline finish = planned date, Finish = current forecast. Milestone flag = Yes marks a milestone; choose "every task row" at import to take all rows. Keep the ID column so later uploads re-sync renamed tasks. Rename Phase to your own grouping (Stage, Workstream…).'
        : 'Dates: a real Excel date or YYYY-MM-DD. Values outside these lists are read as the closest match or the default. Rows are internal unless Customer view says Shared with customer.']);
      const ref = XL.utils.aoa_to_sheet(aoa);
      ref['!cols'] = lists.map(() => ({ wch: 24 }));
      XL.utils.book_append_sheet(wb, ref, 'Allowed values');
      const safe = (x) => String(x).replace(/[\\/:*?"<>|]+/g, ' ').trim();
      XL.writeFile(wb, safe(`${TEMPLATE_SHEET[coll]} template${lay && p ? ' - ' + p.name : ''}.xlsx`));
    } catch (e) {
      say('Could not make the template: ' + e.message);
    }
  }

  /* ---------- health update window ----------
   * Opens from the project header, the health badge (project or portfolio) and the details tab. It also opens by
   * itself on a project page when critical items are open and nobody has reviewed the health since they appeared:
   * open Critical action items, and open risks with high probability and high impact. */
  let hmodal = null;              // { pid, critical } while the window is open
  let hmFocus = false;            // focus the window on the next render
  const attnOpen = {};            // "attn-<pid>" | "inv-<pid>" -> whether details list is expanded
  const askLater = new Set((() => { try { return JSON.parse(sessionStorage.getItem('dd-later') || '[]'); } catch (e) { return []; } })()); // "pid|items" postponed (this tab only)
  const healthBtn = (p) => `<button class="hpill" data-health="${esc(p.id)}" title="Update health" aria-label="Health ${esc(p.health || 'Green')}. Update health">${pill(healthClass(p.health), p.health || 'Green')}</button>`;
  function criticalItems(pid) {
    const A = S.actions.filter((a) => a.pid === pid && C.isOpenAction(a) && a.severity === 'Critical').map((a) => ({ e: 'actions', r: a, why: 'Critical action' + (actLate(a) ? ', ' + daysBetween(a.due, today) + 'd late' : '') }));
    const K = S.risks.filter((k) => k.pid === pid && k.status !== 'Closed' && k.impact === 'High' && k.prob === 'High').map((k) => ({ e: 'risks', r: k, why: 'High probability, high impact risk' }));
    return A.concat(K);
  }
  const critSig = (items) => items.map((x) => x.e[0] + x.r.id).sort().join(',');
  /** Whether to prompt: critical items are open and this set has not been reviewed (or postponed in this tab). */
  function needsHealthPrompt(p) {
    const items = criticalItems(p.id);
    if (!items.length) return false;
    const sig = critSig(items);
    return p.healthAck !== sig && !askLater.has(p.id + '|' + sig);
  }
  /** Projects whose open critical items have not been reviewed yet (and not postponed in this tab). */
  const attention = () => (cust ? [] : S.projects.filter(needsHealthPrompt));
  /** Non-blocking bar on the project page: the critical items and the health question, answered in place. */
  function attnBar(p) {
    if (cust || !needsHealthPrompt(p)) return '';
    const items = criticalItems(p.id);
    const list = items.map((x) => `<li>${pill('p-bad', x.e === 'actions' ? 'Critical' : 'High risk')} <button class="rowbtn" data-edit="${esc(x.e)}" data-id="${esc(x.r.id)}">${esc(rowLabel(x.e, x.r))}</button> <span class="cs-i">${esc(x.why)}</span></li>`).join('');
    const compact = invDue(p.id).length > 0 || items.length > 2;
    const key = 'attn-' + p.id;
    const body = compact
      ? `<details class="attn-d" data-attnd="${esc(key)}"${attnOpen[key] ? ' open' : ''}><summary><i class="chev" aria-hidden="true"></i>Show ${plural(items.length, 'critical item')}</summary><ul class="attn-l">${list}</ul></details>`
      : `<ul class="attn-l">${list}</ul>`;
    return `<section class="attn noprint" id="attn" aria-labelledby="attn-h"><div class="attn-t"><div><h2 id="attn-h">${plural(items.length, 'critical item')} open. Does the health need updating?</h2>`
      + `<p class="cs-i">Health is ${esc(p.health || 'Green')}${(p.healthLog || []).length ? ' since ' + esc(when(p.healthLog[p.healthLog.length - 1].at)) : ''}.</p></div>`
      + `<div class="up"><button class="pri" data-health="${esc(p.id)}">Update health</button><button id="at-ok" data-pid="${esc(p.id)}">No change needed</button><button class="x" id="at-later" data-pid="${esc(p.id)}">Ask me later</button></div></div>`
      + `${body}</section>`;
  }
  function postpone(pid) {
    askLater.add(pid + '|' + critSig(criticalItems(pid)));
    try { sessionStorage.setItem('dd-later', JSON.stringify([...askLater])); } catch (e) { /* private mode */ }
    rerender();
  }
  function openHealth(pid, critical) { rememberDialogBack(); hmodal = { pid: Number(pid), critical: !!critical }; hmFocus = true; drawer = null; rerender(); }
  function closeHealth(later) {
    if (!hmodal) return;
    const p = proj(hmodal.pid);
    if (later && p) { askLater.add(p.id + '|' + critSig(criticalItems(p.id))); try { sessionStorage.setItem('dd-later', JSON.stringify([...askLater])); } catch (e) { /* private mode */ } }
    hmodal = null; rerender(); restoreDialogBack();
  }
  function healthModalHtml() {
    if (!hmodal) return '';
    const p = proj(hmodal.pid);
    if (!p || cust) { hmodal = null; return ''; }
    const items = criticalItems(p.id), crit = hmodal.critical && items.length;
    const dr = healthDraft[p.id] || { health: p.health || 'Green', note: '' };
    const last = (p.healthLog || []).slice(-1)[0];
    const list = items.map((x) => `<li><span>${pill('p-bad', x.e === 'actions' ? 'Critical' : 'High risk')} ${esc(rowLabel(x.e, x.r))}</span><span class="cs-i">${esc(x.why)}</span></li>`).join('');
    return `<div class="scrim" data-hmclose="1"></div><div class="hmodal" id="hmodal" role="dialog" aria-modal="true" aria-labelledby="hm-title">`
      + `<div class="ph"><h2 id="hm-title">${crit ? `${plural(items.length, 'critical item')} open on ${esc(p.name)}` : 'Update health: ' + esc(p.name)}</h2><button class="ic" data-hmclose="1" aria-label="Close">×</button></div>`
      + (crit ? `<p class="sub" style="margin-top:0">Health is ${pill(healthClass(p.health), p.health || 'Green')}${last ? ' since ' + esc(when(last.at)) : ''}. Does it need updating?</p><ul class="mini hmlist">${list}</ul>`
        : `<p class="sub" style="margin-top:0">Now ${pill(healthClass(p.health), p.health || 'Green')}${last ? ` · last updated ${esc(when(last.at))}${last.note ? ': “' + esc(last.note) + '”' : ''}` : ''}${items.length ? ` · ${plural(items.length, 'critical item')} open` : ''}</p>`)
      + `<div class="hform"><div><label for="hm-val">Health</label><select id="hm-val" data-pid="${esc(p.id)}">${O.health.map((h) => `<option${h === dr.health ? ' selected' : ''}>${h}</option>`).join('')}</select></div>`
      + `<div class="grow"><label for="hm-note">Comment <span class="req">(required to update)</span></label><textarea id="hm-note" data-pid="${esc(p.id)}" rows="3" placeholder="What changed, and what happens next">${esc(dr.note)}</textarea></div></div>`
      + `<p id="hm-msg" class="sub err" role="alert"></p>`
      + `<div class="hmf"><button class="pri" id="hm-save" data-pid="${esc(p.id)}">Update health</button>`
      + (crit ? `<button id="hm-ok" data-pid="${esc(p.id)}">No change needed</button><button class="x" id="hm-later">Ask me later</button>` : '<button class="x" data-hmclose="1">Cancel</button>')
      + `</div></div>`;
  }
  /* ---------- RVP directory ---------- */
  /** RVP is picked from the list admins keep in Settings; picking a name fills the email. */
  function rvpField(p) {
    const list = S.settings.rvps || [];
    if (!list.length) {
      return `<div><label for="pf-rvp">RVP</label><input id="pf-rvp" data-e="projects" data-id="${esc(p.id)}" data-k="rvp" value="${esc(p.rvp || '')}"><span class="cs">${isAdmin() ? 'Set up the RVP list in Settings to pick from it.' : 'An admin can set up an RVP list in Settings.'}</span></div>`
        + `<div><label for="pf-rvpEmail">RVP email</label><input id="pf-rvpEmail" data-e="projects" data-id="${esc(p.id)}" data-k="rvpEmail" type="email" value="${esc(p.rvpEmail || '')}"></div>`;
    }
    const known = list.some((x) => x.name === p.rvp);
    const opts = [''].concat(known || !p.rvp ? [] : [p.rvp], list.map((x) => x.name));
    const rvpMail = C.emailOrBlank(p.rvpEmail);
    return `<div><label for="pf-rvpsel">RVP</label><select id="pf-rvpsel" data-pid="${esc(p.id)}">${opts.map((n) => `<option value="${esc(n)}"${n === (p.rvp || '') ? ' selected' : ''}>${n ? esc(n) + (n === p.rvp && !known ? ' (not in the RVP list)' : '') : 'Choose…'}</option>`).join('')}</select></div>`
      + `<div><label>RVP email</label><div class="dval">${rvpMail ? `<a href="mailto:${esc(encodeURIComponent(rvpMail))}">${esc(rvpMail)}</a> ${cpy(rvpMail)}` : p.rvpEmail ? esc(p.rvpEmail) : '<span class="cs-i">Filled in from the RVP list</span>'}</div></div>`;
  }
  function rvpSettings() {
    const list = S.settings.rvps || [], admin = isAdmin();
    const rows = list.map((x, i) => admin
      ? `<tr><td data-l="Name"><input data-rvpname="${i}" value="${esc(x.name)}" aria-label="RVP name"></td><td data-l="Email"><div class="cpw"><input data-rvpemail="${i}" type="email" value="${esc(x.email)}" aria-label="RVP email">${cpy(x.email)}</div></td><td data-l="Projects" class="n">${S.projects.filter((p) => p.rvp === x.name).length || '–'}</td><td data-l=""><button class="ic" data-rvpdel="${i}" aria-label="Remove ${esc(x.name)}" title="Remove">×</button></td></tr>`
      : `<tr><td data-l="Name">${esc(x.name)}</td><td data-l="Email">${esc(x.email || '–')} ${cpy(x.email)}</td><td data-l="Projects" class="n">${S.projects.filter((p) => p.rvp === x.name).length || '–'}</td><td></td></tr>`).join('')
      || '<tr><td class="empty" colspan="4">No RVPs yet.</td></tr>';
    return `<section class="pnl" id="s-rvps"><h2>RVPs</h2><p class="cs" style="margin-top:0">${admin ? 'Names and emails of the RVPs. On each project the RVP is picked from this list and the email fills in. Renaming an RVP here updates their projects.' : 'Kept by admins. On each project the RVP is picked from this list.'}</p>`
      + `<div class="scroll"><table class="stack systbl"><thead><tr><th>Name</th><th>Email</th><th class="n">Projects</th><th><span class="vh">Remove</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
      + (admin ? `<p class="up"><button id="rvp-add">+ Add RVP</button>${S.projects.some((p) => p.rvp && !list.some((x) => x.name === p.rvp)) ? '<button class="x" id="rvp-import">Add the RVPs already on projects</button>' : ''}</p>` : '') + '</section>';
  }
  function rvpChange(el) {
    if (!isAdmin()) return;
    const list = S.settings.rvps || [], i = Number(el.dataset.rvpname != null ? el.dataset.rvpname : el.dataset.rvpemail), x = list[i];
    if (!x) return;
    if (el.dataset.rvpemail != null) {
      const e = C.emailOrBlank(el.value);
      if (el.value.trim() && !e) { say('That doesn\u2019t look like an email address.'); el.value = x.email; return; }
      x.email = e;
      for (const p of S.projects) if (p.rvp === x.name) p.rvpEmail = e;
      audit('Changed', `RVP ${x.name}: email ${e || '(blank)'}`);
    } else {
      const name = el.value.trim();
      if (!name || name === x.name) { el.value = x.name; return; }
      if (list.some((o, k) => k !== i && lc(o.name) === lc(name))) { say(`${name} is already in the list.`); el.value = x.name; return; }
      for (const p of S.projects) if (p.rvp === x.name) p.rvp = name;
      audit('Changed', `RVP ${x.name} renamed to ${name}`); x.name = name;
    }
    save(); queueRender();
  }

  /* ---------- environments (systems) ---------- */
  /** Named environments with a type, e.g. Lab 1 (Lab), Prod-East (Production). Activities and upgrades pick from them. */
  function sysEditor(p) {
    const used = (n) => S.activities.concat(S.upgrades).filter((r) => r.pid === p.id && r.system === n).length;
    const rows = (p.systems || []).map((x, i) => `<tr><td data-l="Name"><input id="sys-name-${i}" data-sysname="${i}" data-pid="${esc(p.id)}" value="${esc(x.name)}" aria-label="Environment name"></td>`
      + `<td data-l="Type"><select id="sys-type-${i}" data-systype="${i}" data-pid="${esc(p.id)}" aria-label="Environment type">${C.SYSTEM_TYPES.map((t) => `<option${t === x.type ? ' selected' : ''}>${t}</option>`).join('')}</select></td>`
      + `<td data-l=""><button class="ic" data-sysdel="${i}" data-pid="${esc(p.id)}" aria-label="Remove ${esc(x.name)}" title="Remove${used(x.name) ? ` (${plural(used(x.name), 'activity or upgrade', 'activities and upgrades')} use it)` : ''}">×</button></td></tr>`).join('')
      || '<tr><td class="empty" colspan="3">No environments yet.</td></tr>';
    return `<section class="pnl" id="s-systems"><h2>Environments</h2><p class="cs" style="margin:0 0 10px">Name each environment this project works on and give it a type, for example Lab 1 and Lab 2 (Lab), Pre-prod (Staging), Prod-East and Prod-West (Production). Activities and upgrades pick from this list; renaming one updates them too.</p>`
      + `<div class="scroll"><table class="stack systbl"><thead><tr><th>Name</th><th>Type</th><th><span class="vh">Remove</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
      + `<p><button data-sysadd="${esc(p.id)}">+ Add environment</button></p></section>`;
  }
  function sysChange(el) {
    const p = proj(el.dataset.pid), i = Number(el.dataset.sysname != null ? el.dataset.sysname : el.dataset.systype);
    if (!p || !p.systems[i]) return;
    const x = p.systems[i];
    if (el.dataset.systype != null) {
      if (x.type !== el.value) { audit('Changed', `Environment “${x.name}”: type ${x.type} → ${el.value}`, p.id); x.type = el.value; }
    } else {
      const name = el.value.trim();
      if (!name || name === x.name) { el.value = x.name; return; }
      if (p.systems.some((o, k) => k !== i && lc(o.name) === lc(name))) { say(`There is already an environment called ${name}.`); el.value = x.name; return; }
      let n = 0;
      for (const r of S.activities.concat(S.upgrades)) if (r.pid === p.id && r.system === x.name) { r.system = name; n++; }
      audit('Changed', `Environment “${x.name}” renamed to “${name}”${n ? ` (${plural(n, 'row')} updated)` : ''}`, p.id);
      for (const k of [...upgOpen]) if (k.startsWith(p.id + '|') && k.endsWith('|' + lc(x.name).trim())) upgOpen.delete(k);
      x.name = name;
    }
    save(); queueRender();
  }

  /* ---------- versions and upgrades ---------- */
  const upgOpen = new Set();   // "pid|component|system" whose history is expanded (this browser only)
  const upgKey = (pid, c, sys) => pid + '|' + lc(c).trim() + '|' + lc(sys).trim();
  function upgradeHist(pid, component, system, curId) {
    const h = C.upgradeHistory(S.upgrades.filter((u) => u.pid === pid), component, system);
    return `<ul class="hlist">${h.map((u) => `<li${u.id === curId ? ' class="cur"' : ''}><span class="cs-i">${fd(u.date)}</span> ${u.fromVer ? esc(u.fromVer) + ' → ' : ''}<span class="ver">${esc(u.version || '–')}</span>`
      + `${u.by ? ` <span class="cs-i">· ${esc(u.by)}</span>` : ''}${u.notes ? ` <span class="cs-i">· ${esc(u.notes)}</span>` : ''}</li>`).join('') || '<li class="cs-i">No upgrades recorded yet.</li>'}</ul>`;
  }
  /** Latest version of each component on each environment, its history one click away, and the full log below. */
  function upgradesPanel(p) {
    const U = S.upgrades.filter((u) => u.pid === p.id);
    const cur = C.latestVersions(U);
    const rows = cur.map((v) => {
      const key = upgKey(p.id, v.component, v.system), open = upgOpen.has(key);
      return `<tr class="click" data-edit="upgrades" data-id="${esc(v.row.id)}"><td data-l="Component" class="wide">${tt(v.component || 'Unnamed component')}</td><td data-l="Environment">${tx(v.system)}</td>`
        + `<td data-l="Current version" class="nw"><span class="ver">${esc(v.version || '–')}</span>${v.row.fromVer ? ` <span class="cs-i">from ${esc(v.row.fromVer)}</span>` : ''}</td>`
        + `<td data-l="Upgraded on" class="nw">${fd(v.date)}</td><td data-l="By">${person(v.row.by)}</td>`
        + `<td data-l=""><div class="up"><button class="tl" data-uph="${esc(key)}" aria-expanded="${open}">${open ? 'Hide history' : 'History'} (${v.count})</button>`
        + `<button class="x" data-add="upgrades" data-pid="${esc(p.id)}" data-comp="${esc(v.component)}" data-sys="${esc(v.system)}">Log upgrade</button></div></td></tr>`
        + (open ? `<tr class="hist"><td colspan="6">${upgradeHist(p.id, v.component, v.system, v.row.id)}</td></tr>` : '');
    }).join('') || '<tr><td class="empty" colspan="6">No components yet. Log the first upgrade or installed version.</td></tr>';
    const all = U.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id).map((u) => `<tr class="click" data-edit="upgrades" data-id="${esc(u.id)}">`
      + `<td data-l="Upgraded on" class="nw">${fd(u.date)}</td><td data-l="Component">${tt(u.component)}</td><td data-l="Environment">${tx(u.system)}</td>`
      + `<td data-l="Version" class="nw">${u.fromVer ? esc(u.fromVer) + ' → ' : ''}<span class="ver">${esc(u.version || '–')}</span></td><td data-l="By">${person(u.by)}</td><td data-l="Notes"><span class="cs-i">${esc(u.notes || '')}</span></td></tr>`).join('');
    return `<section class="pnl" id="s-upgrades"><div class="ph"><h2>Versions and upgrades</h2><div class="up">${exportMenu('upgrades', p.id)}</div></div>`
      + `<p class="cs" style="margin:0 0 10px">The latest version of each component on each environment. History shows every upgrade of that component; Log upgrade records the next one. The Excel export has the current versions and the full history.</p>`
      + `<div class="scroll"><table class="stack ed"><thead><tr><th>Component</th><th>Environment</th><th>Current version</th><th>Upgraded on</th><th>By</th><th><span class="vh">History</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
      + `<p><button data-add="upgrades" data-pid="${esc(p.id)}">+ Log upgrade</button></p>`
      + (U.length ? `<details class="hhist" id="upg-all"${upgAllOpen ? ' open' : ''}><summary>Full upgrade history (${U.length})</summary><div class="scroll"><table class="stack"><thead><tr><th>Upgraded on</th><th>Component</th><th>Environment</th><th>Version</th><th>By</th><th>Notes</th></tr></thead><tbody>${all}</tbody></table></div></details>` : '')
      + '</section>';
  }
  let upgAllOpen = false;

  /* ---------- reminder rules ----------
   * When reminder emails go out. An admin sets the workspace rules in Settings (the original schedule is the default);
   * a project can use its own rules under Details & setup. The Reminders page and the flow follow them. */
  const REM_KINDS = [['actions', 'Action items', 'due date'], ['billing', 'Billing milestones', 'forecast date'], ['milestones', 'Delivery milestones', 'forecast date']];
  const rulesFor = (p) => (p && p.remRules) || S.settings.remRules;
  function rulesTable(rules, scope, editable) {
    const a = (k, f) => `data-rr="${scope}" data-rk="${k}" data-rf="${f}"${editable ? '' : ' disabled'}`;
    return `<div class="scroll"><table class="stack"><thead><tr><th>Reminder</th><th>On</th><th>Days before the date</th><th>Repeat while overdue, every</th></tr></thead><tbody>`
      + REM_KINDS.map(([k, l, d]) => { const r = rules[k]; return `<tr><td data-l="Reminder">${l}<div class="cs">before the ${d}</div></td><td data-l="On"><input type="checkbox" ${a(k, 'on')} aria-label="${l} reminders on"${r.on ? ' checked' : ''}></td>`
        + `<td data-l="Days before"><input ${a(k, 'before')} value="${esc(r.before.join(', '))}" aria-label="${l}: days before the ${d}" placeholder="e.g. 7, 2, 0" style="max-width:10em"></td>`
        + `<td data-l="Repeat every"><input type="number" min="0" max="60" ${a(k, 'every')} value="${esc(r.every)}" aria-label="${l}: repeat every so many days while overdue" style="max-width:6em"> days <span class="cs-i">(0 = no overdue emails)</span></td></tr>`; }).join('')
      + `<tr><td data-l="Reminder">Monday slip digest</td><td data-l="On"><input type="checkbox" ${a('digest', 'on')} aria-label="Monday slip digest on"${rules.digest.on ? ' checked' : ''}></td><td colspan="2" class="cs-i">Billing slip and revenue below plan, each Monday</td></tr></tbody></table></div>`;
  }
  function remRulesSettings() {
    const ed = isAdmin(), def = JSON.stringify(S.settings.remRules) === JSON.stringify(C.normalizeRules(null));
    return `<section class="pnl" id="s-rules"><h2>Reminder rules</h2><p class="cs" style="margin-top:0">The default for every project in this workspace. ${ed ? 'Projects can use their own rules under Details &amp; setup.' : 'Only an admin can change the default; a project can use its own rules under Details &amp; setup.'}</p>`
      + rulesTable(S.settings.remRules, 'ws', ed) + (ed && !def ? '<p><button class="x" id="rr-reset">Reset to the original schedule</button></p>' : '') + '</section>';
  }
  function remRulesProject(p) {
    const own = !!p.remRules;
    return `<section class="pnl" id="s-prules"><h2>Reminder rules</h2><p class="up"><label class="fchip"><input type="checkbox" id="rr-own" data-pid="${esc(p.id)}"${own ? ' checked' : ''}> Use rules for this project only</label></p>`
      + (own ? rulesTable(p.remRules, String(p.id), true) : `<p class="cs">Using the workspace rules from Settings: ${esc(REM_KINDS.map(([k, l]) => { const r = S.settings.remRules[k]; return l.toLowerCase() + ' ' + (r.on ? (r.before.join(', ') || 'no') + ' days before' + (r.every ? ', every ' + r.every + ' days overdue' : '') : 'off'); }).join('; '))}.</p>`) + '</section>';
  }
  function remRuleChange(el) {
    const scope = el.dataset.rr, k = el.dataset.rk, f = el.dataset.rf;
    const p = scope === 'ws' ? null : proj(scope);
    if (scope === 'ws' ? !isAdmin() : !p) return;
    const cur = JSON.parse(JSON.stringify(rulesFor(p)));
    cur[k][f] = f === 'on' ? el.checked : el.value;
    const next = C.normalizeRules(cur, rulesFor(p));
    if (p) p.remRules = next; else S.settings = C.normalizeSettings(Object.assign({}, S.settings, { remRules: next }));
    save(); audit('Changed', `Reminder rules${p ? '' : ' (workspace default)'}: ${k} ${f} → ${f === 'on' ? (el.checked ? 'on' : 'off') : f === 'before' ? next[k].before.join(', ') : next[k].every}`, p ? p.id : null);
    rerender();
  }

  /* ---------- deleted projects ----------
   * Deleting a project moves it, with all its rows, to S.trash. It can be restored until the retention period (days,
   * set by an admin) runs out; then it is removed for good the next time anyone opens the workspace. */
  function purgeTrash() {
    const t = S.trash || [], kept = C.keptTrash(t, new Date().toISOString(), S.settings.trashDays);
    if (kept.length === t.length) return;
    const gone = t.filter((x) => !kept.includes(x));
    S.trash = kept; save();
    for (const x of gone) audit('Removed deleted project', `${x.project.name} (kept ${S.settings.trashDays} days)`, x.project.id);
  }
  const trashKey = (x) => x.at + '|' + x.project.id;
  const canPurge = (x) => !!me && (isAdmin() || lc(x.byEmail) === lc(me.email) || lc(x.project.createdBy || '') === lc(me.email));
  function trashView() {
    const days = S.settings.trashDays, now = Date.now();
    const rows = (S.trash || []).map((x) => {
      const n = Object.values(x.rows).reduce((a, l) => a + l.length, 0);
      const left = Math.max(0, Math.ceil(days - (now - Date.parse(x.at)) / 86400000));
      return `<tr><td data-l="Project">${esc(x.project.name)}${cs(esc(x.project.customer || ''))}</td><td data-l="Deleted">${esc(fmtAt(x.at))}${x.by ? cs('by ' + esc(x.by)) : ''}</td>`
        + `<td class="n" data-l="Rows">${n}</td><td data-l="Removed for good in">${left <= 3 ? pill('p-bad', plural(left, 'day')) : plural(left, 'day')}</td>`
        + `<td data-l=""><div class="up nw"><button data-trrest="${esc(trashKey(x))}">Restore</button>${canPurge(x) ? `<button class="x" data-trdel="${esc(trashKey(x))}">Delete now</button>` : ''}</div></td></tr>`;
    }).join('');
    return `<div class="head"><div><h1>Deleted projects</h1><p class="sub">Deleted projects stay here for ${plural(days, 'day')} and can be restored with everything they had. After that they are removed for good.</p></div></div>`
      + `<section class="pnl"><div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Deleted</th><th class="n">Rows</th><th>Removed for good in</th><th><span class="vh">Actions</span></th></tr></thead><tbody>${rows || '<tr><td class="empty" colspan="5">Nothing deleted.</td></tr>'}</tbody></table></div></section>`
      + `<section class="pnl"><h2>How long to keep deleted projects</h2>${isAdmin()
        ? `<div class="grid2"><div><label for="set-trashDays">Days</label><input id="set-trashDays" data-set="trashDays" type="number" min="1" max="3650" value="${esc(days)}"></div></div><p class="cs">Applies to everyone in this workspace.</p>`
        : `<p class="cs">${plural(days, 'day')}. An admin can change this.</p>`}</section>`;
  }
  function restoreTrash(key) {
    const x = (S.trash || []).find((t) => trashKey(t) === key);
    if (!x) return;
    const pr = Object.assign({}, x.project);
    if (S.projects.some((q) => q.id === pr.id)) { say('A project with the same id is already here.'); return; }
    S.projects.push(pr);
    for (const [k, list] of Object.entries(x.rows)) if (C.COLLECTIONS.includes(k)) for (const r of list) if (!S[k].some((y) => y.id === r.id)) S[k].push(r);
    S.trash = S.trash.filter((t) => t !== x);
    S = C.normalizeState(S);
    save(); audit('Restored project', pr.name, pr.id);
    pendingToast = `“${pr.name}” restored.`;
    location.hash = 'p-' + pr.id;
  }

  /* ---------- sales to operations handover ---------- */
  const stdHandover = () => String(S.settings.handoverItems || '').split('\n').map((x) => x.trim()).filter(Boolean);
  function handoverPanel(p) {
    const H = S.handover.filter((h) => h.pid === p.id);
    const done = H.filter((h) => !hoOpen(h)).length, late = H.filter(hoLate).length;
    const missing = stdHandover().filter((x) => !H.some((h) => lc(h.item).trim() === lc(x).trim())).length;
    const pctDone = H.length ? Math.round((done / H.length) * 100) : 0;
    const hst = handoverStatus(p.id);
    const head = `<div class="ph"><h2>Checklist ${pill(hst === 'Complete' ? 'p-ok' : hst === 'In progress' ? 'p-amb' : 'p-mut', hst)}</h2><div class="up">${H.length ? exportMenu('handover', p.id) : ''}</div></div>`;
    if (!H.length) {
      return `<section class="pnl" id="s-handover">${head}<p class="cs" style="margin:0 0 10px">Track what sales hands over to delivery before kick-off. Start from the standard checklist (set in Settings) and adjust it for this project, or add your own items.</p>`
        + `<p class="up"><button class="pri" id="ho-std" data-pid="${esc(p.id)}">Start from the standard checklist (${stdHandover().length} items)</button><button data-add="handover" data-pid="${esc(p.id)}">+ Add item</button></p></section>`;
    }
    return `<section class="pnl" id="s-handover">${head}`
      + `<div class="bars"><div class="br"><span>${done} of ${H.length} complete${late ? ' ' + pill('p-bad', late + ' overdue') : ''}</span><div class="tr"><i style="width:${pctDone}%"></i></div><span class="v">${pctDone}%</span></div></div>`
      + colFilterBar('handover', p.id) + editTable('handover', p.id)
      + (missing ? `<p class="lowp"><button class="tl" id="ho-std" data-pid="${esc(p.id)}">Add the ${plural(missing, 'missing standard item')}</button></p>` : '')
      + '</section>';
  }
  /** The project's handover as a whole: Not started, In progress, or Complete when every item is complete. */
  function handoverStatus(pid) {
    const H = S.handover.filter((h) => h.pid === pid);
    if (H.length && H.every((h) => h.status === 'Complete')) return 'Complete';
    return H.some((h) => h.status !== 'Not started') ? 'In progress' : 'Not started';
  }
  function addStdHandover(pid) {
    const p = proj(pid), have = new Set(S.handover.filter((h) => h.pid === pid).map((h) => lc(h.item).trim()));
    let n = 0;
    stdHandover().forEach((item, k) => {
      if (have.has(lc(item).trim())) return;
      S.handover.push({ id: nextId(), pid, item, status: 'Not started', owner: k < 4 ? 'Sales' : (p || {}).dm || '', due: t(7), completed: '', notes: '', links: '' }); n++;
    });
    save(); audit('Added', `${plural(n, 'checklist item')}`, pid);
    pendingToast = `Added ${plural(n, 'checklist item')}. Set owners and due dates, then tick them off as sales hands over.`;
    rerender();
  }

  /* ---------- invoicing ---------- */
  const invLater = new Set((() => { try { return JSON.parse(sessionStorage.getItem('dd-invlater') || '[]'); } catch (e) { return []; } })());
  const invKey = (b) => b.id + '|' + b.forecast;
  /** Billing milestones to invoice now (open, forecast within the lead days set in Settings), not postponed in this tab. */
  const invDue = (pid) => C.invoicesDue(S.billing.filter((b) => (pid == null ? !!proj(b.pid) : b.pid === pid)), today, S.settings.invoiceLead).filter((b) => !invLater.has(invKey(b)));
  const dueText = (b) => { const n = daysBetween(today, b.forecast); return n < 0 ? pill('p-bad', `Overdue ${-n}d`) : n === 0 ? pill('p-amb', 'Due today') : pill('p-amb', `Due in ${n}d`); };
  /** Non-blocking bar on the project page when invoices are due. */
  function invoiceBar(p) {
    if (cust) return '';
    const due = invDue(p.id);
    if (!due.length) return '';
    const ro = linkedColl(p, 'billing');
    if (due.length === 1) {
      const b = due[0];
      return `<section class="attn inv noprint" id="invbar" aria-labelledby="inv-h"><div class="attn-t"><div><h2 id="inv-h">1 invoice to raise</h2>`
        + `<p class="cs-i">${dueText(b)} <button class="rowbtn" data-inv="${esc(b.id)}">${esc(b.name)}</button> · ${esc(money(b.amount))} · ${fd(b.forecast)}</p></div>`
        + `<div class="up"><button class="pri" id="inv-go-${esc(b.id)}" data-inv="${esc(b.id)}">Create invoice email</button>${ro ? '' : `<button data-invdone="${esc(b.id)}">Mark invoiced</button>`}<button class="x" id="inv-later" data-pid="${esc(p.id)}">Remind me later</button></div></div></section>`;
    }
    const list = due.map((b) => `<li>${dueText(b)} <button class="rowbtn" data-inv="${esc(b.id)}">${esc(b.name)}</button> <span class="cs-i">${esc(money(b.amount))} · ${fd(b.forecast)}</span>`
      + `<span class="up"><button id="inv-go-${esc(b.id)}" data-inv="${esc(b.id)}">Create invoice email</button>${ro ? '' : `<button class="x" data-invdone="${esc(b.id)}">Mark invoiced</button>`}</span></li>`).join('');
    const compact = needsHealthPrompt(p) || due.length > 2;
    const key = 'inv-' + p.id;
    const body = compact
      ? `<details class="attn-d" data-attnd="${esc(key)}"${attnOpen[key] ? ' open' : ''}><summary><i class="chev" aria-hidden="true"></i>Show ${plural(due.length, 'due invoice')}</summary><ul class="attn-l">${list}</ul></details>`
      : `<ul class="attn-l">${list}</ul>`;
    return `<section class="attn inv noprint" id="invbar" aria-labelledby="inv-h"><div class="attn-t"><div><h2 id="inv-h">${plural(due.length, 'invoice')} to raise</h2>`
      + `<p class="cs-i">Billing milestones due within ${plural(S.settings.invoiceLead, 'day')}. Create the email from the invoice template, then mark the milestone invoiced.</p></div>`
      + `<div class="up"><button class="x" id="inv-later" data-pid="${esc(p.id)}">Remind me later</button></div></div>${body}</section>`;
  }
  let invm = null;           // { bid } while the invoice email window is open
  const invDraft = {};       // billing id -> { to, cc, subject, body } edited in the window
  function invoiceVars(b) {
    const p = proj(b.pid) || {};
    return { project: p.name || '', customer: p.customer || '', milestone: b.name || '', task: b.task || '', event: b.event || '', amount: money(b.amount),
      due: C.fmtDateFull(b.forecast || b.planned), planned: C.fmtDateFull(b.planned),
      oracle: p.oracle || '', dynamics: p.dyn || '', po: p.po || '', dm: p.dm || '', pm: p.dm || '', me: byName() || p.dm || '', today: C.fmtDateFull(today) };
  }
  function invoiceEmail(b) {
    if (invDraft[b.id]) return invDraft[b.id];
    const p = proj(b.pid) || {}, st = S.settings, v = invoiceVars(b);
    return { to: p.invTo || st.invoiceTo || '', cc: p.invCc || st.invoiceCc || '', subject: C.fillTemplate(String(p.invSubject || '').trim() || st.invoiceSubject, v), body: C.fillTemplate(String(p.invBody || '').trim() || st.invoiceBody, v) };
  }
  function invoiceModalHtml() {
    if (!invm) return '';
    const b = S.billing.find((x) => x.id === invm.bid), p = b && proj(b.pid);
    if (!b || !p || cust) { invm = null; return ''; }
    const m = invoiceEmail(b);
    const mailto = C.mailtoLink(m.to, m.cc, m.subject, m.body);
    return `<div class="scrim" data-invclose="1"></div><div class="hmodal invm" id="invm" role="dialog" aria-modal="true" aria-labelledby="inv-title">`
      + `<div class="ph"><h2 id="inv-title">Invoice email: ${esc(b.name)}</h2><button class="ic" data-invclose="1" aria-label="Close">×</button></div>`
      + `<p class="cs-i" style="margin:2px 0 10px">${esc(p.name)} · ${esc(money(b.amount))} · ${dueText(b)} · from the template in Settings; edit anything before sending.</p>`
      + `<div class="grid2"><div><label for="inv-to">To</label><div class="cpw"><input id="inv-to" data-bid="${esc(b.id)}" value="${esc(m.to)}" placeholder="billing@company.com">${cpyFrom('inv-to')}</div></div>`
      + `<div><label for="inv-cc">CC</label><div class="cpw"><input id="inv-cc" data-bid="${esc(b.id)}" value="${esc(m.cc)}">${cpyFrom('inv-cc')}</div></div></div>`
      + `<div style="margin-top:10px"><label for="inv-subject">Subject</label><input id="inv-subject" data-bid="${esc(b.id)}" value="${esc(m.subject)}"></div>`
      + `<div style="margin-top:10px"><label for="inv-body">Message</label><textarea id="inv-body" data-bid="${esc(b.id)}" rows="12">${esc(m.body)}</textarea></div>`
      + `<p id="inv-len-warn" class="cs err" role="status"${mailto.length > 1900 ? '' : ' hidden'}>This message is long (${mailto.length} characters) and may be cut off by Outlook when opened via mailto. Use Copy email instead.</p>`
      + `<div class="hmf"><a class="btnlink pri" id="inv-open" href="${esc(mailto)}">Open in Outlook</a><button id="inv-copy" data-bid="${esc(b.id)}">Copy email</button>`
      + (linkedColl(p, 'billing') ? '' : `<button data-invdone="${esc(b.id)}">Mark invoiced</button>`) + `<button class="x" data-invclose="1">Close</button></div>`
      + `<p class="cs">Open in Outlook starts a new email in your mail app with this text; attach the sign-off evidence there. ${linkedColl(p, 'billing') ? 'This project’s billing comes from its Excel file, so mark it invoiced there.' : ''}</p></div>`;
  }
  function openInvoice(bid) { rememberDialogBack(); invm = { bid: Number(bid) }; drawer = null; hmodal = null; rerender(); const f = document.getElementById('inv-to'); if (f) f.focus(); }
  function closeInvoice() { if (!invm) return; invm = null; rerender(); restoreDialogBack(); }
  function markInvoiced(bid) {
    const b = S.billing.find((x) => x.id === Number(bid));
    if (!b || linkedColl(proj(b.pid), 'billing')) return;
    b.status = 'Invoiced'; if (!b.actual) b.actual = today;
    const wasModal = !!(invm && invm.bid === b.id);
    delete invDraft[b.id]; if (wasModal) invm = null;
    save(); audit('Changed', `billing milestone “${b.name}”: marked invoiced on ${fmtDate(today)}`, b.pid);
    pendingToast = `“${b.name}” marked invoiced today.`;
    rerender();
    if (wasModal) restoreDialogBack();
  }
  function invPostpone(pid) {
    for (const b of invDue(Number(pid))) invLater.add(invKey(b));
    try { sessionStorage.setItem('dd-invlater', JSON.stringify([...invLater])); } catch (e) { /* private mode */ }
    rerender();
  }

  /* ---------- customer view: invoicing tab and report email ---------- */

  /** Billing milestones as the customer sees them (only when "Invoicing details" is on): read-only, no internal fields. */
  function custBilling(p) {
    const rows = S.billing.filter((b) => b.pid === p.id && visible('billing', b)).sort((a, b) => String(a.forecast || a.planned).localeCompare(String(b.forecast || b.planned)));
    const body = rows.map((b) => `<tr><td data-l="Milestone" class="wide">${tt(b.name)}</td><td data-l="Planned">${fd(b.planned)}</td><td data-l="Forecast">${fd(b.forecast)}</td>`
      + `<td data-l="Amount" class="n">${b.amount === '' || b.amount == null ? '–' : esc(money(b.amount))}</td><td data-l="Status">${stPill(b.status)}</td><td data-l="Invoiced on">${b.actual ? fd(b.actual) : '–'}</td>`
      + `<td data-l=""><div class="up nw">${hideBtn('billing', b)}</div></td></tr>`).join('');
    return `<section class="pnl" id="s-billing"><h2>Invoicing</h2><div class="scroll"><table class="stack ed"><thead><tr><th>Milestone</th><th>Planned</th><th>Forecast</th><th class="n">Amount</th><th>Status</th><th>Invoiced on</th><th><span class="vh">Hide</span></th></tr></thead>`
      + `<tbody>${body || '<tr><td class="empty" colspan="7">No billing milestones.</td></tr>'}</tbody></table></div></section>`
      + `<section class="pnl"><div class="ph"><h2>Billing runway</h2>${legend}</div>${runway(p.id)}</section>`;
  }

  let crm = null;             // { pid } while the customer report email window is open ('' = all of the customer's projects)
  const crmDraft = {};        // "customer|pid" -> { to, cc, subject } edited in the window
  const crmKey = () => cust + '|' + String(crm ? crm.pid : '');
  const crmPids = () => {
    const off = cvo().off || [];
    return (crm && crm.pid !== '' ? [Number(crm.pid)] : custProjects().map((p) => p.id))
      .filter((id) => { const p = proj(id); return p && p.customer === cust && !off.includes(p.id); });
  };
  /** To and CC from the stakeholders' "Customer report email" setting. */
  function crmRecipients(pids) {
    const ids = new Set(pids), pickM = (w) => [...new Set(S.contacts.filter((c) => ids.has(c.pid) && visible('contacts', c) && c.report === w).map((c) => C.emailOrBlank(c.email)).filter(Boolean))].join('; ');
    return { to: pickM('To'), cc: pickM('CC') };
  }
  function crmEmail() {
    const key = crmKey(), pids = crmPids();
    if (crmDraft[key]) return crmDraft[key];
    const r = crmRecipients(pids), one = pids.length === 1 ? proj(pids[0]) : null;
    return { to: r.to, cc: r.cc, subject: `${one ? one.name : cust}: project update, ${fmtDate(today)}` };
  }
  /** The report: the same things the customer sees on screen, as an email-friendly table layout and as plain text. */
  function custReport(pids) {
    const o = cvo();
    const th = 'style="text-align:left;border-bottom:1px solid #999;padding:4px 8px;font-size:13px"';
    const td = 'style="border-bottom:1px solid #ddd;padding:4px 8px;font-size:13px;vertical-align:top"';
    const d = (x) => (C.isDate(x) ? fmtDate(x) : x || '–');
    let html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#111"><h2 style="margin:0 0 4px;font-size:18px">${esc(pids.length === 1 ? proj(pids[0]).name : cust)}: project update</h2>`
      + `<p style="margin:0 0 10px;font-size:13px;color:#555">As of ${esc(fmtDate(today))}${me ? ' · ' + esc(me.name) : ''}</p>`;
    let text = `${pids.length === 1 ? proj(pids[0]).name : cust}: project update\nAs of ${fmtDate(today)}\n`;
    const sect = (title, heads, rows) => {
      html += `<h3 style="margin:12px 0 4px;font-size:15px">${esc(title)}</h3>` + (rows.length
        ? `<table style="border-collapse:collapse;margin:4px 0 12px"><tr>${heads.map((h) => `<th ${th}>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td ${td}>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
        : '<p style="margin:2px 0 12px;font-size:13px;color:#555">None.</p>');
      text += `\n${title}\n` + (rows.length ? rows.map((r) => '- ' + r.filter((c) => c && c !== '–').join(' | ')).join('\n') : '- None') + '\n';
    };
    for (const pid of pids) {
      const p = proj(pid);
      if (pids.length > 1) { html += `<h2 style="margin:16px 0 2px;font-size:16px;border-top:2px solid #0b1f4b;padding-top:8px">${esc(p.name)}</h2>`; text += `\n== ${p.name} ==\n`; }
      const of = (c) => S[c].filter((r) => r.pid === pid && visible(c, r));
      sect('Delivery milestones', ['Milestone', 'Planned', 'Forecast', 'Status'], of('milestones').sort((a, b) => String(a.forecast || a.planned).localeCompare(String(b.forecast || b.planned)))
        .map((m) => [m.name, d(m.planned), m.actual ? 'Done ' + d(m.actual) : d(m.forecast), m.status || '']));
      sect('Open action items', ['Action', 'Owner', 'Due', 'Status'], of('actions').filter(C.isOpenAction).sort((a, b) => String(a.due).localeCompare(String(b.due)))
        .map((a) => [a.title, a.owner || 'Unassigned', d(a.due), a.status + (actLate(a) ? ' (overdue)' : '')]));
      if (o.risks) sect('Risks', ['Risk', 'Impact', 'Mitigation', 'Owner', 'Status'], of('risks').filter((k) => k.status !== 'Closed').map((k) => [k.title, k.impact || '', k.mitigation || '', k.owner || '', k.status || '']));
      if (o.delays) sect('Delays', ['What slipped', 'Original forecast', 'Current forecast', 'Delay', 'Quarter', 'Root cause'], of('delays').map((x) => [x.item, d(x.from), d(x.to), C.isDate(x.from) && C.isDate(x.to) ? daysBetween(x.from, x.to) + ' days' : '', delayQuarterText(x), x.reason && x.reason !== 'Not set' ? x.reason : '']));
      if (o.invoicing) sect('Invoicing', ['Milestone', 'Forecast', 'Amount', 'Status'], of('billing').filter(C.isOpenBilling).map((b) => [b.name, d(b.forecast), b.amount === '' || b.amount == null ? '' : money(b.amount), b.status || '']));
    }
    return { html: html + '</div>', text };
  }
  function crmModalHtml() {
    if (!crm) return '';
    if (!cust) { crm = null; return ''; }
    const pids = crmPids(), m = crmEmail(), rep = custReport(pids);
    const mailto = C.mailtoLink(m.to, m.cc, m.subject, rep.text);
    const none = !m.to && !m.cc;
    return `<div class="scrim" data-crmclose="1"></div><div class="hmodal invm" id="crm" role="dialog" aria-modal="true" aria-labelledby="crm-title">`
      + `<div class="ph"><h2 id="crm-title">Email this report</h2><button class="ic" data-crmclose="1" aria-label="Close">×</button></div>`
      + `<p class="cs-i" style="margin:2px 0 10px">${none ? 'No stakeholder is set to To or CC yet. Set “Customer report email” on each stakeholder, or type addresses here.' : 'To and CC come from each stakeholder’s “Customer report email” setting.'} The report holds only what this customer view shows.</p>`
      + `<div class="grid2"><div><label for="crm-to">To</label><div class="cpw"><input id="crm-to" value="${esc(m.to)}">${cpyFrom('crm-to')}</div></div>`
      + `<div><label for="crm-cc">CC</label><div class="cpw"><input id="crm-cc" value="${esc(m.cc)}">${cpyFrom('crm-cc')}</div></div></div>`
      + `<div style="margin-top:10px"><label for="crm-subject">Subject</label><input id="crm-subject" value="${esc(m.subject)}"></div>`
      + `<div class="crmprev" id="crm-prev" tabindex="0" aria-label="Report preview">${rep.html}</div>`
      + `<p id="crm-len-warn" class="cs err" role="status"${mailto.length > 1900 ? '' : ' hidden'}>This report is long, so Outlook may cut it off when opened this way. Select Copy report, start the email with Open in Outlook, and paste.</p>`
      + `<div class="hmf"><a class="btnlink pri" id="crm-open" href="${esc(mailto)}">Open in Outlook</a><button id="crm-copy">Copy report (formatted)</button><button class="x" data-crmclose="1">Close</button></div>`
      + `<p class="cs">Open in Outlook starts the email with a plain-text report. For the formatted tables, select Copy report and paste it into the email body.</p></div>`;
  }
  function openCrm(pid) { rememberDialogBack(); crm = { pid: pid == null ? '' : String(pid) }; drawer = null; hmodal = null; invm = null; rerender(); const f = document.getElementById('crm-to'); if (f) f.focus(); }
  function closeCrm() { if (!crm) return; crm = null; rerender(); restoreDialogBack(); }
  async function copyCrm() {
    const rep = custReport(crmPids());
    try {
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([rep.html], { type: 'text/html' }), 'text/plain': new Blob([rep.text], { type: 'text/plain' }) })]);
      } else if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(rep.text);
      else throw new Error('no clipboard');
      say('Report copied. Paste it into the email body.');
      audit('Copied customer report', cust);
    } catch (e) { say('Could not copy automatically. Select the preview and press Ctrl+C.'); }
  }

  /** "No change needed": record that the health was reviewed against the open critical items. */
  function confirmHealth(pid) {
    const p = proj(pid);
    if (!p) return;
    const items = criticalItems(pid);
    const typed = ((document.getElementById('hm-note') || {}).value || '').trim();
    const note = typed || `Reviewed with ${plural(items.length, 'critical item')} open (${items.map((x) => rowLabel(x.e, x.r)).join('; ')}); no change needed.`;
    p.healthLog = (p.healthLog || []).concat({ at: new Date().toISOString(), health: p.health || 'Green', from: p.health || 'Green', note, by: byName() });
    p.healthAck = critSig(items);
    delete healthDraft[pid];
    save();
    audit('Health reviewed', `${p.health || 'Green'}, no change: ${note}`, pid);
    pendingToast = `Health kept at ${p.health || 'Green'}. The review is in the health history.`;
    const wasModal = !!hmodal;
    hmodal = null; rerender();
    if (wasModal) restoreDialogBack();
  }

  /** Record a health update. A comment is required, and every update stays in the project's health history. */
  function saveHealth(pid, pre) {
    pre = pre || 'hm';
    const p = proj(pid);
    if (!p) return;
    const health = (document.getElementById(pre + '-val') || {}).value || p.health || 'Green';
    const noteEl = document.getElementById(pre + '-note');
    const note = (noteEl ? noteEl.value : '').trim();
    if (note.length < 3) {
      const m = document.getElementById(pre + '-msg');
      if (m) m.textContent = 'Add a comment that explains the health, then select Update health.';
      if (noteEl) { noteEl.setAttribute('aria-invalid', 'true'); noteEl.focus(); }
      return;
    }
    const from = p.health || 'Green';
    p.healthLog = (p.healthLog || []).concat({ at: new Date().toISOString(), health, from, note, by: byName() });
    p.health = health;
    p.healthAck = critSig(criticalItems(pid)); // an update counts as a review of the open critical items
    delete healthDraft[pid];
    const wasModal = !!(hmodal && hmodal.pid === pid);
    if (wasModal) hmodal = null;
    save();
    audit('Health updated', `${from} → ${health}: ${note}`, pid);
    pendingToast = from === health ? `Health comment added (${health}).` : `Health changed from ${from} to ${health}.`;
    rerender();
    if (wasModal) restoreDialogBack();
  }

  /* ---------- shared workspace folder ---------- */

  const FS = 'showDirectoryPicker' in window && window.self === window.top;
  let WS = null;            // directory handle of the open workspace
  let wsName = '';
  let wsRev = 0;            // revision of the data file we last loaded or wrote
  let wsBase = '';          // the data file as we last loaded or wrote it: the common ancestor for merging
  let mergeNote = null;     // { clashes, at }: fields that both this person and another manager changed
  let copyNote = [];        // OneDrive conflict copies of the data file waiting for a decision
  let wsSaved = '';
  let dirty = false;        // local edits not yet written
  let editSeq = 0;          // bumped on every edit, so a save only clears `dirty` for the edits it wrote
  let writeTimer = null;
  let pendingWS = null;     // remembered folder waiting for permission
  const srcErr = {};

  // One queue for every read or write of the workspace, so they never interleave.
  let chain = Promise.resolve();
  function locked(fn) {
    const run = chain.then(fn);
    chain = run.catch(() => {});
    return run;
  }

  // IndexedDB key-value store for folder and file handles. Each call opens and closes its own connection.
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open('delivery-desk', 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('kv', mode);
        const q = fn(tx.objectStore('kv'));
        tx.oncomplete = () => { db.close(); resolve(q && q.result); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
    });
  }
  const kvGet = (k) => idb('readonly', (st) => st.get(k)).catch(() => null);
  const kvSet = (k, v) => idb('readwrite', (st) => st.put(v, k)).catch(() => null);
  const handleKey = (pid) => 'src-' + (S.wsId || 'local') + '-' + pid;
  const newWsId = () => 'ws-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  const clock = () => new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  async function readDataFile(dir) {
    const f = await (await dir.getFileHandle(DATA_FILE)).getFile();
    const text = await f.text();
    return C.normalizeState(JSON.parse(text));
  }

  function scheduleWrite() {
    editSeq++;
    dirty = true;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => { writeTimer = null; locked(writeWS); }, SAVE_DEBOUNCE_MS);
    hdr();
  }

  function flushAuditNow() {
    if (!WS || !auditQ.length) return Promise.resolve();
    clearTimeout(auditTimer); auditTimer = null;
    return locked(flushAudit);
  }

  function flushNow() {
    if (!WS || !dirty) return Promise.resolve();
    clearTimeout(writeTimer);
    writeTimer = null;
    return locked(writeWS);
  }

  /**
   * Write local changes. The file carries a revision number: if someone else saved since we last read it,
   * both sets of changes are merged field by field against the version this tab last read. Where both people
   * changed the same field, this person's value (the latest change) is kept and the clash is listed in a bar
   * so they can switch to the other value.
   */
  async function writeWS() {
    if (!WS || !dirty) return;
    const dir = WS;
    try {
      let current = null;
      try { current = await readDataFile(dir); } catch (e) {
        if (e.name !== 'NotFoundError') throw e; // unreadable (for example mid-sync): keep edits and retry
      }
      if (current && current.rev !== wsRev) {
        let base = null;
        try { base = wsBase ? JSON.parse(wsBase) : null; } catch (e) { base = null; }
        const { state, clashes } = C.mergeStates(base || current, S, current);
        S = state; wsRev = current.rev; wsBase = JSON.stringify(current);
        const shown = clashes.filter((c) => (c.path[0] !== 'users' || c.deleted) && canResolveClash(c, c.deleted ? 'del' : 'theirs'));
        if (shown.length) {
          const all = (mergeNote ? mergeNote.clashes : []).concat(shown);
          mergeNote = { clashes: all.slice(0, 50), more: (mergeNote ? mergeNote.more : 0) + Math.max(0, all.length - 50), at: clock() };
        }
        diag('merge', `Merged with a save by another manager; ${clashes.length} field clashes`);
        audit('Merged', `Saved together with changes from another manager${clashes.length ? ` (${plural(clashes.length, 'field')} changed by both; mine kept)` : ''}`);
        if (!cust) pendingToast = shown.length ? '' : 'Merged your edits with changes another manager saved.';
        queueRender();
      }
      S.wsId = S.wsId || (current && current.wsId) || newWsId();
      S.rev = wsRev + 1;
      const seq = editSeq;
      const text = JSON.stringify(S);
      const fh = await dir.getFileHandle(DATA_FILE, { create: true });
      const w = await fh.createWritable();
      try {
        await w.write(text);
        await w.close();
      } catch (e) {
        await w.abort().catch(() => {});
        throw e;
      }
      wsRev = S.rev; wsSaved = clock(); wsBase = text;
      // An edit made while the file was being written is still unsaved: keep it dirty so the next write picks it up.
      if (editSeq === seq) dirty = false;
      else if (!writeTimer) writeTimer = setTimeout(() => { writeTimer = null; locked(writeWS); }, SAVE_DEBOUNCE_MS);
      hdr();
    } catch (e) {
      say('Could not save to the workspace folder (' + e.message + '). Retrying shortly.');
      clearTimeout(writeTimer);
      writeTimer = setTimeout(() => { writeTimer = null; locked(writeWS); }, 5000);
    }
  }

  /* ---------- merging with other managers' saves ---------- */

  const fieldName = (coll, k) => {
    const f = (SCHEMA[coll] || []).find((x) => x.k === k);
    return f ? f.l : String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  };
  const shortVal = (v) => {
    if (v == null || v === '') return '(empty)';
    if (typeof v === 'object') return Array.isArray(v) ? plural(v.length, 'entry', 'entries') : '(several fields)';
    const t = String(v);
    return t.length > 60 ? t.slice(0, 57) + '…' : t;
  };
  /** Where a clash is, in words: the item and the field. */
  function clashWhere(c) {
    const coll = c.path[0];
    if (coll === 'settings') return { item: 'Settings', field: c.path.slice(1).filter((x) => typeof x === 'string').map((x) => fieldName('', x)).join(' › ') || 'Settings' };
    const row = c.path.length > 1 ? C.atPath(S, c.path.slice(0, 2)) || c.mine || c.theirs : null;
    const pr = row && coll !== 'projects' && row.pid != null ? proj(row.pid) : null;
    const label = row ? (coll === 'trash' && row.project ? row.project.name : rowLabel(coll, row)) : coll;
    const item = (coll === 'projects' ? 'Project ' : coll === 'trash' ? 'Deleted project ' : (ADD_LABEL[coll] || coll) + ' ') + '“' + label + '”' + (pr ? ' in ' + pr.name : '');
    const rest = c.path.slice(2).filter((x) => typeof x === 'string');
    return { item, field: rest.length ? rest.map((x, i) => fieldName(i ? '' : coll, x)).join(' › ') : '' };
  }
  const ADMIN_SETTINGS = new Set(['rvps', 'remRules', 'trashDays']);
  function canResolveClash(c, how) {
    if (!c || !c.path || !c.path.length) return false;
    const coll = c.path[0];
    if (coll === 'users') return isAdmin();
    if (coll === 'settings' && ADMIN_SETTINGS.has(c.path[1])) return isAdmin();
    if (coll === 'projects' && how === 'del') return canDeleteProject(C.atPath(S, c.path));
    if (coll === 'trash' && how === 'del') { const x = C.atPath(S, c.path); return x ? canPurge(x) : isAdmin(); }
    return true;
  }
  function mergeBar() {
    let h = '';
    if (mergeNote && mergeNote.clashes.length) {
      const rows = mergeNote.clashes.map((c, i) => {
        const w = clashWhere(c);
        if (c.deleted) {
          const what = c.deleted === 'mine' ? 'You deleted it; another manager changed it. It is kept.' : 'Another manager deleted it; you changed it. It is kept.';
          return `<li><span>${esc(w.item)}</span> <span class="cs-i">${esc(what)}</span>${canResolveClash(c, 'del') ? ` <button class="rowbtn" data-clash="${i}" data-how="del">Delete it</button>` : ''}</li>`;
        }
        return `<li><span>${esc(w.item)}${w.field ? ' · ' + esc(w.field) : ''}</span> <span class="cs-i">yours: ${esc(shortVal(c.mine))} · theirs: ${esc(shortVal(c.theirs))}</span>${canResolveClash(c, 'theirs') ? ` <button class="rowbtn" data-clash="${i}" data-how="theirs">Use their value</button>` : ''}</li>`;
      }).join('');
      h += `<section class="attn noprint" id="mergebar" aria-labelledby="mg-h"><div class="attn-t"><div><h2 id="mg-h">Merged with changes another manager saved at the same time</h2>`
        + `<p class="cs-i">${plural(mergeNote.clashes.length + mergeNote.more, 'field')} changed by both of you (${esc(mergeNote.at)}). Your change was kept${mergeNote.more ? `; the first ${mergeNote.clashes.length} are listed` : ''}. Everything else from both of you is saved.</p></div>`
        + `<div class="up"><button class="x" data-clashok>Keep mine for all</button></div></div><ul class="attn-l">${rows}</ul></section>`;
    }
    for (const c of copyNote) {
      h += `<section class="attn noprint" aria-label="Conflict copy"><div class="attn-t"><div><h2>OneDrive kept a conflict copy: ${esc(c.name)}</h2>`
        + `<p class="cs-i">This happens when two laptops saved before syncing (saved ${esc(new Date(c.mod).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))}). Merging adds the items and comments it has that the main file lacks; values already in the main file are not changed. The copy itself is left in the folder.</p></div>`
        + `<div class="up"><button class="pri" data-copymerge="${esc(c.key)}">Merge it in</button><button class="x" data-copyskip="${esc(c.key)}">Ignore</button></div></div></section>`;
    }
    return h;
  }
  async function useClash(i, how) {
    const c = mergeNote && mergeNote.clashes[i];
    if (!c) return;
    if (!canResolveClash(c, how)) { say('You don’t have permission to make that change.'); return; }
    const w = clashWhere(c);
    if (how === 'del' && c.path[0] === 'projects' && c.path.length === 2) {
      const dp = C.atPath(S, c.path);
      if (dp) {
        const rows = {};
        for (const k of C.COLLECTIONS) if (k !== 'projects') {
          rows[k] = S[k].filter((x) => x.pid === dp.id);
          S[k] = S[k].filter((x) => x.pid !== dp.id);
        }
        S.projects = S.projects.filter((x) => x.id !== dp.id);
        if (!(S.trash || []).some((x) => x.project && x.project.id === dp.id)) {
          S.trash = (S.trash || []).concat({ at: new Date().toISOString(), by: byName(), byEmail: me ? me.email : '', project: dp, rows });
        }
      }
    } else if (how === 'del') C.atPath(S, c.path, null);
    else C.atPath(S, c.path, c.theirs);
    S = C.normalizeState(S);
    mergeNote.clashes.splice(i, 1);
    if (!mergeNote.clashes.length) mergeNote = null;
    audit('Changed', how === 'del' ? `Deleted ${w.item} after a merge` : `Used the other manager's value for ${w.item}${w.field ? ' · ' + w.field : ''}`);
    pendingToast = how === 'del' ? 'Deleted.' : 'Their value is used.';
    save();
  }

  // OneDrive names a conflict copy after the laptop, e.g. "delivery-desk-data-LAPTOP-12.json".
  const COPY_RE = /^delivery-desk-data[-\s(].+\.json$/i;
  const copySkipped = () => { try { return JSON.parse(localStorage.getItem('dd-copyskip') || '[]'); } catch (e) { return []; } };
  async function findCopies() {
    if (!WS || !WS.entries) return;
    const found = [];
    try {
      for await (const [name, h] of WS.entries()) {
        if (h.kind !== 'file' || !COPY_RE.test(name) || name === DATA_FILE) continue;
        const f = await h.getFile();
        const key = name + '|' + f.lastModified;
        if (!copySkipped().includes(key)) found.push({ name, mod: f.lastModified, key, h });
      }
    } catch (e) { return; }
    const was = copyNote.map((c) => c.key).join(), now = found.map((c) => c.key).join();
    copyNote = found;
    if (was !== now) queueRender();
  }
  function skipCopy(key) {
    const k = copySkipped().filter((x) => x !== key).concat(key).slice(-50);
    try { localStorage.setItem('dd-copyskip', JSON.stringify(k)); } catch (e) { /* private mode */ }
    copyNote = copyNote.filter((c) => c.key !== key);
  }
  async function mergeCopyIn(key) {
    await locked(async () => {
      const c = copyNote.find((x) => x.key === key);
      if (!c) return;
      let copy;
      try { copy = C.normalizeState(JSON.parse(await (await c.h.getFile()).text())); } catch (e) { say('Could not read ' + c.name + ': ' + e.message); return; }
      const r = C.mergeCopy(S, copy);
      S = r.state;
      skipCopy(key);
      audit('Changed', `Merged conflict copy ${c.name}: ${r.added} items added, ${r.joined} comments or history entries added`);
      if (!cust) pendingToast = r.added || r.joined ? `Merged ${c.name}: ${plural(r.added, 'item')} and ${plural(r.joined, 'comment or history entry', 'comments or history entries')} added.` : `${c.name} had nothing the main file lacks.`;
      save();
    });
  }

  async function openWS(dir) {
    await locked(async () => {
      // Finish writing the old workspace before switching, so its edits can't land in the new folder.
      if (WS && dirty) { clearTimeout(writeTimer); writeTimer = null; await writeWS(); }
      if (WS && auditQ.length) { clearTimeout(auditTimer); auditTimer = null; await flushAudit(); }
      clearTimeout(writeTimer); writeTimer = null;
      let state;
      try {
        state = await readDataFile(dir);
      } catch (e) {
        if (e.name !== 'NotFoundError') { say('Could not read ' + DATA_FILE + ': ' + e.message); return; }
        state = C.blankState();
        state.wsId = newWsId();
      }
      resetUiState();
      WS = dir; wsName = dir.name; pendingWS = null; auditQ = [];
      S = state; wsRev = state.rev; dirty = !state.rev; wsSaved = ''; wsBase = JSON.stringify(state); mergeNote = null; copyNote = [];
      for (const k of Object.keys(srcErr)) delete srcErr[k];
      for (const k of Object.keys(srcFailed)) delete srcFailed[k];
      await kvSet('ws', dir);
      if (dirty) await writeWS();
    });
    hdr(); rerender();
    locked(async () => { await syncSources(); await findCopies(); });
  }

  async function srcHandle(p) {
    if (p.srcRel) {
      let h = WS;
      const parts = p.srcRel.split('/');
      for (const d of parts.slice(0, -1)) h = await h.getDirectoryHandle(d);
      return h.getFileHandle(parts[parts.length - 1]);
    }
    return p.srcLocal ? kvGet(handleKey(p.id)) : null;
  }

  /** Re-read linked workbooks that are newer than the last import. Runs inside the workspace lock. */
  const srcFailed = {}; // project id -> lastModified of a workbook version that failed to read
  async function syncSources() {
    if (!WS) return;
    let changed = false;
    const setErr = (id, msg) => { if ((srcErr[id] || '') !== msg) { changed = true; if (msg) srcErr[id] = msg; else delete srcErr[id]; } };
    for (const p of S.projects) {
      if (!p.srcRel && !p.srcLocal) continue;
      try {
        const fh = await srcHandle(p);
        if (!fh) { setErr(p.id, 'This file was linked on another laptop. Select Change file to choose it on this one.'); continue; }
        if (fh.queryPermission && (await fh.queryPermission({ mode: 'read' })) !== 'granted') { setErr(p.id, 'Select Read now to allow access to this file.'); continue; }
        const f = await fh.getFile();
        // Only newer files: an older copy still syncing must never roll the data back.
        if (f.lastModified > (Number(p.srcMod) || 0)) {
          if (typing()) continue;
          // A version that already failed is not read again every 20 seconds (a large file would freeze the page each time).
          if (srcFailed[p.id] === f.lastModified) continue;
          srcFailed[p.id] = f.lastModified;
          const msg = await importFin(f, p.id);
          if (!cust) pendingToast = msg;
          delete srcFailed[p.id];
          p.srcMod = f.lastModified;
          save();
          changed = true;
        }
        setErr(p.id, '');
      } catch (e) {
        if (e.needMap) { setErr(p.id, e.message + '. Select Map columns.'); continue; }
        if (e.name !== 'NotFoundError') diagErr('Automatic re-read', e);
        setErr(p.id, e.name === 'NotFoundError'
          ? `Can’t find ${p.srcRel || p.srcFile}. Check that the folder is still syncing, or choose the file again.`
          : `Could not read ${p.srcFile || 'the file'}: ${e.message}. It is read again when the file changes, or select Read now. Details are in Settings → Diagnostics.`);
      }
    }
    if (changed && !typing()) queueRender();
  }

  const defKey = () => 'findef-' + (S.wsId || 'local');
  /** A project starts using the default finance workbook: link it, then read it (the column window opens the first time). */
  async function useDefault(pid) {
    const p = proj(pid), f = defFin(), msg = document.getElementById('finmsg');
    if (!p || !f) return;
    if (f.rel) Object.assign(p, { srcRel: f.rel, srcLocal: false });
    else {
      const fh = await kvGet(defKey());
      if (!fh) { if (msg) msg.textContent = 'The finance workbook was chosen on another laptop. Choose it here once with Choose another file, or set it again in Settings.'; return; }
      await kvSet(handleKey(pid), fh); Object.assign(p, { srcRel: '', srcLocal: true });
    }
    Object.assign(p, { src: '', srcFile: f.file, srcMod: 0, srcDefault: true });
    delete srcFailed[pid]; save(); audit('Linked workbook', `default finance workbook ${f.rel || f.file}`, pid);
    readFin(pid);
  }
  /** Change where the default finance workbook is; every project using it follows and is read again. */
  async function pickDefault() {
    const msg = document.getElementById('findefmsg');
    let fh;
    try { [fh] = await window.showOpenFilePicker({ startIn: WS, types: [{ description: 'Excel workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'], 'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm'], 'application/vnd.ms-excel': ['.xls'] } }] }); }
    catch (e) { if (e.name !== 'AbortError' && msg) msg.textContent = 'Could not open the file picker: ' + e.message; return; }
    const rel = WS ? await WS.resolve(fh) : null;
    S.settings.finSrc = Object.assign({}, S.settings.finSrc || {}, { rel: rel ? rel.join('/') : '', file: fh.name, local: !rel });
    if (!rel) await kvSet(defKey(), fh);
    for (const p of S.projects.filter((x) => x.srcDefault)) {
      if (rel) Object.assign(p, { srcRel: rel.join('/'), srcLocal: false }); else { await kvSet(handleKey(p.id), fh); Object.assign(p, { srcRel: '', srcLocal: true }); }
      Object.assign(p, { srcFile: fh.name, srcMod: 0 }); delete srcFailed[p.id];
    }
    save(); audit('Changed', `Settings: default finance workbook ${rel ? rel.join('/') : fh.name}`);
    await refreshDefault();
  }
  /** Read the default finance workbook again for every project that uses it. */
  async function refreshDefault() {
    const users = S.projects.filter((x) => x.srcDefault);
    if (!users.length) { say('No project uses the default finance workbook yet.'); return; }
    for (const p of users) { p.srcMod = 0; delete srcFailed[p.id]; }
    await locked(syncSources);
    const bad = users.filter((p) => srcErr[p.id]).length;
    const ok = users.filter((p) => !srcErr[p.id] && p.srcMod > 0).length;
    const wait = users.length - bad - ok;
    if (!cust) pendingToast = `Refreshed ${plural(ok, 'project')} from the finance workbook`
      + (bad ? `; ${plural(bad, 'project')} need attention (see their Financials tab)` : '')
      + (wait ? `; ${plural(wait, 'project')} will update once you finish typing` : '') + '.';
    queueRender();
  }
  /** Read an uploaded copy for every project that uses the default finance workbook. */
  async function uploadDefault(file) {
    const msg = document.getElementById('findefmsg');
    const defPath = S.settings.finSrc && S.settings.finSrc.path;
    const users = S.projects.filter((x) => x.srcDefault || (!WS && defPath && x.src && x.src === defPath));
    if (!users.length) { if (msg) msg.textContent = 'No project uses the default finance workbook yet. Link a project to the default finance workbook on its Financials tab first.'; return; }
    if (msg) msg.textContent = 'Reading ' + file.name + '…';
    let ok = 0; const need = [];
    for (const p of users) {
      try { await importFin(file, p.id); ok++; } catch (e) { diagErr('Upload finance workbook', e); need.push(p.name); }
    }
    pendingToast = `Read ${file.name} for ${plural(ok, 'project')}.` + (need.length ? ` Not read for ${need.join(', ')}: open the project and use Map columns.` : '');
    save(); queueRender();
  }
  async function pickFin(pid) {
    const msg = document.getElementById('finmsg');
    let fh;
    try {
      [fh] = await window.showOpenFilePicker({
        startIn: WS,
        types: [{ description: 'Excel workbook', accept: {
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
          'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm'],
          'application/vnd.ms-excel': ['.xls'] } }],
      });
    } catch (e) {
      if (e.name !== 'AbortError' && msg) msg.textContent = 'Could not open the file picker: ' + e.message;
      return;
    }
    setBusy(pid, `Linking ${fh.name}…`);
    await locked(async () => {
      // Look the project up again: another manager's save may have replaced the data while the picker was open.
      const p = proj(pid);
      if (!WS || !p) return;
      try {
        const rel = await WS.resolve(fh);
        const f = await fh.getFile();
        const link = async (q) => {
          if (rel) { q.srcRel = rel.join('/'); q.srcLocal = false; }
          else { q.srcRel = ''; q.srcLocal = true; await kvSet(handleKey(pid), fh); }
          q.src = ''; q.srcFile = fh.name;
          q.srcMod = f.lastModified;
          delete srcErr[pid];
          // The first workbook linked becomes the default finance workbook; linking the default file again marks the project as using it.
          const def = S.settings.finSrc;
          if (!def || !(def.rel || def.local)) { S.settings.finSrc = Object.assign({}, def || {}, { rel: q.srcRel, file: fh.name, local: !q.srcRel }); if (!q.srcRel) await kvSet(defKey(), fh); q.srcDefault = true; }
          else q.srcDefault = !!(q.srcRel && def.rel === q.srcRel);
        };
        // Read the workbook first, so a file that fails to parse never becomes the project's link.
        let note;
        try { note = await importFin(f, pid); } catch (e) {
          if (!e.needMap) throw e;
          // Another layout: link it once the user has picked the columns.
          openMapper(pid, e.needMap, async (n) => { const q = proj(pid); if (q) await link(q); pendingToast = n; save(); });
          return;
        }
        await link(p);
        pendingToast = note;
        save();
      } catch (e) {
        diagErr('Link workbook', e);
        srcErr[pid] = 'Could not read the file: ' + e.message + '. Details are in Settings → Diagnostics.';
      }
    });
    setBusy(pid, '');
    queueRender();
  }

  async function readFin(pid) {
    const start = proj(pid);
    if (!start) return;
    try {
      const fh = await srcHandle(start);
      if (!fh) throw new Error('This file was linked on another laptop. Select Change file to choose it here.');
      if (fh.requestPermission && (await fh.requestPermission({ mode: 'read' })) !== 'granted') throw new Error('Permission to read the file was not given');
      await locked(async () => {
        const p = proj(pid); // the data may have been reloaded while the permission prompt was open
        if (!WS || !p) return;
        const f = await fh.getFile();
        pendingToast = await importFin(f, pid);
        p.srcMod = f.lastModified;
        delete srcErr[pid];
        save();
      });
    } catch (e) {
      const p = proj(pid) || start;
      if (e.needMap) { delete srcErr[pid]; openMapper(pid, e.needMap, async (note) => { const q = proj(pid); if (q) q.srcMod = e.needMap.file.lastModified; pendingToast = note; save(); }); return; }
      diagErr('Read now', e);
      srcErr[pid] = e.name === 'NotFoundError' ? `Can’t find ${p.srcRel || p.srcFile}.` : e.message;
    }
    queueRender();
  }

  function hdr() {
    const bar = document.getElementById('wsbar');
    if (!bar) return;
    const authed = !!signedIn();
    hdrBar(bar);
    // Top utility bar: attention count, search, who is signed in, and the one "Open shared folder" button.
    const util = document.getElementById('util');
    if (util) {
      const att = authed ? attention() : [];
      const inv = authed ? invDue(null) : [];
      const here = location.hash.startsWith('#p-') ? Number(location.hash.slice(3)) : null;
      const go = att.find((x) => x.id === here) || att[0];
      const ini = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
      util.innerHTML = (cust && authed ? `<span class="upill cust">Customer view · ${esc(cust)}</span><button class="upill pri" id="custexit">Exit customer view</button>`
        : (att.length ? `<a class="upill attnp" href="#p-${esc(go.id)}" title="Critical items to review: ${esc(att.map((x) => x.name).join(', '))}"><i aria-hidden="true"></i>${att.length}<span class="u-txt"> attention needed</span></a>` : '')
          + (inv.length ? `<a class="upill invp" href="#p-${esc(inv[0].pid)}" title="${esc(inv.map((b) => b.name + ' (' + ((proj(b.pid) || {}).name || '') + ')').join(', '))}"><i aria-hidden="true"></i>${inv.length}<span class="u-txt"> invoice${inv.length === 1 ? '' : 's'} due</span></a>` : '')
          + (authed ? `<a class="upill u-wide" href="#search">${ICON.search}Search</a>` : '')
          + (authed && me ? `<span class="upill u-wide who"><i class="av" aria-hidden="true">${esc(ini(me.name))}</i>${esc(me.name)}${isAdmin() ? ' <span class="cs-i">admin</span>' : ''}</span><button class="upill u-wide" id="signout">Sign out</button>` : '')
          + (!WS && FS ? `<button class="upill pri${authed ? ' u-wide' : ''}" id="wspick">Open shared folder</button>` : ''));
    }
    // On a phone the menu carries what the top bar has no room for (never show internal controls in customer view).
    if (authed && me && !cust) {
      bar.insertAdjacentHTML('beforeend', `<div class="who ph-only"><span>Signed in as ${esc(me.name)}${isAdmin() ? ' · admin' : ''}</span><button class="hb" id="signout2">Sign out</button>${!WS && FS ? '<button class="hb" id="wspick3">Open shared folder</button>' : ''}</div>`);
    }
  }
  function hdrBar(bar) {
    if (cust) {
      bar.innerHTML = '<span class="chip">Customer view</span>';
      return;
    }
    if (WS) {
      const state = dirty ? 'saving…' : wsSaved ? 'saved ' + wsSaved : 'up to date';
      bar.innerHTML = `<span class="chip">${esc(wsName)}</span><span>Shared through SharePoint sync · ${esc(state)}</span><button class="hb" id="wspick">Change folder</button>`;
    } else if (FS) {
      bar.innerHTML = '<span class="chip samp">Sample mode</span><span>Example projects. Edits stay in this browser.</span>'
        + (pendingWS ? `<button class="hb" id="wsre">Reconnect to ${esc(pendingWS.name)}</button>` : '');
    } else {
      bar.innerHTML = '<span class="chip samp">Sample mode</span><span>Edits stay in this browser. To use your shared SharePoint folder, open Delivery Desk in Microsoft Edge or Google Chrome on your laptop.</span>';
    }
  }

  // Poll for other managers' saves and for changed workbooks.
  setInterval(() => {
    if (!WS || document.hidden) return;
    locked(async () => {
      if (!dirty && !writeTimer && !typing()) {
        try {
          const state = await readDataFile(WS);
          if (state.rev !== wsRev) {
            S = state; wsRev = state.rev; wsBase = JSON.stringify(state);
            if (!cust) pendingToast = 'Loaded changes saved by another manager.';
            queueRender();
          }
        } catch (e) { /* file mid-sync or missing: try again next round */ }
      }
      await syncSources();
      await findCopies();
    });
  }, POLL_MS);

  window.addEventListener('beforeunload', (e) => {
    flushAuditNow();
    if (WS && (dirty || writeTimer)) { flushNow(); e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { flushNow(); flushAuditNow(); } });

  /* ---------- events ---------- */

  async function onChromeClick(e) {
    const el = e.target.closest('button');
    if (!el) return;
    try {
      if (el.id === 'menu') { toggleMenu(); return; }
      if (el.id === 'custexit') {
        if (!confirmed(el, 'Click again to exit')) return;
        audit('Left customer view', cust); setCust(''); drawer = null; dialogBack = null; hdr(); location.hash = 'customer'; rerender(); return;
      }
      if (el.id === 'signout' || el.id === 'signout2') {
        audit('Signed out', ''); resetUiState(); setMe(null); authMode = 'signin'; authMsg = ''; await flushAuditNow(); rerender(); return;
      }
      if (el.id === 'wspick' || el.id === 'wspick3') await openWS(await window.showDirectoryPicker({ id: 'delivery-desk', mode: 'readwrite' }));
      if (el.id === 'wsre' && pendingWS && (await pendingWS.requestPermission({ mode: 'readwrite' })) === 'granted') await openWS(pendingWS);
    } catch (err) {
      if (err.name !== 'AbortError') say('Could not open the folder: ' + err.message);
    }
  }
  if (topbar) topbar.addEventListener('click', onChromeClick);
  if (sidebar) sidebar.addEventListener('click', onChromeClick);

  /* Menu button: collapses the sidebar on a laptop, opens the menu drawer on a phone. */
  const narrowMQ = window.matchMedia('(max-width:900px)');
  const narrow = () => narrowMQ.matches;
  function setNavMin(on) {
    document.body.classList.toggle('navmin', on);
    try { localStorage.setItem('dd-navmin', on ? '1' : ''); } catch (e) { /* storage blocked */ }
  }
  function syncMenuAria() {
    const btn = document.getElementById('menu');
    if (!btn) return;
    if (narrow()) {
      const open = document.body.classList.contains('menu-open');
      btn.setAttribute('aria-expanded', String(open));
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    } else {
      document.body.classList.remove('menu-open');
      const min = document.body.classList.contains('navmin');
      btn.setAttribute('aria-expanded', String(!min));
      btn.setAttribute('aria-label', min ? 'Expand menu' : 'Collapse menu');
    }
  }
  function toggleMenu() {
    if (narrow()) document.body.classList.toggle('menu-open');
    else setNavMin(!document.body.classList.contains('navmin'));
    syncMenuAria();
  }
  try { if (localStorage.getItem('dd-navmin')) document.body.classList.add('navmin'); } catch (e) { /* storage blocked */ }
  syncMenuAria();
  if (narrowMQ.addEventListener) narrowMQ.addEventListener('change', syncMenuAria);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (hmodal) { e.preventDefault(); closeHealth(hmodal.critical); return; }
      if (mapper) { e.preventDefault(); closeMapper(); return; }
      if (importer) { e.preventDefault(); closeImporter(); return; }
      if (invm) { e.preventDefault(); closeInvoice(); return; }
      if (crm) { e.preventDefault(); closeCrm(); return; }
      if (drawer) { e.preventDefault(); closeDrawer(); return; }
      const det = (e.target && e.target.closest && e.target.closest('details.msel[open], details.xmenu[open]')) || document.querySelector('details.msel[open], details.xmenu[open]');
      if (det) { e.preventDefault(); det.open = false; const sm = det.querySelector('summary'); if (sm) sm.focus(); return; }
      const wb = document.querySelector('[data-wback]');
      if (wb && !/^(INPUT|SELECT|TEXTAREA)$/.test((e.target || {}).tagName || '')) { e.preventDefault(); closeWidget(wb.dataset.wback); return; }
      if (document.body.classList.contains('menu-open')) {
        e.preventDefault(); document.body.classList.remove('menu-open'); syncMenuAria();
        const b = document.getElementById('menu'); if (b) b.focus();
      }
      return;
    }
    if (e.key === 'Tab') {
      const dlg = document.querySelector('#drawer, #hmodal, #invm, #crm, #mapm, #imm');
      if (dlg) {
        const list = [...dlg.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')]
          .filter((x) => !x.hidden && (x.offsetParent !== null || x.getClientRects().length > 0));
        if (list.length) {
          const first = list[0], last = list[list.length - 1];
          if (e.shiftKey && (document.activeElement === first || !dlg.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && (document.activeElement === last || !dlg.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
        }
        return;
      }
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End')
      && e.target && e.target.getAttribute && e.target.getAttribute('role') === 'tab') {
      const tl = e.target.closest('[role="tablist"]');
      if (!tl) return;
      const tabs = [...tl.querySelectorAll('[role="tab"]')];
      const i = tabs.indexOf(e.target);
      if (i < 0 || tabs.length < 2) return;
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
        : e.key === 'ArrowRight' ? (i + 1) % tabs.length : (i - 1 + tabs.length) % tabs.length;
      e.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    }
  });

  app.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'xlb' && el.files[0]) { const f = el.files[0]; el.value = ''; startImport('billing', f, Number(el.dataset.pid)); return; }
    if (el.id === 'xl' && el.files[0]) { const f = el.files[0]; el.value = ''; startImport('actions', f, Number(el.dataset.pid)); return; }
    if (el.id === 'xlr' && el.files[0]) { const f = el.files[0]; el.value = ''; startImport('risks', f, Number(el.dataset.pid)); return; }
    if (el.dataset.cf) { cfChange(el); rerender(); return; }
    if (el.id === 'ro-st') { const k2 = el.dataset.rokey; reopenDraft[k2] = Object.assign(reopenDraft[k2] || {}, { status: el.value }); return; }
    if (el.id === 'ro-note' || el.id === 'cm-new') return;
    if (el.dataset.sst != null) { srch.st = [...document.querySelectorAll('input[data-sst]:checked')].map((i) => i.value); rerender(); return; }
    if (el.dataset.sel) { const set = sel[el.dataset.sel], id = Number(el.dataset.id); if (el.checked) set.add(id); else set.delete(id); queueRender(); return; }
    if (el.dataset.selall) {
      const coll = el.dataset.selall, pid = Number((location.hash.match(/^#p-(\d+)/) || [])[1]);
      for (const r of S[coll].filter((x) => x.pid === pid && shownRow(coll, x))) { if (el.checked) sel[coll].add(r.id); else sel[coll].delete(r.id); }
      queueRender(); return;
    }
    if (el.id === 'wf-sw') { projWid[el.dataset.pid] = el.value; projTab[el.dataset.pid] = el.value; drawer = null; render(); window.scrollTo(0, 0); const f = document.getElementById('wf-sw'); if (f) f.focus(); return; }
    if (el.id === 'ai-org' || el.id === 'ai-group' || el.id === 'ai-owner') { const f = actF[el.dataset.pid] || (actF[el.dataset.pid] = {}); f[el.id.slice(3)] = el.value; rerender(); return; }
    if (el.id === 'fl-pm' || el.id === 'fl-rvp') { pf[el.id.slice(3)] = el.value; rerender(); return; }
    if (el.id === 'fl-q' || el.id === 'hm-note' || /^inv-/.test(el.id)) return;
    if (el.dataset.sysname != null || el.dataset.systype != null) { sysChange(el); return; }
    if (el.dataset.rvpname != null || el.dataset.rvpemail != null) { rvpChange(el); return; }
    if (el.id === 'pf-rvpsel') {
      const p = proj(el.dataset.pid), x = (S.settings.rvps || []).find((r) => r.name === el.value);
      if (!p) return;
      const old = p.rvp;
      p.rvp = el.value; p.rvpEmail = x ? x.email : el.value ? p.rvpEmail : '';
      audit('Changed', `Project details: RVP ${auditVal(old)} → ${auditVal(p.rvp)}`, p.id); save(); queueRender(); return;
    }
    if (el.id === 'dl-share' || el.id === 'dl-reason') { const f = delF[el.dataset.pid] || (delF[el.dataset.pid] = {}); f[el.id.slice(3)] = el.value; rerender(); return; }
    if (el.id === 'xlp' && el.files[0]) { const f = el.files[0]; el.value = ''; startImport('milestones', f, Number(el.dataset.pid)); return; }
    if (el.id === 'hm-val') { healthDraft[el.dataset.pid] = Object.assign(healthDraft[el.dataset.pid] || { note: '' }, { health: el.value }); return; }
    if (el.id === 'rr-own') {
      const p = proj(el.dataset.pid); if (!p) return;
      p.remRules = el.checked ? JSON.parse(JSON.stringify(S.settings.remRules)) : null;
      save(); audit('Changed', `Reminder rules: ${el.checked ? 'own rules for this project' : 'workspace rules'}`, p.id); rerender(); return;
    }
    if (el.id === 'set-spSplit') { S.settings = C.normalizeSettings(Object.assign({}, S.settings, { spSplit: el.checked })); save(); audit('Changed', `Settings: exports ${el.checked ? 'split into subfolders by type' : 'in one folder'}`); rerender(); return; }
    if (el.dataset.spsub) {
      const sub = Object.assign({}, S.settings.spSub, { [el.dataset.spsub]: el.value });
      S.settings = C.normalizeSettings(Object.assign({}, S.settings, { spSub: sub })); save(); audit('Changed', `Settings: ${EXPORT_NAMES[el.dataset.spsub]} export folder → ${S.settings.spSub[el.dataset.spsub] || EXPORT_NAMES[el.dataset.spsub]}`); rerender(); return;
    }
    if (el.dataset.rr) { remRuleChange(el); return; }
    if (el.dataset.bk) { bulkDraft[el.dataset.bk] = Object.assign(bulkDraft[el.dataset.bk] || {}, { k: el.value, v: '' }); rerender(); return; }
    if (el.dataset.bv) { bulkDraft[el.dataset.bv].v = el.value; return; }
    if (el.dataset.bn) { bulkDraft[el.dataset.bn].note = el.value; return; }
    if (el.dataset.rorev) { const i = document.getElementById('ro-date-' + el.dataset.rorev); if (i && el.value) i.value = el.value; return; }
    if (el.id === 'pg-h') { const g = el.dataset.pg; progDraft[g] = Object.assign(progDraft[g] || {}, { health: el.value }); return; }
    if (el.dataset.pgp) {
      const list = programs().map((g) => Object.assign({}, g)), g = list.find((x) => x.id === Number(el.dataset.pg)), pid = Number(el.dataset.pgp);
      if (!g) return;
      progPickOpen.add(g.id);
      g.pids = el.checked ? g.pids.concat(pid) : g.pids.filter((x) => x !== pid);
      saveProgs(list); audit('Changed', `Program “${g.name}”: ${el.checked ? 'added' : 'removed'} project`, pid); rerender(); return;
    }
    if (el.dataset.pgk) {
      const list = programs().map((g) => Object.assign({}, g)), g = list.find((x) => x.id === Number(el.dataset.pg)), k = el.dataset.pgk;
      if (!g) return;
      if (k === 'name' && !el.value.trim()) { el.value = g.name; say('A program needs a name.'); return; }
      const old = g[k]; g[k] = el.value; saveProgs(list); audit('Changed', `Program “${g.name}”: ${k} from “${old}” to “${el.value}”`); rerender(); return;
    }
    if (el.dataset.cvp) {
      const n = el.dataset.cname, pid = Number(el.dataset.cvp), o = C.custViewOf(S.settings, n), cv = Object.assign({}, S.settings.custView);
      const mine = S.projects.filter((p) => p.customer === n).map((p) => p.id);
      const off = el.checked ? o.off.filter((x) => x !== pid) : o.off.concat(pid);
      if (mine.every((x) => off.includes(x))) { el.checked = true; say('Keep at least one project in the view.'); return; }
      cv[n] = Object.assign(o, { off });
      S.settings = C.normalizeSettings(Object.assign({}, S.settings, { custView: cv }));
      save(); audit('Changed', `Customer view for ${n}: project ${el.checked ? 'shown' : 'left out'}`, pid); rerender(); return;
    }
    if (el.dataset.cvo) {
      const n = el.dataset.cname, k = el.dataset.cvo, cv = Object.assign({}, S.settings.custView);
      cv[n] = Object.assign(C.custViewOf(S.settings, n), { [k]: el.checked });
      S.settings = C.normalizeSettings(Object.assign({}, S.settings, { custView: cv }));
      save(); audit('Changed', `Customer view for ${n}: ${k} ${el.checked ? 'shown' : 'hidden'}`); rerender(); return;
    }
    if (el.dataset.set) {
      const k = el.dataset.set, old = S.settings[k];
      if (k === 'trashDays' && !isAdmin()) return;
      const next = C.normalizeSettings(Object.assign({}, S.settings, { [k]: el.value }));
      if (k === 'spUrl' && el.value.trim() && !next.spUrl) { el.setAttribute('aria-invalid', 'true'); say('Paste a link that starts with https://'); return; }
      el.removeAttribute('aria-invalid');
      S.settings = next;
      if (old !== next[k]) { save(); audit('Changed', k === 'invoiceBody' || k === 'handoverItems' ? `Settings: ${k} updated` : `Settings: ${k} ${auditVal(old)} → ${auditVal(next[k])}`); }
      queueRender(); return;
    }
    if (el.dataset.mpq != null && mapper) {
      const m = mapper.map, t = C.sheetTable(sheetArrays(mapper.ctx.wb, m.sheet), Number(m.headerRow));
      const roles = {}; for (const c of C.periodColumns(t, S.settings)) roles[c.h] = m.qCols && Object.prototype.hasOwnProperty.call(m.qCols, c.h) ? m.qCols[c.h] : c.role;
      roles[el.dataset.mpq] = el.value; m.qCols = roles; mapper.map = C.normalizeFinMap(m); rerender();
      const f = [...document.querySelectorAll('[data-mpq]')].find((x) => x.dataset.mpq === el.dataset.mpq); if (f) f.focus(); return;
    }
    if (el.dataset.mp && mapper) { mapperChange(el); return; }
    if ((el.dataset.im || el.dataset.imcol) && importer) { importerChange(el); return; }
    if (el.id === 'finmapf' && el.files[0]) { const f = el.files[0]; el.value = ''; remapFin(Number(el.dataset.pid), f); return; }
    if (el.id === 'findefup' && el.files[0]) { const f = el.files[0]; el.value = ''; uploadDefault(f); return; }
    if (el.id === 'finbrowse' && el.files[0]) {
      const f = el.files[0], pid = Number(el.dataset.pid), msg = document.getElementById('srcmsg');
      el.value = '';
      const typed = (document.getElementById('srcpath') || {}).value || '';
      const link = () => {
        const q = proj(pid); if (!q) return;
        q.src = C.safeSharePointUrl(typed.trim()) ? typed.trim() : f.name; q.srcFile = f.name; q.srcEdit = false;
        q.srcDefault = !!(S.settings.finSrc && S.settings.finSrc.path && S.settings.finSrc.path === q.src);
        audit('Linked workbook', q.src, pid);
      };
      if (msg) msg.textContent = '';
      importFin(f, pid).then((m) => { link(); pendingToast = 'Linked ' + f.name + '. ' + m; save(); queueRender(); }, (err) => {
        if (err.needMap) { openMapper(pid, err.needMap, async (n) => { link(); pendingToast = 'Linked ' + f.name + '. ' + n; save(); }); return; }
        diagErr('Browse workbook', err);
        if (msg) msg.textContent = 'Could not read the file: ' + err.message + '. Details are in Settings → Diagnostics.';
      });
      return;
    }
    if (el.id === 'fin' && el.files[0]) {
      const f = el.files[0], pid = Number(el.dataset.pid), msg = document.getElementById('finmsg');
      el.value = ''; // so picking the same file again after fixing it still works
      if (msg) msg.textContent = 'Reading ' + f.name + '…';
      importFin(f, pid).then((m) => { pendingToast = m; queueRender(); }, (err) => {
        if (err.needMap) { if (msg) msg.textContent = ''; openMapper(pid, err.needMap); return; }
        diagErr('Upload billing and revenue', err);
        if (msg) msg.textContent = 'Could not read the file: ' + err.message + '. Details are in Settings → Diagnostics.';
      });
      return;
    }
    if (el.id === 'af-user') { auditFilter.user = el.value; rerender(); return; }
    if (el.id === 'af-action') { auditFilter.action = el.value; rerender(); return; }
    if (el.id === 'af-text' || el.id === 's-q' || el.id === 's-kq') return;
    if (el.id === 's-late') { srch.late = el.checked; rerender(); return; }
    if (el.id === 's-owner' || el.id === 's-org' || el.id === 's-group' || el.id === 's-pid' || el.id === 's-status' || el.id === 's-kpid') { srch[el.id.slice(2)] = el.value; rerender(); return; }
    if (el.id === 'sum-pid') { sumOpt.pid = el.value === 'all' ? 'all' : /^g\d+$/.test(el.value) ? el.value : Number(el.value); rerender(); return; }
    if (el.dataset.sum) { sumOpt[el.dataset.sum] = el.checked; rerender(); return; }
    if (el.dataset.sumown) { const set = sumOwn[el.dataset.sumown]; if (el.checked) set.add(el.value); else set.delete(el.value); rerender(); return; }
    if (el.dataset.sumf) { const [sec, k] = el.dataset.sumf.split('.'); if (el.checked) sumF[sec][k].add(el.value); else sumF[sec][k].delete(el.value); rerender(); return; }
    if (el.dataset.subk) { onSubChange(el); return; }
    if (el.dataset.k) onFieldChange(el);
  });

  /** Two-step confirm for destructive buttons. Returns true on the second click; disarms after 5s or on blur. */
  function confirmed(el, prompt) {
    if (el.dataset.armed === '1') {
      clearTimeout(el._armTimer);
      delete el.dataset.armed;
      el.classList.remove('armed');
      return true;
    }
    const origText = el.textContent;
    const origAria = el.getAttribute('aria-label');
    const disarm = () => {
      clearTimeout(el._armTimer);
      if (el.dataset.armed !== '1') return;
      delete el.dataset.armed;
      el.classList.remove('armed');
      el.textContent = origText;
      if (origAria != null) el.setAttribute('aria-label', origAria); else el.removeAttribute('aria-label');
    };
    el.dataset.armed = '1';
    el.classList.add('armed');
    el.textContent = prompt;
    if (origAria != null) el.setAttribute('aria-label', prompt);
    el._armTimer = setTimeout(disarm, 5000);
    el.addEventListener('blur', disarm, { once: true });
    return false;
  }

  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'authform') return;
    e.preventDefault();
    const v = (id) => (document.getElementById(id) || {}).value || '';
    const email = C.emailOrBlank(v('au-email')).toLowerCase(), pin = v('au-pin');
    authDraft.email = v('au-email'); if (document.getElementById('au-name')) authDraft.name = v('au-name');
    const fail = (m) => { authMsg = m; rerender(); const f2 = document.getElementById('au-pin'); if (f2 && authDraft.email) f2.focus(); };
    if (!email) return fail('Enter a valid work email.');
    if (e.target.dataset.mode === 'reset') {
      if (Date.now() < lockUntil) {
        const sec = Math.max(1, Math.ceil((lockUntil - Date.now()) / 1000));
        return fail(`Too many attempts. Wait ${plural(sec, 'second')} and try again.`);
      }
      if (pin.length < 4) return fail('Use at least 4 characters for the PIN or password.');
      if (pin !== v('au-pin2')) return fail('The two PINs don’t match.');
      if (WS) {
        const code = v('au-code').replace(/\s+/g, '');
        if (!code) return fail('Enter the reset code from an admin.');
        let errMsg = '', updatedUser = null;
        await locked(async () => {
          let current = null;
          try { current = await readDataFile(WS); } catch (e2) {
            if (e2.name !== 'NotFoundError') { errMsg = 'Could not read the workspace file. Try again in a moment.'; return; }
          }
          if (current && current.rev !== wsRev) {
            S = current; wsRev = current.rev; wsBase = JSON.stringify(current);
          }
          const u = findUser(email);
          const r = u && u.reset;
          const validTime = !!(r && Number.isFinite(Date.parse(r.until)) && Date.parse(r.until) > Date.now());
          if (!u || !validTime) {
            failCount++;
            if (failCount >= 5) { lockUntil = Date.now() + 30000; failCount = 0; }
            saveLock();
            audit('Failed sign-in', u ? 'Expired or missing PIN reset code' : 'PIN reset for unknown email', null, { email, name: u ? u.name : '' });
            errMsg = 'That email and reset code could not be verified. Ask an admin for a fresh reset code if needed.';
            return;
          }
          let ok = false;
          try { ok = (await pinHash(code, r.salt, 100000)) === r.hash; } catch (err) { errMsg = err.message || 'Reset failed.'; return; }
          if (!ok) {
            r.tries = (Number(r.tries) || 0) + 1;
            const burned = r.tries >= 5;
            if (burned) delete u.reset;
            failCount++;
            if (failCount >= 5) { lockUntil = Date.now() + 30000; failCount = 0; }
            saveLock();
            dirty = true; editSeq++;
            await writeWS();
            audit('Failed sign-in', burned ? 'Wrong PIN reset code (code burned after too many attempts)' : 'Wrong PIN reset code', null, { email, name: u.name });
            errMsg = 'That email and reset code could not be verified. Ask an admin for a fresh reset code if needed.';
            return;
          }
          const salt = hex(crypto.getRandomValues(new Uint8Array(16))), iter = 300000;
          try { u.hash = await pinHash(pin, salt, iter); } catch (err) { errMsg = err.message || 'Reset failed.'; return; }
          u.salt = salt; u.iter = iter; delete u.reset;
          dirty = true; editSeq++;
          await writeWS();
          updatedUser = u;
        });
        if (errMsg) return fail(errMsg);
        if (!updatedUser) return fail('Reset failed.');
        lastResetCode = null;
        setMe(updatedUser); authMsg = ''; authMode = 'signin'; failCount = 0; lockUntil = 0; saveLock(); delete wrongPin[email];
        audit('PIN reset', updatedUser.name + ' <' + email + '>');
        audit('Signed in', '');
        rerender(); return;
      }
      const u = findUser(email);
      if (!u) {
        failCount++;
        if (failCount >= 5) { lockUntil = Date.now() + 30000; failCount = 0; }
        saveLock();
        return fail('That email could not be verified here.');
      }
      const salt = hex(crypto.getRandomValues(new Uint8Array(16))), iter = 300000;
      try { u.hash = await pinHash(pin, salt, iter); } catch (err) { return fail(err.message || 'Reset failed.'); }
      u.salt = salt; u.iter = iter; delete u.reset; lastResetCode = null;
      save(); setMe(u); authMsg = ''; authMode = 'signin'; failCount = 0; lockUntil = 0; saveLock(); delete wrongPin[email];
      audit('PIN reset', u.name + ' <' + email + '>');
      audit('Signed in', '');
      rerender(); return;
    }
    if (e.target.dataset.mode === 'register') {
      const name = v('au-name').trim();
      if (!name) return fail('Enter your name.');
      if (pin.length < 4) return fail('Use at least 4 characters for the PIN or password.');
      if (pin !== v('au-pin2')) return fail('The two PINs don’t match.');
      if (findUser(email)) { authMode = 'signin'; return fail('There is already an account for that email. Sign in instead.'); }
      const salt = hex(crypto.getRandomValues(new Uint8Array(16))), iter = 300000;
      let hash;
      try { hash = await pinHash(pin, salt, iter); } catch (err) { return fail(err.message || 'Sign-in failed.'); }
      const u = { email, name, salt, iter, hash, created: new Date().toISOString(), admin: !(S.users || []).length };
      if (findUser(email)) return fail('There is already an account for that email.');
      S.users = (S.users || []).concat(u);
      setMe(u); authMsg = ''; failCount = 0; lockUntil = 0; saveLock();
      save();
      audit('Account created', name + ' <' + email + '>' + (u.admin ? ' as admin' : ''));
      audit('Signed in', '');
      rerender(); return;
    }
    if (Date.now() < lockUntil) {
      const sec = Math.max(1, Math.ceil((lockUntil - Date.now()) / 1000));
      return fail(`Too many attempts. Wait ${plural(sec, 'second')} and try again.`);
    }
    const u = findUser(email);
    let okPin = false;
    if (u) {
      try { okPin = (await pinHash(pin, u.salt, u.iter)) === u.hash; } catch (err) { return fail(err.message || 'Sign-in failed.'); }
    }
    if (!okPin) {
      failCount++;
      if (failCount >= 5) { lockUntil = Date.now() + 30000; failCount = 0; }
      saveLock();
      if (u) wrongPin[email] = (wrongPin[email] || 0) + 1;
      audit('Failed sign-in', u ? 'Wrong PIN' : 'No account for this email', null, { email, name: u ? u.name : '' });
      return fail('That email and PIN don’t match an account here.');
    }
    setMe(u); authMsg = ''; failCount = 0; lockUntil = 0; saveLock(); delete wrongPin[email];
    audit('Signed in', '');
    rerender();
  });

  // A new project's placeholder name clears when you click into it, so you can type the real name straight away.
  app.addEventListener('focusin', (e) => { if (e.target.id === 'pf-name' && e.target.value === 'New project') e.target.value = ''; });
  app.addEventListener('focusout', (e) => { if (e.target.id === 'pf-name' && !e.target.value.trim()) { const p = proj(e.target.dataset.id); if (p) e.target.value = p.name; } });
  app.addEventListener('input', (e) => {
    const id = e.target.id;
    if (id === 'au-name') { authDraft.name = e.target.value; return; }
    if (id === 'pg-note') { const g = e.target.dataset.pg; progDraft[g] = Object.assign(progDraft[g] || {}, { note: e.target.value }); return; }
    if (e.target.dataset && e.target.dataset.bn && bulkDraft[e.target.dataset.bn]) { bulkDraft[e.target.dataset.bn].note = e.target.value; return; }
    if (e.target.dataset && e.target.dataset.bv && bulkDraft[e.target.dataset.bv] && e.target.tagName === 'INPUT') { bulkDraft[e.target.dataset.bv].v = e.target.value; return; }
    if (id === 'au-email') { authDraft.email = e.target.value; return; }
    if (e.target.dataset && e.target.dataset.subc) { subCmDraft[e.target.dataset.subc] = e.target.value; return; }
    if (e.target.dataset && e.target.dataset.cmkey) { cmDraft[e.target.dataset.cmkey] = e.target.value; return; }
    if (id === 'ro-note') { const k2 = e.target.dataset.rokey; reopenDraft[k2] = Object.assign(reopenDraft[k2] || {}, { note: e.target.value }); return; }
    if (e.target.dataset && e.target.dataset.cf && (e.target.dataset.cft || e.target.inputMode === 'decimal')) { cfChange(e.target); clearTimeout(app._cfTimer); app._cfTimer = setTimeout(rerender, 250); return; }
    if (id === 'fl-q') { pf.q = e.target.value; clearTimeout(app._fTimer); app._fTimer = setTimeout(rerender, 200); return; }
    if (id === 'hm-note') { const pid = e.target.dataset.pid; healthDraft[pid] = Object.assign(healthDraft[pid] || { health: (proj(pid) || {}).health || 'Green' }, { note: e.target.value }); return; }
    if (/^crm-(to|cc|subject)$/.test(id) && crm) {
      const m = crmDraft[crmKey()] = Object.assign({}, crmEmail(), { [id.slice(4)]: e.target.value });
      const mailto = C.mailtoLink(m.to, m.cc, m.subject, custReport(crmPids()).text);
      const a = document.getElementById('crm-open'); if (a) a.href = mailto;
      const warn = document.getElementById('crm-len-warn'); if (warn) warn.hidden = mailto.length <= 1900;
      return;
    }
    if (/^inv-(to|cc|subject|body)$/.test(id)) {
      const bid = Number(e.target.dataset.bid), b = S.billing.find((x) => x.id === bid);
      if (!b) return;
      const m = invDraft[bid] = Object.assign({}, invoiceEmail(b), { [id.slice(4)]: e.target.value });
      const mailto = C.mailtoLink(m.to, m.cc, m.subject, m.body);
      const a = document.getElementById('inv-open'); if (a) a.href = mailto;
      const warn = document.getElementById('inv-len-warn');
      if (warn) {
        warn.hidden = mailto.length <= 1900;
        if (!warn.hidden) warn.textContent = `This message is long (${mailto.length} characters) and may be cut off by Outlook when opened via mailto. Use Copy email instead.`;
      }
      return;
    }
    if (id === 's-q' || id === 's-kq') {
      srch[id === 's-q' ? 'q' : 'kq'] = e.target.value;
      clearTimeout(app._sTimer);
      app._sTimer = setTimeout(rerender, 200);
      return;
    }
    if (e.target.id !== 'af-text') return;
    auditFilter.text = e.target.value;
    clearTimeout(app._afTimer);
    app._afTimer = setTimeout(rerender, 200);
  });

  app.addEventListener('click', (e) => {
    const el = e.target.closest('button,tr[data-go],tr[data-edit],a[data-ksearch],a[data-goto-sec],[data-drclose],[data-hmclose],[data-invclose],[data-crmclose],[data-mpclose],[data-imclose]');
    if (!el) return;
    const d = el.dataset;
    if (el.tagName === 'TR') {
      if (e.target.closest('a,select,input,textarea,label')) return;
      if (d.go) location.hash = d.go; else openDrawer(d.edit, Number(d.id));
      return;
    }
    if (d.reopen) { reopenItem(d.reopen); return; }
    if (d.grid) { if (gridOn.has(d.grid)) gridOn.delete(d.grid); else gridOn.add(d.grid); rerender(); return; }
    if (d.bapply) { bulkApply(d.bapply); return; }
    if (d.bclear) { sel[d.bclear].clear(); rerender(); return; }
    if (d.cmadd) { addComment(d.cmadd); return; }
    if (el.id === 'undo-imp') { if (confirmed(el, 'Click again to undo')) undoImport(Number(d.pid)); return; }
    if (el.id === 'undo-keep') { const p = proj(d.pid); if (p) { p.lastImport = null; save(); rerender(); } return; }
    if (d.delsel) {
      const coll = d.delsel, pid = Number(d.pid), ids = new Set(S[coll].filter((x) => x.pid === pid && sel[coll].has(x.id) && shownRow(coll, x)).map((x) => x.id));
      if (!ids.size || !confirmed(el, `Click again to delete ${ids.size}`)) return;
      const snap = snapRows(pid, [coll]);
      S[coll] = S[coll].filter((x) => !ids.has(x.id));
      if (coll === 'upgrades') chainUpgrades(pid);
      sel[coll].clear();
      if (drawer && drawer.e === coll && ids.has(drawer.id)) { drawer = null; dialogBack = null; }
      const what = `Deleted ${plural(ids.size, ADD_LABEL[coll], coll === 'activities' ? 'activities' : coll === 'delays' ? 'delay entries' : undefined)}`;
      recordUndo(pid, snap, what, '');
      save(); audit('Deleted', what, pid); rerender(); return;
    }
    if (d.sgall != null) { for (const x of document.querySelectorAll('details.sgrp')) { x.open = !!d.sgall; if (d.sgall) sOpen.add(x.id); else sOpen.delete(x.id); } return; }
    if (d.sstpre != null) { srch.st = d.sstpre === 'open' ? OPEN_SETS.actions.slice() : []; rerender(); return; }
    if (d.cfclr) { const f = colF[d.cfclr]; if (f) delete f[d.cfk]; rerender(); return; }
    if (d.cfall) { delete colF[d.cfall]; rerender(); return; }
    if (d.cfpre != null) { const [coll] = d.cfpre.split('|'), f = colF[d.cfpre] || (colF[d.cfpre] = {}); f[d.cfk] = { vals: d.v === 'open' ? OPEN_SETS[coll].slice() : [] }; rerender(); return; }
    if (d.copy) { copyText(d.copy, `Copied ${d.copy.length > 60 ? d.copy.slice(0, 60) + '…' : d.copy}`); return; }
    if (d.copyfrom) { const f = document.getElementById(d.copyfrom), v = f ? f.value.trim() : ''; if (v) copyText(v, `Copied ${v.length > 60 ? v.slice(0, 60) + '…' : v}`); else say('Nothing to copy yet.'); return; }
    if (d.drclose) { closeDrawer(); return; }
    if (d.go && el.tagName === 'BUTTON') { location.hash = d.go; return; }
    if (d.chart) { chartMode = d.chart; try { localStorage.setItem('dd-chart', d.chart); } catch (e2) { /* storage blocked */ } rerender(); return; }
    if (d.lmode) { const [pg, m] = d.lmode.split(':'); listMode[pg] = m; try { localStorage.setItem('dd-lmode', JSON.stringify(listMode)); } catch (e2) { /* storage blocked */ } rerender(); return; }
    if (d.clash != null) { useClash(Number(d.clash), d.how); rerender(); return; }
    if (d.clashok != null) { mergeNote = null; rerender(); return; }
    if (d.copymerge) { mergeCopyIn(d.copymerge).then(rerender); return; }
    if (d.copyskip) { skipCopy(d.copyskip); rerender(); return; }
    if (d.newprog) {
      const list = programs().slice(); let id = 1; while (list.some((g) => g.id === id)) id++;
      list.push({ id, name: 'New program', owner: me ? me.name : '', notes: '', pids: [], health: 'Green', healthLog: [] });
      saveProgs(list); audit('Added', 'program'); location.hash = 'prog-' + id;
      setTimeout(() => { const f = document.getElementById('pg-name'); if (f) { f.focus(); f.select(); } }, 50); return;
    }
    if (d.pghsave) {
      const list = programs().map((g) => Object.assign({}, g)), g = list.find((x) => x.id === Number(d.pghsave)), dr = progDraft[d.pghsave] || {};
      if (!g) return;
      const noteEl = document.getElementById('pg-note'), hEl = document.getElementById('pg-h');
      const note = String(noteEl ? noteEl.value : dr.note || '').trim(), h = (hEl ? hEl.value : dr.health) || g.health;
      if (!note) { say('Add a comment to update the program health.'); if (noteEl) noteEl.focus(); return; }
      g.healthLog = g.healthLog.concat({ at: new Date().toISOString(), health: h, from: g.health, note, by: byName() }); g.health = h;
      delete progDraft[d.pghsave]; saveProgs(list); audit('Updated program health', `“${g.name}” ${h}: ${note}`); say('Program health updated.'); rerender(); return;
    }
    if (d.pgdel) {
      if (!confirmed(el, 'Click again to delete the program')) return;
      const g = prog(d.pgdel);
      if (String(sumOpt.pid) === 'g' + d.pgdel) sumOpt.pid = 'all';
      delete progDraft[d.pgdel]; progPickOpen.delete(Number(d.pgdel));
      saveProgs(programs().filter((x) => x.id !== Number(d.pgdel))); audit('Deleted', `program “${g ? g.name : ''}”`); location.hash = 'programs'; return;
    }
    if (d.fold) { if (folded.has(d.fold)) folded.delete(d.fold); else folded.add(d.fold); saveFolded(); rerender(); return; }
    if (d.look) { setLook(d.look); rerender(); return; }
    if (d.theme) { setTheme(d.theme); rerender(); return; }
    if (d.edit) { openDrawer(d.edit, Number(d.id)); return; }
    if (d.pmode) { setProjMode(d.pmode); delete projWid[d.pid]; drawer = null; rerender(); const b = document.querySelector(`[data-pmode="${d.pmode}"]`); if (b) b.focus(); return; }
    if (d.wopen) { projWid[d.pid] = d.wopen; projTab[d.pid] = d.wopen; drawer = null; render(); window.scrollTo(0, 0); const b = document.querySelector('[data-wback]'); if (b) b.focus(); return; }
    if (d.wback) { closeWidget(d.wback); return; }
    if (d.ptab) {
      projTab[d.pid] = d.ptab; drawer = null; rerender();
      const sec = d.goSys && document.getElementById('s-systems');
      if (sec) { sec.scrollIntoView({ block: 'start' }); const f = sec.querySelector('input'); if (f) f.focus({ preventScroll: true }); return; }
      const t = document.querySelector(`[data-ptab="${d.ptab}"]`); if (t) t.focus(); return;
    }
    if (d.sc) { const s = document.getElementById(d.sc); if (s) { s.scrollIntoView({ behavior: 'smooth' }); s.setAttribute('tabindex', '-1'); s.focus({ preventScroll: true }); } return; }
    if (d.pt) { ptype = d.pt; rerender(); return; }
    if (d.pickfin) { pickFin(Number(d.pickfin)); return; }
    if (d.readfin) { readFin(Number(d.readfin)); return; }
    if (d.usedef) { useDefault(Number(d.usedef)); return; }
    if (d.findefpick) { pickDefault(); return; }
    if (d.findefread) { refreshDefault(); return; }
    if (d.chglog) { downloadChangeLog(Number(d.chglog)); return; }
    if (d.finpathsave) {
      const v = (document.getElementById('set-finpath') || {}).value || '', m = document.getElementById('findefmsg');
      if (v.trim() && !C.safeSharePointUrl(v.trim())) { if (m) m.textContent = 'Paste a link that starts with https:// and points to a sharepoint.com site.'; return; }
      S.settings = C.normalizeSettings(Object.assign({}, S.settings, { finSrc: Object.assign({}, S.settings.finSrc || {}, { path: v.trim() }) }));
      save(); audit('Changed', 'Settings: default finance workbook link'); pendingToast = v.trim() ? 'Saved. New projects offer this link.' : 'Default link removed.'; rerender(); return;
    }
    if (el.id === 'au-toreg') { authMode = 'register'; authMsg = ''; rerender(); return; }
    if (el.id === 'au-tosignin') { authMode = 'signin'; authMsg = ''; rerender(); return; }
    if (el.id === 'au-toreset') { authMode = 'reset'; authMsg = ''; rerender(); return; }
    if (el.id === 'au-refresh') { auditCache = null; refreshAudit(); rerender(); return; }
    if (el.id === 'au-csv') {
      loadAudit().then((list) => {
        if (!isAdmin()) list = list.filter((x) => me && lc(x.user) === lc(me.email)); // only your own entries unless you are an admin
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob(['\ufeff' + C.auditCsv(list)], { type: 'text/csv' }));
        a.download = 'delivery-desk-audit-' + today + '.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      });
      return;
    }
    if (d.role) {
      if (!isAdmin()) return;
      const u = findUser(d.role);
      if (!u || (u.admin && S.users.filter((x) => x.admin).length < 2)) return;
      u.admin = !u.admin;
      save(); audit(u.admin ? 'Admin granted' : 'Admin removed', u.name + ' <' + u.email + '>'); rerender(); return;
    }
    if (d.pinreset && isAdmin()) {
      const u = findUser(d.pinreset);
      if (!u || (me && u.email === me.email)) return;
      const span = 90000000, lim = Math.floor(0x100000000 / span) * span;
      let rnd;
      do { rnd = crypto.getRandomValues(new Uint32Array(1))[0]; } while (rnd >= lim);
      const code = String(10000000 + (rnd % span));
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      pinHash(code, salt, 100000).then((h) => {
        u.reset = { salt, hash: h, until: new Date(Date.now() + 86400000).toISOString(), by: me ? me.name : '', tries: 0 };
        lastResetCode = { email: u.email, code };
        save(); audit('PIN reset started', u.name + ' <' + u.email + '>'); rerender();
      }, (err) => say('Could not start the reset: ' + err.message));
      return;
    }
    if (d.rmuser) {
      if (!isAdmin() || !confirmed(el, 'Click again to remove')) return;
      const u = findUser(d.rmuser);
      if (!u || (me && u.email === me.email)) return;
      S.users = C.normalizeUsers(S.users.filter((x) => x !== u));
      save(); audit('Account removed', u.name + ' <' + u.email + '>'); rerender(); return;
    }
    if (d.smode) { srch.mode = d.smode; rerender(); return; }
    if (d.ksearch) { srch.mode = 'keyword'; srch.kpid = d.ksearch; return; }
    if (d.gotoSec) {
      const sec = d.gotoSec, pid = d.pid;
      if (pid && SEC_TAB[sec]) projTab[pid] = SEC_TAB[sec];
      if (location.hash === '#p-' + pid) rerender();
      setTimeout(() => { const t = document.getElementById(sec); if (t) t.scrollIntoView(); }, 50);
      return;
    }
    if (d.sumownall) { sumOwn[d.sumownall] = new Set(SUM_OWN[d.sumownall][2]); rerender(); return; }
    if (d.sumpre) {
      const [sec, k, which] = d.sumpre.split('.');
      const opts = SUMF[sec].find((f) => f[0] === k)[2];
      sumF[sec][k] = new Set(which === 'open' ? SUM_OPEN[sec] : opts);
      rerender(); return;
    }
    if (el.id === 'sum-copy') { copySummary(); return; }
    if (el.id === 'sum-print') { audit('Printed summary', summaryLabel()); window.print(); return; }
    if (d.export) {
      const m = el.closest('details'); if (m) m.open = false;
      if (d.export === 'search') exportExcel('actions', 'all', actionResults(), 'Search results', d.dest);
      else exportExcel(d.export, d.pid === 'all' ? 'all' : Number(d.pid), null, '', d.dest, !!d.histonly, d.std === '1');
      return;
    }
    if (d.cust) { setCust(d.cust); drawer = null; dialogBack = null; document.body.classList.remove('menu-open'); syncMenuAria(); audit('Started customer view', d.cust); hdr(); location.hash = 'portfolio'; rerender(); return; }
    if (el.id === 'ai-clear') { actF[d.pid] = { org: '', group: '', owner: '', severity: '', urgency: '', open: false }; rerender(); return; }
    if (el.id === 'dl-clear') { delF[d.pid] = {}; rerender(); return; }
    if (el.id === 'fl-clear') { pf.pm = ''; pf.rvp = ''; pf.q = ''; rerender(); return; }
    if (d.health) { openHealth(d.health, false); return; }
    if (d.hmclose) { closeHealth(hmodal && hmodal.critical); return; }
    if (el.id === 'hm-save') { saveHealth(Number(d.pid), 'hm'); return; }
    if (el.id === 'hm-ok') { confirmHealth(Number(d.pid)); return; }
    if (el.id === 'hm-later') { closeHealth(true); return; }
    if (el.id === 'at-ok') { confirmHealth(Number(d.pid)); return; }
    if (el.id === 'at-later') { postpone(Number(d.pid)); return; }
    if (d.invclose) { closeInvoice(); return; }
    if (d.crmclose) { closeCrm(); return; }
    if (d.crm != null && el.matches('[data-crm]')) { openCrm(d.crm === '' ? null : d.crm); return; }
    if (el.id === 'crm-copy') { copyCrm(); return; }
    if (d.chide) { custHidden.add(d.chide); saveCustHidden(); if (drawer) drawer = null; rerender(); return; }
    if (d.cshow != null && el.matches('[data-cshow]')) {
      for (const k of [...custHidden]) { const [c, id] = k.split('|'); const r = (S[c] || []).find((x) => String(x.id) === id); if (!r || d.cshow === '' || String(r.pid) === d.cshow) custHidden.delete(k); }
      saveCustHidden(); rerender(); return;
    }
    if (d.mpclose) { closeMapper(); return; }
    if (d.imclose) { closeImporter(); return; }
    if (el.id === 'im-save') { importerSave(); return; }
    if (d.tpl) { downloadTemplate(d.tpl, Number(d.pid), d.mine === '1'); return; }
    if (d.layoutstd) { const p = proj(d.pid), l = layoutOf(p, d.layoutstd); if (l) { l.keep = false; save(); audit('Changed', `${EXPORT_NAMES[d.layoutstd]}: back to the standard headers for exports`, p.id); rerender(); } return; }
    if (el.id === 'mp-save') { mapperSave(); return; }
    if (d.finmap) { remapFin(Number(d.finmap)); return; }
    if (d.finunmap) { const p = proj(d.finunmap); if (p) { p.finMap = null; save(); audit('Changed', 'Billing and revenue column mapping removed', p.id); rerender(); } return; }
    if (d.inv) { openInvoice(d.inv); return; }
    if (d.invdone) { markInvoiced(d.invdone); return; }
    if (el.id === 'inv-later') { invPostpone(d.pid); return; }
    if (el.id === 'inv-copy') { const m = invoiceEmail(S.billing.find((x) => x.id === Number(d.bid)) || {}); copyText(`To: ${m.to}${m.cc ? '\nCC: ' + m.cc : ''}\nSubject: ${m.subject}\n\n${m.body}`, 'Invoice email copied. Paste it into a new email.'); return; }
    if (el.id === 'ho-std') { addStdHandover(Number(d.pid)); return; }
    if (el.id === 'rvp-add' && isAdmin()) {
      const list = S.settings.rvps || (S.settings.rvps = []);
      let k = list.length + 1, name = 'New RVP ' + k; while (list.some((x) => x.name === name)) name = 'New RVP ' + ++k;
      list.push({ name, email: '' }); save(); audit('Added', `RVP ${name}`); rerender();
      const f = document.querySelector(`[data-rvpname="${list.length - 1}"]`); if (f) { f.focus(); f.select(); } return;
    }
    if (el.id === 'rvp-import' && isAdmin()) {
      const list = S.settings.rvps || (S.settings.rvps = []);
      for (const p of S.projects) if (p.rvp && !list.some((x) => lc(x.name) === lc(p.rvp))) list.push({ name: p.rvp, email: C.emailOrBlank(p.rvpEmail) });
      save(); audit('Changed', 'Settings: RVP list filled from projects'); rerender(); return;
    }
    if (d.rvpdel != null && d.rvpdel !== '' && isAdmin()) {
      const list = S.settings.rvps || [], x = list[Number(d.rvpdel)];
      if (!x) return;
      const n = S.projects.filter((p) => p.rvp === x.name).length;
      if (!confirmed(el, 'Confirm')) {
        if (n) say(`Click Confirm to remove ${x.name}. ${plural(n, 'project')} will keep this RVP name.`);
        return;
      }
      list.splice(Number(d.rvpdel), 1); save(); audit('Deleted', `RVP ${x.name}`); rerender(); return;
    }
    if (el.id === 'rr-reset' && isAdmin()) { S.settings = C.normalizeSettings(Object.assign({}, S.settings, { remRules: C.normalizeRules(null) })); save(); audit('Changed', 'Reminder rules reset to the original schedule'); rerender(); return; }
    if (el.id === 'diag-dl') {
      const a = document.createElement('a'), url = URL.createObjectURL(new Blob([diagText()], { type: 'text/plain' }));
      a.href = url; a.download = `delivery-desk-diagnostics-${today}.txt`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); return;
    }
    if (el.id === 'diag-copy') { copyText(diagText(), 'Diagnostics log copied.'); return; }
    if (el.id === 'diag-clear') { if (!confirmed(el, 'Click again to clear')) return; try { localStorage.removeItem(DIAG_KEY); } catch (e) { /* blocked */ } rerender(); return; }
    if (el.id === 'set-fyreset') {
      S.settings = C.normalizeSettings(Object.assign({}, S.settings, C.DEFAULT_FY));
      save(); audit('Changed', 'Settings: fiscal quarters reset to the default'); rerender(); return;
    }
    if (d.rsetorig) {
      const r = S.delays.find((x) => x.id === Number(d.rsetorig));
      if (!r || !C.isDate(r.to) || r.to === r.from) return;
      if (!confirmed(el, 'Confirm')) { say(`Click Confirm to make ${fmtDate(r.to)} the original forecast. The delay restarts at 0 days; the change is kept in History.`); return; }
      historyOf(r).push({ at: stamp(), what: 'Original forecast reset', from: r.from, to: r.to, note: 'Revised forecast set as original', by: byName() });
      audit('Changed', `Delay “${r.item || 'untitled'}”: original forecast ${auditVal(r.from)} → ${auditVal(r.to)} (revised forecast set as original)`, r.pid);
      r.from = r.to; save(); pendingToast = `Original forecast is now ${fmtDate(r.to)}.`; rerender(); return;
    }
    if (d.ropen) { resetOrig.add(Number(d.ropen)); rerender(); const i = document.getElementById('ro-date-' + d.ropen); if (i) i.focus(); return; }
    if (d.rocancel) { resetOrig.delete(Number(d.rocancel)); rerender(); return; }
    if (d.rosave) {
      const id = Number(d.rosave), r = S.delays.find((x) => x.id === id);
      if (!r) return;
      const to = (document.getElementById('ro-date-' + id) || {}).value, note = (document.getElementById('ro-note-' + id) || {}).value || '';
      if (!C.isDate(to)) { say('Choose a date for the original forecast.'); return; }
      resetOrig.delete(id);
      if (to !== r.from) {
        historyOf(r).push({ at: stamp(), what: 'Original forecast reset', from: r.from, to, note, by: byName() });
        audit('Changed', `Delay “${r.item || 'untitled'}”: original forecast ${auditVal(r.from)} → ${auditVal(to)}${note ? ' (' + note + ')' : ''}`, r.pid);
        r.from = to; save();
        const n = C.isDate(r.to) ? daysBetween(r.from, r.to) : NaN;
        pendingToast = `Original forecast reset to ${fmtDate(to)}.${isFinite(n) ? ` The delay is now ${n} day${Math.abs(n) === 1 ? '' : 's'}.` : ''}`;
      }
      rerender(); return;
    }
    if (d.aik) {
      const f = actF[d.pid] || (actF[d.pid] = { org: '', group: '' }), k = d.aik, v = d.aiv || '';
      if (f[k] === v && f.open) { f[k] = ''; f.open = !!(f.owner || f.severity || f.urgency); } else { f[k] = v; f.open = true; }
      projTab[d.pid] = 'actions'; if (projMode === 'widgets') projWid[d.pid] = 'actions'; // counts on Overview open the register
      rerender(); const s2 = document.getElementById('s-actions'); if (s2) s2.scrollIntoView({ block: 'start' }); return;
    }
    if (d.sysadd) {
      const p = proj(d.sysadd); if (!p) return;
      let k = p.systems.length + 1, name = 'Environment ' + k;
      while (p.systems.some((o) => lc(o.name) === lc(name))) name = 'Environment ' + ++k;
      p.systems.push({ name, type: 'Lab' }); save(); audit('Added', `environment “${name}”`, p.id); rerender();
      const f = document.getElementById('sys-name-' + (p.systems.length - 1)); if (f) { f.focus(); f.select(); }
      return;
    }
    if (d.sysdel != null && d.sysdel !== '') {
      const p = proj(d.pid), i = Number(d.sysdel), x = p && p.systems[i];
      if (!x) return;
      const n = S.activities.concat(S.upgrades).filter((r) => r.pid === p.id && r.system === x.name).length;
      if (!confirmed(el, 'Confirm')) {
        if (n) say(`Click Confirm to remove ${x.name}. ${plural(n, 'activity or upgrade', 'activities and upgrades')} will keep this name.`);
        return;
      }
      p.systems.splice(i, 1); save(); audit('Deleted', `environment “${x.name}”`, p.id); rerender(); return;
    }
    if (d.uph) { if (upgOpen.has(d.uph)) upgOpen.delete(d.uph); else upgOpen.add(d.uph); rerender(); return; }
    if (el.id === 'set-invreset') { S.settings = C.normalizeSettings(Object.assign({}, S.settings, { invoiceSubject: C.DEFAULT_INVOICE_SUBJECT, invoiceBody: C.DEFAULT_INVOICE_BODY })); save(); audit('Changed', 'Settings: invoice template reset'); rerender(); return; }
    if (el.id === 'exp-pick') {
      window.showDirectoryPicker({ id: 'dd-export', mode: 'readwrite' }).then((h) => kvSet(exportKey(), h).then(() => { say('Exports from this laptop now go to ' + h.name + '.'); refreshExpWhere(); }))
        .catch((err) => { if (err.name !== 'AbortError') say('Could not choose the folder: ' + err.message); });
      return;
    }
    if (el.id === 'exp-reset') { idb('readwrite', (st) => st.delete(exportKey())).catch(() => {}).then(refreshExpWhere); return; }
    if (d.hist) { const id = Number(d.hist); if (openHistory.has(id)) openHistory.delete(id); else openHistory.add(id); rerender(); return; }
    if (d.rsopen) { resetOpen.add(Number(d.rsopen)); rerender(); const i = document.getElementById('rs-date-' + d.rsopen); if (i) i.focus(); return; }
    if (d.rscancel) { resetOpen.delete(Number(d.rscancel)); rerender(); return; }
    if (d.rssave || d.rsorig) {
      const id = Number(d.rssave || d.rsorig), r = S.delays.find((x) => x.id === id);
      if (!r) return;
      const note = (document.getElementById('rs-note-' + id) || {}).value || '';
      const to = d.rsorig ? r.from : (document.getElementById('rs-date-' + id) || {}).value;
      if (!C.isDate(to)) { say('Choose a date for the new forecast.'); return; }
      const msg = resetForecast(r, to, note || (d.rsorig ? 'Back to the original forecast' : ''));
      resetOpen.delete(id);
      if (msg) { pendingToast = msg; save(); audit('Forecast reset', `Delay “${r.item || 'untitled'}”: ${auditVal(r.history[r.history.length - 1].from)} → ${auditVal(to)}${note ? ' (' + note + ')' : ''}`, r.pid); }
      rerender(); return;
    }
    if (d.subadd) {
      const [e, id] = d.subadd.split('|'), { r } = subRef(e, id);
      if (!r) return;
      r.subs = C.normalizeSubs(r.subs);
      const x = { id: C.nextSubId(r.subs), title: '', owner: '', due: '', status: 'Open', share: cust ? SHARED : 'Internal only', comments: [] };
      r.subs.push(x); save();
      audit('Added', `subtask to ${ADD_LABEL[e]} “${rowLabel(e, r)}”${x.share === SHARED ? ' (shared with customer)' : ''}`, r.pid);
      rerender();
      const f = document.querySelector(`#drawer [data-subid="${x.id}"][data-subk="title"]`); if (f) f.focus();
      return;
    }
    if (d.subcm) { if (subCmOpen.has(d.subcm)) subCmOpen.delete(d.subcm); else subCmOpen.add(d.subcm); rerender(); const t = document.querySelector(`#drawer [data-subc="${d.subcm}"]`); if (t) t.focus(); return; }
    if (d.subcadd) {
      const [e, id, sid] = d.subcadd.split('|'), { r, x } = subRef(e, id, sid);
      const t = document.querySelector(`#drawer [data-subc="${d.subcadd}"]`);
      if (!r || !x) return;
      const c = C.newComment(t ? t.value : subCmDraft[d.subcadd], byName());
      if (!c) { if (t) t.focus(); return; }
      x.comments = (x.comments || []).concat(c);
      delete subCmDraft[d.subcadd]; save();
      audit('Comment added', `subtask “${x.title || 'untitled'}” of ${ADD_LABEL[e]} “${rowLabel(e, r)}”: ${c.text.length > 200 ? c.text.slice(0, 200) + '…' : c.text}`, r.pid);
      rerender();
      const t2 = document.querySelector(`#drawer [data-subc="${d.subcadd}"]`); if (t2) t2.focus();
      return;
    }
    if (d.subdel) {
      const [e, id, sid] = d.subdel.split('|'), { r, x } = subRef(e, id, sid);
      if (!r || !x) return;
      if (!confirmed(el, 'Confirm')) return;
      r.subs = r.subs.filter((y) => y !== x); save();
      audit('Deleted', `subtask “${x.title || 'untitled'}” of ${ADD_LABEL[e]} “${rowLabel(e, r)}”`, r.pid);
      rerender(); return;
    }
    if (d.add) {
      const pid = Number(d.pid), r = Object.assign({ id: nextId(), pid }, BLANK[d.add]());
      if (cust && 'share' in r) r.share = SHARED; // anything added in customer view is shared with that customer
      if ('owner' in r && !r.owner && d.add !== 'risks') r.owner = (proj(pid) || {}).dm || '';
      if ('ownerEmail' in r && !r.ownerEmail && d.add !== 'actions') r.ownerEmail = (proj(pid) || {}).dmEmail || '';
      if ('system' in r && !r.system) r.system = d.sys || sysNames(pid)[0] || '';
      if (d.add === 'upgrades' && d.comp) { const cur = C.upgradeHistory(S.upgrades.filter((u) => u.pid === pid), d.comp, r.system)[0]; r.component = d.comp; r.fromVer = cur ? cur.version : ''; }
      if (d.add === 'handover' && 'owner' in r) r.owner = (proj(pid) || {}).dm || '';
      if (d.add === 'upgrades' && !r.by) r.by = (proj(pid) || {}).dm || '';
      S[d.add].push(r);
      if (d.add === 'upgrades') chainUpgrades(pid);
      save(); audit('Added', `${ADD_LABEL[d.add]} “${rowLabel(d.add, r)}”`, pid); openDrawer(d.add, r.id, true); return;
    }
    if (d.del) {
      if (!confirmed(el, 'Confirm delete')) return;
      const gone = S[d.del].find((x) => x.id === Number(d.id));
      S[d.del] = S[d.del].filter((x) => x.id !== Number(d.id));
      if (d.del === 'upgrades' && gone) chainUpgrades(gone.pid);
      if (drawer && drawer.e === d.del && drawer.id === Number(d.id)) { drawer = null; dialogBack = null; }
      save();
      if (gone) audit('Deleted', `${ADD_LABEL[d.del] || d.del} “${rowLabel(d.del, gone)}”`, gone.pid);
      rerender(); return;
    }
    if (d.trrest) { restoreTrash(d.trrest); rerender(); return; }
    if (d.trdel) {
      const x = (S.trash || []).find((t) => trashKey(t) === d.trdel);
      if (!x || !canPurge(x)) return;
      if (!confirmed(el, 'Click again to remove it for good')) return;
      S.trash = S.trash.filter((t) => t !== x); save(); audit('Removed deleted project', x.project.name, x.project.id); rerender(); return;
    }
    if (d.invtplclr) { const p = proj(d.invtplclr); if (p) { p.invSubject = ''; p.invBody = ''; save(); audit('Changed', 'Invoice email template: back to the default', p.id); rerender(); } return; }
    if (d.invtplcopy) { const p = proj(d.invtplcopy); if (p) { p.invSubject = S.settings.invoiceSubject; p.invBody = S.settings.invoiceBody; save(); audit('Changed', 'Invoice email template: own copy for this project', p.id); rerender(); } return; }
    if (d.delp) {
      if (!canDeleteProject(proj(d.delp))) { say('Only the person who created this project, or an admin, can delete it.'); return; }
      if (!confirmed(el, 'Click again to delete this project and all its rows')) return;
      const id = Number(d.delp), dp = proj(id);
      audit('Deleted project', (dp || {}).name || '', id);
      const rows = {};
      for (const k of C.COLLECTIONS) if (k !== 'projects') rows[k] = S[k].filter((x) => x.pid === id);
      S.trash = [{ at: new Date().toISOString(), by: byName(), byEmail: me ? me.email : '', project: dp, rows }].concat(S.trash || []);
      for (const k of C.COLLECTIONS) S[k] = S[k].filter((x) => (k === 'projects' ? x.id : x.pid) !== id);
      pendingToast = `“${dp.name}” moved to Deleted projects. It can be restored for ${plural(S.settings.trashDays, 'day')}.`;
      delete srcErr[id];
      idb('readwrite', (st) => st.delete(handleKey(id))).catch(() => {});
      save(); location.hash = 'portfolio'; return;
    }
    if (d.srcsave) {
      const p = proj(d.srcsave), v = document.getElementById('srcpath').value.trim(), m = document.getElementById('srcmsg');
      if (!C.safeSharePointUrl(v)) { m.textContent = 'Paste a link that starts with https:// and points to a sharepoint.com site.'; return; }
      if (!/\.(xlsx|xlsm|xls)(\?|$)/i.test(v) && !/:x:/i.test(v)) { m.textContent = 'That link does not look like an Excel file. Use the file’s link, not a folder.'; return; }
      if (p.src !== v) { p.srcRead = ''; p.srcFile = ''; }
      p.src = v; p.srcEdit = false;
      if (!S.settings.finSrc || !S.settings.finSrc.path) S.settings.finSrc = Object.assign({}, S.settings.finSrc || {}, { path: v });
      p.srcDefault = S.settings.finSrc.path === v;
      save(); audit('Linked workbook', v, p.id);
      pendingToast = 'Linked. Select Refresh from file to read it.'; rerender(); return;
    }
    if (d.srcedit) { proj(d.srcedit).srcEdit = true; rerender(); return; }
    if (d.srccancel) { proj(d.srccancel).srcEdit = false; rerender(); return; }
    if (d.unlink) {
      if (!confirmed(el, 'Click again to unlink')) return;
      const p = proj(d.unlink);
      Object.assign(p, { src: '', srcRead: '', srcFile: '', srcRel: '', srcLocal: false, srcMod: 0, srcDefault: false });
      delete srcErr[p.id]; save(); audit('Unlinked workbook', '', p.id);
      pendingToast = 'Unlinked. Billing and revenue are editable here again.'; rerender(); return;
    }
    if (el.id === 'fintpl') {
      const h = 'Billing sheet: Task Number, Event Number, Milestone, Date, Bill Amt, Comments, Forecast date, Invoiced on, Status, Owner, Owner email\nRevenue sheet: Month, Planned, Forecast, Actual, Status';
      copyText(h, 'Sheet headers copied.'); return;
    }
    if (el.id === 'loadSample') { S = Object.assign(sample(!!WS), { wsId: S.wsId, rev: S.rev, users: S.users, settings: S.settings }); save(); audit('Loaded sample projects', ''); rerender(); return; }
    if (el.id === 'addP') {
      const id = nextId();
      // The person creating the project starts as its project manager (and delivery manager); both can be changed.
      S.projects.push({ id, name: 'New project', customer: '', pm: me ? me.name : '', pmEmail: me ? me.email : '', rvp: '', rvpEmail: '', dm: me ? me.name : '', dmEmail: me ? me.email : '', ptype: ptype === 'All' ? '' : ptype,
        oracle: '', dyn: '', funding: '', health: 'Green', healthLog: [], groups: [], systems: C.DEFAULT_SYSTEMS.map((x) => Object.assign({}, x)), createdBy: me ? me.email : '', po: '', invTo: '', invCc: '', value: '', start: today, end: t(180), stake: '' });
      projTab[id] = 'people'; // open on Details & setup
      save(); audit('Added project', 'New project', id); location.hash = 'p-' + id;
      setTimeout(() => { const f = document.getElementById('pf-name'); if (f) f.focus(); }, 50); return;
    }
    if (el.id === 'reset' && !WS) {
      if (!confirmed(el, 'Click again to replace all data with the samples')) return;
      S = Object.assign(sample(false), { users: S.users, settings: S.settings }); save(); audit('Reset sample data', ''); rerender();
    }
  });

  function copyText(text, okMsg) {
    const fallback = () => say(text.replace(/\t/g, ', '));
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => say(okMsg), fallback);
    else fallback();
  }

  jumpbox.addEventListener('change', (e) => { if (e.target.id === 'jump' && e.target.value) location.hash = 'p-' + e.target.value; });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#audit') auditCache = null;
    drawer = null; hmodal = null; invm = null; crm = null; mapper = null; importer = null; dialogBack = null;
    document.body.classList.remove('menu-open'); syncMenuAria();
    render(); window.scrollTo(0, 0); app.focus({ preventScroll: true });
  });

  /* ---------- start ---------- */

  render();
  hdr();
  (async () => {
    if (!FS) return;
    const h = await kvGet('ws');
    if (!h) return;
    pendingWS = h;
    try {
      if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') { await openWS(h); return; }
    } catch (e) { /* permission check unsupported: wait for a click */ }
    hdr();
  })();
})();
