'use strict';

/**
 * ONE-TIME data reset 20261201 (asked for by the client, who will enter it again):
 *
 *   1. Every daily task update (all sites), with what it created:
 *      daily_work_updates, their photos and the workers logged on them; the material
 *      consumption, machine and misc expenses they raised; pending "budget exceeded"
 *      requests they raised. Material they consumed goes back into the warehouse it
 *      was issued from. Task / subtask / phase progress returns to 0 (completed
 *      tasks go back to their starting status).
 *   2. Labour used on the JLL site (the sites of the project whose name, or the site
 *      whose name, contains "JLL"): all worker logs on it, its attendance and its
 *      labour deployment records.
 *
 * Kept: people, labour directory, projects, sites, tasks and their planned budgets,
 * labour assignments, procurement and stock (apart from the returns above), and
 * approved budget increases.
 *
 * Runs ONCE (a row in `data_resets`). Before deleting, every table it changes is
 * copied to `bak20261201_<table>` in the same database, so it can be restored.
 * If no JLL site is found it changes nothing and says so in the log.
 */
const warehouseModel = require('../../models/warehouseModel');

const NAME = '20261201_clear_daily_logs_jll_labour';
const BACKUP_PREFIX = 'bak20261201_';

const BACKUP_TABLES = [
  'daily_work_updates', 'daily_work_photos', 'task_worker_logs', 'attendance_records', 'labour_records',
  'expenses', 'warehouse_transactions', 'warehouse_stock',
  'task_budget_approvals', 'approval_requests',
  'project_tasks', 'task_subtasks', 'project_phases',
];

async function tableExists(conn, table) {
  const [rows] = await conn.query(
    'SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? LIMIT 1',
    [table]
  );
  return rows.length > 0;
}
async function columnsOf(conn, table) {
  const [rows] = await conn.query(
    'SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table]
  );
  return new Set(rows.map((r) => r.c));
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

  // The JLL site(s).
  const [jllRows] = await conn.query(
    `SELECT s.id FROM sites s JOIN projects p ON p.id = s.project_id
     WHERE UPPER(p.name) LIKE '%JLL%' OR UPPER(s.name) LIKE '%JLL%'`
  );
  const jllSiteIds = jllRows.map((r) => r.id);
  if (!jllSiteIds.length) {
    console.warn(`[data reset] ${NAME}: no JLL site found - nothing changed.`);
    return;
  }

  // 1. Backup copies (kept until someone drops them).
  for (const table of BACKUP_TABLES) {
    if (!(await tableExists(conn, table))) continue;
    const backup = `${BACKUP_PREFIX}${table}`;
    if (!(await tableExists(conn, backup))) {
      await conn.query(`CREATE TABLE \`${backup}\` AS SELECT * FROM \`${table}\``);
    }
  }

  const summary = { jllSiteIds };
  const run = async (label, sql, params = []) => {
    const [result] = await conn.query(sql, params);
    summary[label] = (summary[label] || 0) + (result.affectedRows || 0);
  };
  const has = (table) => tableExists(conn, table);

  await conn.beginTransaction();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');

    // 2. Material consumed by daily logs goes back to the warehouse it was issued from.
    const [issues] = await conn.query(
      `SELECT wt.* FROM warehouse_transactions wt
       WHERE wt.transaction_type = 'issue'
         AND wt.id IN (SELECT warehouse_transaction_id FROM daily_work_updates WHERE warehouse_transaction_id IS NOT NULL)`
    );
    for (const tx of issues) {
      await warehouseModel.adjustStockSlot({
        warehouseId: tx.warehouse_id, materialId: tx.material_id,
        projectId: tx.project_id, siteId: tx.site_id, delta: Number(tx.quantity),
      }, conn);
      await conn.query('DELETE FROM warehouse_transactions WHERE id = ?', [tx.id]);
    }
    summary['stock returned (issue transactions)'] = issues.length;

    // 3. Expenses raised by daily logs.
    const expCols = await columnsOf(conn, 'expenses');
    await run(
      'expenses (daily logs)',
      `DELETE FROM expenses
       WHERE ${expCols.has('source_type') ? "source_type = 'daily_work_material' OR " : ''}
             reference LIKE 'DWU-TOOL-%' OR reference LIKE 'DWU-MISC-%'
          OR id IN (SELECT expense_id FROM (SELECT expense_id FROM daily_work_updates WHERE expense_id IS NOT NULL) x)`
    );

    // 4. Pending "budget exceeded" requests raised by daily logs.
    if (await has('task_budget_approvals')) {
      if (await has('approval_requests')) {
        await run(
          'approval_requests (pending budget exceeded)',
          `DELETE FROM approval_requests WHERE request_type = 'task_budget_exceeded' AND status = 'pending'`
        );
      }
      await run('task_budget_approvals (pending)', "DELETE FROM task_budget_approvals WHERE status = 'pending'");
      if ((await columnsOf(conn, 'project_tasks')).has('pending_excess_budget')) {
        await run('project_tasks (pending excess cleared)', 'UPDATE project_tasks SET pending_excess_budget = 0 WHERE pending_excess_budget <> 0');
      }
      const subCols = await columnsOf(conn, 'task_subtasks');
      if (subCols.has('pending_excess_budget')) {
        await run('task_subtasks (pending excess cleared)', 'UPDATE task_subtasks SET pending_excess_budget = 0 WHERE pending_excess_budget <> 0');
      }
    }

    // 5. Workers logged on daily logs (all sites), and all labour used on the JLL site.
    await run('task_worker_logs (daily logs)', 'DELETE FROM task_worker_logs WHERE daily_work_id IS NOT NULL');
    await run(
      'task_worker_logs (JLL)',
      `DELETE FROM task_worker_logs
       WHERE site_id IN (?) OR task_id IN (SELECT id FROM (SELECT id FROM project_tasks WHERE site_id IN (?)) x)`,
      [jllSiteIds, jllSiteIds]
    );
    if (await has('attendance_records')) {
      await run('attendance_records (JLL)', 'DELETE FROM attendance_records WHERE site_id IN (?)', [jllSiteIds]);
    }
    if (await has('labour_records')) {
      await run('labour_records (JLL)', 'DELETE FROM labour_records WHERE site_id IN (?)', [jllSiteIds]);
    }

    // 6. The daily logs and their photos.
    if (await has('daily_work_photos')) await run('daily_work_photos', 'DELETE FROM daily_work_photos');
    await run('daily_work_updates', 'DELETE FROM daily_work_updates');

    // 7. Progress came from the daily logs: back to 0.
    await run(
      'task_subtasks (progress reset)',
      "UPDATE task_subtasks SET progress = 0, status = CASE WHEN status = 'completed' THEN 'on-track' ELSE status END"
    );
    await run(
      'project_tasks (progress reset)',
      "UPDATE project_tasks SET progress = 0, status = CASE WHEN status = 'completed' THEN 'pending' ELSE status END"
    );
    if (await has('project_phases')) {
      await run('project_phases (progress reset)', 'UPDATE project_phases SET progress = 0 WHERE progress <> 0');
    }

    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    await conn.query('INSERT INTO data_resets (name, summary) VALUES (?, ?)', [NAME, JSON.stringify(summary)]);
    await conn.commit();
    console.log(`[data reset] ${NAME}: ${JSON.stringify(summary)}`);
  } catch (error) {
    await conn.rollback();
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    throw error;
  }
}

module.exports = { up, NAME };
