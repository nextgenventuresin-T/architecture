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
  documents: (params) => axiosClient.get('/finance-docs/documents', { params }).then(data),
  createDocument: (formData) => axiosClient.post('/finance-docs/documents', formData, MULTIPART).then(data),
  updateDocument: (id, formData) => axiosClient.patch(`/finance-docs/documents/${id}`, formData, MULTIPART).then(data),
  deleteDocument: (id) => axiosClient.delete(`/finance-docs/documents/${id}`).then(data),
  /** The file as a Blob (sent with the signed-in user's token). */
  documentFile: (id) => axiosClient.get(`/finance-docs/documents/${id}/file`, { responseType: 'blob' }).then((r) => r.data),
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
