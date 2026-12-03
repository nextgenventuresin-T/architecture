'use strict';

const express = require('express');
const { param } = require('express-validator');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const { requireAuth, requireRole } = require('../middleware/authMiddleware');
const { ROLES } = require('../config/roles');
const svc = require('../services/payrollService');
const { createShareLink } = require('../services/billsService');

/**
 * Payroll (Admin / Finance / HR).
 *   GET   /payroll/salaries                       salary structure of every employee
 *   PUT   /payroll/salaries/:employeeId           edit one employee's salary structure
 *   GET   /payroll/payslips?month=YYYY-MM         the month's payroll
 *   POST  /payroll/payslips/generate              { month, employee_ids?, overwrite? }
 *   GET   /payroll/payslips/:id
 *   PATCH /payroll/payslips/:id                   { lop_days, advance, amounts, notes, status:'draft' }
 *   POST  /payroll/payslips/:id/paid              { paid_on }
 *   DELETE /payroll/payslips/:id
 *   POST  /payroll/payslips/:id/share             private link (30 days)
 *   GET   /payroll/labour?month=YYYY-MM           company labour month bifurcation
 *   GET   /payroll/labour/:workerId?month=        day-wise attendance + payments
 *   POST  /payroll/labour/:workerId/payments      { month, amount, pay_date, kind: part|settlement, mode, reference, notes }
 *   DELETE /payroll/labour/payments/:id
 *   PUT   /payroll/labour/:workerId/pay           { monthly_salary, daily_rate }
 */
const router = express.Router();
router.use(requireAuth, requireRole(ROLES.ADMIN, ROLES.FINANCE, ROLES.HR));
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const id = (name) => [param(name).isInt({ min: 1 }).toInt()];

router.get('/salaries', asyncHandler(async (req, res) => ok(res, await svc.listSalaries(req.query))));
router.put('/salaries/:employeeId', id('employeeId'), validate,
  asyncHandler(async (req, res) => ok(res, await svc.updateSalary(req.params.employeeId, req.body))));

router.get('/payslips', asyncHandler(async (req, res) => ok(res, await svc.monthPayroll(req.query))));
router.post('/payslips/generate', asyncHandler(async (req, res) => ok(res, await svc.generatePayslips(req.body, req.user?.id))));
router.get('/payslips/:id', id('id'), validate, asyncHandler(async (req, res) => ok(res, await svc.getPayslip(req.params.id))));
router.patch('/payslips/:id', id('id'), validate, asyncHandler(async (req, res) => ok(res, await svc.updatePayslip(req.params.id, req.body))));
router.post('/payslips/:id/paid', id('id'), validate, asyncHandler(async (req, res) => ok(res, await svc.markPayslipPaid(req.params.id, req.body))));
router.delete('/payslips/:id', id('id'), validate, asyncHandler(async (req, res) => ok(res, await svc.deletePayslip(req.params.id))));
router.post('/payslips/:id/share', id('id'), validate, asyncHandler(async (req, res) => {
  await svc.getPayslip(req.params.id);
  ok(res, await createShareLink('payslip', req.params.id, req.user?.id, req.body?.days));
}));

router.get('/labour', asyncHandler(async (req, res) => ok(res, await svc.labourMonth(req.query))));
router.delete('/labour/payments/:id', id('id'), validate, asyncHandler(async (req, res) => ok(res, await svc.deleteLabourPayment(req.params.id))));
router.get('/labour/:workerId', id('workerId'), validate,
  asyncHandler(async (req, res) => ok(res, await svc.labourDetail(req.params.workerId, req.query.month))));
router.post('/labour/:workerId/payments', id('workerId'), validate,
  asyncHandler(async (req, res) => ok(res, await svc.addLabourPayment(req.params.workerId, req.body, req.user?.id), 201)));
router.put('/labour/:workerId/pay', id('workerId'), validate,
  asyncHandler(async (req, res) => ok(res, await svc.setLabourPay(req.params.workerId, req.body))));

module.exports = router;
