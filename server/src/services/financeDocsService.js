'use strict';

const { pool } = require('../config/db');
const ApiError = require('../utils/ApiError');

/**
 * FINANCE DOCUMENTS & COMPANY DETAILS.
 *
 *   Company profiles : the details printed on invoices / purchase orders. Two companies
 *                      (ABCD India, ABCD India Works Pvt Ltd), editable in Finance.
 *   Documents        : every finance document, project-wise - a client's purchase order (with
 *                      its value and the advance paid), advance bills, sales invoices, vendor
 *                      POs / bills and anything else uploaded. Files live in the database.
 */

const DOC_TYPES = {
  client_po: 'Client Purchase Order',
  advance_bill: 'Advance Bill',
  sales_invoice: 'Sales Invoice',
  vendor_po: 'Vendor Purchase Order',
  vendor_bill: 'Vendor Bill',
  other: 'Other',
};

const PROFILE_FIELDS = [
  'name', 'address', 'gstin', 'state_name', 'state_code', 'email', 'phone', 'udyam',
  'bank_holder', 'bank_name', 'bank_account', 'bank_branch_ifsc', 'terms', 'jurisdiction',
  'invoice_prefix', 'po_prefix', 'branch',
];

const toProfile = (r) => ({
  id: r.id, code: r.code, name: r.name, branch: r.branch, label: r.branch ? `${r.name} (${r.branch})` : r.name,
  address: r.address, gstin: r.gstin,
  stateName: r.state_name, stateCode: r.state_code, email: r.email, phone: r.phone, udyam: r.udyam,
  bankHolder: r.bank_holder, bankName: r.bank_name, bankAccount: r.bank_account, bankBranchIfsc: r.bank_branch_ifsc,
  terms: r.terms, jurisdiction: r.jurisdiction, invoicePrefix: r.invoice_prefix, poPrefix: r.po_prefix,
  isDefaultInvoice: Boolean(r.is_default_invoice), isDefaultPo: Boolean(r.is_default_po), updatedAt: r.updated_at,
});

async function listProfiles() {
  const [rows] = await pool.query('SELECT * FROM company_profiles ORDER BY id');
  return rows.map(toProfile);
}

/** Add another company / GST registration for invoices (Finance > Company Details). */
async function createProfile(payload) {
  const name = String(payload.name || '').trim();
  if (!name) throw ApiError.badRequest('Check the highlighted fields.', { name: 'Enter the company name.' });
  const gstin = String(payload.gstin || '').trim().toUpperCase() || null;
  if (gstin) {
    const [[dup]] = await pool.query('SELECT id FROM company_profiles WHERE gstin = ?', [gstin]);
    if (dup) throw ApiError.badRequest('Check the highlighted fields.', { gstin: 'A company with this GSTIN already exists.' });
  }
  const code = `co_${Date.now().toString(36)}`;
  const [r] = await pool.query(
    'INSERT INTO company_profiles (code, name, gstin, state_code) VALUES (?, ?, ?, ?)',
    [code, name, gstin, gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null]
  );
  return updateProfile(r.insertId, { ...payload, name, gstin });
}

/** Remove a company that no invoice / purchase order uses yet. */
async function deleteProfile(id) {
  const [[row]] = await pool.query('SELECT id FROM company_profiles WHERE id = ?', [id]);
  if (!row) throw ApiError.notFound('Company not found.');
  const [[used]] = await pool.query('SELECT COUNT(*) AS n FROM finance_bills WHERE company_id = ?', [id]);
  if (used.n > 0) throw ApiError.badRequest(`This company is on ${used.n} invoice(s) / purchase order(s), so it cannot be deleted.`);
  const [[count]] = await pool.query('SELECT COUNT(*) AS n FROM company_profiles');
  if (count.n <= 1) throw ApiError.badRequest('Keep at least one company.');
  await pool.query('DELETE FROM company_profiles WHERE id = ?', [id]);
  return { id: Number(id), deleted: true };
}

async function updateProfile(id, payload) {
  const [[row]] = await pool.query('SELECT id FROM company_profiles WHERE id = ?', [id]);
  if (!row) throw ApiError.notFound('Company not found.');
  // Accept snake_case or camelCase from the form.
  const camel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  const sets = [];
  const params = [];
  for (const f of PROFILE_FIELDS) {
    const v = payload[f] !== undefined ? payload[f] : payload[camel(f)];
    if (v === undefined) continue;
    if (f === 'name' && !String(v || '').trim()) throw ApiError.badRequest('Check the highlighted fields.', { name: 'Enter the company name.' });
    sets.push(`${f} = ?`);
    params.push(v === null ? null : String(v).trim() || null);
  }
  if (sets.length) await pool.query(`UPDATE company_profiles SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  const [[fresh]] = await pool.query('SELECT * FROM company_profiles WHERE id = ?', [id]);
  return toProfile(fresh);
}

const DOC_SELECT = `
  SELECT d.id, d.bill_id, d.doc_type, d.title, d.doc_number, d.doc_date, d.client_id, d.project_id, d.site_id, d.vendor_id,
         d.amount, d.notes, d.file_name, d.file_type, d.file_size, d.created_at, d.updated_at,
         c.name AS client_name, p.name AS project_name, p.code AS project_code, s.name AS site_name,
         v.name AS vendor_name, u.full_name AS created_by_name,
         (SELECT COALESCE(SUM(cp.amount), 0) FROM client_payments cp WHERE cp.document_id = d.id) AS advance_paid
  FROM finance_documents d
  LEFT JOIN clients c ON c.id = d.client_id
  LEFT JOIN projects p ON p.id = d.project_id
  LEFT JOIN sites s ON s.id = d.site_id
  LEFT JOIN vendors v ON v.id = d.vendor_id
  LEFT JOIN users u ON u.id = d.created_by`;

const toDoc = (r) => ({
  id: r.id, billId: r.bill_id || null, docType: r.doc_type, docTypeLabel: DOC_TYPES[r.doc_type] || r.doc_type,
  title: r.title, docNumber: r.doc_number, docDate: r.doc_date,
  clientId: r.client_id, clientName: r.client_name, projectId: r.project_id, projectName: r.project_name,
  projectCode: r.project_code, siteId: r.site_id, siteName: r.site_name, vendorId: r.vendor_id, vendorName: r.vendor_name,
  amount: r.amount != null ? Number(r.amount) : null, advancePaid: Number(r.advance_paid || 0), notes: r.notes,
  hasFile: Boolean(r.file_name), fileName: r.file_name, fileType: r.file_type, fileSize: r.file_size,
  createdByName: r.created_by_name, createdAt: r.created_at, updatedAt: r.updated_at,
});

async function listDocuments({ type, clientId, projectId, siteId, search } = {}) {
  const where = [];
  const params = [];
  if (type && type !== 'all') { where.push('d.doc_type = ?'); params.push(type); }
  if (clientId) { where.push('(d.client_id = ? OR p.client_id = ?)'); params.push(Number(clientId), Number(clientId)); }
  if (projectId) { where.push('d.project_id = ?'); params.push(Number(projectId)); }
  if (siteId) { where.push('d.site_id = ?'); params.push(Number(siteId)); }
  if (search) {
    where.push('(d.title LIKE ? OR d.doc_number LIKE ? OR d.file_name LIKE ? OR c.name LIKE ? OR p.name LIKE ? OR s.name LIKE ? OR v.name LIKE ?)');
    params.push(...Array(7).fill(`%${search}%`));
  }
  const [rows] = await pool.query(
    `${DOC_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY COALESCE(d.doc_date, DATE(d.created_at)) DESC, d.id DESC LIMIT 500`,
    params
  );
  return { rows: rows.map(toDoc), types: Object.entries(DOC_TYPES).map(([value, label]) => ({ value, label })) };
}

async function getDocument(id) {
  const [[row]] = await pool.query(`${DOC_SELECT} WHERE d.id = ?`, [id]);
  if (!row) throw ApiError.notFound('Document not found.');
  return toDoc(row);
}

/** Project -> its client; site -> its project (so a document is always filed project-wise). */
async function resolveLinks(payload) {
  let projectId = payload.project_id ? Number(payload.project_id) : null;
  const siteId = payload.site_id ? Number(payload.site_id) : null;
  let clientId = payload.client_id ? Number(payload.client_id) : null;
  if (siteId) {
    const [[s]] = await pool.query('SELECT project_id FROM sites WHERE id = ?', [siteId]);
    if (!s) throw ApiError.badRequest('Check the highlighted fields.', { site_id: 'That site does not exist.' });
    if (projectId && Number(s.project_id) !== projectId) {
      throw ApiError.badRequest('Check the highlighted fields.', { site_id: 'That site is not in the chosen project.' });
    }
    projectId = Number(s.project_id);
  }
  if (projectId && !clientId) {
    const [[p]] = await pool.query('SELECT client_id FROM projects WHERE id = ?', [projectId]);
    if (!p) throw ApiError.badRequest('Check the highlighted fields.', { project_id: 'That project does not exist.' });
    clientId = p.client_id || null;
  }
  return { projectId, siteId, clientId };
}

function numberOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Create a document. For a client PO, `advance_amount` (> 0) also records the advance the client
 * paid as a client payment against this PO, so it shows in Client Payments as received.
 */
async function createDocument(payload, file, userId) {
  const docType = DOC_TYPES[payload.doc_type] ? payload.doc_type : null;
  const errs = {};
  if (!docType) errs.doc_type = 'Choose the document type.';
  const amount = numberOrNull(payload.amount);
  if (Number.isNaN(amount) || (amount != null && amount < 0)) errs.amount = 'Enter the amount as a number.';
  const advance = numberOrNull(payload.advance_amount);
  if (Number.isNaN(advance) || (advance != null && advance < 0)) errs.advance_amount = 'Enter the advance as a number.';
  if (docType === 'client_po' && !payload.project_id && !payload.site_id) errs.project_id = 'Choose the project this purchase order is for.';
  if (docType === 'client_po' && !(amount > 0)) errs.amount = 'Enter the purchase order value.';
  if (!file && !String(payload.title || payload.doc_number || '').trim()) errs.file = 'Attach the file, or at least give a title / number.';
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);

  const { projectId, siteId, clientId } = await resolveLinks(payload);
  if (advance > 0 && !clientId) {
    throw ApiError.badRequest('Check the highlighted fields.', { advance_amount: 'This project has no client, so an advance cannot be recorded.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = await conn.query(
      `INSERT INTO finance_documents
         (doc_type, title, doc_number, doc_date, client_id, project_id, site_id, vendor_id, amount, notes,
          file_name, file_type, file_size, file_data, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        docType, String(payload.title || '').trim() || null, String(payload.doc_number || '').trim() || null,
        payload.doc_date || null, clientId, projectId, siteId, payload.vendor_id ? Number(payload.vendor_id) : null,
        amount, String(payload.notes || '').trim() || null,
        file ? file.originalname : null, file ? file.mimetype : null, file ? file.size : null, file ? file.buffer : null,
        userId || null,
      ]
    );
    const id = res.insertId;
    if (advance > 0) {
      await conn.query(
        `INSERT INTO client_payments
           (client_id, project_id, invoice_reference, payment_reference, payment_date, amount, payment_method,
            payment_status, notes, created_by, is_advance, document_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, 1, ?)`,
        [
          clientId, projectId, String(payload.doc_number || '').trim() || null,
          String(payload.advance_reference || '').trim() || `ADV-${id}`,
          payload.advance_date || payload.doc_date || new Date().toISOString().slice(0, 10),
          advance, payload.advance_method || 'bank_transfer',
          `Advance against client PO ${payload.doc_number || `#${id}`}`, userId || null, id,
        ]
      );
    }
    await conn.commit();
    return getDocument(id);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

/** Edit the details (and optionally replace the file) of a document. */
async function updateDocument(id, payload, file) {
  const [[row]] = await pool.query('SELECT id, doc_type FROM finance_documents WHERE id = ?', [id]);
  if (!row) throw ApiError.notFound('Document not found.');
  const sets = [];
  const params = [];
  const set = (col, v) => { sets.push(`${col} = ?`); params.push(v); };
  if (payload.doc_type !== undefined) {
    if (!DOC_TYPES[payload.doc_type]) throw ApiError.badRequest('Check the highlighted fields.', { doc_type: 'Choose the document type.' });
    set('doc_type', payload.doc_type);
  }
  for (const f of ['title', 'doc_number', 'notes']) if (payload[f] !== undefined) set(f, String(payload[f] || '').trim() || null);
  if (payload.doc_date !== undefined) set('doc_date', payload.doc_date || null);
  if (payload.vendor_id !== undefined) set('vendor_id', payload.vendor_id ? Number(payload.vendor_id) : null);
  if (payload.amount !== undefined) {
    const a = numberOrNull(payload.amount);
    if (Number.isNaN(a) || (a != null && a < 0)) throw ApiError.badRequest('Check the highlighted fields.', { amount: 'Enter the amount as a number.' });
    set('amount', a);
  }
  if (payload.project_id !== undefined || payload.site_id !== undefined || payload.client_id !== undefined) {
    const links = await resolveLinks(payload);
    set('project_id', links.projectId); set('site_id', links.siteId); set('client_id', links.clientId);
  }
  if (file) {
    set('file_name', file.originalname); set('file_type', file.mimetype); set('file_size', file.size); set('file_data', file.buffer);
  }
  if (sets.length) await pool.query(`UPDATE finance_documents SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  return getDocument(id);
}

async function deleteDocument(id) {
  const [[row]] = await pool.query('SELECT id, bill_id FROM finance_documents WHERE id = ?', [id]);
  if (!row) throw ApiError.notFound('Document not found.');
  if (row.bill_id) return require('./billsService').deleteBill(row.bill_id);
  // Advances recorded with it stay as client payments, unlinked.
  await pool.query('UPDATE client_payments SET document_id = NULL WHERE document_id = ?', [id]);
  await pool.query('DELETE FROM finance_documents WHERE id = ?', [id]);
  return { id: Number(id), deleted: true };
}

async function getDocumentFile(id) {
  const [[row]] = await pool.query('SELECT file_name, file_type, file_data FROM finance_documents WHERE id = ?', [id]);
  if (!row || !row.file_data) throw ApiError.notFound('This document has no file attached.');
  return { name: row.file_name || `document-${id}`, type: row.file_type || 'application/octet-stream', data: row.file_data };
}

/** Options for the finance filter bar: clients, projects (with client) and sites (with project). */
async function filterOptions() {
  const [[clients], [projects], [sites], [vendors]] = await Promise.all([
    pool.query('SELECT id, name, is_trading, credit_days FROM clients ORDER BY name'),
    pool.query('SELECT id, name, code, client_id FROM projects WHERE is_archived = 0 ORDER BY name'),
    pool.query('SELECT s.id, s.name, s.project_id FROM sites s JOIN projects p ON p.id = s.project_id WHERE p.is_archived = 0 ORDER BY s.name'),
    pool.query('SELECT id, name FROM vendors ORDER BY name'),
  ]);
  return {
    clients: clients.map((c) => ({ id: c.id, name: c.name, isTrading: Boolean(c.is_trading), creditDays: c.credit_days != null ? Number(c.credit_days) : 30 })),
    projects: projects.map((p) => ({ id: p.id, name: p.name, code: p.code, clientId: p.client_id })),
    sites: sites.map((s) => ({ id: s.id, name: s.name, projectId: s.project_id })),
    vendors: vendors.map((v) => ({ id: v.id, name: v.name })),
  };
}

module.exports = {
  DOC_TYPES, listProfiles, updateProfile, createProfile, deleteProfile, listDocuments, getDocument, createDocument, updateDocument,
  deleteDocument, getDocumentFile, filterOptions,
};
