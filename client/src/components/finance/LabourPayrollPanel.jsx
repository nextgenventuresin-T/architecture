import { useCallback, useEffect, useState } from 'react';
import { ListChecks, IndianRupee, HandCoins, Settings2, Trash2, Search } from 'lucide-react';
import { Card } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Modal from '../ui/Modal';
import Skeleton from '../ui/Skeleton';
import { InputField, SelectField } from '../ui/Field';
import { payrollApi } from '../../api/payrollApi';
import { toApiError } from '../../api/axiosClient';
import { monthLabel } from './docs/PayslipTemplate';
import { fmtDocDate } from './docs/BillTemplate';
import { Metric, thisMonth } from './EmployeePayrollPanel';
import { todayIso } from '../../utils/format';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATUS = { PRESENT: ['Present', 'bg-emerald-100 text-emerald-800'], HALF_DAY: ['Half day', 'bg-amber-100 text-amber-800'], ABSENT: ['Absent', 'bg-rose-100 text-rose-800'], LEAVE: ['Leave', 'bg-slate-200 text-slate-700'] };

/**
 * DAILY WAGES WORKER FINANCE - company labour month bifurcation from attendance:
 * days worked, leave days, per-day rate (monthly salary ÷ days, or the daily rate), earned,
 * part payments made during the month and the balance to pay at month end.
 */
export default function LabourPayrollPanel({ canManage = true }) {
  const [month, setMonth] = useState(thisMonth());
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState(null);
  const [detail, setDetail] = useState(null); // worker row
  const [payFor, setPayFor] = useState(null); // { row, kind }
  const [rateFor, setRateFor] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    payrollApi.labour(month, search || undefined)
      .then(setData)
      .catch((e) => setBanner({ tone: 'error', message: toApiError(e).message }))
      .finally(() => setLoading(false));
  }, [month, search]);
  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);

  const s = data?.summary;
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-800">Daily Wages Worker Finance - Company Labour</h2>
          <p className="text-xs text-slate-500">From Labour Attendance: days worked (half day = ½), leave days unpaid. Per day = monthly salary ÷ days in month (or the daily rate). Pay part during the month; the balance is settled at month end.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-600">Month
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="ml-1 h-9 rounded-md border border-slate-300 px-2 text-xs" />
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search worker" aria-label="Search worker"
              className="h-9 w-44 rounded-md border border-slate-300 pl-8 pr-2 text-xs" />
          </div>
        </div>
      </div>
      {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
      {s && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <Metric label="Workers" value={s.workers} hint={`${monthLabel(month)} · ${data.daysInMonth} days`} />
          <Metric label="Earned" value={inr(s.earned)} />
          <Metric label="Paid during month" value={inr(s.partPaid)} tone="text-sky-700" />
          <Metric label="Month-end settled" value={inr(s.settled)} tone="text-emerald-700" />
          <Metric label="Balance to pay" value={inr(s.balance)} tone={s.balance > 0 ? 'text-rose-700' : 'text-slate-900'} />
        </div>
      )}
      {loading && !data ? <Skeleton className="h-48 w-full" /> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="p-2">Worker</th><th className="p-2">Pay basis</th><th className="p-2 text-right">Per day</th>
                <th className="p-2 text-center">Worked</th><th className="p-2 text-center">Leave / absent</th><th className="p-2 text-right">Earned</th>
                <th className="p-2 text-right">Paid</th><th className="p-2 text-right">Balance</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {(data?.rows || []).map((r) => (
                <tr key={r.workerId} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="p-2"><div className="font-semibold text-slate-900">{r.name}</div><div className="text-[11px] text-slate-500">{[r.code, r.skill].filter(Boolean).join(' · ')}</div></td>
                  <td className="p-2">{r.payBasis === 'monthly' ? `Monthly ${inr(r.monthlySalary)}` : `Daily ${inr(r.dailyRate)}`}</td>
                  <td className="p-2 text-right">{inr(r.perDay)}</td>
                  <td className="p-2 text-center font-semibold">{r.daysWorked}{r.halfDays ? <span className="font-normal text-slate-400"> ({r.halfDays} half)</span> : ''}</td>
                  <td className="p-2 text-center">{r.leaveDays}</td>
                  <td className="p-2 text-right">{inr(r.earned)}</td>
                  <td className="p-2 text-right text-sky-700">{inr(r.totalPaid)}</td>
                  <td className={`p-2 text-right font-semibold ${r.balance > 0 ? 'text-rose-700' : r.balance < 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {r.balance < 0 ? `Overpaid ${inr(-r.balance)}` : inr(r.balance)}
                  </td>
                  <td className="p-2">
                    <div className="flex justify-end gap-1 whitespace-nowrap">
                      <Button size="xs" variant="ghost" onClick={() => setDetail(r)}><ListChecks className="h-3.5 w-3.5" aria-hidden="true" /> Breakdown</Button>
                      {canManage && <Button size="xs" variant="ghost" onClick={() => setPayFor({ row: r, kind: 'part' })}><IndianRupee className="h-3.5 w-3.5" aria-hidden="true" /> Pay</Button>}
                      {canManage && r.balance > 0 && <Button size="xs" variant="ghost" onClick={() => setPayFor({ row: r, kind: 'settlement' })}><HandCoins className="h-3.5 w-3.5" aria-hidden="true" /> Settle</Button>}
                      {canManage && <button type="button" aria-label="Pay rate" title="Monthly salary / daily rate" onClick={() => setRateFor(r)} className="rounded p-1 text-slate-400 hover:bg-slate-100"><Settings2 className="h-3.5 w-3.5" /></button>}
                    </div>
                  </td>
                </tr>
              ))}
              {data && data.rows.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-slate-500">No company labour found for {monthLabel(month)}. Add workers in the Company Labour directory and mark attendance.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {detail && <LabourDetailModal worker={detail} month={month} canManage={canManage} onClose={() => setDetail(null)} onChanged={load}
        onPay={(kind) => setPayFor({ row: detail, kind })} />}
      {payFor && <PaymentModal row={payFor.row} kind={payFor.kind} month={month} onClose={() => setPayFor(null)}
        onSaved={() => { setPayFor(null); setBanner({ tone: 'success', message: `Payment recorded for ${payFor.row.name}.` }); load(); if (detail) setDetail({ ...detail }); }} />}
      {rateFor && <RateModal row={rateFor} daysInMonth={data?.daysInMonth || 30} onClose={() => setRateFor(null)}
        onSaved={() => { setRateFor(null); setBanner({ tone: 'success', message: `${rateFor.name}'s pay updated.` }); load(); }} />}
    </Card>
  );
}

function LabourDetailModal({ worker, month, canManage, onClose, onChanged, onPay }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    payrollApi.labourDetail(worker.workerId, month).then(setD).catch((e) => setError(toApiError(e).message));
  }, [worker.workerId, month]);
  useEffect(() => { load(); }, [load, worker]);
  const s = d?.summary || worker;
  async function removePayment(p) {
    if (!window.confirm(`Delete the ${inr(p.amount)} payment of ${fmtDocDate(p.payDate)}?`)) return;
    try { setD(await payrollApi.deleteLabourPayment(p.id)); onChanged(); } catch (e) { setError(toApiError(e).message); }
  }
  return (
    <Modal isOpen onClose={onClose} size="xl" title={`${worker.name} - ${monthLabel(month)}`} description="Month bifurcation from attendance and payments"
      footer={canManage ? (
        <>
          <Button variant="secondary" onClick={() => onPay('part')}><IndianRupee className="h-4 w-4" aria-hidden="true" /> Add part payment</Button>
          {s.balance > 0 && <Button onClick={() => onPay('settlement')}><HandCoins className="h-4 w-4" aria-hidden="true" /> Settle {inr(s.balance)}</Button>}
        </>
      ) : null}>
      {error && <Alert tone="error" className="mb-3">{error}</Alert>}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-700">
        Worked <b>{s.daysWorked}</b> of {s.daysInMonth} days{s.halfDays ? ` (${s.halfDays} half days)` : ''}{s.leaveDays ? `, ${s.leaveDays} on leave / absent (unpaid)` : ''}.<br />
        Per day <b>{inr(s.perDay)}</b>{s.payBasis === 'monthly' ? ` (${inr(s.monthlySalary)} ÷ ${s.daysInMonth})` : ' (daily rate)'} → earned <b>{inr(s.earned)}</b>.<br />
        Paid during the month <b>{inr(s.partPaid)}</b>{s.settled ? `, month-end settlement ${inr(s.settled)}` : ''}.<br />
        {s.balance >= 0 ? <>To pay at month end: <b className="text-rose-700">{inr(s.balance)}</b></> : <>Overpaid by <b className="text-amber-700">{inr(-s.balance)}</b></>}
      </div>
      {!d ? <Skeleton className="mt-3 h-40 w-full" /> : (
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1 text-sm font-semibold text-ink">Payments</p>
            {d.payments.length === 0 ? <p className="text-xs text-slate-500">No payments this month.</p> : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                {d.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 p-2">
                    <div>
                      <div className="font-semibold">{inr(p.amount)} <span className={`ml-1 rounded px-1 py-0.5 text-[10px] ${p.kind === 'settlement' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'}`}>{p.kind === 'settlement' ? 'Month-end' : 'Part'}</span></div>
                      <div className="text-slate-500">{[fmtDocDate(p.payDate), p.mode, p.reference, p.notes, p.createdByName && `by ${p.createdByName}`].filter(Boolean).join(' · ')}</div>
                    </div>
                    {canManage && <button type="button" aria-label="Delete payment" onClick={() => removePayment(p)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="mb-1 text-sm font-semibold text-ink">Day-wise attendance</p>
            {d.days.length === 0 ? <p className="text-xs text-slate-500">No attendance marked this month.</p> : (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
                <table className="w-full text-xs">
                  <tbody>
                    {d.days.map((x, i) => (
                      <tr key={i} className="border-t border-slate-100 first:border-0">
                        <td className="p-1.5">{fmtDocDate(x.date)}</td>
                        <td className="p-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] ${STATUS[x.status]?.[1] || ''}`}>{STATUS[x.status]?.[0] || x.status}</span></td>
                        <td className="p-1.5 text-slate-500">{x.site || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function PaymentModal({ row, kind, month, onClose, onSaved }) {
  const [v, setV] = useState({ amount: kind === 'settlement' ? Math.max(0, row.balance) : '', pay_date: todayIso(), mode: 'cash', reference: '', notes: '', kind });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  async function save() {
    setSaving(true); setError(null);
    try { await payrollApi.addLabourPayment(row.workerId, { ...v, month }); onSaved(); } catch (e) {
      const err = toApiError(e); if (err.details) setErrors(err.details); setError(err.message);
    } finally { setSaving(false); }
  }
  return (
    <Modal isOpen onClose={onClose} title={`${v.kind === 'settlement' ? 'Month-end settlement' : 'Part payment'} - ${row.name}`}
      description={`${monthLabel(month)} · earned ${inr(row.earned)} · paid ${inr(row.totalPaid)} · balance ${inr(row.balance)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} isLoading={saving}>Record payment</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <Alert tone="error" className="sm:col-span-2">{error}</Alert>}
        <InputField label="Amount (₹)" type="number" min="0" required value={v.amount} onChange={set('amount')} error={errors.amount} />
        <InputField label="Paid on" type="date" value={v.pay_date} onChange={set('pay_date')} />
        <SelectField label="Type" value={v.kind} onChange={set('kind')} options={[{ value: 'part', label: 'Part payment (during month)' }, { value: 'settlement', label: 'Month-end settlement' }]} />
        <SelectField label="Mode" value={v.mode} onChange={set('mode')} options={['cash', 'upi', 'bank', 'cheque'].map((m) => ({ value: m, label: m.toUpperCase() }))} />
        <InputField label="Reference (UTR / cheque no.)" value={v.reference} onChange={set('reference')} />
        <InputField label="Notes" value={v.notes} onChange={set('notes')} />
      </div>
    </Modal>
  );
}

function RateModal({ row, daysInMonth, onClose, onSaved }) {
  const [monthly, setMonthly] = useState(row.monthlySalary || '');
  const [daily, setDaily] = useState(row.dailyRate || '');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true); setError(null);
    try { await payrollApi.setLabourPay(row.workerId, { monthly_salary: monthly, daily_rate: daily }); onSaved(); } catch (e) { setError(toApiError(e).message); } finally { setSaving(false); }
  }
  return (
    <Modal isOpen onClose={onClose} title={`Pay - ${row.name}`}
      description="Salary based: per day = monthly salary ÷ days in the month. Leave the monthly salary blank to pay the daily rate."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} isLoading={saving}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {error && <Alert tone="error" className="sm:col-span-2">{error}</Alert>}
        <InputField label="Monthly salary (₹)" type="number" min="0" value={monthly} onChange={(e) => setMonthly(e.target.value)}
          hint={Number(monthly) > 0 ? `${inr(Number(monthly) / daysInMonth)} per day this month` : 'Blank = paid by the day'} />
        <InputField label="Daily rate (₹)" type="number" min="0" value={daily} onChange={(e) => setDaily(e.target.value)} />
      </div>
    </Modal>
  );
}
