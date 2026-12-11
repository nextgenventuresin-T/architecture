'use strict';

const crypto = require('crypto');
const { pool } = require('../config/db');
const ApiError = require('../utils/ApiError');

/**
 * BILLS MADE IN THE ERP - Sales Tax Invoice, Advance Invoice, vendor Purchase Order.
 *
 * GST is worked out here, never trusted from the browser: per item, amount = qty x rate less
 * discount; tax at the item's GST rate - IGST when the party's state differs from the company's,
 * otherwise CGST + SGST (half each). Every bill is also filed in finance_documents (bill_id),
 * so it shows in Finance > Documents.
 */
const KINDS = {
  sales_invoice: { label: 'Tax Invoice', docType: 'sales_invoice', prefixField: 'invoice_prefix', defaultFlag: 'is_default_invoice' },
  advance_bill: { label: 'Advance Invoice', docType: 'advance_bill', prefixField: 'invoice_prefix', defaultFlag: 'is_default_invoice' },
  vendor_po: { label: 'Purchase Order', docType: 'vendor_po', prefixField: 'po_prefix', defaultFlag: 'is_default_po' },
};

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const json = (v, fallback) => {
  if (v == null) return fallback;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return fallback; }
};
/** 'YYYY-MM-DD' + n days (calendar arithmetic in UTC, so the server's time zone never shifts it). */
function addDays(isoDate, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(n || 0)));
  return d.toISOString().slice(0, 10);
}
const str = (v, max = 500) => (v == null ? null : String(v).trim().slice(0, max) || null);

async function companyFor(kind, companyId, conn = pool) {
  if (companyId) {
    const [[c]] = await conn.query('SELECT * FROM company_profiles WHERE id = ?', [companyId]);
    if (!c) throw ApiError.badRequest('Check the highlighted fields.', { company_id: 'Choose the company.' });
    return c;
  }
  const flag = KINDS[kind].defaultFlag;
  const [[c]] = await conn.query(`SELECT * FROM company_profiles ORDER BY ${flag} DESC, id LIMIT 1`);
  return c || null;
}

/** Normalise the items and work out the GST and totals. */
function computeTotals(rawItems, taxMode) {
  const items = (Array.isArray(rawItems) ? rawItems : []).map((it) => {
    const qty = Number(it.quantity ?? it.qty) || 0;
    const rate = Number(it.rate) || 0;
    const disc = Math.min(100, Math.max(0, Number(it.discount_pct ?? it.discountPct ?? it.discount) || 0));
    const gst = Math.max(0, Number(it.gst_rate ?? it.gstRate) || 0);
    const amount = r2(qty * rate * (1 - disc / 100));
    return {
      description: str(it.description, 300), details: str(it.details, 300), hsn: str(it.hsn, 20),
      dueOn: str(it.due_on ?? it.dueOn, 20), quantity: qty, unit: str(it.unit, 20) || '', rate, discountPct: disc,
      gstRate: gst, amount, tax: taxMode === 'none' ? 0 : r2(amount * gst / 100),
    };
  }).filter((it) => it.description && (it.quantity || it.amount));
  const taxable = r2(items.reduce((s, it) => s + it.amount, 0));
  const tax = r2(items.reduce((s, it) => s + it.tax, 0));
  // HSN-wise summary, as printed under the items.
  const hsnMap = new Map();
  for (const it of items) {
    const k = `${it.hsn || '-'}|${it.gstRate}`;
    const h = hsnMap.get(k) || { hsn: it.hsn || '', gstRate: it.gstRate, taxable: 0, tax: 0 };
    h.taxable = r2(h.taxable + it.amount); h.tax = r2(h.tax + it.tax);
    hsnMap.set(k, h);
  }
  return { items, taxable, tax, hsnSummary: [...hsnMap.values()] };
}

function taxModeFor(company, party, requested) {
  if (requested === 'none') return 'none';
  if (requested === 'igst' || requested === 'cgst_sgst') return requested;
  const a = String(company?.state_code || '').trim();
  const b = String(party?.stateCode || '').trim();
  return a && b && a === b ? 'cgst_sgst' : 'igst';
}

const toCompany = (c) => (c ? {
  id: c.id, name: c.name, branch: c.branch, label: c.branch ? `${c.name} (${c.branch})` : c.name, address: c.address, gstin: c.gstin, stateName: c.state_name, stateCode: c.state_code,
  email: c.email, phone: c.phone, udyam: c.udyam, bankHolder: c.bank_holder, bankName: c.bank_name,
  bankAccount: c.bank_account, bankBranchIfsc: c.bank_branch_ifsc, terms: c.terms, jurisdiction: c.jurisdiction,
} : null);

function toBill(r, company) {
  const { items, taxable, tax, hsnSummary } = computeTotals(json(r.items, []), r.tax_mode);
  return {
    id: r.id, kind: r.kind, kindLabel: KINDS[r.kind]?.label || r.kind, companyId: r.company_id,
    billNumber: r.bill_number, billDate: r.bill_date, dueDate: r.due_date || null, source: r.source || null,
    procurementBatchId: r.procurement_batch_id || null, clientId: r.client_id, vendorId: r.vendor_id,
    projectId: r.project_id, siteId: r.site_id, projectName: r.project_name || null, siteName: r.site_name || null,
    party: json(r.party, {}), consignee: json(r.consignee, null), meta: json(r.meta, {}),
    items, hsnSummary, taxMode: r.tax_mode, taxableTotal: taxable, taxTotal: tax,
    roundOff: Number(r.round_off || 0), grandTotal: Number(r.grand_total || 0), notes: r.notes,
    company: company ? toCompany(company) : undefined, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

const BILL_SELECT = `SELECT b.*, p.name AS project_name, s.name AS site_name FROM finance_bills b
  LEFT JOIN projects p ON p.id = b.project_id LEFT JOIN sites s ON s.id = b.site_id`;

async function getBill(id, conn = pool) {
  const [[r]] = await conn.query(`${BILL_SELECT} WHERE b.id = ?`, [id]);
  if (!r) throw ApiError.notFound('Bill not found.');
  const [[c]] = await conn.query('SELECT * FROM company_profiles WHERE id = ?', [r.company_id || 0]);
  return toBill(r, c || null);
}

async function listBills({ kind, clientId, projectId, siteId, search } = {}) {
  const where = [];
  const params = [];
  if (kind && KINDS[kind]) { where.push('b.kind = ?'); params.push(kind); }
  if (clientId) { where.push('(b.client_id = ? OR p.client_id = ?)'); params.push(Number(clientId), Number(clientId)); }
  if (projectId) { where.push('b.project_id = ?'); params.push(Number(projectId)); }
  if (siteId) { where.push('b.site_id = ?'); params.push(Number(siteId)); }
  if (search) {
    where.push("(b.bill_number LIKE ? OR JSON_UNQUOTE(JSON_EXTRACT(b.party, '$.name')) LIKE ? OR p.name LIKE ?)");
    params.push(`%${search}%`, `%${search}%`, `%${search}%`);
  }
  const [rows] = await pool.query(
    `${BILL_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY b.bill_date DESC, b.id DESC LIMIT 500`, params
  );
  return rows.map((r) => {
    const b = toBill(r, null);
    return {
      id: b.id, kind: b.kind, kindLabel: b.kindLabel, billNumber: b.billNumber, billDate: b.billDate, dueDate: b.dueDate,
      source: b.source, clientId: b.clientId, party: b.party, partyName: b.party?.name || null, projectName: b.projectName, siteName: b.siteName,
      taxableTotal: b.taxableTotal, taxTotal: b.taxTotal, grandTotal: b.grandTotal,
    };
  });
}

/** Next number for this company / kind: prefix + 4 digits, after the highest one used. */
async function nextNumber(kind, companyId) {
  if (!KINDS[kind]) throw ApiError.badRequest('Unknown bill type.');
  const company = await companyFor(kind, companyId);
  const prefix = company?.[KINDS[kind].prefixField] || '';
  const [rows] = await pool.query(
    'SELECT bill_number FROM finance_bills WHERE company_id <=> ? AND bill_number LIKE ? ORDER BY id DESC LIMIT 200',
    [company?.id || null, `${prefix}%`]
  );
  let max = 0;
  for (const r of rows) {
    const n = Number(String(r.bill_number).slice(prefix.length).replace(/\D/g, ''));
    if (n > max) max = n;
  }
  return { companyId: company?.id || null, number: `${prefix}${String(max + 1).padStart(4, '0')}` };
}

const GST_STATES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland',
  14: 'Manipur', 15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha',
  22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra & Nagar Haveli and Daman & Diu', 27: 'Maharashtra',
  29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman & Nicobar Islands',
  36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh',
};

/** The party (buyer / supplier) block, filled from the client / vendor record when not typed. */
async function partyFrom(payload, kind) {
  const p = json(payload.party, {}) || {};
  const party = {
    name: str(p.name, 200), address: str(p.address, 600), gstin: str(p.gstin, 20),
    stateName: str(p.stateName, 60), stateCode: str(p.stateCode, 4), phone: str(p.phone, 40), email: str(p.email, 160),
  };
  if (!party.name) {
    if (kind === 'vendor_po' && payload.vendor_id) {
      const [[v]] = await pool.query('SELECT * FROM vendors WHERE id = ?', [payload.vendor_id]);
      if (v) Object.assign(party, { name: v.name, address: [v.billing_address || v.address, v.city].filter(Boolean).join(', ') || null, gstin: v.gst_number || null, phone: v.phone || null, email: v.email || null });
    } else if (payload.client_id) {
      const [[c]] = await pool.query('SELECT * FROM clients WHERE id = ?', [payload.client_id]);
      if (c) Object.assign(party, { name: c.name, address: c.billing_address || c.address || c.corporate_address || null, gstin: c.gstin || null, phone: c.phone || null, email: c.email || null });
    }
  }
  // The first two digits of a GSTIN are the state code.
  if (!party.stateCode && /^\d{2}/.test(party.gstin || '')) party.stateCode = party.gstin.slice(0, 2);
  if (!party.stateName && party.stateCode) party.stateName = GST_STATES[party.stateCode] || null;
  return party;
}

async function saveBill(id, payload, userId) {
  const kind = id ? null : payload.kind;
  const existing = id ? await getBill(id) : null;
  const k = existing ? existing.kind : kind;
  const errs = {};
  if (!KINDS[k]) errs.kind = 'Choose the bill type.';
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);

  // Links: site -> project -> client.
  let projectId = payload.project_id ? Number(payload.project_id) : null;
  const siteId = payload.site_id ? Number(payload.site_id) : null;
  if (siteId) {
    const [[s]] = await pool.query('SELECT project_id FROM sites WHERE id = ?', [siteId]);
    if (!s) throw ApiError.badRequest('Check the highlighted fields.', { site_id: 'That site does not exist.' });
    projectId = Number(s.project_id);
  }
  let clientId = payload.client_id ? Number(payload.client_id) : null;
  if (!clientId && projectId && k !== 'vendor_po') {
    const [[p]] = await pool.query('SELECT client_id FROM projects WHERE id = ?', [projectId]);
    clientId = p?.client_id || null;
  }
  const vendorId = k === 'vendor_po' && payload.vendor_id ? Number(payload.vendor_id) : null;

  const company = await companyFor(k, payload.company_id ? Number(payload.company_id) : existing?.companyId);
  const party = await partyFrom({ ...payload, client_id: clientId, vendor_id: vendorId }, k);
  if (!party.name) errs.party = k === 'vendor_po' ? 'Choose the vendor or enter the supplier name.' : 'Choose the client or enter the buyer name.';
  const billDate = payload.bill_date || null;
  if (!billDate) errs.bill_date = 'Enter the date.';
  const taxMode = taxModeFor(company, party, payload.tax_mode);
  const { items, taxable, tax } = computeTotals(json(payload.items, []), taxMode);
  if (!items.length) errs.items = 'Add at least one item with a description and quantity.';
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);
  const roundOff = r2(Number(payload.round_off) || 0);
  // Due date: as entered, else invoice date + the client's credit days (default 30). Not used on purchase orders.
  let dueDate = payload.due_date ? String(payload.due_date).slice(0, 10) : null;
  if (!dueDate && k !== 'vendor_po') {
    const [[cd]] = clientId ? await pool.query('SELECT credit_days FROM clients WHERE id = ?', [clientId]) : [[null]];
    dueDate = addDays(billDate, cd?.credit_days != null ? Number(cd.credit_days) : 30);
  }
  const grand = r2(taxable + tax + roundOff);

  let billNumber = str(payload.bill_number, 80);
  if (!billNumber) billNumber = (await nextNumber(k, company?.id)).number;
  const [[dup]] = await pool.query(
    'SELECT id FROM finance_bills WHERE bill_number = ? AND kind = ? AND company_id <=> ? AND id <> ?',
    [billNumber, k, company?.id || null, id || 0]
  );
  if (dup) throw ApiError.badRequest('Check the highlighted fields.', { bill_number: 'That number is already used.' });

  const consigneeRaw = json(payload.consignee, null);
  const consignee = consigneeRaw && consigneeRaw.name ? {
    name: str(consigneeRaw.name, 200), address: str(consigneeRaw.address, 600), gstin: str(consigneeRaw.gstin, 20),
    stateName: str(consigneeRaw.stateName, 60), stateCode: str(consigneeRaw.stateCode, 4),
  } : null;
  const metaRaw = json(payload.meta, {}) || {};
  const META_KEYS = ['deliveryNote', 'referenceNo', 'referenceDate', 'buyerOrderNo', 'buyerOrderDate', 'dispatchDocNo',
    'dispatchedThrough', 'destination', 'termsOfPayment', 'otherReferences', 'termsOfDelivery', 'deliveryNoteDate',
    'irn', 'ackNo', 'ackDate'];
  const meta = Object.fromEntries(META_KEYS.map((m) => [m, str(metaRaw[m], 200)]).filter(([, v]) => v));
  const itemsToStore = items.map(({ tax: _t, ...rest }) => rest);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const cols = {
      company_id: company?.id || null, bill_number: billNumber, bill_date: billDate, client_id: clientId, vendor_id: vendorId,
      project_id: projectId, site_id: siteId, party: JSON.stringify(party), consignee: consignee ? JSON.stringify(consignee) : null,
      meta: JSON.stringify(meta), items: JSON.stringify(itemsToStore), tax_mode: taxMode, taxable_total: taxable,
      tax_total: tax, round_off: roundOff, grand_total: grand, notes: str(payload.notes, 2000), due_date: dueDate,
      source: str(payload.source, 20) || existing?.source || null,
      procurement_batch_id: payload.procurement_batch_id ? Number(payload.procurement_batch_id) : existing?.procurementBatchId || null,
    };
    let billId = id;
    if (id) {
      await conn.query(`UPDATE finance_bills SET ${Object.keys(cols).map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...Object.values(cols), id]);
    } else {
      const [res] = await conn.query(
        `INSERT INTO finance_bills (kind, ${Object.keys(cols).join(', ')}, created_by) VALUES (?, ${Object.keys(cols).map(() => '?').join(', ')}, ?)`,
        [k, ...Object.values(cols), userId || null]
      );
      billId = res.insertId;
    }
    // Keep its Documents entry in step.
    const docCols = [KINDS[k].docType, `${KINDS[k].label} ${billNumber}`, billNumber, billDate, clientId, projectId, siteId, vendorId, grand];
    const [[doc]] = await conn.query('SELECT id FROM finance_documents WHERE bill_id = ?', [billId]);
    if (doc) {
      await conn.query(
        `UPDATE finance_documents SET doc_type = ?, title = ?, doc_number = ?, doc_date = ?, client_id = ?, project_id = ?, site_id = ?,
           vendor_id = ?, amount = ? WHERE id = ?`, [...docCols, doc.id]
      );
    } else {
      await conn.query(
        `INSERT INTO finance_documents (doc_type, title, doc_number, doc_date, client_id, project_id, site_id, vendor_id, amount, bill_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [...docCols, billId, userId || null]
      );
    }
    await conn.commit();
    return getBill(billId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function deleteBill(id) {
  await getBill(id);
  await pool.query('DELETE FROM finance_documents WHERE bill_id = ?', [id]);
  await pool.query("DELETE FROM share_links WHERE kind = 'bill' AND ref_id = ?", [id]);
  // Procurement lines it was released for can be invoiced again.
  await pool.query('UPDATE procurement_requests SET sale_bill_id = NULL WHERE sale_bill_id = ?', [id]);
  await pool.query('UPDATE client_payments SET bill_id = NULL WHERE bill_id = ?', [id]);
  await pool.query('DELETE FROM finance_bills WHERE id = ?', [id]);
  return { id: Number(id), deleted: true };
}

// ------------------------------------------------------------------ share links
/** A private link (default 30 days) to view / download a bill or payslip without signing in. */
async function createShareLink(kind, refId, userId, days = 30) {
  if (!['bill', 'payslip'].includes(kind)) throw ApiError.badRequest('Unknown share type.');
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    'INSERT INTO share_links (token, kind, ref_id, expires_at, created_by) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY), ?)',
    [token, kind, refId, Math.min(90, Math.max(1, Number(days) || 30)), userId || null]
  );
  const [[row]] = await pool.query('SELECT expires_at FROM share_links WHERE token = ?', [token]);
  return { token, expiresAt: row.expires_at };
}

async function resolveShareLink(token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(String(token || ''))) throw ApiError.notFound('This link is not valid.');
  const [[row]] = await pool.query('SELECT kind, ref_id, expires_at FROM share_links WHERE token = ? AND expires_at > NOW()', [token]);
  if (!row) throw ApiError.notFound('This link has expired or is not valid. Ask for a new one.');
  if (row.kind === 'bill') return { kind: 'bill', expiresAt: row.expires_at, bill: await getBill(row.ref_id) };
  const payroll = require('./payrollService');
  return { kind: 'payslip', expiresAt: row.expires_at, payslip: await payroll.getPayslip(row.ref_id) };
}

module.exports = {
  KINDS, listBills, getBill, saveBill, deleteBill, nextNumber, createShareLink, resolveShareLink,
  computeTotals, toCompany, addDays,
};
