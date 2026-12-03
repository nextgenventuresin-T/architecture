'use strict';

/**
 * Migration 20261203 — challan number per delivery, so a Site Engineer / Project Manager
 * who forgot it at receiving can add it later:
 *   procurement_receipts.challan_number   one vendor delivery (receipt)
 *   material_movements.challan_number     one shipment (Central / store -> site)
 *
 * Purely additive and idempotent.
 */
async function columnExists(conn, table, column) {
  const [rows] = await conn.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
    [table, column]
  );
  return rows.length > 0;
}

async function up(conn) {
  for (const table of ['procurement_receipts', 'material_movements']) {
    if (!(await columnExists(conn, table, 'challan_number'))) {
      await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`challan_number\` VARCHAR(60) NULL`);
    }
  }
}

module.exports = { up };
