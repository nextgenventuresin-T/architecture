import { useEffect, useState } from 'react';
import { Building2, Save, Plus, Trash2 } from 'lucide-react';
import { Card } from '../ui/Card';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Skeleton from '../ui/Skeleton';
import { InputField, TextAreaField } from '../ui/Field';
import { financeDocsApi } from '../../api/financeDocsApi';
import { toApiError } from '../../api/axiosClient';

const FIELDS = [
  ['name', 'Company name', 'input', true],
  ['branch', 'Branch / state (e.g. PB, HR, RJ)', 'input'],
  ['gstin', 'GSTIN / UIN', 'input'],
  ['address', 'Address', 'textarea'],
  ['stateName', 'State name', 'input'],
  ['stateCode', 'State code', 'input'],
  ['email', 'E-mail', 'input'],
  ['phone', 'Phone', 'input'],
  ['udyam', 'UDYAM no.', 'input'],
  ['bankHolder', "A/c holder's name", 'input'],
  ['bankName', 'Bank name', 'input'],
  ['bankAccount', 'A/c no.', 'input'],
  ['bankBranchIfsc', 'Branch & IFS code', 'input'],
  ['invoicePrefix', 'Invoice number prefix', 'input'],
  ['poPrefix', 'Purchase order number prefix', 'input'],
  ['jurisdiction', 'Jurisdiction line', 'input'],
  ['terms', 'Declaration / terms & conditions', 'textarea'],
];

/** COMPANY DETAILS - what is printed on invoices and purchase orders, editable any time. */
export default function CompanyProfilesPanel({ canManage = true }) {
  const [profiles, setProfiles] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [values, setValues] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    financeDocsApi.companies()
      .then((list) => { setProfiles(list); if (list[0]) { setActiveId(list[0].id); setValues(list[0]); } })
      .catch((e) => setBanner({ tone: 'error', message: toApiError(e).message }))
      .finally(() => setLoading(false));
  }, []);

  const pick = (p) => { setActiveId(p.id); setValues(p); setErrors({}); setBanner(null); };
  const set = (k) => (e) => { setValues((v) => ({ ...v, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };

  const startNew = () => { setActiveId('new'); setValues({ name: '' }); setErrors({}); setBanner(null); };
  async function remove() {
    const p = profiles.find((x) => x.id === activeId);
    if (!p || !window.confirm(`Delete ${p.label || p.name}? This only works if no invoice uses it.`)) return;
    try {
      await financeDocsApi.deleteCompany(p.id);
      const rest = profiles.filter((x) => x.id !== p.id);
      setProfiles(rest);
      if (rest[0]) pick(rest[0]);
      setBanner({ tone: 'success', message: `${p.label || p.name} deleted.` });
    } catch (e) { setBanner({ tone: 'error', message: toApiError(e).message }); }
  }

  async function save() {
    setSaving(true); setBanner(null);
    try {
      const payload = Object.fromEntries(FIELDS.map(([k]) => [k, values[k] ?? null]));
      const isNew = activeId === 'new';
      const fresh = isNew ? await financeDocsApi.createCompany(payload) : await financeDocsApi.updateCompany(activeId, payload);
      setProfiles((list) => (isNew ? [...list, fresh] : list.map((p) => (p.id === fresh.id ? fresh : p))));
      setActiveId(fresh.id);
      setValues(fresh);
      setBanner({ tone: 'success', message: `${fresh.name} saved. New invoices and purchase orders use these details.` });
    } catch (e) {
      const err = toApiError(e);
      if (err.details) setErrors(err.details);
      setBanner({ tone: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Card className="p-4"><Skeleton className="h-64 w-full" /></Card>;
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-800">Company Details</h2>
          <p className="text-xs text-slate-500">Printed on invoices and purchase orders. Pick the company (GST registration) on each invoice. Add one for every GSTIN you bill from.</p>
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">
          {profiles.map((p) => (
            <button key={p.id} type="button" onClick={() => pick(p)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${p.id === activeId ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" /> {p.label || p.name}
            </button>
          ))}
          {canManage && (
            <button type="button" onClick={startNew}
              className={`flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium ${activeId === 'new' ? 'bg-white text-slate-900 shadow-sm' : 'text-brand-700'}`}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add company
            </button>
          )}
        </div>
      </div>
      {banner && <Alert tone={banner.tone}>{banner.message}</Alert>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {FIELDS.map(([k, label, kind, required]) => (kind === 'textarea' ? (
          <TextAreaField key={k} label={label} rows={k === 'terms' ? 4 : 3} value={values[k] || ''} onChange={set(k)}
            disabled={!canManage} className="sm:col-span-2" />
        ) : (
          <InputField key={k} label={label} required={required} value={values[k] || ''} onChange={set(k)}
            error={errors[k] || (k === 'name' ? errors.name : undefined)} disabled={!canManage} />
        )))}
      </div>
      {canManage && (
        <div className="flex justify-between gap-2">
          {activeId !== 'new' ? <Button variant="ghost" onClick={remove}><Trash2 className="h-4 w-4" aria-hidden="true" /> Delete company</Button> : <span />}
          <Button onClick={save} disabled={saving}><Save className="h-4 w-4" aria-hidden="true" /> {saving ? 'Saving…' : activeId === 'new' ? 'Add company' : 'Save company details'}</Button>
        </div>
      )}
    </Card>
  );
}
