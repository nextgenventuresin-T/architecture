import { useRef, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import Modal from '../../ui/Modal';
import Button from '../../ui/Button';
import Alert from '../../ui/Alert';
import BillTemplate from './BillTemplate';
import DocumentActions from './DocumentActions';
import { financeDocsApi } from '../../../api/financeDocsApi';

/** View a bill as it prints, then Download PDF / Print / WhatsApp / E-mail / Edit / Delete. */
export default function BillPreviewModal({ bill, onClose, onEdit, onDelete, canManage = true, createLink }) {
  const ref = useRef(null);
  const [error, setError] = useState(null);
  return (
    <Modal isOpen onClose={onClose} size="2xl" title={`${bill.kindLabel} ${bill.billNumber}`}
      description={[bill.party?.name, bill.projectName, bill.siteName].filter(Boolean).join(' · ')}
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <DocumentActions targetRef={ref} fileName={`${bill.kindLabel} ${bill.billNumber}`}
            createLink={createLink || (canManage ? () => financeDocsApi.shareBill(bill.id) : null)}
            recipient={{ phone: bill.party?.phone, email: bill.party?.email, name: bill.party?.name }}
            subject={`${bill.kindLabel} ${bill.billNumber} from ${bill.company?.name || 'us'}`} onError={setError} />
          {canManage && (
            <div className="flex gap-2">
              {onEdit && <Button size="sm" variant="secondary" onClick={() => onEdit(bill)}><Pencil className="h-4 w-4" aria-hidden="true" /> Edit</Button>}
              {onDelete && <Button size="sm" variant="ghost" onClick={() => onDelete(bill)}><Trash2 className="h-4 w-4" aria-hidden="true" /> Delete</Button>}
            </div>
          )}
        </div>
      )}>
      {error && <Alert tone="error" className="mb-3">{error}</Alert>}
      <div className="overflow-auto rounded-lg border border-line bg-slate-100 p-3">
        <div className="mx-auto w-[794px] shadow-sm"><BillTemplate ref={ref} bill={bill} /></div>
      </div>
    </Modal>
  );
}
