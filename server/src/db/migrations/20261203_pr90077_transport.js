'use strict';

/**
 * ONE-TIME change 20261203 (asked for by the client): transport cost Rs 1,000 on the
 * delivery of PR-90077 (CUP BLADE 75MM, JLL), which was received without it.
 *
 * Sets transport_cost on its receipt (or, if it came by shipment, on the shipment) and
 * books / updates the matching 'Material Transport' expense, exactly once. The request has
 * no site ("General Site"), so the expense is charged to the project's only site, if it has one.
 * Runs once (a row in data_resets).
 */
const NAME = '20261203_pr90077_transport';
const AMOUNT = 1000;

async function up(conn) {
  await conn.query(
    `CREATE TABLE IF NOT EXISTS data_resets (
       name VARCHAR(100) NOT NULL PRIMARY KEY,
       run_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       summary TEXT NULL
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  );
  const [[done]] = await conn.query('SELECT name FROM data_resets WHERE name = ?', [NAME]);
  if (done) return;

  const [[pr]] = await conn.query(
    "SELECT id, project_id, site_id FROM procurement_requests WHERE request_number = 'PR-90077' LIMIT 1"
  );
  if (!pr) { console.warn(`[data change] ${NAME}: PR-90077 not found - nothing changed.`); return; }

  let siteId = pr.site_id;
  if (!siteId) {
    const [sites] = await conn.query('SELECT id FROM sites WHERE project_id = ?', [pr.project_id]);
    if (sites.length === 1) siteId = sites[0].id;
  }

  const transport = require('../../services/transportExpenseService');
  const summary = { requestId: pr.id, amount: AMOUNT, siteId };
  await conn.beginTransaction();
  try {
    const [receipts] = await conn.query(
      'SELECT id FROM procurement_receipts WHERE procurement_request_id = ? ORDER BY id DESC', [pr.id]
    );
    let expenseNumber = null;
    if (receipts.length) {
      const rid = receipts[0].id;
      await conn.query('UPDATE procurement_receipts SET transport_cost = ? WHERE id = ?', [AMOUNT, rid]);
      expenseNumber = `EXP-TRR-${rid}`;
      const [[ex]] = await conn.query('SELECT id FROM expenses WHERE expense_number = ?', [expenseNumber]);
      if (ex) await conn.query('UPDATE expenses SET amount = ? WHERE id = ?', [AMOUNT, ex.id]);
      else await transport.bookForReceipt(rid, null, conn);
      summary.receiptId = rid;
    } else {
      const [[mm]] = await conn.query(
        "SELECT id, other_expenses FROM material_movements WHERE procurement_request_id = ? AND status IN ('received','completed') ORDER BY id DESC LIMIT 1",
        [pr.id]
      );
      if (!mm) throw new Error('PR-90077 has no receipt or received shipment');
      await conn.query('UPDATE material_movements SET transport_cost = ? WHERE id = ?', [AMOUNT, mm.id]);
      expenseNumber = `EXP-TR-${mm.id}`;
      const total = Number((AMOUNT + Number(mm.other_expenses || 0)).toFixed(2));
      const [[ex]] = await conn.query('SELECT id FROM expenses WHERE expense_number = ?', [expenseNumber]);
      if (ex) await conn.query('UPDATE expenses SET amount = ? WHERE id = ?', [total, ex.id]);
      else await transport.bookForMovement(mm.id, null, conn);
      summary.movementId = mm.id;
    }
    if (siteId) {
      await conn.query('UPDATE expenses SET site_id = ? WHERE expense_number = ? AND site_id IS NULL', [siteId, expenseNumber]);
    }
    const [[ex]] = await conn.query('SELECT id, amount FROM expenses WHERE expense_number = ?', [expenseNumber]);
    summary.expense = ex ? { number: expenseNumber, amount: Number(ex.amount) } : null;
    await conn.query('INSERT INTO data_resets (name, summary) VALUES (?, ?)', [NAME, JSON.stringify(summary)]);
    await conn.commit();
    console.log(`[data change] ${NAME}: ${JSON.stringify(summary)}`);
  } catch (error) {
    await conn.rollback();
    throw error;
  }
}

module.exports = { up, NAME };
