import { useEffect, useState } from 'react';
import { PackageCheck, X, ShieldCheck } from 'lucide-react';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import { InputField } from '../ui/Field';
import { materialMovementApi } from '../../api/materialMovementApi';
import { procurementApi } from '../../api/procurementApi';
import { toApiError } from '../../api/axiosClient';
import { formatNumber, formatDate, formatCurrency } from '../../utils/format';

/**
 * Admin: "Fulfil / Receive into Warehouse" for a vendor purchase.
 *
 *  1. The receiving person enters the arriving VEHICLE NUMBER (required).
 *  2. The dispatch recorded with the purchase is FETCHED by that number (driver
 *     name/phone, material, quantity, vendor, destination, dispatch date) and
 *     shown for verification.
 *  3. They confirm the ACTUAL cost per unit / total, then "Confirm receipt".
 *     Stock, receipt record, ledger row and request status are posted together,
 *     once - the server refuses a repeat.
 */
export default function VerifiedReceiptDialog({ request, onClose, onSaved, onError }) {
  const [vehicle, setVehicle] = useState('');
  const [details, setDetails] = useState(null);
  const [rate, setRate] = useState('');
  const [total, setTotal] = useState('');
  const [transport, setTransport] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState(null);
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setVehicle('');
    setDetails(null);
    setFieldErrors({});
    setError(null);
    setRate(request?.purchaseRate != null ? String(request.purchaseRate) : '');
    setTotal(request?.totalAmount != null ? String(request.totalAmount) : '');
    setTransport('');
  }, [request]);

  if (!request) return null;

  // Vendor deliveries into the central warehouse (or any delivery with a recorded dispatch vehicle)
  // are verified by vehicle number first; an unrecorded supplier->contractor delivery has nothing to verify.
  const needsVehicle = request.kind === 'central_purchase' || Boolean(request.vehicleNumber) || request.verifyBy === 'bilty';
  // Vendor deliveries confirmed with a Bilty / AWB number are received with that number.
  const byBilty = request.verifyBy === 'bilty';
  const field = byBilty ? 'bilty_number' : 'vehicle_number';
  const plate = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const qty = details?.quantity ?? request.purchaseOrder?.orderedQuantity ?? request.quantity;
  const today = new Date().toISOString().slice(0, 10);

  function changeRate(value) {
    setRate(value);
    setFieldErrors((c) => ({ ...c, purchase_rate: undefined }));
    setTotal(value && qty ? String(Number((Number(value) * Number(qty)).toFixed(2))) : '');
  }

  async function fetchDetails() {
    setError(null);
    if (!vehicle.trim()) {
      setFieldErrors({ [field]: byBilty ? 'Enter the Bilty / AWB number of this delivery.' : 'Enter the vehicle number to fetch the dispatch details.' });
      return;
    }
    if (byBilty) {
      // The server re-checks it on receipt; this only shows the recorded dispatch first.
      if (plate(vehicle) !== plate(request.biltyNumber)) {
        setDetails(null);
        setFieldErrors({ bilty_number: 'This Bilty / AWB number does not match the vendor dispatch. Check it with the courier / transporter.' });
        return;
      }
      setFieldErrors({});
      setDetails({
        reference: request.requestNumber,
        material: request.material?.name,
        quantity: request.purchaseOrder?.orderedQuantity ?? request.quantity,
        unit: request.unit,
        biltyNumber: request.biltyNumber,
        vehicleNumber: request.vehicleNumber,
        driverName: request.driverName,
        driverPhone: request.driverPhone,
        source: request.vendor?.name || request.supplier,
        destination: request.destination?.name || 'Central Warehouse',
        dispatchDate: request.vendorConfirmedAt,
        costPerUnit: request.purchaseRate,
        totalCost: request.totalAmount,
      });
      if (!rate && request.purchaseRate) changeRate(String(request.purchaseRate));
      return;
    }
    setFetching(true);
    try {
      const result = await materialMovementApi.lookup(vehicle.trim());
      const match = (result.shipments || []).find((s) => s.kind === 'vendor_purchase' && Number(s.id) === Number(request.id));
      if (!match) {
        setDetails(null);
        setFieldErrors({ vehicle_number: 'No dispatch for this purchase matches that vehicle number. Check the number with the driver.' });
        return;
      }
      setFieldErrors({});
      setDetails(match);
      if (!rate && match.costPerUnit) changeRate(String(match.costPerUnit));
    } catch (caught) {
      setFieldErrors({ vehicle_number: toApiError(caught).message });
    } finally {
      setFetching(false);
    }
  }

  async function confirm() {
    setError(null);
    const errs = {};
    if (!rate || Number(rate) <= 0) errs.purchase_rate = 'Enter the actual cost per unit.';
    if (transport !== '' && !(Number(transport) >= 0)) errs.transport_cost = 'Enter a valid amount.';
    if (Object.keys(errs).length) { setFieldErrors(errs); return; }
    setSaving(true);
    try {
      await procurementApi.fulfil(request.id, {
        [field]: needsVehicle ? vehicle.trim() : undefined,
        purchase_rate: Number(rate),
        total_amount: total ? Number(total) : undefined,
        transport_cost: transport !== '' ? Number(transport) : undefined,
        receiving_date: today,
      });
      onSaved('Material received into warehouse stock — receipt verified and recorded once.');
    } catch (caught) {
      const apiErr = toApiError(caught);
      if (apiErr.details) setFieldErrors(apiErr.details);
      const detailMsg = Object.values(apiErr.details || {})[0];
      const shown = apiErr.message === 'Check the highlighted fields.' && detailMsg ? detailMsg : apiErr.message;
      setError({ ...apiErr, message: shown });
      if (onError) onError({ ...apiErr, message: shown });
    } finally {
      setSaving(false);
    }
  }

  const row = (label, value) => (
    <div className="flex justify-between gap-4 py-1">
      <span className="text-ink-subtle">{label}</span>
      <span className="text-right text-ink">{value ?? '—'}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white border-2 border-brand-600 ring-4 ring-brand-200/60 shadow-xl">
        <div className="flex items-center justify-between border-b-2 border-brand-200 bg-brand-50 px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold text-ink">Receive into warehouse</h2>
            <p className="text-xs text-ink-subtle">{request.requestNumber} · {request.material?.name}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-ink-subtle hover:text-ink">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {error && <Alert tone="error" title="Could not receive">{error.message}</Alert>}

          {needsVehicle && (
          <InputField
            label={byBilty ? 'Bilty / AWB number' : 'Vehicle number'}
            required
            value={vehicle}
            onChange={(e) => { setVehicle(e.target.value); setFieldErrors((c) => ({ ...c, [field]: undefined })); setDetails(null); }}
            error={fieldErrors[field]}
            placeholder={byBilty ? 'As written on the Bilty / AWB' : 'PB 10 AB 1234'}
            hint={byBilty ? 'Enter the Bilty / AWB number of this delivery. It must match the one recorded when the vendor confirmed.' : 'Enter the number of the vehicle that has arrived. The recorded dispatch is fetched from it.'}
            disabled={Boolean(details)}
          />
          )}

          {needsVehicle && !details ? (
            <Button type="button" variant="primary" isLoading={fetching} loadingText="Fetching…" onClick={fetchDetails}>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Fetch dispatch details
            </Button>
          ) : needsVehicle && details ? (
            <>
              <div className="rounded-lg border border-line bg-canvas px-4 py-3 text-sm">
                <p className="mb-2 font-medium text-ink">Dispatch details — {details.reference}</p>
                {row('Material', details.material)}
                {row('Quantity', `${formatNumber(details.quantity)} ${details.unit}`)}
                {details.biltyNumber && row('Bilty / AWB', details.biltyNumber)}
                {row('Vehicle number', details.vehicleNumber)}
                {row('Driver name', details.driverName)}
                {row('Driver phone', details.driverPhone)}
                {row('Source (vendor)', details.source)}
                {row('Destination', details.destination)}
                {row('Dispatch date', formatDate(details.dispatchDate))}
                {row('Recorded cost / unit', details.costPerUnit != null ? formatCurrency(details.costPerUnit) : '—')}
                {row('Recorded total', details.totalCost != null ? formatCurrency(details.totalCost) : '—')}
                <button type="button" className="mt-2 text-xs text-brand-700 underline" onClick={() => setDetails(null)}>
                  Not this delivery? Change the {byBilty ? 'Bilty / AWB' : 'vehicle'} number
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <InputField
                  label="Actual cost per unit"
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={rate}
                  onChange={(e) => changeRate(e.target.value)}
                  error={fieldErrors.purchase_rate}
                  hint="Kept with the stock so later usage is costed correctly."
                />
                <InputField
                  label="Total cost"
                  type="number"
                  min="0"
                  step="0.01"
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                  hint={rate ? `${formatNumber(qty)} × ${formatCurrency(Number(rate))}` : undefined}
                />
              </div>
            </>
          ) : null}

          {(!needsVehicle || details) && (
            <InputField
              label="Transport cost paid (optional)"
              type="number"
              min="0"
              step="0.01"
              value={transport}
              onChange={(e) => { setTransport(e.target.value); setFieldErrors((c) => ({ ...c, transport_cost: undefined })); }}
              error={fieldErrors.transport_cost}
              hint={request.project
                ? `Booked once as ${request.transportCategory || 'Material Transport'} on ${request.project.name} - separate from the item cost.`
                : 'Warehouse restock: no project to charge, so it stays on the receipt record.'}
            />
          )}

          {!needsVehicle && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <InputField label="Actual cost per unit" required type="number" min="0" step="0.01" value={rate} onChange={(e) => changeRate(e.target.value)} error={fieldErrors.purchase_rate} />
              <InputField label="Total cost" type="number" min="0" step="0.01" value={total} onChange={(e) => setTotal(e.target.value)} />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="primary" isLoading={saving} loadingText="Receiving…" onClick={confirm} disabled={needsVehicle && !details}>
            <PackageCheck className="h-4 w-4" aria-hidden="true" />
            Confirm receipt
          </Button>
        </div>
      </div>
    </div>
  );
}
