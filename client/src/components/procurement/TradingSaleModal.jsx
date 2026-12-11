import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Save, FileOutput } from 'lucide-react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import { InputField, SelectField } from '../ui/Field';
import { procurementApi } from '../../api/procurementApi';
import { toApiError } from '../../api/axiosClient';
import { todayIso } from '../../utils/format';
import { addDaysIso } from '../finance/docs/BillEditorModal';

const GST_RATES = [0, 5, 12, 18, 28];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Sell procured material to a trading client and release the GST invoice.
 * All of a line or part of it can be sold (the rest stays for the company's own site).
 * "Save selling prices" keeps the details for later; "Release invoice" makes the invoice.
 */
export default function TradingSaleModal({ items, onClose, onSaved, onReleased }) {
  // Lines that can still be sold: not yet on an invoice, and not draft / rejected / cancelled.
  const open = useMemo(() => items.filter((r) => !r.sale?.bill && !['draft', 'rejected', 'cancelled'].includes(r.status)), [items]);
  const preset = open.find((r) => r.sale?.tradingClient)?.sale.tradingClient.id || '';
  const [opts, setOpts] = useState({ companies: [], tradingClients: [] });
  const [v, setV] = useState({ trading_client_id: preset ? String(preset) : '', company_id: '', bill_date: todayIso(), due_date: '', due_touched: false });
  const [lines, setLines] = useState(() => open.map((r) => ({
    request_id: r.id, include: r.sale ? r.sale.quantity > 0 : open.length === 1,
    sale_quantity: r.sale?.quantity ?? r.quantity, sale_rate: r.sale?.rate ?? '', sale_gst_rate: r.sale?.gstRate ?? 18, hsn: '',
  })));
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    procurementApi.tradingOptions().then((o) => {
      setOpts(o);
      setV((x) => ({ ...x, company_id: x.company_id || String((o.companies.find((c) => c.isDefaultInvoice) || o.companies[0])?.id || '') }));
    }).catch((e) => setError(toApiError(e).message));
  }, []);
  const client = opts.tradingClients.find((c) => String(c.id) === String(v.trading_client_id));
  useEffect(() => {
    if (v.due_touched) return;
    setV((x) => ({ ...x, due_date: addDaysIso(x.bill_date, client?.creditDays ?? 30) }));
  }, [v.bill_date, client?.creditDays, v.due_touched]);

  const setLine = (i, k) => (e) => {
    const val = e?.target?.type === 'checkbox' ? e.target.checked : e.target.value;
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: val } : l)));
    setErrors({});
  };
  const chosen = lines.filter((l) => l.include);
  const totals = chosen.reduce((t, l) => {
    const amt = r2((Number(l.sale_quantity) || 0) * (Number(l.sale_rate) || 0));
    return { taxable: t.taxable + amt, tax: t.tax + r2(amt * (Number(l.sale_gst_rate) || 0) / 100) };
  }, { taxable: 0, tax: 0 });
  const payloadLines = () => chosen.map(({ include: _i, ...l }) => l);
  const lineError = (i) => {
    const idx = chosen.indexOf(lines[i]);
    if (idx < 0) return null;
    return errors[`lines.${idx}.sale_quantity`] || errors[`lines.${idx}.sale_rate`] || errors[`lines.${idx}.sale_gst_rate`] || errors[`lines.${idx}`] || null;
  };

  async function run(kind) {
    setBusy(kind); setError(null); setErrors({});
    try {
      if (kind === 'save') {
        // Unticked lines are cleared, so send every line (unticked ones with quantity 0).
        await procurementApi.saveSale({
          trading_client_id: v.trading_client_id || null,
          lines: lines.map(({ include, ...l }) => (include ? l : { ...l, sale_quantity: 0 })),
        });
        onSaved?.('Selling prices saved. Release the invoice when the material is delivered.');
      } else {
        const bill = await procurementApi.releaseInvoice({
          trading_client_id: v.trading_client_id || null, company_id: v.company_id || null,
          bill_date: v.bill_date, due_date: v.due_date || null, lines: payloadLines(),
        });
        onReleased?.(bill);
      }
    } catch (e) {
      const err = toApiError(e);
      if (err.details) setErrors(err.details);
      setError(err.message);
    } finally { setBusy(null); }
  }

  const cell = 'h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs';
  return (
    <Modal isOpen onClose={onClose} size="2xl" title="Sell to a trading client - release invoice"
      description="Tick the items sold. Sell all of a line or part of it - the rest stays for your own site. GST is worked out from the company and client states."
      footer={(
        <>
          <span className="mr-auto text-sm text-ink-muted">{chosen.length} item(s) · taxable {inr(totals.taxable)} · GST {inr(totals.tax)} · <b className="text-ink">≈ {inr(Math.round(totals.taxable + totals.tax))}</b></span>
          <Button variant="secondary" onClick={() => run('save')} isLoading={busy === 'save'} disabled={!!busy}><Save className="h-4 w-4" aria-hidden="true" /> Save selling prices</Button>
          <Button onClick={() => run('release')} isLoading={busy === 'release'} disabled={!!busy || !chosen.length}><FileOutput className="h-4 w-4" aria-hidden="true" /> Release invoice</Button>
        </>
      )}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}{errors.lines ? ` ${errors.lines}` : ''}</Alert>}
        {!open.length && <Alert tone="info">Every item here is already invoiced (or not active). Open the invoice from the list below the items.</Alert>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <SelectField label="Trading client" required value={v.trading_client_id} placeholder="Choose client"
            onChange={(e) => { setV((x) => ({ ...x, trading_client_id: e.target.value })); setErrors({}); }}
            options={opts.tradingClients.map((c) => ({ value: c.id, label: c.name }))} error={errors.trading_client_id}
            hint={opts.tradingClients.length ? undefined : 'No trading clients yet - add them under Trading Clients.'} />
          <SelectField label="Invoice from (company)" required value={v.company_id}
            onChange={(e) => setV((x) => ({ ...x, company_id: e.target.value }))}
            options={opts.companies.map((c) => ({ value: c.id, label: c.label }))} error={errors.company_id} />
          <InputField label="Invoice date" type="date" value={v.bill_date} onChange={(e) => setV((x) => ({ ...x, bill_date: e.target.value }))} />
          <InputField label="Due date" type="date" value={v.due_date}
            onChange={(e) => setV((x) => ({ ...x, due_date: e.target.value, due_touched: Boolean(e.target.value) }))}
            hint={v.due_touched ? 'Set by hand' : `Invoice date + ${client?.creditDays ?? 30} credit days`} />
        </div>
        {!opts.tradingClients.length && <p className="text-xs text-ink-muted">Add trading clients in <Link className="text-brand-700 underline" to="/admin/trading-clients">Trading Clients</Link>.</p>}

        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="min-w-[860px] w-full text-xs">
            <thead className="bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="p-2 w-8">Sell</th><th className="p-2">Item</th><th className="p-2 text-right">Procured</th>
                <th className="p-2 w-28">Qty sold</th><th className="p-2 text-right">Cost / unit</th><th className="p-2 w-28">Selling price</th>
                <th className="p-2 w-20">GST %</th><th className="p-2 w-24">HSN</th><th className="p-2 text-right">Amount</th><th className="p-2 text-right">Margin</th>
              </tr>
            </thead>
            <tbody>
              {open.map((r, i) => {
                const l = lines[i];
                const amt = r2((Number(l.sale_quantity) || 0) * (Number(l.sale_rate) || 0));
                const cost = Number(r.purchaseRate || r.estimatedRate || 0);
                const margin = l.sale_rate !== '' && cost ? r2(amt - cost * (Number(l.sale_quantity) || 0)) : null;
                const err = lineError(i);
                return (
                  <tr key={r.id} className={`border-t border-line align-top ${l.include ? '' : 'opacity-60'}`}>
                    <td className="p-2 pt-3"><input type="checkbox" checked={l.include} onChange={setLine(i, 'include')} aria-label={`Sell ${r.requestNumber}`} /></td>
                    <td className="p-2">
                      <div className="font-semibold text-ink">{r.material?.name || r.tool?.name}</div>
                      <div className="text-[11px] text-ink-subtle">{r.requestNumber}{r.project ? ` · ${r.project.name}` : ''}{r.site ? ` › ${r.site.name}` : ''}</div>
                      {err && <div className="mt-1 text-[11px] text-danger">{err}</div>}
                    </td>
                    <td className="p-2 pt-3 text-right tabular-nums">{r.quantity} {r.unit}</td>
                    <td className="p-1.5"><input type="number" min="0" step="any" max={r.quantity} className={cell} disabled={!l.include} value={l.sale_quantity} onChange={setLine(i, 'sale_quantity')} aria-label="Quantity sold" /></td>
                    <td className="p-2 pt-3 text-right tabular-nums text-ink-muted">{cost ? inr(cost) : '-'}</td>
                    <td className="p-1.5"><input type="number" min="0" step="any" className={cell} disabled={!l.include} value={l.sale_rate} placeholder="₹" onChange={setLine(i, 'sale_rate')} aria-label="Selling price" /></td>
                    <td className="p-1.5">
                      <select className={cell} disabled={!l.include} value={l.sale_gst_rate} onChange={setLine(i, 'sale_gst_rate')} aria-label="GST rate">
                        {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
                      </select>
                    </td>
                    <td className="p-1.5"><input className={cell} disabled={!l.include} value={l.hsn} onChange={setLine(i, 'hsn')} aria-label="HSN code" /></td>
                    <td className="p-2 pt-3 text-right font-semibold tabular-nums">{l.include ? inr(amt) : '-'}</td>
                    <td className={`p-2 pt-3 text-right tabular-nums ${margin == null ? 'text-slate-400' : margin >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>{l.include && margin != null ? inr(margin) : '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
