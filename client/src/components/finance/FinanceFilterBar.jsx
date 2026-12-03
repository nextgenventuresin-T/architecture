import { useMemo } from 'react';
import { Search, X } from 'lucide-react';
import SearchableSelect from '../ui/SearchableSelect';

/**
 * Finance-wide filter: Client -> Project -> Site, plus a free-text search. Every tab reads
 * these, so the whole Finance page can be narrowed to one client, project or site.
 */
export default function FinanceFilterBar({ options, value, onChange, search, onSearch }) {
  const { clients = [], projects = [], sites = [] } = options || {};
  const projectOptions = useMemo(
    () => (value.clientId ? projects.filter((p) => String(p.clientId) === String(value.clientId)) : projects),
    [projects, value.clientId]
  );
  const siteOptions = useMemo(
    () => (value.projectId
      ? sites.filter((s) => String(s.projectId) === String(value.projectId))
      : sites.filter((s) => projectOptions.some((p) => String(p.id) === String(s.projectId)))),
    [sites, value.projectId, projectOptions]
  );
  const active = value.clientId || value.projectId || value.siteId || search;
  const cls = 'h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-800';

  return (
    <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 shadow-sm sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.3fr_auto]">
      <SearchableSelect aria-label="Filter by client" className={cls} value={value.clientId || ''}
        onChange={(e) => onChange({ clientId: e.target.value, projectId: '', siteId: '' })}>
        <option value="">All clients</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </SearchableSelect>
      <SearchableSelect aria-label="Filter by project" className={cls} value={value.projectId || ''}
        onChange={(e) => {
          const p = projects.find((x) => String(x.id) === e.target.value);
          onChange({ clientId: p?.clientId ? String(p.clientId) : value.clientId, projectId: e.target.value, siteId: '' });
        }}>
        <option value="">All projects</option>
        {projectOptions.map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ''}{p.name}</option>)}
      </SearchableSelect>
      <SearchableSelect aria-label="Filter by site" className={cls} value={value.siteId || ''}
        onChange={(e) => {
          const s = sites.find((x) => String(x.id) === e.target.value);
          const p = s ? projects.find((x) => String(x.id) === String(s.projectId)) : null;
          onChange({
            clientId: p?.clientId ? String(p.clientId) : value.clientId,
            projectId: s ? String(s.projectId) : value.projectId,
            siteId: e.target.value,
          });
        }}>
        <option value="">All sites</option>
        {siteOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </SearchableSelect>
      <label className="relative block">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input type="search" value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search client, project, site, reference…"
          aria-label="Search finance" className={`${cls} pl-8`} />
      </label>
      <button type="button" disabled={!active}
        onClick={() => { onChange({ clientId: '', projectId: '', siteId: '' }); onSearch(''); }}
        className="inline-flex h-9 items-center justify-center gap-1 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40">
        <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear
      </button>
    </div>
  );
}
