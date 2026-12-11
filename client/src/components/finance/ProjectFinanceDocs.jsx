import { useEffect, useState } from 'react';
import FinanceDocumentsPanel from './FinanceDocumentsPanel';
import { financeDocsApi } from '../../api/financeDocsApi';
import useAuth from '../../hooks/useAuth';
import { ROLES } from '../../config/roles';

/**
 * Finance documents of one project / site (client POs, invoices - including those released from
 * procurement - vendor POs and bills). Shown only to users who can open Finance documents.
 */
export default function ProjectFinanceDocs({ projectId, siteId }) {
  const { user } = useAuth();
  const [options, setOptions] = useState(null);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    financeDocsApi.filters().then(setOptions).catch(() => setDenied(true));
  }, []);
  if (denied) return <p className="text-sm text-ink-muted">Finance documents (client POs, invoices) are visible to Admin and Finance.</p>;
  if (!options) return null;
  return (
    <FinanceDocumentsPanel
      scope={{ clientId: '', projectId: projectId ? String(projectId) : '', siteId: siteId ? String(siteId) : '' }}
      search=""
      options={options}
      canManage={[ROLES.ADMIN, ROLES.FINANCE].includes(user?.role)}
    />
  );
}
