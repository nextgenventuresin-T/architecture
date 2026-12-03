'use strict';

/**
 * ONE-TIME change 20261203 (asked for by the client): PR-90077 (CUP BLADE 75MM, JLL) was
 * received at the JLL site, but - having no site on the request ("General Site") - its stock
 * was posted to another warehouse (contractor / central). Move it into the JLL Site Store.
 *
 * For each stock posting of its receipts that is not in the Site Store: take the quantity out
 * of the old slot (only if it is all still there - nothing already used is moved), put it into
 * the Site Store slot for the project / site, and re-point the ledger row. The request is set
 * to that site and store. Old values are kept in the data_resets summary.
 * Runs once (a row in data_resets).
 */
const NAME = '20261203_pr90077_to_site_store';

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
    `SELECT id, project_id, site_id, material_id, destination_warehouse_id, destination_contractor_id
     FROM procurement_requests WHERE request_number = 'PR-90077' LIMIT 1`
  );
  if (!pr) { console.warn(`[data change] ${NAME}: PR-90077 not found - nothing changed.`); return; }
  if (!pr.material_id) { console.warn(`[data change] ${NAME}: PR-90077 has no material - nothing changed.`); return; }

  let siteId = pr.site_id;
  if (!siteId) {
    const [sites] = await conn.query('SELECT id FROM sites WHERE project_id = ?', [pr.project_id]);
    if (sites.length !== 1) { console.warn(`[data change] ${NAME}: project has ${sites.length} sites - nothing changed.`); return; }
    siteId = sites[0].id;
  }
  const warehouseModel = require('../../models/warehouseModel');
  const store = await warehouseModel.ensureSiteStore(Number(siteId), conn);
  if (!store) { console.warn(`[data change] ${NAME}: no Site Store - nothing changed.`); return; }

  const summary = { requestId: pr.id, siteId, storeId: store.id, before: pr, moved: [], skipped: [] };
  await conn.beginTransaction();
  try {
    const [txs] = await conn.query(
      `SELECT wt.id, wt.warehouse_id, wt.material_id, wt.project_id, wt.site_id, wt.quantity
       FROM warehouse_transactions wt
       JOIN procurement_receipts rc ON rc.id = wt.procurement_receipt_id
       WHERE rc.procurement_request_id = ? AND wt.transaction_type = 'receipt'`,
      [pr.id]
    );
    for (const tx of txs) {
      const qty = Number(tx.quantity);
      if (Number(tx.warehouse_id) === Number(store.id)) {
        if (!tx.site_id) await conn.query('UPDATE warehouse_transactions SET site_id = ? WHERE id = ?', [siteId, tx.id]);
        summary.skipped.push({ tx: tx.id, why: 'already in Site Store' });
        continue;
      }
      await warehouseModel.lockWarehouse(tx.warehouse_id, conn);
      await warehouseModel.lockWarehouse(store.id, conn);
      const slot = await warehouseModel.findStockSlot({
        warehouseId: tx.warehouse_id, materialId: tx.material_id, projectId: tx.project_id, siteId: tx.site_id,
      }, conn);
      if (!slot || Number(slot.quantity) + 1e-9 < qty) {
        summary.skipped.push({ tx: tx.id, why: 'not all still in the old warehouse', have: slot ? Number(slot.quantity) : 0, qty });
        continue;
      }
      await warehouseModel.adjustStockSlot({
        warehouseId: tx.warehouse_id, materialId: tx.material_id, projectId: tx.project_id, siteId: tx.site_id, delta: -qty,
      }, conn);
      await warehouseModel.adjustStockSlot({
        warehouseId: store.id, materialId: tx.material_id, projectId: pr.project_id, siteId, delta: qty,
      }, conn);
      await conn.query(
        'UPDATE warehouse_transactions SET warehouse_id = ?, project_id = ?, site_id = ? WHERE id = ?',
        [store.id, pr.project_id, siteId, tx.id]
      );
      summary.moved.push({ tx: tx.id, from: tx.warehouse_id, qty });
    }
    await conn.query(
      'UPDATE procurement_requests SET site_id = ?, destination_warehouse_id = ?, destination_contractor_id = NULL WHERE id = ?',
      [siteId, store.id, pr.id]
    );
    await conn.query('INSERT INTO data_resets (name, summary) VALUES (?, ?)', [NAME, JSON.stringify(summary)]);
    await conn.commit();
    console.log(`[data change] ${NAME}: ${JSON.stringify(summary)}`);
  } catch (error) {
    await conn.rollback();
    throw error;
  }
}

module.exports = { up, NAME };
