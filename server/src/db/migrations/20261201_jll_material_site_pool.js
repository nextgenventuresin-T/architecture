'use strict';

/**
 * ONE-TIME change 20261201 (asked for by the client): material procured for the JLL
 * site becomes a shared site pool, usable in the daily log on ANY JLL task / subtask
 * (see sitePoolMaterialLines in dailyWorkService). Its procurement requests are
 * unlinked from their task / subtask.
 *
 * JLL site(s): sites of the project whose name, or the site whose name, contains "JLL".
 * Only MATERIAL requests change; machines stay task-wise.
 *
 * Runs ONCE (a row in `data_resets`). Before changing anything, procurement_requests is
 * copied to `bak20261201pool_procurement_requests`, so the old links can be restored.
 * If no JLL site is found it changes nothing and says so in the log.
 */
const NAME = '20261201_jll_material_site_pool';
const BACKUP = 'bak20261201pool_procurement_requests';

async function tableExists(conn, table) {
  const [rows] = await conn.query(
    'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1',
    [table]
  );
  return rows.length > 0;
}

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

  const [jllRows] = await conn.query(
    `SELECT s.id FROM sites s JOIN projects p ON p.id = s.project_id
     WHERE UPPER(p.name) LIKE '%JLL%' OR UPPER(s.name) LIKE '%JLL%'`
  );
  const jllSiteIds = jllRows.map((r) => r.id);
  if (!jllSiteIds.length) {
    console.warn(`[data change] ${NAME}: no JLL site found - nothing changed.`);
    return;
  }

  if (!(await tableExists(conn, BACKUP))) {
    await conn.query(`CREATE TABLE \`${BACKUP}\` AS SELECT * FROM procurement_requests`);
  }

  await conn.beginTransaction();
  try {
    const [result] = await conn.query(
      `UPDATE procurement_requests SET task_id = NULL, subtask_id = NULL
       WHERE site_id IN (?) AND item_type = 'material' AND (task_id IS NOT NULL OR subtask_id IS NOT NULL)`,
      [jllSiteIds]
    );
    const summary = { jllSiteIds, materialRequestsUnlinked: result.affectedRows || 0 };
    await conn.query('INSERT INTO data_resets (name, summary) VALUES (?, ?)', [NAME, JSON.stringify(summary)]);
    await conn.commit();
    console.log(`[data change] ${NAME}: ${JSON.stringify(summary)}`);
  } catch (error) {
    await conn.rollback();
    throw error;
  }
}

module.exports = { up, NAME };
