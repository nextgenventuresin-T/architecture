'use strict';

const { pool } = require('../config/db');
const ApiError = require('../utils/ApiError');
const siteReceiver = require('./siteReceiverScope');
const materialMovementService = require('./materialMovementService');
const procurementService = require('./procurementService');

/**
 * MATERIAL RECEIVING BY SITE ENGINEERS AND PROJECT MANAGERS.
 *
 * A thin layer over the receive code every other role already uses - nothing here
 * posts stock itself:
 *   - in-transit shipments (Admin's Central Warehouse -> Site dispatches, and anything
 *     sent to a PM-run Site Store) -> materialMovementService.receiveMaterial
 *   - vendor orders Admin placed for delivery to the site -> procurementService.receive
 * Both re-check, inside their own row-locked transaction, that this viewer may receive
 * at that site, that the vehicle matches the dispatch, and that the quantity does not
 * exceed what was sent / what remains - so a receipt can never be duplicated, over-
 * received or posted by someone outside the site.
 */

async function requireSites(hrScope) {
  if (!siteReceiver.isSiteReceiverRole(hrScope)) {
    throw ApiError.forbidden('Only Site Engineers and Project Managers use this screen.');
  }
  return siteReceiver.receiverSiteIds(hrScope);
}

/** Vendor orders on their way to one of these sites, with what is still to arrive. */
async function pendingVendorOrders(siteIds) {
  if (!siteIds.length) return [];
  const [rows] = await pool.query(
    `SELECT r.id, r.request_number, r.po_number, r.status, r.unit, r.quantity, r.ordered_quantity,
            r.vehicle_number, r.bilty_number, r.vendor_confirmed_at, r.driver_name, r.driver_phone, r.challan_number, r.order_date, r.expected_delivery_date,
            r.supplier, v.name AS vendor_name, m.name AS material_name,
            p.id AS project_id, p.name AS project_name, s.id AS site_id, s.name AS site_name,
            t.name AS task_name,
            COALESCE((SELECT SUM(rc.received_quantity) FROM procurement_receipts rc WHERE rc.procurement_request_id = r.id), 0) AS received_total
       FROM procurement_requests r
       JOIN materials m ON m.id = r.material_id
       LEFT JOIN vendors v ON v.id = r.vendor_id
       LEFT JOIN projects p ON p.id = r.project_id
       LEFT JOIN sites s ON s.id = COALESCE(r.destination_site_id, r.site_id)
       LEFT JOIN project_tasks t ON t.id = r.task_id
      WHERE r.source_type = 'supplier'
        AND COALESCE(r.procurement_kind, 'project_site') <> 'central_purchase'
        AND COALESCE(r.item_type, 'material') = 'material'
        AND r.status IN ('ordered', 'partially_received')
        AND COALESCE(r.destination_site_id, r.site_id) IN (?)
      ORDER BY r.order_date DESC, r.id DESC`,
    [siteIds]
  );
  return rows.map((r) => {
    const ordered = Number(r.ordered_quantity ?? r.quantity);
    const received = Number(r.received_total || 0);
    return {
      kind: 'vendor_order',
      id: r.id,
      reference: r.po_number || r.request_number,
      requestNumber: r.request_number,
      material: r.material_name,
      unit: r.unit,
      sentQuantity: ordered,
      receivedQuantity: received,
      remainingQuantity: Number(Math.max(0, ordered - received).toFixed(2)),
      // The number itself is not sent: the receiver must read it off the Bilty / AWB
      // (or, for older deliveries, the arriving truck).
      verifyBy: String(r.bilty_number || '').trim() ? 'bilty' : 'vehicle',
      vehicleRecorded: Boolean(String(r.bilty_number || '').trim() || (r.vendor_confirmed_at && String(r.vehicle_number || '').trim())),
      driverName: r.driver_name || null,
      driverPhone: r.driver_phone || null,
      challanNumber: r.challan_number || null,
      source: r.vendor_name || r.supplier || 'Vendor',
      project: r.project_id ? { id: r.project_id, name: r.project_name } : null,
      site: r.site_id ? { id: r.site_id, name: r.site_name } : null,
      task: r.task_name || null,
      dispatchDate: r.order_date,
      expectedDate: r.expected_delivery_date || null,
      status: r.status,
    };
  });
}

/** Everything waiting to be received at the viewer's sites. */
async function listIncoming(hrScope) {
  const siteIds = await requireSites(hrScope);
  if (!siteIds.length) return { sites: [], deliveries: [] };
  const [movements, orders, [sites]] = await Promise.all([
    materialMovementService.listIncoming(hrScope),
    pendingVendorOrders(siteIds),
    pool.query(
      `SELECT s.id, s.name, p.id AS project_id, p.name AS project_name
         FROM sites s JOIN projects p ON p.id = s.project_id WHERE s.id IN (?) ORDER BY p.name, s.name`,
      [siteIds]
    ),
  ]);
  const shipments = movements
    .filter((m) => m.status === 'in_transit' && m.itemType === 'material')
    .map((m) => ({
      kind: 'movement',
      id: m.id,
      reference: m.movementNumber,
      requestNumber: m.procurement?.requestNumber || null,
      material: m.material?.name || null,
      unit: m.unit,
      sentQuantity: m.sentQuantity,
      receivedQuantity: 0,
      remainingQuantity: m.sentQuantity,
      vehicleRecorded: Boolean(String(m.vehicleNumber || '').trim()),
      driverName: m.driverName,
      driverPhone: m.driverPhone,
      challanNumber: null,
      source: m.source?.contractorName || m.source?.warehouseName || 'Central Warehouse',
      destination: m.destination?.contractorName || m.destination?.warehouseName || null,
      project: m.project,
      site: m.site,
      task: m.task?.name || null,
      dispatchDate: m.dispatchDate,
      expectedDate: null,
      status: m.status,
    }));
  return {
    sites: sites.map((s) => ({ id: s.id, name: s.name, project: { id: s.project_id, name: s.project_name } })),
    deliveries: [...shipments, ...orders],
  };
}

/** Confirm an in-transit shipment (vehicle verified, quantity <= sent). */
async function receiveShipment(id, payload, hrScope, userId) {
  await requireSites(hrScope);
  const m = await materialMovementService.receiveMaterial(id, {
    vehicle_number: payload.vehicle_number,
    received_quantity: payload.received_quantity,
    received_litres: payload.received_litres,
    receiving_date: payload.receiving_date,
  }, hrScope, userId);
  // Only what the receiver needs back - no costs.
  return {
    kind: 'movement', id: m.id, reference: m.movementNumber, status: m.status,
    material: m.material?.name || null, unit: m.unit,
    sentQuantity: m.sentQuantity, receivedQuantity: m.receivedQuantity, vehicleNumber: m.receivedVehicleNumber,
  };
}

/** Record a delivery against a vendor order (vehicle verified, quantity <= remaining). */
async function receiveVendorOrder(id, payload, hrScope, userId) {
  await requireSites(hrScope);
  const { request: r } = await procurementService.receive(id, {
    received_quantity: payload.received_quantity,
    receiving_date: payload.receiving_date,
    vehicle_number: payload.vehicle_number,
    bilty_number: payload.bilty_number,
    notes: payload.notes,
  }, userId, hrScope, { useQuotedTransport: false });
  return {
    kind: 'vendor_order', id: r.id, reference: r.purchaseOrder?.poNumber || r.requestNumber, status: r.status,
    material: r.material?.name || null, unit: r.unit,
    receivedQuantity: r.receiving?.receivedQuantity ?? null, remainingQuantity: r.receiving?.remainingQuantity ?? null,
  };
}

/** At one of my sites - or with no site ("General Site") on a project one of my sites is in. */
const SITE_OR_PROJECT = (siteCol, projectCol) => `(${siteCol} IN (?) OR (${siteCol} IS NULL
  AND ${projectCol} IN (SELECT project_id FROM sites WHERE id IN (?))))`;

async function mayEdit(conn, siteIds, siteId, projectId) {
  if (siteId) return siteIds.includes(Number(siteId));
  const [[hit]] = await conn.query('SELECT 1 AS x FROM sites WHERE project_id = ? AND id IN (?) LIMIT 1', [projectId, siteIds]);
  return Boolean(hit);
}

/**
 * Deliveries already received at my sites (last 120 days), with their challan number and
 * transport (vehicle) cost - so a receiver who forgot them can add them later.
 */
async function listReceived(hrScope) {
  const siteIds = await requireSites(hrScope);
  if (!siteIds.length) return [];
  const [receipts] = await pool.query(
    `SELECT rc.id, rc.receiving_date, rc.received_quantity, rc.transport_cost,
            COALESCE(rc.challan_number, pr.challan_number) AS challan_number,
            pr.request_number, pr.po_number, COALESCE(pr.unit, m.unit) AS unit, m.name AS material,
            COALESCE(v.name, pr.supplier) AS source, s.id AS site_id, COALESCE(s.name, 'General Site') AS site_name, p.name AS project_name
     FROM procurement_receipts rc
     JOIN procurement_requests pr ON pr.id = rc.procurement_request_id
     JOIN materials m ON m.id = pr.material_id
     LEFT JOIN sites s ON s.id = pr.site_id
     JOIN projects p ON p.id = pr.project_id
     LEFT JOIN vendors v ON v.id = pr.vendor_id
     WHERE ${SITE_OR_PROJECT('pr.site_id', 'pr.project_id')} AND pr.item_type = 'material'
       AND rc.receiving_date >= DATE_SUB(CURDATE(), INTERVAL 120 DAY)
     ORDER BY rc.receiving_date DESC, rc.id DESC`,
    [siteIds, siteIds]
  );
  const [moves] = await pool.query(
    `SELECT mm.id, mm.movement_number, mm.received_at, mm.received_quantity, mm.unit, mm.transport_cost,
            mm.other_expenses, mm.challan_number, m.name AS material, pr.request_number,
            s.id AS site_id, COALESCE(s.name, 'General Site') AS site_name, p.name AS project_name
     FROM material_movements mm
     LEFT JOIN procurement_requests pr ON pr.id = mm.procurement_request_id
     JOIN materials m ON m.id = mm.material_id
     LEFT JOIN sites s ON s.id = COALESCE(mm.site_id, pr.site_id)
     JOIN projects p ON p.id = COALESCE(mm.project_id, pr.project_id)
     WHERE ${SITE_OR_PROJECT('COALESCE(mm.site_id, pr.site_id)', 'COALESCE(mm.project_id, pr.project_id)')}
       AND mm.status IN ('received', 'completed')
       AND mm.received_at >= DATE_SUB(NOW(), INTERVAL 120 DAY)
     ORDER BY mm.received_at DESC, mm.id DESC`,
    [siteIds, siteIds]
  );
  const rows = [
    ...receipts.map((r) => ({
      kind: 'receipt', id: r.id, date: r.receiving_date, reference: r.po_number || r.request_number,
      material: r.material, quantity: Number(r.received_quantity), unit: r.unit, source: r.source || 'Vendor',
      challanNumber: r.challan_number || null, transportCost: Number(r.transport_cost || 0),
      site: { id: r.site_id, name: r.site_name }, project: r.project_name,
    })),
    ...moves.map((r) => ({
      kind: 'movement', id: r.id, date: r.received_at, reference: r.movement_number || r.request_number,
      material: r.material, quantity: Number(r.received_quantity || 0), unit: r.unit, source: 'Shipment',
      challanNumber: r.challan_number || null, transportCost: Number(r.transport_cost || 0),
      otherExpenses: Number(r.other_expenses || 0),
      site: { id: r.site_id, name: r.site_name }, project: r.project_name,
    })),
  ];
  return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
}

/**
 * Add / correct the challan number and transport cost of a delivery already received.
 * The transport expense in Finance (EXP-TRR-<receipt> / EXP-TR-<shipment>) is created,
 * updated or removed to match, so the cost is still counted exactly once.
 */
async function updateReceived(kind, id, payload, hrScope, userId) {
  const siteIds = await requireSites(hrScope);
  if (!siteIds.length) throw ApiError.forbidden('No sites are assigned to you.');
  const transportExpense = require('./transportExpenseService');
  const challan = payload.challan_number !== undefined ? (String(payload.challan_number || '').trim() || null) : undefined;
  const cost = payload.transport_cost !== undefined && payload.transport_cost !== '' && payload.transport_cost !== null
    ? Number(payload.transport_cost) : undefined;
  if (cost !== undefined && !(cost >= 0)) {
    throw ApiError.badRequest('Check the highlighted fields.', { transport_cost: 'Enter the transport cost as 0 or more.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let expenseNumber;
    if (kind === 'receipt') {
      const [[r]] = await conn.query(
        `SELECT rc.id, pr.site_id, pr.project_id FROM procurement_receipts rc
         JOIN procurement_requests pr ON pr.id = rc.procurement_request_id WHERE rc.id = ? FOR UPDATE`,
        [id]
      );
      if (!r) throw ApiError.notFound('Delivery not found.');
      if (!(await mayEdit(conn, siteIds, r.site_id, r.project_id))) throw ApiError.forbidden('This delivery is not at one of your sites.');
      if (challan !== undefined) await conn.query('UPDATE procurement_receipts SET challan_number = ? WHERE id = ?', [challan, id]);
      if (cost !== undefined) await conn.query('UPDATE procurement_receipts SET transport_cost = ? WHERE id = ?', [cost, id]);
      expenseNumber = `EXP-TRR-${id}`;
    } else if (kind === 'movement') {
      const [[m]] = await conn.query(
        `SELECT mm.id, mm.status, COALESCE(mm.site_id, pr.site_id) AS site_id, COALESCE(mm.project_id, pr.project_id) AS project_id FROM material_movements mm
         LEFT JOIN procurement_requests pr ON pr.id = mm.procurement_request_id WHERE mm.id = ? FOR UPDATE`,
        [id]
      );
      if (!m) throw ApiError.notFound('Shipment not found.');
      if (!(await mayEdit(conn, siteIds, m.site_id, m.project_id))) throw ApiError.forbidden('This shipment is not at one of your sites.');
      if (!['received', 'completed'].includes(m.status)) throw ApiError.badRequest('Receive the shipment first.');
      if (challan !== undefined) await conn.query('UPDATE material_movements SET challan_number = ? WHERE id = ?', [challan, id]);
      if (cost !== undefined) await conn.query('UPDATE material_movements SET transport_cost = ? WHERE id = ?', [cost, id]);
      expenseNumber = `EXP-TR-${id}`;
    } else {
      throw ApiError.badRequest('Unknown delivery type.');
    }

    if (cost !== undefined) {
      const [[ex]] = await conn.query('SELECT id FROM expenses WHERE expense_number = ? LIMIT 1', [expenseNumber]);
      let amount = cost;
      if (kind === 'movement') {
        const [[mm]] = await conn.query('SELECT other_expenses FROM material_movements WHERE id = ?', [id]);
        amount = Number((cost + Number(mm?.other_expenses || 0)).toFixed(2));
      }
      if (ex && amount > 0) {
        await conn.query('UPDATE expenses SET amount = ? WHERE id = ?', [amount, ex.id]);
      } else if (ex) {
        if (kind === 'receipt') await conn.query('UPDATE procurement_receipts SET transport_expense_id = NULL WHERE id = ?', [id]);
        await conn.query('DELETE FROM expenses WHERE id = ?', [ex.id]);
      } else if (amount > 0) {
        if (kind === 'receipt') await transportExpense.bookForReceipt(id, userId, conn);
        else {
          // bookForMovement needs status 'received'; a completed shipment is booked the same way.
          const [[st]] = await conn.query('SELECT status FROM material_movements WHERE id = ?', [id]);
          if (st.status === 'received') await transportExpense.bookForMovement(id, userId, conn);
          else {
            await conn.query("UPDATE material_movements SET status = 'received' WHERE id = ?", [id]);
            await transportExpense.bookForMovement(id, userId, conn);
            await conn.query('UPDATE material_movements SET status = ? WHERE id = ?', [st.status, id]);
          }
        }
      }
    }
    // A "General Site" delivery: charge the freight to the project's only site, so Finance shows it there.
    await conn.query(
      `UPDATE expenses e SET e.site_id = (SELECT MIN(s.id) FROM sites s WHERE s.project_id = e.project_id)
       WHERE e.expense_number = ? AND e.site_id IS NULL
         AND (SELECT COUNT(*) FROM sites s2 WHERE s2.project_id = e.project_id) = 1`,
      [expenseNumber]
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { kind, id: Number(id), challanNumber: challan ?? null, transportCost: cost ?? null };
}

module.exports = { listIncoming, receiveShipment, receiveVendorOrder, listReceived, updateReceived };
