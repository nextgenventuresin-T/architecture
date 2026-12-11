import { useCallback, useEffect, useState } from 'react';
import { IndianRupee, History, Trash2, Eye } from 'lucide-react';
import { Card } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Modal from '../ui/Modal';
import Skeleton from '../ui/Skeleton';
import { InputField, SelectField } from '../ui/Field';
import { financeDocsApi } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';
import { todayIso } from '../../utils/format';
import DueBadge from './DueBadge';
import { fmtDocDate } from './docs/BillTemplate';
import BillPreviewModal from './docs/BillPreviewModal';
import { Metric } from './EmployeePayrollPanel';

export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS = { paid: ['Paid', 'bg-emerald-100 text-emerald-800'], partial: ['Partly paid', 'bg-sky-100 text-sky-800'], pending: ['Pending', 'bg-amber-100 text-amber-800'] };
export const SEGMENTS = [['trading', 'Trading clients'], ['project', 'Project clients'], ['all', 'All clients']];

export function SegmentToggle({ value, onChange }) {
  return (
    <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
      {SEGMENTS.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          className={`rounded-md px-3 py-1.5 text-xs font-medium ${value === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>{l}</button>
      ))}
    </div>
  );
}

/**
 * TRADING CLIENT RECEIVABLES - what trading clients (or project clients) owe on each invoice:
 * total, received (part payments), outstanding, due date and status. Record a payment against
 * an invoice; its history can be seen and corrected.
 */
export default function ReceivablesPanel({ scope, search, canManage = true }) {
  const [segment, setSegment] = useState('trading');
  const [status, setStatus] = useState('open');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [payFor, setPayFor] = useState(null);
  const [preview, setPreview] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    financeDocsApi.receivables({
      segment, status: status === 'all' ? undefined : status, search: search || undefined,
      clientId: scope.clientId || undefined, projectId: scope.projectId || undefined, siteId: scope.siteId || undefined,
    })
      .then(setData)
      .catch((e) => setBanner({ tone: 'error', message: toApiError(e).message }))
      .finally(() => setLoading(false));
  }, [segment, status, search, scope.clientId, scope.projectId, scope.siteId]);
  useEffect(() => { load(); }, [load]);

  async function view(id) {
    try { setPreview(await financeDocsApi.bill(id)); } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }
  const s = data?.summary;
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-800">{segment === 'trading' ? 'Trading Client Receivables' : segment === 'project' ? 'Project Client Receivables' : 'Receivables - all clients'}</h2>
          <p className="text-xs text-slate-500">Outstanding on each invoice = invoice total - payments received against it. Record part or full payments with <b>Payment</b>.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentToggle value={segment} onChange={setSegment} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs">
            <option value="open">Outstanding only</option>
            <option value="overdue">Overdue</option>
            <option value="partial">Partly paid</option>
            <option value="pending">Not paid</option>
            <option value="paid">Paid (completed)</option>
            <option value="all">All invoices</option>
          </select>
        </div>
      </div>
      {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
      {s && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <Metric label="Invoiced" value={inr(s.total)} hint={`${s.invoices} invoice(s)`} />
          <Metric label="Received" value={inr(s.received)} tone="text-emerald-700" hint={`${s.paidCount} paid · ${s.partialCount} partly`} />
          <Metric label="Outstanding" value={inr(s.outstanding)} tone="text-amber-700" hint={`${s.pendingCount} not paid yet`} />
          <Metric label="Overdue" value={inr(s.overdue)} tone={s.overdue > 0 ? 'text-red-700' : 'text-slate-900'} />
          <Metric label="Clients" value={data.clients.length} />
        </div>
      )}
      {loading && !data ? <Skeleton className="h-48 w-full" /> : (
        <>
          {data.clients.length > 1 && (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-full text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr><th className="p-2">Client</th><th className="p-2 text-center">Invoices</th><th className="p-2 text-right">Invoiced</th><th className="p-2 text-right">Received</th><th className="p-2 text-right">Outstanding</th><th className="p-2 text-right">Overdue</th><th className="p-2">Next due</th></tr>
                </thead>
                <tbody>
                  {data.clients.map((c) => (
                    <tr key={c.clientId || c.clientName} className="border-t border-slate-100">
                      <td className="p-2 font-semibold text-slate-900">{c.clientName}{c.clientPhone ? <span className="ml-1 font-normal text-slate-400">{c.clientPhone}</span> : null}</td>
                      <td className="p-2 text-center">{c.invoices}</td>
                      <td className="p-2 text-right">{inr(c.total)}</td>
                      <td className="p-2 text-right text-emerald-700">{inr(c.received)}</td>
                      <td className="p-2 text-right font-semibold text-amber-700">{inr(c.outstanding)}</td>
                      <td className={`p-2 text-right ${c.overdue > 0 ? 'font-semibold text-red-700' : 'text-slate-400'}`}>{c.overdue > 0 ? inr(c.overdue) : '-'}</td>
                      <td className="p-2">{c.nextDue ? fmtDocDate(c.nextDue) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <InvoiceTable invoices={data.invoices} canManage={canManage} onPay={setPayFor} onView={view}
            empty={`No ${status === 'paid' ? 'paid' : status === 'all' ? '' : 'outstanding'} invoices for ${segment === 'trading' ? 'trading clients' : segment === 'project' ? 'project clients' : 'any client'}${scope.clientId || scope.projectId || search ? ' with this filter' : ''}.`} />
        </>
      )}
      {payFor && <InvoicePaymentModal billId={payFor.id} canManage={canManage} onClose={() => setPayFor(null)} onChanged={load} />}
      {preview && <BillPreviewModal bill={preview} canManage={canManage} onClose={() => setPreview(null)} />}
    </Card>
  );
}

export function InvoiceTable({ invoices, canManage, onPay, onView, empty, compact = false }) {
  if (!invoices.length) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-xs">
        <thead className="bg-slate-50 text-left text-slate-600">
          <tr>
            <th className="p-2">Invoice</th><th className="p-2">Client</th>{!compact && <th className="p-2">Project / site</th>}
            <th className="p-2">Date</th><th className="p-2">Due</th><th className="p-2 text-right">Amount</th><th className="p-2 text-right">Received</th>
            <th className="p-2 text-right">Outstanding</th><th className="p-2">Status</th><th className="p-2" />
          </tr>
        </thead>
        <tbody>
          {invoices.map((i) => (
            <tr key={i.id} className="border-t border-slate-100 hover:bg-slate-50">
              <td className="p-2 font-semibold"><button type="button" className="hover:underline" onClick={() => onView(i.id)}>{i.billNumber}</button>
                {i.source === 'procurement' && <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-normal text-slate-600">procurement</span>}</td>
              <td className="p-2">{i.clientName}{i.isTrading && <span className="ml-1 rounded bg-violet-100 px-1 text-[10px] text-violet-800">trading</span>}</td>
              {!compact && <td className="p-2">{[i.projectName, i.siteName].filter(Boolean).join(' › ') || '-'}</td>}
              <td className="p-2 whitespace-nowrap">{fmtDocDate(i.billDate)}</td>
              <td className="p-2"><DueBadge dueDate={i.dueDate} daysToDue={i.daysToDue} state={i.dueState} compact /></td>
              <td className="p-2 text-right">{inr(i.total)}</td>
              <td className="p-2 text-right text-emerald-700">{inr(i.received)}</td>
              <td className="p-2 text-right font-semibold text-amber-700">{inr(i.outstanding)}</td>
              <td className="p-2"><span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${STATUS[i.status][1]}`}>{STATUS[i.status][0]}</span></td>
              <td className="p-2">
                <div className="flex justify-end gap-1 whitespace-nowrap">
                  <button type="button" title="View / download / share" aria-label="View invoice" onClick={() => onView(i.id)} className="rounded p-1.5 text-slate-500 hover:bg-slate-100"><Eye className="h-4 w-4" /></button>
                  <Button size="xs" variant="ghost" onClick={() => onPay(i)}>
                    {canManage && i.outstanding > 0 ? <><IndianRupee className="h-3.5 w-3.5" aria-hidden="true" /> Payment</> : <><History className="h-3.5 w-3.5" aria-hidden="true" /> History</>}
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Payments received against one invoice: history + record a new (part / full) payment. */
export function InvoicePaymentModal({ billId, canManage, onClose, onChanged }) {
  const [d, setD] = useState(null);
  const [v, setV] = useState({ amount: '', payment_date: todayIso(), method: 'bank_transfer', reference: '', notes: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    financeDocsApi.invoicePayments(billId).then((x) => { setD(x); setV((p) => ({ ...p, amount: x.invoice.outstanding || '' })); })
      .catch((e) => setError(toApiError(e).message));
  }, [billId]);
  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  async function save() {
    setSaving(true); setError(null);
    try {
      const x = await financeDocsApi.recordInvoicePayment(billId, v);
      setD(x); setV((p) => ({ ...p, amount: x.invoice.outstanding || '', reference: '', notes: '' })); onChanged?.();
    } catch (e) { const err = toApiError(e); if (err.details) setErrors(err.details); setError(err.message); } finally { setSaving(false); }
  }
  async function remove(p) {
    if (!window.confirm(`Delete the ${inr(p.amount)} payment of ${fmtDocDate(p.paymentDate)}?`)) return;
    try { setD(await financeDocsApi.deleteInvoicePayment(p.id)); onChanged?.(); } catch (e) { setError(toApiError(e).message); }
  }
  const inv = d?.invoice;
  return (
    <Modal isOpen onClose={onClose} size="lg" title={inv ? `Invoice ${inv.billNumber} - ${inv.clientName}` : 'Invoice payments'}
      description={inv ? `Amount ${inr(inv.total)} · received ${inr(inv.received)} · outstanding ${inr(inv.outstanding)} · due ${fmtDocDate(inv.dueDate)}` : ''}
      footer={canManage && inv && inv.outstanding > 0 ? (
        <><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={save} isLoading={saving}>Record payment</Button></>
      ) : <Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error && <Alert tone="error" className="mb-3">{error}</Alert>}
      {!d ? <Skeleton className="h-32 w-full" /> : (
        <div className="space-y-4">
          {canManage && inv.outstanding > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <InputField label="Amount received (₹)" type="number" min="0" required value={v.amount} onChange={set('amount')} error={errors.amount}
                hint="Enter less than the outstanding for a part payment." />
              <InputField label="Received on" type="date" value={v.payment_date} onChange={set('payment_date')} />
              <SelectField label="Mode" value={v.method} onChange={set('method')}
                options={[['bank_transfer', 'Bank transfer / NEFT'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash']].map(([value, label]) => ({ value, label }))} />
              <InputField label="Reference (UTR / cheque no.)" value={v.reference} onChange={set('reference')} />
              <InputField label="Notes" value={v.notes} onChange={set('notes')} className="sm:col-span-2" />
            </div>
          )}
          {inv.outstanding <= 0 && <Alert tone="success">This invoice is fully paid.</Alert>}
          <div>
            <p className="mb-1 text-sm font-semibold text-ink">Payments received</p>
            {d.payments.length === 0 ? <p className="text-xs text-slate-500">No payment yet.</p> : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                {d.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 p-2">
                    <div>
                      <div className="font-semibold">{inr(p.amount)}</div>
                      <div className="text-slate-500">{[fmtDocDate(p.paymentDate), p.method?.replace('_', ' '), p.reference, p.notes, p.createdByName && `by ${p.createdByName}`].filter(Boolean).join(' · ')}</div>
                    </div>
                    {canManage && <button type="button" aria-label="Delete payment" onClick={() => remove(p)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
