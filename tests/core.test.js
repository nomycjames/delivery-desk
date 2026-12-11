// Unit tests for src/core.js. Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');

test('daysBetween returns NaN for missing dates instead of counting from 1970', () => {
  assert.ok(Number.isNaN(C.daysBetween('', '2026-12-07')));
  assert.ok(Number.isNaN(C.daysBetween('2026-12-07', null)));
  assert.equal(C.daysBetween('2026-12-01', '2026-12-07'), 6);
  assert.equal(C.daysBetween('2026-03-07', '2026-03-09'), 2); // across a daylight saving change
});

test('toISODate keeps the calendar date in every timezone', () => {
  assert.equal(C.toISODate('2026-11'), '2026-11-01');
  assert.equal(C.toISODate('2027-01'), '2027-01-01');
  assert.equal(C.toISODate('2026-11-17'), '2026-11-17');
  assert.equal(C.toISODate(46343), '2026-11-17'); // Excel serial
  assert.equal(C.toISODate(46343, { date1904: true }), '2030-11-18');
  assert.equal(C.toISODate(''), '');
  assert.equal(C.toMonth(46343), '2026-11');
  assert.equal(C.toMonth('2026-11'), '2026-11');
});

test('parseNumber handles finance formats', () => {
  assert.equal(C.parseNumber('$1,200'), 1200);
  assert.equal(C.parseNumber('(5,000)'), -5000);
  assert.equal(C.parseNumber('-5000'), -5000);
  assert.equal(C.parseNumber('Rs. 5000'), 5000);
  assert.equal(C.parseNumber('1.200.000'), 1200000);
  assert.equal(C.parseNumber('1.234,56'), 1234.56);
  assert.equal(C.parseNumber('1,234.56'), 1234.56);
  assert.equal(C.parseNumber(NaN), 0);
  assert.equal(C.parseNumber(''), 0);
  assert.equal(C.parseNumber('TBD'), 0);
});

test('pick never returns a value outside the options', () => {
  const billing = C.OPTIONS.billingStatus;
  assert.equal(C.pick('WIP', billing, 'Not started'), 'Not started');
  assert.equal(C.pick('Completed', billing, 'Not started'), 'Invoiced');
  assert.equal(C.pick('WIP', C.OPTIONS.actionStatus, 'New'), 'Work in progress');
  assert.equal(C.pick('In progress', C.OPTIONS.actionStatus, 'New'), 'Work in progress');
  assert.equal(C.pick('done', C.OPTIONS.actionStatus, 'New'), 'Closed');
  assert.equal(C.pick('Open', C.OPTIONS.actionStatus, 'New'), 'New');
  assert.equal(C.pick('on hold', C.OPTIONS.actionStatus, 'New'), 'On hold');
  assert.equal(C.pick('', billing, 'Not started'), 'Not started');
  for (const v of ['wip', 'done', 'xyz', 'paid', 'complete']) assert.ok(billing.includes(C.pick(v, billing, 'Not started')));
});

test('money formatting', () => {
  assert.equal(C.moneyShort(450), '$450');
  assert.equal(C.moneyShort(-12000), '-$12k');
  assert.equal(C.moneyShort(1250000), '$1.3M');
  assert.equal(C.money(-500), '-$500');
});

test('safeUrl only allows https links', () => {
  assert.equal(C.safeUrl('javascript:alert(1)'), '');
  assert.equal(C.safeUrl(' JavaScript:alert(1)'), '');
  assert.equal(C.safeUrl('https://x.sharepoint.com/a.xlsx'), 'https://x.sharepoint.com/a.xlsx');
});

test('esc escapes attribute breakouts', () => {
  assert.equal(C.esc('1" onmouseover="x'), '1&quot; onmouseover=&quot;x');
});

test('parseFinancials parses both sheets before changing anything, and rejects bad sheets', () => {
  const res = C.parseFinancials({
    billing: [{ Milestone: 'A', Amount: '$1,000', 'Planned date': 46343, 'Forecast date': '2026-12-01', 'Invoiced on': '', Status: '' }],
    revenue: [{ Month: '2026-11', Planned: 100, Forecast: 80, Actual: '' }, { Month: 46343, Planned: 50, Forecast: 50, Actual: 50 }],
  });
  assert.deepEqual(res.billing[0], { name: 'A', task: '', event: '', notes: '', amount: 1000, planned: '2026-11-17', forecast: '2026-12-01', actual: '', owner: '', ownerEmail: '', status: 'Not started', rag: 'Green' });
  assert.equal(res.revenue[0].period, '2026-11');
  assert.equal(res.revenue[0].status, 'At risk');
  assert.equal(res.revenue[1].status, 'Recognized');
  assert.throws(() => C.parseFinancials({ billing: [{ Amount: 1 }], revenue: null }), /Milestone column/);
  assert.throws(() => C.parseFinancials({ billing: null, revenue: [{ Planned: 1 }] }), /Month column/);
  assert.throws(() => C.parseFinancials({ billing: null, revenue: null }), /No sheet/);
});

test('billingDelays matches duplicate names by position and skips invoiced rows', () => {
  const old = [
    { name: 'Phase', forecast: '2026-12-01', status: 'Not started' },
    { name: 'Phase', forecast: '2027-01-01', status: 'Not started' },
    { name: 'Done one', forecast: '2026-10-01', status: 'Invoiced' },
  ];
  const now = [
    { name: 'Phase', forecast: '2026-12-01', amount: 1 },
    { name: 'Phase', forecast: '2027-01-11', amount: 2 },
    { name: 'Done one', forecast: '2026-11-01', amount: 3 },
  ];
  const d = C.billingDelays(old, now, { file: 'x.xlsx' });
  assert.equal(d.length, 1);
  assert.equal(d[0].from, '2027-01-01');
  assert.equal(d[0].to, '2027-01-11');
  // Running the same comparison again with unchanged data logs nothing.
  assert.equal(C.billingDelays(now, now).length, 0);
});

test('business rules respect actual dates and amounts', () => {
  assert.equal(C.isOpenBilling({ status: 'Not started', actual: '2026-12-01' }), false);
  assert.equal(C.revenueGap({ planned: 100, forecast: 50, actual: 100, status: 'On track' }), 0);
  assert.equal(C.revenueGap({ planned: 100, forecast: 100, actual: 60, status: 'Recognized' }), 40);
  assert.equal(C.revenueGap({ planned: 100, forecast: 70, actual: '', status: 'At risk' }), 30);
  assert.equal(C.delayDays({ from: '', to: '2026-12-01' }), 0);
  assert.equal(C.isOverdue({ status: 'Open', forecast: '' }, () => true, '2026-12-07'), false);
});

test('runwayBounds ignores missing dates and covers both planned and forecast', () => {
  const b = C.runwayBounds([{ planned: '', forecast: C.addDays(10) }, { planned: C.addDays(-40), forecast: C.addDays(200) }], C.todayISO());
  assert.equal(b.lo, -43);
  assert.equal(b.hi, 208);
});

test('reminder schedules', () => {
  assert.equal(C.actionReminder(2), 'due');
  assert.equal(C.actionReminder(-3), 'overdue');
  assert.equal(C.actionReminder(-1), '');
  assert.equal(C.actionReminder(NaN), '');
  assert.equal(C.dueReminder(7), 'due');
  assert.equal(C.recipients('', 'A', ' ', 'CC x'), 'A, CC x');
});

test('normalizeState makes ids safe and keeps next above every id', () => {
  const s = C.normalizeState({
    projects: [{ id: '3', name: 'P' }, { id: '3"><x', name: 'bad' }],
    billing: [{ id: 9, pid: 3 }, { id: 10, pid: 99 }],
    next: 2,
    rev: 4,
  });
  assert.deepEqual(s.projects.map((p) => p.id), [3]);
  assert.deepEqual(s.billing.map((b) => b.id), [9]); // orphan row dropped
  assert.equal(s.next, 11); // above every id seen, including dropped rows
  assert.equal(s.rev, 4);
});

test('parseNumber handles accounting negatives, signs before currency and leading decimals', () => {
  assert.equal(C.parseNumber('$(5,000)'), -5000);
  assert.equal(C.parseNumber('(5,000) USD'), -5000);
  assert.equal(C.parseNumber('-Rs. 5000'), -5000);
  assert.equal(C.parseNumber('Rs. -5000'), -5000);
  assert.equal(C.parseNumber('$.50'), 0.5);
  assert.equal(C.parseNumber('Rs. 5000'), 5000);
  assert.equal(C.parseNumber('(5,000)'), -5000);
  assert.equal(C.parseNumber('1.234,56'), 1234.56);
});

test('parseDate rejects calendar-invalid dates', () => {
  assert.equal(C.parseDate('2026-02-30'), null);
  assert.equal(C.parseDate('2026-13-01'), null);
  assert.ok(C.parseDate('2028-02-29'));
});

test('billingDelays ignores invoiced rows and odd milestone names', () => {
  const old = [{ name: 'toString', forecast: '2026-12-01', status: 'Not started' }, { name: 'B', forecast: '2026-12-01', status: 'Not started' }];
  const now = [{ name: 'toString', forecast: '2026-12-10', status: 'Not started' }, { name: 'B', forecast: '2026-12-10', status: 'Invoiced' }];
  const d = C.billingDelays(old, now);
  assert.deepEqual(d.map((x) => x.item), ['toString']);
});

test('owner emails are validated and default to the delivery manager', () => {
  assert.equal(C.emailOrBlank(' a.b@co.com '), 'a.b@co.com');
  assert.equal(C.emailOrBlank('not an email'), '');
  assert.equal(C.emailOrBlank(null), '');
  const res = C.parseFinancials(
    { billing: [{ Milestone: 'M1', Amount: 10, 'Owner email': 'x@co.com' }, { Milestone: 'M2', Amount: 5, Email: 'bad' }], revenue: null },
    { defaultOwnerEmail: 'dm@co.com' },
  );
  assert.deepEqual(res.billing.map((b) => b.ownerEmail), ['x@co.com', 'dm@co.com']);
  const acts = C.parseActions([{ Action: 'Do it', 'Owner email': 'o@co.com' }]);
  assert.equal((acts.items || acts)[0].ownerEmail, 'o@co.com');
});

test('mergeBilling updates matching names with only the columns present, and adds new ones', () => {
  const old = [{ id: 1, name: 'Design', amount: 10, forecast: '2026-12-01', ownerEmail: 'keep@co.com' }, { id: 2, name: 'Build', amount: 20 }];
  const res = C.parseFinancials({ billing: [{ Milestone: 'design', Amount: 15, 'Forecast date': '2026-12-20' }, { Milestone: 'Go-live', Amount: 30 }], revenue: null });
  const out = C.mergeBilling(old, res.billing, res.billingColumns.fields);
  assert.equal(out[0].prev, old[0]);
  assert.deepEqual(out[0].row, { name: 'design', amount: 15, forecast: '2026-12-20' });
  assert.equal(out[1].prev, null);
  assert.equal(out[1].row.name, 'Go-live');
});

test('accounts are validated and audit lines parsed safely', () => {
  const ok = { email: 'A.Patel@Co.com', name: 'Asha', salt: 'ab'.repeat(16), hash: 'cd'.repeat(32), iter: 150000 };
  const users = C.normalizeUsers([ok, { ...ok }, { email: 'bad', salt: 'ab'.repeat(16), hash: 'cd'.repeat(32) }, { email: 'x@co.com', salt: 'zz', hash: 'cd'.repeat(32) }]);
  assert.deepEqual(users.map((u) => u.email), ['a.patel@co.com']);
  assert.deepEqual(C.normalizeState({ projects: [], users: [ok] }).users.length, 1);
  assert.equal(C.auditFile('A.Patel@Co.com'), 'a.patel_at_co.com.jsonl');
  const lines = '{"at":"2026-12-07T05:00:00Z","user":"a@co.com","action":"Signed in"}\n{broken\n\n{"at":1}';
  assert.equal(C.parseAudit(lines).length, 1);
  assert.equal(C.auditCsv([{ at: 't', name: 'n', user: 'u', action: 'a', project: 'p', detail: '=HYPERLINK("x")' }]).split('\r\n')[1], 't,n,u,a,p,"\'=HYPERLINK(""x"")"');
});

test('billingVsRevenue compares billed share with recognized share', () => {
  const v = C.billingVsRevenue(
    [{ amount: 100, actual: '2026-11-01' }, { amount: 100, status: 'Paid' }, { amount: 200, status: 'Not started' }],
    [{ planned: 100, actual: 90 }, { planned: 100, forecast: 80, status: 'Recognized' }, { planned: 200, forecast: 200 }],
  );
  assert.equal(v.billPct, 50);
  assert.equal(v.revPct, 42.5);
  assert.equal(v.variance, 7.5);
  assert.equal(v.level, 'amb');
  assert.equal(v.unearned, 30);
  assert.equal(C.billingVsRevenue([], []).variance, null);
});

test('the earliest account becomes admin when none is marked', () => {
  const base = { salt: 'ab'.repeat(16), hash: 'cd'.repeat(32) };
  const u = C.normalizeUsers([{ ...base, email: 'b@co.com', created: '2026-12-02' }, { ...base, email: 'a@co.com', created: '2026-12-01' }]);
  assert.deepEqual(u.map((x) => x.admin), [false, true]);
  const v = C.normalizeUsers([{ ...base, email: 'b@co.com', created: '2026-12-02', admin: true }, { ...base, email: 'a@co.com', created: '2026-12-01' }]);
  assert.deepEqual(v.map((x) => x.admin), [true, false]);
});

test('action statuses: open includes On hold, but only New and Work in progress go late', () => {
  assert.deepEqual(C.OPTIONS.actionStatus, ['New', 'Work in progress', 'Cancelled', 'Duplicate', 'Closed', 'Invalid', 'On hold']);
  for (const st of ['New', 'Work in progress', 'On hold']) assert.equal(C.isOpenAction({ status: st }), true, st);
  for (const st of ['Cancelled', 'Duplicate', 'Closed', 'Invalid']) assert.equal(C.isOpenAction({ status: st }), false, st);
  assert.equal(C.isActiveAction({ status: 'On hold' }), false);
  assert.equal(C.isActiveAction({ status: 'New' }), true);
});

test('normalizeState migrates older actions, risks, delays and projects', () => {
  const s = C.normalizeState({
    projects: [{ id: 1, name: 'P', customer: 'Acme' }],
    actions: [
      { id: 2, pid: 1, title: 'a', status: 'Open', side: 'Customer' },
      { id: 3, pid: 1, title: 'b', status: 'In progress', side: 'Internal' },
      { id: 4, pid: 1, title: 'c', status: 'Done' },
    ],
    risks: [{ id: 5, pid: 1, title: 'r' }], delays: [{ id: 6, pid: 1, item: 'd' }],
  });
  assert.equal(s.settings.orgName, 'Mavenir');
  assert.deepEqual(s.actions.map((a) => a.status), ['New', 'Work in progress', 'Closed']);
  assert.deepEqual(s.actions.map((a) => a.org), ['Acme', 'Mavenir', 'Mavenir']);
  assert.deepEqual(s.actions.map((a) => a.side), ['Customer', 'Internal', 'Internal']);
  assert.ok(s.actions.every((a) => a.share === 'Internal only'));
  assert.equal(s.risks[0].share, 'Internal only');
  assert.equal(s.delays[0].share, 'Internal only');
  assert.deepEqual(s.projects[0].groups, []);
  assert.deepEqual(s.projects[0].healthLog, []);
  assert.equal(s.projects[0].pm, '');
});

test('normalizeState keeps groups and health history, and cleans settings', () => {
  const s = C.normalizeState({
    projects: [{ id: 1, name: 'P', groups: ['RAN', ' Core ', 'RAN', ''], healthLog: [{ at: '2026-12-07T10:00:00Z', health: 'Red', note: 'x' }, 'junk'] }],
    settings: { orgName: ' Mavenir ', spUrl: 'javascript:alert(1)', exportDir: '../x' },
  });
  assert.deepEqual(s.projects[0].groups, ['RAN', 'Core']);
  assert.equal(s.projects[0].healthLog.length, 1);
  assert.equal(s.projects[0].healthLog[0].health, 'Red');
  assert.equal(s.settings.orgName, 'Mavenir');
  assert.equal(s.settings.spUrl, '');
  assert.ok(!s.settings.exportDir.includes('/') && !s.settings.exportDir.startsWith('.'));
});

test('parseActions reads owner organization, group, resource and customer view', () => {
  const res = C.parseActions([
    { Action: 'A', 'Owner organization': 'acme', 'Responsible group': 'core team', 'Responsible resource': 'Jo', 'Customer view': 'Yes', Status: 'WIP', Side: '' },
    { Action: 'B', 'Owner organization': '', Side: 'Customer' },
    { Action: 'C', 'Owner organization': '', Side: '' },
  ], { orgName: 'Mavenir', customer: 'Acme', groups: ['Core team'], today: '2026-12-07' });
  const [a, b, c] = res.items;
  assert.equal(a.org, 'Acme'); assert.equal(a.side, 'Customer'); assert.equal(a.group, 'Core team');
  assert.equal(a.owner, 'Jo'); assert.equal(a.share, 'Shared with customer'); assert.equal(a.status, 'Work in progress');
  assert.equal(b.org, 'Acme');
  assert.equal(c.org, 'Mavenir'); assert.equal(c.share, 'Internal only'); assert.equal(c.status, 'New');
});

test('parseRisks maps a risk register sheet', () => {
  const res = C.parseRisks([{ Risk: 'Late kit', Likelihood: 'high', Impact: 'Low', 'Mitigation plan': 'Order early', Owner: 'Sam', 'Customer view': 'no' }]);
  assert.deepEqual(res.items[0], { title: 'Late kit', area: 'Schedule', prob: 'High', impact: 'Low', mitigation: 'Order early', owner: 'Sam', status: 'Open', share: 'Internal only' });
  assert.throws(() => C.parseRisks([{ Foo: 1 }]));
});

test('latestVersions keeps the newest upgrade per component and system', () => {
  const U = [
    { id: 1, component: 'AMF', system: 'Lab', version: '1.0', date: '2026-01-01' },
    { id: 2, component: 'AMF', system: 'Lab', version: '1.2', date: '2026-03-01' },
    { id: 3, component: 'amf', system: 'Production', version: '1.0', date: '2026-02-01' },
    { id: 4, component: 'AMF', system: 'Lab', version: '1.1', date: '2026-02-01' },
  ];
  const v = C.latestVersions(U);
  assert.equal(v.length, 2);
  const lab = v.find((x) => x.system === 'Lab');
  assert.equal(lab.version, '1.2');
  assert.equal(lab.count, 3);
  assert.deepEqual(C.upgradeHistory(U, 'AMF', 'lab').map((u) => u.version), ['1.2', '1.1', '1.0']);
});

test('invoicesDue lists open billing within the lead days, oldest first', () => {
  const B = [
    { id: 1, forecast: '2026-12-10', status: 'Not started' },
    { id: 2, forecast: '2026-12-30', status: 'Not started' },
    { id: 3, forecast: '2026-12-01', status: 'Invoiced' },
    { id: 4, forecast: '2026-12-03', status: 'Ready to bill' },
  ];
  assert.deepEqual(C.invoicesDue(B, '2026-12-07', 7).map((b) => b.id), [4, 1]);
  assert.deepEqual(C.invoicesDue(B, '2026-12-07', 30).map((b) => b.id), [4, 1, 2]);
});

test('fillTemplate and mailtoLink build the invoice email', () => {
  assert.equal(C.fillTemplate('{project}: {amount} {unknown}', { project: 'P', amount: '$5' }), 'P: $5 {unknown}');
  const m = C.mailtoLink('a@b.com; c@d.com', 'e@f.com', 'Invoice 1', 'Line 1\nLine 2');
  assert.ok(m.startsWith('mailto:a@b.com;c@d.com?cc='));
  assert.ok(m.includes('subject=Invoice%201'));
  assert.ok(m.includes('body=Line%201%0D%0ALine%202'));
});

test('settings and projects get invoicing, handover and systems defaults', () => {
  const st = C.normalizeSettings({ invoiceTo: 'ap@x.com, not-an-email', invoiceLead: '200', handoverItems: ' A \n\n B ' });
  assert.equal(st.invoiceTo, 'ap@x.com');
  assert.equal(st.invoiceLead, 90);
  assert.equal(st.handoverItems, 'A\nB');
  assert.equal(st.invoiceSubject, C.DEFAULT_INVOICE_SUBJECT);
  const s = C.normalizeState({ projects: [{ id: 1, name: 'P' }, { id: 2, name: 'Q', systems: 'Lab; DR' }],
    activities: [{ id: 3, pid: 1, status: 'in progress' }, { id: 4, pid: 9 }], handover: [{ id: 5, pid: 1, status: 'done' }] });
  assert.deepEqual(s.projects[0].systems, C.DEFAULT_SYSTEMS);
  assert.deepEqual(s.projects[1].systems, [{ name: 'Lab', type: 'Lab' }, { name: 'DR', type: 'DR' }]);
  assert.deepEqual(C.normalizeSystems(['Lab 2', 'Prod-East', { name: 'Customer UAT', type: 'Staging' }, 'lab 2', { name: 'X', type: 'Bogus' }]),
    [{ name: 'Lab 2', type: 'Lab' }, { name: 'Prod-East', type: 'Production' }, { name: 'Customer UAT', type: 'Staging' }, { name: 'X', type: 'Other' }]);
  assert.equal(s.activities.length, 1);
  assert.equal(s.activities[0].status, 'In progress');
  assert.equal(s.handover[0].status, 'Complete');
});

test('emailList and ownerList split several people', () => {
  assert.equal(C.emailList('a@x.com; b@y.com, bad  a@x.com c@z.org'), 'a@x.com; b@y.com; c@z.org');
  assert.deepEqual(C.ownerList('A. Patel; L. Grant, ,R. Chen'), ['A. Patel', 'L. Grant', 'R. Chen']);
});

test('older delay root causes move to the new list', () => {
  const s = C.normalizeState({ projects: [{ id: 1, name: 'P' }], delays: [
    { id: 2, pid: 1, reason: 'Customer dependency' }, { id: 3, pid: 1, reason: 'Internal resourcing' },
    { id: 4, pid: 1, reason: 'Technical' }, { id: 5, pid: 1, reason: 'Requirement gap' }] });
  assert.deepEqual(s.delays.map((d) => d.reason), ['Customer', 'Resourcing', 'Delayed delivery by R&D', 'Requirement gap']);
});

test('parsePlan reads milestones and phases from a Microsoft Project export', () => {
  const row = (o) => Object.assign({ Name: '', Duration: '', Start: '', Finish: '', 'Baseline Finish': '', 'Actual Finish': '', '% Complete': '', Milestone: '', Summary: '', 'Outline Level': '' }, o);
  const rows = [
    row({ Name: 'Design', Summary: 'Yes', 'Outline Level': 1, Finish: '2027-01-31' }),
    row({ Name: 'Write design', Duration: '10 days', Finish: '2027-01-20', Milestone: 'No', 'Outline Level': 2 }),
    row({ Name: 'Design approved', Duration: '0 days', Finish: '2027-01-31', 'Baseline Finish': '2027-01-25', Milestone: 'Yes', 'Outline Level': 2, '% Complete': '0%' }),
    row({ Name: 'Build', Summary: 'Yes', 'Outline Level': 1 }),
    row({ Name: 'UAT done', Duration: '0 days', Finish: '2027-03-01', 'Actual Finish': '2027-03-02', Milestone: 'Yes', 'Outline Level': 2, '% Complete': '100%' }),
  ];
  const { milestones } = C.parsePlan(rows);
  assert.deepEqual(milestones, [
    { phase: 'Design', name: 'Design approved', planned: '2027-01-25', forecast: '2027-01-31', actual: '', status: 'Not started' },
    { phase: 'Build', name: 'UAT done', planned: '2027-03-01', forecast: '2027-03-01', actual: '2027-03-02', status: 'Complete' },
  ]);
  assert.throws(() => C.parsePlan([{ Task: 'x' }]), /name column and a Finish/);
  const { updates, adds } = C.mergePlan([{ id: 1, name: 'design APPROVED', planned: '2027-01-25', forecast: '2027-01-28', actual: '', status: 'Not started', phase: 'Design' }], milestones);
  assert.equal(adds.length, 1);
  assert.deepEqual(updates[0].changes, { forecast: '2027-01-31' });
});

test('readMapped reads one project from a sheet in either layout', () => {
  assert.deepEqual(['Jan-27', "Feb '27", 'March 2027', '2027-04', '05/2027', 'Total', 'Q1 FY27'].map((v) => C.monthOf(v)),
    ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '', '']);
  const wide = [['Finance forecast'], [], ['Project', 'Line', 'Jan-27', 'Feb-27', 'Total'], ['P-100', 'Billing', 100, '', 100], ['P-100', 'Revenue', '30', '40', 70], ['P-200', 'Revenue', 1, 2, 3]];
  assert.equal(C.guessHeaderRow(wide), 2);
  const w = C.readMapped(wide, { headerRow: 2, projCol: 'Project', projVal: 'p-100', layout: 'columns', labelCol: 'Line', billLabel: 'Billing', revLabel: 'Revenue' });
  assert.equal(w.matched, 2);
  assert.deepEqual(w.billing.map((b) => [b.name, b.amount, b.forecast]), [['Billing Jan 2027', 100, '2027-01-31']]);
  assert.deepEqual(w.revenue, [{ period: '2027-01', forecast: 30, actual: '' }, { period: '2027-02', forecast: 40, actual: '' }]);
  const long = [['Proj', 'Month', 'Bill fc', 'Billed', 'Rev fc', 'Rev act'], ['X', 'Jan-27', 10, 10, 5, 5], ['X', 'Feb-27', 20, '', 6, ''], ['X', 'Feb-27', 5, '', 1, ''], ['Y', 'Jan-27', 1, 1, 1, 1]];
  const l = C.readMapped(long, { headerRow: 0, projCol: 'Proj', projVal: 'X', layout: 'rows', monthCol: 'Month', billF: 'Bill fc', billA: 'Billed', revF: 'Rev fc', revA: 'Rev act' });
  assert.deepEqual(l.billing.map((b) => [b.amount, b.status]), [[10, 'Invoiced'], [25, 'Not started']]);
  assert.deepEqual(l.revenue, [{ period: '2027-01', forecast: 5, actual: 5 }, { period: '2027-02', forecast: 7, actual: '' }]);
  assert.throws(() => C.readMapped(long, { headerRow: 0, projCol: 'Proj', projVal: 'Z', layout: 'rows', monthCol: 'Month' }), /No rows/);
  assert.equal(C.normalizeFinMap({ layout: 'x', headerRow: '3', sheet: 'S' }).layout, 'rows');
  assert.equal(C.normalizeState({ projects: [{ id: 1, finMap: { sheet: 'S', headerRow: 2 } }] }).projects[0].finMap.headerRow, 2);
});

test('subtasks: normalized on load, hidden in customer view unless both they and the parent are shared', () => {
  const s = C.normalizeState({ projects: [{ id: 1 }], actions: [{ id: 2, pid: 1, title: 'A', share: 'Shared with customer',
    subs: [{ id: 1, title: 'x', status: 'done', share: 'Shared with customer' }, { id: 1, title: 'y' }, null, { title: 'z', due: 'bad', share: 'nope' }] }],
  risks: [{ id: 3, pid: 1, title: 'R' }] });
  const a = s.actions[0];
  assert.deepEqual(a.subs.map((x) => [x.id, x.title, x.status, x.share, x.due]),
    [[1, 'x', 'Done', 'Shared with customer', ''], [2, 'y', 'Open', 'Internal only', ''], [3, 'z', 'Open', 'Internal only', '']]);
  assert.deepEqual(s.risks[0].subs, []);
  assert.equal(C.visibleSubs(a, false).length, 3);
  assert.deepEqual(C.visibleSubs(a, true).map((x) => x.title), ['x']);
  a.share = 'Internal only';
  assert.deepEqual(C.visibleSubs(a, true), [], 'an internal parent hides every subtask');
  assert.deepEqual(C.subProgress(a.subs), { total: 3, done: 1 });
  assert.equal(C.nextSubId(a.subs), 4);
});

test('parseSubtasks and attachSubtasks read a Subtasks sheet by parent title', () => {
  const rows = [
    { Action: 'Send SOW', Subtask: 'Legal review', Owner: 'Ana', 'Due date': '2027-01-05', Status: 'in progress', 'Customer view': 'Yes' },
    { Action: ' send  sow', Subtask: 'Sign', Owner: '', 'Due date': '', Status: '', 'Customer view': '' },
    { Action: 'Missing parent', Subtask: 'Lost', Owner: '', 'Due date': '', Status: '', 'Customer view': '' },
    { Action: 'Send SOW', Subtask: '', Owner: '', 'Due date': '', Status: '', 'Customer view': '' },
  ];
  const res = C.parseSubtasks(rows);
  assert.equal(res.items.length, 3);
  assert.deepEqual(res.items[0], { parent: 'Send SOW', title: 'Legal review', owner: 'Ana', due: '2027-01-05', status: 'In progress', share: 'Shared with customer' });
  assert.equal(res.items[1].share, 'Internal only');
  const parents = [{ title: 'Send SOW', subs: [{ id: 5, title: 'old' }] }];
  const missed = C.attachSubtasks(res.items, parents);
  assert.deepEqual(missed.map((x) => x.title), ['Lost']);
  assert.deepEqual(parents[0].subs.map((x) => [x.id, x.title]), [[5, 'old'], [6, 'Legal review'], [7, 'Sign']]);
  assert.throws(() => C.parseSubtasks([{ Subtask: 'x' }]), /Parent/);
  assert.equal(C.parseSubtasks([{ Risk: 'R1', Subtask: 's' }]).items[0].parent, 'R1');
});

test('subtask comments are stamped when added and kept oldest first', () => {
  assert.equal(C.newComment('   ', 'Ana'), null);
  const c = C.newComment('  Waiting on legal  ', 'Ana', new Date('2026-12-10T15:04:00Z'));
  assert.deepEqual(c, { at: '2026-12-10T15:04:00.000Z', text: 'Waiting on legal', by: 'Ana' });
  const subs = C.normalizeSubs([{ id: 1, title: 's', comments: [
    { at: '2026-12-11T09:00:00Z', text: 'second', by: 'B' }, c, { at: 'not a date', text: 'x' }, { at: '2026-12-09T09:00:00Z', text: '  ' }, null] }, { id: 2, title: 't' }]);
  assert.deepEqual(subs[0].comments.map((x) => x.text), ['Waiting on legal', 'second']);
  assert.deepEqual(subs[1].comments, []);
});

test('guessColumns matches custom headers, prefers the saved choice, and never uses a column twice', () => {
  const hs = ['Sr No', 'Issue Description', 'Raised On', 'Target Date', 'Assigned To', 'Current Status', 'Remarks'];
  const g = C.guessColumns('actions', hs);
  assert.equal(g.title, 'Issue Description');
  assert.equal(g.created, 'Raised On');
  assert.equal(g.due, 'Target Date');
  assert.equal(g.owner, 'Assigned To');
  assert.equal(g.status, 'Current Status');
  assert.equal(g.type, undefined);
  const saved = C.guessColumns('actions', hs, { status: 'Current Status', title: 'Remarks' });
  assert.equal(saved.status, 'Current Status');
  assert.equal(saved.title, 'Remarks');
  assert.equal(Object.values(saved).length, new Set(Object.values(saved)).size);
  assert.equal(C.guessColumns('actions', ['Action', 'Owner(s)', 'Owner email(s)', 'Due date']).ownerEmail, 'Owner email(s)');
  assert.equal(C.guessColumns('billing', ['Milestone', 'Invoiced on']).actual, 'Invoiced on');
});

test('applyColumns feeds the standard parsers and keeps the other columns per row', () => {
  const aoa = [['Tracker for ACME'], [], ['Sr No', 'Issue Description', 'Target Date', 'Current Status', 'Remarks'],
    [1, 'Fix VPN', 46343, 'WIP', 'Waiting on IT'], [2, '', 46344, 'New', 'blank title is skipped'], [3, 'Ship build', '', 'done', '']];
  const hr = C.guessHeaderRow(aoa);
  assert.equal(hr, 2);
  const t = C.sheetTable(aoa, hr);
  const cols = { title: 'Issue Description', due: 'Target Date', status: 'Current Status' };
  const a = C.applyColumns('actions', t, cols);
  assert.deepEqual(a.other, ['Sr No', 'Remarks']);
  assert.equal(a.rows.length, 2);
  const res = C.parseActions(a.rows, { today: '2026-12-10' });
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].title, 'Fix VPN');
  assert.equal(res.items[0].due, '2026-11-17');
  assert.equal(res.items[0].status, 'Work in progress');
  assert.equal(res.items[1].status, 'Closed');
  assert.deepEqual(a.extras[0], { 'Sr No': 1, Remarks: 'Waiting on IT' });
  assert.deepEqual(a.extras[1], { 'Sr No': 3 });
  const b = C.applyColumns('billing', C.sheetTable([['Payment', 'Value'], ['M1', '$1,200']], 0), { name: 'Payment', amount: 'Value' });
  assert.equal(C.parseFinancials({ billing: b.rows, revenue: null }).billing[0].amount, 1200);
});

test('a saved layout is cleaned and written back in the same order, without hidden or unknown columns in customer view', () => {
  const l = C.normalizeLayout({ keep: true, sheetName: 'Issues/Log', headers: ['Sr No', 'Issue', 'Visibility', 'Due'], cols: { title: 'Issue', share: 'Visibility', due: 'Due', owner: 'Gone' },
    widths: [6, 50, 'x', 12], fmts: { Due: 'dd-mmm-yy', 'Sr No': 'General' }, title: [['ACME issues', '', '', '']], merges: [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }, { s: { r: 1, c: 0 }, e: { r: 1, c: 1 } }] }, 'actions');
  assert.equal(l.sheetName, 'Issues Log');
  assert.deepEqual(l.cols, { title: 'Issue', share: 'Visibility', due: 'Due' });
  assert.deepEqual(l.widths, [6, 50, 0, 12]);
  assert.deepEqual(l.fmts, { Due: 'dd-mmm-yy' });
  assert.equal(l.merges.length, 1);
  assert.equal(C.normalizeLayout({ headers: [] }, 'actions'), null);
  const items = [{ title: 'A', share: 'Internal only', due: '2026-12-01', xc: { 'Sr No': 7 } }];
  const val = (r, k) => r[k], ext = (r, h) => (r.xc || {})[h];
  const full = C.layoutAoa(l, items, val, ext);
  assert.deepEqual(full.aoa, [['ACME issues', '', '', ''], ['Sr No', 'Issue', 'Visibility', 'Due'], [7, 'A', 'Internal only', '2026-12-01']]);
  assert.equal(full.headerRow, 1);
  assert.equal(full.merges.length, 1);
  const custView = C.layoutAoa(l, items, val, ext, { hide: ['share'], omitExtras: true });
  assert.deepEqual(custView.aoa, [['Issue', 'Due'], ['A', '2026-12-01']]);
  assert.deepEqual(custView.widths, [50, 12]);
  assert.equal(custView.merges.length, 0);
  const st = C.normalizeState({ projects: [{ id: 1, name: 'P', layouts: { actions: l, bogus: l } }], settings: { lastLayouts: { risks: Object.assign({}, l, { cols: { title: 'Issue' } }) } } });
  assert.deepEqual(Object.keys(st.projects[0].layouts), ['actions']);
  assert.equal(st.settings.lastLayouts.risks.cols.title, 'Issue');
});

test('safeUrl and safeSharePointUrl enforce https, valid hostnames, and no embedded credentials', () => {
  assert.equal(C.safeUrl('https://contoso.sharepoint.com/sites/Delivery'), 'https://contoso.sharepoint.com/sites/Delivery');
  assert.equal(C.safeUrl('https://user:pass@contoso.sharepoint.com/a'), '');
  assert.equal(C.safeUrl('https://evil@contoso.com/a'), '');
  assert.equal(C.safeUrl('javascript:alert(1)'), '');
  assert.equal(C.safeUrl('http://contoso.sharepoint.com/a'), '');

  assert.equal(C.safeSharePointUrl('https://contoso.sharepoint.com/sites/Delivery/fin.xlsx'), 'https://contoso.sharepoint.com/sites/Delivery/fin.xlsx');
  assert.equal(C.safeSharePointUrl('https://contoso-my.sharepoint.com/:x:/r/doc.xlsx'), 'https://contoso-my.sharepoint.com/:x:/r/doc.xlsx');
  assert.equal(C.safeSharePointUrl('https://evil.com/?x=.sharepoint.com/a.xlsx'), '');
  assert.equal(C.safeSharePointUrl('https://evil.com/#.sharepoint.com/a.xlsx'), '');
  assert.equal(C.safeSharePointUrl('https://user@contoso.sharepoint.com/a.xlsx'), '');
  assert.equal(C.safeSharePointUrl('https://evilsharepoint.com/a.xlsx'), '');
  assert.equal(C.safeSharePointUrl('https://sharepoint.com/a.xlsx'), '');
  assert.equal(C.safeSharePointUrl('http://contoso.sharepoint.com/a.xlsx'), '');
});

test('dates reject impossible calendar values and monthOf supports DD/MM/YYYY without crashing readMapped', () => {
  assert.equal(C.toISODate('2026-02-30'), '');
  assert.equal(C.toISODate('2026-13'), '');
  assert.equal(C.toISODate('2026-00'), '');
  assert.equal(C.toISODate('2026-02-28'), '2026-02-28');
  assert.equal(C.addDays(5, 'not-a-date'), '');
  assert.equal(C.monthOf('31/01/2027'), '2027-01');
  assert.equal(C.monthOf('2026-13'), '');

  const aoa = [
    ['Month', 'Billing Forecast', 'Revenue Forecast'],
    ['31/01/2027', 50000, 40000],
    ['28/02/2027', 60000, 55000],
    ['99/99/2027', 1000, 1000],
  ];
  const res = C.readMapped(aoa, { headerRow: 0, layout: 'rows', monthCol: 'Month', billF: 'Billing Forecast', revF: 'Revenue Forecast' });
  assert.equal(res.billing.length, 2);
  assert.equal(res.billing[0].forecast, '2027-01-31');
  assert.equal(res.billing[1].forecast, '2027-02-28');
  assert.equal(res.revenue.length, 2);
});

test('workbook helpers and state normalization are safe against prototype keys like toString, constructor, and __proto__', () => {
  const aoa = [
    ['toString', 'toString', 'constructor', '__proto__', 'Action'],
    ['v1', 'v2', 'c1', 'p1', 'Ship release'],
  ];
  const tbl = C.sheetTable(aoa, 0);
  assert.deepEqual(tbl.headers, ['toString', 'toString (2)', 'constructor', '__proto__', 'Action']);
  assert.equal(tbl.rows[0].Action, 'Ship release');
  assert.equal(({}).polluted, undefined);

  const applied = C.applyColumns('actions', tbl, { title: 'Action' });
  assert.equal(applied.rows.length, 1);
  assert.equal(applied.rows[0].Action, 'Ship release');
  assert.equal(Object.prototype.hasOwnProperty.call(applied.extras[0], 'toString'), true);
  assert.equal(Object.prototype.hasOwnProperty.call(applied.extras[0], '__proto__'), false);

  const lay = C.normalizeLayout({ keep: true, sheetName: 'Actions', headers: ['toString', 'constructor', 'Action'], cols: { title: 'Action' }, widths: [10, 10, 30], fmts: { toString: '0', __proto__: '0' } }, 'actions');
  const items = [{ title: 'Ship release', xc: { toString: 'secret', constructor: 'secret2' } }];
  const custOut = C.layoutAoa(lay, items, (r, k) => r[k], (r, h) => (r.xc && Object.prototype.hasOwnProperty.call(r.xc, h) ? r.xc[h] : ''), { omitExtras: true });
  assert.deepEqual(custOut.aoa, [['Action'], ['Ship release']]);

  const dirtyJson = JSON.parse('{"projects":[{"id":1,"name":"P"}],"actions":[{"id":1,"pid":1,"title":"A","xc":{"Note":"ok","__proto__":"bad","constructor":"bad","nested":{"a":1}}}]}');
  const clean = C.normalizeState(dirtyJson);
  assert.deepEqual(clean.actions[0].xc, { Note: 'ok' });
});

test('normalizeUsers caps PBKDF2 iterations and audit helpers defuse formulas and filename collisions', () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const hash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const users = C.normalizeUsers([
    { email: 'a@co.com', name: 'A', salt, hash, iter: 999999999, admin: true },
    { email: 'b@co.com', name: 'B', salt, hash, iter: 5 },
    { email: 'c@co.com', name: 'C', salt, hash, iter: 300000 },
  ]);
  assert.equal(users[0].iter, 150000);
  assert.equal(users[1].iter, 150000);
  assert.equal(users[2].iter, 300000);

  const csv = C.auditCsv([
    { at: '2026-12-10T00:00:00Z', user: 'a@co.com', name: 'A', action: 'Changed', project: 'P', detail: '\t=CMD()' },
    { at: '2026-12-10T00:00:01Z', user: 'a@co.com', name: 'A', action: 'Changed', project: 'P', detail: ' =1+1' },
    { at: '2026-12-10T00:00:02Z', user: 'a@co.com', name: 'A', action: 'Changed', project: 'P', detail: 'line1\rline2' },
  ]);
  assert.match(csv, /'\t=CMD\(\)/);
  assert.match(csv, /' =1\+1/);
  assert.match(csv, /"line1\rline2"/);

  assert.equal(C.auditFile('a.patel@co.com'), 'a.patel_at_co.com.jsonl');
  assert.notEqual(C.auditFile('a+b@co.com'), C.auditFile('a_b@co.com'));
});


test('billing sheets with Oracle headers: Task Number, Event Number, Date, Bill Amt, Comments', () => {
  const t = C.sheetTable([['Task Number', 'Event Number', 'Date', 'Bill Amt', 'Comments'], ['1.1', '3', 46343, '$12,500', 'PO pending'], ['1.2', '', '2027-01-31', 800, '']], 0);
  const cols = C.guessColumns('billing', t.headers, null);
  assert.deepEqual(cols, { task: 'Task Number', event: 'Event Number', planned: 'Date', amount: 'Bill Amt', notes: 'Comments' });
  const a = C.applyColumns('billing', t, cols);
  assert.equal(a.rows.length, 2);
  const res = C.parseFinancials({ billing: a.rows, revenue: null }).billing;
  assert.equal(res[0].name, 'Task 1.1 · Event 3');
  assert.equal(res[0].amount, 12500);
  assert.equal(res[0].planned, '2026-11-17');
  assert.equal(res[0].forecast, '2026-11-17');
  assert.equal(res[0].notes, 'PO pending');
  assert.equal(res[1].name, 'Task 1.2');
  // A later upload matches by task and event, even when the name was edited in the tool.
  const old = [{ id: 7, name: 'Renamed', task: '1.1', event: '3', forecast: '2026-11-17', status: 'Not started' }];
  const m = C.mergeBilling(old, [Object.assign({}, res[0], { forecast: '2026-12-01' })], ['task', 'event', 'planned', 'amount', 'notes', 'forecast']);
  assert.equal(m[0].prev, old[0]);
  assert.equal(C.billingDelays(old, [Object.assign({}, res[0], { forecast: '2026-12-01' })]).length, 1);
});

test('owner organization can be both the internal organization and the customer', () => {
  const r = C.parseActions([{ Action: 'A', 'Owner organization': 'Both' }, { Action: 'B', 'Owner organization': 'Mavenir & Acme' }, { Action: 'C', 'Owner organization': 'Acme' }], { orgName: 'Mavenir', customer: 'Acme' }).items;
  assert.deepEqual(r.map((x) => [x.org, x.side]), [['Both', 'Customer'], ['Both', 'Customer'], ['Acme', 'Customer']]);
});

test('customer view options default per customer and survive normalizing', () => {
  const s = C.normalizeSettings({ custView: { 'Acme': { invoicing: 1, delays: false, junk: true }, '': { runway: false } } });
  assert.deepEqual(Object.keys(s.custView), ['Acme']);
  assert.deepEqual(C.custViewOf(s, 'Acme'), { runway: true, invoicing: true, risks: true, callout: true, delays: false, off: [] });
  assert.deepEqual(C.custViewOf(s, 'Other'), Object.assign({ off: [] }, C.CUST_VIEW_DEFAULT));
  assert.deepEqual(C.custViewOf(C.normalizeSettings({ custView: { Acme: { off: [3, 'x', 3.5, 7] } } }), 'Acme').off, [3, 7]);
  const pg = C.normalizePrograms([{ id: 2, name: ' Prog ', pids: [1, 1, '2', 'z'], health: 'Purple' }, { id: 2, name: '' }]);
  assert.deepEqual(pg.map((g) => [g.id, g.name, g.pids, g.health]), [[2, 'Prog', [1, 2], 'Green'], [1, 'Program 1', [], 'Green']]);
  const st = C.normalizeState({ projects: [{ id: 1, name: 'P' }], contacts: [{ id: 2, pid: 1, name: 'A', report: 'bcc' }, { id: 3, pid: 1, name: 'B', report: 'CC' }] });
  assert.deepEqual(st.contacts.map((c) => c.report), ['Not included', 'CC']);
});

test('fiscal quarters follow the Mavenir default and can be changed', () => {
  const st = C.normalizeSettings({});
  assert.equal(st.fyStart, 2); assert.equal(st.fyName, 'end');
  assert.equal(C.fiscalQuarter('2026-02-01', st).label, 'Q1 FY27');
  assert.equal(C.fiscalQuarter('2026-07-31', st).label, 'Q2 FY27');
  assert.equal(C.fiscalQuarter('2026-12-11', st).label, 'Q4 FY27');
  assert.equal(C.fiscalQuarter('2027-01-31', st).label, 'Q4 FY27');
  assert.deepEqual(C.quarterMonths(st), ['Feb-Apr', 'May-Jul', 'Aug-Oct', 'Nov-Jan']);
  const cal = C.normalizeSettings({ fyStart: 1, fyName: 'end' });
  assert.equal(C.fiscalQuarter('2026-12-11', cal).label, 'Q4 FY26');
  assert.equal(C.fiscalQuarter('2026-12-11', C.normalizeSettings({ fyStart: 2, fyName: 'start' })).label, 'Q4 FY26');
  assert.equal(C.fiscalQuarter('', st), null);
});

test('delay value at risk moves to revenue or billing amount', () => {
  const st = C.normalizeState({ projects: [{ id: 1, name: 'P' }], delays: [{ id: 2, pid: 1, kind: 'Billing', impact: 500 }, { id: 3, pid: 1, kind: 'Milestone', impact: 70 }] });
  assert.deepEqual(st.delays.map((d) => [d.billAmt, d.revAmt, 'impact' in d]), [[500, 0, false], [0, 70, false]]);
});

test('a project plan re-syncs by task ID, then name, and reports milestones no longer in the plan', () => {
  const rows = [
    { ID: 7, Phase: 'Build', 'Task name': 'Code complete (renamed)', 'Baseline finish': '2027-01-10', Finish: '2027-01-20', '% complete': 0.5, Owner: 'Ann', Status: '', 'Actual finish': '' },
    { ID: 9, Phase: 'Test', 'Task name': 'UAT signed off', 'Baseline finish': '2027-02-01', Finish: '2027-02-01', Status: 'complete', 'Actual finish': '2027-02-01' },
    { ID: 11, Phase: 'Test', 'Task name': 'New gate', Finish: '2027-03-01' },
  ];
  const res = C.parsePlan(rows, { which: 'all' });
  assert.equal(res.milestones.length, 3);
  assert.deepEqual(res.milestones[0], { phase: 'Build', name: 'Code complete (renamed)', planned: '2027-01-10', forecast: '2027-01-20', actual: '', status: 'In progress', planId: '7', owner: 'Ann' });
  assert.equal(res.milestones[1].status, 'Complete');
  const existing = [{ id: 1, name: 'Code complete', planId: '7', forecast: '2027-01-10' }, { id: 2, name: 'UAT signed off' }, { id: 3, name: 'Old milestone' }];
  const m = C.mergePlan(existing, res.milestones);
  assert.deepEqual(m.updates.map((u) => u.row.id), [1, 2]);
  assert.equal(m.updates[0].changes.name, 'Code complete (renamed)');
  assert.deepEqual(m.adds.map((x) => x.name), ['New gate']);
  assert.deepEqual(m.missing.map((x) => x.id), [3]);
});

test('reminder rules default to the original schedule and can be changed', () => {
  const r = C.normalizeRules(null);
  assert.deepEqual([2, 0, -3, -6, 1, -1].map((d) => C.ruleReminder(d, r.actions)), ['due', 'due', 'overdue', 'overdue', '', '']);
  assert.deepEqual([7, 2, -3].map((d) => C.ruleReminder(d, r.billing)), ['due', 'due', 'overdue']);
  const c = C.normalizeRules({ actions: { before: '5, 1', every: 0 }, billing: { on: false } });
  assert.deepEqual(c.actions, { on: true, before: [5, 1], every: 0 });
  assert.equal(C.ruleReminder(-3, c.actions), '');
  assert.equal(C.ruleReminder(7, c.billing), '');
  assert.deepEqual(c.milestones, { on: true, before: [7, 2], every: 3 });
});

test('deleted projects keep their ids reserved and expire after the retention days', () => {
  const st = C.normalizeState({ projects: [{ id: 1, name: 'A' }], trash: [{ at: '2026-12-01T00:00:00Z', by: 'N', project: { id: 40, name: 'Old' }, rows: { actions: [{ id: 41, pid: 40 }] } }] });
  assert.equal(st.trash.length, 1);
  assert.ok(st.next > 41);
  assert.equal(C.keptTrash(st.trash, '2026-12-20T00:00:00Z', 30).length, 1);
  assert.equal(C.keptTrash(st.trash, '2027-01-05T00:00:00Z', 30).length, 0);
  const h = C.normalizeState({ projects: [{ id: 1, name: 'A' }], handover: [{ id: 2, pid: 1, status: 'Not applicable', links: 'https://x.sharepoint.com/a javascript:alert(1)' }] }).handover[0];
  assert.equal(h.status, 'Complete'); assert.match(h.notes, /Not applicable/); assert.equal(h.links, 'https://x.sharepoint.com/a');
});

test('Oracle billing event export: columns guessed, comment RAG, billed mark; Bill Hold Flag ignored', () => {
  const headers = ['Project Number', 'Project Name', 'Task Number', 'Task Name', 'Trans ID', 'Event Num', 'Event Type', 'Date', 'Currency', 'Bill Amt', 'Revenue Amt', 'Description', 'Organization', 'Event Type (2)', 'Reference1', 'Bill Hold Flag', 'Billed', 'Revenue Hold', 'Bill', '[ ]'];
  const cols = C.guessColumns('billing', headers);
  assert.equal(cols.task, 'Task Number'); assert.equal(cols.event, 'Event Num'); assert.equal(cols.amount, 'Bill Amt');
  assert.equal(cols.planned, 'Date'); assert.equal(cols.name, 'Description'); assert.equal(cols.notes, '[ ]');
  assert.equal(cols.billed, 'Billed'); assert.ok(!Object.values(cols).includes('Bill Hold Flag'));
  const row = (o) => Object.assign({ 'Task Number': 1, 'Event Num': 1, Date: '03/15/2027', 'Bill Amt': 500, Description: 'Sample', 'Bill Hold Flag': 'No', Billed: '', '[ ]': '' }, o);
  const table = { headers, rows: [row({ 'Event Num': 1, Billed: '*', '[ ]': 'Type.Site, City.G.note' }), row({ 'Event Num': 2, 'Bill Hold Flag': 'Yes', '[ ]': '..R.waiting' }), row({ 'Event Num': 3, Billed: 'Yes', '[ ]': 'A - check' }), row({ 'Event Num': 4, '[ ]': 'General note' })] };
  const a = C.applyColumns('billing', table, cols);
  const b = C.parseFinancials({ billing: a.rows, revenue: null }).billing;
  assert.deepEqual(b.map((x) => [x.status, x.rag, x.actual]), [['Invoiced', 'Green', '2027-03-15'], ['Not started', 'Red', ''], ['Not started', 'Amber', ''], ['Not started', 'Green', '']]);
  assert.equal(C.ragFromComment(''), 'Green');
  assert.equal(C.ragFromComment('Remote Services.Site.A.Negotiating'), 'Amber');
  assert.equal(C.ragFromComment('Germany shipment'), 'Green');
  assert.equal(C.ragFromComment('A delay in software'), 'Green');
  assert.equal(C.ragFromComment('R: blocked'), 'Red');
});

test('finance revenue sheets: quarter and month columns, one row per project, summed', () => {
  const st = { fyStart: 2, fyName: 'end' };
  assert.deepEqual(C.periodOfHeader("Q4'26", st), { period: '2027-01', kind: 'q', from: '2026-11', to: '2027-01' });
  assert.equal(C.periodOfHeader("Nov'26 Act'l", st).period, '2026-11');
  assert.equal(C.periodOfHeader('Q1 FY27', st).from, '2026-02');
  assert.equal(C.periodOfHeader('2030+', st), null);
  const aoa = [['Project#', "Q3'26 Ending Backlog", "Nov'26 Act'l", "Q4'26", "Q1'27", '2030+'], ['P1', 9, 1, 3, 2, 7], ['P1', 9, 1, 3, '', 7], ['P2', 9, 9, 9, 9, 9]];
  const r = C.readMapped(aoa, C.normalizeFinMap({ layout: 'periods', projCol: 'Project#', projVal: 'P1' }), { fy: st });
  assert.deepEqual(r.revenue, [{ period: '2026-11', forecast: 2, actual: 2 }, { period: '2027-01', forecast: 6, actual: '' }, { period: '2027-04', forecast: 2, actual: '' }]);
  assert.deepEqual(C.finReads(C.normalizeFinMap({ layout: 'periods' })), { billing: false, revenue: true });
  const poc = { headers: ['Project #', "Q4'26 Budget Labor hours", "Nov'26", "Q4'26 Actual Revenue PO Currency", "Q4'26 Actual Revenue (USD)", "Q4'26 Forecasted Revenue (USD)", "Q4'26 ITD Actual Revenue PO Currency", "Q1'27"] };
  assert.deepEqual(C.periodColumns(poc, st).filter((c) => c.role).map((c) => c.h + ':' + c.role), ["Q4'26 Actual Revenue (USD):a", "Q4'26 Forecasted Revenue (USD):f"]);
});

test('change log: changed fields, added and removed rows', () => {
  const d = C.diffRows('revenue', [{ period: '2027-01', forecast: 5, actual: '' }, { period: '2027-02', forecast: 1 }], [{ period: '2027-01', forecast: 6, actual: '' }, { period: '2027-03', forecast: 2 }]);
  assert.deepEqual(d.map((x) => [x.item, x.what, x.field, x.from, x.to]), [['2027-01', 'Changed', 'forecast', 5, 6], ['2027-03', 'Added', '', '', ''], ['2027-02', 'Removed', '', '', '']]);
  assert.match(C.changeLogCsv([{ at: 'x', by: 'y', file: 'f', coll: 'Revenue', item: '=bad', what: 'Changed', field: 'forecast', from: 1, to: 2 }], 'P'), /'=bad/);
});

test('merging two saves: different fields both kept, same field clashes keep mine, new rows renumbered, logs joined', () => {
  const base = C.normalizeState({ projects: [{ id: 1, name: 'P' }], actions: [{ id: 2, pid: 1, title: 'A', status: 'New', owner: 'X', history: [{ at: '2026-01-01', what: 'c1' }] }], next: 3 });
  const mine = JSON.parse(JSON.stringify(base)), theirs = JSON.parse(JSON.stringify(base));
  mine.actions[0].status = 'Closed'; theirs.actions[0].owner = 'Y';
  mine.actions[0].history.push({ at: '2026-01-03', what: 'mine' }); theirs.actions[0].history.push({ at: '2026-01-02', what: 'theirs' });
  mine.actions.push({ id: 3, pid: 1, title: 'Mine new' }); theirs.actions.push({ id: 3, pid: 1, title: 'Their new' });
  mine.projects[0].name = 'Mine name'; theirs.projects[0].name = 'Their name';
  theirs.rev = 5;
  const { state, clashes } = C.mergeStates(base, mine, theirs);
  const a = state.actions.find((x) => x.id === 2);
  assert.equal(a.status, 'Closed'); assert.equal(a.owner, 'Y');
  assert.deepEqual(a.history.map((h) => h.what), ['c1', 'theirs', 'mine']);
  assert.deepEqual(state.actions.map((x) => x.title).sort(), ['A', 'Mine new', 'Their new']);
  assert.equal(new Set(state.actions.map((x) => x.id)).size, 3);
  assert.equal(state.projects[0].name, 'Mine name');
  assert.equal(clashes.length, 1); assert.equal(clashes[0].theirs, 'Their name');
  assert.equal(C.atPath(state, clashes[0].path), 'Mine name');
  C.atPath(state, clashes[0].path, 'Their name'); assert.equal(state.projects[0].name, 'Their name');
  assert.equal(state.rev, 5);
  // a row I deleted that they did not change stays deleted; one they deleted that I changed is kept and reported
  const m2 = JSON.parse(JSON.stringify(base)), t2 = JSON.parse(JSON.stringify(base));
  m2.actions = []; const r2 = C.mergeStates(base, m2, t2); assert.equal(r2.state.actions.length, 0);
  const m3 = JSON.parse(JSON.stringify(base)), t3 = JSON.parse(JSON.stringify(base));
  m3.actions[0].status = 'Closed'; t3.actions = []; const r3 = C.mergeStates(base, m3, t3);
  assert.equal(r3.state.actions.length, 1); assert.equal(r3.clashes[0].deleted, 'theirs');
});

test('a conflicting copy adds only what the current file lacks', () => {
  const cur = C.normalizeState({ projects: [{ id: 1, name: 'P' }], actions: [{ id: 2, pid: 1, title: 'A', status: 'Closed', history: [{ at: '2026-01-02', what: 'x' }] }], next: 3 });
  const copy = C.normalizeState({ projects: [{ id: 1, name: 'Old' }], actions: [{ id: 2, pid: 1, title: 'A', status: 'New', history: [{ at: '2026-01-01', what: 'c' }] }, { id: 5, pid: 1, title: 'Only in copy' }], next: 6 });
  const r = C.mergeCopy(cur, copy);
  assert.equal(r.added, 1); assert.equal(r.joined, 1);
  assert.equal(r.state.projects[0].name, 'P'); assert.equal(r.state.actions[0].status, 'Closed');
  assert.deepEqual(r.state.actions[0].history.map((h) => h.what), ['c', 'x']);
  assert.ok(r.state.next >= 6);
});

test('mergeStates preserves child rows on delete-vs-edit project clash, remaps colliding references, keeps blank-email RVPs, and sorts 12h logs', () => {
  const base = C.normalizeState({
    projects: [{ id: 1, name: 'Alpha', customer: 'Acme' }],
    milestones: [{ id: 2, pid: 1, name: 'Go-live', planned: '2026-12-01', forecast: '2026-12-01', status: 'Not started' }],
    billing: [{ id: 3, pid: 1, name: 'Kickoff', amount: 50000, planned: '2026-12-01', forecast: '2026-12-01', status: 'Not started' }],
    actions: [{ id: 4, pid: 1, title: 'A1', history: [{ at: '2026-12-01 2:00 PM', what: 'afternoon' }] }],
    settings: { rvps: [{ name: 'Alice', email: '' }], programs: [], custView: {} },
    next: 10,
  });

  // 1) Delete project on one side vs edit project on the other side: revive project AND its unmodified child rows, remove duplicate trash record.
  const delMine = JSON.parse(JSON.stringify(base)), editTheirs = JSON.parse(JSON.stringify(base));
  delMine.trash = [{
    at: '2026-12-02T00:00:00Z', by: 'A', byEmail: 'a@co.com',
    project: delMine.projects[0],
    rows: { milestones: delMine.milestones, billing: delMine.billing, actions: delMine.actions },
  }];
  delMine.projects = []; delMine.milestones = []; delMine.billing = []; delMine.actions = [];
  editTheirs.projects[0].name = 'Alpha Renamed';
  const revived = C.mergeStates(base, delMine, editTheirs);
  assert.equal(revived.state.projects.length, 1);
  assert.equal(revived.state.projects[0].name, 'Alpha Renamed');
  assert.equal(revived.state.milestones.length, 1);
  assert.equal(revived.state.billing.length, 1);
  assert.equal(revived.state.actions.length, 1);
  assert.equal(revived.state.trash.length, 0);

  // 2) Colliding new project IDs, billing->delay srcId, program IDs, custView.off, blank-email RVPs, and 12h log order.
  const m = JSON.parse(JSON.stringify(base)), t = JSON.parse(JSON.stringify(base));
  m.projects.push({ id: 10, name: 'MineProj', customer: 'Acme' });
  m.billing.push({ id: 11, pid: 10, name: 'M-Bill', amount: 100 });
  m.delays.push({ id: 12, pid: 10, kind: 'Billing', srcId: 11, item: 'M-Bill' });
  m.settings.programs = [{ id: 1, name: 'MineProg', owner: '', notes: '', pids: [10], health: 'Green', healthLog: [] }];
  m.settings.custView = { Acme: { runway: true, invoicing: false, risks: true, callout: true, delays: true, off: [10] } };
  m.settings.rvps.push({ name: 'Bob', email: '' });
  m.actions[0].history.push({ at: '2026-12-01 9:05 AM', what: 'morning' });

  t.projects.push({ id: 10, name: 'TheirProj', customer: 'Beta' });
  t.billing.push({ id: 11, pid: 10, name: 'T-Bill', amount: 200 });
  t.delays.push({ id: 12, pid: 10, kind: 'Billing', srcId: 11, item: 'T-Bill' });
  t.settings.programs = [{ id: 1, name: 'TheirProg', owner: '', notes: '', pids: [10], health: 'Green', healthLog: [] }];
  t.settings.rvps.push({ name: 'Carol', email: '' });
  t.actions[0].history.push({ at: '2026-12-01 10:05 AM', what: 'midmorning' });

  const merged = C.mergeStates(base, m, t);
  const mineProj = merged.state.projects.find((p) => p.name === 'MineProj');
  const theirProj = merged.state.projects.find((p) => p.name === 'TheirProj');
  assert.ok(mineProj && theirProj && mineProj.id !== theirProj.id);
  const mineBill = merged.state.billing.find((b) => b.name === 'M-Bill');
  const mineDelay = merged.state.delays.find((d) => d.item === 'M-Bill');
  assert.equal(mineBill.pid, mineProj.id);
  assert.equal(mineDelay.pid, mineProj.id);
  assert.equal(mineDelay.srcId, mineBill.id);
  assert.equal(merged.state.settings.programs.length, 2);
  const mineProg = merged.state.settings.programs.find((g) => g.name === 'MineProg');
  assert.deepEqual(mineProg.pids, [mineProj.id]);
  assert.deepEqual(merged.state.settings.custView.Acme.off, [mineProj.id]);
  assert.deepEqual(merged.state.settings.rvps.map((r) => r.name).sort(), ['Alice', 'Bob', 'Carol']);
  assert.deepEqual(merged.state.actions[0].history.map((h) => h.what), ['morning', 'midmorning', 'afternoon']);
});

test('mergeCopy renumbers colliding offline rows, respects trash IDs, merges subtasks, and atPath supports trash', () => {
  const cur = C.normalizeState({
    projects: [{ id: 1, name: 'P1' }],
    actions: [{ id: 10, pid: 1, title: 'Main action', subs: [{ id: 1, title: 'S1', comments: [{ at: '2026-12-01T10:00:00Z', by: 'A', text: 'first' }] }] }],
    trash: [{ at: '2026-12-01T00:00:00Z', by: 'A', project: { id: 20, name: 'Trashed' }, rows: { actions: [{ id: 21, pid: 20, title: 'Old' }] } }],
    next: 22,
  });
  const copy = C.normalizeState({
    projects: [{ id: 1, name: 'P1' }],
    actions: [
      { id: 10, pid: 1, title: 'Main action', subs: [{ id: 1, title: 'S1', comments: [{ at: '2026-12-01T11:00:00Z', by: 'B', text: 'second' }] }, { id: 2, title: 'S2', comments: [] }] },
      { id: 21, pid: 1, title: 'Collides with trash row ID' },
    ],
    risks: [{ id: 10, pid: 1, title: 'Cross-collection ID collision' }],
    next: 22,
  });
  const res = C.mergeCopy(cur, copy);
  assert.equal(res.added, 2);
  assert.equal(res.joined, 2); // 1 new subtask + 1 new subtask comment
  assert.equal(res.state.actions.length, 2);
  assert.equal(res.state.risks.length, 1);
  const trashedColl = res.state.actions.find((a) => a.title === 'Collides with trash row ID');
  assert.ok(trashedColl && trashedColl.id >= 22);
  assert.ok(res.state.risks[0].id >= 22);
  assert.equal(res.state.actions[0].subs.length, 2);
  assert.equal(res.state.actions[0].subs[0].comments.length, 2);

  // atPath reads, updates, and deletes trash entries by project.id
  assert.equal(C.atPath(res.state, ['trash', { key: '20' }]).project.name, 'Trashed');
  C.atPath(res.state, ['trash', { key: '20' }], null);
  assert.equal(res.state.trash.length, 0);
});

test('billingDelays emits billAmt, Oracle Billed=* with blank date counts as Invoiced, and mergeBilling preserves manual statuses', () => {
  const old = [
    { id: 1, name: 'M1', task: '1', event: '1', amount: 15000, forecast: '2026-12-01', actual: '', status: 'Ready to bill' },
    { id: 2, name: 'M2', task: '1', event: '2', amount: 25000, forecast: '2026-12-01', actual: '2026-11-20', status: 'Paid' },
  ];
  const parsed = C.parseFinancials({
    billing: [
      { 'Task Number': '1', 'Event Number': '1', Date: '2026-12-15', 'Bill Amt': 15000, Billed: '' },
      { 'Task Number': '1', 'Event Number': '2', Date: '', 'Bill Amt': 25000, Billed: '*' },
    ],
    revenue: null,
  }).billing;
  assert.equal(parsed[1].status, 'Invoiced');
  const delays = C.billingDelays(old, parsed);
  assert.equal(delays.length, 1);
  assert.equal(delays[0].billAmt, 15000);
  assert.equal(delays[0].revAmt, 0);
  assert.equal('impact' in delays[0], false);

  const merged = C.mergeBilling(old, parsed, ['task', 'event', 'planned', 'forecast', 'amount', 'billed']);
  const m0 = Object.assign({}, merged[0].prev, merged[0].row);
  const m1 = Object.assign({}, merged[1].prev, merged[1].row);
  assert.equal(m0.status, 'Ready to bill');
  assert.equal(m1.status, 'Paid');
  assert.equal(m1.actual, '2026-11-20');
});

test('settings, users, custViewOf and periodColumns handle security and overlapping period edge cases', () => {
  const s = C.normalizeSettings(JSON.parse('{"exportDir":"CON.","spSub":{"actions":"AUX","risks":"..Risks.."},"custView":{"__proto__":{"invoicing":true},"Acme":{"invoicing":true}},"finSrc":{"path":"javascript:alert(1)","rel":"../secret/a.xlsx","file":"a.xlsx"}}'));
  assert.equal(s.exportDir, 'Exports');
  assert.equal(s.spSub.actions, undefined);
  assert.equal(s.spSub.risks, 'Risks');
  assert.equal(({}).invoicing, undefined);
  assert.equal(s.finSrc.path, '');
  assert.equal(s.finSrc.rel, 'secret/a.xlsx');
  assert.deepEqual(C.custViewOf(s, 'toString'), Object.assign({ off: [] }, C.CUST_VIEW_DEFAULT));

  const salt = '0123456789abcdef0123456789abcdef';
  const hash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const users = C.normalizeUsers([
    { email: 'a@co.com', name: 'A', salt, hash, reset: { salt, hash, until: 'not-a-date', tries: 2 } },
    { email: 'b@co.com', name: 'B', salt, hash, reset: { salt, hash, until: '2099-01-01T00:00:00Z', tries: 3 } },
  ]);
  assert.equal(users[0].reset, undefined);
  assert.equal(users[1].reset.tries, 3);

  // Overlapping month + quarter forecast columns on the same period (2027-01): only month defaults to forecast
  const st = { fyStart: 2, fyName: 'end' };
  const cols = C.periodColumns({ headers: ['Project#', "Jan'27", "Q4'26"] }, st);
  assert.deepEqual(cols.map((c) => [c.h, c.role]), [["Jan'27", 'f'], ["Q4'26", '']]);
});


test('revenue year to date restarts each fiscal year; inception to date keeps adding; months without an actual are unknown', () => {
  const rows = [{ period: '2027-01', actual: 5 }, { period: '2026-12', actual: 10 }, { period: '2027-02', actual: 3 }, { period: '2027-03', actual: '' }];
  const m = C.revenueToDate(rows, { fyStart: 2, fyName: 'end' });
  assert.deepEqual(m.get('2027-01'), { ytd: 15, itd: 15 });
  assert.deepEqual(m.get('2027-02'), { ytd: 3, itd: 18 });
  assert.deepEqual(m.get('2027-03'), { ytd: null, itd: null });
  assert.equal(C.revenueITD(rows), 18);
});

test('full dates carry the year', () => {
  assert.equal(C.fmtDateFull('2026-12-11'), '11 Dec 2026');
  assert.equal(C.fmtDateFull(''), '');
});

test('invoice templates gain task and event numbers and lose the evidence line', () => {
  const old = 'Hello,\n\nBilling milestone: {milestone}\nAmount: {amount}\n\nMilestone evidence (acceptance / sign-off) is attached.\n\nThank you,\n{me}';
  const s = C.normalizeSettings({ invoiceBody: old });
  assert.ok(s.invoiceBody.includes('Task number: {task}\nEvent number: {event}'));
  assert.ok(!/evidence/i.test(s.invoiceBody));
  assert.ok(!/evidence/i.test(C.blankSettings ? C.blankSettings().invoiceBody : C.normalizeSettings({}).invoiceBody));
  // A template that already uses the placeholders is left as it is.
  assert.equal(C.updateInvoiceBody('Task {task}'), 'Task {task}');
});

test('project manager and delivery manager become one operations project manager', () => {
  const st = C.normalizeState({ projects: [{ id: 1, name: 'A', pm: 'Pat', pmEmail: 'pat@x.com', dm: '', dmEmail: '' }, { id: 2, name: 'B', pm: 'Old', dm: 'Dana', dmEmail: 'dana@x.com' }] });
  assert.equal(st.projects[0].dm, 'Pat'); assert.equal(st.projects[0].dmEmail, 'pat@x.com');
  assert.equal(st.projects[1].dm, 'Dana'); assert.equal(st.projects[1].pm, 'Dana'); assert.equal(st.projects[1].pmEmail, 'dana@x.com');
});
