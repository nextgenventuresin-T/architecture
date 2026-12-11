import axiosClient from './axiosClient';

/**
 * Finance documents and company details (see server routes/financeDocsRoutes.js).
 * Upload calls take a FormData (field "file" + the document fields).
 */
const data = (r) => r.data.data;
const MULTIPART = { headers: { 'Content-Type': 'multipart/form-data' } };

export const financeDocsApi = {
  filters: () => axiosClient.get('/finance-docs/filters').then(data),
  companies: () => axiosClient.get('/finance-docs/companies').then(data),
  updateCompany: (id, payload) => axiosClient.put(`/finance-docs/companies/${id}`, payload).then(data),
  createCompany: (payload) => axiosClient.post('/finance-docs/companies', payload).then(data),
  deleteCompany: (id) => axiosClient.delete(`/finance-docs/companies/${id}`).then(data),
  documents: (params) => axiosClient.get('/finance-docs/documents', { params }).then(data),
  createDocument: (formData) => axiosClient.post('/finance-docs/documents', formData, MULTIPART).then(data),
  updateDocument: (id, formData) => axiosClient.patch(`/finance-docs/documents/${id}`, formData, MULTIPART).then(data),
  deleteDocument: (id) => axiosClient.delete(`/finance-docs/documents/${id}`).then(data),
  /** The file as a Blob (sent with the signed-in user's token). */
  documentFile: (id) => axiosClient.get(`/finance-docs/documents/${id}/file`, { responseType: 'blob' }).then((r) => r.data),
  // Bills made in the ERP (sales tax invoice, advance invoice, vendor purchase order).
  bills: (params) => axiosClient.get('/finance-docs/bills', { params }).then(data),
  bill: (id) => axiosClient.get(`/finance-docs/bills/${id}`).then(data),
  nextBillNumber: (kind, companyId) => axiosClient.get('/finance-docs/bills/next-number', { params: { kind, companyId } }).then(data),
  createBill: (payload) => axiosClient.post('/finance-docs/bills', payload).then(data),
  updateBill: (id, payload) => axiosClient.put(`/finance-docs/bills/${id}`, payload).then(data),
  deleteBill: (id) => axiosClient.delete(`/finance-docs/bills/${id}`).then(data),
  shareBill: (id) => axiosClient.post(`/finance-docs/bills/${id}/share`, {}).then(data),
  // Receivables: invoices outstanding, payments against an invoice, collection forecast.
  receivables: (params) => axiosClient.get('/finance-docs/receivables', { params }).then(data),
  forecast: (params) => axiosClient.get('/finance-docs/receivables/forecast', { params }).then(data),
  invoicePayments: (billId) => axiosClient.get(`/finance-docs/receivables/invoices/${billId}`).then(data),
  recordInvoicePayment: (billId, payload) => axiosClient.post(`/finance-docs/receivables/invoices/${billId}/payments`, payload).then(data),
  deleteInvoicePayment: (id) => axiosClient.delete(`/finance-docs/receivables/payments/${id}`).then(data),
};

/** Save a Blob to the user's device. */
export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'document';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
