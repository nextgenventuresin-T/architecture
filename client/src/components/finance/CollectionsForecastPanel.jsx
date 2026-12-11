import { useCallback, useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Card } from '../ui/Card';
import Alert from '../ui/Alert';
import Skeleton from '../ui/Skeleton';
import { financeDocsApi } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';
import { fmtDocDate } from './docs/BillTemplate';
import BillPreviewModal from './docs/BillPreviewModal';
import { Metric } from './EmployeePayrollPanel';
import { inr, SegmentToggle, InvoiceTable, InvoicePaymentModal } from './ReceivablesPanel';

const dayName = (iso, today) => {
  if (iso === today) return 'Today';
  const d = new Date(`${iso}T00:00:00Z`);
  const t = new Date(`${today}T00:00:00Z`);
  if ((d - t) / 86400000 === 1) return 'Tomorrow';
  return d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
};

/**
 * COLLECTIONS FORECAST - money expected over the next few days, date by date: client, invoice,
 * invoice amount, due date and outstanding balance. Overdue invoices are listed first.
 */
export default function CollectionsForecastPanel({ scope, search, canManage = true }) {
  const [days, setDays] = useState(5);
  const [segment, setSegment] = useState('all');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [payFor, setPayFor] = useState(null);
  const [preview, setPreview] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    financeDocsApi.forecast({
      days, segment, search: search || undefined,
      clientId: scope.clientId || undefined, projectId: scope.projectId || undefined, siteId: scope.siteId || undefined,
    })
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError(toApiError(e).message))
      .finally(() => setLoading(false));
  }, [days, segment, search, scope.clientId, scope.projectId, scope.siteId]);
  useEffect(() => { load(); }, [load]);

  async function view(id) {
    try { setPreview(await financeDocsApi.bill(id)); } catch (e) { setError(toApiError(e).message); }
  }
  const s = data?.summary;
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-800"><CalendarClock className="h-4 w-4" aria-hidden="true" /> Collections Forecast - next {days} days</h2>
          <p className="text-xs text-slate-500">Invoices falling due date by date, with what is still outstanding on each. Overdue invoices are at the top.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentToggle value={segment} onChange={setSegment} />
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days ahead" className="h-9 rounded-md border border-slate-300 bg-white px-2 text-xs">
            {[4, 5, 7, 10, 14].map((n) => <option key={n} value={n}>Next {n} days</option>)}
          </select>
        </div>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {s && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Metric label="Expected in the period" value={inr(s.upcoming)} tone="text-emerald-700" />
          <Metric label="Overdue (already due)" value={inr(s.overdue)} tone={s.overdue > 0 ? 'text-red-700' : 'text-slate-900'} />
          <Metric label="Total to collect" value={inr(s.total)} />
          <Metric label="Invoices" value={s.invoices} />
        </div>
      )}
      {loading && !data ? <Skeleton className="h-48 w-full" /> : data && (
        <>
          {/* Day strip: one card per day. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {data.groups.map((g) => (
              <div key={g.date || 'overdue'} className={`rounded-lg border p-2.5 ${g.date === null ? (g.amount > 0 ? 'border-red-200 bg-red-50' : 'border-slate-200') : g.amount > 0 ? 'border-emerald-200 bg-emerald-50/60' : 'border-slate-200'}`}>
                <div className="text-[11px] font-semibold uppercase text-slate-500">{g.date === null ? 'Overdue' : dayName(g.date, data.today)}</div>
                <div className="text-xs text-slate-500">{g.date ? fmtDocDate(g.date) : 'before today'}</div>
                <div className={`mt-1 text-base font-bold ${g.date === null && g.amount > 0 ? 'text-red-700' : 'text-slate-900'}`}>{inr(g.amount)}</div>
                <div className="text-[11px] text-slate-500">{g.invoices.length} invoice(s)</div>
              </div>
            ))}
          </div>
          {data.groups.filter((g) => g.invoices.length).map((g) => (
            <div key={`list-${g.date || 'overdue'}`} className="overflow-hidden rounded-lg border border-slate-200">
              <div className={`flex justify-between px-3 py-2 text-xs font-semibold ${g.date === null ? 'bg-red-50 text-red-800' : 'bg-slate-50 text-slate-700'}`}>
                <span>{g.date === null ? 'Overdue' : `${dayName(g.date, data.today)} · ${fmtDocDate(g.date)}`}</span>
                <span>{inr(g.amount)} outstanding</span>
              </div>
              <InvoiceTable invoices={g.invoices} canManage={canManage} onPay={setPayFor} onView={view} empty="" compact />
            </div>
          ))}
          {!data.groups.some((g) => g.invoices.length) && (
            <p className="py-6 text-center text-sm text-slate-500">Nothing falls due in the next {days} days, and nothing is overdue.</p>
          )}
        </>
      )}
      {payFor && <InvoicePaymentModal billId={payFor.id} canManage={canManage} onClose={() => setPayFor(null)} onChanged={load} />}
      {preview && <BillPreviewModal bill={preview} canManage={canManage} onClose={() => setPreview(null)} />}
    </Card>
  );
}
