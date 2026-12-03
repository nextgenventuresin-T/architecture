'use strict';

/**
 * Migration 20261205 — generated bills, share links and payroll.
 *
 *   finance_bills            sales tax invoices, advance invoices and vendor purchase orders made in
 *                            the ERP (items, GST, totals). Each is also listed in finance_documents.
 *   finance_documents        + bill_id
 *   share_links              private expiring links to view / download a bill or payslip
 *   company_profiles         + is_default_payslip
 *   employees                + salary structure and statutory / bank details (pay_*)
 *   payslips                 one per employee per month
 *   contractor_workers       + monthly_salary (salary-based company labour)
 *   company_labour_payments  part payments during the month and the month-end settlement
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

async function up(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS finance_bills (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      kind VARCHAR(20) NOT NULL,
      company_id INT UNSIGNED NULL,
      bill_number VARCHAR(80) NOT NULL,
      bill_date DATE NOT NULL,
      client_id INT UNSIGNED NULL,
      vendor_id INT UNSIGNED NULL,
      project_id INT UNSIGNED NULL,
      site_id INT UNSIGNED NULL,
      party JSON NULL,
      consignee JSON NULL,
      meta JSON NULL,
      items JSON NOT NULL,
      tax_mode VARCHAR(12) NOT NULL DEFAULT 'igst',
      taxable_total DECIMAL(14,2) NOT NULL DEFAULT 0,
      tax_total DECIMAL(14,2) NOT NULL DEFAULT 0,
      round_off DECIMAL(10,2) NOT NULL DEFAULT 0,
      grand_total DECIMAL(14,2) NOT NULL DEFAULT 0,
      notes TEXT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      KEY idx_fb_kind (kind), KEY idx_fb_project (project_id), KEY idx_fb_client (client_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await addColumn(conn, 'finance_documents', 'bill_id', 'INT UNSIGNED NULL');

  await conn.query(`
    CREATE TABLE IF NOT EXISTS share_links (
      token CHAR(43) NOT NULL PRIMARY KEY,
      kind VARCHAR(20) NOT NULL,
      ref_id INT UNSIGNED NOT NULL,
      expires_at DATETIME NOT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      KEY idx_sl_ref (kind, ref_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await addColumn(conn, 'company_profiles', 'is_default_payslip', 'TINYINT(1) NOT NULL DEFAULT 0');
  await conn.query(
    "UPDATE company_profiles SET is_default_payslip = 1 WHERE code = 'abcd_works' AND NOT EXISTS (SELECT 1 FROM (SELECT id FROM company_profiles WHERE is_default_payslip = 1) x)"
  );

  const money = 'DECIMAL(12,2) NULL';
  for (const c of ['pay_basic', 'pay_hra', 'pay_conveyance', 'pay_special', 'pay_other', 'pay_epf', 'pay_esic', 'pay_pt', 'pay_tds']) {
    await addColumn(conn, 'employees', c, money);
  }
  for (const [c, len] of [['pay_uan', 30], ['pay_pf_no', 40], ['pay_esic_no', 30], ['pay_pan', 20], ['pay_bank_name', 80], ['pay_bank_account', 40], ['pay_bank_ifsc', 20], ['pay_function', 80]]) {
    await addColumn(conn, 'employees', c, `VARCHAR(${len}) NULL`);
  }

  await conn.query(`
    CREATE TABLE IF NOT EXISTS payslips (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      employee_id INT UNSIGNED NOT NULL,
      month CHAR(7) NOT NULL,
      days_in_month TINYINT UNSIGNED NOT NULL,
      lop_days DECIMAL(4,1) NOT NULL DEFAULT 0,
      paid_days DECIMAL(4,1) NOT NULL DEFAULT 0,
      basic DECIMAL(12,2) NOT NULL DEFAULT 0,
      hra DECIMAL(12,2) NOT NULL DEFAULT 0,
      conveyance DECIMAL(12,2) NOT NULL DEFAULT 0,
      special DECIMAL(12,2) NOT NULL DEFAULT 0,
      other DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_earnings DECIMAL(12,2) NOT NULL DEFAULT 0,
      epf DECIMAL(12,2) NOT NULL DEFAULT 0,
      esic DECIMAL(12,2) NOT NULL DEFAULT 0,
      tds DECIMAL(12,2) NOT NULL DEFAULT 0,
      advance DECIMAL(12,2) NOT NULL DEFAULT 0,
      pt DECIMAL(12,2) NOT NULL DEFAULT 0,
      total_deductions DECIMAL(12,2) NOT NULL DEFAULT 0,
      net_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
      status VARCHAR(12) NOT NULL DEFAULT 'draft',
      paid_on DATE NULL,
      notes TEXT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_payslip (employee_id, month)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await addColumn(conn, 'contractor_workers', 'monthly_salary', 'DECIMAL(12,2) NULL');
  await conn.query(`
    CREATE TABLE IF NOT EXISTS company_labour_payments (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      worker_id INT UNSIGNED NOT NULL,
      month CHAR(7) NOT NULL,
      pay_date DATE NOT NULL,
      amount DECIMAL(12,2) NOT NULL,
      kind VARCHAR(12) NOT NULL DEFAULT 'part',
      mode VARCHAR(20) NULL,
      reference VARCHAR(80) NULL,
      notes VARCHAR(255) NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      KEY idx_clp_worker_month (worker_id, month)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

module.exports = { up };
