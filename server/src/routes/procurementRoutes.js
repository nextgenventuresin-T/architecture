'use strict';

const express = require('express');
const { body, param, query } = require('express-validator');
const validate = require('../middleware/validate');
const { requireAuth, requireRole } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/authorize');
const { attachHrScope } = require('../middleware/hrScope');
const { ROLES } = require('../config/roles');
const controller = require('../controllers/procurementController');

const router = express.Router();

// Everything below needs a signed-in user.
router.use(requireAuth);
router.use(attachHrScope);

// --- Bill / invoice file (real upload + secure view/download) ------------
// Defined BEFORE the procurement:view gate so Finance (who has finance:view,
// not procurement:view) can still open a bill. Record-level access is enforced
// in the service by the contractor scope, so a contractor can only reach their
// own request's bill.
const { uploadBill } = require('../middleware/upload');
router.post(
  '/:id/bill',
  requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.CONTRACTOR, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER),
  [param('id').isInt({ min: 1 })],
  validate,
  uploadBill,
  controller.uploadBill
);
router.get(
  '/:id/bill',
  requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.WAREHOUSE, ROLES.FINANCE, ROLES.CONTRACTOR, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER),
  [param('id').isInt({ min: 1 })],
  validate,
  controller.downloadBill
);

// --- Trading sales: release a GST invoice from procurement lines ---------
// Before the procurement:view gate so Finance can release / share too.
const trading = require('../services/tradingInvoiceService');
const asyncHandler = require('../utils/asyncHandler');
const canSell = requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.FINANCE, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER);
const okJson = (res, data, status = 200) => res.status(status).json({ success: true, data });
router.get('/trading/options', canSell, asyncHandler(async (req, res) => okJson(res, await trading.options())));
router.put('/trading/sale', canSell, asyncHandler(async (req, res) => okJson(res, await trading.saveSale(req.body))));
router.post('/trading/release', canSell, asyncHandler(async (req, res) => okJson(res, await trading.release(req.body, req.user.id), 201)));
router.get('/trading/bills/:billId', canSell, [param('billId').isInt({ min: 1 }).toInt()], validate,
  asyncHandler(async (req, res) => okJson(res, await trading.getSaleBill(req.params.billId))));
router.post('/trading/bills/:billId/share', canSell, [param('billId').isInt({ min: 1 }).toInt()], validate,
  asyncHandler(async (req, res) => okJson(res, await trading.shareSaleBill(req.params.billId, req.user.id))));

router.use(requirePermission('procurement', 'view'));

const STATUSES = [
  'draft', 'requested', 'pending_approval', 'approved', 'source_confirmed', 'rejected',
  'ordered', 'partially_received', 'received', 'cancelled',
];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

// Raising and progressing requests is a Procurement/Admin job throughout.
// Project Managers raise and progress requests for their assigned projects; the
// service enforces the assignment (and that approve/reject stay with Admin).
const canManage = requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.CONTRACTOR, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER);
const canManageOrders = requireRole(ROLES.ADMIN, ROLES.PROCUREMENT);
// Receiving deliveries is also something Warehouse staff do day to day.
const canReceive = requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.WAREHOUSE);

const KINDS = ['project_site', 'central_purchase', 'contractor_supply', 'internal_transfer'];
const SOURCE_TYPES = ['supplier', 'central_warehouse', 'contractor', 'site'];

const requestRules = (isCreate) => {
  const required = (chain, message) => (isCreate ? chain.notEmpty().withMessage(message) : chain.optional());
  return [
    // project_id is no longer universally required — a central-warehouse or
    // contractor request has no project. The service validates per kind.
    body('project_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('Select a valid project.').toInt(),
    body('site_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('Select a valid site.').toInt(),
    body('task_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('Select a valid task.').toInt(),
    body('subtask_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('Select a valid subtask.').toInt(),
    body('item_type').optional({ nullable: true }).isIn(['material', 'tool']).withMessage('Invalid item type.'),
    body('material_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('Select a valid material.').toInt(),
    body('tool_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('Select a valid tool/machinery.').toInt(),
    body().custom((value) => {
      const isTool = value.item_type === 'tool' || (!value.material_id && value.tool_id);
      if (isCreate) {
        if (isTool) {
          if (!value.tool_id || Number(value.tool_id) <= 0) {
            throw new Error('Select a tool or machinery.');
          }
        } else {
          if (!value.material_id || Number(value.material_id) <= 0) {
            throw new Error('Select a material.');
          }
        }
      }
      return true;
    }),
    body('supplier').optional({ nullable: true }).trim().isLength({ max: 150 }),
    body('supplier_contact').optional({ nullable: true }).trim().isLength({ max: 150 }),
    required(body('quantity').isFloat({ gt: 0 }).withMessage('Enter a quantity greater than zero.'), 'Enter a quantity.').toFloat(),
    body('unit').optional({ nullable: true }).trim().isLength({ max: 20 }),
    body('area_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).withMessage('Select a valid area.').toInt(),
    body('transport_cost').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Transport cost cannot be negative.').toFloat(),
    body('estimated_rate').optional().isFloat({ min: 0 }).withMessage('Rate cannot be negative.').toFloat(),
    body('required_date').optional({ nullable: true }).isISO8601().withMessage('Enter a valid required date.'),
    body('priority').optional().isIn(PRIORITIES).withMessage('Choose a valid priority.'),
    body('requested_by').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('notes').optional({ nullable: true }).trim(),
    body('reason').optional({ nullable: true }).trim().isLength({ max: 255 }),
    body('excess_reason').optional({ nullable: true }).trim(),
    body('request_number').optional({ nullable: true }).trim().isLength({ max: 30 }),
    body('status').optional().isIn(['draft', 'requested', 'pending_approval']).withMessage('Choose a valid status.'),
    // Flow fields
    body('procurement_kind').optional().isIn(KINDS).withMessage('Choose a valid procurement type.'),
    body('source_type').optional({ nullable: true }).isIn(SOURCE_TYPES).withMessage('Choose a valid source.'),
    body('source_contractor_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('destination_contractor_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('source_site_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('destination_site_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    // External purchase / bill fields
    body('purchase_rate').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('total_amount').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('purchase_date').optional({ nullable: true }).isISO8601().withMessage('Enter a valid purchase date.'),
    body('bill_reference').optional({ nullable: true }).trim().isLength({ max: 255 }),
    // Tool procurement categorization
    body('tool_procurement_type').optional({ nullable: true }).isIn(['purchased_owned', 'to_be_purchased', 'rented']).withMessage('Choose a valid tool procurement category.'),
    body('rental_cost').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('usage_charge_rate').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('rental_days').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('rental_start_date').optional({ nullable: true }).isISO8601(),
    body('rental_end_date').optional({ nullable: true }).isISO8601(),
    body('tool_unit_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('usage_charge_total').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).toFloat(),
    body('usage_charge_days').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).toFloat(),
    body('usage_charge_policy').optional({ nullable: true, checkFalsy: true }).isIn(['none', 'per_day_rate', 'fixed_total']),
    body('vendor_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).toInt(),
    // Material used in a sub-unit: the sub-unit picked, and the quantity bought in the main unit.
    body('sub_unit').optional({ nullable: true }).trim().isLength({ max: 20 }).withMessage('Keep the sub-unit under 20 characters.'),
    body('purchase_quantity').optional({ nullable: true, checkFalsy: true }).isFloat({ gt: 0 }).withMessage('Enter a quantity greater than zero.').toFloat(),
    body('units_per_purchase_unit').optional({ nullable: true, checkFalsy: true }).isFloat({ gt: 0 }).withMessage('Enter a number greater than zero.').toFloat(),
    // Bucket / liquid material: litres in one unit, or the total litres.
    body('litres_per_unit').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Enter litres as a number.').toFloat(),
    body('total_litres').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Enter litres as a number.').toFloat(),
  ];
};

// Declared before `/:id` so the literal path is not swallowed by the id rule.
router.get('/lookups', controller.lookups);

// Multi-item requests (batches). Each item is an ordinary request underneath, so every
// per-item rule (who may approve, order, send or receive) is still enforced in the service.
router.post(
  '/batches',
  canManage,
  [
    body('flow').isIn(['vendor_central', 'vendor_site', 'central_site', 'central_contractor', 'contractor_contractor', 'supplier_contractor'])
      .withMessage('Choose what kind of multi-item request this is.'),
    body('items').isArray({ min: 1, max: 50 }).withMessage('Add between 1 and 50 items.'),
    body('items.*.quantity').isFloat({ gt: 0 }).withMessage('Enter a quantity greater than zero.').toFloat(),
    body('items.*.material_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.tool_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.project_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.site_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.task_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.subtask_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.vendor_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.source_contractor_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.destination_contractor_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.estimated_rate').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Rate cannot be negative.').toFloat(),
    body('items.*.purchase_rate').optional({ nullable: true }).isFloat({ min: 0 }).withMessage('Rate cannot be negative.').toFloat(),
    body('items.*.transport_cost').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Transport cost cannot be negative.').toFloat(),
    body('items.*.rental_days').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('items.*.rental_start_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('status').optional().isIn(['draft', 'requested']),
    body('notes').optional({ nullable: true }).trim().isLength({ max: 2000 }),
  ],
  validate,
  controller.createBatch
);
router.get('/batches/:batchId', [param('batchId').isInt({ min: 1 })], validate, controller.batchDetail);
router.post(
  '/batches/:batchId/:action',
  requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.WAREHOUSE, ROLES.CONTRACTOR, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER),
  [
    param('batchId').isInt({ min: 1 }),
    param('action').isIn(['submit', 'approve', 'reject', 'confirm', 'order', 'vendor_confirm', 'dispatch', 'receive']),
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('bilty_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('driver_name').optional({ nullable: true }).trim().isLength({ max: 120 }),
    body('driver_phone').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('challan_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('transport_cost').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).toFloat(),
    body('order_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('expected_delivery_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('receiving_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
  ],
  validate,
  controller.batchAction
);

router.get(
  '/',
  [
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('pageSize').optional().isInt({ min: 1, max: 50 }).toInt(),
    query('search').optional().trim(),
    query('status').optional().isIn([...STATUSES, 'all']).withMessage('Choose a valid status filter.'),
    query('projectId').optional().isInt({ min: 1 }).toInt(),
    query('siteId').optional().isInt({ min: 1 }).toInt(),
    query('taskIds').optional().matches(/^\d+(,\d+)*$/).withMessage('Choose valid tasks.'),
    query('materialId').optional().isInt({ min: 1 }).toInt(),
    query('toolId').optional().isInt({ min: 1 }).toInt(),
    query('itemType').optional().isIn(['material', 'tool', 'all']).withMessage('Choose a valid item type filter.'),
    query('supplier').optional().trim(),
    query('priority').optional().isIn([...PRIORITIES, 'all']).withMessage('Choose a valid priority filter.'),
    query('kind').optional().isIn([...KINDS, 'all']).withMessage('Choose a valid type filter.'),
    query('areaId').optional().isInt({ min: 1 }).toInt(),
    query('deliveryMode').optional().isIn(['direct_site', 'warehouse', 'transfer', 'all']).withMessage('Choose a valid delivery filter.'),
  ],
  validate,
  controller.list
);

router.get('/:id', [param('id').isInt({ min: 1 })], validate, controller.detail);

router.post('/', canManage, requestRules(true), validate, controller.create);

router.put('/:id', canManage, [param('id').isInt({ min: 1 }), ...requestRules(false)], validate, controller.update);

// Admin only: delete a request and undo the stock / dispatches / transport expenses it created.
router.delete('/:id', requireRole(ROLES.ADMIN), [param('id').isInt({ min: 1 }).toInt()], validate, controller.remove);

router.patch(
  '/:id/status',
  canManage,
  [param('id').isInt({ min: 1 }), body('status').isIn(STATUSES).withMessage('Choose a valid status.')],
  validate,
  controller.updateStatus
);

// Source contractor confirms an approved contractor-to-contractor transfer.
// CONTRACTOR-only at the route; the service additionally verifies the caller
// IS the source contractor of this specific request.
router.post(
  '/:id/confirm',
  requireRole(ROLES.CONTRACTOR),
  [param('id').isInt({ min: 1 })],
  validate,
  controller.confirmSource
);

// Approved -> Ordered, stamping the purchase-order fields.
router.post(
  '/:id/order',
  canManageOrders,
  [
    param('id').isInt({ min: 1 }),
    body('po_number').optional({ nullable: true }).trim().isLength({ max: 30 }),
    body('ordered_quantity').optional().isFloat({ gt: 0 }).withMessage('Enter a quantity greater than zero.').toFloat(),
    body('order_date').optional({ nullable: true }).isISO8601().withMessage('Enter a valid order date.'),
    body('expected_delivery_date').optional({ nullable: true }).isISO8601().withMessage('Enter a valid delivery date.'),
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('bilty_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('driver_name').optional({ nullable: true }).trim().isLength({ max: 120 }),
    body('driver_phone').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('challan_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
  ],
  validate,
  controller.placeOrder
);

// The vendor confirmed the order: record its dispatch (vehicle is mandatory here).
// A vendor purchase can be raised / ordered without it, but cannot be received until it is recorded.
router.post(
  '/:id/vendor-dispatch',
  canManageOrders,
  [
    param('id').isInt({ min: 1 }),
    body('bilty_number').trim().notEmpty().withMessage('Enter the Bilty / AWB number.').isLength({ max: 60 }),
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('driver_name').optional({ nullable: true }).trim().isLength({ max: 120 }),
    body('driver_phone').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('challan_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('challan_date').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Enter a valid challan date.'),
    body('expected_delivery_date').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Enter a valid delivery date.'),
  ],
  validate,
  controller.recordVendorDispatch
);

// Material receiving — also writes into the Interface 6 material_entries ledger.
// A contractor may receive only a vendor order delivered to them (checked in the service).
router.post(
  '/:id/receiving',
  requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.WAREHOUSE, ROLES.CONTRACTOR, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER),
  [
    param('id').isInt({ min: 1 }),
    body('received_quantity').isFloat({ gt: 0 }).withMessage('Enter a quantity greater than zero.').toFloat(),
    body('receiving_date').isISO8601().withMessage('Enter a valid receiving date.'),
    body('transport_cost').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Transport cost cannot be negative.').toFloat(),
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('bilty_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('notes').optional({ nullable: true }).trim().isLength({ max: 255 }),
  ],
  validate,
  controller.receive
);

router.put(
  '/:id/receiving/:receiptId',
  canReceive,
  [
    param('id').isInt({ min: 1 }),
    param('receiptId').isInt({ min: 1 }),
    body('received_quantity').optional().isFloat({ gt: 0 }).withMessage('Enter a quantity greater than zero.').toFloat(),
    body('receiving_date').optional().isISO8601().withMessage('Enter a valid receiving date.'),
    body('notes').optional({ nullable: true }).trim().isLength({ max: 255 }),
  ],
  validate,
  controller.updateReceipt
);

// Fulfil an approved request: performs the single warehouse movement (receipt
// or transfer) and links it. Admin/Procurement/Warehouse only — a contractor
// can raise a request but cannot move company/other-contractor stock.
router.post(
  '/:id/fulfil',
  canReceive,
  [
    param('id').isInt({ min: 1 }),
    body('transaction_date').optional({ nullable: true }).isISO8601().withMessage('Enter a valid date.'),
    body('bill_reference').optional({ nullable: true }).trim().isLength({ max: 255 }),
    body('total_amount').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('purchase_rate').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('purchase_date').optional({ nullable: true }).isISO8601(),
    // The receiving person's vehicle number: fetches and verifies the dispatch.
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('bilty_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('receiving_date').optional({ nullable: true }).isISO8601(),
    body('notes').optional({ nullable: true }).trim().isLength({ max: 255 }),
  ],
  validate,
  controller.fulfil
);

// Complete an APPROVED machine request: allocate a chosen serial (owned),
// register + allocate a newly bought machine, or register a rental.
router.post(
  '/:id/tool-fulfil',
  canManageOrders,
  [
    param('id').isInt({ min: 1 }),
    body('unit_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    body('serial_number').optional({ nullable: true }).trim().isLength({ max: 80 }),
    body('vendor_id').optional({ nullable: true, checkFalsy: true }).isInt({ min: 1 }).toInt(),
    body('purchase_cost').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).toFloat(),
    body('rate_per_day').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).toFloat(),
    body('health').optional().isIn(['excellent', 'good', 'average', 'poor']),
    body('reassign').optional().isBoolean().toBoolean(),
    body('charge_policy').optional().isIn(['none', 'per_day_rate', 'fixed_total']),
    body('start_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('return_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('rental_start_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('expected_return_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('purchase_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    body('expiry_date').optional({ nullable: true, checkFalsy: true }).isISO8601(),
    // Dispatch to the contractor: the vehicle is verified when they receive it.
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('bilty_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('driver_name').optional({ nullable: true }).trim().isLength({ max: 120 }),
    body('driver_phone').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('challan_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
  ],
  validate,
  controller.toolFulfil
);

// The receiving contractor (or Admin/Procurement/Warehouse) receives a dispatched
// machine after verifying the vehicle. Receiver is enforced in the service.
router.post(
  '/:id/tool-receive',
  requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.WAREHOUSE, ROLES.CONTRACTOR, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER),
  [
    param('id').isInt({ min: 1 }),
    body('vehicle_number').trim().notEmpty().withMessage('Enter the arriving vehicle number.').isLength({ max: 40 }),
    body('receiving_date').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('Enter a valid date.'),
    body('notes').optional({ nullable: true }).trim().isLength({ max: 255 }),
  ],
  validate,
  controller.toolReceive
);

// SEND MATERIAL — Admin/Procurement/Warehouse for a Central -> Contractor
// supply, or the SOURCE contractor for a contractor-to-contractor transfer
// (which must already be source_confirmed). Both are enforced in the service:
// this role list is only the outer gate.

router.post(
  '/:id/dispatch',
  requireRole(ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.WAREHOUSE, ROLES.CONTRACTOR),
  [
    param('id').isInt({ min: 1 }),
    body('sent_quantity').optional({ nullable: true }).isFloat({ gt: 0 }).toFloat(),
    body('sent_litres').optional({ nullable: true, checkFalsy: true }).isFloat({ min: 0 }).withMessage('Enter litres as a number.').toFloat(),
    body('vehicle_number').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('bilty_number').optional({ nullable: true }).trim().isLength({ max: 60 }),
    body('driver_name').optional({ nullable: true }).trim().isLength({ max: 120 }),
    body('driver_phone').optional({ nullable: true }).trim().isLength({ max: 40 }),
    body('transport_cost').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('other_expenses').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
    body('remarks').optional({ nullable: true }).trim().isLength({ max: 255 }),
  ],
  validate,
  controller.dispatch
);

module.exports = router;
