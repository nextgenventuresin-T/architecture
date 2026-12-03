import { forwardRef } from 'react';
import { amountInWords } from '../../../utils/amountInWords';
import { fmtDocDate } from './BillTemplate';

/** Printable monthly payslip (A4 width, inline styles so the PDF is identical everywhere). */
const money = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const monthLabel = (ym) => {
  if (!ym) return '';
  const [y, m] = String(ym).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
};

const B = '1px solid #000';
const cell = { border: B, padding: '4px 6px', verticalAlign: 'top' };
const head = { ...cell, fontWeight: 700, background: '#e8e8e8' };

const PayslipTemplate = forwardRef(function PayslipTemplate({ payslip }, ref) {
  const c = payslip.company || {};
  const e = payslip.employee || {};
  const ern = payslip.earnings || {};
  const ded = payslip.deductions || {};
  const earnRows = [['Basic', ern.basic], ['HRA', ern.hra], ['Conveyance', ern.conveyance], ['Special Allowance', ern.special], ['Other Allowance', ern.other]];
  const dedRows = [['EPF', ded.epf], ['ESIC', ded.esic], ['TDS', ded.tds], ['Salary Advance', ded.advance], ['Professional Tax', ded.pt]];
  const info = [
    ['Employee Name', e.name], ['Employee Code', e.code],
    ['Designation', e.designation], ['Function', e.function],
    ['Date of Joining', fmtDocDate(e.joiningDate)], ['UAN', e.uan],
    ['PF No.', e.pfNo], ['ESIC No.', e.esicNo],
    ['PAN', e.pan], ['Bank Name', e.bankName],
    ['Bank A/c No.', e.bankAccount], ['IFSC', e.bankIfsc],
    ['Days in Month', payslip.daysInMonth], ['LOP Days', payslip.lopDays],
    ['Paid Days', payslip.paidDays], ['Pay Status', payslip.status === 'paid' ? `Paid${payslip.paidOn ? ` on ${fmtDocDate(payslip.paidOn)}` : ''}` : 'Due'],
  ];
  const pairs = [];
  for (let i = 0; i < info.length; i += 2) pairs.push([info[i], info[i + 1]]);

  return (
    <div ref={ref} style={{ width: 794, padding: 28, background: '#fff', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif', fontSize: 11.5, lineHeight: 1.4, boxSizing: 'border-box' }}>
      <div style={{ textAlign: 'center', borderBottom: '2px solid #000', paddingBottom: 6, marginBottom: 8 }}>
        <div style={{ fontSize: 17, fontWeight: 700 }}>{c.name}</div>
        {c.address && <div style={{ whiteSpace: 'pre-line', fontSize: 10.5 }}>{String(c.address).replace(/\n/g, ', ')}</div>}
        {(c.gstin || c.udyam) && <div style={{ fontSize: 10 }}>{[c.gstin && `GSTIN: ${c.gstin}`, c.udyam && `UDYAM: ${c.udyam}`].filter(Boolean).join('  |  ')}</div>}
      </div>
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
        Payslip for the month of {monthLabel(payslip.month)}
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 10 }}>
        <tbody>
          {pairs.map(([a, b], i) => (
            <tr key={i}>
              <td style={{ ...cell, width: '19%', fontWeight: 600 }}>{a[0]}</td>
              <td style={{ ...cell, width: '31%' }}>{a[1] ?? ''}</td>
              <td style={{ ...cell, width: '19%', fontWeight: 600 }}>{b ? b[0] : ''}</td>
              <td style={{ ...cell, width: '31%' }}>{b ? (b[1] ?? '') : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={{ ...head, textAlign: 'left' }}>Earnings</th>
            <th style={{ ...head, textAlign: 'right', width: '18%' }}>Amount (₹)</th>
            <th style={{ ...head, textAlign: 'left' }}>Deductions</th>
            <th style={{ ...head, textAlign: 'right', width: '18%' }}>Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          {earnRows.map((r, i) => (
            <tr key={r[0]}>
              <td style={cell}>{r[0]}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{money(r[1])}</td>
              <td style={cell}>{dedRows[i][0]}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{money(dedRows[i][1])}</td>
            </tr>
          ))}
          <tr style={{ fontWeight: 700 }}>
            <td style={head}>Total Earnings</td>
            <td style={{ ...head, textAlign: 'right' }}>{money(payslip.totalEarnings)}</td>
            <td style={head}>Total Deductions</td>
            <td style={{ ...head, textAlign: 'right' }}>{money(payslip.totalDeductions)}</td>
          </tr>
        </tbody>
      </table>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 10 }}>
        <tbody>
          <tr>
            <td style={{ ...head, width: '30%', fontSize: 13 }}>Net Pay</td>
            <td style={{ ...cell, fontWeight: 700, fontSize: 13 }}>₹ {money(payslip.netPay)}</td>
          </tr>
          <tr>
            <td style={{ ...cell, fontWeight: 600 }}>Net Pay (in words)</td>
            <td style={cell}>{amountInWords(payslip.netPay, 'Rupees')}</td>
          </tr>
        </tbody>
      </table>
      {payslip.notes && <div style={{ marginTop: 8 }}><b>Remarks:</b> {payslip.notes}</div>}

      <div style={{ marginTop: 34, display: 'flex', justifyContent: 'space-between', fontSize: 10.5 }}>
        <div>Employee Signature</div>
        <div style={{ textAlign: 'right' }}><b>for {c.name}</b><br /><br />Authorised Signatory</div>
      </div>
      <div style={{ textAlign: 'center', marginTop: 14, fontSize: 9.5, color: '#444' }}>
        This is a computer generated payslip.
      </div>
    </div>
  );
});

export default PayslipTemplate;
