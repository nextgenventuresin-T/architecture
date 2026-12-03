import { useEffect, useMemo, useState } from 'react';
import { Upload } from 'lucide-react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import { InputField, SelectField, TextAreaField } from '../ui/Field';
import { financeDocsApi } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';

const today = () => new Date().toISOString().slice(0, 10);
const EMPTY = {
  doc_type: 'client_po', title: '', doc_number: '', doc_date: today(), project_id: '', site_id: '', vendor_id: '',
  amount: '', notes: '', advance_amount: '', advance_date: today(), advance_reference: '', advance_method: 'bank_transfer',
};

/**
 * Upload a finance document, or edit one. A Client Purchase Order also takes its value and the
 * advance the client paid - that advance is recorded as received in Client Payments.
 */
export default function DocumentUploadModal({ isOpen, onClose, onSaved, options, types, doc, preset }) {
  const [values, setValues] = useState(EMPTY);
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(false);
  const editing = Boolean(doc);

  useEffect(() => {
    if (!isOpen) return;
    setFile(null); setErrors({}); setFormError(null);
    setValues(doc ? {
      ...EMPTY, doc_type: doc.docType, title: doc.title || '', doc_number: doc.docNumber || '',
      doc_date: doc.docDate ? String(doc.docDate).slice(0, 10) : '', project_id: doc.projectId ? String(doc.projectId) : '',
      site_id: doc.siteId ? String(doc.siteId) : '', vendor_id: doc.vendorId ? String(doc.vendorId) : '',
      amount: doc.amount != null ? String(doc.amount) : '', notes: doc.notes || '',
    } : { ...EMPTY, ...(preset || {}) });
  }, [isOpen, doc, preset]);

  const { projects = [], sites = [], vendors = [] } = options || {};
  const siteOptions = useMemo(
    () => sites.filter((s) => !values.project_id || String(s.projectId) === values.project_id),
    [sites, values.project_id]
  );
  const set = (k) => (e) => {
    const v = e.target.value;
    setValues((cur) => ({ ...cur, [k]: v, ...(k === 'project_id' ? { site_id: '' } : {}) }));
    setErrors((cur) => ({ ...cur, [k]: undefined }));
  };
  const isPo = values.doc_type === 'client_po';
  const isVendorDoc = values.doc_type === 'vendor_po' || values.doc_type === 'vendor_bill';

  async function submit(e) {
    e?.preventDefault?.();
    const errs = {};
    if (!values.doc_type) errs.doc_type = 'Choose the document type.';
    if (isPo && !values.project_id) errs.project_id = 'Choose the project this purchase order is for.';
    if (isPo && !(Number(values.amount) > 0)) errs.amount = 'Enter the purchase order value.';
    if (!editing && !file && !values.title.trim() && !values.doc_number.trim()) errs.file = 'Attach the file, or at least give a title / number.';
    setErrors(errs);
    if (Object.keys(errs).length) return;

    const fd = new FormData();
    const fields = ['doc_type', 'title', 'doc_number', 'doc_date', 'project_id', 'site_id', 'vendor_id', 'amount', 'notes'];
    if (!editing && isPo) fields.push('advance_amount', 'advance_date', 'advance_reference', 'advance_method');
    for (const k of fields) fd.append(k, values[k] ?? '');
    if (file) fd.append('file', file);
    setSaving(true); setFormError(null);
    try {
      const saved = editing ? await financeDocsApi.updateDocument(doc.id, fd) : await financeDocsApi.createDocument(fd);
      onSaved(saved);
    } catch (caught) {
      const apiError = toApiError(caught);
      if (apiError.details) setErrors(apiError.details);
      setFormError(apiError);
    } finally {
      setSaving(false);
    }
  }

  if (!isOpen) return null;
  return (
    <Modal
      isOpen
      onClose={onClose}
      size="lg"
      title={editing ? 'Edit document' : isPo ? 'Upload client purchase order' : 'Upload document'}
      description={isPo ? 'The purchase order the client raised on the company, with its value and any advance paid.' : 'File it against a project / site so it shows in Documents.'}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={saving}><Upload className="h-4 w-4" aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}</Button>
        </>
      )}
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        {formError && <Alert tone="error">{formError.message}</Alert>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <SelectField label="Document type" required value={values.doc_type} onChange={set('doc_type')} error={errors.doc_type}
            options={(types || []).map((t) => ({ value: t.value, label: t.label }))} />
          <InputField label={isPo ? 'PO number' : 'Number'} value={values.doc_number} onChange={set('doc_number')} error={errors.doc_number}
            placeholder={isPo ? 'As on the client PO' : 'Invoice / bill / reference no.'} />
          <SelectField label="Project" required={isPo} value={values.project_id} onChange={set('project_id')} error={errors.project_id}
            placeholder="Select project" options={projects.map((p) => ({ value: String(p.id), label: `${p.code ? `${p.code} - ` : ''}${p.name}` }))} />
          <SelectField label="Site (optional)" value={values.site_id} onChange={set('site_id')} error={errors.site_id}
            placeholder="Whole project" options={siteOptions.map((s) => ({ value: String(s.id), label: s.name }))} />
          <InputField label="Date" type="date" value={values.doc_date} onChange={set('doc_date')} error={errors.doc_date} />
          <InputField label={isPo ? 'PO value (₹, incl. GST)' : 'Amount (₹)'} required={isPo} type="number" min="0" step="any"
            value={values.amount} onChange={set('amount')} error={errors.amount} />
          {isVendorDoc && (
            <SelectField label="Vendor" value={values.vendor_id} onChange={set('vendor_id')} error={errors.vendor_id}
              placeholder="Select vendor" options={vendors.map((v) => ({ value: String(v.id), label: v.name }))} />
          )}
          <InputField label="Title (optional)" value={values.title} onChange={set('title')} error={errors.title}
            placeholder="Short description" className={isVendorDoc ? '' : 'sm:col-span-2'} />
        </div>

        {isPo && !editing && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
            <p className="mb-3 text-xs font-semibold text-emerald-800">Advance paid by the client (optional)</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <InputField label="Advance (₹)" type="number" min="0" step="any" value={values.advance_amount}
                onChange={set('advance_amount')} error={errors.advance_amount} placeholder="0" />
              <InputField label="Received on" type="date" value={values.advance_date} onChange={set('advance_date')} />
              <InputField label="UTR / cheque ref" value={values.advance_reference} onChange={set('advance_reference')} />
            </div>
            <p className="mt-2 text-[11px] text-emerald-700">Recorded as received in Client Payments. Later payments: use “Record Receipt” there.</p>
          </div>
        )}

        <div>
          <label className="mb-1 block text-sm font-medium text-ink">{editing ? 'Replace file (optional)' : 'File'}</label>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx"
            onChange={(e) => { setFile(e.target.files?.[0] || null); setErrors((c) => ({ ...c, file: undefined })); }}
            className="block w-full text-sm text-ink file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-medium file:text-brand-700" />
          <p className={`mt-1 text-xs ${errors.file ? 'text-red-600' : 'text-ink-subtle'}`}>
            {errors.file || (editing && doc?.fileName ? `Current: ${doc.fileName}` : 'PDF, image, Word or Excel - up to 10 MB.')}
          </p>
        </div>
        <TextAreaField label="Notes" rows={2} value={values.notes} onChange={set('notes')} />
      </form>
    </Modal>
  );
}
