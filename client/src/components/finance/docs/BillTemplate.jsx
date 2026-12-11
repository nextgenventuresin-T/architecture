import { forwardRef } from 'react';
import { amountInWords } from '../../../utils/amountInWords';

/**
 * Printable Tax Invoice / Advance Invoice / Purchase Order, laid out like the company's
 * Tally formats. Inline styles + fixed A4 width so the PDF looks the same on every device.
 */
const money = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyFmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
export const fmtDocDate = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-');
};

const B = '1px solid #000';
const S = {
  page: { width: 794, padding: 22, background: '#fff', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 11, lineHeight: 1.35, boxSizing: 'border-box' },
  title: { textAlign: 'center', fontWeight: 700, fontSize: 15, marginBottom: 4 },
  box: { border: B },
  cell: { borderRight: B, borderBottom: B, padding: '3px 5px', verticalAlign: 'top' },
  label: { fontSize: 10, color: '#222' },
  strong: { fontWeight: 700 },
  th: { borderRight: B, borderBottom: B, padding: '3px 4px', fontWeight: 600, textAlign: 'center', fontSize: 10 },
  td: { borderRight: B, padding: '2px 4px', verticalAlign: 'top' },
};

function Party({ heading, p }) {
  if (!p || !p.name) return null;
  return (
    <div style={{ padding: '3px 5px', borderTop: B }}>
      <div style={S.label}>{heading}</div>
      <div style={S.strong}>{p.name}</div>
      {p.address && <div style={{ whiteSpace: 'pre-line' }}>{p.address}</div>}
      {p.gstin && <div>GSTIN/UIN&nbsp;&nbsp;: {p.gstin}</div>}
      {(p.stateName || p.stateCode) && <div>{p.stateName ? `State Name : ${p.stateName}${p.stateCode ? `, Code : ${p.stateCode}` : ''}` : `State Code : ${p.stateCode}`}</div>}
      {p.phone && <div>Contact&nbsp;&nbsp;: {p.phone}</div>}
      {p.email && <div>E-Mail&nbsp;&nbsp;: {p.email}</div>}
    </div>
  );
}

function MetaCell({ label, value, wide }) {
  return (
    <td colSpan={wide ? 2 : 1} style={{ ...S.cell, width: wide ? undefined : '50%', height: 30 }}>
      <div style={S.label}>{label}</div>
      <div style={S.strong}>{value || ''}</div>
    </td>
  );
}

const BillTemplate = forwardRef(function BillTemplate({ bill }, ref) {
  const c = bill.company || {};
  const m = bill.meta || {};
  const isPo = bill.kind === 'vendor_po';
  const split = bill.taxMode === 'cgst_sgst';
  const noTax = bill.taxMode === 'none';
  const items = bill.items || [];
  const totalQty = items.reduce((s, it) => s + Number(it.quantity || 0), 0);
  const sameUnit = items.length && items.every((it) => (it.unit || '') === (items[0].unit || ''));
  const title = bill.kind === 'advance_bill' ? 'Advance Invoice' : isPo ? 'Purchase Order' : 'Tax Invoice';

  // Tax rows under the items: one per GST rate.
  const rates = [...new Set(items.map((it) => Number(it.gstRate || 0)))].filter((r) => r > 0).sort((a, b) => a - b);
  const taxRows = noTax ? [] : rates.flatMap((r) => {
    const t = items.filter((it) => Number(it.gstRate) === r).reduce((s, it) => s + Number(it.tax || 0), 0);
    return split
      ? [{ name: `CGST @ ${r / 2}%`, amount: t / 2 }, { name: `SGST @ ${r / 2}%`, amount: t / 2 }]
      : [{ name: `IGST @ ${r}%`, amount: t }];
  });

  const metaRows = isPo
    ? [
      [['Voucher No.', bill.billNumber], ['Dated', fmtDocDate(bill.billDate)]],
      [['', ''], ['Mode/Terms of Payment', m.termsOfPayment]],
      [['Reference No. & Date.', [m.referenceNo, fmtDocDate(m.referenceDate)].filter(Boolean).join(' dt. ')], ['Other References', m.otherReferences]],
      [['Dispatched through', m.dispatchedThrough], ['Destination', m.destination]],
    ]
    : [
      [['Invoice No.', bill.billNumber], ['Dated', fmtDocDate(bill.billDate)]],
      [['Delivery Note', m.deliveryNote], ['Mode/Terms of Payment', [m.termsOfPayment, bill.dueDate ? `Due on ${fmtDocDate(bill.dueDate)}` : null].filter(Boolean).join(' · ')]],
      [['Reference No. & Date.', [m.referenceNo, fmtDocDate(m.referenceDate)].filter(Boolean).join(' dt. ')], ['Other References', m.otherReferences]],
      [["Buyer's Order No.", m.buyerOrderNo], ['Dated', fmtDocDate(m.buyerOrderDate)]],
      [['Dispatch Doc No.', m.dispatchDocNo], ['Delivery Note Date', fmtDocDate(m.deliveryNoteDate)]],
      [['Dispatched through', m.dispatchedThrough], ['Destination', m.destination]],
    ];

  return (
    <div ref={ref} style={S.page}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div style={{ width: '33%' }} />
        <div style={{ ...S.title, width: '34%' }}>{title}</div>
        <div style={{ width: '33%', textAlign: 'right', fontSize: 10 }}>{!isPo && m.irn ? <i>e-Invoice</i> : null}</div>
      </div>
      {!isPo && (m.irn || m.ackNo) && (
        <div style={{ fontSize: 10, marginBottom: 4 }}>
          {m.irn && <div>IRN&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;: {m.irn}</div>}
          {m.ackNo && <div>Ack No.&nbsp;: {m.ackNo}</div>}
          {m.ackDate && <div>Ack Date : {fmtDocDate(m.ackDate)}</div>}
        </div>
      )}

      <div style={S.box}>
        {/* Header: company + parties on the left, references on the right. */}
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <tbody>
            <tr>
              <td style={{ width: '50%', borderRight: B, verticalAlign: 'top', padding: 0 }}>
                <div style={{ padding: '3px 5px' }}>
                  <div style={{ ...S.strong, fontSize: 12 }}>{c.name}</div>
                  {c.address && <div style={{ whiteSpace: 'pre-line' }}>{c.address}</div>}
                  {isPo && c.udyam && <div>UDYAM : {c.udyam}</div>}
                  {c.gstin && <div>GSTIN/UIN: {c.gstin}</div>}
                  {(c.stateName || c.stateCode) && <div>State Name : {c.stateName}{c.stateCode ? `, Code : ${c.stateCode}` : ''}</div>}
                  {c.phone && <div>Contact : {c.phone}</div>}
                  {c.email && <div>E-Mail : {c.email}</div>}
                </div>
                {isPo ? (
                  <Party heading="Supplier (Bill from)" p={bill.party} />
                ) : (
                  <>
                    <Party heading="Consignee (Ship to)" p={bill.consignee && bill.consignee.name ? bill.consignee : bill.party} />
                    <Party heading="Buyer (Bill to)" p={bill.party} />
                  </>
                )}
              </td>
              <td style={{ width: '50%', verticalAlign: 'top', padding: 0 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <tbody>
                    {metaRows.map((row, i) => (
                      <tr key={i}>{row.map(([l, v], j) => <MetaCell key={j} label={l} value={v} />)}</tr>
                    ))}
                    <tr>
                      <td colSpan={2} style={{ padding: '3px 5px', verticalAlign: 'top', height: 46 }}>
                        <div style={S.label}>Terms of Delivery</div>
                        <div style={{ whiteSpace: 'pre-line' }}>{m.termsOfDelivery || ''}</div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>

        {/* Items */}
        <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: B }}>
          <thead>
            <tr>
              <th style={{ ...S.th, width: 28 }}>Sl No.</th>
              <th style={S.th}>Description of Goods</th>
              <th style={{ ...S.th, width: 70 }}>{isPo ? 'Due on' : 'HSN/SAC'}</th>
              <th style={{ ...S.th, width: 80 }}>Quantity</th>
              <th style={{ ...S.th, width: 70 }}>Rate</th>
              <th style={{ ...S.th, width: 34 }}>per</th>
              <th style={{ ...S.th, width: 40 }}>Disc. %</th>
              <th style={{ ...S.th, width: 95, borderRight: 'none' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td style={{ ...S.td, textAlign: 'center' }}>{i + 1}</td>
                <td style={S.td}>
                  <div style={S.strong}>{it.description}</div>
                  {it.details && <div style={{ fontSize: 10, fontStyle: 'italic', whiteSpace: 'pre-line' }}>{it.details}</div>}
                </td>
                <td style={{ ...S.td, textAlign: 'center' }}>{isPo ? fmtDocDate(it.dueOn) : it.hsn}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 700 }}>{qtyFmt(it.quantity)} {it.unit}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{money(it.rate)}</td>
                <td style={{ ...S.td, textAlign: 'center' }}>{it.unit}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{it.discountPct ? `${it.discountPct} %` : ''}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 700, borderRight: 'none' }}>{money(it.amount)}</td>
              </tr>
            ))}
            {taxRows.map((t) => (
              <tr key={t.name}>
                <td style={S.td} />
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 700, fontStyle: 'italic' }}>{t.name.split(' @')[0]}</td>
                <td style={S.td} /><td style={S.td} />
                <td style={{ ...S.td, textAlign: 'right' }}>{t.name.split('@ ')[1]}</td>
                <td style={S.td} /><td style={S.td} />
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 700, borderRight: 'none' }}>{money(t.amount)}</td>
              </tr>
            ))}
            {Number(bill.roundOff) !== 0 && (
              <tr>
                <td style={S.td} />
                <td style={{ ...S.td, textAlign: 'right', fontStyle: 'italic' }}>{Number(bill.roundOff) < 0 ? 'Less : ' : ''}Round Off</td>
                <td style={S.td} /><td style={S.td} /><td style={S.td} /><td style={S.td} /><td style={S.td} />
                <td style={{ ...S.td, textAlign: 'right', borderRight: 'none' }}>{Number(bill.roundOff) < 0 ? '(-)' : ''}{money(Math.abs(bill.roundOff))}</td>
              </tr>
            )}
            <tr><td style={{ ...S.td, height: 30 }} /><td style={S.td} /><td style={S.td} /><td style={S.td} /><td style={S.td} /><td style={S.td} /><td style={S.td} /><td style={{ ...S.td, borderRight: 'none' }} /></tr>
            <tr style={{ borderTop: B }}>
              <td style={S.td} />
              <td style={{ ...S.td, textAlign: 'right' }}>Total</td>
              <td style={S.td} />
              <td style={{ ...S.td, textAlign: 'right', fontWeight: 700 }}>{sameUnit ? `${qtyFmt(totalQty)} ${items[0].unit || ''}` : ''}</td>
              <td style={S.td} /><td style={S.td} /><td style={S.td} />
              <td style={{ ...S.td, textAlign: 'right', fontWeight: 700, fontSize: 12, borderRight: 'none' }}>₹ {money(bill.grandTotal)}</td>
            </tr>
          </tbody>
        </table>

        <div style={{ borderTop: B, padding: '3px 5px', display: 'flex', justifyContent: 'space-between' }}>
          <div>
            <div style={S.label}>Amount Chargeable (in words)</div>
            <div style={S.strong}>{amountInWords(bill.grandTotal)}</div>
          </div>
          <div style={{ fontStyle: 'italic' }}>E. &amp; O.E</div>
        </div>

        {/* HSN summary (invoices) */}
        {!isPo && !noTax && (
          <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: B }}>
            <thead>
              <tr>
                <th rowSpan={2} style={S.th}>HSN/SAC</th>
                <th rowSpan={2} style={S.th}>Taxable Value</th>
                {split ? (<><th colSpan={2} style={S.th}>CGST</th><th colSpan={2} style={S.th}>SGST/UTGST</th></>) : <th colSpan={2} style={S.th}>IGST</th>}
                <th rowSpan={2} style={{ ...S.th, borderRight: 'none' }}>Total Tax Amount</th>
              </tr>
              <tr>
                {(split ? [1, 2] : [1]).map((k) => [<th key={`r${k}`} style={S.th}>Rate</th>, <th key={`a${k}`} style={S.th}>Amount</th>])}
              </tr>
            </thead>
            <tbody>
              {(bill.hsnSummary || []).map((h, i) => (
                <tr key={i}>
                  <td style={S.td}>{h.hsn}</td>
                  <td style={{ ...S.td, textAlign: 'right' }}>{money(h.taxable)}</td>
                  {split ? (
                    <>
                      <td style={{ ...S.td, textAlign: 'right' }}>{h.gstRate / 2}%</td><td style={{ ...S.td, textAlign: 'right' }}>{money(h.tax / 2)}</td>
                      <td style={{ ...S.td, textAlign: 'right' }}>{h.gstRate / 2}%</td><td style={{ ...S.td, textAlign: 'right' }}>{money(h.tax / 2)}</td>
                    </>
                  ) : (
                    <><td style={{ ...S.td, textAlign: 'right' }}>{h.gstRate}%</td><td style={{ ...S.td, textAlign: 'right' }}>{money(h.tax)}</td></>
                  )}
                  <td style={{ ...S.td, textAlign: 'right', borderRight: 'none' }}>{money(h.tax)}</td>
                </tr>
              ))}
              <tr style={{ borderTop: B, fontWeight: 700 }}>
                <td style={{ ...S.td, textAlign: 'right' }}>Total</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{money(bill.taxableTotal)}</td>
                {split ? (
                  <><td style={S.td} /><td style={{ ...S.td, textAlign: 'right' }}>{money(bill.taxTotal / 2)}</td><td style={S.td} /><td style={{ ...S.td, textAlign: 'right' }}>{money(bill.taxTotal / 2)}</td></>
                ) : (<><td style={S.td} /><td style={{ ...S.td, textAlign: 'right' }}>{money(bill.taxTotal)}</td></>)}
                <td style={{ ...S.td, textAlign: 'right', borderRight: 'none' }}>{money(bill.taxTotal)}</td>
              </tr>
            </tbody>
          </table>
        )}
        {!isPo && !noTax && (
          <div style={{ borderTop: B, padding: '3px 5px' }}>
            Tax Amount (in words) : <b>{amountInWords(bill.taxTotal)}</b>
          </div>
        )}

        {bill.notes && (
          <div style={{ borderTop: B, padding: '3px 5px' }}>
            <span style={S.label}>Remarks: </span><span style={{ whiteSpace: 'pre-line' }}>{bill.notes}</span>
          </div>
        )}

        {/* Footer: declaration + bank (invoices), signatory. */}
        <table style={{ width: '100%', borderCollapse: 'collapse', borderTop: B }}>
          <tbody>
            <tr>
              <td style={{ width: '50%', padding: '3px 5px', verticalAlign: 'top', borderRight: B }}>
                {!isPo && c.pan && <div>Company&apos;s PAN : <b>{c.pan}</b></div>}
                {c.terms && (
                  <>
                    <div style={{ textDecoration: 'underline' }}>Declaration</div>
                    <div style={{ whiteSpace: 'pre-line', fontSize: 10 }}>{c.terms}</div>
                  </>
                )}
              </td>
              <td style={{ width: '50%', padding: 0, verticalAlign: 'top' }}>
                {!isPo && (c.bankName || c.bankAccount) && (
                  <div style={{ padding: '3px 5px', fontSize: 10 }}>
                    <div>Company&apos;s Bank Details</div>
                    {c.bankHolder && <div>A/c Holder&apos;s Name : <b>{c.bankHolder}</b></div>}
                    {c.bankName && <div>Bank Name : <b>{c.bankName}</b></div>}
                    {c.bankAccount && <div>A/c No. : <b>{c.bankAccount}</b></div>}
                    {c.bankBranchIfsc && <div>Branch &amp; IFS Code : <b>{c.bankBranchIfsc}</b></div>}
                  </div>
                )}
                <div style={{ borderTop: !isPo && (c.bankName || c.bankAccount) ? B : 'none', padding: '3px 5px', textAlign: 'right', height: 62, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div style={S.strong}>for {c.name}</div>
                  <div>Authorised Signatory</div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div style={{ textAlign: 'center', marginTop: 4, fontSize: 10 }}>
        {c.jurisdiction && <div>{c.jurisdiction}</div>}
        <div>This is a Computer Generated {isPo ? 'Document' : 'Invoice'}</div>
      </div>
    </div>
  );
});

export default BillTemplate;
