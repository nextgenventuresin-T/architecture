import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Printer, FileText } from 'lucide-react';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import { financeDocsApi, saveBlob } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';
import BillTemplate from './docs/BillTemplate';
import DocumentActions from './docs/DocumentActions';

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

/**
 * View finance documents one by one: PDF / image shown inline, Previous / Next through the
 * list, Download and Print. Files are fetched with the signed-in user's token.
 */
export default function DocumentViewerModal({ docs, index, onIndex, onClose }) {
  const doc = index != null ? docs[index] : null;
  const [blob, setBlob] = useState(null);
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [bill, setBill] = useState(null);
  const billRef = useRef(null);

  // A bill made in the ERP is shown in its printed format instead of a file.
  useEffect(() => {
    setBill(null);
    if (!doc?.billId) return undefined;
    let alive = true;
    setLoading(true);
    financeDocsApi.bill(doc.billId)
      .then((b) => alive && setBill(b))
      .catch((e) => alive && setError(toApiError(e)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [doc?.billId]);

  useEffect(() => {
    setBlob(null); setError(null);
    if (!doc?.hasFile || doc?.billId) { setUrl(null); return undefined; }
    let alive = true;
    let objectUrl = null;
    setLoading(true);
    financeDocsApi.documentFile(doc.id)
      .then((b) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(b);
        setBlob(b); setUrl(objectUrl);
      })
      .catch((e) => alive && setError(toApiError(e)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [doc?.id, doc?.hasFile]);

  if (!doc) return null;
  const type = doc.fileType || blob?.type || '';
  const isPdf = type.includes('pdf');
  const isImage = type.startsWith('image/');

  function print() {
    if (!url) return;
    const w = window.open(url, '_blank');
    if (w) w.addEventListener('load', () => { try { w.print(); } catch { /* the viewer prints */ } });
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="2xl"
      title={`${doc.docTypeLabel}${doc.docNumber ? ` · ${doc.docNumber}` : ''}`}
      description={[doc.clientName, doc.projectName, doc.siteName, doc.docDate ? String(doc.docDate).slice(0, 10) : null,
        doc.amount != null ? inr(doc.amount) : null].filter(Boolean).join(' · ')}
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={index <= 0} onClick={() => onIndex(index - 1)}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Previous
            </Button>
            <span className="text-xs text-ink-subtle">{index + 1} of {docs.length}</span>
            <Button variant="secondary" size="sm" disabled={index >= docs.length - 1} onClick={() => onIndex(index + 1)}>
              Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          {doc.billId ? (bill && (
            <DocumentActions targetRef={billRef} fileName={`${bill.kindLabel} ${bill.billNumber}`}
              createLink={() => financeDocsApi.shareBill(bill.id)}
              recipient={{ phone: bill.party?.phone, email: bill.party?.email, name: bill.party?.name }}
              subject={`${bill.kindLabel} ${bill.billNumber} from ${bill.company?.name || 'us'}`}
              onError={(m) => setError(m ? { message: m } : null)} />
          )) : (
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={!url} onClick={print}><Printer className="h-4 w-4" aria-hidden="true" /> Print</Button>
            <Button size="sm" disabled={!blob} onClick={() => saveBlob(blob, doc.fileName)}><Download className="h-4 w-4" aria-hidden="true" /> Download</Button>
          </div>
          )}
        </div>
      )}
    >
      {error && <Alert tone="error" className="mb-3">{error.message}</Alert>}
      {doc.billId ? (
        bill ? (
          <div className="max-h-[70vh] overflow-auto rounded-lg border border-line bg-slate-100 p-3">
            <div className="mx-auto w-[794px] shadow-sm"><BillTemplate ref={billRef} bill={bill} /></div>
          </div>
        ) : <div className="h-[70vh] animate-pulse rounded-lg bg-slate-100" />
      ) : !doc.hasFile ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center text-sm text-ink-subtle">
          <FileText className="h-10 w-10" aria-hidden="true" />
          No file attached to this document. {doc.notes ? `Notes: ${doc.notes}` : ''}
        </div>
      ) : loading || !url ? (
        <div className="h-[70vh] animate-pulse rounded-lg bg-slate-100" />
      ) : isPdf ? (
        <iframe title={doc.fileName} src={url} className="h-[70vh] w-full rounded-lg border border-line" />
      ) : isImage ? (
        <div className="flex max-h-[70vh] justify-center overflow-auto rounded-lg border border-line bg-slate-50">
          <img src={url} alt={doc.fileName} className="max-w-full object-contain" />
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-ink-subtle">
          <FileText className="h-10 w-10" aria-hidden="true" />
          {doc.fileName} can't be shown in the browser - use Download to open it.
        </div>
      )}
    </Modal>
  );
}
