'use strict';

const { pool } = require('../config/db');
const ApiError = require('../utils/ApiError');

/**
 * RECEIVABLES - what clients owe on the invoices made in the ERP (sales tax invoices and advance
 * invoices), with part / full payments recorded against each invoice.
 *
 *   received     = payments recorded against the invoice (client_payments.bill_id)
 *   outstanding  = invoice total - received
 *   status       = paid / partial / pending, and overdue when the due date has passed
 *   forecast     = what should come in over the next few days, date by date (overdue first)
 *
 * segment: 'trading' (clients who buy material), 'project' (project clients) or 'all'.
 */
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const INVOICE_SQL = `
  SELECT b.id, b.kind, b.bill_number, DATE_FORMAT(b.bill_date, '%Y-%m-%d') AS bill_date,
         DATE_FORMAT(COALESCE(b.due_date, DATE_ADD(b.bill_date, INTERVAL COALESCE(c.credit_days, 30) DAY)), '%Y-%m-%d') AS due_date,
         DATEDIFF(COALESCE(b.due_date, DATE_ADD(b.bill_date, INTERVAL COALESCE(c.credit_days, 30) DAY)), CURDATE()) AS days_to_due,
         b.grand_total, b.client_id, b.project_id, b.site_id, b.source,
         COALESCE(c.name, JSON_UNQUOTE(JSON_EXTRACT(b.party, '$.name'))) AS client_name, c.is_trading, c.phone AS client_phone,
         p.name AS project_name, s.name AS site_name,
         COALESCE((SELECT SUM(cp.amount) FROM client_payments cp WHERE cp.bill_id = b.id), 0) AS received,
         (SELECT DATE_FORMAT(MAX(cp.payment_date), '%Y-%m-%d') FROM client_payments cp WHERE cp.bill_id = b.id) AS last_payment
  FROM finance_bills b
  LEFT JOIN clients c ON c.id = b.client_id
  LEFT JOIN projects p ON p.id = b.project_id
  LEFT JOIN sites s ON s.id = b.site_id
  WHERE b.kind IN ('sales_invoice', 'advance_bill')`;

function toInvoice(r) {
  const total = r2(r.grand_total);
  const received = r2(r.received);
  const outstanding = r2(Math.max(0, total - received));
  const days = Number(r.days_to_due);
  return {
    id: r.id, kind: r.kind, billNumber: r.bill_number, billDate: r.bill_date, dueDate: r.due_date,
    daysToDue: outstanding > 0 ? days : null,
    clientId: r.client_id, clientName: r.client_name, clientPhone: r.client_phone, isTrading: Boolean(r.is_trading),
    projectId: r.project_id, projectName: r.project_name, siteId: r.site_id, siteName: r.site_name, source: r.source,
    total, received, outstanding, lastPayment: r.last_payment,
    status: outstanding <= 0 ? 'paid' : received > 0 ? 'partial' : 'pending',
    dueState: outstanding <= 0 ? 'paid' : days < 0 ? 'overdue' : days <= 7 ? 'due_soon' : 'upcoming',
  };
}

function scopeSql({ segment, clientId, projectId, siteId, search }) {
  const where = [];
  const params = [];
  if (segment === 'trading') where.push('c.is_trading = 1');
  else if (segment === 'project') where.push('COALESCE(c.is_trading, 0) = 0');
  if (clientId) { where.push('(b.client_id = ? OR p.client_id = ?)'); params.push(Number(clientId), Number(clientId)); }
  if (projectId) { where.push('b.project_id = ?'); params.push(Number(projectId)); }
  if (siteId) { where.push('b.site_id = ?'); params.push(Number(siteId)); }
  if (search) {
    where.push("(b.bill_number LIKE ? OR c.name LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(b.party, '$.name')) LIKE ? OR p.name LIKE ?)");
    params.push(...Array(4).fill(`%${search}%`));
  }
  return { sql: where.length ? ` AND ${where.join(' AND ')}` : '', params };
}

/** Invoices with received / outstanding, per client totals and overall totals. */
async function listReceivables({ segment = 'trading', status, ...filters } = {}) {
  const scope = scopeSql({ segment, ...filters });
  const [rows] = await pool.query(`${INVOICE_SQL}${scope.sql} ORDER BY due_date, b.id`, scope.params);
  let invoices = rows.map(toInvoice);
  if (status === 'open') invoices = invoices.filter((i) => i.outstanding > 0);
  else if (status === 'overdue') invoices = invoices.filter((i) => i.dueState === 'overdue');
  else if (['paid', 'partial', 'pending'].includes(status)) invoices = invoices.filter((i) => i.status === status);

  const byClient = new Map();
  for (const i of invoices) {
    const k = i.clientId || `name:${i.clientName}`;
    if (!byClient.has(k)) byClient.set(k, { clientId: i.clientId, clientName: i.clientName, clientPhone: i.clientPhone, isTrading: i.isTrading, invoices: 0, total: 0, received: 0, outstanding: 0, overdue: 0, nextDue: null });
    const c = byClient.get(k);
    c.invoices += 1; c.total = r2(c.total + i.total); c.received = r2(c.received + i.received); c.outstanding = r2(c.outstanding + i.outstanding);
    if (i.dueState === 'overdue') c.overdue = r2(c.overdue + i.outstanding);
    if (i.outstanding > 0 && (!c.nextDue || i.dueDate < c.nextDue)) c.nextDue = i.dueDate;
  }
  const sum = (k) => r2(invoices.reduce((s, i) => s + i[k], 0));
  return {
    invoices,
    clients: [...byClient.values()].sort((a, b) => b.outstanding - a.outstanding),
    summary: {
      invoices: invoices.length, total: sum('total'), received: sum('received'), outstanding: sum('outstanding'),
      overdue: r2(invoices.filter((i) => i.dueState === 'overdue').reduce((s, i) => s + i.outstanding, 0)),
      paidCount: invoices.filter((i) => i.status === 'paid').length,
      partialCount: invoices.filter((i) => i.status === 'partial').length,
      pendingCount: invoices.filter((i) => i.status === 'pending').length,
    },
  };
}

/** Expected collections over the next `days` days, date by date, with overdue invoices first. */
async function forecast({ days = 5, segment = 'all', ...filters } = {}) {
  const n = Math.min(14, Math.max(1, Number(days) || 5));
  const scope = scopeSql({ segment, ...filters });
  const [rows] = await pool.query(
    `${INVOICE_SQL}${scope.sql}
       AND COALESCE(b.due_date, DATE_ADD(b.bill_date, INTERVAL COALESCE(c.credit_days, 30) DAY)) <= DATE_ADD(CURDATE(), INTERVAL ? DAY)
     ORDER BY due_date, b.id`,
    [...scope.params, n - 1]
  );
  const open = rows.map(toInvoice).filter((i) => i.outstanding > 0);
  const [[{ today }]] = await pool.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
  const dates = [];
  const t0 = new Date(`${today}T00:00:00Z`);
  for (let k = 0; k < n; k += 1) dates.push(new Date(t0.getTime() + k * 86400000).toISOString().slice(0, 10));
  const groups = [
    { date: null, label: 'Overdue', invoices: open.filter((i) => i.dueDate < today) },
    ...dates.map((d) => ({ date: d, invoices: open.filter((i) => i.dueDate === d) })),
  ].map((g) => ({ ...g, amount: r2(g.invoices.reduce((s, i) => s + i.outstanding, 0)) }));
  return {
    today, days: n, groups,
    summary: {
      overdue: groups[0].amount,
      upcoming: r2(groups.slice(1).reduce((s, g) => s + g.amount, 0)),
      total: r2(groups.reduce((s, g) => s + g.amount, 0)),
      invoices: open.length,
    },
  };
}

async function invoicePayments(billId) {
  const [[b]] = await pool.query(`${INVOICE_SQL} AND b.id = ?`, [billId]);
  if (!b) throw ApiError.notFound('Invoice not found.');
  const [payments] = await pool.query(
    `SELECT cp.id, DATE_FORMAT(cp.payment_date, '%Y-%m-%d') AS payment_date, cp.amount, cp.payment_method, cp.payment_reference, cp.notes,
            u.full_name AS created_by_name
     FROM client_payments cp LEFT JOIN users u ON u.id = cp.created_by WHERE cp.bill_id = ? ORDER BY cp.payment_date, cp.id`,
    [billId]
  );
  return {
    invoice: toInvoice(b),
    payments: payments.map((p) => ({
      id: p.id, paymentDate: p.payment_date, amount: r2(p.amount), method: p.payment_method, reference: p.payment_reference,
      notes: p.notes, createdByName: p.created_by_name,
    })),
  };
}

/** Record a part / full payment against one invoice (also counts in Client Payments for project invoices). */
async function recordPayment(billId, payload, userId) {
  const { invoice } = await invoicePayments(billId);
  const amount = r2(Number(payload.amount));
  const errs = {};
  if (!(amount > 0)) errs.amount = 'Enter the amount received.';
  else if (amount > invoice.outstanding + 0.005) errs.amount = `Only ₹${invoice.outstanding.toLocaleString('en-IN')} is outstanding on this invoice.`;
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);
  await pool.query(
    `INSERT INTO client_payments
      (client_id, project_id, invoice_reference, payment_reference, payment_date, amount, payment_method, payment_status, notes, created_by, is_advance, bill_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?)`,
    [
      // A trading client's payment is not the project client's money: it stays off the project's Client Payments.
      invoice.clientId, invoice.isTrading ? null : invoice.projectId, invoice.billNumber,
      String(payload.reference || '').trim().slice(0, 100) || `RCPT-${Date.now()}`,
      payload.payment_date || new Date().toISOString().slice(0, 10), amount,
      String(payload.method || 'bank_transfer').slice(0, 30), String(payload.notes || '').trim().slice(0, 500) || null,
      userId || null, invoice.kind === 'advance_bill' ? 1 : 0, invoice.id,
    ]
  );
  return invoicePayments(billId);
}

async function deletePayment(paymentId) {
  const [[p]] = await pool.query('SELECT bill_id FROM client_payments WHERE id = ?', [paymentId]);
  if (!p || !p.bill_id) throw ApiError.notFound('Payment not found.');
  await pool.query('DELETE FROM client_payments WHERE id = ?', [paymentId]);
  return invoicePayments(p.bill_id);
}

module.exports = { listReceivables, forecast, invoicePayments, recordPayment, deletePayment };
