import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { Download, Printer, FileX2 } from 'lucide-react';
import BillTemplate from '../../components/finance/docs/BillTemplate';
import PayslipTemplate, { monthLabel } from '../../components/finance/docs/PayslipTemplate';
import { elementToPdfBlob, printPdfBlob, safeFileName } from '../../utils/pdfExport';
import { saveBlob } from '../../api/financeDocsApi';

const baseURL = import.meta.env.VITE_API_BASE_URL || '/api';

/** A shared invoice / purchase order / payslip, opened from a WhatsApp or e-mail link (no sign-in). */
export default function SharedDocumentPage() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true });
  const [busy, setBusy] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    axios.get(`${baseURL}/public/share/${encodeURIComponent(token)}`)
      .then((r) => setState({ data: r.data.data }))
      .catch((e) => setState({ error: e.response?.data?.error?.message || 'This link could not be opened. Check your connection and try again.' }));
  }, [token]);

  const d = state.data;
  const title = d?.kind === 'bill' ? `${d.bill.kindLabel} ${d.bill.billNumber}` : d ? `Payslip ${d.payslip.employee.name} ${monthLabel(d.payslip.month)}` : 'Document';
  useEffect(() => { document.title = title; }, [title]);

  const run = async (key, fn) => { setBusy(key); try { await fn(await elementToPdfBlob(ref.current)); } finally { setBusy(null); } };

  if (state.loading) return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">Opening…</div>;
  if (state.error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <FileX2 className="h-10 w-10 text-slate-400" aria-hidden="true" />
        <p className="max-w-sm text-sm text-slate-700">{state.error}</p>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-slate-100">
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 shadow-sm">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-900">{title}</p>
          <p className="text-xs text-slate-500">Link valid until {new Date(d.expiresAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" disabled={!!busy} onClick={() => run('print', printPdfBlob)}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 hover:bg-slate-50 disabled:opacity-50">
            <Printer className="h-4 w-4" aria-hidden="true" /> {busy === 'print' ? 'Preparing…' : 'Print'}
          </button>
          <button type="button" disabled={!!busy} onClick={() => run('dl', (b) => saveBlob(b, `${safeFileName(title)}.pdf`))}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-sm text-white hover:bg-slate-800 disabled:opacity-50">
            <Download className="h-4 w-4" aria-hidden="true" /> {busy === 'dl' ? 'Preparing…' : 'Download PDF'}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto p-3 sm:p-6">
        <div className="mx-auto w-[794px] bg-white shadow">
          {d.kind === 'bill' ? <BillTemplate ref={ref} bill={d.bill} /> : <PayslipTemplate ref={ref} payslip={d.payslip} />}
        </div>
      </div>
    </div>
  );
}
