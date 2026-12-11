'use strict';

/**
 * Migration 20261211 - trading clients, due dates and more invoice companies.
 *
 *   clients               + is_trading (buys material / products from the company), credit_days (default 30)
 *   vendors               + invoice_days (credit period, default 30) -> vendor payable due date
 *   finance_bills         + due_date, source ('procurement' when released from a procurement), procurement_batch_id
 *   client_payments       + bill_id (a receipt against one invoice: partial / full); project_id optional
 *   procurement_requests  + trading_client_id, sale_quantity, sale_rate, sale_gst_rate, sale_bill_id
 *                           (part or all of a procured line sold to a trading client)
 *   company_profiles      + branch; the other GST registrations (HR, RJ, KA) added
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
async function addColumn(conn, table, column, ddl) {
  if (!(await columnExists(conn, table, column))) await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${ddl}`);
}

const ABCD_INDIA_TERMS = '1. Admixture barrels are returnable basis.\n2. ABCD INDIA is not responsible for quality of chemical supplies, as we are not manufacturer. No payment can be hold due to quality issue.';
const BRANCHES = [
  { code: 'abcd_works_hr', name: 'ABCD India Works Pvt Ltd', branch: 'HR', gstin: '06AAWCA9000F1ZO', state_name: 'Haryana', state_code: '06', invoice_prefix: 'ABCD/HR/INV/2627/', po_prefix: 'ABCD/HR/2627/', udyam: 'UDYAM-PB-18-0015321', terms: null },
  { code: 'abcd_works_rj', name: 'ABCD India Works Pvt Ltd', branch: 'RJ', gstin: '08AAWCA9000F1ZK', state_name: 'Rajasthan', state_code: '08', invoice_prefix: 'ABCD/RJ/INV/2627/', po_prefix: 'ABCD/RJ/2627/', udyam: 'UDYAM-PB-18-0015321', terms: null },
  { code: 'abcd_india_hr', name: 'ABCD India', branch: 'HR', gstin: '06DWZPS6752P2Z1', state_name: 'Haryana', state_code: '06', invoice_prefix: 'HR/2627/', po_prefix: 'HR/PO/2627/', udyam: null, terms: ABCD_INDIA_TERMS },
  { code: 'abcd_india_rj', name: 'ABCD India', branch: 'RJ', gstin: '08DWZPS6752P1ZY', state_name: 'Rajasthan', state_code: '08', invoice_prefix: 'RJ/2627/', po_prefix: 'RJ/PO/2627/', udyam: null, terms: ABCD_INDIA_TERMS },
  { code: 'abcd_india_ka', name: 'ABCD India', branch: 'KA', gstin: '29DWZPS6752P1ZU', state_name: 'Karnataka', state_code: '29', invoice_prefix: 'KA/2627/', po_prefix: 'KA/PO/2627/', udyam: null, terms: ABCD_INDIA_TERMS },
];

async function up(conn) {
  await addColumn(conn, 'clients', 'is_trading', 'TINYINT(1) NOT NULL DEFAULT 0');
  await addColumn(conn, 'clients', 'credit_days', 'SMALLINT UNSIGNED NOT NULL DEFAULT 30');
  await addColumn(conn, 'vendors', 'invoice_days', 'SMALLINT UNSIGNED NOT NULL DEFAULT 30');
  await addColumn(conn, 'finance_bills', 'due_date', 'DATE NULL');
  await addColumn(conn, 'finance_bills', 'source', 'VARCHAR(20) NULL');
  await addColumn(conn, 'finance_bills', 'procurement_batch_id', 'INT UNSIGNED NULL');
  await addColumn(conn, 'client_payments', 'bill_id', 'INT UNSIGNED NULL');
  // A trading client's payment may have no project: project_id becomes optional (the FK allows NULL).
  const [[pc]] = await conn.query(
    "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'client_payments' AND COLUMN_NAME = 'project_id'"
  );
  if (pc && pc.IS_NULLABLE === 'NO') await conn.query('ALTER TABLE client_payments MODIFY project_id INT UNSIGNED NULL');
  await addColumn(conn, 'procurement_requests', 'trading_client_id', 'INT UNSIGNED NULL');
  await addColumn(conn, 'procurement_requests', 'sale_quantity', 'DECIMAL(14,3) NULL');
  await addColumn(conn, 'procurement_requests', 'sale_rate', 'DECIMAL(14,2) NULL');
  await addColumn(conn, 'procurement_requests', 'sale_gst_rate', 'DECIMAL(5,2) NULL');
  await addColumn(conn, 'procurement_requests', 'sale_bill_id', 'INT UNSIGNED NULL');

  await addColumn(conn, 'company_profiles', 'branch', 'VARCHAR(20) NULL');
  await conn.query("UPDATE company_profiles SET branch = 'PB' WHERE branch IS NULL AND code IN ('abcd_india', 'abcd_works')");
  // Branch offices use the head office address until it is changed in Finance > Company Details.
  const [[works]] = await conn.query("SELECT address FROM company_profiles WHERE code = 'abcd_works'");
  const [[india]] = await conn.query("SELECT address FROM company_profiles WHERE code = 'abcd_india'");
  for (const b of BRANCHES) {
    const address = b.code.startsWith('abcd_works') ? works?.address : india?.address;
    await conn.query(
      `INSERT IGNORE INTO company_profiles (code, name, branch, address, gstin, state_name, state_code, udyam, terms, invoice_prefix, po_prefix)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.code, b.name, b.branch, address || null, b.gstin, b.state_name, b.state_code, b.udyam, b.terms, b.invoice_prefix, b.po_prefix]
    );
  }
}

module.exports = { up };
