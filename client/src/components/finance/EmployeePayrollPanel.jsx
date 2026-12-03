import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Pencil, Trash2, Wallet, RefreshCw, FilePlus2, CheckCircle2, Undo2, Search } from 'lucide-react';
import { Card } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Modal from '../ui/Modal';
import Skeleton from '../ui/Skeleton';
import { InputField, TextAreaField } from '../ui/Field';
import { payrollApi } from '../../api/payrollApi';
import { toApiError } from '../../api/axiosClient';
import PayslipTemplate, { monthLabel } from './docs/PayslipTemplate';
import DocumentActions from './docs/DocumentActions';
import { todayIso } from '../../utils/format';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const thisMonth = () => todayIso().slice(0, 7);
export const prevMonth = () => {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export function Metric({ label, value, tone = 'text-slate-900', hint }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-lg font-bold ${tone}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

/**
 * COMPANY EMPLOYEE FINANCE - salary structure per employee (from the employee directory) and
 * the monthly payslip: per day = monthly salary / days in month; absent days and unpaid leave
 * (LOP) are deducted; EPF / ESIC / PT / TDS / salary advance are taken off for the net pay.
 */
export default function EmployeePayrollPanel({ canManage = true }) {
  const [month, setMonth] = useState(prevMonth());
  const [search, setSearch] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const [salaryFor, setSalaryFor] = useState(null);
  const [editSlip, setEditSlip] = useState(null);
  const [viewSlip, setViewSlip] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    payrollApi.month(month, search || undefined)
      .then(setData)
      .catch((e) => setBanner({ tone: 'error', message: toApiError(e).message }))
      .finally(() => setLoading(false));
  }, [month, search]);
  useEffect(() => { const t = setTimeout(load, search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);

  const act = async (fn, okMsg) => {
    setBusy(true); setBanner(null);
    try { const r = await fn(); if (okMsg) setBanner({ tone: 'success', message: typeof okMsg === 'function' ? okMsg(r) : okMsg }); load(); return r; } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); return null; } finally { setBusy(false); }
  };
  const generate = (overwrite, ids) => act(() => payrollApi.generate({ month, overwrite, employee_ids: ids }),
    (r) => `${r.created} payslip${r.created === 1 ? '' : 's'} ${overwrite ? 'recalculated' : 'made'} for ${monthLabel(month)}.${r.skipped ? ` ${r.skipped} skipped (no salary set${overwrite ? ', or already paid' : ', or already made'}).` : ''}`);
  const open = async (id) => { try { setViewSlip(await payrollApi.payslip(id)); } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); } };

  const s = data?.summary;
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-800">Company Employee Finance - Payslips</h2>
          <p className="text-xs text-slate-500">Per day = monthly salary ÷ days in the month. Absent days and unpaid leave (LOP, from HR attendance) are deducted. Set each employee&apos;s salary with <b>Salary</b>.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-slate-600">Month
            <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="ml-1 h-9 rounded-md border border-slate-300 px-2 text-xs" />
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employee" aria-label="Search employee"
              className="h-9 w-44 rounded-md border border-slate-300 pl-8 pr-2 text-xs" />
          </div>
          {canManage && (
            <>
              <Button size="sm" disabled={busy} onClick={() => generate(false)}><FilePlus2 className="h-4 w-4" aria-hidden="true" /> Make payslips</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => window.confirm(`Recalculate every unpaid payslip for ${monthLabel(month)} from the current salary and attendance? Manual changes to those payslips are replaced (salary advance is kept).`) && generate(true)}>
                <RefreshCw className="h-4 w-4" aria-hidden="true" /> Recalculate unpaid
              </Button>
            </>
          )}
        </div>
      </div>
      {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
      {s && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          <Metric label="Payslips" value={`${s.payslips} / ${s.employees}`} hint={`${monthLabel(month)} · ${data.daysInMonth} days`} />
          <Metric label="Gross earnings" value={inr(s.gross)} />
          <Metric label="Deductions" value={inr(s.deductions)} tone="text-rose-700" />
          <Metric label="Net pay" value={inr(s.net)} tone="text-emerald-700" />
          <Metric label="Paid / to pay" value={inr(s.paid)} hint={`${inr(s.net - s.paid)} still to pay`} />
        </div>
      )}
      {loading && !data ? <Skeleton className="h-48 w-full" /> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="p-2">Employee</th><th className="p-2 text-right">Monthly salary</th><th className="p-2 text-right">Per day</th>
                <th className="p-2 text-center">Paid days / LOP</th><th className="p-2 text-right">Earnings</th><th className="p-2 text-right">Deductions</th>
                <th className="p-2 text-right">Net pay</th><th className="p-2">Status</th><th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {(data?.rows || []).map((r) => {
                const p = r.payslip;
                return (
                  <tr key={r.employeeId} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="p-2"><div className="font-semibold text-slate-900">{r.name}</div><div className="text-[11px] text-slate-500">{[r.employeeCode, r.designation].filter(Boolean).join(' · ')}</div></td>
                    <td className="p-2 text-right">{r.gross > 0 ? inr(r.gross) : <span className="text-amber-700">Not set</span>}</td>
                    <td className="p-2 text-right">{r.gross > 0 ? inr(r.gross / data.daysInMonth) : '-'}</td>
                    <td className="p-2 text-center">{p ? `${p.paidDays} / ${p.lopDays}` : '-'}</td>
                    <td className="p-2 text-right">{p ? inr(p.totalEarnings) : '-'}</td>
                    <td className="p-2 text-right text-rose-700">{p ? inr(p.totalDeductions) : '-'}</td>
                    <td className="p-2 text-right font-semibold">{p ? inr(p.netPay) : '-'}</td>
                    <td className="p-2">{p ? (
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${p.status === 'paid' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{p.status === 'paid' ? 'Paid' : 'Draft'}</span>
                    ) : <span className="text-slate-400">No payslip</span>}</td>
                    <td className="p-2">
                      <div className="flex justify-end gap-1 whitespace-nowrap">
                        {canManage && <Button size="xs" variant="ghost" onClick={() => setSalaryFor(r)}><Wallet className="h-3.5 w-3.5" aria-hidden="true" /> Salary</Button>}
                        {p && <Button size="xs" variant="ghost" onClick={() => open(p.id)}><Eye className="h-3.5 w-3.5" aria-hidden="true" /> Payslip</Button>}
                        {canManage && !p && r.gross > 0 && <Button size="xs" variant="ghost" disabled={busy} onClick={() => generate(false, [r.employeeId])}><FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" /> Make</Button>}
                        {canManage && p && p.status !== 'paid' && <Button size="xs" variant="ghost" onClick={() => setEditSlip(p)}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit</Button>}
                        {canManage && p && p.status !== 'paid' && <Button size="xs" variant="ghost" disabled={busy} onClick={() => act(() => payrollApi.markPaid(p.id), `${r.name}'s payslip marked paid.`)}><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Paid</Button>}
                        {canManage && p && p.status === 'paid' && <Button size="xs" variant="ghost" disabled={busy} onClick={() => act(() => payrollApi.updatePayslip(p.id, { status: 'draft' }), 'Marked unpaid - you can edit it now.')}><Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Unpaid</Button>}
                        {canManage && p && p.status !== 'paid' && (
                          <button type="button" aria-label="Delete payslip" title="Delete payslip" className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            onClick={() => window.confirm(`Delete ${r.name}'s payslip for ${monthLabel(month)}?`) && act(() => payrollApi.deletePayslip(p.id), 'Payslip deleted.')}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {data && data.rows.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-slate-500">No employees found. Add them in the Employee directory.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {salaryFor && <SalaryModal employee={salaryFor} daysInMonth={data?.daysInMonth || 30} onClose={() => setSalaryFor(null)}
        onSaved={(x) => { setSalaryFor(null); setBanner({ tone: 'success', message: `${x.name}'s salary saved. Use Make / Recalculate to update the payslip.` }); load(); }} />}
      {editSlip && <PayslipEditModal payslip={editSlip} onClose={() => setEditSlip(null)}
        onSaved={(x) => { setEditSlip(null); setBanner({ tone: 'success', message: `Payslip updated - net pay ${inr(x.netPay)}.` }); load(); }} />}
      {viewSlip && <PayslipPreviewModal payslip={viewSlip} onClose={() => setViewSlip(null)} canShare={canManage} />}
    </Card>
  );
}

const SALARY_FIELDS = [
  ['basic', 'Basic'], ['hra', 'HRA'], ['conveyance', 'Conveyance'], ['special', 'Special allowance'], ['other', 'Other allowance'],
];
const DEDUCTION_FIELDS = [['epf', 'EPF (monthly)'], ['esic', 'ESIC (monthly)'], ['pt', 'Professional tax'], ['tds', 'TDS (monthly)']];
const INFO_FIELDS = [
  ['function', 'Function / department'], ['uan', 'UAN'], ['pfNo', 'PF no.'], ['esicNo', 'ESIC no.'], ['pan', 'PAN'],
  ['bankName', 'Bank name'], ['bankAccount', 'Bank A/c no.'], ['bankIfsc', 'IFSC'],
];

function SalaryModal({ employee, daysInMonth, onClose, onSaved }) {
  const [v, setV] = useState(() => Object.fromEntries([...SALARY_FIELDS, ...DEDUCTION_FIELDS, ...INFO_FIELDS].map(([k]) => [k, employee[k] ?? ''])));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const gross = SALARY_FIELDS.reduce((s, [k]) => s + (Number(v[k]) || 0), 0);
  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  // Quick split of a monthly CTC: 50% basic, 25% HRA, rest special allowance.
  const split = () => {
    const total = Number(window.prompt('Monthly salary to split (₹)', gross || ''));
    if (!(total > 0)) return;
    const basic = Math.round(total * 0.5); const hra = Math.round(total * 0.25);
    setV((x) => ({ ...x, basic, hra, conveyance: 0, special: total - basic - hra, other: 0 }));
  };
  async function save() {
    setSaving(true); setError(null);
    try { onSaved(await payrollApi.updateSalary(employee.employeeId, v)); } catch (e) {
      const err = toApiError(e); if (err.details) setErrors(err.details); setError(err.message);
    } finally { setSaving(false); }
  }
  return (
    <Modal isOpen onClose={onClose} size="xl" title={`Salary - ${employee.name}`}
      description={`Monthly amounts. Per day for this month: ${inr(gross / daysInMonth)} (${inr(gross)} ÷ ${daysInMonth} days).`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} isLoading={saving}>Save salary</Button></>}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div>
          <div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-ink">Earnings - total {inr(gross)} / month</p>
            <Button size="xs" variant="ghost" onClick={split}>Split a monthly salary</Button></div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {SALARY_FIELDS.map(([k, l]) => <InputField key={k} label={l} type="number" min="0" value={v[k]} onChange={set(k)} error={errors[k]} />)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">Deductions (EPF / ESIC are reduced for LOP days; PT / TDS are fixed)</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {DEDUCTION_FIELDS.map(([k, l]) => <InputField key={k} label={l} type="number" min="0" value={v[k]} onChange={set(k)} error={errors[k]} />)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-semibold text-ink">Printed on the payslip</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {INFO_FIELDS.map(([k, l]) => <InputField key={k} label={l} value={v[k] || ''} onChange={set(k)} />)}
          </div>
        </div>
      </div>
    </Modal>
  );
}

const AMOUNT_FIELDS = [['basic', 'Basic'], ['hra', 'HRA'], ['conveyance', 'Conveyance'], ['special', 'Special'], ['other', 'Other'], ['epf', 'EPF'], ['esic', 'ESIC'], ['pt', 'PT'], ['tds', 'TDS']];

function PayslipEditModal({ payslip, onClose, onSaved }) {
  const [lop, setLop] = useState(payslip.lopDays);
  const [advance, setAdvance] = useState(payslip.deductions.advance || '');
  const [notes, setNotes] = useState(payslip.notes || '');
  const [manual, setManual] = useState({});
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const current = { ...payslip.earnings, ...payslip.deductions };
  async function save() {
    setSaving(true); setError(null);
    try {
      const amounts = Object.fromEntries(Object.entries(manual).filter(([, x]) => x !== ''));
      onSaved(await payrollApi.updatePayslip(payslip.id, { lop_days: lop, advance: advance || 0, notes, amounts: Object.keys(amounts).length ? amounts : undefined }));
    } catch (e) { const err = toApiError(e); if (err.details) setErrors(err.details); setError(err.message); } finally { setSaving(false); }
  }
  return (
    <Modal isOpen onClose={onClose} size="lg" title={`Edit payslip - ${payslip.employee.name}, ${monthLabel(payslip.month)}`}
      description={`${payslip.daysInMonth} days in the month. Paid days = ${payslip.daysInMonth} − LOP days.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} isLoading={saving}>Save &amp; recalculate</Button></>}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <InputField label="LOP days (absent / unpaid leave)" type="number" min="0" max={payslip.daysInMonth} step="0.5" value={lop}
            onChange={(e) => setLop(e.target.value)} error={errors.lop_days} hint="Suggested from HR attendance; change if needed." />
          <InputField label="Salary advance to recover (₹)" type="number" min="0" value={advance} onChange={(e) => setAdvance(e.target.value)} error={errors.advance} />
        </div>
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium text-ink">Set an amount by hand (optional)</summary>
          <p className="mt-1 text-xs text-ink-muted">Leave blank to use the calculated amount (current value shown).</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {AMOUNT_FIELDS.map(([k, l]) => (
              <InputField key={k} label={l} type="number" min="0" placeholder={String(current[k] ?? 0)} value={manual[k] ?? ''}
                onChange={(e) => setManual((m) => ({ ...m, [k]: e.target.value }))} />
            ))}
          </div>
        </details>
        <TextAreaField label="Remarks (printed on the payslip)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Modal>
  );
}

export function PayslipPreviewModal({ payslip, onClose, canShare = true }) {
  const ref = useRef(null);
  const [error, setError] = useState(null);
  const subject = useMemo(() => `payslip for ${monthLabel(payslip.month)}`, [payslip.month]);
  return (
    <Modal isOpen onClose={onClose} size="2xl" title={`Payslip - ${payslip.employee.name}`} description={`${monthLabel(payslip.month)} · Net pay ${inr(payslip.netPay)}`}
      footer={(
        <DocumentActions targetRef={ref} fileName={`Payslip ${payslip.employee.code || payslip.employee.name} ${payslip.month}`}
          createLink={canShare ? () => payrollApi.sharePayslip(payslip.id) : null}
          recipient={{ phone: payslip.employee.phone, email: payslip.employee.email, name: payslip.employee.name }}
          subject={subject} onError={setError} />
      )}>
      {error && <Alert tone="error" className="mb-3">{error}</Alert>}
      <div className="overflow-auto rounded-lg border border-line bg-slate-100 p-3">
        <div className="mx-auto w-[794px] shadow-sm"><PayslipTemplate ref={ref} payslip={payslip} /></div>
      </div>
    </Modal>
  );
}
