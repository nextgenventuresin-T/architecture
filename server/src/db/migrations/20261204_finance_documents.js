'use strict';

/**
 * Migration 20261204 — Finance documents.
 *
 *   company_profiles    the company details printed on invoices / purchase orders (two
 *                       companies, editable in Finance). Seeded from the client's formats.
 *   finance_documents   every finance document, project-wise: client PO, advance bill, sales
 *                       invoice, vendor PO, vendor bill, other. An uploaded file is stored in
 *                       the database (MEDIUMBLOB) so a redeploy can never lose it.
 *   client_payments     + is_advance, document_id (advance paid against a client PO)
 *
 * Additive and idempotent.
 */
async function columnExists(conn, table, column) {
  const [rows] = await conn.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
    [table, column]
  );
  return rows.length > 0;
}

const SEED = [
  {
    code: 'abcd_india',
    name: 'ABCD India',
    address: 'BLOCK-C, FLAT 13-C, SECTOR-79,\nSAS Nagar, Mohali - 140308\nPunjab',
    gstin: '03DWZPS6752P1Z8', state_name: 'Punjab', state_code: '03',
    // E-mail and bank details are entered in Finance > Company Details (never kept in code).
    email: null, phone: null, udyam: null,
    bank_holder: null, bank_name: null, bank_account: null, bank_branch_ifsc: null,
    terms: '1. Admixture barrels are returnable basis.\n2. ABCD INDIA is not responsible for quality of chemical supplies, as we are not manufacturer. No payment can be hold due to quality issue.',
    jurisdiction: 'SUBJECT TO MOHALI JURISDICTION',
    invoice_prefix: 'PB/2627/', po_prefix: 'PB/PO/2627/',
    is_default_invoice: 1, is_default_po: 0,
  },
  {
    code: 'abcd_works',
    name: 'ABCD India Works Pvt Ltd',
    address: 'Corporate Add-CPM-358 3rd Floor\nEmaar Central Plaza\nSector-105 Mohali-140306',
    gstin: '03AAWCA9000F1ZU', state_name: 'Punjab', state_code: '03',
    email: null, phone: null, udyam: 'UDYAM-PB-18-0015321',
    bank_holder: null, bank_name: null, bank_account: null, bank_branch_ifsc: null,
    terms: null, jurisdiction: null,
    invoice_prefix: 'ABCD/INV/2627/', po_prefix: 'ABCD/2627/',
    is_default_invoice: 0, is_default_po: 1,
  },
];

async function up(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS company_profiles (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      code VARCHAR(40) NOT NULL UNIQUE,
      name VARCHAR(160) NOT NULL,
      address TEXT NULL,
      gstin VARCHAR(20) NULL,
      state_name VARCHAR(60) NULL,
      state_code VARCHAR(4) NULL,
      email VARCHAR(160) NULL,
      phone VARCHAR(40) NULL,
      udyam VARCHAR(60) NULL,
      bank_holder VARCHAR(160) NULL,
      bank_name VARCHAR(120) NULL,
      bank_account VARCHAR(60) NULL,
      bank_branch_ifsc VARCHAR(200) NULL,
      terms TEXT NULL,
      jurisdiction VARCHAR(160) NULL,
      invoice_prefix VARCHAR(40) NULL,
      po_prefix VARCHAR(40) NULL,
      is_default_invoice TINYINT(1) NOT NULL DEFAULT 0,
      is_default_po TINYINT(1) NOT NULL DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  for (const c of SEED) {
    const cols = Object.keys(c);
    await conn.query(
      `INSERT IGNORE INTO company_profiles (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((k) => c[k])
    );
  }

  await conn.query(`
    CREATE TABLE IF NOT EXISTS finance_documents (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      doc_type VARCHAR(30) NOT NULL,
      title VARCHAR(200) NULL,
      doc_number VARCHAR(80) NULL,
      doc_date DATE NULL,
      client_id INT UNSIGNED NULL,
      project_id INT UNSIGNED NULL,
      site_id INT UNSIGNED NULL,
      vendor_id INT UNSIGNED NULL,
      amount DECIMAL(14,2) NULL,
      notes TEXT NULL,
      file_name VARCHAR(255) NULL,
      file_type VARCHAR(100) NULL,
      file_size INT UNSIGNED NULL,
      file_data MEDIUMBLOB NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_fd_type (doc_type),
      KEY idx_fd_project (project_id),
      KEY idx_fd_client (client_id),
      KEY idx_fd_site (site_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  if (!(await columnExists(conn, 'client_payments', 'is_advance'))) {
    await conn.query('ALTER TABLE client_payments ADD COLUMN is_advance TINYINT(1) NOT NULL DEFAULT 0');
  }
  if (!(await columnExists(conn, 'client_payments', 'document_id'))) {
    await conn.query('ALTER TABLE client_payments ADD COLUMN document_id INT UNSIGNED NULL');
  }
}

module.exports = { up };
