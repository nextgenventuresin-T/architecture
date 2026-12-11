import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, Copy, Layers, ChevronDown, ChevronUp } from 'lucide-react';
import PageHeader from '../../../components/layout/PageHeader';
import { Card, CardHeader, CardBody } from '../../../components/ui/Card';
import Button from '../../../components/ui/Button';
import Alert from '../../../components/ui/Alert';
import { InputField, SelectField, TextAreaField } from '../../../components/ui/Field';
import MultiCheckSelect from '../../../components/ui/MultiCheckSelect';
import { procurementApi } from '../../../api/procurementApi';
import { projectsApi } from '../../../api/projectsApi';
import { tasksApi } from '../../../api/tasksApi';
import { materialsApi } from '../../../api/materialsApi';
import { MATERIAL_UNITS } from '../../../utils/materialOptions';
import { toolApi } from '../../../api/toolApi';
import { vendorApi } from '../../../api/vendorApi';
import { toApiError } from '../../../api/axiosClient';
import useAuth from '../../../hooks/useAuth';
import { ROLES, isPmRole } from '../../../config/roles';
import { formatCurrency } from '../../../utils/format';
import { PRIORITIES } from '../../../utils/procurementOptions';
import { isLiquidMaterial, isLitreUnit, formatLitres } from '../../../utils/liquidUnits';

const today = () => new Date().toISOString().slice(0, 10);
let rowSeq = 0;

/** Flows a multi-item request can use, by who is raising it. */
const ADMIN_FLOWS = [
  { value: 'vendor_central', label: 'Vendor → Central Warehouse', hint: 'Buy from vendors into the company Central Warehouse.' },
  { value: 'vendor_site', label: 'Vendor → Site (direct)', hint: 'Vendors deliver straight to the project site / its contractor (or a PM-run Site Store).' },
  { value: 'central_site', label: 'Central Warehouse → Site', hint: 'Send company stock from the Central Warehouse to a project site. Stock leaves Central when you dispatch and is added at the site when it is received.' },
];
const REQUESTER_FLOWS = [
  { value: 'central_contractor', label: 'From Central Warehouse', hint: 'Request several items from the company Central Warehouse.' },
  { value: 'contractor_contractor', label: 'From other contractors', hint: 'Each item can come from a different contractor.' },
  { value: 'supplier_contractor', label: 'From an outside supplier', hint: 'Buy from vendors; each item can have its own vendor.' },
];

const isVendorFlow = (flow) => ['vendor_central', 'vendor_site', 'supplier_contractor'].includes(flow);
const hasLinks = (flow) => flow !== 'vendor_central';
/** Central Warehouse -> Site: no purchase price (company stock); machines are owned-unit allocations. */
const materialsOnly = (flow) => flow === 'central_site';

function newRow(defaults) {
  rowSeq += 1;
  return {
    key: `row-${rowSeq}`,
    item_type: 'material',
    // Part / all of the line sold to a trading client (optional).
    sale_quantity: '',
    sale_rate: '',
    material_id: '',
    tool_id: '',
    quantity: '',
    unit: '',
    litres_per_unit: '',
    // Sub-unit material: quantity bought in the purchase unit, and sub-units in one.
    purchase_quantity: '',
    sub_unit: '', // sub-unit picked for a material that has none yet
    rate: '',
    transport_cost: '',
    vendor_id: defaults.vendor_id || '',
    source_contractor_id: defaults.source_contractor_id || '',
    project_id: defaults.project_id || '',
    site_id: defaults.site_id || '',
    task_id: defaults.task_id || '',
    subtask_id: defaults.subtask_id || '',
    excess_reason: '',
    tool_mode: 'to_be_purchased',
    rental_days: '',
    rental_start_date: today(),
    showLinks: false,
  };
}

function lastDay(from, days) {
  const n = Math.floor(Number(days));
  if (!from || !(n >= 1)) return '';
  const d = new Date(from);
  d.setDate(d.getDate() + n - 1);
  return d.toISOString().slice(0, 10);
}

/**
 * One procurement request with MANY materials / machines. Each line keeps its own
 * quantity, cost, vendor or source contractor, and Project / Site / Task / Subtask;
 * header values are only defaults for new lines (and can be applied to all lines).
 * On save every line becomes an ordinary request in one batch, so approval, orders,
 * dispatch, vehicle-verified receiving and Finance all work exactly as for one item.
 */
export default function ProcurementBatchFormPage({ basePath = '/admin' }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = user?.role;
  const isRequester = role === ROLES.CONTRACTOR || isPmRole(role);
  const modulePath = basePath === '/admin' ? '/admin/procurement' : basePath;
  const flows = isRequester ? REQUESTER_FLOWS : ADMIN_FLOWS;

  const [flow, setFlow] = useState(flows[0].value);
  const [defaults, setDefaults] = useState({
    project_id: '', site_id: '', task_id: '', subtask_id: '', vendor_id: '', source_contractor_id: '',
    // Several tasks at once ([] = all tasks of the project / site).
    task_ids: [],
    // Subtasks of those tasks, as "taskId:subtaskId" ([] = all their subtasks).
    subtask_ids: [],
  });
  const [header, setHeader] = useState({
    required_date: '', priority: 'medium', notes: '',
    vehicle_number: '', driver_name: '', driver_phone: '', challan_number: '',
  });
  const [rows, setRows] = useState(() => [newRow({})]);
  // Optional: some of this material is sold to a trading client (invoice released later from the request).
  const [tradingClientId, setTradingClientId] = useState('');
  const [tradingClients, setTradingClients] = useState([]);
  const [rowErrors, setRowErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [saving, setSaving] = useState(null);

  // Master lists
  const [projects, setProjects] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [tools, setTools] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [contractors, setContractors] = useState([]);

  useEffect(() => {
    const projectsLoad = isPmRole(role)
      ? procurementApi.lookups().then((d) => d.projects ?? [])
      : projectsApi.listAll();
    projectsLoad.then(setProjects).catch(() => setProjects([]));
    materialsApi.listAll().then(setMaterials).catch(() => setMaterials([]));
    toolApi.listAll().then(setTools).catch(() => setTools([]));
    vendorApi.listAll({ status: 'active' }).then(setVendors).catch(() => setVendors([]));
    procurementApi.lookups().then((d) => setContractors(d.contractors ?? [])).catch(() => setContractors([]));
    // Roles that cannot sell get a 403 here: the section simply stays hidden.
    procurementApi.tradingOptions().then((o) => setTradingClients(o.tradingClients ?? [])).catch(() => setTradingClients([]));
  }, [role]);

  // Per-project / per-task lookups, loaded on demand and shared by all lines.
  const [cache, setCache] = useState({ sites: {}, tasks: {}, planMat: {}, planTool: {} });
  const inflight = useRef(new Set());
  const ensure = useCallback((bucket, key, loader) => {
    const id = `${bucket}:${key}`;
    if (inflight.current.has(id)) return;
    inflight.current.add(id);
    loader()
      .then((data) => setCache((c) => ({ ...c, [bucket]: { ...c[bucket], [key]: data } })))
      .catch(() => setCache((c) => ({ ...c, [bucket]: { ...c[bucket], [key]: [] } })));
  }, []);

  const linkSets = useMemo(() => [defaults, ...rows], [defaults, rows]);
  useEffect(() => {
    for (const r of linkSets) {
      if (r.project_id) {
        ensure('sites', r.project_id, () => projectsApi.detail(r.project_id).then((d) => d.sites ?? []));
        const tk = `${r.project_id}:${r.site_id || ''}`;
        ensure('tasks', tk, () => tasksApi.list({ projectId: r.project_id, siteId: r.site_id || undefined }).then((d) => d ?? []));
      }
      if (r.task_id && isRequester) {
        const pk = `${r.task_id}:${r.subtask_id || 'direct'}`;
        ensure('planMat', pk, () => tasksApi.getPlannedMaterials(r.task_id, r.subtask_id || 'direct').then((d) => d ?? []));
        ensure('planTool', pk, () => tasksApi.getPlannedTools(r.task_id, r.subtask_id || 'direct').then((d) => d ?? []));
      }
    }
  }, [linkSets, ensure, isRequester]);

  const sitesOf = (r) => cache.sites[r.project_id] ?? [];
  const tasksOf = (r) => cache.tasks[`${r.project_id}:${r.site_id || ''}`] ?? [];
  const subtasksOf = (r) => tasksOf(r).find((t) => String(t.id) === String(r.task_id))?.subtasks ?? [];
  const planKey = (r) => `${r.task_id}:${r.subtask_id || 'direct'}`;
  const plannedMatsOf = (r) => (r.task_id ? cache.planMat[planKey(r)] ?? [] : []);
  const plannedToolsOf = (r) => (r.task_id ? cache.planTool[planKey(r)] ?? [] : []);

  // ------------------------------------------------------------- row editing
  const updateRow = (key, patch) => {
    setRows((list) => list.map((r) => {
      if (r.key !== key) return r;
      const next = { ...r, ...patch };
      if ('project_id' in patch) { next.site_id = ''; next.task_id = ''; next.subtask_id = ''; }
      if ('site_id' in patch) { next.task_id = ''; next.subtask_id = ''; }
      if ('task_id' in patch) next.subtask_id = '';
      if ('item_type' in patch) { next.material_id = ''; next.tool_id = ''; next.unit = ''; next.quantity = patch.item_type === 'tool' ? '1' : ''; next.purchase_quantity = ''; next.sub_unit = ''; }
      return next;
    }));
    setRowErrors((e) => {
      const copy = { ...e };
      delete copy[key];
      return copy;
    });
  };

  const setMaterial = (row, materialId) => {
    const mat = materials.find((m) => String(m.id) === String(materialId));
    const plan = plannedMatsOf(row).find((p) => String(p.materialId) === String(materialId));
    updateRow(row.key, {
      material_id: materialId,
      unit: mat?.unit || plan?.unit || '', // the material's own unit (kg / litre / nos)
      sub_unit: '',
      purchase_quantity: '',
      rate: row.rate || String(plan?.costPerUnit || mat?.procurement_rate || mat?.default_rate || ''),
    });
  };

  /** Units a material can be used in: the standard list plus units already in the catalogue. */
  const subUnitOptions = (mainUnit) => Array.from(new Set([...MATERIAL_UNITS, ...materials.flatMap((m) => [m.unit, m.purchaseUnit])]))
    .filter((u) => u && u.toLowerCase() !== String(mainUnit || '').toLowerCase())
    .sort((x, y) => x.localeCompare(y));

  const setTool = (row, toolId) => {
    const plan = plannedToolsOf(row).find((p) => String(p.toolId) === String(toolId));
    updateRow(row.key, {
      tool_id: toolId, unit: 'unit', quantity: row.quantity || '1',
      rental_days: String(plan?.plannedDays || row.rental_days || 1),
      rate: row.rate || (plan?.plannedRate ? String(plan.plannedRate) : ''),
    });
  };

  const addRow = () => setRows((list) => [...list, newRow(defaults)]);
  /** Ticked tasks (or every task of the project / site when "All tasks" is chosen). */
  const chosenTasks = () => {
    const all = tasksOf(defaults);
    return defaults.task_ids.length ? all.filter((t) => defaults.task_ids.includes(String(t.id))) : all;
  };
  /** Every subtask of the chosen tasks, as "taskId:subtaskId" options. */
  const subtaskOptions = () => {
    const tasks = chosenTasks();
    return tasks.flatMap((t) => (t.subtasks || []).map((st) => ({
      value: `${t.id}:${st.id}`,
      label: tasks.length > 1 ? `${t.name} › ${st.name}` : st.name,
    })));
  };
  /**
   * The lines to add: per chosen task, one per chosen subtask ("All subtasks" = each of
   * its subtasks); a task without subtasks gets one line for the task itself.
   */
  const linesToAdd = () => chosenTasks().flatMap((t) => {
    const subs = t.subtasks || [];
    if (!subs.length) return [{ task_id: String(t.id), subtask_id: '' }];
    const picked = defaults.subtask_ids.length
      ? subs.filter((st) => defaults.subtask_ids.includes(`${t.id}:${st.id}`))
      : subs;
    return picked.map((st) => ({ task_id: String(t.id), subtask_id: String(st.id) }));
  });
  const addLinesForTasks = () => {
    const links = linesToAdd();
    if (!links.length) return;
    setRows((list) => {
      // An untouched first line is replaced rather than left empty.
      const keep = list.filter((r) => r.material_id || r.tool_id || r.quantity);
      return [...keep, ...links.map((l) => newRow({ ...defaults, ...l }))];
    });
  };
  const setTaskIds = (ids) => setDefaults((d) => ({
    ...d, task_ids: ids, task_id: ids.length === 1 ? ids[0] : '', subtask_id: '', subtask_ids: [],
  }));
  const setSubtaskIds = (ids) => setDefaults((d) => {
    if (ids.length === 1) {
      const [taskId, subId] = ids[0].split(':');
      return { ...d, subtask_ids: ids, task_id: taskId, subtask_id: subId };
    }
    return { ...d, subtask_ids: ids, task_id: d.task_ids.length === 1 ? d.task_ids[0] : '', subtask_id: '' };
  });
  const duplicateRow = (row) => setRows((list) => {
    const i = list.findIndex((r) => r.key === row.key);
    rowSeq += 1;
    const copy = { ...row, key: `row-${rowSeq}`, material_id: '', tool_id: '' };
    return [...list.slice(0, i + 1), copy, ...list.slice(i + 1)];
  });
  const removeRow = (key) => setRows((list) => (list.length > 1 ? list.filter((r) => r.key !== key) : list));

  const setDefault = (field) => (e) => {
    const value = e.target.value;
    setDefaults((d) => {
      const next = { ...d, [field]: value };
      if (field === 'project_id') { next.site_id = ''; next.task_id = ''; next.subtask_id = ''; next.task_ids = []; next.subtask_ids = []; }
      if (field === 'site_id') { next.task_id = ''; next.subtask_id = ''; next.task_ids = []; next.subtask_ids = []; }
      if (field === 'task_id') next.subtask_id = '';
      return next;
    });
  };
  // Header defaults only fill NEW lines; this pushes them onto every existing line too.
  const applyDefaultsToAll = (fields) => setRows((list) => list.map((r) => {
    const patch = {};
    for (const f of fields) patch[f] = defaults[f];
    return { ...r, ...patch };
  }));

  // ----------------------------------------------------------- row analysis
  const analyse = (r) => {
    const isTool = r.item_type === 'tool';
    const qty = Number(r.quantity || 0);
    let unplanned = false;
    let overPlan = false;
    let plannedDays = null;
    if (isRequester && r.task_id) {
      if (isTool) {
        const plan = plannedToolsOf(r).find((p) => String(p.toolId) === String(r.tool_id));
        plannedDays = plan?.plannedDays || null;
        overPlan = Boolean(plan && ((plan.remainingQuantity != null && qty > plan.remainingQuantity)
          || (plan.plannedDays && Number(r.rental_days) > plan.plannedDays)));
      } else if (r.material_id) {
        const plan = plannedMatsOf(r).find((p) => String(p.materialId) === String(r.material_id));
        unplanned = !plan;
        const matRow = materials.find((m) => String(m.id) === String(r.material_id));
        const planQty = r.sub_unit && !matRow?.subUnit ? Number(r.purchase_quantity || 0) : qty;
        overPlan = Boolean(plan && planQty > Number(plan.remainingPlannedQuantity ?? Infinity));
      }
    }
    const mat = !isTool && r.material_id ? materials.find((m) => String(m.id) === String(r.material_id)) : null;
    const liquid = !isTool && Boolean(r.material_id) && isLiquidMaterial({ unit: r.unit || mat?.unit, category: mat?.category, name: mat?.name });
    const litreUnit = liquid && isLitreUnit(r.unit || mat?.unit);
    const totalLitres = liquid
      ? (litreUnit ? qty : (Number(r.litres_per_unit) > 0 && qty > 0 ? Number((qty * Number(r.litres_per_unit)).toFixed(3)) : null))
      : null;
    const transport = Number(r.transport_cost || 0);
    const lineTotal = qty * Number(r.rate || 0) * (isTool && r.tool_mode === 'rented' ? Number(r.rental_days || 1) : 1) + transport;
    // Sub-unit: the material's own (locked) or one picked on this line.
    const mainUnit = mat?.purchaseUnit || r.unit || '';
    const lockedSub = mat?.subUnit || '';
    // Only a vendor purchase records what was bought (and can pick a new sub-unit).
    const subUnit = !isTool && mat && isVendorFlow(flow) ? (lockedSub || r.sub_unit) : '';
    const pickingSub = Boolean(subUnit) && !lockedSub;
    const perMain = subUnit && Number(r.purchase_quantity) > 0 && qty > 0 ? Number((qty / Number(r.purchase_quantity)).toFixed(4)) : null;
    const perBought = perMain && Number(r.rate) > 0 ? Number((Number(r.rate) * perMain).toFixed(2)) : null;
    const subMat = subUnit ? { purchaseUnit: mainUnit } : null;
    return { isTool, unplanned, overPlan, plannedDays, transport, lineTotal, needsReason: unplanned || overPlan, liquid, litreUnit, totalLitres, subMat, perBought, mainUnit, lockedSub, subUnit, pickingSub, perMain };
  };

  const batchTotal = rows.reduce((s, r) => s + analyse(r).lineTotal, 0);
  const transportTotal = rows.reduce((s, r) => s + analyse(r).transport, 0);

  // ---------------------------------------------------------------- submit
  function validateRows() {
    const errs = {};
    rows.forEach((r) => {
      const e = {};
      const a = analyse(r);
      if (a.isTool ? !r.tool_id : !r.material_id) e.item = a.isTool ? 'Select a machine / tool.' : 'Select a material.';
      if (!(Number(r.quantity) > 0)) e.quantity = 'Enter a quantity.';
      if (a.subMat && !(Number(r.purchase_quantity) > 0)) e.purchase_quantity = `Enter the quantity in ${a.subMat.purchaseUnit}.`;
      if (r.transport_cost !== '' && !(Number(r.transport_cost) >= 0)) e.transport_cost = 'Enter a valid amount.';
      if (a.isTool && !(Number.isInteger(Number(r.quantity)) && Number(r.quantity) >= 1 && Number(r.quantity) <= 50)) e.quantity = 'Enter whole units (1 - 50).';
      if (hasLinks(flow) && !r.project_id) e.project_id = 'Select a project.';
      if (flow === 'central_site' && r.project_id && !r.site_id) e.site_id = 'Select the site it goes to.';
      if (isRequester && !r.task_id) e.task_id = 'Select the task.';
      if (flow === 'contractor_contractor' && !r.source_contractor_id) e.source_contractor_id = 'Select the source contractor.';
      if (a.isTool && isRequester) {
        if (!(Number(r.rental_days) >= 1)) e.rental_days = 'Days needed.';
        if (!r.rental_start_date) e.rental_start_date = 'Needed from.';
      }
      if (a.isTool && !isRequester && !materialsOnly(flow) && r.tool_mode === 'rented' && !(Number(r.rental_days) >= 1)) e.rental_days = 'Rental days.';
      if (a.needsReason && !r.excess_reason.trim()) e.excess_reason = a.unplanned ? 'Not planned for this task - give a reason.' : 'More than planned - give a reason.';
      if (Object.keys(e).length) errs[r.key] = e;
    });
    return errs;
  }

  function buildItem(r) {
    const a = analyse(r);
    const isTool = a.isTool;
    const vendor = vendors.find((v) => String(v.id) === String(r.vendor_id));
    const rate = r.rate !== '' ? Number(r.rate) : null;
    const base = {
      item_type: isTool ? 'tool' : 'material',
      material_id: !isTool ? Number(r.material_id) : null,
      tool_id: isTool ? Number(r.tool_id) : null,
      quantity: Number(r.quantity),
      unit: r.unit || (isTool ? 'unit' : undefined),
      required_date: header.required_date || null,
      priority: header.priority,
      notes: header.notes.trim() || null,
      excess_reason: r.excess_reason.trim() || null,
      // Freight quoted for this item; booked once, with its receipt (or the shared vehicle).
      transport_cost: r.transport_cost !== '' && Number(r.transport_cost) > 0 ? Number(r.transport_cost) : null,
      // Sub-unit material: quantity bought and the conversion (server works out the sub-units).
      ...(a.subMat && Number(r.purchase_quantity) > 0
        ? { purchase_quantity: Number(r.purchase_quantity), ...(a.pickingSub ? { sub_unit: r.sub_unit } : null) }
        : {}),
    };
    if (hasLinks(flow)) {
      Object.assign(base, {
        project_id: r.project_id ? Number(r.project_id) : null,
        site_id: r.site_id ? Number(r.site_id) : null,
        task_id: r.task_id ? Number(r.task_id) : null,
        subtask_id: r.task_id && r.subtask_id ? Number(r.subtask_id) : null,
      });
    }
    if (isTool) {
      if (isRequester) {
        Object.assign(base, {
          rental_days: Number(r.rental_days),
          rental_start_date: r.rental_start_date,
          rental_end_date: lastDay(r.rental_start_date, r.rental_days) || null,
        });
      } else if (materialsOnly(flow)) {
        // Central Warehouse -> Site: an owned machine is allocated, nothing is bought.
        Object.assign(base, { tool_procurement_type: 'purchased_owned' });
      } else {
        Object.assign(base, {
          tool_procurement_type: r.tool_mode,
          ...(r.tool_mode === 'rented'
            ? { rental_cost: rate, rental_days: Number(r.rental_days) || 1, rental_start_date: r.rental_start_date || null }
            : { estimated_rate: rate ?? 0, purchase_rate: rate }),
        });
      }
    } else if (rate != null) {
      Object.assign(base, {
        estimated_rate: rate,
        purchase_rate: rate,
        total_amount: Number((rate * Number(r.quantity)).toFixed(2)),
      });
    }
    const vendorFields = isVendorFlow(flow)
      ? { vendor_id: r.vendor_id ? Number(r.vendor_id) : null, supplier: vendor?.name || null, supplier_contact: vendor?.phone || null }
      : {};

    switch (flow) {
      case 'vendor_central':
        return {
          ...base, ...vendorFields, procurement_kind: 'central_purchase', source_type: 'supplier',
          vehicle_number: header.vehicle_number.trim() || null,
          driver_name: header.driver_name.trim() || null,
          driver_phone: header.driver_phone.trim() || null,
          challan_number: header.challan_number.trim() || null,
        };
      case 'vendor_site':
        return { ...base, ...vendorFields, procurement_kind: 'project_site' };
      case 'central_contractor':
        return { ...base, procurement_kind: 'contractor_supply', source_type: 'central_warehouse' };
      case 'central_site':
        // The receiving contractor / Site Store is resolved by the server from the site.
        return { ...base, procurement_kind: 'contractor_supply', source_type: 'central_warehouse' };
      case 'contractor_contractor':
        return { ...base, procurement_kind: 'internal_transfer', source_contractor_id: Number(r.source_contractor_id) };
      default: // supplier_contractor
        return { ...base, ...vendorFields, procurement_kind: 'contractor_supply', source_type: 'supplier' };
    }
  }

  async function save(status) {
    setFormError(null);
    const errs = validateRows();
    setRowErrors(errs);
    if (Object.keys(errs).length) {
      setFormError({ message: 'Some items need attention - check the highlighted lines.' });
      return;
    }
    setSaving(status);
    try {
      const result = await procurementApi.createBatch({
        flow, status, notes: header.notes.trim() || null,
        trading_client_id: tradingClientId ? Number(tradingClientId) : null,
        items: rows.map((r) => ({
          ...buildItem(r),
          ...(tradingClientId && Number(r.sale_quantity) > 0
            ? { sale_quantity: Number(r.sale_quantity), sale_rate: r.sale_rate !== '' ? Number(r.sale_rate) : null }
            : {}),
        })),
      });
      navigate(`${modulePath}/batch/${result.batch.id}`, { state: { flash: `${result.batch.number} created with ${result.items.length} item(s).` } });
    } catch (caught) {
      const apiError = toApiError(caught);
      // Server item errors come back as `items.<index>.<field>`.
      const mapped = {};
      Object.entries(apiError.details || {}).forEach(([k, msg]) => {
        const m = /^items\.(\d+)(?:\.(.+))?$/.exec(k);
        if (!m) return;
        const row = rows[Number(m[1])];
        if (!row) return;
        const field = m[2] || '_';
        const target = ['material_id', 'tool_id'].includes(field) ? 'item' : field;
        mapped[row.key] = { ...(mapped[row.key] || {}), [target]: msg };
      });
      setRowErrors(mapped);
      setFormError(apiError);
    } finally {
      setSaving(null);
    }
  }

  // ----------------------------------------------------------------- render
  const flowInfo = flows.find((f) => f.value === flow);
  const projectOptions = projects.map((p) => ({ value: String(p.id), label: p.code ? `${p.code} — ${p.name}` : p.name }));
  const vendorOptions = vendors.map((v) => ({ value: String(v.id), label: [v.name, v.city].filter(Boolean).join(' · ') }));
  const contractorOptions = contractors.map((c) => ({ value: String(c.id), label: c.name }));

  const itemOptions = (r) => {
    if (r.item_type === 'tool') {
      if (isRequester) {
        return plannedToolsOf(r).filter((t) => t.toolId).map((t) => ({
          value: String(t.toolId),
          label: `${t.toolName} — planned ${t.plannedQuantity}${t.plannedDays ? ` for ${t.plannedDays} day(s)` : ''}, ${t.remainingQuantity} left`,
        }));
      }
      return tools.map((t) => ({ value: String(t.id), label: `${t.name}${t.type ? ` (${t.type})` : ''}` }));
    }
    if (isRequester && r.task_id) {
      const planned = plannedMatsOf(r);
      return [
        ...planned.map((m) => ({ value: String(m.materialId), label: `⭐ ${m.materialName} — ${m.remainingPlannedQuantity} ${m.unit} left of plan` })),
        ...materials.filter((m) => !planned.some((p) => String(p.materialId) === String(m.id)))
          .map((m) => ({ value: String(m.id), label: `${m.name} (${m.unit}) — unplanned, needs Admin approval` })),
      ];
    }
    return materials.map((m) => ({ value: String(m.id), label: `${m.name} (${m.unit})` }));
  };

  const linkSummary = (r) => {
    const p = projects.find((x) => String(x.id) === String(r.project_id));
    const s = sitesOf(r).find((x) => String(x.id) === String(r.site_id));
    const t = tasksOf(r).find((x) => String(x.id) === String(r.task_id));
    const st = subtasksOf(r).find((x) => String(x.id) === String(r.subtask_id));
    return [p?.name, s?.name, t?.name, st?.name].filter(Boolean).join(' › ') || 'No project / task chosen';
  };

  return (
    <>
      <PageHeader
        title="New multi-item request"
        description="Request several materials and machines at once. Each item keeps its own quantity, cost, source and task."
        breadcrumbs={[{ label: 'Procurement', to: modulePath }, { label: 'New multi-item request' }]}
      />

      {formError && (
        <Alert tone="error" className="mb-4" title="Could not save the request">{formError.message}</Alert>
      )}

      <Card className="mb-4">
        <CardHeader title="1. What kind of request" description={flowInfo?.hint} />
        <CardBody>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Request flow">
            {flows.map((f) => (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={flow === f.value}
                onClick={() => setFlow(f.value)}
                className={`rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${flow === f.value ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line bg-white text-ink-muted hover:bg-canvas'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </CardBody>
      </Card>

      <Card className="mb-4">
        <CardHeader
          title="2. Defaults for new items"
          description="Every new line starts with these. Each line can still be changed on its own."
        />
        <CardBody className="space-y-4">
          {hasLinks(flow) && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <SelectField label="Project" value={defaults.project_id} onChange={setDefault('project_id')} placeholder="Select project" options={projectOptions} />
              <SelectField label="Site" value={defaults.site_id} onChange={setDefault('site_id')} disabled={!defaults.project_id}
                placeholder={defaults.project_id ? 'Any / select site' : 'Select project first'}
                options={sitesOf(defaults).map((s) => ({ value: String(s.id), label: s.name }))} />
              <div>
                <span className="mb-1.5 block text-sm font-medium text-ink">Tasks</span>
                <MultiCheckSelect label="Tasks" allLabel="All tasks" noun="tasks" className="[&>button]:h-11 [&>button]:rounded-xl"
                  disabled={!defaults.project_id} placeholder={defaults.project_id ? 'All tasks' : 'Select project first'}
                  value={defaults.task_ids} onChange={setTaskIds}
                  options={tasksOf(defaults).map((t) => ({ value: String(t.id), label: t.name }))} />
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-medium text-ink">Subtasks</span>
                <MultiCheckSelect label="Subtasks" allLabel="All subtasks" noun="subtasks" className="[&>button]:h-11 [&>button]:rounded-xl"
                  disabled={!defaults.project_id || subtaskOptions().length === 0}
                  placeholder={!defaults.project_id ? 'Select project first' : (subtaskOptions().length ? 'All subtasks' : 'No subtasks')}
                  value={defaults.subtask_ids} onChange={setSubtaskIds}
                  options={subtaskOptions()} />
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {isVendorFlow(flow) && (
              <SelectField label="Default vendor" value={defaults.vendor_id} onChange={setDefault('vendor_id')} placeholder="Select vendor" options={vendorOptions} />
            )}
            {flow === 'contractor_contractor' && (
              <SelectField label="Default source contractor" value={defaults.source_contractor_id} onChange={setDefault('source_contractor_id')}
                placeholder="Select contractor" options={contractorOptions} />
            )}
            <InputField label="Required by" type="date" value={header.required_date} onChange={(e) => setHeader((h) => ({ ...h, required_date: e.target.value }))} />
            <SelectField label="Priority" value={header.priority} onChange={(e) => setHeader((h) => ({ ...h, priority: e.target.value }))} options={PRIORITIES} />
          </div>
          <div className="flex flex-wrap gap-2">
            {hasLinks(flow) && defaults.project_id && tasksOf(defaults).length > 0 && (
              <Button type="button" size="sm" onClick={addLinesForTasks}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add {linesToAdd().length} line{linesToAdd().length === 1 ? '' : 's'} for the chosen tasks / subtasks
              </Button>
            )}
            {hasLinks(flow) && (
              <Button type="button" size="sm" variant="secondary" onClick={() => applyDefaultsToAll(['project_id', 'site_id', 'task_id', 'subtask_id'])}>
                Apply project / site / task to all items
              </Button>
            )}
            {isVendorFlow(flow) && (
              <Button type="button" size="sm" variant="secondary" onClick={() => applyDefaultsToAll(['vendor_id'])}>Apply vendor to all items</Button>
            )}
            {flow === 'contractor_contractor' && (
              <Button type="button" size="sm" variant="secondary" onClick={() => applyDefaultsToAll(['source_contractor_id'])}>Apply source contractor to all items</Button>
            )}
          </div>

          {flow === 'vendor_central' && (
            <div className="rounded-lg border border-brand-200 bg-brand-50/50 p-3">
              <p className="text-xs font-semibold text-brand-900">Vendor vehicle (optional now)</p>
              <p className="mb-2 text-[11px] text-brand-800">
                You can raise the purchase without it. Once the vendor confirms, add the vehicle number with
                &ldquo;Vendor confirmed &ndash; add vehicle&rdquo;; the warehouse verifies it on arrival and cannot receive before that.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <InputField label="Vehicle number" value={header.vehicle_number} onChange={(e) => setHeader((h) => ({ ...h, vehicle_number: e.target.value }))} placeholder="MH-12-AB-1234" />
                <InputField label="Driver name" value={header.driver_name} onChange={(e) => setHeader((h) => ({ ...h, driver_name: e.target.value }))} />
                <InputField label="Driver phone" value={header.driver_phone} onChange={(e) => setHeader((h) => ({ ...h, driver_phone: e.target.value }))} />
                <InputField label="Challan no." value={header.challan_number} onChange={(e) => setHeader((h) => ({ ...h, challan_number: e.target.value }))} />
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      <Card className="mb-4">
        <CardHeader
          title={`3. Items (${rows.length})`}
          description={batchTotal > 0 ? `Estimated value ${formatCurrency(batchTotal)}${transportTotal > 0 ? ` (incl. ${formatCurrency(transportTotal)} transport)` : ''}` : 'Add every material and machine you need.'}
          action={<Button type="button" size="sm" onClick={addRow}><Plus className="h-4 w-4" aria-hidden="true" /> Add item</Button>}
        />
        <CardBody className="space-y-3">
          {rows.map((r, idx) => {
            const a = analyse(r);
            const err = rowErrors[r.key] || {};
            return (
              <div key={r.key} className={`rounded-xl border p-3 ${Object.keys(err).length ? 'border-danger/40 bg-danger-soft/30' : 'border-line bg-white'}`}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand-50 text-xs font-bold text-brand-700">{idx + 1}</span>
                    <div className="inline-flex overflow-hidden rounded-lg border border-line text-xs">
                      {['material', 'tool'].map((t) => (
                        <button key={t} type="button" onClick={() => updateRow(r.key, { item_type: t })}
                          className={`px-2.5 py-1 font-medium ${r.item_type === t ? 'bg-brand-600 text-white' : 'bg-white text-ink-muted hover:bg-canvas'}`}>
                          {t === 'material' ? 'Material' : 'Machine / Tool'}
                        </button>
                      ))}
                    </div>
                    {a.unplanned && <span className="rounded bg-danger-soft px-1.5 py-0.5 text-[11px] font-semibold text-danger">Unplanned</span>}
                    {a.overPlan && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">Over plan</span>}
                  </div>
                  <div className="flex items-center gap-1">
                    {a.lineTotal > 0 && <span className="mr-2 text-sm font-semibold tabular-nums text-ink">{formatCurrency(a.lineTotal)}</span>}
                    <button type="button" onClick={() => duplicateRow(r)} className="rounded p-1.5 text-ink-subtle hover:bg-canvas hover:text-ink" title="Duplicate line" aria-label={`Duplicate item ${idx + 1}`}>
                      <Copy className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => removeRow(r.key)} disabled={rows.length === 1} className="rounded p-1.5 text-ink-subtle hover:bg-canvas hover:text-red-600 disabled:opacity-40" title="Remove line" aria-label={`Remove item ${idx + 1}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                  <SelectField
                    className="lg:col-span-4"
                    label={a.isTool ? 'Machine / tool' : 'Material'}
                    required
                    value={a.isTool ? r.tool_id : r.material_id}
                    onChange={(e) => (a.isTool ? setTool(r, e.target.value) : setMaterial(r, e.target.value))}
                    error={err.item}
                    disabled={isRequester && !r.task_id}
                    placeholder={isRequester && !r.task_id ? 'Select the task first' : 'Select'}
                    options={itemOptions(r)}
                  />
                  {!a.isTool && r.material_id && isVendorFlow(flow) && (
                    <SelectField className="lg:col-span-2" label="Sub-unit (used in)" value={a.subUnit}
                      onChange={(e) => updateRow(r.key, { sub_unit: e.target.value })} error={err.sub_unit}
                      disabled={Boolean(a.lockedSub)}
                      options={[
                        { value: '', label: `None (${a.mainUnit || 'same unit'})` },
                        ...(a.lockedSub ? [{ value: a.lockedSub, label: a.lockedSub }] : subUnitOptions(a.mainUnit).map((u) => ({ value: u, label: u }))),
                      ]}
                      hint={a.pickingSub ? `Saved to the material: used in ${r.sub_unit} from now on` : undefined} />
                  )}
                  {a.subMat && (
                    <InputField className="lg:col-span-2" label={`Bought (${a.mainUnit})`} required type="number" min="0" step="any"
                      value={r.purchase_quantity} onChange={(e) => updateRow(r.key, { purchase_quantity: e.target.value })} error={err.purchase_quantity}
                      placeholder="20" />
                  )}
                  <InputField className="lg:col-span-2" label={a.isTool ? 'Units' : a.subUnit ? `Total ${a.subUnit} got` : `Qty${r.unit ? ` (${r.unit})` : ''}`} required type="number"
                    min={a.isTool ? '1' : '0'} step={a.isTool ? '1' : 'any'}
                    value={r.quantity} onChange={(e) => updateRow(r.key, { quantity: e.target.value })} error={err.quantity}
                    hint={a.isTool && Number(r.quantity) > 1 ? `${r.quantity} units - each tracked by its own serial number`
                      : a.perMain ? `1 ${a.mainUnit} = ${a.perMain} ${a.subUnit}` : undefined} />
                  {(isVendorFlow(flow) || (!isRequester && !materialsOnly(flow))) && (
                    <InputField className="lg:col-span-2" label={a.isTool && r.tool_mode === 'rented' ? 'Rate / day (₹)' : `Cost / ${!a.isTool ? (a.subUnit || r.unit || 'unit') : 'unit'} (₹)`} type="number" min="0" step="any"
                      value={r.rate} onChange={(e) => updateRow(r.key, { rate: e.target.value })} error={err.estimated_rate || err.purchase_rate}
                      hint={a.perBought != null ? `= ₹${a.perBought} per ${a.subMat.purchaseUnit}` : undefined} />
                  )}
                  <InputField className="lg:col-span-2" label="Transport (₹)" type="number" min="0" step="any"
                    value={r.transport_cost} onChange={(e) => updateRow(r.key, { transport_cost: e.target.value })} error={err.transport_cost}
                    hint="Freight for this item" />
                  {isVendorFlow(flow) && (
                    <SelectField className="lg:col-span-2" label="Vendor" value={r.vendor_id} onChange={(e) => updateRow(r.key, { vendor_id: e.target.value })}
                      placeholder="Select vendor" options={vendorOptions} error={err.vendor_id} />
                  )}
                  {flow === 'contractor_contractor' && (
                    <SelectField className="lg:col-span-2" label="Source contractor" required value={r.source_contractor_id}
                      onChange={(e) => updateRow(r.key, { source_contractor_id: e.target.value })}
                      placeholder="Select contractor" options={contractorOptions} error={err.source_contractor_id} />
                  )}
                </div>

                {a.isTool && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
                    {!isRequester && materialsOnly(flow) && (
                      <p className="self-end pb-2 text-xs text-ink-muted sm:col-span-4">
                        Company-owned machine from the Central Warehouse - after approval, Admin allocates its serial number(s) to the site.
                      </p>
                    )}
                    {!isRequester && !materialsOnly(flow) && (
                      <SelectField label="Obtained by" value={r.tool_mode} onChange={(e) => updateRow(r.key, { tool_mode: e.target.value })}
                        options={[{ value: 'to_be_purchased', label: 'Purchase' }, { value: 'rented', label: 'Rent' }]} />
                    )}
                    {(isRequester || (r.tool_mode === 'rented' && !materialsOnly(flow))) && (
                      <>
                        <InputField label={isRequester ? 'Needed for (days)' : 'Rental days'} required type="number" min="1" step="1"
                          value={r.rental_days} onChange={(e) => updateRow(r.key, { rental_days: e.target.value })} error={err.rental_days}
                          hint={a.plannedDays ? `Planned: ${a.plannedDays} day(s)` : undefined} />
                        <InputField label={isRequester ? 'Needed from' : 'Rental start'} type="date" required={isRequester}
                          value={r.rental_start_date} onChange={(e) => updateRow(r.key, { rental_start_date: e.target.value })} error={err.rental_start_date} />
                        <InputField label="Until" type="date" value={lastDay(r.rental_start_date, r.rental_days)} disabled />
                      </>
                    )}
                  </div>
                )}

                {hasLinks(flow) && (
                  <div className="mt-3 rounded-lg bg-canvas/60 p-2">
                    <button type="button" onClick={() => updateRow(r.key, { showLinks: !r.showLinks })}
                      className="flex w-full items-center justify-between gap-2 text-left text-xs text-ink-muted" aria-expanded={r.showLinks}>
                      <span className="inline-flex items-center gap-1.5"><Layers className="h-3.5 w-3.5" aria-hidden="true" /> {linkSummary(r)}</span>
                      <span className="inline-flex items-center gap-1 font-medium text-brand-700">
                        Change {r.showLinks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                    {(r.showLinks || err.project_id || err.site_id || err.task_id) && (
                      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <SelectField label="Project" required value={r.project_id} onChange={(e) => updateRow(r.key, { project_id: e.target.value })}
                          placeholder="Select project" options={projectOptions} error={err.project_id} />
                        <SelectField label="Site" value={r.site_id} onChange={(e) => updateRow(r.key, { site_id: e.target.value })} disabled={!r.project_id}
                          placeholder="Select site" options={sitesOf(r).map((s) => ({ value: String(s.id), label: s.name }))} error={err.site_id} />
                        <SelectField label="Task" required={isRequester} value={r.task_id} onChange={(e) => updateRow(r.key, { task_id: e.target.value })} disabled={!r.project_id}
                          placeholder="Select task" options={tasksOf(r).map((t) => ({ value: String(t.id), label: t.name }))} error={err.task_id} />
                        <SelectField label="Subtask" value={r.subtask_id} onChange={(e) => updateRow(r.key, { subtask_id: e.target.value })} disabled={!r.task_id}
                          placeholder="Main task" options={subtasksOf(r).map((s) => ({ value: String(s.id), label: s.name }))} error={err.subtask_id} />
                      </div>
                    )}
                  </div>
                )}

                {(a.needsReason || err.excess_reason) && (
                  <TextAreaField className="mt-3" label={a.unplanned ? 'Reason for unplanned item (Admin approves)' : 'Reason for more than planned (Admin approves)'}
                    required rows={2} value={r.excess_reason} onChange={(e) => updateRow(r.key, { excess_reason: e.target.value })} error={err.excess_reason} />
                )}
                {(err._ || err.destination_contractor_id || err.status) && (
                  <p className="mt-2 text-xs font-medium text-danger">{err._ || err.destination_contractor_id || err.status}</p>
                )}
              </div>
            );
          })}
          <Button type="button" variant="secondary" onClick={addRow}><Plus className="h-4 w-4" aria-hidden="true" /> Add another item</Button>
        </CardBody>
      </Card>

      {tradingClients.length > 0 && (
        <Card className="mb-4">
          <CardHeader title="Selling to a trading client? (optional)"
            description="Choose the client and enter how much of each item is sold and at what price. The rest goes to your own site. Release the invoice from the request page." />
          <CardBody className="space-y-3">
            <SelectField label="Trading client" value={tradingClientId} onChange={(e) => setTradingClientId(e.target.value)}
              placeholder="Not selling - all for own use" options={tradingClients.map((c) => ({ value: c.id, label: c.name }))} className="max-w-sm" />
            {tradingClientId && (
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="w-full text-sm">
                  <thead className="bg-canvas-subtle text-left text-xs uppercase text-ink-subtle">
                    <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Requested</th><th className="px-3 py-2">Quantity sold</th><th className="px-3 py-2">Selling price (per unit)</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.filter((r) => r.item_type !== 'tool' && r.material_id).map((r) => {
                      const mat = materials.find((m) => String(m.id) === String(r.material_id));
                      const setRow = (k) => (e) => setRows((list) => list.map((x) => (x.key === r.key ? { ...x, [k]: e.target.value } : x)));
                      return (
                        <tr key={r.key}>
                          <td className="px-3 py-2">{mat?.name || 'Item'}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{r.quantity || 0} {r.unit || mat?.unit || ''}</td>
                          <td className="px-3 py-1.5"><input type="number" min="0" step="any" className="h-9 w-32 rounded-md border border-line px-2 text-sm" value={r.sale_quantity} onChange={setRow('sale_quantity')} placeholder="0" aria-label={`Quantity of ${mat?.name || 'item'} sold`} /></td>
                          <td className="px-3 py-1.5"><input type="number" min="0" step="any" className="h-9 w-32 rounded-md border border-line px-2 text-sm" value={r.sale_rate} onChange={setRow('sale_rate')} placeholder="₹" aria-label={`Selling price of ${mat?.name || 'item'}`} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      <Card className="mb-4">
        <CardBody>
          <TextAreaField label="Notes for the whole request" rows={2} value={header.notes} onChange={(e) => setHeader((h) => ({ ...h, notes: e.target.value }))}
            placeholder="Delivery instructions, context…" />
        </CardBody>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="lg" onClick={() => save('requested')} isLoading={saving === 'requested'} loadingText="Saving…" disabled={Boolean(saving)}>
          Submit {rows.length} item{rows.length === 1 ? '' : 's'}
        </Button>
        <Button type="button" size="lg" variant="secondary" onClick={() => save('draft')} isLoading={saving === 'draft'} loadingText="Saving…" disabled={Boolean(saving)}>
          Save as draft
        </Button>
        <Button type="button" size="lg" variant="ghost" onClick={() => navigate(modulePath)} disabled={Boolean(saving)}>Cancel</Button>
      </div>
    </>
  );
}
