import { useCallback, useEffect, useState } from 'react';
import { Plus, Eye, Pencil, Trash2, FileText } from 'lucide-react';
import { Card } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Skeleton from '../ui/Skeleton';
import { financeDocsApi } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';
import BillEditorModal, { BILL_KINDS } from './docs/BillEditorModal';
import BillPreviewModal from './docs/BillPreviewModal';
import { fmtDocDate } from './docs/BillTemplate';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const TONE = { sales_invoice: 'bg-blue-100 text-blue-800', advance_bill: 'bg-emerald-100 text-emerald-800', vendor_po: 'bg-amber-100 text-amber-800' };

/**
 * INVOICES & POs - make a Sales Tax Invoice, Advance Invoice or Vendor Purchase Order in the
 * company's format; view, edit, download PDF, print, share by WhatsApp / e-mail.
 */
export default function BillsPanel({ scope, search, options, canManage = true }) {
  const [kind, setKind] = useState('all');
  const [rows, setRows] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [editor, setEditor] = useState(null); // { bill?, kind }
  const [preview, setPreview] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    financeDocsApi.bills({
      kind: kind === 'all' ? undefined : kind, search: search || undefined,
      clientId: scope.clientId || undefined, projectId: scope.projectId || undefined, siteId: scope.siteId || undefined,
    })
      .then(setRows)
      .catch((e) => setBanner({ tone: 'error', message: toApiError(e).message }))
      .finally(() => setLoading(false));
  }, [kind, search, scope.clientId, scope.projectId, scope.siteId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { financeDocsApi.companies().then(setCompanies).catch(() => {}); }, []);

  async function open(row) {
    try { setPreview(await financeDocsApi.bill(row.id)); } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }
  async function edit(row) {
    try { setPreview(null); setEditor({ bill: row.items ? row : await financeDocsApi.bill(row.id) }); } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }
  async function remove(row) {
    if (!window.confirm(`Delete ${row.kindLabel} ${row.billNumber}? Its share links stop working. This cannot be undone.`)) return;
    try {
      await financeDocsApi.deleteBill(row.id);
      setPreview(null);
      setBanner({ tone: 'success', message: `${row.kindLabel} ${row.billNumber} deleted.` });
      load();
    } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-800">Invoices &amp; Purchase Orders</h2>
          <p className="text-xs text-slate-500">Made in the company format with GST worked out. Each one is also filed under Documents.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs">
            <option value="all">All types</option>
            {BILL_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
          {canManage && BILL_KINDS.map((k) => (
            <Button key={k.value} size="sm" variant={k.value === 'sales_invoice' ? 'primary' : 'secondary'} onClick={() => setEditor({ kind: k.value })}>
              <Plus className="h-4 w-4" aria-hidden="true" /> {k.label}
            </Button>
          ))}
        </div>
      </div>
      {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
      {loading ? <Skeleton className="h-40 w-full" /> : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-slate-500">
          <FileText className="h-8 w-8" aria-hidden="true" />
          No invoices or purchase orders yet{scope.projectId || scope.clientId || search ? ' for this filter' : ''}.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="p-2">Date</th><th className="p-2">Due</th><th className="p-2">Number</th><th className="p-2">Type</th><th className="p-2">Party</th>
                <th className="p-2">Project / site</th><th className="p-2 text-right">Taxable</th><th className="p-2 text-right">GST</th>
                <th className="p-2 text-right">Total</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="p-2 whitespace-nowrap">{fmtDocDate(r.billDate)}</td>
                  <td className="p-2 whitespace-nowrap">{r.dueDate ? fmtDocDate(r.dueDate) : '-'}</td>
                  <td className="p-2 font-semibold"><button type="button" className="hover:underline" onClick={() => open(r)}>{r.billNumber}</button></td>
                  <td className="p-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${TONE[r.kind] || ''}`}>{r.kindLabel}</span></td>
                  <td className="p-2">{r.party?.name || r.partyName || '-'}{r.source === 'procurement' && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-slate-600">from procurement</span>}</td>
                  <td className="p-2">{[r.projectName, r.siteName].filter(Boolean).join(' · ') || '-'}</td>
                  <td className="p-2 text-right">{inr(r.taxableTotal)}</td>
                  <td className="p-2 text-right">{inr(r.taxTotal)}</td>
                  <td className="p-2 text-right font-semibold">{inr(r.grandTotal)}</td>
                  <td className="p-2">
                    <div className="flex justify-end gap-1">
                      <button type="button" title="View / download / share" aria-label="View" onClick={() => open(r)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Eye className="h-4 w-4" /></button>
                      {canManage && <button type="button" title="Edit" aria-label="Edit" onClick={() => edit(r)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>}
                      {canManage && <button type="button" title="Delete" aria-label="Delete" onClick={() => remove(r)} className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editor && (
        <BillEditorModal bill={editor.bill} kind={editor.kind} preset={scope} options={options} companies={companies}
          onClose={() => setEditor(null)}
          onSaved={(b) => { setEditor(null); setBanner({ tone: 'success', message: `${b.kindLabel} ${b.billNumber} saved.` }); setPreview(b); load(); }} />
      )}
      {preview && (
        <BillPreviewModal bill={preview} canManage={canManage} onClose={() => setPreview(null)} onEdit={edit} onDelete={remove} />
      )}
    </Card>
  );
}
