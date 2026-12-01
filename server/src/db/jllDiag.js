'use strict';

/**
 * TEMPORARY diagnostic (2026-12-01): why the JLL daily-log material list is empty.
 * Only ids and numbers are reported (via /api/health). Remove once resolved.
 */
const { pool } = require('../config/db');

async function jllDiag() {
  const q = async (s, p = []) => (await pool.query(s, p))[0];
  const out = {};
  const sites = await q(
    `SELECT s.id, s.project_id FROM sites s JOIN projects p ON p.id = s.project_id
     WHERE UPPER(p.name) LIKE '%JLL%' OR UPPER(s.name) LIKE '%JLL%'`
  );
  out.sites = sites;
  if (!sites.length) return out;
  const siteIds = sites.map((s) => s.id);
  const projIds = [...new Set(sites.map((s) => s.project_id))];
  out.reset = await q("SELECT name, summary FROM data_resets WHERE name LIKE '20261201%'").catch(() => 'none');
  out.pr = await q(
    `SELECT id, project_id, site_id, task_id, subtask_id, material_id, status, item_type,
            contractor_id, destination_contractor_id, destination_warehouse_id, quantity,
            (SELECT COALESCE(SUM(r.received_quantity),0) FROM procurement_receipts r WHERE r.procurement_request_id = pr.id) AS rec
     FROM procurement_requests pr WHERE (site_id IN (?) OR project_id IN (?)) AND item_type = 'material' ORDER BY id`,
    [siteIds, projIds]
  );
  out.wh = await q('SELECT id, type, site_id, contractor_id FROM warehouses WHERE site_id IN (?)', [siteIds]);
  out.stock = await q(
    `SELECT warehouse_id, material_id, project_id, site_id, quantity FROM warehouse_stock
     WHERE quantity <> 0 AND (site_id IN (?) OR project_id IN (?) OR warehouse_id IN (SELECT id FROM warehouses WHERE site_id IN (?)))`,
    [siteIds, projIds, siteIds]
  );
  const tasks = await q('SELECT id, project_id, site_id FROM project_tasks WHERE project_id IN (?) ORDER BY id LIMIT 5', [projIds]);
  const svc = require('../services/dailyWorkService');
  const pmScope = require('../services/pmScopeService');
  out.tasks = [];
  for (const t of tasks) {
    const holder = await pmScope.siteHolder(t.project_id, t.site_id);
    let mats;
    try { mats = (await svc.getTaskMaterials(t.id, holder)).map((m) => [m.material_id, m.availableStock]); } catch (e) { mats = `ERR ${e.message}`; }
    out.tasks.push({ ...t, holder, mats });
  }
  return out;
}

module.exports = { jllDiag };
