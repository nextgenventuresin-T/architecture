import { useCallback, useEffect, useMemo, useState } from 'react';
import { Upload, Eye, Download, Pencil, Trash2, FileText } from 'lucide-react';
import { Card } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Skeleton from '../ui/Skeleton';
import { financeDocsApi, saveBlob } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';
import DocumentUploadModal from './DocumentUploadModal';
import DocumentViewerModal from './DocumentViewerModal';
import BillEditorModal from './docs/BillEditorModal';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;
const TYPE_TONE = {
  client_po: 'bg-violet-100 text-violet-800', advance_bill: 'bg-emerald-100 text-emerald-800',
  sales_invoice: 'bg-blue-100 text-blue-800', vendor_po: 'bg-amber-100 text-amber-800',
  vendor_bill: 'bg-orange-100 text-orange-800', other: 'bg-slate-100 text-slate-700',
};

/**
 * DOCUMENTS - every finance document project-wise (client POs, advance bills, invoices, vendor
 * POs / bills, others). Filtered by the Finance filter bar; view one by one, download, edit.
 */
export default function FinanceDocumentsPanel({ scope, search, options, canManage = true }) {
  const [type, setType] = useState('all');
  const [data, setData] = useState({ rows: [], types: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [banner, setBanner] = useState(null);
  const [upload, setUpload] = useState({ open: false, doc: null, preset: null });
  const [viewIndex, setViewIndex] = useState(null);
  const [billEdit, setBillEdit] = useState(null); // { bill, companies }

  const load = useCallback(() => {
    setLoading(true);
    financeDocsApi.documents({
      type: type === 'all' ? undefined : type, search: search || undefined,
      clientId: scope.clientId || undefined, projectId: scope.projectId || undefined, siteId: scope.siteId || undefined,
    })
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError(toApiError(e)))
      .finally(() => setLoading(false));
  }, [type, search, scope.clientId, scope.projectId, scope.siteId]);
  useEffect(() => { load(); }, [load]);

  // Grouped project-wise, newest first inside each project.
  const groups = useMemo(() => {
    const map = new Map();
    for (const d of data.rows) {
      const k = d.projectId || 0;
      if (!map.has(k)) map.set(k, { key: k, title: d.projectName ? `${d.projectName}${d.clientName ? ` · ${d.clientName}` : ''}` : 'Not linked to a project', docs: [] });
      map.get(k).docs.push(d);
    }
    return [...map.values()];
  }, [data.rows]);
  const flat = useMemo(() => groups.flatMap((g) => g.docs), [groups]);

  async function remove(d) {
    if (!window.confirm(`Delete ${d.docTypeLabel} ${d.docNumber || d.title || ''}? This cannot be undone.`)) return;
    try {
      await financeDocsApi.deleteDocument(d.id);
      setBanner({ tone: 'success', message: 'Document deleted.' });
      load();
    } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }
  async function editBill(d) {
    try {
      const [bill, companies] = await Promise.all([financeDocsApi.bill(d.billId), financeDocsApi.companies()]);
      setBillEdit({ bill, companies });
    } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }
  async function download(d) {
    try { saveBlob(await financeDocsApi.documentFile(d.id), d.fileName); } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-800">Documents</h2>
          <p className="text-xs text-slate-500">All finance documents project-wise - client POs, advance bills, invoices, vendor POs and bills. Click one to view; step through them one by one.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Document type"
            className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs">
            <option value="all">All types</option>
            {data.types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          {canManage && (
            <Button size="sm" onClick={() => setUpload({ open: true, doc: null, preset: { doc_type: type === 'all' ? 'client_po' : type, project_id: scope.projectId || '', site_id: scope.siteId || '' } })}>
              <Upload className="h-4 w-4" aria-hidden="true" /> Upload document
            </Button>
          )}
        </div>
      </div>

      {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
      {error && <Alert tone="error">{error.message}</Alert>}

      {loading ? (
        <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
      ) : flat.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 py-12 text-center text-sm text-slate-500">
          <FileText className="mx-auto mb-2 h-8 w-8 text-slate-400" aria-hidden="true" />
          No documents{scope.projectId || scope.clientId || search || type !== 'all' ? ' match these filters' : ' yet'}.
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.key} className="overflow-hidden rounded-lg border border-slate-200">
              <div className="bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">{g.title} <span className="font-normal text-slate-400">({g.docs.length})</span></div>
              <ul className="divide-y divide-slate-100">
                {g.docs.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                    <button type="button" onClick={() => setViewIndex(flat.indexOf(d))} className="min-w-0 flex-1 text-left">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${TYPE_TONE[d.docType] || TYPE_TONE.other}`}>{d.docTypeLabel}</span>
                        <span className="text-sm font-semibold text-slate-900">{d.docNumber || d.title || d.fileName || `#${d.id}`}</span>
                        {d.amount != null && <span className="font-mono text-xs font-semibold text-slate-700">{inr(d.amount)}</span>}
                        {d.docType === 'client_po' && d.advancePaid > 0 && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">Advance {inr(d.advancePaid)}</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {[d.docDate ? String(d.docDate).slice(0, 10) : null, d.siteName, d.vendorName, d.title && d.docNumber ? d.title : null,
                          d.billId ? 'made in ERP' : d.fileName || 'no file', d.createdByName ? `by ${d.createdByName}` : null].filter(Boolean).join(' · ')}
                      </p>
                    </button>
                    <div className="flex items-center gap-1">
                      <IconBtn label="View" onClick={() => setViewIndex(flat.indexOf(d))}><Eye className="h-4 w-4" /></IconBtn>
                      {d.hasFile && <IconBtn label="Download" onClick={() => download(d)}><Download className="h-4 w-4" /></IconBtn>}
                      {canManage && <IconBtn label="Edit" onClick={() => (d.billId ? editBill(d) : setUpload({ open: true, doc: d, preset: null }))}><Pencil className="h-4 w-4" /></IconBtn>}
                      {canManage && <IconBtn label="Delete" onClick={() => remove(d)} danger><Trash2 className="h-4 w-4" /></IconBtn>}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <DocumentUploadModal
        isOpen={upload.open}
        doc={upload.doc}
        preset={upload.preset}
        options={options}
        types={data.types}
        onClose={() => setUpload({ open: false, doc: null, preset: null })}
        onSaved={() => { setUpload({ open: false, doc: null, preset: null }); setBanner({ tone: 'success', message: 'Document saved.' }); load(); }}
      />
      {billEdit && (
        <BillEditorModal bill={billEdit.bill} options={options} companies={billEdit.companies} onClose={() => setBillEdit(null)}
          onSaved={(b) => { setBillEdit(null); setBanner({ tone: 'success', message: `${b.kindLabel} ${b.billNumber} saved.` }); load(); }} />
      )}
      <DocumentViewerModal docs={flat} index={viewIndex} onIndex={setViewIndex} onClose={() => setViewIndex(null)} />
    </Card>
  );
}

function IconBtn({ label, onClick, danger, children }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label}
      className={`rounded-md p-1.5 ${danger ? 'text-red-600 hover:bg-red-50' : 'text-slate-600 hover:bg-slate-100'}`}>
      {children}
    </button>
  );
}
