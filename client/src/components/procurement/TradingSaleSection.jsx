import { useMemo, useState } from 'react';
import { FileOutput, Eye } from 'lucide-react';
import { Card, CardHeader, CardBody } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import TradingSaleModal from './TradingSaleModal';
import BillPreviewModal from '../finance/docs/BillPreviewModal';
import { procurementApi } from '../../api/procurementApi';
import { toApiError } from '../../api/axiosClient';
import useAuth from '../../hooks/useAuth';
import { ROLES } from '../../config/roles';

const SELLER_ROLES = [ROLES.ADMIN, ROLES.PROCUREMENT, ROLES.FINANCE, ROLES.PROJECT_MANAGER, ROLES.SITE_ENGINEER];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * TRADING SALE on a procurement: what was sold to a trading client, the invoices released
 * (view / download / print / WhatsApp / e-mail) and the button to release a new one.
 */
export default function TradingSaleSection({ items, onChanged }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [banner, setBanner] = useState(null);
  const canSell = SELLER_ROLES.includes(user?.role);
  const materialItems = useMemo(() => items.filter((r) => r.itemType !== 'tool'), [items]);

  // Released invoices, with the lines on each.
  const invoices = useMemo(() => {
    const map = new Map();
    for (const r of materialItems) {
      if (!r.sale?.bill) continue;
      const k = r.sale.bill.id;
      if (!map.has(k)) map.set(k, { ...r.sale.bill, client: r.sale.tradingClient?.name, lines: [] });
      map.get(k).lines.push(r);
    }
    return [...map.values()];
  }, [materialItems]);
  const pending = materialItems.filter((r) => r.sale && !r.sale.bill && r.sale.quantity > 0);
  const sellable = materialItems.filter((r) => !r.sale?.bill && !['draft', 'rejected', 'cancelled'].includes(r.status));

  async function view(billId) {
    try { setPreview(await procurementApi.saleBill(billId)); } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }

  if (!materialItems.length || (!canSell && !invoices.length && !pending.length)) return null;
  return (
    <Card className="mb-4">
      <CardHeader title="Trading sale"
        description="Sell all or part of this material to a trading client and release the GST invoice from here. It is filed in Finance > Invoices and the project / site documents." />
      <CardBody className="space-y-3">
        {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
        {invoices.map((inv) => (
          <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-sm">
            <div>
              <span className="font-semibold text-ink">Invoice {inv.number}</span>
              <span className="text-ink-muted"> · {inv.client || 'Trading client'} · </span>
              <span className="text-xs text-ink-muted">{inv.lines.map((r) => `${r.material?.name} ${r.sale.quantity} ${r.unit} @ ${inr(r.sale.rate)}`).join(', ')}</span>
            </div>
            <Button size="sm" variant="secondary" onClick={() => view(inv.id)}><Eye className="h-4 w-4" aria-hidden="true" /> View · Download · Share</Button>
          </div>
        ))}
        {pending.length > 0 && (
          <p className="text-xs text-amber-700">
            Selling prices saved, invoice not released yet: {pending.map((r) => `${r.material?.name} ${r.sale.quantity} ${r.unit}${r.sale.rate != null ? ` @ ${inr(r.sale.rate)}` : ''}`).join(', ')}
            {pending[0].sale.tradingClient ? ` → ${pending[0].sale.tradingClient.name}` : ''}
          </p>
        )}
        {canSell && sellable.length > 0 && (
          <Button onClick={() => setOpen(true)}><FileOutput className="h-4 w-4" aria-hidden="true" /> Sell to trading client / release invoice</Button>
        )}
        {canSell && !sellable.length && !invoices.length && <p className="text-xs text-ink-subtle">Nothing here can be sold yet (draft, rejected or cancelled).</p>}
      </CardBody>

      {open && (
        <TradingSaleModal items={materialItems} onClose={() => setOpen(false)}
          onSaved={(msg) => { setOpen(false); setBanner({ tone: 'success', message: msg }); onChanged?.(); }}
          onReleased={(bill) => { setOpen(false); setBanner({ tone: 'success', message: `Invoice ${bill.billNumber} released for ${bill.party?.name}.` }); setPreview(bill); onChanged?.(); }} />
      )}
      {preview && (
        <BillPreviewModal bill={preview} canManage={canSell} onClose={() => setPreview(null)}
          createLink={() => procurementApi.shareSaleBill(preview.id)} />
      )}
    </Card>
  );
}
