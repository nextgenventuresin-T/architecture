import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Modal from '../../ui/Modal';
import Button from '../../ui/Button';
import Alert from '../../ui/Alert';
import { InputField, SelectField, TextAreaField } from '../../ui/Field';
import { financeDocsApi } from '../../../api/financeDocsApi';
import { toApiError } from '../../../api/axiosClient';
import { toDateInputValue, todayIso } from '../../../utils/format';

export const BILL_KINDS = [
  { value: 'sales_invoice', label: 'Sales Tax Invoice' },
  { value: 'advance_bill', label: 'Advance Invoice' },
  { value: 'vendor_po', label: 'Vendor Purchase Order' },
];
const GST_RATES = [0, 5, 12, 18, 28];
const blankItem = () => ({ description: '', details: '', hsn: '', dueOn: '', quantity: '', unit: 'Nos', rate: '', discountPct: '', gstRate: 18 });
/** 'YYYY-MM-DD' + n days. */
export const addDaysIso = (iso, n) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + Number(n || 0))).toISOString().slice(0, 10);
};
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const INVOICE_META = [
  ['deliveryNote', 'Delivery note'], ['termsOfPayment', 'Mode / terms of payment'],
  ['referenceNo', 'Reference no.'], ['referenceDate', 'Reference date', 'date'],
  ['otherReferences', 'Other references'], ['buyerOrderNo', "Buyer's order no. (client PO)"],
  ['buyerOrderDate', "Buyer's order date", 'date'], ['dispatchDocNo', 'Dispatch doc no.'],
  ['deliveryNoteDate', 'Delivery note date', 'date'], ['dispatchedThrough', 'Dispatched through'],
  ['destination', 'Destination'], ['termsOfDelivery', 'Terms of delivery'],
  ['irn', 'e-Invoice IRN'], ['ackNo', 'Ack no.'], ['ackDate', 'Ack date', 'date'],
];
const PO_META = [
  ['termsOfPayment', 'Mode / terms of payment'], ['referenceNo', 'Reference no.'], ['referenceDate', 'Reference date', 'date'],
  ['otherReferences', 'Other references'], ['dispatchedThrough', 'Dispatched through'], ['destination', 'Destination'],
  ['termsOfDelivery', 'Terms of delivery'],
];

/** Create / edit a Sales Tax Invoice, Advance Invoice or Vendor Purchase Order. GST is recalculated by the server. */
export default function BillEditorModal({ bill, kind: initialKind = 'sales_invoice', preset = {}, options, companies, onClose, onSaved }) {
  const editing = Boolean(bill?.id);
  const [v, setV] = useState(() => (editing ? {
    kind: bill.kind, company_id: bill.companyId || '', bill_number: bill.billNumber, bill_date: toDateInputValue(bill.billDate),
    due_date: toDateInputValue(bill.dueDate), due_touched: Boolean(bill.dueDate),
    client_id: bill.clientId || '', vendor_id: bill.vendorId || '', project_id: bill.projectId || '', site_id: bill.siteId || '',
    party: bill.party || {}, consignee: bill.consignee || {}, meta: bill.meta || {}, tax_mode: bill.taxMode || 'auto',
    round: Number(bill.roundOff) !== 0, notes: bill.notes || '',
    items: (bill.items || []).map((it) => ({ ...it, dueOn: toDateInputValue(it.dueOn) })),
  } : {
    kind: initialKind, company_id: '', bill_number: '', bill_date: todayIso(), due_date: '', due_touched: false,
    client_id: preset.clientId || '', vendor_id: '',
    project_id: preset.projectId || '', site_id: preset.siteId || '', party: {}, consignee: {}, meta: {}, tax_mode: 'auto',
    round: true, notes: '', items: [blankItem()],
  }));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [showParty, setShowParty] = useState(editing);
  const isPo = v.kind === 'vendor_po';

  // Suggest the next number for the chosen company (new bills only).
  useEffect(() => {
    if (editing) return;
    financeDocsApi.nextBillNumber(v.kind, v.company_id || undefined)
      .then((n) => setV((x) => ({ ...x, bill_number: n.number, company_id: x.company_id || n.companyId || '' })))
      .catch(() => {});
  }, [editing, v.kind, v.company_id]);

  const set = (k) => (e) => { const val = e?.target ? e.target.value : e; setV((x) => ({ ...x, [k]: val })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const setIn = (group, k) => (e) => setV((x) => ({ ...x, [group]: { ...x[group], [k]: e.target.value } }));
  const setItem = (i, k) => (e) => setV((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, [k]: e.target.value } : it)) }));

  const { clients = [], projects = [], sites = [], vendors = [] } = options || {};
  const projectOptions = v.client_id && !isPo ? projects.filter((p) => String(p.clientId) === String(v.client_id)) : projects;
  const siteOptions = v.project_id ? sites.filter((s) => String(s.projectId) === String(v.project_id)) : [];
  const company = companies.find((c) => String(c.id) === String(v.company_id));
  const client = clients.find((c) => String(c.id) === String(v.client_id));
  const creditDays = client?.creditDays ?? 30;
  // Due date follows the invoice date + the client's credit days until it is changed by hand.
  useEffect(() => {
    if (v.kind === 'vendor_po' || v.due_touched) return;
    setV((x) => ({ ...x, due_date: addDaysIso(x.bill_date, creditDays) }));
  }, [v.kind, v.bill_date, creditDays, v.due_touched]);

  // Live totals (the server recalculates the same way on save).
  const totals = useMemo(() => {
    const partyState = (v.party.stateCode || '').trim() || (/^\d{2}/.test(v.party.gstin || '') ? v.party.gstin.slice(0, 2) : '');
    const mode = v.tax_mode !== 'auto' ? v.tax_mode
      : company?.stateCode && partyState ? (company.stateCode === partyState ? 'cgst_sgst' : 'igst') : 'auto';
    let taxable = 0; let tax = 0;
    for (const it of v.items) {
      const amt = r2((Number(it.quantity) || 0) * (Number(it.rate) || 0) * (1 - (Number(it.discountPct) || 0) / 100));
      taxable += amt;
      if (mode !== 'none') tax += r2(amt * (Number(it.gstRate) || 0) / 100);
    }
    taxable = r2(taxable); tax = r2(tax);
    const raw = r2(taxable + tax);
    const roundOff = v.round ? r2(Math.round(raw) - raw) : 0;
    return { mode, taxable, tax, roundOff, grand: r2(raw + roundOff) };
  }, [v.items, v.tax_mode, v.round, v.party, company]);

  async function save() {
    setSaving(true); setError(null);
    try {
      const payload = {
        kind: v.kind, company_id: v.company_id || null, bill_number: v.bill_number, bill_date: v.bill_date,
        due_date: isPo ? null : v.due_date || null,
        client_id: isPo ? null : v.client_id || null, vendor_id: isPo ? v.vendor_id || null : null,
        project_id: v.project_id || null, site_id: v.site_id || null, party: v.party, consignee: isPo ? null : v.consignee,
        meta: v.meta, tax_mode: v.tax_mode, round_off: totals.roundOff, notes: v.notes, items: v.items,
      };
      const saved = editing ? await financeDocsApi.updateBill(bill.id, payload) : await financeDocsApi.createBill(payload);
      onSaved(saved);
    } catch (e) {
      const err = toApiError(e);
      if (err.details) { setErrors(err.details); if (err.details.party) setShowParty(true); }
      setError(err.message);
    } finally { setSaving(false); }
  }

  const cell = 'h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs';
  const metaFields = isPo ? PO_META : INVOICE_META;
  return (
    <Modal isOpen onClose={onClose} size="2xl"
      title={editing ? `Edit ${BILL_KINDS.find((k) => k.value === v.kind)?.label} ${bill.billNumber}` : 'New invoice / purchase order'}
      description="GST is worked out automatically: CGST + SGST when the party is in the company's state, otherwise IGST."
      footer={(
        <>
          <span className="mr-auto text-sm text-ink-muted">Taxable {inr(totals.taxable)} · GST {inr(totals.tax)}{totals.roundOff ? ` · Round off ${inr(totals.roundOff)}` : ''} · <b className="text-ink">Total {inr(totals.grand)}</b></span>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} isLoading={saving}>{editing ? 'Save changes' : 'Create'}</Button>
        </>
      )}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          <SelectField label="Type" value={v.kind} onChange={set('kind')} disabled={editing} options={BILL_KINDS} />
          <SelectField label="Company" value={v.company_id} onChange={set('company_id')}
            options={companies.map((c) => ({ value: c.id, label: c.label || c.name }))} />
          <InputField label={isPo ? 'PO number' : 'Invoice number'} value={v.bill_number} onChange={set('bill_number')} error={errors.bill_number} hint="Suggested automatically; you can change it." />
          <InputField label="Date" type="date" required value={v.bill_date} onChange={set('bill_date')} error={errors.bill_date} />
          {!isPo && (
            <InputField label="Due date" type="date" value={v.due_date}
              onChange={(e) => setV((x) => ({ ...x, due_date: e.target.value, due_touched: Boolean(e.target.value) }))}
              hint={v.due_touched ? 'Set by hand' : `Invoice date + ${creditDays} credit days`} />
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {isPo ? (
            <SelectField label="Vendor (supplier)" value={v.vendor_id} placeholder="Choose vendor"
              onChange={(e) => { setV((x) => ({ ...x, vendor_id: e.target.value, party: {} })); setErrors((x) => ({ ...x, party: undefined })); }}
              options={vendors.map((x) => ({ value: x.id, label: x.name }))} error={errors.party} />
          ) : (
            <SelectField label="Client (buyer)" value={v.client_id} placeholder="Choose client"
              onChange={(e) => { setV((x) => ({ ...x, client_id: e.target.value, project_id: '', site_id: '', party: {} })); setErrors((x) => ({ ...x, party: undefined })); }}
              options={clients.map((x) => ({ value: x.id, label: x.name }))} error={errors.party} />
          )}
          <SelectField label="Project" value={v.project_id} placeholder="Not linked"
            onChange={(e) => {
              const p = projects.find((x) => String(x.id) === e.target.value);
              setV((x) => ({ ...x, project_id: e.target.value, site_id: '', client_id: !isPo && !x.client_id && p?.clientId ? String(p.clientId) : x.client_id }));
            }}
            options={projectOptions.map((p) => ({ value: p.id, label: `${p.code ? `${p.code} - ` : ''}${p.name}` }))} />
          <SelectField label="Site" value={v.site_id} placeholder={v.project_id ? 'Whole project' : 'Choose a project first'} disabled={!v.project_id}
            onChange={set('site_id')} options={siteOptions.map((s) => ({ value: s.id, label: s.name }))} />
        </div>

        <div>
          <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setShowParty((s) => !s)}>
            {showParty ? 'Hide' : 'Edit'} {isPo ? 'supplier' : 'buyer / consignee'} details
          </button>
          <span className="ml-2 text-xs text-ink-subtle">Filled from the {isPo ? 'vendor' : 'client'} record when left blank.</span>
          {showParty && (
            <div className="mt-2 grid grid-cols-1 gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
              {[['party', isPo ? 'Supplier (Bill from)' : 'Buyer (Bill to)'], ...(isPo ? [] : [['consignee', 'Consignee (Ship to) - leave blank if same as buyer']])].map(([g, heading]) => (
                <div key={g} className="space-y-2">
                  <p className="text-sm font-semibold text-ink">{heading}</p>
                  <InputField label="Name" value={v[g].name || ''} onChange={setIn(g, 'name')} />
                  <TextAreaField label="Address" rows={2} value={v[g].address || ''} onChange={setIn(g, 'address')} />
                  <div className="grid grid-cols-3 gap-2">
                    <InputField label="GSTIN" value={v[g].gstin || ''} onChange={setIn(g, 'gstin')} />
                    <InputField label="State" value={v[g].stateName || ''} onChange={setIn(g, 'stateName')} />
                    <InputField label="Code" value={v[g].stateCode || ''} onChange={setIn(g, 'stateCode')} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Items */}
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="min-w-[880px] w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="p-2">Description of goods / work</th>
                <th className="p-2 w-24">{isPo ? 'Due on' : 'HSN/SAC'}</th>
                <th className="p-2 w-20">Qty</th>
                <th className="p-2 w-20">Unit</th>
                <th className="p-2 w-24">Rate</th>
                <th className="p-2 w-16">Disc %</th>
                <th className="p-2 w-20">GST %</th>
                <th className="p-2 w-28 text-right">Amount</th>
                <th className="p-2 w-8" />
              </tr>
            </thead>
            <tbody>
              {v.items.map((it, i) => {
                const amt = r2((Number(it.quantity) || 0) * (Number(it.rate) || 0) * (1 - (Number(it.discountPct) || 0) / 100));
                return (
                  <tr key={i} className="border-t border-line align-top">
                    <td className="p-1.5">
                      <input className={cell} placeholder="Item" value={it.description || ''} onChange={setItem(i, 'description')} aria-label="Description" />
                      <input className={`${cell} mt-1 h-8 italic`} placeholder="Details (optional)" value={it.details || ''} onChange={setItem(i, 'details')} aria-label="Details" />
                    </td>
                    <td className="p-1.5">{isPo
                      ? <input type="date" className={cell} value={it.dueOn || ''} onChange={setItem(i, 'dueOn')} aria-label="Due on" />
                      : <input className={cell} value={it.hsn || ''} onChange={setItem(i, 'hsn')} aria-label="HSN" />}
                    </td>
                    <td className="p-1.5"><input type="number" min="0" step="any" className={cell} value={it.quantity} onChange={setItem(i, 'quantity')} aria-label="Quantity" /></td>
                    <td className="p-1.5"><input className={cell} value={it.unit || ''} onChange={setItem(i, 'unit')} aria-label="Unit" /></td>
                    <td className="p-1.5"><input type="number" min="0" step="any" className={cell} value={it.rate} onChange={setItem(i, 'rate')} aria-label="Rate" /></td>
                    <td className="p-1.5"><input type="number" min="0" max="100" step="any" className={cell} value={it.discountPct || ''} onChange={setItem(i, 'discountPct')} aria-label="Discount percent" /></td>
                    <td className="p-1.5">
                      <select className={cell} value={it.gstRate} onChange={setItem(i, 'gstRate')} aria-label="GST rate">
                        {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
                      </select>
                    </td>
                    <td className="p-1.5 pt-3 text-right font-semibold">{inr(amt)}</td>
                    <td className="p-1.5">
                      <button type="button" aria-label="Remove item" disabled={v.items.length === 1}
                        onClick={() => setV((x) => ({ ...x, items: x.items.filter((_, j) => j !== i) }))}
                        className="mt-1 rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30">
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-2">
            <Button size="sm" variant="secondary" onClick={() => setV((x) => ({ ...x, items: [...x.items, blankItem()] }))}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add item
            </Button>
            {errors.items && <span className="text-sm text-danger">{errors.items}</span>}
            <div className="flex items-center gap-3 text-xs">
              <label className="flex items-center gap-1.5">GST
                <select className="h-8 rounded-md border border-slate-300 px-1.5" value={v.tax_mode} onChange={set('tax_mode')}>
                  <option value="auto">Automatic{totals.mode !== 'auto' ? ` (${totals.mode === 'igst' ? 'IGST' : 'CGST + SGST'})` : ''}</option>
                  <option value="igst">IGST</option>
                  <option value="cgst_sgst">CGST + SGST</option>
                  <option value="none">No GST</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={v.round} onChange={(e) => setV((x) => ({ ...x, round: e.target.checked }))} /> Round off to rupee
              </label>
            </div>
          </div>
        </div>

        <details className="rounded-lg border border-line p-3" open={editing && Object.keys(v.meta).length > 0}>
          <summary className="cursor-pointer text-sm font-medium text-ink">References, dispatch &amp; terms (optional)</summary>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {metaFields.map(([k, label, type]) => (
              <InputField key={k} label={label} type={type || 'text'} value={type === 'date' ? toDateInputValue(v.meta[k]) : v.meta[k] || ''}
                onChange={(e) => setV((x) => ({ ...x, meta: { ...x.meta, [k]: e?.target ? e.target.value : e } }))} />
            ))}
          </div>
        </details>
        <TextAreaField label="Remarks (printed on the document)" rows={2} value={v.notes} onChange={set('notes')} />
      </div>
    </Modal>
  );
}
