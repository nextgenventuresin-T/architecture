'use strict';

const express = require('express');
const multer = require('multer');
const { param } = require('express-validator');
const validate = require('../middleware/validate');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { requireAuth, requireRole } = require('../middleware/authMiddleware');
const { requirePermission } = require('../middleware/authorize');
const { ROLES } = require('../config/roles');
const svc = require('../services/financeDocsService');

/**
 * Finance documents and company details (Admin / Finance).
 *   GET    /finance-docs/filters                 clients, projects, sites, vendors for filters
 *   GET    /finance-docs/companies               company profiles
 *   PUT    /finance-docs/companies/:id           edit a company profile
 *   GET    /finance-docs/documents               list (type, clientId, projectId, siteId, search)
 *   POST   /finance-docs/documents               upload / create (multipart, field "file")
 *   GET    /finance-docs/documents/:id           one document
 *   PATCH  /finance-docs/documents/:id           edit details / replace file
 *   DELETE /finance-docs/documents/:id
 *   GET    /finance-docs/documents/:id/file      the file (inline; ?download=1 to save)
 */
const router = express.Router();
router.use(requireAuth, requirePermission('finance', 'view'));
const canManage = requireRole(ROLES.ADMIN, ROLES.FINANCE);
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

const ALLOWED = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'image/webp',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const MAX_BYTES = 10 * 1024 * 1024;
const multerFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES },
  fileFilter: (req, file, cb) => (ALLOWED.has(file.mimetype)
    ? cb(null, true)
    : cb(ApiError.badRequest('Check the highlighted fields.', { file: 'Upload a PDF, image, Word or Excel file.' }))),
}).single('file');
function uploadFile(req, res, next) {
  multerFile(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
      return next(ApiError.badRequest('Check the highlighted fields.', { file: 'The file must be 10 MB or smaller.' }));
    }
    return next(err);
  });
}
const idRule = [param('id').isInt({ min: 1 }).toInt()];

router.get('/filters', asyncHandler(async (req, res) => ok(res, await svc.filterOptions())));

router.get('/companies', asyncHandler(async (req, res) => ok(res, await svc.listProfiles())));
router.post('/companies', canManage, asyncHandler(async (req, res) => ok(res, await svc.createProfile(req.body), 201)));
router.delete('/companies/:id', canManage, idRule, validate, asyncHandler(async (req, res) => ok(res, await svc.deleteProfile(req.params.id))));
router.put('/companies/:id', canManage, idRule, validate,
  asyncHandler(async (req, res) => ok(res, await svc.updateProfile(req.params.id, req.body))));

router.get('/documents', asyncHandler(async (req, res) => ok(res, await svc.listDocuments(req.query))));
router.post('/documents', canManage, uploadFile,
  asyncHandler(async (req, res) => ok(res, await svc.createDocument(req.body, req.file, req.user?.id), 201)));
router.get('/documents/:id', idRule, validate, asyncHandler(async (req, res) => ok(res, await svc.getDocument(req.params.id))));
router.patch('/documents/:id', canManage, uploadFile, idRule, validate,
  asyncHandler(async (req, res) => ok(res, await svc.updateDocument(req.params.id, req.body, req.file))));
router.delete('/documents/:id', canManage, idRule, validate,
  asyncHandler(async (req, res) => ok(res, await svc.deleteDocument(req.params.id))));
router.get('/documents/:id/file', idRule, validate, asyncHandler(async (req, res) => {
  const f = await svc.getDocumentFile(req.params.id);
  const safe = String(f.name).replace(/[^\w.\- ()]/g, '_');
  res.setHeader('Content-Type', f.type);
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${safe}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(f.data);
}));

// ---- Bills made in the ERP: sales tax invoices, advance invoices, vendor purchase orders.
//   GET /bills  GET /bills/next-number?kind=&companyId=  GET /bills/:id  POST /bills  PUT /bills/:id
//   DELETE /bills/:id  POST /bills/:id/share  (private link, 30 days)
const bills = require('../services/billsService');
router.get('/bills', asyncHandler(async (req, res) => ok(res, await bills.listBills(req.query))));
router.get('/bills/next-number', asyncHandler(async (req, res) => ok(res, await bills.nextNumber(req.query.kind, req.query.companyId))));
router.get('/bills/:id', idRule, validate, asyncHandler(async (req, res) => ok(res, await bills.getBill(req.params.id))));
router.post('/bills', canManage, asyncHandler(async (req, res) => ok(res, await bills.saveBill(null, req.body, req.user?.id), 201)));
router.put('/bills/:id', canManage, idRule, validate,
  asyncHandler(async (req, res) => ok(res, await bills.saveBill(req.params.id, req.body, req.user?.id))));
router.delete('/bills/:id', canManage, idRule, validate, asyncHandler(async (req, res) => ok(res, await bills.deleteBill(req.params.id))));
router.post('/bills/:id/share', canManage, idRule, validate, asyncHandler(async (req, res) => {
  await bills.getBill(req.params.id);
  ok(res, await bills.createShareLink('bill', req.params.id, req.user?.id, req.body?.days));
}));

// ---- Receivables: what clients owe on invoices, payments against invoices, collection forecast.
//   GET /receivables?segment=trading|project|all&status=&clientId=&projectId=&search=
//   GET /receivables/forecast?days=5&segment=   GET /receivables/invoices/:id   (payments)
//   POST /receivables/invoices/:id/payments    DELETE /receivables/payments/:id
const receivables = require('../services/receivablesService');
router.get('/receivables', asyncHandler(async (req, res) => ok(res, await receivables.listReceivables(req.query))));
router.get('/receivables/forecast', asyncHandler(async (req, res) => ok(res, await receivables.forecast(req.query))));
router.get('/receivables/invoices/:id', idRule, validate, asyncHandler(async (req, res) => ok(res, await receivables.invoicePayments(req.params.id))));
router.post('/receivables/invoices/:id/payments', canManage, idRule, validate,
  asyncHandler(async (req, res) => ok(res, await receivables.recordPayment(req.params.id, req.body, req.user?.id), 201)));
router.delete('/receivables/payments/:id', canManage, idRule, validate, asyncHandler(async (req, res) => ok(res, await receivables.deletePayment(req.params.id))));

module.exports = router;
