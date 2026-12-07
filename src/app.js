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
  const toastEl = document.getElementById('toast');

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
  function say(msg) {
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 6000);
  }

  /* ---------- sample data ---------- */

  function sample(forWorkspace) {
    const P = [
      [1, 'Northwind ERP rollout', 'Northwind Logistics', 'A. Patel', 'Amber', 1200000, 'Ratable'],
      [2, 'Harbor Bank CRM migration', 'Harbor Bank', 'R. Chen', 'Red', 900000, 'CC/Manual'],
      [3, 'Cedar Health data platform', 'Cedar Health', 'M. Okafor', 'Green', 650000, 'POC'],
      [4, 'Lakeside Retail POS upgrade', 'Lakeside Retail', 'A. Patel', 'Green', 420000, 'CC/Manual'],
    ].map(([id, name, customer, dm, health, value, ptype]) => ({
      id, name, customer, dm, health, value, ptype, dmEmail: dm.replace(/[^A-Za-z]+/g, '.').replace(/^\.|\.$/g, '').toLowerCase() + '@company.com',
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
    const A = [
      [1, 'Customer to provide UAT test data', 'Northwind PMO', 'Customer', -3, 'Open', 'Action', 'High', 'High', 14],
      [1, 'Confirm cutover window with infra team', 'A. Patel', 'Internal', 2, 'In progress', 'Dependency', 'Medium', 'High', 9],
      [1, 'Send steering committee deck', 'A. Patel', 'Internal', 0, 'Open', 'Action', 'Low', 'Medium', 5],
      [2, 'Sign design approval letter', 'Harbor Bank sponsor', 'Customer', -6, 'Open', 'Decision', 'Critical', 'High', 20],
      [2, 'Re-plan data migration waves', 'R. Chen', 'Internal', 4, 'In progress', 'Action', 'High', 'Medium', 6],
      [2, 'Raise change request for extra data sources', 'R. Chen', 'Internal', -1, 'Open', 'Issue', 'Medium', 'High', 3],
      [3, 'Book acceptance demo', 'M. Okafor', 'Internal', 5, 'Open', 'Action', 'Low', 'Low', 4],
      [3, 'Share security review', 'Cedar IT', 'Customer', -9, 'Done', 'Dependency', 'Medium', 'Low', 25],
      [4, 'Return pilot store feedback form', 'Lakeside ops', 'Customer', 2, 'Open', 'Request', 'Low', 'Medium', 7],
    ].map(([pid, title, owner, side, d, status, type, severity, urgency, age]) => ({
      id: i++, pid, title, type, severity, urgency, created: t(-age), owner, side, due: t(d), status,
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
      id: i++, pid, kind, item, from: t(a), to: t(b), reason, detail, impact, owner: dm(pid), recovery, logged: t(l),
      history: [{ at: t(l), what: 'Logged automatically', from: t(a), to: t(b), note: 'Forecast moved' }],
    }));
    D[2].history[0].to = t(39);
    D[2].history.push({ at: t(-1), what: 'Forecast reset', from: t(39), to: t(46), note: 'Two more waves after the change request' });
    const K = [
      [2, 'Slow customer approvals are blocking billing', 'Billing', 'High', 'High', 'Weekly sponsor call; escalate through account lead', 'R. Chen', 'Open'],
      [1, 'UAT test data arriving late', 'Revenue', 'Medium', 'High', 'Use masked production extract as fallback', 'A. Patel', 'Mitigating'],
      [4, 'Hardware delivery delay for wave 1', 'Schedule', 'Medium', 'Medium', 'Order pilot spares from second supplier', 'A. Patel', 'Open'],
    ].map(([pid, title, area, prob, impact, mitigation, owner, status]) => ({ id: i++, pid, title, area, prob, impact, mitigation, owner, status }));
    const CT = [
      [1, 'Dana Whitfield', 'IT Director', 'd.whitfield@northwind.example', '+1 416 555 0142', 'America/Toronto'],
      [1, 'Priya Raman', 'ERP Program Manager', 'northwind.pm@northwind.example', '+1 416 555 0177', 'America/Toronto'],
      [2, 'Tom Becker', 'Head of CRM', 'harbor.pm@harbor.example', '+44 20 7946 0321', 'Europe/London'],
      [3, 'Mei Tan', 'Data Platform Lead', 'm.tan@cedarhealth.example', '+65 6555 0199', 'Asia/Singapore'],
      [4, 'Luis Ortega', 'Store Operations Manager', 'lakeside.pm@lakeside.example', '+1 312 555 0110', 'America/Chicago'],
    ].map(([pid, name, designation, email, phone, tz]) => ({ id: i++, pid, name, designation, email, phone, tz }));
    return C.normalizeState({ projects: P, billing: B, revenue: R, actions: A, risks: K, milestones: M, delays: D, contacts: CT, next: i });
  }

  /* ---------- state ---------- */

  function loadLocal() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (raw && Array.isArray(raw.projects) && Array.isArray(raw.delays)) return C.normalizeState(raw);
    } catch (e) { /* storage unavailable or corrupt: fall back to sample data */ }
    return sample(false);
  }

  let S = loadLocal();
  let ptype = 'All';

  const proj = (id) => S.projects.find((p) => p.id === Number(id));
  const inType = (pid) => { const p = proj(pid); return !!p && (ptype === 'All' || p.ptype === ptype); };
  const linked = (p) => !!(p && (p.src || p.srcRel || p.srcLocal));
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
  const wsKey = () => 'dd-me-' + (S.wsId || 'local');
  const findUser = (email) => (S.users || []).find((u) => u.email === String(email || '').trim().toLowerCase());
  const byName = () => (me ? me.name : '');
  const isAdmin = () => !!(me && (findUser(me.email) || {}).admin);
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  async function pinHash(pin, saltHex, iter) {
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
            if (h.kind === 'file' && name.endsWith('.jsonl')) list = list.concat(C.parseAudit(await (await h.getFile()).text()));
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
  const rowLabel = (coll, r) => String(r.name || r.title || r.item || r.period || ADD_LABEL[coll] || coll);
  const auditVal = (v) => (v === '' || v == null ? '(blank)' : C.isDate(v) ? fmtDate(v) : String(v));
  const historyOf = (d) => (Array.isArray(d.history) ? d.history : (d.history = []));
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
  const actLate = (a) => C.isOpenAction(a) && C.isDate(a.due) && a.due < today;

  function stats(pid) {
    const f = (x) => (pid == null ? inType(x.pid) : x.pid === pid);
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
  /** Status-like columns render as filled colour blocks. */
  const ST_KEYS = new Set(['status', 'severity', 'urgency', 'prob', 'impact', 'health', 'side', 'kind', 'reason', 'area']);
  const ST_COLORS = {
    green: ['Done', 'Complete', 'Paid', 'Invoiced', 'Recognized', 'Closed', 'On track', 'Green', 'Internal'],
    orange: ['In progress', 'Mitigating', 'Ready to bill', 'Amber', 'Medium'],
    red: ['At risk', 'Delayed', 'Slipped', 'Red', 'Critical', 'High'],
    blue: ['Open', 'Low', 'Milestone', 'Customer dependency'],
    purple: ['Customer', 'Billing', 'Revenue', 'Scope change', 'Decision'],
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
      { k: 'name', l: 'Milestone' }, { k: 'amount', l: 'Amount', t: 'num' }, { k: 'planned', l: 'Planned', t: 'date' },
      { k: 'forecast', l: 'Forecast', t: 'date' }, { k: 'actual', l: 'Invoiced on', t: 'date' },
      { k: 'status', l: 'Status', o: O.billingStatus }, { k: 'owner', l: 'Billing owner' }, { k: 'ownerEmail', l: 'Owner email', t: 'email' },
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
      { k: 'urgency', l: 'Urgency', o: O.urgency }, { k: 'owner', l: 'Owner' }, { k: 'ownerEmail', l: 'Owner email', t: 'email' }, { k: 'side', l: 'Side', o: O.side },
      { k: 'created', l: 'Created', t: 'date' }, { k: 'due', l: 'Due', t: 'date' }, { k: 'status', l: 'Status', o: O.actionStatus },
      { l: '', c: (a) => (actLate(a) ? pill('p-bad', `${daysBetween(a.due, today)}d late`)
        : C.isOpenAction(a) && a.due === today ? pill('p-amb', 'Due today') : '') },
    ],
    risks: [
      { k: 'title', l: 'Risk' }, { k: 'area', l: 'Impact area', o: O.riskArea }, { k: 'prob', l: 'Probability', o: O.level },
      { k: 'impact', l: 'Impact', o: O.level }, { k: 'mitigation', l: 'Mitigation' }, { k: 'owner', l: 'Owner' },
      { k: 'status', l: 'Status', o: O.riskStatus },
    ],
    contacts: [
      { k: 'name', l: 'Name' }, { k: 'designation', l: 'Designation' }, { k: 'email', l: 'Email', t: 'email' },
      { k: 'phone', l: 'Contact number', t: 'tel' }, { k: 'tz', l: 'Time zone', list: 'tzlist' },
      { l: 'Local time now', c: (r) => esc(localTime(r.tz)) },
    ],
    delays: [
      { k: 'kind', l: 'Area', o: O.delayArea }, { k: 'item', l: 'What slipped' }, { k: 'from', l: 'Original forecast', t: 'date' },
      { k: 'to', l: 'Current forecast', t: 'date' },
      { l: 'Delay', c: (d) => (C.isDate(d.from) && C.isDate(d.to) ? pill(C.delayDays(d) > 0 ? 'p-bad' : 'p-ok', `${daysBetween(d.from, d.to)} days`) : '') },
      { k: 'reason', l: 'Root cause', o: O.delayReason }, { k: 'detail', l: 'Detail' }, { k: 'impact', l: 'Value at risk', t: 'num' },
      { k: 'owner', l: 'Owner' }, { k: 'recovery', l: 'Recovery action' }, { k: 'logged', l: 'Logged', t: 'date' },
    ],
  };

  const BLANK = {
    billing: () => ({ name: 'New billing milestone', amount: 0, planned: t(30), forecast: t(30), actual: '', status: 'Not started', owner: '', ownerEmail: '' }),
    revenue: () => ({ period: C.monthFromNow(0), planned: 0, forecast: 0, actual: '', status: 'On track' }),
    actions: () => ({ title: 'New action', type: 'Action', severity: 'Medium', urgency: 'Medium', created: today, owner: '', ownerEmail: '', side: 'Internal', due: t(7), status: 'Open' }),
    risks: () => ({ title: 'New risk', area: 'Billing', prob: 'Medium', impact: 'Medium', mitigation: '', owner: '', status: 'Open' }),
    milestones: () => ({ phase: '', name: 'New milestone', planned: t(30), forecast: t(30), actual: '', status: 'Not started', owner: '', ownerEmail: '' }),
    contacts: () => ({ name: '', designation: '', email: '', phone: '', tz: '' }),
    delays: () => ({ kind: 'Milestone', item: '', from: '', to: today, reason: 'Not set', detail: '', impact: 0, owner: '', recovery: '', logged: today,
      history: [{ at: stamp(), what: 'Delay added', note: 'Logged today. Enter the original forecast to calculate the delay.', by: byName() }] }),
  };
  const ADD_LABEL = { billing: 'billing milestone', revenue: 'month', actions: 'action', risks: 'risk', milestones: 'milestone', delays: 'delay', contacts: 'stakeholder' };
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
    const a = `data-e="${esc(e)}" data-id="${esc(r.id)}" data-k="${esc(c.k)}" aria-label="${esc(c.l)}"`;
    const v = r[c.k] == null ? '' : r[c.k];
    if (c.o) {
      const opts = c.o.includes(v) ? c.o : [v, ...c.o].filter((x) => x !== '');
      if (ST_KEYS.has(c.k)) return `<select ${a} class="st st-${stColor(v)}">${opts.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
      return `<select ${a}>${opts.map((o) => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    }
    const type = c.t === 'num' ? 'number' : c.t || 'text';
    return `<input ${a} type="${type}" value="${esc(v)}"${c.list ? ` list="${c.list}"` : ''}>`;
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
  const fmtAt = (a) => { a = String(a || ''); return C.isDate(a.slice(0, 10)) ? fmtDate(a.slice(0, 10)) + (a.length > 10 ? ',' + a.slice(10) : '') : a; };
  const histVal = (v) => (C.isDate(v) ? fmtDate(v) : v === '' || v == null ? '–' : typeof v === 'number' ? String(v) : v);

  /** Delay tracker: logged date and current forecast are set by the tool; the delay is calculated. */
  function delayTable(pid) {
    const rows = S.delays.filter((d) => d.pid === pid);
    const cols = SCHEMA.delays;
    const col = (k) => cols.find((c) => c.k === k);
    const span = 12;
    const body = rows.map((d) => {
      const id = esc(d.id), h = historyOf(d);
      const n = C.isDate(d.from) && C.isDate(d.to) ? daysBetween(d.from, d.to) : NaN;
      const delay = isFinite(n) ? pill(n > 0 ? 'p-bad' : 'p-ok', `${n} day${Math.abs(n) === 1 ? '' : 's'}`) : '<span class="sub">Enter the original forecast</span>';
      const fc = resetOpen.has(d.id)
        ? `<div class="reset"><input type="date" id="rs-date-${id}" aria-label="New forecast" value="${esc(d.to || today)}"><input id="rs-note-${id}" aria-label="Reason for the change" placeholder="Why it moved (optional)">`
          + `<button class="pri" data-rssave="${id}">Save</button>${C.isDate(d.from) ? `<button data-rsorig="${id}">Back to original</button>` : ''}<button class="x" data-rscancel="${id}">Cancel</button></div>`
        : `${esc(C.isDate(d.to) ? fmtDate(d.to) : '–')}<br><button class="tl" data-rsopen="${id}">Reset forecast</button>`;
      const hist = openHistory.has(d.id)
        ? `<tr class="hist"><td colspan="${span}"><ul class="hlist">${h.slice().reverse().map((x) => `<li><span class="sub">${esc(fmtAt(x.at))}</span> <b>${esc(x.what || '')}</b>`
          + `${x.from !== undefined || x.to !== undefined ? ` ${esc(histVal(x.from))} → ${esc(histVal(x.to))}` : ''}${x.note ? ` <span class="sub">· ${esc(x.note)}</span>` : ''}${x.by ? ` <span class="sub">· by ${esc(x.by)}</span>` : ''}</li>`).join('') || '<li class="sub">No changes recorded.</li>'}</ul></td></tr>`
        : '';
      return `<tr><td data-l="Area" class="stc">${inputCell('delays', d, col('kind'))}</td><td data-l="What slipped">${inputCell('delays', d, col('item'))}</td>`
        + `<td data-l="Original forecast">${inputCell('delays', d, col('from'))}</td><td data-l="Current forecast">${fc}</td><td data-l="Delay">${delay}</td>`
        + `<td data-l="Root cause" class="stc">${inputCell('delays', d, col('reason'))}</td><td data-l="Detail">${inputCell('delays', d, col('detail'))}</td>`
        + `<td data-l="Value at risk">${inputCell('delays', d, col('impact'))}</td><td data-l="Owner">${inputCell('delays', d, col('owner'))}</td>`
        + `<td data-l="Recovery action">${inputCell('delays', d, col('recovery'))}</td><td data-l="Logged">${esc(fmtDate(d.logged))}</td>`
        + `<td data-l=""><button class="tl" data-hist="${id}" aria-expanded="${openHistory.has(d.id)}">${openHistory.has(d.id) ? 'Hide' : 'History'} (${h.length})</button> `
        + `<button class="x" data-del="delays" data-id="${id}" aria-label="Delete delay">Delete</button></td></tr>${hist}`;
    }).join('') || `<tr><td class="empty" colspan="${span}">Nothing yet.</td></tr>`;
    const head = ['Area', 'What slipped', 'Original forecast', 'Current forecast', 'Delay', 'Root cause', 'Detail', 'Value at risk', 'Owner', 'Recovery action', 'Logged']
      .map((l) => `<th>${l}</th>`).join('') + '<th><span class="vh">Actions</span></th>';
    return `<div class="scroll"><table class="stack"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
      + `<p><button data-add="delays" data-pid="${esc(pid)}">+ Add delay</button></p>`;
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
    const cols = SCHEMA[coll].filter((c) => c.k);
    return list.map((r) => {
      const o = { Project: (proj(r.pid) || {}).name || '' };
      for (const c of cols) o[c.l] = exportVal(c, r[c.k]);
      if (coll === 'actions') o['Days late'] = actLate(r) ? daysBetween(r.due, today) : '';
      if (coll === 'delays') o['Delay (days)'] = C.isDate(r.from) && C.isDate(r.to) ? daysBetween(r.from, r.to) : '';
      if (coll === 'delays') o.Logged = exportVal({ t: 'date' }, r.logged);
      if (coll === 'contacts') o['Local time now'] = localTime(r.tz);
      return o;
    });
  }
  const EXPORT_NAMES = { actions: 'Action items', risks: 'Risks', delays: 'Delay tracker', contacts: 'Customer stakeholders' };
  async function exportExcel(coll, pid, given, label) {
    try {
      await loadSheetJS();
      const list = given || S[coll].filter((r) => (pid === 'all' ? proj(r.pid) : r.pid === Number(pid)));
      const p = pid === 'all' ? null : proj(pid);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows(coll, list), { cellDates: true }), EXPORT_NAMES[coll].slice(0, 31));
      if (coll === 'delays') {
        const hist = [];
        for (const d of list) for (const h of historyOf(d)) {
          hist.push({ Project: (proj(d.pid) || {}).name || '', Delay: d.item || '', When: h.at || '', Change: h.what || '', From: h.from == null ? '' : h.from, To: h.to == null ? '' : h.to, Note: h.note || '', By: h.by || '' });
        }
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hist), 'Change history');
      }
      const safe = (x) => String(x).replace(/[\\/:*?"<>|]+/g, ' ').trim();
      XLSX.writeFile(wb, safe(`${EXPORT_NAMES[coll]} - ${label || (p ? p.name : 'All projects')} - ${today}.xlsx`), { cellDates: true });
      audit('Exported', `${EXPORT_NAMES[coll]} (${plural(list.length, 'row')}) to Excel`, p ? p.id : null);
    } catch (e) {
      say('Could not export: ' + e.message);
    }
  }
  const exportBtn = (coll, pid) => `<button class="x" data-export="${coll}" data-pid="${esc(pid)}">Export to Excel</button>`;

  /** Move a delay's current forecast, record it, and move the milestone or billing row it came from too. */
  function resetForecast(d, to, note) {
    if (!C.isDate(to) || to === d.to) return '';
    historyOf(d).push({ at: stamp(), what: 'Forecast reset', from: d.to, to, note: note || '', by: byName() });
    d.to = to;
    const src = d.srcId && (d.kind === 'Milestone' ? S.milestones : d.kind === 'Billing' ? S.billing : []).find((x) => x.id === d.srcId && x.pid === d.pid);
    if (src && !(d.kind === 'Billing' && linked(proj(d.pid)))) {
      src.forecast = to;
      return `Forecast reset. “${src.name}” now shows ${fmtDate(to)} too.`;
    }
    return 'Forecast reset.';
  }

  function editTable(e, pid) {
    const rows = S[e].filter((r) => r.pid === pid);
    const cols = SCHEMA[e];
    const ro = (e === 'billing' || e === 'revenue') && linked(proj(pid));
    const num = (c) => (ro && c.t === 'num' ? ' class="n"' : !ro && c.o && ST_KEYS.has(c.k) ? ' class="stc"' : '');
    const head = cols.map((c) => `<th${num(c)}>${esc(c.l)}</th>`).join('') + (ro ? '' : '<th><span class="vh">Actions</span></th>');
    const body = rows.map((r) => `<tr>${cols.map((c) => `<td data-l="${esc(c.l)}"${num(c)}>${c.c ? c.c(r) : ro ? readOnlyCell(r, c) : inputCell(e, r, c)}</td>`).join('')}`
      + (ro ? '' : `<td data-l=""><button class="x" data-del="${esc(e)}" data-id="${esc(r.id)}" aria-label="Delete row">Delete</button></td>`) + '</tr>').join('')
      || `<tr><td class="empty" colspan="${cols.length + (ro ? 0 : 1)}">Nothing yet.</td></tr>`;
    const foot = ro
      ? `<p class="sub">Read from the linked Excel file. ${WS ? 'Edit the file and the tool picks up the change, or select Read now.' : 'Edit the file, then select Refresh from file.'}</p>`
      : `<p><button data-add="${esc(e)}" data-pid="${esc(pid)}">+ Add ${esc(ADD_LABEL[e])}</button></p>`;
    return `<div class="scroll"><table class="stack"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${foot}`;
  }

  /* ---------- timeline ---------- */

  const legend = '<div class="legend"><span><i style="border:2px solid var(--mut)"></i>Planned</span><span><i style="background:var(--blue)"></i>Forecast on plan</span><span><i style="background:var(--acc)"></i>Forecast slipped</span></div>';

  function runway(pid, milestones) {
    const src = milestones ? S.milestones : S.billing;
    const open = milestones ? C.isOpenMilestone : C.isOpenBilling;
    const slip = milestones ? msSlip : billSlip;
    const late = milestones ? msLate : billLate;
    const items = src
      .filter((b) => open(b) && (pid == null ? inType(b.pid) : b.pid === pid) && C.isDate(b.forecast))
      .sort((a, b) => a.forecast.localeCompare(b.forecast) || String(a.name).localeCompare(String(b.name)));
    if (!items.length) return '<p class="empty">Nothing open.</p>';
    const { lo, span } = C.runwayBounds(items, today);
    const x = (s) => Math.min(100, Math.max(0, ((daysBetween(today, s) - lo) / span) * 100)).toFixed(2);
    const todayX = ((-lo / span) * 100).toFixed(2);
    let ticks = '';
    for (let k = 0; k < 6; k++) {
      const d = C.addDays(lo + Math.round((span * (k + 0.5)) / 6));
      ticks += `<span style="left:${x(d)}%">${esc(fmtDate(d))}</span>`;
    }
    const axis = `<div class="tl-axis"><div class="tl-lab"></div><div class="ax">${ticks}<span style="left:${todayX}%;font-weight:600;color:var(--ink)">Today</span></div></div>`;
    return axis + items.map((b) => {
      const s = slip(b), ov = late(b), hasPlan = C.isDate(b.planned);
      const a = hasPlan ? x(b.planned) : null, f = x(b.forecast);
      const sub = (pid == null ? esc((proj(b.pid) || {}).name || '') + ' · ' : '') + (milestones ? esc(b.phase || '') : esc(money(b.amount))) + ' · ' + esc(b.status);
      return `<div class="tl-row"><div class="tl-lab"><b>${esc(b.name)}</b><span>${sub}</span></div><div class="tl-tr"><i class="today" style="left:${todayX}%"></i>`
        + (s > 0 && hasPlan ? `<span class="seg" style="left:${a}%;width:${(f - a).toFixed(2)}%"></span>` : '')
        + (hasPlan ? `<i class="dot pl" style="left:${a}%" title="Planned ${esc(fmtDate(b.planned))}"></i>` : '')
        + `<i class="dot fc${s > 0 ? ' late' : ''}${ov ? ' over' : ''}" style="left:${f}%" title="Forecast ${esc(fmtDate(b.forecast))}"></i>`
        + (s > 0 || ov ? `<em style="left:${f}%">${ov ? 'overdue' : '+' + s + 'd'}</em>` : '') + '</div></div>';
    }).join('');
  }

  /* ---------- screens ---------- */

  function figs(st) {
    const fg = (bad, big, text) => `<div class="fg${bad ? ' bad' : ''}"><b>${esc(big)}</b><span>${esc(text)}</span></div>`;
    return '<div class="figs">'
      + fg(st.slipN, moneyShort(st.slipAmt), `billing slipped past plan (${st.slipN})`)
      + fg(st.ovN, moneyShort(st.ovAmt), 'billing overdue, not invoiced')
      + fg(false, moneyShort(st.next30), 'to bill in next 30 days')
      + fg(st.gap, moneyShort(st.gap), 'revenue below plan')
      + fg(st.msLate, String(st.msLate), `milestones late of ${st.msOpen} open`)
      + fg(st.actOver, String(st.actOver), `overdue actions of ${st.actOpen} open`)
      + fg(false, st.delDays + 'd', `total delay logged (${plural(st.delN, 'entry', 'entries')})`)
      + '</div>';
  }

  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
  const healthClass = (h) => (h === 'Red' ? 'p-bad' : h === 'Amber' ? 'p-amb' : 'p-ok');

  function portfolio() {
    if (!S.projects.length) {
      return '<div class="head"><div><h1>No projects yet</h1><p class="sub">Add your first project, or load the sample projects to look around.</p></div></div>'
        + '<p class="up"><button class="pri" id="addP">+ New project</button><button id="loadSample">Load sample projects</button></p>';
    }
    const st = stats(null);
    const shown = S.projects.filter((p) => inType(p.id));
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
      return `<tr class="click gp-${slug(p.ptype)}" data-go="p-${esc(p.id)}"><td data-l="Project"><a class="rowlink" href="#p-${esc(p.id)}"><b>${esc(p.name)}</b></a><br><span class="sub">${esc(p.customer)}${p.oracle ? ' · ' + esc(p.oracle) : ''}</span></td>`
        + `<td data-l="Type">${esc(p.ptype || '–')}</td><td data-l="Manager">${esc(p.dm)}</td><td data-l="Health">${pill(healthClass(p.health), p.health || 'Green')}</td>`
        + `<td class="n" data-l="Billing slipped">${s.slipAmt ? esc(money(s.slipAmt)) : '–'}</td><td class="n" data-l="Revenue gap">${s.gap ? esc(money(s.gap)) : '–'}</td>`
        + `<td class="n" data-l="Overdue actions">${s.actOver || '–'}</td><td class="n" data-l="High risks">${s.risk || '–'}</td>`
        + `<td class="n" data-l="Billed vs revenue">${(() => { const v = bvrFor(p.id); return v.variance == null ? '–' : `${pct(v.billPct)} / ${pct(v.revPct)} ${bvrPill(v)}`; })()}</td></tr>`;
    };
    // Grouped by project type, each group with its own colour.
    const groups = [...O.projectType, ''].map((t) => [t, shown.filter((p) => (O.projectType.includes(p.ptype) ? p.ptype : '') === t)]).filter(([, ps]) => ps.length);
    const rows = groups.map(([t, ps]) => `<tr class="grp g-${slug(t)}"><td colspan="9">${esc(t || 'No type')}<span>${plural(ps.length, 'project')}</span></td></tr>` + ps.map(rowFor).join('')).join('');
    return `<div class="head"><div><h1>${esc(title)}</h1><p class="sub">${ptype === 'All' ? 'Portfolio' : esc(ptype) + ' projects'}: ${plural(shown.length, 'project')} · as of ${esc(fmtDate(today))}</p></div><button class="pri" id="addP">+ New project</button></div>`
      + `<div class="tabs" role="tablist" aria-label="Project type">${tabs}</div>${figs(st)}`
      + bvrPanel(null)
      + `<section class="pnl"><div class="ph"><h2>Billing runway</h2>${legend}</div>${runway(null)}</section>`
      + `<section class="pnl"><h2>Projects</h2><div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Type</th><th>Manager</th><th>Health</th><th>Billing slipped</th><th>Revenue gap</th><th>Overdue actions</th><th>High risks</th><th>Billed / revenue</th></tr></thead><tbody>${rows || '<tr><td class="empty" colspan="9">No projects of this type.</td></tr>'}</tbody></table></div></section>`;
  }

  /* ---------- billing vs revenue ---------- */

  const bvrFor = (pid) => {
    const f = (x) => (pid == null ? inType(x.pid) : x.pid === pid);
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
  function bvrPanel(pid) {
    const v = bvrFor(pid);
    const bar = (label, p, detail) => `<div class="br"><span>${label}</span><div class="tr"><i style="width:${Math.min(100, p || 0).toFixed(1)}%"></i></div><span class="v"><b>${pct(p)}</b> · ${esc(detail)}</span></div>`;
    return `<section class="pnl bvr bvr-${v.level || 'none'}" id="s-bvr"><div class="ph"><h2>Billing vs revenue</h2>${bvrPill(v)}</div>`
      + `<div class="bars">${bar('Billing completed', v.billPct, `${money(v.billed)} of ${money(v.billTotal)} invoiced`)}${bar('Revenue recognized', v.revPct, `${money(v.recognized)} of ${money(v.revTotal)} planned`)}</div>`
      + `<p class="${v.level === 'bad' ? 'err' : 'sub'}" style="margin:8px 0 0">${esc(bvrText(v))} Variance is billing % minus revenue %; 5 points or more is amber, 10 or more is red.</p></section>`;
  }

  function finTemplateButton() { return '<button class="x" id="fintpl">Copy sheet headers</button>'; }

  /** Billing and revenue source panel, sample mode (SharePoint URL plus a picked copy of the file). */
  function srcPanelDemo(p) {
    const nb = S.billing.filter((b) => b.pid === p.id).length, nr = S.revenue.filter((r) => r.pid === p.id).length;
    const head = '<h2>Billing and revenue source</h2>';
    if (p.src && !p.srcEdit) {
      const url = C.safeUrl(p.src);
      const link = url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--blue);overflow-wrap:anywhere">${esc(url)}</a>` : `<span style="overflow-wrap:anywhere">${esc(p.src)}</span>`;
      return `<section class="pnl" id="s-fin">${head}<p style="margin:0 0 6px">Linked to ${link}</p>`
        + `<p class="sub" style="margin:0 0 12px">${p.srcRead ? `Last read ${esc(p.srcRead)} from ${esc(p.srcFile || 'the file')}` : 'Not read yet'} · ${nb} billing milestones · ${nr} revenue months. This path stays in use until you change it.</p>`
        + `<div class="up"><label class="upb">Refresh from file<input type="file" class="vh" id="fin" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls"></label><button data-srcedit="${esc(p.id)}">Change path</button><button class="x" data-unlink="${esc(p.id)}">Unlink</button>${finTemplateButton()}</div>`
        + '<p id="finmsg" class="sub" role="status"></p><p class="sub">In sample mode the tool can\'t open SharePoint directly, so Refresh asks you to pick the downloaded file.</p></section>';
    }
    return `<section class="pnl" id="s-fin">${head}<p class="sub" style="margin-top:0">Paste the SharePoint link to this project's billing and revenue workbook. It needs a sheet named Billing and a sheet named Revenue.</p>`
      + `<div class="up"><input id="srcpath" type="url" aria-label="SharePoint link to the workbook" placeholder="https://yourcompany.sharepoint.com/sites/…/Project financials.xlsx" value="${esc(p.src || '')}" style="flex:1 1 22em"><button class="pri" data-srcsave="${esc(p.id)}">Link file</button>${p.src ? `<button class="x" data-srccancel="${esc(p.id)}">Cancel</button>` : ''}</div><p id="srcmsg" class="sub" role="status"></p></section>`;
  }

  /** Billing and revenue source panel, workspace mode (a synced file inside the shared folder). */
  function srcPanelWS(p) {
    const head = '<h2>Billing and revenue source</h2>', err = srcErr[p.id];
    const nb = S.billing.filter((b) => b.pid === p.id).length, nr = S.revenue.filter((r) => r.pid === p.id).length;
    if (!p.srcRel && !p.srcLocal) {
      return `<section class="pnl" id="s-fin">${head}<p class="sub" style="margin-top:0">Choose this project's billing and revenue workbook from your synced SharePoint folder. It needs a sheet named Billing and a sheet named Revenue. The tool re-reads it whenever the file changes.</p>`
        + `<div class="up"><button class="pri" data-pickfin="${esc(p.id)}">Choose Excel file</button>${finTemplateButton()}</div><p id="finmsg" class="sub" role="status"></p></section>`;
    }
    return `<section class="pnl" id="s-fin">${head}<p style="margin:0 0 6px">Linked to <b style="overflow-wrap:anywhere">${esc(p.srcRel || p.srcFile)}</b>${p.srcRel ? ` in ${esc(wsName)}` : ' (outside the workspace folder, so each laptop chooses it once)'}</p>`
      + `<p class="sub" style="margin:0 0 12px">${p.srcRead ? `Last read ${esc(p.srcRead)}` : 'Not read yet'} · ${nb} billing milestones · ${nr} revenue months. Checked every 20 seconds while the tool is open. This file stays linked until you change it.</p>`
      + (err ? `<p class="sub err" role="alert">${esc(err)}</p>` : '')
      + `<div class="up"><button data-readfin="${esc(p.id)}">Read now</button><button data-pickfin="${esc(p.id)}">Change file</button><button class="x" data-unlink="${esc(p.id)}">Unlink</button>${finTemplateButton()}</div><p id="finmsg" class="sub" role="status"></p></section>`;
  }

  function project(p) {
    const st = stats(p.id);
    const field = (k, l, type) => `<div><label for="pf-${k}">${esc(l)}</label><input id="pf-${k}" data-e="projects" data-id="${esc(p.id)}" data-k="${k}" type="${type || 'text'}" value="${esc(p[k] == null ? '' : p[k])}"></div>`;
    const select = (k, l, opts, blankLabel) => `<div><label for="pf-${k}">${esc(l)}</label><select id="pf-${k}" data-e="projects" data-id="${esc(p.id)}" data-k="${k}">${(blankLabel ? [''] : []).concat(opts).map((o) => `<option value="${esc(o)}"${o === (p[k] || '') ? ' selected' : ''}>${o ? esc(o) : esc(blankLabel)}</option>`).join('')}</select></div>`;
    const jump = [['s-milestones', 'Milestones'], ['s-fin', 'Financials source'], ['s-billing', 'Billing'], ['s-revenue', 'Revenue'], ['s-actions', 'Action items'], ['s-risks', 'Risks'], ['s-delays', 'Delays'], ['s-contacts', 'Customer stakeholders'], ['s-details', 'Project details']]
      .map(([id, l]) => `<button class="lk" data-sc="${id}">${l}</button>`).join('');
    return `<div class="head"><div><h1>${esc(p.name)}</h1><p class="sub">${esc(p.customer)} · ${esc(p.dm)} · ${pill(healthClass(p.health), p.health || 'Green')}</p>`
      + `<p class="sub" style="margin-top:2px">${esc(p.ptype || 'No type')} · Oracle ${esc(p.oracle || '–')} · Dynamics ${esc(p.dyn || '–')} · Delivery funding ${p.funding ? esc(money(p.funding)) : '–'}</p></div>`
      + `<div class="up"><a href="#summary-${esc(p.id)}" class="back">Summary</a><a href="#search" class="back" data-ksearch="${esc(p.id)}">Search this project</a><a href="#portfolio" class="back">← Portfolio</a></div></div>` + figs(st)
      + `<div class="links">${jump}</div>`
      + `<section class="pnl" id="s-milestones"><div class="ph"><h2>Delivery milestones</h2>${legend}</div>${runway(p.id, true)}<div style="height:14px"></div>${editTable('milestones', p.id)}</section>`
      + (WS ? srcPanelWS(p) : srcPanelDemo(p))
      + `<section class="pnl"><div class="ph"><h2>Billing runway</h2>${legend}</div>${runway(p.id)}</section>`
      + `<section class="pnl" id="s-billing"><div class="ph"><h2>Billing milestones</h2>${linked(p) ? '' : `<div class="up"><label class="upb">Upload from Excel<input type="file" class="vh" id="xlb" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls,.csv"></label><button class="x" id="tplb">Copy column headers</button></div>`}</div><p id="xlbmsg" class="sub" role="status"></p>${editTable('billing', p.id)}</section>`
      + `<section class="pnl" id="s-revenue"><h2>Revenue by month</h2>${editTable('revenue', p.id)}</section>`
      + bvrPanel(p.id)
      + `<section class="pnl" id="s-actions"><div class="ph"><h2>Action items</h2><div class="up"><label class="upb">Upload from Excel<input type="file" class="vh" id="xl" data-pid="${esc(p.id)}" accept=".xlsx,.xlsm,.xls,.csv"></label><button class="x" id="tpl">Copy column headers</button>${exportBtn('actions', p.id)}</div></div><p id="xlmsg" class="sub" role="status"></p>${editTable('actions', p.id)}</section>`
      + `<section class="pnl" id="s-risks"><div class="ph"><h2>Risks</h2><div class="up">${exportBtn('risks', p.id)}</div></div>${editTable('risks', p.id)}</section>`
      + `<section class="pnl" id="s-delays"><div class="ph"><h2>Delay tracker</h2><div class="up">${exportBtn('delays', p.id)}</div></div><p class="sub" style="margin-top:0">Moving an open milestone or billing forecast date later adds an entry here automatically. To add one yourself, select + Add delay: it is logged today, you enter the original forecast, and the delay is worked out from the current forecast. Use Reset forecast when the date moves again. Every change is kept in the entry’s history.</p>${delayTable(p.id)}</section>`
      + `<section class="pnl" id="s-contacts"><div class="ph"><h2>Customer stakeholders</h2><div class="up">${exportBtn('contacts', p.id)}</div></div><p class="sub" style="margin-top:0">People on the customer side. Type a time zone such as America/Toronto or Asia/Kolkata to see their local time.</p>${tzList()}${editTable('contacts', p.id)}</section>`
      + `<section class="pnl" id="s-details"><h2>Project details</h2><div class="grid2">${field('name', 'Project name')}${field('customer', 'Customer')}${field('dm', 'Delivery manager')}${field('dmEmail', 'Delivery manager email', 'email')}`
      + `${select('health', 'Health', O.health)}${select('ptype', 'Project type', O.projectType, 'Choose…')}${field('oracle', 'Oracle project number')}${field('dyn', 'Dynamics ID')}`
      + `${field('value', 'Contract value', 'number')}${field('funding', 'Delivery funding', 'number')}${field('start', 'Start', 'date')}${field('end', 'End', 'date')}${field('stake', 'Stakeholder emails (digest)')}</div>`
      + `<p><button class="x" data-delp="${esc(p.id)}">Delete project</button></p></section>`;
  }

  function delaysView() {
    const D = S.delays.filter((d) => proj(d.pid));
    const total = D.reduce((s, d) => s + C.delayDays(d), 0);
    const by = Object.create(null);
    for (const d of D) {
      const r = d.reason || 'Not set';
      by[r] = by[r] || { n: 0, days: 0, val: 0 };
      by[r].n++; by[r].days += C.delayDays(d); by[r].val += +d.impact || 0;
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
        + `<td class="n" data-l="Value at risk">${d.impact ? esc(money(d.impact)) : '–'}</td><td data-l="Recovery action">${esc(d.recovery) || '–'}</td></tr>`;
    }).join('');
    const value = D.reduce((s, d) => s + (+d.impact || 0), 0);
    return `<div class="head"><div><h1>${esc(title)}</h1><p class="sub">${plural(D.length, 'delay entry', 'delay entries')} across ${plural(new Set(D.map((d) => d.pid)).size, 'project')} · ${esc(money(value))} value at risk</p></div><div class="up">${exportBtn('delays', 'all')}</div></div>`
      + `<section class="pnl"><h2>Days of delay by root cause</h2><div class="bars">${bars || '<p class="empty">Nothing yet.</p>'}</div></section>`
      + `<section class="pnl"><h2>Delay log</h2><div class="scroll"><table class="stack"><thead><tr><th>Logged</th><th>Project</th><th>Area</th><th>What slipped</th><th>Delay</th><th>Root cause</th><th>Value at risk</th><th>Recovery action</th></tr></thead><tbody>${log || '<tr><td class="empty" colspan="8">Nothing yet.</td></tr>'}</tbody></table></div><p class="sub">Open a project to edit its delay entries.</p></section>`;
  }

  /**
   * Reminder preview. Mirrors the Power Automate flow: daily emails for actions, billing and milestones,
   * and a Monday digest per project for billing and revenue slip.
   */
  function remindersView() {
    const daily = [];
    let missing = 0;
    const who = (email, name) => {
      if (String(email || '').includes('@')) return String(email).trim();
      missing++;
      return (name || 'owner') + ' (no email)';
    };
    const ccList = (to, ...parts) => {
      const seen = new Set([String(to || '').toLowerCase()]);
      return parts.join(';').split(/[;,]/).map((x) => x.trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).join('; ');
    };
    const add = (kind, cls, to, cc, subject) => daily.push({ kind, cls, to, cc: ccList(to, cc || ''), subject });
    for (const a of S.actions.filter(C.isOpenAction)) {
      const p = proj(a.pid); if (!p) continue;
      const d = daysBetween(today, a.due), r = C.actionReminder(d);
      if (!r) continue;
      add(r === 'overdue' ? 'Overdue action' : 'Action due', r === 'overdue' ? 'p-bad' : 'p-amb', who(a.ownerEmail || p.dmEmail, a.owner || p.dm),
        a.side === 'Customer' ? p.dmEmail : '', `${r === 'overdue' ? 'Overdue ' + -d + 'd' : d ? 'Due in ' + d + ' days' : 'Due today'}: ${a.title} (${p.name})`);
    }
    for (const b of S.billing.filter(C.isOpenBilling)) {
      const p = proj(b.pid); if (!p) continue;
      const d = daysBetween(today, b.forecast), r = C.dueReminder(d);
      if (r === 'due') add('Billing due', 'p-amb', who(b.ownerEmail || p.dmEmail, b.owner || p.dm), p.dmEmail, `Billing in ${d} days: ${b.name} (${p.name}) ${money(b.amount)}`);
      if (r === 'overdue') add('Billing overdue', 'p-bad', who(b.ownerEmail || p.dmEmail, b.owner || p.dm), C.recipients(p.dmEmail, p.stake), `OVERDUE billing: ${b.name} (${p.name}) ${money(b.amount)}`);
    }
    for (const m of S.milestones.filter(C.isOpenMilestone)) {
      const p = proj(m.pid); if (!p) continue;
      const d = daysBetween(today, m.forecast), r = C.dueReminder(d);
      if (r === 'due') add('Milestone due', 'p-amb', who(m.ownerEmail || p.dmEmail, m.owner || p.dm), '', `Milestone in ${d} days: ${m.name} (${p.name})`);
      if (r === 'overdue') add('Milestone overdue', 'p-bad', who(m.ownerEmail || p.dmEmail, m.owner || p.dm), p.stake, `OVERDUE milestone: ${m.name} (${p.name})`);
    }
    const digests = S.projects.map((p) => {
      const lines = [];
      for (const b of S.billing.filter((x) => x.pid === p.id && billSlip(x) > 0)) lines.push(`Billing slip: ${b.name} moved ${billSlip(b)} days (${money(b.amount)})`);
      for (const r of S.revenue.filter((x) => x.pid === p.id && x.status !== 'Recognized' && C.revenueGap(x) > 0)) lines.push(`Revenue slip: ${r.period} down ${money(C.revenueGap(r))}`);
      return lines.length ? { p, lines, to: who(p.dmEmail, p.dm) } : null;
    }).filter(Boolean);
    const queue = daily.map((r) => `<div class="rem">${pill(r.cls, r.kind)}<div><b>${esc(r.subject)}</b><div class="to">To ${esc(r.to)}${r.cc ? ' · CC ' + esc(r.cc) : ''}</div></div></div>`).join('');
    const digestHtml = digests.map((g) => `<div class="rem">${pill('p-bad', 'Slip digest')}<div><b>${esc(g.p.name)}: ${g.lines.length} item${g.lines.length > 1 ? 's' : ''} below plan</b><div class="to">To ${esc(g.to)}${ccList(g.to, g.p.stake || '') ? ' · CC ' + esc(ccList(g.to, g.p.stake || '')) : ''}</div><div class="to">${g.lines.map(esc).join('<br>')}</div></div></div>`).join('');
    const rule = (a, b, c) => `<tr><td data-l="Reminder">${a}</td><td data-l="When">${b}</td><td data-l="Who">${c}</td></tr>`;
    return `<div class="head"><div><h1>${daily.length} reminder${daily.length === 1 ? '' : 's'} due today</h1><p class="sub">A preview of the emails the Power Automate reminder flow sends, using the rules below.</p></div></div>`
      + (missing ? `<p class="sub err" role="alert">${missing} recipient${missing > 1 ? 's have' : ' has'} no email address, so ${missing > 1 ? 'those emails' : 'that email'} won't be sent. Add owner emails on the project pages.</p>` : '')
      + `<section class="pnl"><h2>Today's emails</h2>${queue || '<p class="empty">Nothing due today.</p>'}</section>`
      + `<section class="pnl"><h2>Monday slip digest</h2><p class="sub" style="margin-top:0">Sent each Monday to the delivery manager, with stakeholders in CC.</p>${digestHtml || '<p class="empty">No billing or revenue slip.</p>'}</section>`
      + '<section class="pnl"><h2>Rules</h2><div class="scroll"><table class="stack"><thead><tr><th>Reminder</th><th>When</th><th>Who</th></tr></thead><tbody>'
      + rule('Action due', '2 days before and on the due date', 'Owner email; manager in CC for customer-owned actions')
      + rule('Action overdue', 'Every 3 days while overdue', 'Owner email; manager in CC for customer-owned actions')
      + rule('Billing due', '7 and 2 days before the forecast date', 'Billing owner email, manager in CC')
      + rule('Billing overdue', 'Every 3 days past the forecast date, until invoiced', 'Billing owner email, manager and stakeholders in CC')
      + rule('Milestone due', '7 and 2 days before the forecast date', 'Milestone owner email (or the manager)')
      + rule('Milestone overdue', 'Every 3 days past the forecast date', 'Milestone owner email, stakeholders in CC')
      + rule('Slip digest', 'Mondays, for any billing slip or revenue below plan', 'Manager, stakeholders in CC')
      + `</tbody></table></div>${WS ? '' : '<p><button id="reset">Reset sample data</button></p>'}</section>`;
  }

  /* ---------- rendering, keeping keyboard focus ---------- */

  function focusKey(el) {
    if (!el || el === document.body || !el.closest) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const d = el.dataset || {};
    if (d.e && d.id && d.k) return `[data-e="${CSS.escape(d.e)}"][data-id="${CSS.escape(d.id)}"][data-k="${CSS.escape(d.k)}"]`;
    for (const a of ['del', 'add', 'go', 'sc', 'pt', 'pickfin', 'readfin', 'unlink', 'srcedit', 'hist', 'rsopen']) {
      if (d[a] != null) return `[data-${a}="${CSS.escape(d[a])}"]` + (d.id ? `[data-id="${CSS.escape(d.id)}"]` : '');
    }
    return null;
  }

  /* ---------- summary for email or print ---------- */

  const sumOpt = { pid: 'all', billing: true, revenue: true, actions: true, delays: true, openOnly: true };
  /** Email-friendly HTML (inline styles only) for the chosen projects and sections. */
  function summaryHtml() {
    const ps = sumOpt.pid === 'all' ? S.projects.filter((p) => inType(p.id)) : [proj(sumOpt.pid)].filter(Boolean);
    const th = 'style="text-align:left;border-bottom:1px solid #999;padding:4px 8px;font-size:13px"';
    const td = 'style="border-bottom:1px solid #ddd;padding:4px 8px;font-size:13px;vertical-align:top"';
    const tdr = 'style="border-bottom:1px solid #ddd;padding:4px 8px;font-size:13px;text-align:right;white-space:nowrap"';
    const red = (x) => `<span style="color:#b00c4c;font-weight:600">${x}</span>`;
    const table = (heads, rows, right) => rows.length
      ? `<table style="border-collapse:collapse;margin:4px 0 12px;font-family:Segoe UI,Arial,sans-serif">`
        + `<tr>${heads.map((h, i) => `<th ${th}>${esc(h)}</th>`).join('')}</tr>`
        + rows.map((r) => `<tr>${r.map((c, i) => `<td ${(right || []).includes(i) ? tdr : td}>${c}</td>`).join('')}</tr>`).join('') + '</table>'
      : '<p style="margin:2px 0 12px;font-size:13px;color:#555">None.</p>';
    const h3 = (t) => `<h3 style="margin:12px 0 4px;font-size:15px">${esc(t)}</h3>`;
    const d = (x) => esc(C.isDate(x) ? fmtDate(x) : x || '–');
    let out = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#111"><h2 style="margin:0 0 4px;font-size:18px">Delivery summary${ps.length === 1 ? ': ' + esc(ps[0].name) : ''}</h2>`
      + `<p style="margin:0 0 10px;font-size:13px;color:#555">As of ${esc(fmtDate(today))}${me ? ' · prepared by ' + esc(me.name) : ''}</p>`;
    for (const p of ps) {
      const pid = p.id;
      out += ps.length > 1 ? `<h2 style="margin:16px 0 2px;font-size:16px;border-top:2px solid #0b1f4b;padding-top:8px">${esc(p.name)}</h2><p style="margin:0 0 6px;font-size:13px;color:#555">${esc(p.customer || '')} · ${esc(p.dm || '')} · Health ${esc(p.health || 'Green')}</p>` : '';
      if (sumOpt.billing || sumOpt.revenue) {
        const v = bvrFor(pid);
        if (v.variance != null) out += `<p style="margin:6px 0;font-size:13px"><b>Billing vs revenue:</b> billing ${pct(v.billPct)} complete, revenue ${pct(v.revPct)} recognized. ${v.level === 'bad' ? red(esc(bvrText(v))) : esc(bvrText(v))}</p>`;
      }
      if (sumOpt.billing) {
        const B = S.billing.filter((b) => b.pid === pid && (!sumOpt.openOnly || C.isOpenBilling(b)));
        const all = S.billing.filter((b) => b.pid === pid), sum = (xs) => xs.reduce((a, b) => a + (+b.amount || 0), 0);
        out += h3(`Billing (${money(sum(all.filter((b) => !C.isOpenBilling(b))))} invoiced of ${money(sum(all))})`)
          + table(['Milestone', 'Amount', 'Planned', 'Forecast', 'Status', 'Slip'], B.map((b) => [esc(b.name), esc(money(b.amount)), d(b.planned), d(b.forecast), esc(b.status),
            billLate(b) ? red(`Overdue ${daysBetween(b.forecast, today)}d`) : billSlip(b) > 0 ? red(`+${billSlip(b)} days`) : C.isOpenBilling(b) ? 'On plan' : 'Done']), [1]);
      }
      if (sumOpt.revenue) {
        const R = S.revenue.filter((r) => r.pid === pid).sort((a, b) => String(a.period).localeCompare(String(b.period)));
        const gap = R.reduce((a, r) => a + C.revenueGap(r), 0);
        out += h3(`Revenue by month${gap ? ` (${money(gap)} below plan)` : ''}`)
          + table(['Month', 'Planned', 'Forecast', 'Actual', 'Status', 'Gap'], R.map((r) => [esc(r.period), esc(money(r.planned)), esc(money(r.forecast)), r.actual === '' || r.actual == null ? '–' : esc(money(r.actual)), esc(r.status),
            C.revenueGap(r) > 0 ? red('−' + esc(money(C.revenueGap(r)))) : 'None']), [1, 2, 3, 5]);
      }
      if (sumOpt.actions) {
        const A = S.actions.filter((a) => a.pid === pid && (!sumOpt.openOnly || C.isOpenAction(a)))
          .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
        out += h3(`Action items${sumOpt.openOnly ? ' (open)' : ''}: ${A.length}`)
          + table(['Action', 'Owner', 'Due', 'Status', 'Severity'], A.map((a) => [esc(a.title), esc(a.owner || '–'), actLate(a) ? red(d(a.due) + ` (${daysBetween(a.due, today)}d late)`) : d(a.due), esc(a.status), esc(a.severity || '')]));
      }
      if (sumOpt.delays) {
        const D = S.delays.filter((x) => x.pid === pid);
        out += h3(`Delay tracker: ${plural(D.length, 'entry', 'entries')}`)
          + table(['What slipped', 'Original', 'Current', 'Delay', 'Root cause', 'Recovery action'], D.map((x) => [esc(x.item || '–'), d(x.from), d(x.to),
            C.isDate(x.from) && C.isDate(x.to) ? red(daysBetween(x.from, x.to) + ' days') : '–', esc(x.reason || ''), esc(x.recovery || '')]));
      }
    }
    return out + '</div>';
  }

  function summaryView() {
    const chk = (k, l) => `<label class="chk"><input type="checkbox" data-sum="${k}"${sumOpt[k] ? ' checked' : ''}> ${l}</label>`;
    const projOpts = `<option value="all">All ${ptype === 'All' ? '' : esc(ptype) + ' '}projects</option>` + S.projects.map((p) => `<option value="${esc(p.id)}"${String(sumOpt.pid) === String(p.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    return `<div class="head noprint"><div><h1>Summary</h1><p class="sub">Pick the project and sections, then copy it into an email or print it.</p></div><div class="up"><button class="pri" id="sum-copy">Copy for email</button><button id="sum-print">Print</button></div></div>`
      + `<section class="pnl noprint"><div class="up auditf"><label>Project <select id="sum-pid">${projOpts}</select></label>`
      + `${chk('billing', 'Billing')}${chk('revenue', 'Revenue')}${chk('actions', 'Action item register')}${chk('delays', 'Delay tracker')}${chk('openOnly', 'Open items only')}</div></section>`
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
  const summaryLabel = () => ['billing', 'revenue', 'actions', 'delays'].filter((k) => sumOpt[k]).join(', ') + ' for ' + (sumOpt.pid === 'all' ? 'all projects' : (proj(sumOpt.pid) || {}).name);

  /* ---------- search ---------- */

  const srch = { mode: 'actions', q: '', owner: '', pid: '', status: 'open', kq: '', kpid: '' };
  const lc = (x) => String(x == null ? '' : x).toLowerCase();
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
      && (!srch.owner || lc(a.owner).trim() === srch.owner)
      && (srch.status === 'all' || (srch.status === 'open' ? C.isOpenAction(a) : srch.status === 'late' ? actLate(a) : a.status === srch.status))
      && (!q || lc([a.title, a.owner, a.ownerEmail, a.type, a.severity, a.status, (proj(a.pid) || {}).name].join(' ')).includes(q)))
      .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
  }
  const SEARCH_AREAS = [
    ['projects', 'Project details', (r) => [r.name, r.customer, r.dm, r.dmEmail, r.oracle, r.dyn, r.ptype, r.stake], (r) => r.name, 's-details'],
    ['milestones', 'Milestones', (r) => [r.phase, r.name, r.status, r.owner, r.ownerEmail], (r) => r.name, 's-milestones'],
    ['billing', 'Billing', (r) => [r.name, r.status, r.owner, r.ownerEmail, r.amount], (r) => r.name, 's-billing'],
    ['revenue', 'Revenue', (r) => [r.period, r.status], (r) => r.period, 's-revenue'],
    ['actions', 'Action items', (r) => [r.title, r.type, r.severity, r.owner, r.ownerEmail, r.status], (r) => r.title, 's-actions'],
    ['risks', 'Risks', (r) => [r.title, r.area, r.mitigation, r.owner, r.status], (r) => r.title, 's-risks'],
    ['delays', 'Delays', (r) => [r.item, r.kind, r.reason, r.detail, r.owner, r.recovery].concat(historyOf(r).map((h) => h.note)), (r) => r.item, 's-delays'],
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
  function searchView() {
    const tab = (m, l) => `<button role="tab" aria-selected="${srch.mode === m}" class="tab${srch.mode === m ? ' on' : ''}" data-smode="${m}">${l}</button>`;
    const projOpt = (cur) => `<option value="">All projects</option>` + S.projects.map((p) => `<option value="${esc(p.id)}"${String(cur) === String(p.id) ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    let body;
    if (srch.mode === 'actions') {
      const owners = [...new Set(S.actions.map((a) => lc(a.owner).trim()).filter(Boolean))].sort();
      const ownerName = (o) => (S.actions.find((a) => lc(a.owner).trim() === o) || {}).owner || o;
      const st = [['open', 'Open and in progress'], ['late', 'Overdue'], ['all', 'All']].concat(O.actionStatus.map((x) => [x, x]));
      const rows = actionResults(), q = lc(srch.q).trim();
      const tr = rows.map((a) => `<tr><td data-l="Project"><a href="#p-${esc(a.pid)}">${esc(proj(a.pid).name)}</a></td><td data-l="Action">${hl(a.title, q)}</td><td data-l="Owner">${hl(a.owner || '–', q)}</td>`
        + `<td data-l="Due">${esc(C.isDate(a.due) ? fmtDate(a.due) : '–')} ${actLate(a) ? pill('p-bad', daysBetween(a.due, today) + 'd late') : ''}</td><td data-l="Status">${esc(a.status)}</td><td data-l="Severity">${esc(a.severity || '')}</td><td data-l="Side">${esc(a.side || '')}</td></tr>`).join('')
        || '<tr><td class="empty" colspan="7">No action items match.</td></tr>';
      body = `<section class="pnl"><div class="up auditf"><label>Owner <select id="s-owner"><option value="">Everyone</option>${owners.map((o) => `<option value="${esc(o)}"${o === srch.owner ? ' selected' : ''}>${esc(ownerName(o))}</option>`).join('')}</select></label>`
        + `<label>Project <select id="s-pid">${projOpt(srch.pid)}</select></label><label>Status <select id="s-status">${st.map(([v, l]) => `<option value="${esc(v)}"${v === srch.status ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`
        + `<label style="flex:1 1 14em">Keyword <input id="s-q" type="search" value="${esc(srch.q)}" placeholder="Words in the action, owner, type…"></label></div>`
        + `<div class="ph"><p class="sub">${plural(rows.length, 'action item')}</p><button class="x" id="s-export">Export to Excel</button></div>`
        + `<div class="scroll"><table class="stack"><thead><tr><th>Project</th><th>Action</th><th>Owner</th><th>Due</th><th>Status</th><th>Severity</th><th>Side</th></tr></thead><tbody>${tr}</tbody></table></div></section>`;
    } else {
      const res = keywordResults(), q = lc(srch.kq).trim();
      let list = '<p class="sub">Type at least 2 characters.</p>';
      if (res) {
        const groups = SEARCH_AREAS.map(([coll, label]) => [label, res.filter((r) => r.coll === coll)]).filter(([, xs]) => xs.length);
        list = `<p class="sub">${plural(res.length, 'match', 'matches')}</p>` + (groups.map(([label, xs]) => `<h2>${esc(label)} <span class="sub">(${xs.length})</span></h2><ul class="hits">`
          + xs.map((r) => `<li><a href="#p-${esc(r.pid)}" data-goto-sec="${esc(r.sec)}"><b>${esc(r.title)}</b></a> <span class="sub">· ${esc(proj(r.pid).name)}</span><div>${hl(r.hit, q)}</div></li>`).join('') + '</ul>').join('') || '<p class="sub">Nothing found.</p>');
      }
      body = `<section class="pnl"><div class="up auditf"><label style="flex:1 1 18em">Search for <input id="s-kq" type="search" value="${esc(srch.kq)}" placeholder="Any word: a name, an email, a milestone, a root cause…"></label>`
        + `<label>In <select id="s-kpid">${projOpt(srch.kpid)}</select></label></div>${list}</section>`;
    }
    return `<div class="head"><div><h1>Search</h1><p class="sub">Find action items across projects or by owner, or search every part of one project or all of them.</p></div></div>`
      + `<div class="tabs" role="tablist" aria-label="Search type">${tab('actions', 'Action items')}${tab('keyword', 'Keyword search')}</div>${body}`;
  }

  function loginView() {
    const first = !(S.users || []).length;
    const reg = first || authMode === 'register';
    const where = WS ? `the <b>${esc(wsName)}</b> workspace` : 'sample mode (this browser only)';
    const msg = authMsg ? `<p class="sub err" role="alert">${esc(authMsg)}</p>` : '';
    const f = (id, l, type, extra) => `<div><label for="${id}">${l}</label><input id="${id}" type="${type}" ${extra || ''} required></div>`;
    const body = reg
      ? `<h1>${first ? 'Create the first account' : 'Create your account'}</h1><p class="sub">Sign-in for ${where}. ${first ? 'No one has an account here yet.' : ''}</p>`
        + `<form id="authform" data-mode="register" class="auth">${f('au-name', 'Your name', 'text', 'autocomplete="name"')}${f('au-email', 'Work email', 'email', 'autocomplete="email"')}`
        + `${f('au-pin', 'PIN or password (at least 4 characters)', 'password', 'autocomplete="new-password" minlength="4"')}${f('au-pin2', 'Repeat it', 'password', 'autocomplete="new-password" minlength="4"')}`
        + `${msg}<p class="up"><button class="pri" type="submit">Create account and sign in</button>${first ? '' : '<button type="button" id="au-tosignin">I already have an account</button>'}</p></form>`
      : `<h1>Sign in</h1><p class="sub">Sign in to ${where}.</p>`
        + `<form id="authform" data-mode="signin" class="auth">${f('au-email', 'Work email', 'email', 'autocomplete="username"')}${f('au-pin', 'PIN or password', 'password', 'autocomplete="current-password"')}`
        + `${msg}<p class="up"><button class="pri" type="submit">Sign in</button><button type="button" id="au-toreg">New here? Create your account</button></p></form>`;
    return `<section class="pnl authbox">${body}<p class="sub">Sign-in records who makes each change in the audit log. Who can open the tool at all is controlled by the SharePoint folder's permissions.</p></section>`;
  }

  function auditView() {
    const all = auditCache || [];
    const f = auditFilter, q = f.text.trim().toLowerCase();
    const rows = all.filter((e) => (!f.user || e.user === f.user) && (!f.action || e.action === f.action)
      && (!q || (e.name + ' ' + e.user + ' ' + e.action + ' ' + e.project + ' ' + e.detail).toLowerCase().includes(q)));
    const users = [...new Set(all.map((e) => e.user).filter(Boolean))].sort();
    const actions = [...new Set(all.map((e) => e.action))].sort();
    const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
    const when = (iso) => { const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); };
    const shown = rows.slice(0, 500);
    const table = shown.map((e) => `<tr><td data-l="When">${esc(when(e.at))}</td><td data-l="Who">${esc(e.name || e.user || '–')}<div class="sub">${esc(e.user)}</div></td>`
      + `<td data-l="Action">${pill(/fail|removed|deleted/i.test(e.action) ? 'p-bad' : /sign/i.test(e.action) ? 'p-ok' : 'p-amb', e.action)}</td><td data-l="Project">${esc(e.project || '–')}</td><td data-l="Detail">${esc(e.detail)}</td></tr>`).join('')
      || `<tr><td class="empty" colspan="5">${auditCache ? 'No entries match.' : 'Loading…'}</td></tr>`;
    const lastIn = (email) => { const e = all.find((x) => x.user === email && x.action === 'Signed in'); return e ? when(e.at) : '–'; };
    const admins = (S.users || []).filter((u) => u.admin).length;
    const userRows = (S.users || []).map((u) => `<tr><td data-l="Name">${esc(u.name)}</td><td data-l="Email">${esc(u.email)}</td><td data-l="Role">${u.admin ? pill('p-ok', 'Admin') : pill('p-mut', 'Member')}</td><td data-l="Account created">${esc(u.created ? fmtDate(u.created.slice(0, 10)) : '–')}</td><td data-l="Last sign-in">${esc(lastIn(u.email))}</td>`
      + `<td data-l=""><div class="up">${u.admin && admins < 2 ? '<span class="sub">Only admin</span>' : `<button class="x" data-role="${esc(u.email)}">${u.admin ? 'Remove admin' : 'Make admin'}</button>`}`
      + `${me && u.email === me.email ? '<span class="sub">You</span>' : `<button class="x" data-rmuser="${esc(u.email)}">Remove</button>`}</div></td></tr>`).join('');
    return `<div class="head"><div><h1>Audit log</h1><p class="sub">Every sign-in and change, newest first${WS ? `, from the audit folder in ${esc(wsName)}` : ', kept in this browser (sample mode)'}.</p></div><div class="up"><button id="au-refresh">Refresh</button><button id="au-csv">Download CSV</button></div></div>`
      + `<section class="pnl"><div class="up auditf"><label>User <select id="af-user"><option value="">Everyone</option>${users.map((u) => opt(u, u, f.user)).join('')}</select></label>`
      + `<label>Action <select id="af-action"><option value="">All actions</option>${actions.map((a) => opt(a, a, f.action)).join('')}</select></label>`
      + `<label style="flex:1 1 16em">Search <input id="af-text" type="search" value="${esc(f.text)}" placeholder="Project, field, value…"></label></div>`
      + `<p class="sub">${rows.length > shown.length ? `Showing the newest 500 of ${rows.length} entries. Download CSV for all of them.` : plural(rows.length, 'entry', 'entries')}</p>`
      + `<div class="scroll"><table class="stack"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Project</th><th>Detail</th></tr></thead><tbody>${table}</tbody></table></div></section>`
      + `<section class="pnl"><h2>People with an account</h2><p class="sub" style="margin-top:0">Only admins see this page. Removing an account signs that person out; they can create a new one, for example to reset a forgotten PIN. There is always at least one admin.</p>`
      + `<div class="scroll"><table class="stack"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Account created</th><th>Last sign-in</th><th><span class="vh">Actions</span></th></tr></thead><tbody>${userRows}</tbody></table></div></section>`;
  }

  function render() {
    hdr();
    if (!signedIn()) { nav.innerHTML = ''; app.innerHTML = loginView(); return; }
    let h = location.hash.slice(1) || 'portfolio';
    const p = h.startsWith('p-') ? proj(h.slice(2)) : null;
    if (h.startsWith('summary-')) {
      sumOpt.pid = Number(h.slice(8)) || 'all'; h = 'summary';
      history.replaceState(null, '', '#summary'); // so changing the project on the page sticks
    }
    if (h === 'audit' && !isAdmin()) h = 'portfolio'; // the audit log is for admins only
    if (!p && !['reminders', 'delays', 'audit', 'summary', 'search'].includes(h)) h = 'portfolio'; // unknown or deleted project: show the portfolio
    const navLink = (id, l) => `<a href="#${id}" class="${h === id ? 'on' : ''}"${h === id ? ' aria-current="page"' : ''}>${l}</a>`;
    const health = { Green: 'var(--s-green)', Amber: 'var(--s-orange)', Red: 'var(--s-red)' };
    nav.innerHTML = '<div class="navh">Views</div>' + navLink('portfolio', 'Portfolio') + navLink('delays', 'Delays') + navLink('reminders', 'Reminders') + navLink('search', 'Search') + navLink('summary', 'Summary') + (isAdmin() ? navLink('audit', 'Audit log') : '')
      + `<div class="navh">Projects</div>`
      + S.projects.map((x) => `<a href="#p-${esc(x.id)}" class="pj${p && p.id === x.id ? ' on' : ''}"${p && p.id === x.id ? ' aria-current="page"' : ''}><i class="hd" style="background:${health[x.health] || health.Green}"></i>${esc(x.name)}</a>`).join('')
      + `<select id="jump" aria-label="Open project"><option value="">Open project…</option>${S.projects.map((x) => `<option value="${esc(x.id)}"${p && p.id === x.id ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
    if (h === 'audit') { if (!auditCache) refreshAudit(); app.innerHTML = auditView(); }
    else if (h === 'summary') app.innerHTML = summaryView();
    else if (h === 'search') app.innerHTML = searchView();
    else if (h === 'reminders') app.innerHTML = remindersView();
    else if (h === 'delays') app.innerHTML = delaysView();
    else if (p) app.innerHTML = project(p);
    else app.innerHTML = portfolio();
  }

  function rerender() {
    const y = window.scrollY;
    const key = focusKey(document.activeElement);
    render();
    window.scrollTo(0, y);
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
      impact: +r.amount || 0, owner: r.owner || '', recovery: '', prevStatus: r.status }, 'Logged automatically', `${kind} forecast moved later`);
    if (kind === 'Milestone' && r.status !== 'Complete') r.status = 'Delayed';
    return `Logged a ${daysBetween(oldVal, newVal)}-day delay for “${r.name}” in the delay tracker.`;
  }

  function onFieldChange(el) {
    const coll = el.dataset.e, k = el.dataset.k;
    const r = (S[coll] || []).find((x) => x.id === Number(el.dataset.id));
    if (!r) return;
    const old = r[k];
    r[k] = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
    if (String(old == null ? '' : old) !== String(r[k])) {
      const col = (SCHEMA[coll] || []).find((c) => c.k === k);
      const lab = document.querySelector(`label[for="${el.id}"]`);
      const field = col ? col.l : lab ? lab.textContent : el.getAttribute('aria-label') || k;
      if (coll === 'delays') historyOf(r).push({ at: stamp(), what: field + ' changed', from: old == null ? '' : old, to: r[k], by: byName() });
      audit('Changed', `${coll === 'projects' ? 'Project details' : ADD_LABEL[coll] + ' “' + rowLabel(coll, r) + '”'}: ${field} ${auditVal(old)} → ${auditVal(r[k])}`, coll === 'projects' ? r.id : r.pid);
    }
    if (k === 'forecast' && (coll === 'milestones' || coll === 'billing')) {
      const msg = logForecastMove(coll === 'billing' ? 'Billing' : 'Milestone', r, old, r[k]);
      if (msg) pendingToast = msg;
    }
    save();
    queueRender();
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
  async function readWorkbook(file) {
    await loadSheetJS();
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const props = (wb.Workbook && wb.Workbook.WBProps) || {};
    const opts = { date1904: !!props.date1904, SSF: window.XLSX.SSF };
    const rows = (name) => window.XLSX.utils.sheet_to_json(wb.Sheets[name], { raw: true, defval: '' });
    return { wb, opts, rows };
  }

  /** Read a project's financials workbook and apply it in one step. Throws on any problem, changing nothing. */
  async function importFin(file, pid) {
    const p = proj(pid);
    if (!p) throw new Error('That project no longer exists');
    const { wb, opts, rows } = await readWorkbook(file);
    const billingName = wb.SheetNames.find((n) => /bill/i.test(n));
    const revenueName = wb.SheetNames.find((n) => /rev/i.test(n));
    if (!billingName && !revenueName) throw new Error('No sheet named Billing or Revenue. Sheets found: ' + wb.SheetNames.join(', '));
    const parsed = C.parseFinancials(
      { billing: billingName ? rows(billingName) : null, revenue: revenueName ? rows(revenueName) : null },
      Object.assign({ defaultOwner: p.dm || '', defaultOwnerEmail: p.dmEmail || '' }, opts),
    );
    // Everything parsed: now commit in one go.
    const notes = [];
    let delays = [];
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
    return `Read ${notes.join(' and ')} from ${file.name}.` + (delays.length ? ` Logged ${delays.length} new billing delay${delays.length > 1 ? 's' : ''}.` : '');
  }

  /**
   * One-off upload of billing milestones into a project that has no linked workbook. Uses the sheet named
   * Billing if there is one, else the first sheet. Matching names are updated and forecast moves are logged
   * as delays; new names are added; rows not in the sheet are kept.
   */
  async function importBilling(file, pid) {
    const msg = document.getElementById('xlbmsg');
    if (msg) msg.textContent = 'Reading ' + file.name + '…';
    try {
      const p = proj(pid);
      if (!p) throw new Error('That project no longer exists');
      if (linked(p)) throw new Error('Billing for this project comes from its linked workbook. Edit that file instead');
      const { wb, opts, rows } = await readWorkbook(file);
      const sheet = wb.SheetNames.find((n) => /bill/i.test(n)) || wb.SheetNames[0];
      const data = rows(sheet);
      if (!data.length) throw new Error(`The sheet “${sheet}” has no rows under a header row`);
      const parsed = C.parseFinancials({ billing: data, revenue: null },
        Object.assign({ defaultOwner: p.dm || '', defaultOwnerEmail: p.dmEmail || '' }, opts));
      const cols = parsed.billingColumns;
      if (!parsed.billing.length) throw new Error('No rows with a milestone name were found');
      const old = S.billing.filter((b) => b.pid === pid);
      const delays = C.billingDelays(old, parsed.billing, { file: file.name });
      let added = 0, updated = 0;
      for (const { prev, row } of C.mergeBilling(old, parsed.billing, cols.fields)) {
        if (prev) { Object.assign(prev, row); updated++; }
        else { S.billing.push(Object.assign({ id: nextId(), pid }, row)); added++; }
      }
      for (const d of delays) addDelay(pid, d, 'Logged automatically', 'Forecast moved in ' + file.name);
      save();
      audit('Uploaded billing', `${file.name}: ${added} added, ${updated} updated`, pid);
      pendingToast = `Billing from ${file.name}: ${added} added, ${updated} updated`
        + (delays.length ? `, ${delays.length} forecast move${delays.length > 1 ? 's' : ''} logged in the delay tracker` : '')
        + `. Matched columns: ${Object.entries(cols.map).map(([h, k]) => h + ' → ' + k).join(', ')}. Not used: ${cols.unused.join(', ') || 'none'}.`;
      queueRender();
    } catch (err) {
      if (msg) msg.textContent = 'Import failed: ' + err.message + '.';
    }
  }

  async function importActions(file, pid) {
    const msg = document.getElementById('xlmsg');
    if (msg) msg.textContent = 'Reading ' + file.name + '…';
    try {
      const { wb, opts, rows } = await readWorkbook(file);
      const data = rows(wb.SheetNames[0]);
      if (!data.length) throw new Error('The first sheet has no rows under a header row');
      const res = C.parseActions(data, Object.assign({ today }, opts));
      for (const it of res.items) S.actions.push(Object.assign({ id: nextId(), pid }, it));
      save();
      audit('Uploaded actions', `${res.items.length} action items from ${file.name}`, pid);
      pendingToast = `Imported ${res.items.length} action items from ${file.name}. Matched columns: ${Object.entries(res.map).map(([h, k]) => h + ' → ' + k).join(', ')}. Not used: ${res.unused.join(', ') || 'none'}.`;
      queueRender();
    } catch (err) {
      if (msg) msg.textContent = 'Import failed: ' + err.message + '.';
    }
  }

  /* ---------- shared workspace folder ---------- */

  const FS = 'showDirectoryPicker' in window && window.self === window.top;
  let WS = null;            // directory handle of the open workspace
  let wsName = '';
  let wsRev = 0;            // revision of the data file we last loaded or wrote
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
   * their version wins, it is loaded, and this person is asked to redo their last edit.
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
        S = current; wsRev = current.rev; dirty = false;
        pendingToast = 'Another manager saved changes first. Their version is loaded, so please redo your last edit.';
        hdr(); queueRender();
        return;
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
      wsRev = S.rev; wsSaved = clock();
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
      WS = dir; wsName = dir.name; pendingWS = null; auditCache = null; auditQ = [];
      S = state; wsRev = state.rev; dirty = !state.rev; wsSaved = '';
      for (const k of Object.keys(srcErr)) delete srcErr[k];
      await kvSet('ws', dir);
      if (dirty) await writeWS();
    });
    hdr(); rerender();
    locked(syncSources);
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
          pendingToast = await importFin(f, p.id);
          p.srcMod = f.lastModified;
          save();
          changed = true;
        }
        setErr(p.id, '');
      } catch (e) {
        setErr(p.id, e.name === 'NotFoundError'
          ? `Can’t find ${p.srcRel || p.srcFile}. Check that the folder is still syncing, or choose the file again.`
          : `Could not read ${p.srcFile || 'the file'}: ${e.message}. It will be tried again.`);
      }
    }
    if (changed && !typing()) queueRender();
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
    await locked(async () => {
      // Look the project up again: another manager's save may have replaced the data while the picker was open.
      const p = proj(pid);
      if (!WS || !p) return;
      try {
        const rel = await WS.resolve(fh);
        const f = await fh.getFile();
        // Read the workbook first, so a file that fails to parse never becomes the project's link.
        const note = await importFin(f, pid);
        if (rel) { p.srcRel = rel.join('/'); p.srcLocal = false; }
        else { p.srcRel = ''; p.srcLocal = true; await kvSet(handleKey(pid), fh); }
        p.src = ''; p.srcFile = fh.name;
        p.srcMod = f.lastModified;
        pendingToast = note;
        delete srcErr[pid];
        save();
      } catch (e) {
        srcErr[pid] = 'Could not read the file: ' + e.message + '.';
      }
    });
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
      srcErr[pid] = e.name === 'NotFoundError' ? `Can’t find ${p.srcRel || p.srcFile}.` : e.message;
    }
    queueRender();
  }

  function hdr() {
    const bar = document.getElementById('wsbar');
    if (!bar) return;
    hdrBar(bar);
    if (me) bar.insertAdjacentHTML('beforeend', `<br>Signed in as <b>${esc(me.name)}</b>${isAdmin() ? ' (admin)' : ''} <button class="hb" id="signout">Sign out</button>`);
  }
  function hdrBar(bar) {
    if (WS) {
      const state = dirty ? 'saving…' : wsSaved ? 'saved ' + wsSaved : 'up to date';
      bar.innerHTML = `Workspace: <b>${esc(wsName)}</b>, shared through SharePoint sync · ${esc(state)} <button class="hb" id="wspick">Change folder</button>`;
    } else if (FS) {
      bar.innerHTML = 'Sample mode: edits stay in this browser only. '
        + (pendingWS ? `<button class="hb" id="wsre">Reconnect to ${esc(pendingWS.name)}</button> ` : '')
        + '<button class="hb" id="wspick">Open shared Delivery Desk folder</button>';
    } else {
      bar.textContent = 'Sample mode with example projects. Edits stay in this browser. To use your shared SharePoint folder, open Delivery Desk in Microsoft Edge or Google Chrome on your laptop.';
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
            S = state; wsRev = state.rev;
            pendingToast = 'Loaded changes saved by another manager.';
            queueRender();
          }
        } catch (e) { /* file mid-sync or missing: try again next round */ }
      }
      await syncSources();
    });
  }, POLL_MS);

  window.addEventListener('beforeunload', (e) => {
    flushAuditNow();
    if (WS && (dirty || writeTimer)) { flushNow(); e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { flushNow(); flushAuditNow(); } });

  /* ---------- events ---------- */

  document.querySelector('header').addEventListener('click', async (e) => {
    const el = e.target.closest('button');
    if (!el) return;
    try {
      if (el.id === 'signout') { audit('Signed out', ''); setMe(null); authMode = 'signin'; authMsg = ''; await flushAuditNow(); rerender(); return; }
      if (el.id === 'wspick') await openWS(await window.showDirectoryPicker({ id: 'delivery-desk', mode: 'readwrite' }));
      if (el.id === 'wsre' && pendingWS && (await pendingWS.requestPermission({ mode: 'readwrite' })) === 'granted') await openWS(pendingWS);
    } catch (err) {
      if (err.name !== 'AbortError') say('Could not open the folder: ' + err.message);
    }
  });

  app.addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'xlb' && el.files[0]) { const f = el.files[0]; el.value = ''; importBilling(f, Number(el.dataset.pid)); return; }
    if (el.id === 'xl' && el.files[0]) { const f = el.files[0]; el.value = ''; importActions(f, Number(el.dataset.pid)); return; }
    if (el.id === 'fin' && el.files[0]) {
      const f = el.files[0], pid = Number(el.dataset.pid), msg = document.getElementById('finmsg');
      el.value = ''; // so picking the same file again after fixing it still works
      if (msg) msg.textContent = 'Reading ' + f.name + '…';
      importFin(f, pid).then((m) => { pendingToast = m; queueRender(); }, (err) => { if (msg) msg.textContent = 'Could not read the file: ' + err.message + '.'; });
      return;
    }
    if (el.id === 'af-user') { auditFilter.user = el.value; rerender(); return; }
    if (el.id === 'af-action') { auditFilter.action = el.value; rerender(); return; }
    if (el.id === 'af-text' || el.id === 's-q' || el.id === 's-kq') return;
    if (el.id === 's-owner' || el.id === 's-pid' || el.id === 's-status' || el.id === 's-kpid') { srch[el.id.slice(2)] = el.value; rerender(); return; }
    if (el.id === 'sum-pid') { sumOpt.pid = el.value === 'all' ? 'all' : Number(el.value); rerender(); return; }
    if (el.dataset.sum) { sumOpt[el.dataset.sum] = el.checked; rerender(); return; }
    if (el.dataset.k) onFieldChange(el);
  });

  /** Two-step confirm for destructive buttons. Returns true on the second click. */
  function confirmed(el, prompt) {
    if (el.dataset.armed === '1') return true;
    el.dataset.armed = '1';
    el.textContent = prompt;
    return false;
  }

  app.addEventListener('submit', async (e) => {
    if (e.target.id !== 'authform') return;
    e.preventDefault();
    const v = (id) => (document.getElementById(id) || {}).value || '';
    const email = C.emailOrBlank(v('au-email')).toLowerCase(), pin = v('au-pin');
    const fail = (m) => { authMsg = m; rerender(); };
    if (!email) return fail('Enter a valid work email.');
    if (e.target.dataset.mode === 'register') {
      const name = v('au-name').trim();
      if (!name) return fail('Enter your name.');
      if (pin.length < 4) return fail('Use at least 4 characters for the PIN or password.');
      if (pin !== v('au-pin2')) return fail('The two PINs don’t match.');
      if (findUser(email)) { authMode = 'signin'; return fail('There is already an account for that email. Sign in instead.'); }
      const salt = hex(crypto.getRandomValues(new Uint8Array(16))), iter = 150000;
      const u = { email, name, salt, iter, hash: await pinHash(pin, salt, iter), created: new Date().toISOString(), admin: !(S.users || []).length };
      if (findUser(email)) return fail('There is already an account for that email.');
      S.users = (S.users || []).concat(u);
      setMe(u); authMsg = ''; failCount = 0;
      save();
      audit('Account created', name + ' <' + email + '>' + (u.admin ? ' as admin' : ''));
      audit('Signed in', '');
      rerender(); return;
    }
    if (Date.now() < lockUntil) return fail('Too many attempts. Wait 30 seconds and try again.');
    const u = findUser(email);
    const okPin = u && (await pinHash(pin, u.salt, u.iter)) === u.hash;
    if (!okPin) {
      failCount++;
      if (failCount >= 5) { lockUntil = Date.now() + 30000; failCount = 0; }
      audit('Failed sign-in', u ? 'Wrong PIN' : 'No account for this email', null, { email, name: u ? u.name : '' });
      return fail('That email and PIN don’t match an account here.');
    }
    setMe(u); authMsg = ''; failCount = 0;
    audit('Signed in', '');
    rerender();
  });

  app.addEventListener('input', (e) => {
    const id = e.target.id;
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
    const el = e.target.closest('button,tr[data-go],a[data-ksearch],a[data-goto-sec]');
    if (!el) return;
    const d = el.dataset;
    if (el.tagName === 'TR') { if (!e.target.closest('a')) location.hash = d.go; return; }
    if (d.sc) { const s = document.getElementById(d.sc); if (s) { s.scrollIntoView({ behavior: 'smooth' }); s.setAttribute('tabindex', '-1'); s.focus({ preventScroll: true }); } return; }
    if (d.pt) { ptype = d.pt; rerender(); return; }
    if (d.pickfin) { pickFin(Number(d.pickfin)); return; }
    if (d.readfin) { readFin(Number(d.readfin)); return; }
    if (el.id === 'au-toreg') { authMode = 'register'; authMsg = ''; rerender(); return; }
    if (el.id === 'au-tosignin') { authMode = 'signin'; authMsg = ''; rerender(); return; }
    if (el.id === 'au-refresh') { auditCache = null; refreshAudit(); rerender(); return; }
    if (el.id === 'au-csv') {
      loadAudit().then((list) => {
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
    if (d.rmuser) {
      if (!isAdmin() || !confirmed(el, 'Click again to remove')) return;
      const u = findUser(d.rmuser);
      if (!u || (me && u.email === me.email)) return;
      S.users = C.normalizeUsers(S.users.filter((x) => x !== u));
      save(); audit('Account removed', u.name + ' <' + u.email + '>'); rerender(); return;
    }
    if (d.smode) { srch.mode = d.smode; rerender(); return; }
    if (d.ksearch) { srch.mode = 'keyword'; srch.kpid = d.ksearch; return; }
    if (d.gotoSec) { const sec = d.gotoSec; setTimeout(() => { const t = document.getElementById(sec); if (t) t.scrollIntoView(); }, 50); return; }
    if (el.id === 'sum-copy') { copySummary(); return; }
    if (el.id === 'sum-print') { audit('Printed summary', summaryLabel()); window.print(); return; }
    if (el.id === 's-export') { exportExcel('actions', 'all', actionResults(), 'Search results'); return; }
    if (d.export) { exportExcel(d.export, d.pid === 'all' ? 'all' : Number(d.pid)); return; }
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
    if (d.add) {
      const pid = Number(d.pid), r = Object.assign({ id: nextId(), pid }, BLANK[d.add]());
      if ('owner' in r && !r.owner && d.add !== 'risks') r.owner = (proj(pid) || {}).dm || '';
      if ('ownerEmail' in r && !r.ownerEmail && d.add !== 'actions') r.ownerEmail = (proj(pid) || {}).dmEmail || '';
      S[d.add].push(r); save(); audit('Added', `${ADD_LABEL[d.add]} “${rowLabel(d.add, r)}”`, pid); rerender(); return;
    }
    if (d.del) {
      if (!confirmed(el, 'Confirm delete')) return;
      const gone = S[d.del].find((x) => x.id === Number(d.id));
      S[d.del] = S[d.del].filter((x) => x.id !== Number(d.id)); save();
      if (gone) audit('Deleted', `${ADD_LABEL[d.del] || d.del} “${rowLabel(d.del, gone)}”`, gone.pid);
      rerender(); return;
    }
    if (d.delp) {
      if (!confirmed(el, 'Click again to delete this project and all its rows')) return;
      const id = Number(d.delp);
      audit('Deleted project', (proj(id) || {}).name || '', id);
      for (const k of C.COLLECTIONS) S[k] = S[k].filter((x) => (k === 'projects' ? x.id : x.pid) !== id);
      delete srcErr[id];
      idb('readwrite', (st) => st.delete(handleKey(id))).catch(() => {});
      save(); location.hash = 'portfolio'; return;
    }
    if (d.srcsave) {
      const p = proj(d.srcsave), v = document.getElementById('srcpath').value.trim(), m = document.getElementById('srcmsg');
      if (!/^https:\/\/[^/]+\.sharepoint\.com\//i.test(v)) { m.textContent = 'Paste a link that starts with https:// and points to a sharepoint.com site.'; return; }
      if (!/\.(xlsx|xlsm|xls)(\?|$)/i.test(v) && !/:x:/i.test(v)) { m.textContent = 'That link does not look like an Excel file. Use the file’s link, not a folder.'; return; }
      if (p.src !== v) { p.srcRead = ''; p.srcFile = ''; }
      p.src = v; p.srcEdit = false; save(); audit('Linked workbook', v, p.id);
      pendingToast = 'Linked. Select Refresh from file to read it.'; rerender(); return;
    }
    if (d.srcedit) { proj(d.srcedit).srcEdit = true; rerender(); return; }
    if (d.srccancel) { proj(d.srccancel).srcEdit = false; rerender(); return; }
    if (d.unlink) {
      if (!confirmed(el, 'Click again to unlink')) return;
      const p = proj(d.unlink);
      Object.assign(p, { src: '', srcRead: '', srcFile: '', srcRel: '', srcLocal: false, srcMod: 0 });
      delete srcErr[p.id]; save(); audit('Unlinked workbook', '', p.id);
      pendingToast = 'Unlinked. Billing and revenue are editable here again.'; rerender(); return;
    }
    if (el.id === 'fintpl') {
      const h = 'Billing sheet: Milestone, Amount, Planned date, Forecast date, Invoiced on, Status, Owner, Owner email\nRevenue sheet: Month, Planned, Forecast, Actual, Status';
      copyText(h, 'Sheet headers copied.'); return;
    }
    if (el.id === 'tplb') {
      const h = 'Milestone\tAmount\tPlanned date\tForecast date\tInvoiced on\tStatus\tOwner\tOwner email';
      copyText(h, 'Headers copied. Paste them into row 1 of a new Excel sheet.'); return;
    }
    if (el.id === 'tpl') {
      const h = 'Action\tType\tSeverity\tUrgency\tOwner\tOwner email\tSide\tCreated\tDue date\tStatus';
      copyText(h, 'Headers copied. Paste them into row 1 of a new Excel sheet.'); return;
    }
    if (el.id === 'loadSample') { S = Object.assign(sample(!!WS), { wsId: S.wsId, rev: S.rev, users: S.users }); save(); audit('Loaded sample projects', ''); rerender(); return; }
    if (el.id === 'addP') {
      const id = nextId();
      S.projects.push({ id, name: 'New project', customer: '', dm: '', dmEmail: '', ptype: ptype === 'All' ? '' : ptype, oracle: '', dyn: '', funding: '', health: 'Green', value: '', start: today, end: t(180), stake: '' });
      save(); audit('Added project', 'New project', id); location.hash = 'p-' + id; return;
    }
    if (el.id === 'reset' && !WS) {
      if (!confirmed(el, 'Click again to replace all data with the samples')) return;
      S = Object.assign(sample(false), { users: S.users }); save(); audit('Reset sample data', ''); rerender();
    }
  });

  function copyText(text, okMsg) {
    const fallback = () => say(text.replace(/\t/g, ', '));
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => say(okMsg), fallback);
    else fallback();
  }

  nav.addEventListener('change', (e) => { if (e.target.id === 'jump' && e.target.value) location.hash = 'p-' + e.target.value; });
  window.addEventListener('hashchange', () => { if (location.hash === '#audit') auditCache = null; render(); window.scrollTo(0, 0); app.focus({ preventScroll: true }); });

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
