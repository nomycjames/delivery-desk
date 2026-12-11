/*
 * Delivery Desk core helpers.
 * Pure functions with no DOM access, shared by the app (browser) and the unit tests (Node).
 * Dates are handled as local calendar dates in "YYYY-MM-DD" form, never as UTC instants.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DDCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY_MS = 864e5;
  const pad = (n) => String(n).padStart(2, '0');

  /* ---------- dates ---------- */

  /** Local Date -> "YYYY-MM-DD". */
  const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

  /** Today's local date at midnight. Always computed fresh so long-open tabs roll over at midnight. */
  function todayDate(now) {
    const d = now ? new Date(now) : new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }
  const todayISO = (now) => iso(todayDate(now));

  /** Add n days to a local date (or today) and return "YYYY-MM-DD". */
  function addDays(n, from) {
    const d = from ? parseDate(from) : todayDate();
    if (!d) return '';
    d.setDate(d.getDate() + n);
    return iso(d);
  }

  /** "YYYY-MM" for the month n months from the current month. */
  function monthFromNow(n, now) {
    const t = todayDate(now);
    const d = new Date(t.getFullYear(), t.getMonth() + n, 1);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }

  /** "YYYY-MM-DD" -> local Date, or null when empty or malformed. */
  function parseDate(s) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    // Reject calendar-invalid dates such as 2026-02-30 instead of rolling them over.
    if (isNaN(d) || d.getMonth() !== +m[2] - 1 || d.getDate() !== +m[3]) return null;
    return d;
  }

  const isDate = (s) => parseDate(s) !== null;

  /**
   * Whole days from a to b (b - a). Returns NaN when either date is missing or invalid,
   * so callers never compare against 1970.
   */
  function daysBetween(a, b) {
    const da = parseDate(a), db = parseDate(b);
    if (!da || !db) return NaN;
    return Math.round((db - da) / DAY_MS);
  }

  /** Short display date, e.g. "Dec 7". Empty string for missing dates. */
  function fmtDate(s) {
    const d = parseDate(s);
    return d ? d.toLocaleDateString('en-CA', { day: 'numeric', month: 'short' }) : '';
  }
  /** Full date with the year, e.g. "11 Dec 2026". */
  function fmtDateFull(s) {
    const d = parseDate(s);
    return d ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }

  /** Excel serial date -> {y, m, d}, honouring the 1904 date system. Uses SheetJS SSF when present. */
  function excelSerialToISO(v, date1904, SSF) {
    if (typeof v !== 'number' || !isFinite(v)) return '';
    if (SSF && SSF.parse_date_code) {
      const p = SSF.parse_date_code(v, { date1904: !!date1904 });
      if (!p || !p.y) return '';
      return p.y + '-' + pad(p.m) + '-' + pad(p.d);
    }
    // Fallback without SheetJS: whole-day arithmetic in UTC so no timezone shift applies.
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const d = new Date(base + Math.floor(v) * DAY_MS);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  /**
   * Any cell value -> "YYYY-MM-DD" or ''.
   * Handles Excel serials, ISO dates, "YYYY-MM" (first of month) and other strings parsed as local dates.
   */
  function toISODate(v, opts) {
    opts = opts || {};
    if (v === '' || v == null) return '';
    if (typeof v === 'number') return excelSerialToISO(v, opts.date1904, opts.SSF);
    if (v instanceof Date) return isNaN(v) ? '' : iso(v);
    const s = String(v).trim();
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) {
      const cand = m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
      return parseDate(cand) ? cand : '';
    }
    m = /^(\d{4})-(\d{1,2})$/.exec(s);
    if (m) return +m[2] >= 1 && +m[2] <= 12 ? m[1] + '-' + pad(m[2]) + '-01' : '';
    // Other text such as "11/17/2026" or "Nov 17 2026": Date() parses these as local time.
    const d = new Date(s);
    return isNaN(d) ? '' : iso(d);
  }

  /** Any cell value -> "YYYY-MM" or ''. */
  function toMonth(v, opts) {
    const d = toISODate(v, opts);
    return d ? d.slice(0, 7) : '';
  }

  /* ---------- text and numbers ---------- */

  const hasOwn = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  function setProp(o, k, v) {
    if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
    else o[k] = v;
  }

  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const norm = (x) => String(x == null ? '' : x).toLowerCase().replace(/[^a-z0-9]/g, '');

  /** Only clean https:// links (no embedded credentials) are ever rendered as hrefs. */
  function safeUrl(u) {
    const s = String(u || '').trim();
    if (!/^https:\/\//i.test(s)) return '';
    try {
      const parsed = new URL(s);
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? s : '';
    } catch (e) {
      return '';
    }
  }

  /** Only genuine https://*.sharepoint.com/ links without embedded credentials. */
  function safeSharePointUrl(u) {
    const s = safeUrl(u);
    if (!s) return '';
    try {
      const parsed = new URL(s);
      return /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.sharepoint\.com$/i.test(parsed.hostname) ? s : '';
    } catch (e) {
      return '';
    }
  }

  /**
   * Parse a number typed by people or exported from finance systems.
   * Handles "$1,200", "(5,000)", "-5000", "Rs. 5000", "1.200.000" and "1.234,56". Returns 0 for nothing usable.
   */
  function parseNumber(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    let s = String(v == null ? '' : v).trim();
    if (!s) return 0;
    let neg = false;
    // Accounting negatives: "(5,000)", "$(5,000)", "(5,000) USD".
    const paren = /^([^\d(]*)\((.*)\)(.*)$/.exec(s);
    if (paren) { neg = true; s = (paren[1] + paren[2] + paren[3]).trim(); }
    // A minus sign anywhere before the first digit, e.g. "-5000", "-Rs. 5000", "Rs. -5000".
    const leadM = /^[^\d]*?(?=[\d.,]*\d)/.exec(s);
    if (!leadM) return 0;
    const lead = leadM[0];
    if (lead.includes('-')) neg = !neg;
    s = s.slice(lead.length).replace(/^[.,](?=\d)/, '0.'); // keep a leading decimal point ("$.50")
    s = s.replace(/[^\d.,]/g, '');
    if (!/\d/.test(s)) return 0;
    const dots = (s.match(/\./g) || []).length, commas = (s.match(/,/g) || []).length;
    if (dots && commas) {
      // The separator that appears last is the decimal point.
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (commas) {
      s = commas > 1 || /,\d{3}$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (dots > 1) {
      s = s.replace(/\./g, '');
    }
    const n = Number(s);
    if (!isFinite(n)) return 0;
    return neg ? -n : n;
  }

  /** Whole dollars, e.g. "$1,200" or "-$500". */
  function money(n) {
    n = Math.round(Number(n) || 0);
    return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US');
  }

  /** Compact dollars for figures, e.g. "$575k", "$1.2M", "$450", "-$12k". */
  function moneyShort(n) {
    n = Number(n) || 0;
    const a = Math.abs(n), sign = n < 0 ? '-' : '';
    if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return sign + '$' + Math.round(a / 1e3) + 'k';
    return sign + '$' + Math.round(a);
  }

  /* ---------- choice values ---------- */

  const OPTIONS = {
    actionType: ['Action', 'Decision', 'Issue', 'Dependency', 'Request'],
    severity: ['Critical', 'High', 'Medium', 'Low'],
    urgency: ['High', 'Medium', 'Low'],
    actionStatus: ['New', 'Work in progress', 'Cancelled', 'Duplicate', 'Closed', 'Invalid', 'On hold'],
    share: ['Internal only', 'Shared with customer'],
    report: ['Not included', 'To', 'CC'],
    side: ['Internal', 'Customer'],
    billingStatus: ['Not started', 'Ready to bill', 'Invoiced', 'Paid', 'At risk'],
    revenueStatus: ['On track', 'At risk', 'Slipped', 'Recognized'],
    milestoneStatus: ['Not started', 'In progress', 'Complete', 'Delayed'],
    riskArea: ['Revenue', 'Billing', 'Schedule', 'Scope', 'Quality', 'Resourcing'],
    level: ['High', 'Medium', 'Low'],
    riskStatus: ['Open', 'Mitigating', 'Closed'],
    delayArea: ['Milestone', 'Billing', 'Revenue', 'Action', 'Other'],
    delayReason: ['Not set', 'Customer', 'Delayed delivery by R&D', 'Scope change', 'Third party', 'Resourcing', 'Requirement gap', 'Commercials / approvals'],
    projectType: ['POC', 'CC/Manual', 'Ratable'],
    health: ['Green', 'Amber', 'Red'],
    activityType: ['Installation', 'Configuration', 'Integration', 'Testing', 'Upgrade', 'Migration', 'Maintenance', 'Support', 'Other'],
    activityStatus: ['Planned', 'In progress', 'Done', 'On hold', 'Cancelled'],
    handoverStatus: ['Not started', 'In progress', 'Complete'],
    subStatus: ['Open', 'In progress', 'Done', 'Cancelled'],
  };
  const SYSTEM_TYPES = ['Lab', 'Staging', 'Production', 'DR', 'Other'];
  const DEFAULT_SYSTEMS = [{ name: 'Lab', type: 'Lab' }, { name: 'Staging', type: 'Staging' }, { name: 'Production', type: 'Production' }];
  /** Guess an environment type from its name: "Lab 2" is a lab, "Prod-East" is production. */
  const systemType = (name) => {
    const n = norm(name);
    return /^(prod|live)/.test(n) || n.includes('production') ? 'Production' : /^(stag|preprod|uat|test|qa)/.test(n) || n.includes('staging') ? 'Staging'
      : /^(lab|dev|sandbox|poc)/.test(n) ? 'Lab' : /^(dr|disaster)/.test(n) ? 'DR' : 'Other';
  };
  /** Systems are named environments with a type, e.g. { name: 'Lab 2', type: 'Lab' }. Older data held names only. */
  function normalizeSystems(v) {
    const raw = Array.isArray(v) ? v : String(v || '').split(/[\n;,]/);
    const out = [];
    for (const x of raw) {
      const name = String(x && typeof x === 'object' ? x.name : x || '').trim().slice(0, 80);
      if (!name || out.some((o) => norm(o.name) === norm(name))) continue;
      const type = x && typeof x === 'object' && SYSTEM_TYPES.includes(x.type) ? x.type : systemType(name);
      out.push({ name, type });
    }
    return out;
  }
  const DEFAULT_HANDOVER = [
    'Signed contract / SOW shared with delivery', 'Purchase order received', 'Scope, deliverables and exclusions walked through',
    'Commercials: price, billing milestones and payment terms', 'Customer contacts and escalation path', 'Solution design and bill of materials',
    'Assumptions, dependencies and open risks from the sales cycle', 'Acceptance criteria agreed', 'Resource plan and delivery manager assigned',
    'Lab and system access requested', 'Support and warranty model confirmed', 'Internal kick-off held', 'Customer kick-off scheduled',
  ].join('\n');
  const DEFAULT_INVOICE_SUBJECT = 'Invoice request: {project} – {milestone} ({amount})';
  const DEFAULT_INVOICE_BODY = [
    'Hello,', '', 'Please raise the invoice below.', '',
    'Customer: {customer}', 'Project: {project}', 'Oracle project number: {oracle}', 'Customer PO: {po}',
    'Billing milestone: {milestone}', 'Task number: {task}', 'Event number: {event}', 'Amount: {amount}', 'Milestone date: {due}', '',
    'Thank you,', '{me}',
  ].join('\n');
  /**
   * Bring a saved invoice template up to date: drop the "evidence is attached" line and add the task and event
   * numbers after the billing milestone line when the template does not use them yet.
   */
  function updateInvoiceBody(body) {
    let b = String(body || '').replace(/^[ \t]*Milestone evidence \(acceptance \/ sign-off\) is attached\.[ \t]*\r?\n(?:[ \t]*\r?\n)?/m, '');
    if (!/\{task\}|\{event\}/.test(b)) b = b.replace(/^(Billing milestone: \{milestone\})[ \t]*$/m, '$1\nTask number: {task}\nEvent number: {event}');
    return b;
  }

  // Common words people use for each option. Only used when that option exists in the list.
  const SYNONYMS = {
    'Done': ['done', 'closed', 'complete', 'completed', 'finished', 'resolved'],
    'Complete': ['complete', 'completed', 'done', 'finished', 'closed'],
    'In progress': ['inprogress', 'wip', 'ongoing', 'started', 'active'],
    'New': ['new', 'open', 'notstarted', 'raised', 'todo'],
    'Work in progress': ['inprogress', 'wip', 'ongoing', 'started', 'active', 'workinprogress'],
    'Closed': ['closed', 'done', 'complete', 'completed', 'resolved', 'finished'],
    'On hold': ['onhold', 'hold', 'paused', 'blocked', 'parked'],
    'Duplicate': ['duplicate', 'dup', 'dupe'],
    'Invalid': ['invalid', 'notvalid', 'rejected', 'notanissue'],
    'Shared with customer': ['yes', 'y', 'true', 'shared', 'customer', 'external', 'customerfacing', 'visible'],
    'Internal only': ['no', 'n', 'false', 'internal', 'private', 'hidden'],
    'Invoiced': ['invoiced', 'billed', 'done', 'complete', 'completed'],
    'Paid': ['paid', 'received', 'collected'],
    'Cancelled': ['cancelled', 'canceled', 'dropped'],
    'Recognized': ['recognized', 'recognised', 'booked'],
    'Customer': ['customer', 'client', 'external'],
    'Internal': ['internal', 'us', 'ours', 'vendor'],
    'Delayed delivery by R&D': ['rd', 'randd', 'rnd', 'technical', 'engineering', 'product', 'development', 'delayeddelivery'],
    'Resourcing': ['resourcing', 'resources', 'internalresourcing', 'staffing'],
    'Third party': ['thirdparty', '3rdparty', 'vendor', 'supplier', 'partner'],
    'Commercials / approvals': ['commercialapprovals', 'commercial', 'commercials', 'approvals', 'approval'],
    'Requirement gap': ['requirementgap', 'requirements', 'requirement', 'gap'],
  };
  /** Root causes renamed in December 2026. */
  const LEGACY_REASON = { 'Customer dependency': 'Customer', 'Internal resourcing': 'Resourcing', 'Technical': 'Delayed delivery by R&D', 'Commercial / approvals': 'Commercials / approvals' };

  /** Map a free-text value onto one of opts, or return def. Never returns a value outside opts. */
  function pick(v, opts, def) {
    const n = norm(v);
    if (!n) return def;
    const exact = opts.find((o) => norm(o) === n);
    if (exact) return exact;
    for (const o of opts) if ((SYNONYMS[o] || []).includes(n)) return o;
    const prefix = opts.find((o) => norm(o).startsWith(n));
    return prefix || def;
  }

  /** Several values typed in one cell ("Revenue; Schedule", "Billing, Scope"), each mapped onto opts, joined with "; ". */
  function pickMany(v, opts, def) {
    const out = String(v == null ? '' : v).split(/\s*[;,\/\n]\s*|\s+and\s+|\s*&\s*/i).map((x) => pick(x, opts, '')).filter((x, i, a) => x && a.indexOf(x) === i);
    return out.length ? out.join('; ') : def;
  }

  /* ---------- workbook parsing ---------- */

  const BILLING_HEADERS = {
    name: ['milestone', 'billingmilestone', 'name', 'description', 'item'],
    task: ['tasknumber', 'taskno', 'tasknum', 'task', 'projecttask', 'tasknbr'],
    event: ['eventnumber', 'eventno', 'eventnum', 'event', 'billingevent', 'eventnbr'],
    amount: ['amount', 'billamt', 'billamount', 'billingamt', 'value', 'billingamount', 'invoiceamount'],
    planned: ['planned', 'planneddate', 'plannedbilldate', 'baseline', 'baselinedate', 'plan', 'date', 'billdate', 'eventdate'],
    forecast: ['forecast', 'forecastdate', 'forecastbilldate'],
    actual: ['actual', 'actualdate', 'invoiced', 'invoicedate', 'invoicedon', 'actualbilldate', 'billedon'],
    status: ['status', 'state'],
    owner: ['owner', 'billingowner'],
    ownerEmail: ['owneremail', 'billingowneremail', 'email', 'emailaddress'],
    notes: ['comments', 'comment', 'notes', 'remarks', 'note', 'billingcomments'],
    // Oracle Projects billing event exports: Billed holds * once the event has been billed; anything else is not billed yet.
    billed: ['billed', 'billedflag'],
  };
  /**
   * Green, Amber or Red from a billing comment. Oracle event comments read like "Software.Site, City.G.note" or
   * "..R.note": the G, A or R is the dot-separated part that is a single letter, or the comment's first letter
   * when it is followed by a separator ("A - waiting on PO"). No letter means Green.
   */
  function ragFromComment(v) {
    const s = String(v == null ? '' : v).trim();
    const m = /^([GAR])\s*(?:[.:;,\-]|$)/i.exec(s); // "A - waiting", not "A delay"
    const seg = m ? m[1] : (s.split('.').map((x) => x.trim()).find((x) => /^[GAR]$/i.test(x)) || '');
    return { G: 'Green', A: 'Amber', R: 'Red' }[seg.toUpperCase()] || 'Green';
  }
  const isBilledMark = (v) => String(v == null ? '' : v).trim() === '*';
  /** A billing line's name: its milestone name, or built from its Oracle task and event numbers. */
  function billingName(o) {
    const n = String(o.name == null ? '' : o.name).trim();
    if (n) return n;
    const t = String(o.task == null ? '' : o.task).trim(), e = String(o.event == null ? '' : o.event).trim();
    return [t ? 'Task ' + t : '', e ? 'Event ' + e : ''].filter(Boolean).join(' · ');
  }
  /** Key that matches a billing line between uploads: task and event numbers when the sheet has them, else the name. */
  const billingKey = (r) => (String(r.task || '').trim() || String(r.event || '').trim() ? 'te:' + norm(r.task) + '|' + norm(r.event) : 'n:' + norm(r.name));
  const REVENUE_HEADERS = {
    period: ['month', 'period'],
    planned: ['planned', 'plannedrevenue', 'plan', 'budget'],
    forecast: ['forecast', 'forecastrevenue'],
    actual: ['actual', 'actualrevenue', 'recognized'],
    status: ['status', 'state'],
  };
  const ACTION_HEADERS = {
    title: ['action', 'actionitem', 'actionitems', 'item', 'description', 'task', 'title', 'subject'],
    type: ['type', 'itemtype', 'category'],
    severity: ['severity', 'sev', 'impact'],
    urgency: ['urgency', 'priority', 'urgent'],
    org: ['ownerorganization', 'ownerorganisation', 'ownerorg', 'organization', 'organisation', 'org', 'company'],
    group: ['responsiblegroup', 'group', 'team', 'responsibleteam'],
    owner: ['owners', 'owner', 'responsibleresource', 'resource', 'assignedto', 'assignee', 'responsible', 'actionowner'],
    ownerEmail: ['owneremails', 'owneremail', 'email', 'emailaddress', 'assigneeemail', 'actionowneremail', 'resourceemail'],
    side: ['side', 'party', 'customerinternal', 'ownedby'],
    share: ['customerview', 'visibility', 'shared', 'sharewithcustomer', 'customervisible', 'customerfacing', 'share'],
    created: ['created', 'createddate', 'creationdate', 'dateraised', 'raised', 'raisedon', 'opened', 'dateopened', 'datecreated'],
    due: ['due', 'duedate', 'targetdate', 'deadline', 'dueon', 'target'],
    status: ['status', 'state'],
  };

  const RISK_HEADERS = {
    title: ['risk', 'riskdescription', 'description', 'title', 'item'],
    area: ['impactarea', 'area', 'category'],
    prob: ['probability', 'likelihood', 'prob'],
    impact: ['impact', 'severity'],
    mitigation: ['mitigation', 'mitigationplan', 'response', 'plan'],
    owner: ['owner', 'riskowner', 'responsible'],
    status: ['status', 'state'],
    share: ['customerview', 'visibility', 'shared', 'sharewithcustomer', 'customervisible', 'customerfacing', 'share'],
  };

  /** Subtasks sheet: one row per subtask, naming its parent action item or risk by title. */
  const SUB_HEADERS = {
    parent: ['parent', 'parentaction', 'parentrisk', 'parentitem', 'subtaskof', 'action', 'actionitem', 'risk'],
    title: ['subtask', 'subtasks', 'subtaskname', 'subtasktitle', 'task'],
    owner: ['owner', 'owners', 'assignedto', 'assignee', 'responsible'],
    due: ['due', 'duedate', 'targetdate', 'deadline'],
    status: ['status', 'state'],
    share: ['customerview', 'visibility', 'shared', 'sharewithcustomer', 'customervisible', 'customerfacing', 'share'],
  };

  /** Match sheet headers to fields. Returns {map: header->field, rows: [{field: value}], unused: [header]}. */
  function mapRows(rows, headers) {
    const hs = Object.keys((rows && rows[0]) || {});
    const map = {};
    const used = new Set();
    for (const h of hs) {
      const n = norm(h);
      for (const [field, aliases] of Object.entries(headers)) {
        if (!used.has(field) && aliases.includes(n)) { setProp(map, h, field); used.add(field); break; }
      }
    }
    const out = (rows || []).map((r) => {
      const o = {};
      for (const [h, field] of Object.entries(map)) o[field] = hasOwn(r, h) ? r[h] : '';
      return o;
    });
    return { map, rows: out, fields: used, unused: hs.filter((h) => !hasOwn(map, h)) };
  }

  const isBlank = (v) => v === '' || v == null;

  /** A trimmed email address, or '' when the value doesn't look like one. */
  const emailOrBlank = (v) => { const e = String(v == null ? '' : v).trim(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : ''; };
  /** Several addresses typed with ; , or spaces, kept valid and joined with "; ". */
  const emailList = (v) => String(v == null ? '' : v).split(/[;,\s]+/).map(emailOrBlank).filter((e, i, a) => e && a.indexOf(e) === i).join('; ');
  /** Several owners typed with ; or , (names can hold spaces). */
  const ownerList = (v) => String(v == null ? '' : v).split(/[;,]/).map((x) => x.trim()).filter(Boolean);

  /* ---------- Microsoft Project plan (Excel export) ---------- */
  const PLAN_HEADERS = {
    id: ['id', 'uniqueid', 'taskid', 'wbs', 'planid'],
    name: ['taskname', 'name', 'task', 'milestonename', 'title', 'milestone'],
    phase: ['phase', 'stage', 'workstream', 'group', 'summarytask'],
    status: ['status'],
    owner: ['owner', 'resourcenames', 'resource', 'assignedto'],
    ownerEmail: ['owneremail', 'email'],
    start: ['start', 'startdate'],
    finish: ['finish', 'finishdate', 'end', 'enddate', 'forecast'],
    baseline: ['baselinefinish', 'baseline', 'baselineenddate', 'plannedfinish', 'planned'],
    actual: ['actualfinish', 'actual', 'actualenddate'],
    pct: ['complete', 'percentcomplete', 'pctcomplete', 'percentagecomplete'],
    milestone: ['milestoneflag', 'milestone', 'ismilestone'],
    summary: ['summaryflag', 'summary', 'issummary'],
    outline: ['outlinelevel', 'level', 'outline'],
    duration: ['duration'],
  };
  /**
   * Read milestones from Microsoft Project's Excel export (File > Export > Excel, or Save As .xlsx).
   * Rows flagged Milestone = Yes (or with zero duration when there is no Milestone column) become milestones; the nearest
   * summary task above names the phase. Planned = Baseline Finish (or Finish), forecast = Finish, actual = Actual Finish.
   */
  function parsePlan(rows, opts) {
    opts = opts || {};
    const dateOpts = { date1904: opts.date1904, SSF: opts.SSF };
    const m = mapRows(rows, PLAN_HEADERS);
    if (!m.fields.has('name') || !(m.fields.has('finish') || m.fields.has('baseline'))) throw new Error('Expected a task or milestone name column and a Finish (forecast) or Baseline (planned) date column');
    // which: 'flag' = rows flagged as milestones (or zero duration); 'all' = every task that isn't a summary row.
    const all = opts.which === 'all';
    const yes = (v) => /^(yes|y|true|1)$/i.test(String(v == null ? '' : v).trim());
    const zeroDur = (v) => /^0(\.0+)?\s*(d|day|days|edays|w|wks|h|hrs|mo|mons)?\??$/i.test(String(v == null ? '' : v).trim());
    const phases = []; // phases[level] = summary task name
    const out = [];
    for (const o of m.rows) {
      const name = String(o.name == null ? '' : o.name).trim();
      if (!name) continue;
      const level = Number(o.outline) || 1;
      if (m.fields.has('summary') ? yes(o.summary) : false) { phases[level] = name; phases.length = level + 1; continue; }
      const isMs = all || (m.fields.has('milestone') ? yes(o.milestone) : m.fields.has('duration') ? zeroDur(o.duration) : true);
      if (!isMs) continue;
      const base = toISODate(o.baseline, dateOpts), finish = toISODate(o.finish, dateOpts) || base, act = toISODate(o.actual, dateOpts);
      let pct = o.pct;
      if (typeof pct === 'number' && pct > 0 && pct <= 1 && !/%/.test(String(pct))) pct = Math.round(pct * 100); // 0.5 from a % cell
      pct = parseNumber(String(pct == null ? '' : pct).replace('%', ''));
      const given = String(o.status == null ? '' : o.status).trim();
      const st = given ? pick(given, OPTIONS.milestoneStatus, '') : '';
      const done = !!act || pct === 100 || st === 'Complete';
      let phase = String(o.phase == null ? '' : o.phase).trim();
      if (!phase) for (let l = Math.min(level - 1, phases.length - 1); l >= 0; l--) if (phases[l]) { phase = phases[l]; break; }
      const row = { phase, name, planned: base || finish, forecast: finish, actual: act || (done ? finish : ''),
        status: st || (done ? 'Complete' : pct > 0 ? 'In progress' : 'Not started') };
      const id = String(o.id == null ? '' : o.id).trim();
      if (id) row.planId = id.slice(0, 40);
      if (m.fields.has('owner') && String(o.owner || '').trim()) row.owner = String(o.owner).trim();
      if (m.fields.has('ownerEmail') && emailOrBlank(o.ownerEmail)) row.ownerEmail = emailOrBlank(o.ownerEmail);
      out.push(row);
    }
    return { milestones: out, columns: m.map };
  }
  /**
   * Match plan milestones to existing ones: by the plan's task ID first, then by name, so a renamed task in an updated
   * plan still updates its milestone. Returns changes to apply and the existing milestones the plan no longer has
   * (missing); does not mutate.
   */
  function mergePlan(existing, incoming) {
    const byId = new Map(existing.filter((x) => x.planId).map((x) => [String(x.planId), x]));
    const byName = new Map(existing.map((x) => [norm(x.name), x]));
    const updates = [], adds = [], matched = new Set();
    for (const n of incoming) {
      let cur = n.planId && byId.get(String(n.planId));
      const byPlanId = !!cur && !matched.has(cur);
      if (!byPlanId) cur = byName.get(norm(n.name));
      if (!cur || matched.has(cur)) { adds.push(n); continue; }
      matched.add(cur);
      const ch = {};
      // The name changes only when the task ID matched (a renamed task); a name match keeps the existing spelling.
      for (const k of [byPlanId ? 'name' : '', 'phase', 'planned', 'forecast', 'actual', 'status', 'planId', 'owner', 'ownerEmail']) if (k && n[k] && n[k] !== cur[k]) ch[k] = n[k];
      if (Object.keys(ch).length) updates.push({ row: cur, changes: ch });
    }
    return { updates, adds, missing: existing.filter((x) => !matched.has(x)) };
  }

  /* ---------- any finance sheet, read through a column mapping the user picks ----------
   * The sheet's layout is never assumed: the user picks the header row, the project column and value, and either
   * a month column with value columns ("one row per month") or label rows with months across the columns. */
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  /** A month from a header or cell: Excel dates, "Jan-27", "Jan 2027", "January '27", "2027-01", "01/2027". Else ''. */
  function monthOf(v, opts) {
    if (v === '' || v == null) return '';
    if (typeof v === 'number') return v > 20000 && v < 80000 ? excelSerialToISO(v, opts && opts.date1904, opts && opts.SSF).slice(0, 7) : '';
    if (v instanceof Date) return isNaN(v) ? '' : iso(v).slice(0, 7);
    const s = String(v).trim().toLowerCase();
    let m = /^([a-z]{3})[a-z]*\.?[\s\-'\/.,]*(\d{2}|\d{4})$/.exec(s);
    if (m && MONTHS.includes(m[1])) return (m[2].length === 2 ? '20' + m[2] : m[2]) + '-' + pad(MONTHS.indexOf(m[1]) + 1);
    m = /^(\d{4})[-\/.](\d{1,2})(?:[-\/.]\d{1,2})?$/.exec(s);
    if (m && +m[2] >= 1 && +m[2] <= 12) return m[1] + '-' + pad(m[2]);
    m = /^(\d{1,2})[-\/.](\d{4})$/.exec(s);
    if (m && +m[1] >= 1 && +m[1] <= 12) return m[2] + '-' + pad(m[1]);
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s); // US (MM/DD/YYYY) or international (DD/MM/YYYY)
    if (m) {
      const a = +m[1], b = +m[2];
      if (a >= 1 && a <= 12 && b >= 1 && b <= 31) return m[3] + '-' + pad(a);
      if (b >= 1 && b <= 12 && a >= 1 && a <= 31) return m[3] + '-' + pad(b);
    }
    return '';
  }
  const cellText = (v) => String(v == null ? '' : v).trim();
  /** The likely header row (0-based) of a sheet read as arrays: the first of the top 30 rows with the most text cells. */
  function guessHeaderRow(aoa) {
    let best = 0, score = -1;
    (aoa || []).slice(0, 30).forEach((r, i) => {
      const n = (r || []).filter((v) => typeof v === 'string' && v.trim()).length + (r || []).filter((v) => monthOf(v)).length;
      if (n > score + 1) { best = i; score = n; }
    });
    return best;
  }
  /** Headers (made unique, blanks named "Column B") and rows as objects, from the chosen header row. */
  function sheetTable(aoa, headerRow) {
    const hr = (aoa && aoa[headerRow]) || [];
    const width = Math.max(hr.length, ...((aoa || []).slice(headerRow + 1, headerRow + 200).map((r) => (r || []).length)), 0);
    const seen = new Map(), headers = [], raw = [];
    for (let i = 0; i < width; i++) {
      const v = hr[i];
      let h = cellText(v instanceof Date ? iso(v) : v);
      if (!h) { let n = i, c = ''; do { c = String.fromCharCode(65 + (n % 26)) + c; n = Math.floor(n / 26) - 1; } while (n >= 0); h = 'Column ' + c; }
      const count = seen.get(h) || 0;
      if (count) { seen.set(h, count + 1); h += ' (' + (count + 1) + ')'; } else seen.set(h, 1);
      headers.push(h); raw.push(v);
    }
    const rows = (aoa || []).slice(headerRow + 1).filter((r) => r && r.some((v) => cellText(v))).map((r) => {
      const o = {};
      headers.forEach((h, i) => { setProp(o, h, r[i] == null ? '' : r[i]); });
      return o;
    });
    return { headers, raw, rows };
  }
  /** Up to max distinct non-blank values of a column, in sheet order. */
  function distinctValues(rows, col, max) {
    const out = [], seen = new Set();
    for (const r of rows || []) {
      const v = cellText(hasOwn(r, col) ? r[col] : '');
      if (v && !seen.has(v)) { seen.add(v); out.push(v); if (out.length >= (max || 500)) break; }
    }
    return out;
  }
  /** Headers that are months, for the "months across the columns" layout. */
  function monthColumns(table, opts) {
    return table.headers.map((h, i) => ({ h, period: monthOf(table.raw[i], opts) || monthOf(h, opts) })).filter((x) => x.period);
  }
  const lastDay = (period) => { const [y, m] = String(period || '').split('-').map(Number); return y && m >= 1 && m <= 12 ? iso(new Date(y, m, 0)) : ''; };
  const monthName = (period) => { const [y, m] = String(period || '').split('-').map(Number); return y && m >= 1 && m <= 12 ? MONTHS[m - 1][0].toUpperCase() + MONTHS[m - 1].slice(1) + ' ' + y : String(period || ''); };
  const FINMAP_KEYS = ['sheet', 'projCol', 'projVal', 'monthCol', 'billF', 'billA', 'revF', 'revA', 'nameCol', 'labelCol', 'billLabel', 'revLabel'];
  /** A saved column mapping, kept to plain short strings; null when there is none. */
  function normalizeFinMap(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const m = { headerRow: Math.max(0, Math.min(200, parseInt(raw.headerRow, 10) || 0)), layout: ['columns', 'periods'].includes(raw.layout) ? raw.layout : 'rows' };
    for (const k of FINMAP_KEYS) m[k] = String(raw[k] == null ? '' : raw[k]).slice(0, 200);
    // Periods across the columns: which column is a forecast ('f'), an actual ('a') or not read (''). null = the suggested choice.
    m.qCols = null;
    if (raw.qCols && typeof raw.qCols === 'object') {
      m.qCols = {};
      for (const [h, v] of Object.entries(raw.qCols).slice(0, 400)) if (!UNSAFE_KEYS.has(h) && h.length <= 200) m.qCols[h] = v === 'f' || v === 'a' ? v : '';
    }
    return m;
  }
  /** Whether a mapping reads billing and/or revenue. */
  function finReads(map) {
    if (!map) return { billing: true, revenue: true };
    return {
      billing: map.layout === 'periods' ? false : map.layout === 'columns' ? !!(map.labelCol && map.billLabel) : !!(map.billF || map.billA),
      revenue: map.layout === 'periods' ? true : map.layout === 'columns' ? !map.labelCol || !!map.revLabel : !!(map.revF || map.revA),
    };
  }

  /**
   * The period a column header names: a month ("Nov'26", "Nov'26 Act'l", "Dec 2026") or a quarter ("Q4'26",
   * "Q4'26 Forecasted Revenue (USD)", "Q1 FY27"). A quarter written Qn'YY is read the way finance sheets write it:
   * YY is the calendar year the quarter starts in (with Q1 starting in February, Q4'26 is Nov 2026 to Jan 2027).
   * "Qn FYyy" follows the fiscal year naming in Settings. Quarter amounts belong to the quarter's last month.
   * Returns {period: 'YYYY-MM', kind: 'm'|'q', from, to} or null.
   */
  function periodOfHeader(h, settings) {
    const s = String(h == null ? '' : h).replace(/\s*\(\d+\)$/, '').toLowerCase();
    const st = settings || DEFAULT_FY, start = st.fyStart >= 1 && st.fyStart <= 12 ? st.fyStart : DEFAULT_FY.fyStart;
    let m = /\bq([1-4])\s*(?:['’`]\s*|\s+)?(fy\s*)?['’`]?\s*(\d{4}|\d{2})\b/.exec(s);
    if (m) {
      const q = +m[1], yy = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      const mi = (start - 1) + (q - 1) * 3; // month index of the quarter's first month, counted from January of the fiscal start year
      let first;
      if (m[2]) {
        // "Q1 FY27": the fiscal year's name follows Settings (named by the year it ends, unless set to the year it starts).
        const fyStartYear = st.fyName === 'start' || start === 1 ? yy : yy - 1;
        first = new Date(fyStartYear, mi, 1);
      } else first = new Date(yy, mi % 12, 1); // "Q4'26": the quarter starts in 2026
      const last = new Date(first.getFullYear(), first.getMonth() + 2, 1);
      const per = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1);
      return { period: per(last), kind: 'q', from: per(first), to: per(last) };
    }
    m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*['’`\-\/ ]?\s*(\d{4}|\d{2})\b/.exec(s);
    if (m) { const per = (m[2].length === 2 ? '20' + m[2] : m[2]) + '-' + pad(MONTHS.indexOf(m[1]) + 1); return { period: per, kind: 'm', from: per, to: per }; }
    return null;
  }
  /**
   * Columns of a one-row-per-project sheet that hold amounts by period, with a suggested role: forecast ('f'),
   * actual ('a', the header says actual) or not read (''). Hours, backlog, budget, percent, variance and
   * inception-to-date columns are not read by default. When some period columns say Revenue, only those are read,
   * in USD when both USD and PO currency columns exist.
   */
  function periodColumns(table, settings) {
    const cols = table.headers.map((h) => ({ h, p: periodOfHeader(h, settings) })).filter((x) => x.p);
    const skip = /hour|hrs|backlog|budget|%|variance|\bitd\b|poc|qty|quantity|count/i;
    const hasRev = cols.some((x) => /revenue|\brev\b/i.test(x.h) && !skip.test(x.h.replace(/poc/ig, '')));
    const hasUsd = cols.some((x) => /revenue/i.test(x.h) && /usd/i.test(x.h));
    const out = cols.map(({ h, p }) => {
      let role = /\bact|actual/i.test(h) ? 'a' : 'f';
      if (skip.test(h)) role = '';
      if (hasRev && !/revenue|\brev\b/i.test(h)) role = '';
      if (hasUsd && /po\s*currency/i.test(h)) role = '';
      return Object.assign({ h, role }, p);
    });
    // Avoid double-counting when a sheet has both monthly columns and a quarter total for the same period & role.
    const monthRoles = new Set(out.filter((c) => c.kind === 'm' && c.role).map((c) => c.period + '|' + c.role));
    for (const c of out) if (c.kind === 'q' && c.role && monthRoles.has(c.period + '|' + c.role)) c.role = '';
    return out;
  }
  /**
   * Read billing and revenue for one project through a mapping:
   * {headerRow, projCol, projVal, layout: 'rows'|'columns', monthCol, billF, billA, revF, revA, nameCol, labelCol, billLabel, revLabel}.
   * Returns {billing: [billing rows], revenue: [{period, forecast, actual}], matched: rows for the project}.
   * Billing becomes one row per month (named by the milestone column when mapped), due on the month's last day.
   */
  function readMapped(aoa, map, opts) {
    opts = opts || {};
    const t = sheetTable(aoa, Number(map.headerRow) || 0);
    const mine = t.rows.filter((r) => !map.projCol || norm(r[map.projCol]) === norm(map.projVal));
    if (map.projCol && !mine.length) throw new Error(`No rows where “${map.projCol}” is “${map.projVal}”`);
    const bill = new Map(), rev = new Map(); // key -> {period, name, f, a}
    const num = (v) => (cellText(v) === '' ? null : parseNumber(v));
    const addTo = (m, key, period, name, f, a) => {
      if (f == null && a == null) return;
      const x = m.get(key) || { period, name, f: null, a: null };
      if (f != null) x.f = (x.f || 0) + f;
      if (a != null) x.a = (x.a || 0) + a;
      m.set(key, x);
    };
    if (map.layout === 'periods') {
      const cols = periodColumns(t, opts.fy).map((c) => Object.assign(c, { role: map.qCols && hasOwn(map.qCols, c.h) ? map.qCols[c.h] : c.role })).filter((c) => c.role);
      if (!cols.length) throw new Error('Choose at least one column to read as a forecast or an actual');
      for (const r of mine) for (const c of cols) {
        const v = num(r[c.h]);
        if (v == null) continue;
        addTo(rev, c.period, c.period, '', c.role === 'f' ? v : null, c.role === 'a' ? v : null);
      }
    } else if (map.layout === 'columns') {
      const months = monthColumns(t, opts);
      if (!months.length) throw new Error('No month columns were found in the header row');
      for (const r of mine) {
        const lab = map.labelCol ? norm(r[map.labelCol]) : '';
        const isB = map.labelCol ? !!map.billLabel && lab === norm(map.billLabel) : false;
        const isR = map.labelCol ? !!map.revLabel && lab === norm(map.revLabel) : true;
        for (const c of months) {
          const v = num(r[c.h]);
          if (v == null) continue;
          if (isB) addTo(bill, c.period, c.period, '', v, null);
          if (isR) addTo(rev, c.period, c.period, '', v, null);
        }
      }
    } else {
      if (!map.monthCol) throw new Error('Pick the month column');
      for (const r of mine) {
        const period = monthOf(r[map.monthCol], opts);
        if (!period) continue;
        const name = map.nameCol ? cellText(r[map.nameCol]) : '';
        if (map.billF || map.billA) addTo(bill, period + '|' + norm(name), period, name, map.billF ? num(r[map.billF]) : null, map.billA ? num(r[map.billA]) : null);
        if (map.revF || map.revA) addTo(rev, period, period, '', map.revF ? num(r[map.revF]) : null, map.revA ? num(r[map.revA]) : null);
      }
    }
    const billing = [...bill.values()].filter((x) => (x.f || 0) || (x.a || 0)).sort((a, b) => a.period.localeCompare(b.period)).map((x) => {
      const done = !!x.a;
      return { name: x.name || 'Billing ' + monthName(x.period), amount: done ? x.a : x.f || 0, planned: lastDay(x.period), forecast: lastDay(x.period),
        actual: done ? lastDay(x.period) : '', status: done ? 'Invoiced' : 'Not started', owner: opts.defaultOwner || '', ownerEmail: opts.defaultOwnerEmail || '' };
    });
    const revenue = [...rev.values()].sort((a, b) => a.period.localeCompare(b.period))
      .map((x) => ({ period: x.period, forecast: x.f == null ? (x.a || 0) : x.f, actual: x.a == null ? '' : x.a }));
    return { billing, revenue, matched: mine.length };
  }

  /**
   * Parse a project's Billing and Revenue sheets into new rows without touching app state.
   * sheets: {billing: rows|null, revenue: rows|null} from sheet_to_json({raw:true, defval:''}).
   * Throws an Error with a readable message when a sheet is unusable.
   */
  function parseFinancials(sheets, opts) {
    opts = opts || {};
    const dateOpts = { date1904: opts.date1904, SSF: opts.SSF };
    const result = { billing: null, revenue: null };
    if (!sheets.billing && !sheets.revenue) throw new Error('No sheet named Billing or Revenue was found');
    if (sheets.billing) {
      const m = mapRows(sheets.billing, BILLING_HEADERS);
      if (sheets.billing.length && !m.fields.has('name') && !m.fields.has('task') && !m.fields.has('event')) throw new Error('The Billing sheet needs a Milestone column, or Task Number and Event Number columns');
      result.billing = m.rows
        .filter((o) => billingName(o))
        .map((o) => {
          const planned = toISODate(o.planned, dateOpts);
          const billed = isBilledMark(o.billed);
          // A billed event counts as invoiced on its event date when the sheet has no invoice date.
          const actual = toISODate(o.actual, dateOpts) || (billed && isBlank(o.status) ? planned : '');
          return {
            name: billingName(o),
            task: String(o.task == null ? '' : o.task).trim(),
            event: String(o.event == null ? '' : o.event).trim(),
            notes: String(o.notes == null ? '' : o.notes).trim(),
            rag: ragFromComment(o.notes),
            amount: parseNumber(o.amount),
            planned,
            forecast: toISODate(o.forecast, dateOpts) || planned,
            actual,
            owner: String(o.owner == null ? '' : o.owner).trim() || opts.defaultOwner || '',
            ownerEmail: emailOrBlank(o.ownerEmail) || opts.defaultOwnerEmail || '',
            status: !isBlank(o.status) ? pick(o.status, OPTIONS.billingStatus, 'Not started') : (actual || billed) ? 'Invoiced' : 'Not started',
          };
        });
      result.billingColumns = { fields: [...m.fields], map: m.map, unused: m.unused };
    }
    if (sheets.revenue) {
      const m = mapRows(sheets.revenue, REVENUE_HEADERS);
      if (sheets.revenue.length && !m.fields.has('period')) throw new Error('The Revenue sheet needs a Month column');
      result.revenue = m.rows
        .map((o) => {
          const period = toMonth(o.period, dateOpts);
          if (!period) return null;
          const planned = parseNumber(o.planned), forecast = parseNumber(o.forecast);
          const actual = isBlank(o.actual) ? '' : parseNumber(o.actual);
          const status = !isBlank(o.status)
            ? pick(o.status, OPTIONS.revenueStatus, 'On track')
            : actual !== '' ? 'Recognized' : forecast < planned ? 'At risk' : 'On track';
          return { period, planned, forecast, actual, status };
        })
        .filter(Boolean);
    }
    return result;
  }

  /** Parse an action-item sheet. Returns {items, map, unused}. */
  function parseActions(rows, opts) {
    opts = opts || {};
    const dateOpts = { date1904: opts.date1904, SSF: opts.SSF };
    const m = mapRows(rows, ACTION_HEADERS);
    if (!m.fields.has('title')) throw new Error('No column called Action, Item, Task or Description was found');
    const today = opts.today || todayISO();
    const orgName = opts.orgName || DEFAULT_ORG, customer = opts.customer || '';
    const str = (v) => String(v == null ? '' : v).trim();
    const items = m.rows
      .filter((o) => str(o.title))
      .map((o) => {
        let org = str(o.org);
        const no = norm(org);
        if (org && (no === 'both' || (customer && no.includes(norm(orgName)) && no.includes(norm(customer))))) org = BOTH;
        else if (org && no === norm(orgName)) org = orgName;
        else if (org && customer && norm(org) === norm(customer)) org = customer;
        else if (!org) org = pick(o.side, OPTIONS.side, 'Internal') === 'Customer' && customer ? customer : orgName;
        const groups = opts.groups || [];
        const g = str(o.group), group = groups.find((x) => norm(x) === norm(g)) || g;
        return {
          title: str(o.title),
          type: pick(o.type, OPTIONS.actionType, 'Action'),
          severity: pick(o.severity, OPTIONS.severity, 'Medium'),
          urgency: pick(o.urgency, OPTIONS.urgency, 'Medium'),
          org, group,
          owner: str(o.owner),
          ownerEmail: emailList(o.ownerEmail),
          side: org === orgName ? 'Internal' : 'Customer',
          created: toISODate(o.created, dateOpts) || today,
          due: toISODate(o.due, dateOpts),
          status: pick(o.status, OPTIONS.actionStatus, 'New'),
          share: pick(o.share, OPTIONS.share, opts.defaultShare || 'Internal only'),
        };
      });
    return { items, map: m.map, unused: m.unused };
  }

  /** Parse a risk register sheet. Returns {items, map, unused}. */
  function parseRisks(rows, opts) {
    opts = opts || {};
    const m = mapRows(rows, RISK_HEADERS);
    if (!m.fields.has('title')) throw new Error('No column called Risk, Description or Title was found');
    const str = (v) => String(v == null ? '' : v).trim();
    const items = m.rows.filter((o) => str(o.title)).map((o) => ({
      title: str(o.title),
      area: pickMany(o.area, OPTIONS.riskArea, 'Schedule'),
      prob: pick(o.prob, OPTIONS.level, 'Medium'),
      impact: pick(o.impact, OPTIONS.level, 'Medium'),
      mitigation: str(o.mitigation),
      owner: str(o.owner),
      status: pick(o.status, OPTIONS.riskStatus, 'Open'),
      share: pick(o.share, OPTIONS.share, opts.defaultShare || 'Internal only'),
    }));
    return { items, map: m.map, unused: m.unused };
  }

  /** Parse a Subtasks sheet. Returns {items: [{parent, title, owner, due, status, share}], map, unused}. */
  function parseSubtasks(rows, opts) {
    opts = opts || {};
    const dateOpts = { date1904: opts.date1904, SSF: opts.SSF };
    const m = mapRows(rows, SUB_HEADERS);
    if (!m.fields.has('title')) throw new Error('The Subtasks sheet has no Subtask column');
    if (!m.fields.has('parent')) throw new Error('The Subtasks sheet has no Parent column naming the action item or risk');
    const str = (v) => String(v == null ? '' : v).trim();
    const items = m.rows.filter((o) => str(o.title) && str(o.parent)).map((o) => ({
      parent: str(o.parent),
      title: str(o.title),
      owner: str(o.owner),
      due: toISODate(o.due, dateOpts),
      status: pick(o.status, OPTIONS.subStatus, 'Open'),
      share: pick(o.share, OPTIONS.share, opts.defaultShare || 'Internal only'),
    }));
    return { items, map: m.map, unused: m.unused };
  }

  /* ---------- your own sheet layout: column picking, templates and exports in the same headers ----------
   * A one-time import (action items, risks, billing) can come from a sheet with any headers. The user picks which
   * column holds each field; the choice, and optionally the sheet's whole layout (title rows, header names and order,
   * column widths, number formats, columns the tool doesn't use), is kept on the project so the next import, the
   * template and exports use the same format. All of it is read in the browser; nothing about the sheet is sent anywhere. */

  /** Fields a sheet can fill, with the standard header used in the template and in standard exports. */
  const IMPORT_FIELDS = {
    actions: [
      { k: 'title', l: 'Action', req: true }, { k: 'type', l: 'Type', o: 'actionType' }, { k: 'severity', l: 'Severity', o: 'severity' },
      { k: 'urgency', l: 'Priority', o: 'urgency' }, { k: 'org', l: 'Owner organization' }, { k: 'group', l: 'Responsible group' },
      { k: 'owner', l: 'Owner(s)' }, { k: 'ownerEmail', l: 'Owner email(s)' }, { k: 'created', l: 'Opened', t: 'date' },
      { k: 'due', l: 'Due date', t: 'date' }, { k: 'status', l: 'Status', o: 'actionStatus' }, { k: 'share', l: 'Customer view', o: 'share' },
    ],
    risks: [
      { k: 'title', l: 'Risk', req: true }, { k: 'area', l: 'Impact area', o: 'riskArea' }, { k: 'prob', l: 'Probability', o: 'level' },
      { k: 'impact', l: 'Impact', o: 'level' }, { k: 'mitigation', l: 'Mitigation' }, { k: 'owner', l: 'Owner' },
      { k: 'status', l: 'Status', o: 'riskStatus' }, { k: 'share', l: 'Customer view', o: 'share' },
    ],
    billing: [
      { k: 'task', l: 'Task Number', req: true }, { k: 'event', l: 'Event Number', req: true }, { k: 'name', l: 'Milestone', req: true },
      { k: 'planned', l: 'Date', t: 'date' }, { k: 'amount', l: 'Bill Amt', t: 'num' }, { k: 'notes', l: 'Comments' },
      { k: 'forecast', l: 'Forecast date', t: 'date' }, { k: 'actual', l: 'Invoiced on', t: 'date' }, { k: 'status', l: 'Status', o: 'billingStatus' },
      { k: 'owner', l: 'Owner' }, { k: 'ownerEmail', l: 'Owner email' },
      { k: 'billed', l: 'Billed flag', tpl: false },
    ],
    // A project plan (Microsoft Project export or the plan template). Labels are what parsePlan reads.
    milestones: [
      { k: 'id', l: 'ID' }, { k: 'phase', l: 'Phase' }, { k: 'name', l: 'Task name', req: true },
      { k: 'baseline', l: 'Baseline finish', t: 'date' }, { k: 'finish', l: 'Finish', t: 'date' }, { k: 'actual', l: 'Actual finish', t: 'date' },
      { k: 'pct', l: '% complete', t: 'num' }, { k: 'status', l: 'Status', o: 'milestoneStatus' }, { k: 'owner', l: 'Owner' }, { k: 'ownerEmail', l: 'Owner email' },
      { k: 'milestone', l: 'Milestone flag' }, { k: 'summary', l: 'Summary flag', tpl: false }, { k: 'outline', l: 'Outline level', t: 'num', tpl: false },
      { k: 'duration', l: 'Duration', tpl: false },
    ],
  };
  const FIELD_ALIASES = { actions: ACTION_HEADERS, risks: RISK_HEADERS, billing: BILLING_HEADERS, milestones: PLAN_HEADERS };

  /**
   * Guess which header holds each field: the saved choice first (when that header is still there), then the
   * known header names, then a header that starts with or contains the field's standard name. Returns {field: header}.
   */
  function guessColumns(coll, headers, saved) {
    const out = {}, used = new Set(), hs = headers || [];
    const take = (k, h) => { if (h && !used.has(h) && hs.includes(h)) { out[k] = h; used.add(h); return true; } return false; };
    if (saved) for (const f of IMPORT_FIELDS[coll]) take(f.k, saved[f.k]);
    const aliases = FIELD_ALIASES[coll];
    for (const f of IMPORT_FIELDS[coll]) {
      if (out[f.k]) continue;
      const names = [norm(f.l)].concat(aliases[f.k] || []);
      // Earlier names in the alias list win, the same as a plain import.
      for (const n of names) if (take(f.k, hs.find((h) => !used.has(h) && norm(h) === n))) break;
    }
    // Then a header that contains a known name, such as "Issue Description" or "Current Status".
    for (const f of IMPORT_FIELDS[coll]) {
      if (out[f.k]) continue;
      const names = [norm(f.l)].concat(aliases[f.k] || []).filter((n) => n.length >= 5);
      for (const n of names) if (take(f.k, hs.find((h) => !used.has(h) && norm(h).includes(n)))) break;
    }
    // Oracle billing exports title the comments column with symbols only, such as "[ ]": use the last such column.
    if (coll === 'billing' && !out.notes) take('notes', hs.filter((h) => !used.has(h) && h.trim() && !norm(h)).pop());
    return out;
  }

  /**
   * Turn sheet rows into rows keyed by the standard headers (so parseActions, parseRisks and parseFinancials read
   * them), keeping only rows whose required field is filled. extras holds, per kept row, the columns that no field
   * uses, keyed by their header, so they can be written back in the same layout.
   */
  function applyColumns(coll, table, cols) {
    const reqs = IMPORT_FIELDS[coll].filter((f) => f.req && cols && cols[f.k]);
    const used = new Set(Object.values(cols || {}).filter(Boolean));
    const other = table.headers.filter((h) => !used.has(h));
    const rows = [], extras = [];
    if (!reqs.length) return { rows, extras, other };
    for (const r of table.rows) {
      // A row is kept when any identifying field (title; or milestone, task or event number) has a value.
      if (!reqs.some((f) => hasOwn(r, cols[f.k]) && cellText(r[cols[f.k]]))) continue;
      const o = {};
      for (const f of IMPORT_FIELDS[coll]) if (cols[f.k]) setProp(o, f.l, hasOwn(r, cols[f.k]) ? r[cols[f.k]] : '');
      const x = {};
      for (const h of other) {
        if (UNSAFE_KEYS.has(h) || !hasOwn(r, h)) continue;
        if (cellText(r[h])) setProp(x, h, r[h] instanceof Date ? iso(r[h]) : r[h]);
      }
      rows.push(o); extras.push(x);
    }
    return { rows, extras, other };
  }

  /**
   * The saved layout of a user's sheet. cols: {field: header}; headers: every header in sheet order;
   * keep: true to write templates and exports in this layout (false: only the column choices are remembered).
   */
  function normalizeLayout(raw, coll) {
    if (!raw || typeof raw !== 'object' || !IMPORT_FIELDS[coll || 'actions']) return null;
    const t = (v, max) => String(v == null ? '' : v).slice(0, max);
    const headers = (Array.isArray(raw.headers) ? raw.headers : []).map((h) => t(h, 120).trim()).filter(Boolean).slice(0, 200);
    if (!headers.length) return null;
    const cols = {};
    for (const f of IMPORT_FIELDS[coll || 'actions']) {
      const h = raw.cols && hasOwn(raw.cols, f.k) && t(raw.cols[f.k], 120).trim();
      if (h && headers.includes(h) && !Object.values(cols).includes(h)) cols[f.k] = h;
    }
    const widths = (Array.isArray(raw.widths) ? raw.widths : []).slice(0, headers.length).map((w) => { const n = Number(w); return n > 0 && n < 256 ? Math.round(n * 10) / 10 : 0; });
    const fmts = {};
    for (const h of headers) if (!UNSAFE_KEYS.has(h) && hasOwn(raw.fmts, h) && typeof raw.fmts[h] === 'string' && raw.fmts[h] !== 'General') setProp(fmts, h, t(raw.fmts[h], 60));
    const title = (Array.isArray(raw.title) ? raw.title : []).slice(0, 10).map((r) => (Array.isArray(r) ? r : []).slice(0, headers.length).map((v) => t(v, 300)));
    const sheetName = t(raw.sheetName, 31).replace(/[\\/?*[\]:]/g, ' ').trim();
    // Merged cells in the title rows, such as a banner across the sheet.
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : -1);
    const merges = (Array.isArray(raw.merges) ? raw.merges : []).slice(0, 40)
      .map((m) => m && m.s && m.e && { s: { r: n(m.s.r), c: n(m.s.c) }, e: { r: n(m.e.r), c: n(m.e.c) } })
      .filter((m) => m && m.s.r >= 0 && m.s.c >= 0 && m.e.r >= m.s.r && m.e.c >= m.s.c && m.e.r < title.length && m.e.c < headers.length);
    return { keep: !!raw.keep, sheetName, headers, cols, widths, fmts, title, merges, filter: !!raw.filter };
  }

  /**
   * Rows of a sheet in a saved layout, as an array of arrays: title rows, the header row, then one row per item.
   * valueOf(item, field) gives a field's value and extraOf(item, header) a value from a column the tool doesn't use.
   * hide: fields to leave out (customer view). omitExtras: leave out the columns the tool doesn't use and the title
   * rows, whose contents aren't known (customer view). Returns {aoa, headers, headerRow, widths, fmts}.
   */
  function layoutAoa(layout, items, valueOf, extraOf, opts) {
    opts = opts || {};
    const fieldOf = new Map();
    for (const [k, h] of Object.entries(layout.cols)) fieldOf.set(h, k);
    const hide = new Set(opts.hide || []);
    const keepCol = (h) => (fieldOf.has(h) ? !hide.has(fieldOf.get(h)) : !opts.omitExtras);
    const idx = layout.headers.map((h, i) => i).filter((i) => keepCol(layout.headers[i]));
    const headers = idx.map((i) => layout.headers[i]);
    const title = opts.omitExtras ? [] : layout.title.map((r) => idx.map((i) => (r[i] == null ? '' : r[i])));
    const body = items.map((it) => headers.map((h) => {
      const v = fieldOf.has(h) ? valueOf(it, fieldOf.get(h)) : extraOf(it, h);
      return v == null ? '' : v;
    }));
    return { aoa: title.concat([headers], body), headers, headerRow: title.length, widths: idx.map((i) => layout.widths[i] || 0), fmts: layout.fmts,
      merges: title.length && idx.length === layout.headers.length ? layout.merges : [] };
  }

  /**
   * Attach parsed subtasks to their parents, matched by title (case and spacing ignored). Parents are searched in
   * order, so pass the rows just imported before the project's existing rows. Returns the subtasks with no parent.
   */
  function attachSubtasks(subs, parents) {
    const by = new Map();
    for (const p of parents) if (!by.has(norm(p.title))) by.set(norm(p.title), p);
    const missed = [];
    for (const s of subs) {
      const p = by.get(norm(s.parent));
      if (!p) { missed.push(s); continue; }
      p.subs = normalizeSubs(p.subs);
      p.subs.push(Object.assign({ id: nextSubId(p.subs) }, { title: s.title, owner: s.owner, due: s.due, status: s.status, share: s.share, comments: [] }));
    }
    return missed;
  }

  /* ---------- subtasks ----------
   * Action items and risks can hold subtasks: r.subs = [{ id, title, owner, due, status, share, comments }]. Ids are
   * unique within their parent. comments = [{ at (ISO date and time, stamped when submitted), text, by }], oldest first. Each subtask has its own customer view flag; in customer view a subtask shows only when it
   * and its parent are both shared. */
  const nextSubId = (subs) => (subs || []).reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
  function normalizeSubs(list) {
    const out = [], seen = new Set();
    for (const x of Array.isArray(list) ? list : []) {
      if (!x || typeof x !== 'object') continue;
      let id = Number(x.id);
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) id = 0;
      out.push({ id, title: String(x.title == null ? '' : x.title), owner: String(x.owner == null ? '' : x.owner),
        due: isDate(x.due) ? x.due : '', status: OPTIONS.subStatus.includes(x.status) ? x.status : pick(x.status, OPTIONS.subStatus, 'Open'),
        share: OPTIONS.share.includes(x.share) ? x.share : 'Internal only', comments: normalizeComments(x.comments) });
      if (id) seen.add(id);
    }
    for (const x of out) if (!x.id) { x.id = nextSubId(out); seen.add(x.id); }
    return out;
  }
  /** Keep comments with text and a real timestamp, oldest first. */
  function normalizeComments(list) {
    return (Array.isArray(list) ? list : [])
      .filter((c) => c && typeof c === 'object' && String(c.text == null ? '' : c.text).trim() && !isNaN(Date.parse(c.at)))
      .map((c) => ({ at: String(c.at), text: String(c.text).trim(), by: String(c.by == null ? '' : c.by) }))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }
  /** A new comment stamped with the time it is submitted. Returns null for blank text. */
  function newComment(text, by, now) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return null;
    return { at: (now || new Date()).toISOString(), text: t.slice(0, 4000), by: String(by || '') };
  }
  const isOpenSub = (x) => x.status === 'Open' || x.status === 'In progress';
  /** Subtasks that may be shown: all of them normally; in customer view only shared ones under a shared parent. */
  const visibleSubs = (r, customerView) => (!r || !Array.isArray(r.subs) ? [] : !customerView ? r.subs : isShared(r) ? r.subs.filter(isShared) : []);
  /** "2 of 3 done" counts; cancelled subtasks count as done. */
  const subProgress = (subs) => ({ total: (subs || []).length, done: (subs || []).filter((x) => !isOpenSub(x)).length });

  /**
   * Find the existing billing row for each uploaded one: by task and event numbers when present, else by name. Rows
   * with the same key are matched in order, so two rows with the same name pair up first with first.
   */
  function billingMatcher(oldRows) {
    const by = new Map(), seen = new Map();
    const put = (k, r) => { if (!by.has(k)) by.set(k, []); by.get(k).push(r); };
    for (const r of oldRows) { put(billingKey(r), r); if (billingKey(r).startsWith('te:')) put('n:' + norm(r.name), r); }
    const taken = new Set();
    return (r) => {
      for (const k of [billingKey(r), 'n:' + norm(r.name)]) {
        const list = by.get(k) || [];
        let i = seen.get(k) || 0;
        while (i < list.length && taken.has(list[i])) i++;
        if (i < list.length) { seen.set(k, i + 1); taken.add(list[i]); return list[i]; }
      }
      return undefined;
    };
  }

  /**
   * Compare old and new billing rows and return delay entries for forecasts that moved later.
   * Rows are matched by name and by occurrence, so two rows with the same name are compared in order.
   */
  function billingDelays(oldRows, newRows, info) {
    const match = billingMatcher(oldRows);
    const out = [];
    for (const r of newRows) {
      const prev = match(r);
      if (!prev || !isDate(prev.forecast) || !isDate(r.forecast)) continue;
      if (!isOpenBilling(r) || !isOpenBilling(prev)) continue; // invoiced or paid: not a delay
      if (daysBetween(prev.forecast, r.forecast) > 0) {
        out.push({ kind: 'Billing', item: r.name, from: prev.forecast, to: r.forecast, reason: 'Not set',
          detail: info && info.file ? 'Forecast moved in ' + info.file : '', revAmt: 0, billAmt: r.amount || 0, owner: r.owner || '', recovery: '' });
      }
    }
    return out;
  }

  /**
   * Merge uploaded billing rows into a project's existing rows. Rows are matched by name and occurrence (as in
   * billingDelays). A matched row takes only the fields the sheet has columns for, so a sheet without, say, an
   * Owner email column never blanks existing emails. Unmatched uploaded rows are added; existing rows that are
   * not in the sheet are kept. Returns [{ prev, row }] where prev is the matched existing row or null.
   */
  function mergeBilling(oldRows, newRows, fields) {
    const has = new Set(fields || []);
    const explicitStatus = has.has('status'), explicitActual = has.has('actual'), fromBilled = has.has('billed');
    if (has.has('notes')) has.add('rag'); // RAG comes from the comment
    if (has.has('task') || has.has('event')) has.add('name'); // the name is built from the task and event numbers
    const match = billingMatcher(oldRows);
    return newRows.map((r) => {
      const prev = match(r) || null;
      if (!prev) return { prev: null, row: r };
      const row = {};
      for (const f of Object.keys(r)) if (has.has(f)) row[f] = r[f];
      // Without a Status column, promote open rows to Invoiced when billed/invoiced, without clobbering Paid / Ready to bill / At risk.
      if (!explicitStatus && (explicitActual || fromBilled) && r.status === 'Invoiced' && prev.status !== 'Paid') row.status = 'Invoiced';
      if (!explicitActual && fromBilled && r.actual && !prev.actual) row.actual = r.actual;
      return { prev, row };
    });
  }

  /* ---------- business rules ---------- */

  const isOpenBilling = (b) => !b.actual && b.status !== 'Invoiced' && b.status !== 'Paid';
  const isOpenMilestone = (m) => m.status !== 'Complete' && !m.actual;
  /** Open = still to be resolved (New, Work in progress, On hold). Active = open and not on hold: these go late and get reminders. */
  const isOpenAction = (a) => a.status === 'New' || a.status === 'Work in progress' || a.status === 'On hold';
  const isActiveAction = (a) => a.status === 'New' || a.status === 'Work in progress';
  const SHARED = 'Shared with customer';
  const isShared = (r) => !!r && r.share === SHARED;

  /** Days a forecast sits past its plan, for open items with both dates. 0 otherwise. */
  function slipDays(item, isOpen) {
    if (!isOpen(item)) return 0;
    const d = daysBetween(item.planned, item.forecast);
    return d > 0 ? d : 0;
  }

  /** True when an open item's forecast date is before today. */
  function isOverdue(item, isOpen, today) {
    return isOpen(item) && isDate(item.forecast) && item.forecast < today;
  }

  /** Revenue shortfall: plan minus actual when known, else plan minus forecast. Never negative. */
  function revenueGap(r) {
    const planned = Number(r.planned) || 0;
    if (!isBlank(r.actual)) return Math.max(0, planned - (Number(r.actual) || 0));
    if (r.status === 'Recognized') return 0;
    return Math.max(0, planned - (Number(r.forecast) || 0));
  }

  /**
   * Billing completed versus revenue recognized, as percentages of their totals.
   * Billed = amount of billing items that are invoiced or paid. Recognized = actual revenue, or the forecast for a
   * month marked Recognized without an actual. variance = billPct - revPct (percentage points): positive means
   * billing is ahead of revenue (billed, not yet earned); negative means revenue is ahead (earned, not yet billed).
   */
  function billingVsRevenue(billing, revenue) {
    const num = (v) => (isBlank(v) ? 0 : Number(v) || 0);
    let billTotal = 0, billed = 0, revTotal = 0, recognized = 0;
    for (const b of billing || []) { billTotal += num(b.amount); if (!isOpenBilling(b)) billed += num(b.amount); }
    for (const r of revenue || []) {
      revTotal += num(r.planned);
      recognized += !isBlank(r.actual) ? num(r.actual) : r.status === 'Recognized' ? num(r.forecast) : 0;
    }
    const billPct = billTotal > 0 ? (billed / billTotal) * 100 : null;
    const revPct = revTotal > 0 ? (recognized / revTotal) * 100 : null;
    const variance = billPct != null && revPct != null ? billPct - revPct : null;
    const abs = variance == null ? 0 : Math.abs(variance);
    return { billTotal, billed, billPct, revTotal, recognized, revPct, variance,
      unbilled: Math.max(0, recognized - billed), unearned: Math.max(0, billed - recognized),
      level: variance == null ? '' : abs >= 10 ? 'bad' : abs >= 5 ? 'amb' : 'ok' };
  }

  /** Days of delay recorded in a delay entry, or 0 when its dates are missing. */
  function delayDays(d) {
    const n = daysBetween(d.from, d.to);
    return n > 0 ? n : 0;
  }

  /** Timeline bounds for a set of items with planned and forecast dates, in days from today. */
  function runwayBounds(items, today) {
    const offs = [];
    for (const it of items) {
      for (const k of ['planned', 'forecast']) {
        const n = daysBetween(today, it[k]);
        if (isFinite(n)) offs.push(n);
      }
    }
    const lo = Math.min(-14, ...offs) - 3;
    const hi = Math.max(60, ...offs) + 8;
    return { lo, hi, span: hi - lo };
  }

  /** Reminder schedule rules. Returns a reminder kind or ''. */
  /**
   * Reminder rules: for action items, billing and milestones, the days before the date to send a "due" email and how
   * often to repeat while overdue (0 = never); and whether the Monday slip digest goes out. An admin sets the
   * workspace default; a project can use its own.
   */
  const REM_DEFAULT = { actions: { on: true, before: [2, 0], every: 3 }, billing: { on: true, before: [7, 2], every: 3 }, milestones: { on: true, before: [7, 2], every: 3 }, digest: { on: true } };
  function normalizeRules(raw, base) {
    const b = base || REM_DEFAULT, out = {};
    for (const k of ['actions', 'billing', 'milestones']) {
      const r = (raw && raw[k]) || {}, d = b[k];
      const days = Array.isArray(r.before) ? r.before : r.before != null ? String(r.before).split(/[\s,;]+/) : d.before;
      const before = [...new Set(days.map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x >= 0 && x <= 90))].sort((x, y) => y - x).slice(0, 6);
      const ev = parseInt(r.every, 10);
      out[k] = { on: r.on == null ? d.on : !!r.on, before: r.before == null ? d.before.slice() : before, every: Number.isInteger(ev) && ev >= 0 && ev <= 60 ? ev : d.every };
    }
    out.digest = { on: raw && raw.digest && raw.digest.on != null ? !!raw.digest.on : b.digest.on };
    return out;
  }
  /** 'due', 'overdue' or '' for an item `daysToDue` days from its date, under one kind's rule. */
  function ruleReminder(daysToDue, rule) {
    if (!isFinite(daysToDue) || !rule || !rule.on) return '';
    if (daysToDue >= 0 && rule.before.includes(daysToDue)) return 'due';
    if (daysToDue < 0 && rule.every > 0 && daysToDue % rule.every === 0) return 'overdue';
    return '';
  }
  const actionReminder = (daysToDue, rules) => ruleReminder(daysToDue, (rules || REM_DEFAULT).actions);
  const dueReminder = (daysToDue, rule) => ruleReminder(daysToDue, rule || REM_DEFAULT.billing);

  /** Join recipients without dangling commas. */
  const recipients = (...xs) => xs.map((x) => String(x || '').trim()).filter(Boolean).join(', ');

  /* ---------- state ---------- */

  const COLLECTIONS = ['projects', 'billing', 'revenue', 'actions', 'risks', 'milestones', 'delays', 'contacts', 'activities', 'upgrades', 'handover'];

  const DEFAULT_ORG = 'Mavenir';
  /** Owner organization value for items owned jointly by the internal organization and the customer. */
  const BOTH = 'Both';
  /** Fiscal year: the month Q1 starts (1-12) and whether FY27 is the year that ends or starts in 2027. Mavenir: Q1 Feb-Apr ... Q4 Nov-Jan. */
  const DEFAULT_FY = { fyStart: 2, fyName: 'end' };
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** Fiscal quarter of an ISO date: { q, fy, label: 'Q4 FY27' }, or null for no date. */
  function fiscalQuarter(date, settings) {
    if (!isDate(date)) return null;
    const st = settings || DEFAULT_FY, start = st.fyStart >= 1 && st.fyStart <= 12 ? st.fyStart : DEFAULT_FY.fyStart;
    const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7));
    const startYear = m >= start ? y : y - 1;
    const q = Math.floor(((m - start + 12) % 12) / 3) + 1;
    const fy = st.fyName === 'start' || start === 1 ? startYear : startYear + 1;
    return { q, fy, label: `Q${q} FY${String(fy).slice(-2)}` };
  }
  /** The months in each quarter, e.g. ['Feb-Apr', 'May-Jul', 'Aug-Oct', 'Nov-Jan']. */
  /**
   * Year-to-date (fiscal year) and inception-to-date actual revenue for each month of one project's rows.
   * Returns a Map period -> { ytd, itd }; months without an actual recorded get nulls, since nothing is known yet.
   */
  function revenueToDate(rows, settings) {
    const start = (settings || DEFAULT_FY).fyStart >= 1 && (settings || DEFAULT_FY).fyStart <= 12 ? (settings || DEFAULT_FY).fyStart : DEFAULT_FY.fyStart;
    const fyKey = (period) => { const [y, m] = String(period).split('-').map(Number); return m >= start ? y : y - 1; };
    const months = (rows || []).filter((r) => /^\d{4}-\d{2}$/.test(String(r.period))).slice().sort((a, b) => String(a.period).localeCompare(String(b.period)));
    const out = new Map();
    let itd = 0, ytd = 0, fy = null;
    for (const r of months) {
      const k = fyKey(r.period);
      if (k !== fy) { fy = k; ytd = 0; }
      const has = r.actual !== '' && r.actual != null && !isNaN(Number(r.actual));
      if (has) { itd += Number(r.actual); ytd += Number(r.actual); }
      out.set(r.period, has ? { ytd, itd } : { ytd: null, itd: null });
    }
    return out;
  }
  /** Inception-to-date actual revenue: everything recognized so far. */
  const revenueITD = (rows) => (rows || []).reduce((n, r) => n + (r.actual === '' || r.actual == null || isNaN(Number(r.actual)) ? 0 : Number(r.actual)), 0);
  const quarterMonths = (settings) => [0, 1, 2, 3].map((k) => { const a = ((settings || DEFAULT_FY).fyStart - 1 + k * 3) % 12; return MONTH_NAMES[a] + '-' + MONTH_NAMES[(a + 2) % 12]; });
  const blankSettings = () => ({ rvps: [], lastFinMap: null, lastLayouts: {}, orgName: DEFAULT_ORG, spUrl: '', exportDir: 'Exports', invoiceTo: '', invoiceCc: '', invoiceSubject: DEFAULT_INVOICE_SUBJECT,
    invoiceBody: DEFAULT_INVOICE_BODY, invoiceLead: 7, handoverItems: DEFAULT_HANDOVER, custView: {}, remRules: normalizeRules(null), trashDays: 30, spSplit: true, spSub: {}, fyStart: DEFAULT_FY.fyStart, fyName: DEFAULT_FY.fyName, finSrc: null, programs: [] });
  /** What customer view shows for one customer, on top of the items marked "Shared with customer". */
  const CUST_VIEW_DEFAULT = { runway: true, invoicing: false, risks: true, callout: true, delays: true };
  /** Programs: named groups of projects with their own health (updated with a comment, like a project's). */
  function normalizePrograms(v) {
    const t = (x, n) => String(x == null ? '' : x).trim().slice(0, n);
    const seen = new Set();
    return (Array.isArray(v) ? v : []).filter((g) => g && typeof g === 'object').slice(0, 200).map((g) => {
      let id = parseInt(g.id, 10); if (!(id > 0) || seen.has(id)) { id = 1; while (seen.has(id)) id++; } seen.add(id);
      return {
        id, name: t(g.name, 120) || 'Program ' + id, owner: t(g.owner, 120), notes: t(g.notes, 2000),
        pids: [...new Set((Array.isArray(g.pids) ? g.pids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 500),
        health: OPTIONS.health.includes(g.health) ? g.health : 'Green',
        healthLog: (Array.isArray(g.healthLog) ? g.healthLog : []).filter((h) => h && typeof h === 'object' && typeof h.at === 'string').slice(-300)
          .map((h) => ({ at: h.at, health: OPTIONS.health.includes(h.health) ? h.health : 'Green', from: t(h.from, 10), note: t(h.note, 2000), by: t(h.by, 120) })),
      };
    });
  }
  const custViewOf = (settings, name) => {
    const cv = (settings && settings.custView) || {}, k = String(name || '').trim();
    return Object.assign({}, CUST_VIEW_DEFAULT, { off: [] }, hasOwn(cv, k) ? cv[k] : {});
  };
  const blankState = () => ({ projects: [], billing: [], revenue: [], actions: [], risks: [], milestones: [], delays: [], contacts: [], activities: [], upgrades: [], handover: [],
    users: [], settings: blankSettings(), trash: [], next: 1, rev: 0 });

  /** Shared settings: internal organization name, SharePoint export link and the export subfolder name. */
  /** Saved sheet layouts by collection (actions, risks, billing). */
  function normalizeLayouts(raw) {
    const out = {};
    if (raw && typeof raw === 'object') for (const c of Object.keys(IMPORT_FIELDS)) { const l = normalizeLayout(raw[c], c); if (l) out[c] = l; }
    return out;
  }

  function safeFolderName(v) {
    const n = String(v == null ? '' : v).trim().slice(0, 60).replace(/[\\/:*?"<>|]+/g, ' ').replace(/^\.+|\.+$/g, '').trim();
    return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(n) ? '' : n;
  }

  function normalizeSettings(raw) {
    const s = blankSettings();
    if (raw && typeof raw === 'object') {
      const t = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
      s.orgName = t(raw.orgName, 80) || DEFAULT_ORG;
      s.spUrl = safeUrl(raw.spUrl);
      // A plain folder name inside the workspace: no slashes, trailing/leading dots, or Windows device names.
      s.exportDir = safeFolderName(raw.exportDir) || 'Exports';
      // Invoice email template: who it goes to, and the subject and body with {placeholders}.
      const mails = (v) => String(v == null ? '' : v).split(/[;,\s]+/).map(emailOrBlank).filter(Boolean).join('; ');
      s.invoiceTo = mails(raw.invoiceTo);
      s.invoiceCc = mails(raw.invoiceCc);
      if (raw.invoiceSubject != null) s.invoiceSubject = t(raw.invoiceSubject, 300) || DEFAULT_INVOICE_SUBJECT;
      if (raw.invoiceBody != null) s.invoiceBody = updateInvoiceBody(String(raw.invoiceBody).slice(0, 6000).trim()) || DEFAULT_INVOICE_BODY;
      const lead = parseInt(raw.invoiceLead, 10);
      s.invoiceLead = Number.isInteger(lead) ? Math.min(90, Math.max(0, lead)) : 7;
      // RVP directory kept by admins: name and email, picked on each project.
      s.rvps = (Array.isArray(raw.rvps) ? raw.rvps : []).map((x) => ({ name: t(x && x.name, 80), email: emailOrBlank(x && x.email) }))
        .filter((x, i, a) => x.name && a.findIndex((y) => norm(y.name) === norm(x.name)) === i).slice(0, 200);
      s.lastFinMap = normalizeFinMap(raw.lastFinMap);
      s.lastLayouts = normalizeLayouts(raw.lastLayouts);
      // Customer view options per customer name: which optional sections are shown while screen sharing.
      if (raw.custView && typeof raw.custView === 'object') {
        for (const [n, o] of Object.entries(raw.custView).slice(0, 300)) {
          const name = t(n, 120);
          if (!name || UNSAFE_KEYS.has(name) || !o || typeof o !== 'object') continue;
          const entry = {};
          for (const k of Object.keys(CUST_VIEW_DEFAULT)) entry[k] = o[k] == null ? CUST_VIEW_DEFAULT[k] : !!o[k];
          // Projects left out of this customer's view (all of the customer's projects show by default).
          entry.off = (Array.isArray(o.off) ? o.off : []).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 500);
          setProp(s.custView, name, entry);
        }
      }
      s.programs = normalizePrograms(raw.programs);
      s.remRules = normalizeRules(raw.remRules);
      const td = parseInt(raw.trashDays, 10);
      if (td >= 1 && td <= 3650) s.trashDays = td;
      if (raw.spSplit != null) s.spSplit = !!raw.spSplit;
      if (raw.spSub && typeof raw.spSub === 'object') for (const [k, v] of Object.entries(raw.spSub)) {
        const n = safeFolderName(v);
        if (COLLECTIONS.includes(k) && n) s.spSub[k] = n;
      }
      const fs = parseInt(raw.fyStart, 10);
      if (fs >= 1 && fs <= 12) s.fyStart = fs;
      if (raw.fyName === 'start' || raw.fyName === 'end') s.fyName = raw.fyName;
      // The default finance workbook: a path in the shared folder (rel), a file outside it (local, chosen once per laptop), or a link (path).
      if (raw.finSrc && typeof raw.finSrc === 'object') {
        const rel = t(raw.finSrc.rel, 400).split(/[\\/]+/).filter((seg) => seg && seg !== '.' && seg !== '..').join('/');
        s.finSrc = { rel, file: t(raw.finSrc.file, 200), local: !!raw.finSrc.local, path: safeSharePointUrl(raw.finSrc.path) };
      }
      if (raw.handoverItems != null) s.handoverItems = String(raw.handoverItems).split(/\r?\n/).map((x) => x.trim().slice(0, 200)).filter(Boolean).slice(0, 80).join('\n');
    }
    return s;
  }

  const LEGACY_ACTION_STATUS = { 'Open': 'New', 'In progress': 'Work in progress', 'Done': 'Closed' };

  /** A list typed one per line (or separated by ; or ,), trimmed, without blanks or repeats. */
  const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n;,]/)).map((x) => String(x).trim()).filter((x, i, a) => x && a.indexOf(x) === i);

  /**
   * Latest version of each component on each system: the upgrade with the latest date (then the latest entry).
   * Returns [{ component, system, version, date, row, count }] sorted by component then system.
   */
  function latestVersions(upgrades) {
    const by = new Map();
    for (const u of upgrades || []) {
      const key = norm(u.component) + '|' + norm(u.system);
      const cur = by.get(key);
      const later = !cur || String(u.date || '') > String(cur.row.date || '') || (String(u.date || '') === String(cur.row.date || '') && u.id > cur.row.id);
      if (later) by.set(key, { component: u.component, system: u.system, version: u.version, date: u.date, row: u, count: (cur ? cur.count : 0) + 1 });
      else cur.count++;
    }
    return [...by.values()].sort((a, b) => String(a.component).localeCompare(String(b.component)) || String(a.system).localeCompare(String(b.system)));
  }

  /** Upgrades of one component on one system, newest first. */
  const upgradeHistory = (upgrades, component, system) => (upgrades || [])
    .filter((u) => norm(u.component) === norm(component) && norm(u.system) === norm(system))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || b.id - a.id);

  /** Billing milestones to invoice now: still open and forecast within `lead` days (or already past). */
  const invoicesDue = (billing, today, lead) => (billing || [])
    .filter((b) => isOpenBilling(b) && isDate(b.forecast) && daysBetween(today, b.forecast) <= (lead == null ? 7 : lead))
    .sort((a, b) => a.forecast.localeCompare(b.forecast));

  /** Fill {placeholders} in an email template; unknown names stay as typed so they are easy to spot. */
  const fillTemplate = (tpl, vars) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k] == null ? '' : vars[k]) : m));

  /** mailto: link for Outlook or the default mail app. */
  const mailtoLink = (to, cc, subject, body) => 'mailto:' + encodeURIComponent(String(to || '').replace(/\s+/g, '')).replace(/%40/g, '@').replace(/%3B/gi, ';').replace(/%2C/gi, ',')
    + '?' + [cc ? 'cc=' + encodeURIComponent(String(cc).replace(/\s+/g, '')) : '', 'subject=' + encodeURIComponent(subject || ''), 'body=' + encodeURIComponent(String(body || '').replace(/\r?\n/g, '\r\n'))].filter(Boolean).join('&');

  /** Keep only plain extra-column values (no prototype keys or corrupted non-objects). */
  function normalizeExtras(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const out = {};
    let n = 0;
    for (const [k, v] of Object.entries(raw)) {
      if (UNSAFE_KEYS.has(k) || !k.trim() || n >= 100) continue;
      const key = k.slice(0, 120);
      if (typeof v === 'number' && isFinite(v)) { setProp(out, key, v); n++; }
      else if ((typeof v === 'string' || typeof v === 'boolean') && String(v).trim()) { setProp(out, key, String(v).slice(0, 2000)); n++; }
    }
    return n ? out : undefined;
  }

  /** Bring rows saved by earlier versions up to date. Mutates and returns s. */
  function migrate(s) {
    const org = s.settings.orgName;
    const byId = new Map(s.projects.map((p) => [p.id, p]));
    for (const p of s.projects) {
      for (const k of ['pm', 'pmEmail', 'rvp', 'rvpEmail', 'dm', 'dmEmail']) if (p[k] == null) p[k] = '';
      // Project manager and delivery manager are one role, the operations project manager, kept in dm/dmEmail
      // (pm/pmEmail mirror it for older flows and exports).
      if (!String(p.dm).trim() && String(p.pm).trim()) p.dm = p.pm;
      if (!String(p.dmEmail).trim() && String(p.pmEmail).trim()) p.dmEmail = p.pmEmail;
      p.pm = p.dm; p.pmEmail = p.dmEmail;
      p.systems = normalizeSystems(p.systems == null ? DEFAULT_SYSTEMS : p.systems);
      for (const k of ['po', 'invTo', 'invCc', 'createdBy', 'invSubject', 'invBody']) if (p[k] == null) p[k] = '';
      if (p.invBody) p.invBody = updateInvoiceBody(p.invBody);
      p.remRules = p.remRules && typeof p.remRules === 'object' ? normalizeRules(p.remRules, s.settings.remRules) : null;
      p.finMap = normalizeFinMap(p.finMap);
      p.srcDefault = !!p.srcDefault;
      p.chgLog = normalizeChangeLog(p.chgLog);
      p.layouts = normalizeLayouts(p.layouts);
      // Project plan import choices, kept so an updated plan re-syncs the same way.
      if (p.planOpts && typeof p.planOpts === 'object') {
        const o = p.planOpts, t = (v, n) => String(v == null ? '' : v).slice(0, n);
        p.planOpts = { which: o.which === 'all' ? 'all' : 'flag', missing: o.missing === 'remove' ? 'remove' : 'keep', groupLabel: t(o.groupLabel, 40).trim() || 'Phase',
          file: t(o.file, 200), at: t(o.at, 40), by: t(o.by, 120) };
      } else p.planOpts = null;
      // The last import or bulk delete, kept so it can be undone: { at, by, what, file, colls: { coll: { added: [ids], prev: [rows] } } }.
      if (p.lastImport && (typeof p.lastImport !== 'object' || !p.lastImport.colls || typeof p.lastImport.colls !== 'object')) p.lastImport = null;
      if (p.lastImport) for (const c of Object.keys(p.lastImport.colls)) if (!COLLECTIONS.includes(c) || c === 'projects') delete p.lastImport.colls[c];
      p.groups = (Array.isArray(p.groups) ? p.groups : String(p.groups || '').split(/[\n;,]/)).map((g) => String(g).trim()).filter(Boolean)
        .filter((g, i, a) => a.indexOf(g) === i);
      p.healthLog = (Array.isArray(p.healthLog) ? p.healthLog : []).filter((h) => h && typeof h === 'object' && typeof h.at === 'string')
        .map((h) => ({ at: h.at, health: OPTIONS.health.includes(h.health) ? h.health : 'Green', from: String(h.from || ''), note: String(h.note || ''), by: String(h.by || '') }));
    }
    for (const a of s.actions) {
      if (LEGACY_ACTION_STATUS[a.status]) a.status = LEGACY_ACTION_STATUS[a.status];
      else if (!OPTIONS.actionStatus.includes(a.status)) a.status = pick(a.status, OPTIONS.actionStatus, 'New');
      const cust = (byId.get(a.pid) || {}).customer || '';
      if (!a.org) a.org = a.side === 'Customer' && cust ? cust : org;
      a.side = a.org === org ? 'Internal' : 'Customer'; // kept for the reminder flow's CC rule
      if (a.group == null) a.group = '';
      if (!OPTIONS.share.includes(a.share)) a.share = 'Internal only';
    }
    for (const k of ['risks', 'delays', 'activities']) for (const r of s[k]) if (!OPTIONS.share.includes(r.share)) r.share = 'Internal only';
    for (const k of ['actions', 'risks']) for (const r of s[k]) r.subs = normalizeSubs(r.subs);
    // Comments and change history on every tracked item; created and closed dates on action items and risks.
    for (const k of ['actions', 'risks', 'milestones', 'billing', 'activities', 'handover', 'delays']) for (const r of s[k]) {
      r.history = (Array.isArray(r.history) ? r.history : []).filter((h) => h && typeof h === 'object')
        .map((h) => { const o = { at: String(h.at || ''), what: String(h.what || '') }; for (const f of ['from', 'to']) if (h[f] !== undefined) o[f] = h[f]; o.note = String(h.note || ''); o.by = String(h.by || ''); return o; });
    }
    for (const k of ['actions', 'risks']) for (const r of s[k]) { if (r.closed == null || (r.closed && !isDate(r.closed))) r.closed = ''; if (r.created == null) r.created = ''; }
    for (const k of ['actions', 'risks', 'billing']) for (const r of s[k]) if ('xc' in r) { const x = normalizeExtras(r.xc); if (x) r.xc = x; else delete r.xc; }
    for (const b of s.billing) if (!OPTIONS.health.includes(b.rag)) b.rag = 'Green';
    for (const a of s.activities) if (a.component == null) a.component = '';
    for (const a of s.activities) if (!OPTIONS.activityStatus.includes(a.status)) a.status = pick(a.status, OPTIONS.activityStatus, 'Planned');
    for (const h of s.handover) if (h.completed == null) h.completed = '';
    for (const d of s.delays) if (LEGACY_REASON[d.reason]) d.reason = LEGACY_REASON[d.reason]; else if (d.reason && !OPTIONS.delayReason.includes(d.reason)) d.reason = pick(d.reason, OPTIONS.delayReason, 'Not set');
    for (const h of s.handover) {
      // Done and Not applicable became Complete; Not applicable is kept as a note.
      if (h.status === 'Done') h.status = 'Complete';
      else if (h.status === 'Not applicable') { h.status = 'Complete'; h.notes = ('Not applicable. ' + (h.notes || '')).trim(); }
      else if (!OPTIONS.handoverStatus.includes(h.status)) h.status = pick(h.status, OPTIONS.handoverStatus, 'Not started');
      if (h.links == null) h.links = '';
      else h.links = String(h.links).split(/\s+/).map(safeUrl).filter(Boolean).slice(0, 20).join('\n');
    }
    for (const u of s.upgrades) for (const k of ['component', 'system', 'fromVer', 'version', 'date', 'by', 'notes']) if (u[k] == null) u[k] = '';
    for (const c of s.contacts) if (!OPTIONS.report.includes(c.report)) c.report = 'Not included';
    // "Value at risk" became the revenue and the billing amounts affected (billing delays count as billing).
    for (const d of s.delays) {
      if (d.revAmt == null && d.billAmt == null) { const v = Number(d.impact) || 0; d.billAmt = d.kind === 'Billing' ? v : 0; d.revAmt = d.kind === 'Billing' ? 0 : v; }
      d.revAmt = Number(d.revAmt) || 0; d.billAmt = Number(d.billAmt) || 0; delete d.impact;
    }
    return s;
  }

  /* ---------- sign-in accounts and audit log ---------- */

  /** Keep only well-formed accounts, one per email (lower case). */
  function normalizeUsers(list) {
    const out = [], seen = new Set();
    for (const u of Array.isArray(list) ? list : []) {
      if (!u || typeof u !== 'object') continue;
      const email = emailOrBlank(u.email).toLowerCase();
      if (!email || seen.has(email) || !/^[0-9a-f]{32,128}$/.test(String(u.hash)) || !/^[0-9a-f]{16,64}$/.test(String(u.salt))) continue;
      seen.add(email);
      out.push({ email, name: String(u.name == null ? '' : u.name).trim().slice(0, 80) || email, salt: u.salt, hash: u.hash,
        iter: Number.isInteger(u.iter) && u.iter >= 10000 && u.iter <= 1000000 ? u.iter : 150000, created: String(u.created || ''), admin: u.admin === true });
      // A PIN reset an admin started: a one-time code (hashed like a PIN), expiry, and failed-attempt count.
      const r = u.reset;
      if (r && /^[0-9a-f]{32,128}$/.test(String(r.hash)) && /^[0-9a-f]{16,64}$/.test(String(r.salt)) && typeof r.until === 'string' && Number.isFinite(Date.parse(r.until))) {
        out[out.length - 1].reset = { salt: r.salt, hash: r.hash, until: r.until, by: String(r.by || '').slice(0, 80), tries: Number.isInteger(r.tries) && r.tries >= 0 ? Math.min(r.tries, 100) : 0 };
      }
    }
    // There is always at least one admin: if none is marked, the earliest account is.
    if (out.length && !out.some((u) => u.admin)) {
      out.slice().sort((a, b) => (a.created || '~').localeCompare(b.created || '~'))[0].admin = true;
    }
    return out;
  }

  /** Each person appends to their own audit file, so two laptops never write the same file at once. */
  const auditFile = (email) => String(email || 'unknown').toLowerCase().replace('@', '_at_')
    .replace(/[^a-z0-9._-]/g, (c) => '_x' + c.charCodeAt(0).toString(16) + '_') + '.jsonl';

  /** Parse one audit file (one JSON object per line). Broken lines, e.g. from a half-synced file, are skipped. */
  function parseAudit(text) {
    const out = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e && typeof e === 'object' && typeof e.at === 'string' && typeof e.action === 'string') {
          out.push({ at: e.at, user: String(e.user || ''), name: String(e.name || ''), action: e.action, project: String(e.project || ''), detail: String(e.detail || '') });
        }
      } catch (err) { /* skip */ }
    }
    return out;
  }

  /** Audit entries as CSV, with formula-looking cells defused for Excel. */
  /**
   * What an import or refresh changed in a project's billing or revenue rows: one entry per changed field, plus
   * added and removed rows. Billing rows match by task and event number (else name and position), revenue by month.
   */
  const CHANGE_FIELDS = { billing: ['name', 'amount', 'planned', 'forecast', 'actual', 'status', 'rag', 'notes'], revenue: ['planned', 'forecast', 'actual', 'status'] };
  function diffRows(coll, oldRows, newRows) {
    const fields = CHANGE_FIELDS[coll] || [], out = [];
    const label = (r) => (coll === 'revenue' ? String(r.period || '') : String(r.name || billingName(r) || ''));
    const num = (v) => v !== '' && v != null && !isNaN(v);
    const same = (a, b) => String(a == null ? '' : a) === String(b == null ? '' : b) || (num(a) && num(b) && Number(a) === Number(b));
    let match;
    if (coll === 'revenue') { const by = new Map(oldRows.map((r) => [r.period, r])); match = (r) => by.get(r.period); } else match = billingMatcher(oldRows);
    const used = new Set();
    for (const r of newRows) {
      const o = match(r);
      if (!o) { out.push({ item: label(r), field: '', from: '', to: '', what: 'Added' }); continue; }
      used.add(o);
      for (const f of fields) if (f in r && !same(o[f], r[f])) out.push({ item: label(r), field: f, from: o[f] == null ? '' : o[f], to: r[f], what: 'Changed' });
    }
    for (const o of oldRows) if (!used.has(o)) out.push({ item: label(o), field: '', from: '', to: '', what: 'Removed' });
    return out;
  }
  /** The change log as CSV (formula-safe), newest first. */
  function changeLogCsv(entries, projectName) {
    const cell = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[\t\r\n ]*[=+\-@]/.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const rows = [['When (UTC)', 'By', 'Project', 'Source file', 'Area', 'Item', 'Change', 'Field', 'Old value', 'New value']]
      .concat(entries.slice().reverse().map((e) => [e.at, e.by, projectName || '', e.file, e.coll, e.item, e.what, e.field, e.from, e.to]));
    return rows.map((r) => r.map(cell).join(',')).join('\r\n');
  }
  /** A project's change log: plain entries, newest last, at most 3000. */
  function normalizeChangeLog(v) {
    const t = (x, n) => String(x == null ? '' : x).slice(0, n);
    return (Array.isArray(v) ? v : []).filter((e) => e && typeof e === 'object').slice(-3000)
      .map((e) => ({ at: t(e.at, 40), by: t(e.by, 120), file: t(e.file, 200), coll: t(e.coll, 20), item: t(e.item, 300), what: t(e.what, 20), field: t(e.field, 40), from: t(e.from, 500), to: t(e.to, 500) }));
  }
  function auditCsv(entries) {
    const cell = (v) => {
      let s = String(v == null ? '' : v);
      if (/^[\t\r\n ]*[=+\-@]/.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const rows = [['When (UTC)', 'User', 'Email', 'Action', 'Project', 'Detail']]
      .concat(entries.map((e) => [e.at, e.name, e.user, e.action, e.project, e.detail]));
    return rows.map((r) => r.map(cell).join(',')).join('\r\n');
  }

  /**
   * Make loaded data safe to use: integer ids, known collections only, child rows pointing at real projects,
   * and a `next` id above every existing id (so edits from other tools can't cause id collisions).
   */
  /** Deleted projects: { at, by, byEmail, project, rows: { coll: [rows] } }, newest first. */
  function normalizeTrash(raw) {
    return (Array.isArray(raw) ? raw : []).filter((t) => t && typeof t === 'object' && t.project && Number.isInteger(Number(t.project.id)) && typeof t.at === 'string')
      .map((t) => {
        const rows = {};
        for (const k of COLLECTIONS) if (k !== 'projects' && t.rows && Array.isArray(t.rows[k])) rows[k] = t.rows[k].filter((x) => x && typeof x === 'object' && Number.isInteger(Number(x.id)));
        return { at: t.at, by: String(t.by || ''), byEmail: String(t.byEmail || '').toLowerCase(), project: Object.assign({}, t.project, { id: Number(t.project.id) }), rows };
      }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 300);
  }
  /** Deleted projects still inside the retention period (days) at `nowIso`. */
  const keptTrash = (trash, nowIso, days) => (trash || []).filter((t) => (Date.parse(nowIso) - Date.parse(t.at)) / 86400000 < days);

/* ---------- merging two people's saves ----------
   * Three-way merge of the shared data file: base is the version this browser last read or wrote, mine is this
   * browser's copy, theirs is the file as someone else saved it since. A field changed on one side only takes that
   * side; a field both changed differently keeps mine (the newer save) and is reported as a clash, with their value,
   * so the person can switch to it. Rows are matched by id (accounts by email); new rows from both sides are kept,
   * renumbered when both picked the same id. Comments and history entries from both sides are kept.
   */
  const jeq = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  function logTime(at) {
    const s = String(at || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i.exec(s);
    if (m) {
      let h = Number(m[4]);
      if (m[6]) { const pm = m[6].toUpperCase() === 'PM'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
      return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, Number(m[5]));
    }
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : NaN;
  }
  const cmpLogAt = (a, b) => {
    const ta = logTime(a && a.at), tb = logTime(b && b.at);
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
    return String((a && a.at) || '').localeCompare(String((b && b.at) || ''));
  };
  function mergeValue(base, mine, theirs, path, clashes) {
    if (jeq(mine, theirs)) return mine;
    if (jeq(mine, base)) return theirs;
    if (jeq(theirs, base)) return mine;
    if (isObj(mine) && isObj(theirs)) {
      const b = isObj(base) ? base : {}, out = {};
      for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
        if (UNSAFE_KEYS.has(k)) continue;
        const inM = hasOwn(mine, k), inT = hasOwn(theirs, k), inB = hasOwn(b, k);
        if (inM && inT) out[k] = mergeValue(b[k], mine[k], theirs[k], path.concat(k), clashes);
        else if (inM) { if (!inB || !jeq(b[k], mine[k])) out[k] = mine[k]; } // they removed a key I did not change: drop it
        else if (!inB || !jeq(b[k], theirs[k])) out[k] = theirs[k];
      }
      return out;
    }
    if (Array.isArray(mine) && Array.isArray(theirs)) {
      const all = mine.concat(theirs, Array.isArray(base) ? base : []);
      const objs = all.length && all.every(isObj);
      if (objs && all.every((x) => x.id != null)) return mergeRows(Array.isArray(base) ? base : [], mine, theirs, path, clashes, (x) => String(x.id));
      if (objs && all.every((x) => typeof x.email === 'string' && x.email.trim())) return mergeRows(Array.isArray(base) ? base : [], mine, theirs, path, clashes, (x) => x.email.toLowerCase());
      if (objs && all.every((x) => typeof x.name === 'string' && x.name.trim())) return mergeRows(Array.isArray(base) ? base : [], mine, theirs, path, clashes, (x) => norm(x.name));
      if (objs && all.every((x) => x.at != null)) {
        // Logs (history, comments, health updates): everything from both sides, in time order, without repeats.
        const seen = new Set(), out = [];
        const gone = new Set((Array.isArray(base) ? base : []).map((x) => JSON.stringify(x)).filter((k) => !mine.some((x) => JSON.stringify(x) === k) || !theirs.some((x) => JSON.stringify(x) === k)));
        for (const x of theirs.concat(mine)) { const k = JSON.stringify(x); if (!seen.has(k) && !gone.has(k)) { seen.add(k); out.push(x); } }
        return out.sort(cmpLogAt);
      }
      if (all.every((x) => typeof x !== 'object')) {
        // Plain lists (groups, project ids): keep additions from both sides, drop what either side removed.
        const b = new Set(Array.isArray(base) ? base : []), out = [];
        for (const x of mine.concat(theirs)) if (!out.includes(x) && !(b.has(x) && (!mine.includes(x) || !theirs.includes(x)))) out.push(x);
        return out;
      }
    }
    clashes.push({ path, mine, theirs });
    return mine;
  }
  function mergeRows(base, mine, theirs, path, clashes, key) {
    const B = new Map(base.map((x) => [key(x), x])), M = new Map(mine.map((x) => [key(x), x])), T = new Map(theirs.map((x) => [key(x), x]));
    const out = [];
    const order = [...theirs.map(key), ...mine.map(key).filter((k) => !T.has(k))];
    for (const k of order) {
      const b = B.get(k), m = M.get(k), t = T.get(k);
      if (m && t) out.push(mergeValue(b, m, t, path.concat({ key: k }), clashes));
      else if (t) { if (!b) out.push(t); else if (!jeq(b, t)) { out.push(t); clashes.push({ path: path.concat({ key: k }), mine: null, theirs: t, deleted: 'mine' }); } } // I deleted it; they changed it: keep theirs
      else if (m) { if (!b) out.push(m); else if (!jeq(b, m)) { out.push(m); clashes.push({ path: path.concat({ key: k }), mine: m, theirs: null, deleted: 'theirs' }); } }
    }
    return out;
  }
  const MERGE_LISTS = ['projects', 'billing', 'revenue', 'actions', 'risks', 'milestones', 'delays', 'contacts', 'activities', 'upgrades', 'handover'];
  function mergeStates(base, mine, theirs) {
    base = base || blankState(); mine = JSON.parse(JSON.stringify(mine)); theirs = theirs || blankState();
    const clashes = [];
    // New rows on both sides with the same id: renumber mine (and update child pids, delay srcIds, programs, custView).
    let next = Math.max(Number(mine.next) || 1, Number(theirs.next) || 1);
    for (const k of MERGE_LISTS) for (const r of [...(mine[k] || []), ...(theirs[k] || [])]) if (Number(r.id) >= next) next = Number(r.id) + 1;
    for (const tr of [...(mine.trash || []), ...(theirs.trash || [])]) {
      if (tr && tr.project && Number(tr.project.id) >= next) next = Number(tr.project.id) + 1;
      for (const rows of Object.values((tr && tr.rows) || {})) for (const r of Array.isArray(rows) ? rows : []) if (Number(r.id) >= next) next = Number(r.id) + 1;
    }
    const remapP = new Map(), remapRow = new Map();
    for (const k of MERGE_LISTS) {
      const inB = new Set((base[k] || []).map((r) => r.id)), inT = new Map((theirs[k] || []).map((r) => [r.id, r]));
      for (const r of mine[k] || []) {
        if (inB.has(r.id) || !inT.has(r.id) || jeq(inT.get(r.id), r)) continue;
        const oldId = r.id, nid = next++;
        if (k === 'projects') remapP.set(oldId, nid);
        else remapRow.set(k + ':' + oldId, nid);
        r.id = nid;
      }
    }
    if (remapP.size) {
      for (const k of MERGE_LISTS) for (const r of mine[k] || []) if (k !== 'projects' && remapP.has(r.pid) && !(base[k] || []).some((x) => x.id === r.id)) r.pid = remapP.get(r.pid);
      for (const g of (mine.settings && mine.settings.programs) || []) if (Array.isArray(g.pids)) g.pids = g.pids.map((pid) => (remapP.has(pid) ? remapP.get(pid) : pid));
      for (const cv of Object.values((mine.settings && mine.settings.custView) || {})) if (cv && Array.isArray(cv.off)) cv.off = cv.off.map((pid) => (remapP.has(pid) ? remapP.get(pid) : pid));
    }
    if (remapRow.size) {
      for (const d of mine.delays || []) {
        if (d.srcId == null) continue;
        const rk = (d.kind === 'Billing' ? 'billing:' : 'milestones:') + d.srcId;
        if (remapRow.has(rk)) d.srcId = remapRow.get(rk);
      }
    }
    // Remap colliding new program IDs added concurrently on both sides.
    const bProgs = new Set(((base.settings && base.settings.programs) || []).map((g) => g.id));
    const tProgs = new Map(((theirs.settings && theirs.settings.programs) || []).map((g) => [g.id, g]));
    if (mine.settings && Array.isArray(mine.settings.programs)) {
      let nextProg = 1;
      for (const g of [...mine.settings.programs, ...tProgs.values()]) if (Number(g.id) >= nextProg) nextProg = Number(g.id) + 1;
      for (const g of mine.settings.programs) {
        if (bProgs.has(g.id) || !tProgs.has(g.id) || jeq(tProgs.get(g.id), g)) continue;
        g.id = nextProg++;
      }
    }
    const out = {};
    for (const k of MERGE_LISTS) out[k] = mergeRows(base[k] || [], mine[k] || [], theirs[k] || [], [k], clashes, (x) => String(x.id));
    out.users = mergeRows(base.users || [], mine.users || [], theirs.users || [], ['users'], clashes, (x) => String(x.email || '').toLowerCase());
    out.trash = mergeRows(base.trash || [], mine.trash || [], theirs.trash || [], ['trash'], clashes, (x) => String((x.project && x.project.id) || x.id || JSON.stringify(x).slice(0, 80)));
    // If one side deleted a project into trash while the other edited it (reviving the project in out.projects),
    // restore its unmodified child rows from the trash entry and remove the duplicate trash record.
    const activePids = new Set(out.projects.map((p) => p.id));
    const revived = out.trash.filter((tr) => tr && tr.project && activePids.has(tr.project.id));
    if (revived.length) {
      for (const tr of revived) {
        const pid = tr.project.id;
        for (const k of MERGE_LISTS) {
          if (k === 'projects') continue;
          const have = new Set(out[k].map((r) => r.id));
          for (const r of (tr.rows && tr.rows[k]) || []) {
            if (!have.has(r.id)) { out[k].push(Object.assign({}, r, { pid })); have.add(r.id); }
          }
        }
      }
      out.trash = out.trash.filter((tr) => !(tr && tr.project && activePids.has(tr.project.id)));
      for (let i = clashes.length - 1; i >= 0; i--) {
        const c = clashes[i];
        if (c.path[0] === 'trash' && c.path[1] && activePids.has(Number(c.path[1].key))) clashes.splice(i, 1);
      }
    }
    out.settings = mergeValue(base.settings || {}, mine.settings || {}, theirs.settings || {}, ['settings'], clashes);
    out.wsId = theirs.wsId || mine.wsId;
    out.rev = Number(theirs.rev) || 0;
    out.next = next;
    return { state: normalizeState(out), clashes };
  }
  /**
   * Bring in a conflicting copy (for example the one OneDrive keeps when two laptops saved at once). Its values are
   * older than the current file, so only what the current file lacks is taken: rows it does not have (for projects
   * that still exist) and comments or history entries missing from rows it does have.
   */
  function mergeCopy(current, copy) {
    const out = JSON.parse(JSON.stringify(current));
    const src = copy ? JSON.parse(JSON.stringify(copy)) : {};
    let added = 0, joined = 0;
    const trashIds = new Set((out.trash || []).map((t) => t.project && t.project.id));
    const pids = new Set(out.projects.map((p) => p.id));
    const allIds = new Set(MERGE_LISTS.flatMap((k) => out[k].map((r) => r.id)));
    for (const tr of out.trash || []) {
      if (tr && tr.project) allIds.add(tr.project.id);
      for (const rows of Object.values((tr && tr.rows) || {})) for (const r of Array.isArray(rows) ? rows : []) allIds.add(r.id);
    }
    let next = Math.max(Number(out.next) || 1, Number(src.next) || 1);
    for (const id of allIds) if (Number(id) >= next) next = Number(id) + 1;
    const logs = (a, b) => {
      let n = 0;
      for (const k of Object.keys(b)) {
        if (!Array.isArray(b[k]) || !b[k].length || !b[k].every((x) => isObj(x) && x.at != null)) continue;
        const have = new Set((Array.isArray(a[k]) ? a[k] : []).map((x) => JSON.stringify(x)));
        const extra = b[k].filter((x) => !have.has(JSON.stringify(x)));
        if (extra.length) { a[k] = (Array.isArray(a[k]) ? a[k] : []).concat(extra).sort(cmpLogAt); n += extra.length; }
      }
      if (Array.isArray(b.subs) && b.subs.length) {
        a.subs = Array.isArray(a.subs) ? a.subs : [];
        const bySid = new Map(a.subs.map((s) => [s.id, s]));
        for (const s of b.subs) {
          const ms = bySid.get(s.id);
          if (ms) { n += logs(ms, s); continue; }
          const copySub = Object.assign({}, s, { id: nextSubId(a.subs) });
          a.subs.push(copySub); bySid.set(copySub.id, copySub); n++;
        }
      }
      return n;
    };
    const remapP = new Map();
    for (const k of MERGE_LISTS) {
      const by = new Map(out[k].map((r) => [r.id, r]));
      for (const r of src[k] || []) {
        if (k !== 'projects' && remapP.has(r.pid)) r.pid = remapP.get(r.pid);
        const mine = by.get(r.id);
        if (mine && (k === 'projects' || mine.pid === r.pid)) { joined += logs(mine, r); continue; }
        if (k === 'projects' ? trashIds.has(r.id) : !pids.has(r.pid)) continue;
        if (allIds.has(r.id)) {
          const oldId = r.id;
          r.id = next++;
          if (k === 'projects') remapP.set(oldId, r.id);
        }
        out[k].push(r); allIds.add(r.id); by.set(r.id, r); added++;
        if (k === 'projects') pids.add(r.id);
      }
    }
    out.next = Math.max(next, Number(out.next) || 1, Number(src.next) || 1);
    return { state: normalizeState(out), added, joined };
  }
  /** Read or replace the value at a merge clash path (keys and {key: id} row steps). */
  function atPath(state, path, value) {
    let cur = state;
    for (let i = 0; i < path.length; i++) {
      const step = path[i], last = i === path.length - 1;
      if (isObj(step)) {
        if (!Array.isArray(cur)) return undefined;
        const idx = cur.findIndex((x) => {
          const k = x && x.id != null ? x.id : x && x.project && x.project.id != null ? x.project.id : String((x && x.email) || '').toLowerCase();
          return String(k) === step.key;
        });
        if (idx < 0) return undefined;
        if (last && arguments.length > 2) { if (value == null) cur.splice(idx, 1); else cur[idx] = value; return value; }
        cur = cur[idx];
      } else {
        if (!cur || typeof cur !== 'object' || UNSAFE_KEYS.has(step)) return undefined;
        if (last && arguments.length > 2) { cur[step] = value; return value; }
        cur = cur[step];
      }
    }
    return cur;
  }

  function normalizeState(raw) {
    const s = blankState();
    if (raw && typeof raw === 'object') {
      for (const k of COLLECTIONS) if (Array.isArray(raw[k])) s[k] = raw[k].filter((x) => x && typeof x === 'object');
      s.rev = Number.isInteger(raw.rev) ? raw.rev : 0;
      if (typeof raw.wsId === 'string' && /^[a-z0-9-]{4,64}$/i.test(raw.wsId)) s.wsId = raw.wsId;
      s.users = normalizeUsers(raw.users);
      s.settings = normalizeSettings(raw.settings);
      s.trash = normalizeTrash(raw.trash);
    }
    let max = 0;
    for (const k of COLLECTIONS) {
      const seen = new Set(); // ids are unique within each collection
      s[k] = s[k].filter((x) => {
        const id = Number(x.id);
        if (!Number.isInteger(id) || id <= 0 || seen.has(id)) return false;
        seen.add(id);
        x.id = id;
        if (k !== 'projects') x.pid = Number(x.pid);
        max = Math.max(max, id);
        return true;
      });
    }
    const pids = new Set(s.projects.map((p) => p.id));
    for (const k of COLLECTIONS) if (k !== 'projects') s[k] = s[k].filter((x) => pids.has(x.pid));
    // Deleted projects keep their ids, so new rows never reuse them.
    for (const t of s.trash) { max = Math.max(max, t.project.id); for (const rows of Object.values(t.rows)) for (const r of rows) max = Math.max(max, Number(r.id) || 0); }
    const n = raw && Number.isInteger(raw.next) ? raw.next : 1;
    s.next = Math.max(n, max + 1);
    return migrate(s);
  }

  return {
    pad, iso, todayDate, todayISO, addDays, monthFromNow, parseDate, isDate, daysBetween, fmtDate, fmtDateFull, revenueToDate, revenueITD, updateInvoiceBody,
    excelSerialToISO, toISODate, toMonth, esc, norm, mergeBilling, safeUrl, safeSharePointUrl, emailOrBlank, parseNumber, money, moneyShort,
    OPTIONS, pick, pickMany, mapRows, parseFinancials, parseActions, parseRisks, billingDelays,
    ragFromComment, IMPORT_FIELDS, guessColumns, applyColumns, normalizeLayout, normalizeLayouts, layoutAoa,
    SUB_HEADERS, parseSubtasks, attachSubtasks, normalizeSubs, normalizeComments, newComment, nextSubId, isOpenSub, visibleSubs, subProgress,
    isOpenBilling, isOpenMilestone, isOpenAction, isActiveAction, isShared, SHARED, DEFAULT_ORG, BOTH, REM_DEFAULT, normalizeRules, ruleReminder, keptTrash, normalizeTrash, DEFAULT_FY, fiscalQuarter, quarterMonths, CUST_VIEW_DEFAULT, custViewOf, normalizePrograms, normalizeSettings, billingVsRevenue, slipDays, isOverdue, revenueGap, delayDays, runwayBounds,
    actionReminder, dueReminder, recipients, COLLECTIONS, blankState, normalizeState, normalizeUsers, auditFile, parseAudit, auditCsv, mergeStates, mergeCopy, atPath, diffRows, changeLogCsv, normalizeChangeLog,
    BILLING_HEADERS, REVENUE_HEADERS, ACTION_HEADERS, RISK_HEADERS,
    monthOf, normalizeFinMap, finReads, periodOfHeader, periodColumns, guessHeaderRow, sheetTable, distinctValues, monthColumns, readMapped,
    emailList, ownerList, billingName, billingKey, parsePlan, mergePlan, PLAN_HEADERS, listOf, latestVersions, upgradeHistory, invoicesDue, fillTemplate, mailtoLink, DEFAULT_SYSTEMS, SYSTEM_TYPES, systemType, normalizeSystems, DEFAULT_HANDOVER, DEFAULT_INVOICE_SUBJECT, DEFAULT_INVOICE_BODY,
  };
});
