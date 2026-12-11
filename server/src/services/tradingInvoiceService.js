'use strict';

const { pool } = require('../config/db');
const ApiError = require('../utils/ApiError');
const bills = require('./billsService');

/**
 * TRADING SALES FROM PROCUREMENT.
 *
 * Material bought through a procurement can be sold - all of it or part (the rest goes to the
 * company's own site) - to a trading client. Each line carries the trading client, the quantity
 * sold and the selling price. "Release invoice" turns the chosen lines into a GST tax invoice
 * from the company picked in the drop-down; it is filed in Invoices & Documents under the
 * line's project / site (or none for a pure trading sale) and can be downloaded and shared.
 */
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Companies and trading clients for the drop-downs. */
async function options() {
  const [companies] = await pool.query('SELECT * FROM company_profiles ORDER BY id');
  const [clients] = await pool.query(
    "SELECT id, name, gstin, phone, credit_days FROM clients WHERE is_trading = 1 AND COALESCE(status, 'active') = 'active' ORDER BY name"
  );
  return {
    companies: companies.map((c) => ({
      id: c.id, label: c.branch ? `${c.name} (${c.branch})` : c.name, stateCode: c.state_code,
      isDefaultInvoice: Boolean(c.is_default_invoice),
    })),
    tradingClients: clients.map((c) => ({ id: c.id, name: c.name, gstin: c.gstin, phone: c.phone, creditDays: c.credit_days != null ? Number(c.credit_days) : 30 })),
  };
}

async function loadLines(requestIds) {
  const ids = [...new Set((requestIds || []).map(Number).filter((n) => n > 0))];
  if (!ids.length) return [];
  const [rows] = await pool.query(
    `SELECT r.id, r.request_number, r.quantity, r.unit, r.project_id, r.site_id, r.batch_id, r.status, r.sale_bill_id,
            r.purchase_rate, r.estimated_rate, r.material_id, r.tool_id,
            COALESCE(m.name, t.name, 'Item') AS item_name, COALESCE(m.unit, r.unit, 'Nos') AS item_unit,
            pb.batch_number, sb.id AS live_bill_id
     FROM procurement_requests r
     LEFT JOIN materials m ON m.id = r.material_id
     LEFT JOIN tools t ON t.id = r.tool_id
     LEFT JOIN procurement_batches pb ON pb.id = r.batch_id
     LEFT JOIN finance_bills sb ON sb.id = r.sale_bill_id
     WHERE r.id IN (?)`,
    [ids]
  );
  return rows;
}

/** Validate the sale lines: quantity sold between 0 and the procured quantity, a price set. */
function checkLines(lines, rows, { requireRate }) {
  const byId = new Map(rows.map((r) => [Number(r.id), r]));
  const errors = {};
  const clean = [];
  lines.forEach((l, i) => {
    const row = byId.get(Number(l.request_id));
    if (!row) { errors[`lines.${i}`] = 'That procurement line does not exist.'; return; }
    const qty = Number(l.sale_quantity);
    const rate = l.sale_rate === '' || l.sale_rate == null ? null : Number(l.sale_rate);
    const gst = l.sale_gst_rate === '' || l.sale_gst_rate == null ? 18 : Number(l.sale_gst_rate);
    if (!(qty > 0)) { errors[`lines.${i}.sale_quantity`] = 'Enter the quantity sold.'; return; }
    if (qty > Number(row.quantity) + 1e-9) { errors[`lines.${i}.sale_quantity`] = `At most ${Number(row.quantity)} ${row.item_unit} (the procured quantity).`; return; }
    if (requireRate && !(rate > 0)) { errors[`lines.${i}.sale_rate`] = 'Enter the selling price.'; return; }
    if (rate != null && !(rate >= 0)) { errors[`lines.${i}.sale_rate`] = 'Price cannot be negative.'; return; }
    if (!(gst >= 0 && gst <= 28)) { errors[`lines.${i}.sale_gst_rate`] = 'GST 0 to 28%.'; return; }
    clean.push({ row, qty, rate, gst, hsn: String(l.hsn || '').trim().slice(0, 20) || null });
  });
  return { errors, clean };
}

/** Save the trading client + quantity sold + selling price on lines (before the invoice is released). */
async function saveSale({ trading_client_id: clientId, lines = [] }) {
  if (clientId) {
    const [[c]] = await pool.query('SELECT id FROM clients WHERE id = ? AND is_trading = 1', [clientId]);
    if (!c) throw ApiError.badRequest('Check the highlighted fields.', { trading_client_id: 'Choose a trading client.' });
  }
  const rows = await loadLines(lines.map((l) => l.request_id));
  const { errors, clean } = checkLines(lines.filter((l) => Number(l.sale_quantity) > 0), rows, { requireRate: false });
  if (Object.keys(errors).length) throw ApiError.badRequest('Check the highlighted lines.', errors);
  for (const c of clean) {
    if (c.row.live_bill_id) continue; // already invoiced: change it on the invoice
    await pool.query(
      'UPDATE procurement_requests SET trading_client_id = ?, sale_quantity = ?, sale_rate = ?, sale_gst_rate = ? WHERE id = ?',
      [clientId || null, c.qty, c.rate, c.gst, c.row.id]
    );
  }
  // Lines with no quantity sold are cleared (unless already invoiced).
  const sold = new Set(clean.map((c) => Number(c.row.id)));
  for (const l of lines) {
    const row = rows.find((r) => Number(r.id) === Number(l.request_id));
    if (row && !row.live_bill_id && !sold.has(Number(row.id))) {
      await pool.query('UPDATE procurement_requests SET trading_client_id = NULL, sale_quantity = NULL, sale_rate = NULL, sale_gst_rate = NULL WHERE id = ?', [row.id]);
    }
  }
  return { saved: clean.length };
}

/** Release the GST invoice for the chosen lines. */
async function release(payload, userId) {
  const errors = {};
  const clientId = Number(payload.trading_client_id) || null;
  if (!clientId) errors.trading_client_id = 'Choose the trading client.';
  const companyId = Number(payload.company_id) || null;
  if (!companyId) errors.company_id = 'Choose the company releasing the invoice.';
  const lines = (Array.isArray(payload.lines) ? payload.lines : []).filter((l) => Number(l.sale_quantity) > 0);
  if (!lines.length) errors.lines = 'Enter the quantity sold on at least one line.';
  if (Object.keys(errors).length) throw ApiError.badRequest('Check the highlighted fields.', errors);

  const [[client]] = await pool.query('SELECT id FROM clients WHERE id = ? AND is_trading = 1', [clientId]);
  if (!client) throw ApiError.badRequest('Check the highlighted fields.', { trading_client_id: 'Choose a trading client.' });
  const rows = await loadLines(lines.map((l) => l.request_id));
  const check = checkLines(lines, rows, { requireRate: true });
  Object.assign(errors, check.errors);
  for (const c of check.clean) {
    if (c.row.live_bill_id) errors[`lines.${check.clean.indexOf(c)}`] = `${c.row.request_number} is already on an invoice.`;
    if (['draft', 'rejected', 'cancelled'].includes(c.row.status)) errors[`lines.${check.clean.indexOf(c)}`] = `${c.row.request_number} is ${c.row.status} - it cannot be invoiced.`;
  }
  if (Object.keys(errors).length) throw ApiError.badRequest('Check the highlighted lines.', errors);

  const clean = check.clean;
  const same = (k) => (clean.every((c) => c.row[k] && Number(c.row[k]) === Number(clean[0].row[k])) ? Number(clean[0].row[k]) : null);
  const projectId = same('project_id');
  const siteId = projectId ? same('site_id') : null;
  const batchId = same('batch_id');
  const refs = clean[0].row.batch_number && batchId ? clean[0].row.batch_number : clean.map((c) => c.row.request_number).join(', ');

  const base = {
    kind: 'sales_invoice', company_id: companyId, client_id: clientId, project_id: projectId, site_id: siteId,
    bill_date: payload.bill_date || new Date().toISOString().slice(0, 10), due_date: payload.due_date || null,
    source: 'procurement', procurement_batch_id: batchId,
    meta: { ...(payload.meta && typeof payload.meta === 'object' ? payload.meta : {}), otherReferences: `Procurement ${refs}`.slice(0, 200) },
    notes: payload.notes || null,
    items: clean.map((c) => ({ description: c.row.item_name, hsn: c.hsn, quantity: c.qty, unit: c.row.item_unit, rate: c.rate, gstRate: c.gst })),
  };
  let bill = await bills.saveBill(null, base, userId);
  // Round the total to the rupee, as on the company's invoices.
  const raw = r2(bill.taxableTotal + bill.taxTotal);
  const roundOff = r2(Math.round(raw) - raw);
  if (payload.round !== false && roundOff !== 0) {
    // Same due date rule as the first save (entered date, else invoice date + credit days).
    bill = await bills.saveBill(bill.id, { ...base, bill_number: bill.billNumber, round_off: roundOff }, userId);
  }
  for (const c of clean) {
    await pool.query(
      'UPDATE procurement_requests SET trading_client_id = ?, sale_quantity = ?, sale_rate = ?, sale_gst_rate = ?, sale_bill_id = ? WHERE id = ?',
      [clientId, c.qty, c.rate, c.gst, bill.id, c.row.id]
    );
  }
  return bill;
}

/** A bill released from procurement (for viewing / downloading / sharing from Procurement). */
async function getSaleBill(billId) {
  const bill = await bills.getBill(billId);
  if (bill.source !== 'procurement') throw ApiError.notFound('Invoice not found.');
  return bill;
}

async function shareSaleBill(billId, userId) {
  await getSaleBill(billId);
  return bills.createShareLink('bill', billId, userId);
}

module.exports = { options, saveSale, release, getSaleBill, shareSaleBill };
