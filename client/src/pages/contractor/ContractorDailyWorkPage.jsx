import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Camera,
  Image as ImageIcon,
  CheckCircle2,
  Calendar,
  Layers,
  MapPin,
  Building2,
  AlertCircle,
  X,
  ExternalLink,
  UploadCloud,
  FileCheck,
  Package,
  Users,
  Plus,
  Trash2,
  Download,
  Search,
  Filter,
  CheckSquare,
  Square,
  Eye,
  FileSpreadsheet,
  DollarSign,
  AlertTriangle,
  Wrench,
} from 'lucide-react';
import PageHeader from '../../components/layout/PageHeader';
import { Card, CardHeader, CardBody } from '../../components/ui/Card';
import Button from '../../components/ui/Button';
import Alert from '../../components/ui/Alert';
import Badge from '../../components/ui/Badge';
import Skeleton from '../../components/ui/Skeleton';
import EmptyState from '../../components/ui/EmptyState';
import { projectsApi } from '../../api/projectsApi';
import { dailyWorkApi } from '../../api/dailyWorkApi';
import { financeApi } from '../../api/financeApi';
import { pmApi } from '../../api/pmApi';
import { tasksApi } from '../../api/tasksApi';
import { hrApi } from '../../api/hrApi';
import { labourApi } from '../../api/labourApi';
import DailyWorkDetailModal from '../../components/dailyWork/DailyWorkDetailModal';
import { formatDate, formatNumber, formatCurrency } from '../../utils/format';
import { isLitreUnit, litresFor, formatLitres } from '../../utils/liquidUnits';
import SearchableSelect from '../../components/ui/SearchableSelect';
import { AREA_UNIT_OPTIONS, DEFAULT_AREA_UNIT, parseAreaFromName } from '../../utils/areaUnits';

const todayISO = () => new Date().toISOString().slice(0, 10);

/**
 * Daily work entry. `workspace="pm"` is the Project Manager's version: same form, limited to
 * the PM's assigned projects/sites. On a site with no contractor the PM runs it, and material
 * and machines come from that site's Site Store.
 */
export default function ContractorDailyWorkPage({ workspace = 'contractor' }) {
  // A Site Engineer works like a PM: limited to their own sites, stock per site.
  const isEngineerWorkspace = workspace === 'engineer';
  const isPmWorkspace = workspace === 'pm' || isEngineerWorkspace;
  const [searchParams, setSearchParams] = useSearchParams();
  const initialProjectId = searchParams.get('projectId');
  const initialSiteId = searchParams.get('siteId');
  const initialTaskId = searchParams.get('taskId');
  const initialToolId = searchParams.get('toolId');
  const initialTab = searchParams.get('tab') || 'table';

  // Active view tab: 'table' or 'form'
  const [activeTab, setActiveTab] = useState(initialTab);

  // Form state
  const [projectId, setProjectId] = useState(initialProjectId || '');
  const [siteId, setSiteId] = useState(initialSiteId || '');
  const [taskId, setTaskId] = useState(initialTaskId || '');
  // Optional subtask under the selected main task ('' = the main task itself).
  const [subtaskId, setSubtaskId] = useState(searchParams.get('subtaskId') || '');
  // Area of today's work (defaults to the subtask's / task's area).
  const [areaId, setAreaId] = useState('');
  const [projectAreas, setProjectAreas] = useState([]);
  // Company labour registered by Admin (name + phone only).
  const [companyLabour, setCompanyLabour] = useState([]);
  const [workDate, setWorkDate] = useState(todayISO());
  const [workDone, setWorkDone] = useState('');
  const [progressPercentage, setProgressPercentage] = useState(50);
  const [workStatus, setWorkStatus] = useState('in-progress');
  const [remarks, setRemarks] = useState('');
  const [selectedPhotos, setSelectedPhotos] = useState([]);
  const [previewUrls, setPreviewUrls] = useState([]);

  // Material usage state from contractor warehouse
  const [inventory, setInventory] = useState([]);
  // Task-wise: only material procured for the selected task (and still unused) can be logged.
  const [taskInventory, setTaskInventory] = useState([]);
  const [selectedMaterialId, setSelectedMaterialId] = useState('');
  const [quantityUsed, setQuantityUsed] = useState('');
  // Bucket / liquid material: litres used (blank = worked out from litres per unit).
  const [litresUsed, setLitresUsed] = useState('');

  // Machine / Tool usage state
  const [toolsList, setToolsList] = useState([]);
  const [selectedToolId, setSelectedToolId] = useState(initialToolId || '');
  const [toolCost, setToolCost] = useState('');
  const [toolRemarks, setToolRemarks] = useState('');

  // Miscellaneous expense state
  const [miscDescription, setMiscDescription] = useState('');
  const [miscAmount, setMiscAmount] = useState('');
  const [miscRemarks, setMiscRemarks] = useState('');
  const [currentTaskDetail, setCurrentTaskDetail] = useState(null);
  const [excessReason, setExcessReason] = useState('');
  // Set when the server reports the update exceeds the approved allocation and needs a reason.
  const [needsExcessReason, setNeedsExcessReason] = useState(false);

  // Assigned task workers and logged workers
  const [taskAssignedLabour, setTaskAssignedLabour] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [workforceLookupList, setWorkforceLookupList] = useState([]);
  const [workerSearchTerm, setWorkerSearchTerm] = useState('');
  const [showAddWorkerDropdown, setShowAddWorkerDropdown] = useState(false);

  // Data & loading state
  const [projects, setProjects] = useState([]);
  const [sites, setSites] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [updates, setUpdates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  // Table filtering and search
  const [tableSearch, setTableSearch] = useState('');
  const [filterProjectId, setFilterProjectId] = useState('');
  const [filterSiteId, setFilterSiteId] = useState('');
  const [filterDate, setFilterDate] = useState('');

  // Detail Modal state
  const [selectedDetailId, setSelectedDetailId] = useState(null);

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  // Area-wise progress: the task's / subtask's total area and how much is already covered.
  const [taskArea, setTaskArea] = useState(null);
  const [areaDone, setAreaDone] = useState('');
  // No total area on the task / subtask yet: the first log sets it.
  const [typedTotal, setTotalArea] = useState('');
  const [typedUnit, setAreaUnit] = useState(DEFAULT_AREA_UNIT);
  // The chosen Area's name carries its size (e.g. "1521 Sqm"): that is the total, nothing to type.
  const areaFromName = useMemo(() => {
    const a = projectAreas.find((x) => String(x.id) === String(areaId));
    return a ? parseAreaFromName(a.name) : null;
  }, [projectAreas, areaId]);
  const totalArea = areaFromName ? String(areaFromName.value) : typedTotal;
  const areaUnit = areaFromName ? areaFromName.unit : typedUnit;
  const loadTaskArea = useCallback(() => {
    if (!taskId) { setTaskArea(null); return; }
    dailyWorkApi.taskArea(taskId, subtaskId || undefined).then(setTaskArea).catch(() => setTaskArea(null));
  }, [taskId, subtaskId]);
  useEffect(() => { setAreaDone(''); setTotalArea(''); setAreaUnit(DEFAULT_AREA_UNIT); loadTaskArea(); }, [loadTaskArea]);
  // Progress follows the area: (covered so far + today) / total. Never typed in.
  useEffect(() => {
    const today = Number(areaDone) || 0;
    if (taskArea) {
      setProgressPercentage(Math.min(100, Math.round(((taskArea.done + today) / taskArea.total) * 100)));
    } else if (Number(totalArea) > 0) {
      setProgressPercentage(Math.min(100, Math.round((today / Number(totalArea)) * 100)));
    } else {
      setProgressPercentage(0);
    }
  }, [taskArea, areaDone, totalArea, taskId, subtaskId]);

  useEffect(() => {
    setSelectedMaterialId('');
    setQuantityUsed(''); setLitresUsed('');
    if (!taskId) { setTaskInventory([]); return; }
    dailyWorkApi.taskMaterials(taskId, undefined, subtaskId || undefined).then(setTaskInventory).catch(() => setTaskInventory([]));
  }, [taskId, subtaskId]);

  const loadInventory = useCallback(() => {
    if (isPmWorkspace) return; // Contractor-only; a PM's stock is per site (task-wise lists above).
    financeApi
      .contractorInventory()
      .then((data) => setInventory(data.inventory || []))
      .catch((err) => console.error('Error fetching contractor inventory:', err));
  }, [isPmWorkspace]);

  useEffect(() => {
    loadInventory();
    if (taskId) dailyWorkApi.taskMaterials(taskId, undefined, subtaskId || undefined).then(setTaskInventory).catch(() => {});
  }, [loadInventory]);

  // Areas of the selected project.
  useEffect(() => {
    if (!projectId) { setProjectAreas([]); return; }
    projectsApi.areas(projectId).then((d) => setProjectAreas(d.areas || [])).catch(() => setProjectAreas([]));
  }, [projectId]);

  // Default the area to the chosen subtask's, else the task's.
  useEffect(() => {
    const sub = (currentTaskDetail?.subtasks || []).find((st) => String(st.id) === String(subtaskId));
    const next = sub?.areaId || currentTaskDetail?.areaId || '';
    setAreaId(next ? String(next) : '');
  }, [currentTaskDetail, subtaskId]);

  useEffect(() => {
    labourApi.companyLookup().then(setCompanyLabour).catch(() => setCompanyLabour([]));
  }, []);

  // Load workforce lookup for adding any other available worker
  useEffect(() => {
    if (hrApi?.labourDirectory?.workforceLookup) {
      hrApi.labourDirectory
        .workforceLookup()
        .then((data) => setWorkforceLookupList(Array.isArray(data) ? data : (data?.workers || data?.workforce || [])))
        .catch((err) => {
          console.error('Error fetching workforce lookup:', err);
          setWorkforceLookupList([]);
        });
    }
  }, []);

  // Task-wise: only machines/tools procured and received for the selected task can be logged.
  useEffect(() => {
    if (!taskId) { setToolsList([]); return; }
    dailyWorkApi
      .taskTools(taskId, undefined, subtaskId || undefined)
      .then((list) => {
        const tools = list || [];
        setToolsList(tools);
        setSelectedToolId((prev) => (tools.some((t) => String(t.tool_id) === String(prev)) ? prev : ''));
      })
      .catch(() => setToolsList([]));
  }, [taskId, subtaskId]);

  // Load contractor's assigned projects (a PM: their assigned projects and sites)
  useEffect(() => {
    (isEngineerWorkspace
      ? dailyWorkApi.myScope().then((d) => ({ projects: d?.projects || [] }))
      : isPmWorkspace
      ? pmApi.scope().then((d) => ({ projects: d?.projects || [] }))
      : projectsApi.listAll().then((projects) => ({ projects })))
      .then((data) => {
        const list = data.projects || [];
        setProjects(list);
        if (list.length > 0 && !projectId) {
          setProjectId(String(list[0].id));
        }
      })
      .catch((err) => setError(err))
      .finally(() => setLoading(false));
  }, []);

  // When project changes, fetch its sites
  useEffect(() => {
    if (!projectId) {
      setSites([]);
      setSiteId('');
      return;
    }
    if (isPmWorkspace) {
      // A PM's sites come with the project from their scope; a site with no contractor is theirs to run.
      const prj = projects.find((p) => String(p.id) === String(projectId));
      const prjSites = (prj?.sites || []).map((s) => ({
        ...s,
        name: s.contractor
          ? `${s.name} (${s.contractor.name})`
          : (isEngineerWorkspace || s.sharedContractors ? `${s.name} (Site Store)` : `${s.name} (run by you - Site Store)`),
      }));
      setSites(prjSites);
      const found = prjSites.find((s) => String(s.id) === String(initialSiteId));
      setSiteId(found ? String(found.id) : (prjSites[0] ? String(prjSites[0].id) : ''));
      return;
    }
    projectsApi
      .detail(projectId)
      .then((detail) => {
        const prjSites = detail.sites || [];
        setSites(prjSites);
        if (prjSites.length > 0) {
          const found = prjSites.find((s) => String(s.id) === String(initialSiteId));
          setSiteId(found ? String(found.id) : String(prjSites[0].id));
        } else {
          setSiteId('');
        }
      })
      .catch((err) => console.error('Error fetching project sites:', err));
  }, [projectId, initialSiteId, isPmWorkspace, projects]);

  // When project or site changes, fetch the tasks for that project/site
  useEffect(() => {
    if (!projectId) {
      setTasks([]);
      setTaskId('');
      return;
    }
    setTasksLoading(true);
    tasksApi
      .list({ projectId, siteId: siteId || undefined })
      .then((taskList) => {
        const list = taskList || [];
        setTasks(list);
        if (list.length > 0) {
          const matchInitial = initialTaskId
            ? list.find((t) => String(t.id) === String(initialTaskId))
            : null;
          if (matchInitial) {
            setTaskId(String(matchInitial.id));
            setProgressPercentage(matchInitial.progress || 50);
          } else if (!taskId || !list.some((t) => String(t.id) === String(taskId))) {
            setTaskId(String(list[0].id));
            setProgressPercentage(list[0].progress || 50);
          }
        } else {
          setTaskId('');
        }
      })
      .catch((err) => console.error('Error fetching tasks:', err))
      .finally(() => setTasksLoading(false));
  }, [projectId, siteId, initialTaskId]);

  // When taskId changes, fetch full task details to auto-populate assigned labour and budget utilization
  useEffect(() => {
    if (!taskId) {
      setTaskAssignedLabour([]);
      setCurrentTaskDetail(null);
      return;
    }
    tasksApi
      .detail(taskId)
      .then((taskDetail) => {
        if (!taskDetail) return;
        setCurrentTaskDetail(taskDetail);
        if (subtaskId && !(taskDetail.subtasks || []).some((st) => String(st.id) === String(subtaskId))) {
          setSubtaskId('');
        }
        const allAssigned = taskDetail.assignedWorkers || [];
        const subAssigned = subtaskId ? allAssigned.filter((w) => String(w.subtaskId) === String(subtaskId)) : [];
        const assigned = subAssigned.length > 0
          ? subAssigned
          : (allAssigned.length > 0 ? allAssigned : (taskDetail.labour || []));
        setTaskAssignedLabour(assigned);

        // Pre-populate workers list from actual assigned workers
        if (assigned.length > 0) {
          const initialWorkers = assigned.map(assignedToRow);
          setWorkers(initialWorkers);
        } else {
          setWorkers([]);
        }
      })
      .catch((err) => {
        console.error('Error fetching task details for labour:', err);
      });
  }, [taskId, subtaskId]);

  // A labour Admin assigned to this task / subtask, as a row of "Workers on Site Today".
  function assignedToRow(l) {
    return ({
            workerId: l.workerId || l.worker_id || null,
            workerType: l.workerType || l.worker_type || 'daily_wage',
            workerName: l.workerName || l.labourName || l.person_name || 'Worker',
            workerCode: l.workerCode || l.person_code || null,
            phone: l.phone || l.person_phone || null,
            aadhaarNumber: l.aadhaarNumber || l.person_aadhaar || null,
            labourType: l.trade || l.labourType || l.skillTrade || 'General Labour',
            hoursWorked: 8,
            dailyWage: (l.workerType === 'company_labour' || l.workerType === 'company_employee' || l.isCompanyLabour || String(l.labourType).toLowerCase().includes('company')) ? 0 : Number(l.dailyWage || l.daily_wage || 750),
            workPerformed: '',
            isPresent: true,
    });
  }

  const handleTaskChange = (selectedId) => {
    setTaskId(selectedId);
    setNeedsExcessReason(false);
    setSubtaskId('');
    const chosen = tasks.find((t) => String(t.id) === String(selectedId));
    if (chosen) {
      setProgressPercentage(chosen.progress || 50);
    }
  };

  // Helper functions for worker rows
  const handleToggleWorkerPresence = (index) => {
    setWorkers((prev) =>
      prev.map((w, i) => (i === index ? { ...w, isPresent: !w.isPresent } : w))
    );
  };

  const handleAddWorkerFromWorkforce = (worker) => {
    // Prevent duplicate
    const exists = workers.some(
      (w) =>
        (w.workerId && w.workerId === worker.id && w.workerType === worker.workerType) ||
        (w.workerName && w.workerName.toLowerCase() === worker.name.toLowerCase())
    );
    if (exists) {
      setShowAddWorkerDropdown(false);
      return;
    }

    setWorkers((prev) => [
      ...prev,
      {
        workerId: worker.id,
        workerType: worker.workerType,
        workerName: worker.name,
        workerCode: worker.code || '',
        labourType: worker.trade || (worker.workerType === 'company_labour' ? 'Company Labour' : 'Labour'),
        hoursWorked: 8,
        dailyWage: (worker.workerType === 'company_labour' || worker.workerType === 'company_employee' || worker.isCompanyLabour || String(worker.trade || '').toLowerCase().includes('company')) ? 0 : Number(worker.wage || 0),
        workPerformed: '',
        isPresent: true,
      },
    ]);
    setShowAddWorkerDropdown(false);
    setWorkerSearchTerm('');
  };

  const handleAddManualWorker = () => {
    setWorkers((prev) => [
      ...prev,
      {
        workerId: null,
        workerType: 'daily_wage',
        workerName: '',
        workerCode: '',
        labourType: 'Labour',
        hoursWorked: 8,
        dailyWage: 600,
        workPerformed: '',
        isPresent: true,
      },
    ]);
  };

  const handleUpdateWorker = (index, field, value) => {
    setWorkers((prev) =>
      prev.map((w, i) => (i === index ? { ...w, [field]: value } : w))
    );
  };

  const handleRemoveWorker = (index) => {
    setWorkers((prev) => prev.filter((_, i) => i !== index));
  };

  // Load recent updates
  const loadUpdates = useCallback(() => {
    dailyWorkApi
      .list({ pageSize: 100 })
      .then((data) => setUpdates(data.updates || []))
      .catch((err) => console.error('Error loading daily work updates:', err));
  }, []);

  useEffect(() => {
    loadUpdates();
  }, [loadUpdates]);

  // Handle Photo selection from camera or gallery
  function handlePhotoAdd(e) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const newPhotos = [...selectedPhotos, ...files];
    setSelectedPhotos(newPhotos);

    // Create preview URLs
    const newPreviews = files.map((file) => ({
      file,
      url: URL.createObjectURL(file),
      name: file.name,
    }));
    setPreviewUrls((prev) => [...prev, ...newPreviews]);
  }

  function handleRemovePhoto(index) {
    setSelectedPhotos((prev) => prev.filter((_, i) => i !== index));
    setPreviewUrls((prev) => {
      if (prev[index]?.url) URL.revokeObjectURL(prev[index].url);
      return prev.filter((_, i) => i !== index);
    });
  }

  // Live calculation of spending for this update
  const selectedMaterial = taskInventory.find((m) => String(m.material_id) === String(selectedMaterialId));
  const liveMaterialCost = useMemo(() => {
    if (!selectedMaterialId || !quantityUsed || Number(quantityUsed) <= 0) return 0;
    const rate = Number(selectedMaterial?.costPerUnit || selectedMaterial?.cost_per_unit || selectedMaterial?.default_rate || selectedMaterial?.defaultRate || 0);
    return Number((Number(quantityUsed) * rate).toFixed(2));
  }, [selectedMaterialId, quantityUsed, selectedMaterial]);

  const liveMiscCost = useMemo(() => {
    return miscAmount && Number(miscAmount) > 0 ? Number(miscAmount) : 0;
  }, [miscAmount]);

  const liveToolCost = useMemo(() => {
    return toolCost && Number(toolCost) > 0 ? Number(toolCost) : 0;
  }, [toolCost]);

  const liveLabourCost = useMemo(() => {
    return workers
      .filter((w) => w.isPresent !== false && w.workerName && w.workerName.trim())
      .reduce((sum, w) => {
        const isCompany = w.workerType === 'company_labour' || w.workerType === 'company_employee' || w.isCompanyLabour || String(w.labourType || '').toLowerCase().includes('company');
        if (isCompany) return sum;
        const hours = Number(w.hoursWorked || 8);
        const wage = Number(w.dailyWage || 0);
        return sum + (hours / 8) * wage;
      }, 0);
  }, [workers]);

  const liveUpdateTotal = Number((liveMaterialCost + liveMiscCost + liveLabourCost + liveToolCost).toFixed(2));

  // Current task budget and actuals
  const taskBudgetUtilization = currentTaskDetail?.budgetUtilization;
  const currentActual = Number(taskBudgetUtilization?.total?.actual || 0);
  const approvedBudget = Number(taskBudgetUtilization?.total?.effectiveBudget || Number(currentTaskDetail?.total_budget || 0));
  const projectedTotal = Number((currentActual + liveUpdateTotal).toFixed(2));
  const taskSubtasks = currentTaskDetail?.subtasks || [];
  const selectedSubtask = taskSubtasks.find((st) => String(st.id) === String(subtaskId)) || null;
  const subApproved = selectedSubtask ? Number(selectedSubtask.plannedBudget || 0) : 0;
  const subProjected = selectedSubtask ? Number((Number(selectedSubtask.actualCost || 0) + liveUpdateTotal).toFixed(2)) : 0;
  const isSubOver = Boolean(selectedSubtask) && liveUpdateTotal > 0 && subProjected > subApproved;
  const isTaskOver = approvedBudget > 0 && projectedTotal > approvedBudget;
  // Budgets are not sent to contractors, so the client cannot (and must not) judge an overrun;
  // the server checks it and asks for a reason (needsExcessReason) without revealing amounts.
  const isOverBudget = false;
  const excessAmount = Math.max(
    isTaskOver ? Number((projectedTotal - approvedBudget).toFixed(2)) : 0,
    isSubOver ? Number((subProjected - subApproved).toFixed(2)) : 0
  );

  async function handleSubmit(e) {
    e.preventDefault();
    if (!projectId || !siteId) {
      setError(new Error('Please select both a Project and a Site.'));
      return;
    }
    if (!workDone.trim()) {
      setError(new Error('Please describe the work executed today.'));
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);

    if (!taskId) {
      setError(new Error('Please select an active Task. Daily work updates must be recorded against a specific task.'));
      setSubmitting(false);
      return;
    }

    if (isOverBudget && !excessReason.trim()) {
      setError(new Error(`This update will exceed the approved ${isSubOver && !isTaskOver ? 'subtask' : 'task'} budget by ₹${excessAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}. Please provide a mandatory excess budget justification/reason below.`));
      setSubmitting(false);
      return;
    }

    if (taskId && !taskArea) {
      if (!(Number(totalArea) > 0)) {
        setError(new Error('Enter the total area of this task / subtask, so progress can be worked out from the area covered.'));
        setSubmitting(false);
        return;
      }
      if (Number(areaDone) > Number(totalArea)) {
        setError(new Error('Area covered today cannot be more than the total area.'));
        setSubmitting(false);
        return;
      }
    }

    if (selectedMaterialId) {
      const qty = Number(quantityUsed);
      if (!(qty > 0)) {
        setError(new Error('Please enter a valid quantity greater than zero for material used.'));
        setSubmitting(false);
        return;
      }
      if (selectedMaterial && qty > selectedMaterial.availableStock) {
        setError(new Error(`Quantity used (${qty} ${selectedMaterial.unit}) cannot exceed available stock (${selectedMaterial.availableStock} ${selectedMaterial.unit}).`));
        setSubmitting(false);
        return;
      }
    }

    try {
      const formData = new FormData();
      formData.append('project_id', projectId);
      if (siteId) formData.append('site_id', siteId);
      formData.append('task_id', taskId);
      if (subtaskId) formData.append('subtask_id', subtaskId);
      if (areaId) formData.append('area_id', areaId);
      formData.append('work_date', workDate);
      formData.append('work_done', workDone.trim());
      formData.append('progress_percentage', progressPercentage);
      if (!taskArea && Number(totalArea) > 0) {
        formData.append('total_area', totalArea);
        formData.append('area_unit', areaUnit);
      }
      if ((taskArea || Number(totalArea) > 0) && areaDone !== '') formData.append('area_done', areaDone);
      formData.append('work_status', workStatus);
      if (remarks.trim()) formData.append('remarks', remarks.trim());
      if (excessReason.trim()) formData.append('excess_reason', excessReason.trim());

      // Only include workers who were marked as present/working
      const presentWorkers = workers.filter((w) => w.isPresent !== false && w.workerName && w.workerName.trim());
      if (presentWorkers.length > 0) {
        formData.append(
          'workers',
          JSON.stringify(
            presentWorkers.map((w) => {
              const isCompany = w.workerType === 'company_labour' || w.workerType === 'company_employee' || w.isCompanyLabour || String(w.labourType || '').toLowerCase().includes('company');
              return {
                worker_id: w.workerId || null,
                worker_type: isCompany ? 'company_labour' : (w.workerType || 'daily_wage'),
                worker_name: w.workerName.trim(),
                worker_code: w.workerCode || null,
                labour_type: w.labourType || (isCompany ? 'Company Labour' : 'Labour'),
                hours_worked: Number(w.hoursWorked || 8),
                daily_wage: isCompany ? 0 : Number(w.dailyWage || 0),
                work_performed: w.workPerformed ? w.workPerformed.trim() : null,
              };
            })
          )
        );
      }

      if (selectedMaterialId && selectedMaterial) {
        formData.append('material_id', selectedMaterialId);
        formData.append('quantity_used', Number(quantityUsed));
        formData.append('unit', selectedMaterial.unit);
        if (selectedMaterial.isLiquid && !isLitreUnit(selectedMaterial.unit) && litresUsed !== '') {
          formData.append('litres_used', Number(litresUsed));
        }
      }

      selectedPhotos.forEach((photo) => {
        formData.append('photos', photo);
      });

      if (selectedToolId) {
        const selTool = toolsList.find((t) => String(t.tool_id) === String(selectedToolId));
        formData.append('tool_id', selectedToolId);
        formData.append('tool_name', selTool ? selTool.name : '');
        if (Number(toolCost) > 0) formData.append('tool_cost', Number(toolCost));
        if (toolRemarks.trim()) formData.append('tool_remarks', toolRemarks.trim());
      }

      if (miscAmount && Number(miscAmount) > 0) {
        formData.append('misc_amount', Number(miscAmount));
        formData.append('misc_description', miscDescription);
        formData.append('misc_remarks', miscRemarks);
      }

      const res = await dailyWorkApi.create(formData);

      setSuccessMsg('Daily work update, worker logs, material usage, tool costs, and misc expenses recorded successfully!');
      setWorkDone('');
      setRemarks('');
      setExcessReason('');
      setNeedsExcessReason(false);
      setSelectedMaterialId('');
      setQuantityUsed(''); setLitresUsed('');
      setSelectedToolId('');
      setToolCost('');
      setToolRemarks('');
      setMiscDescription('');
      setMiscAmount('');
      setMiscRemarks('');
      setSelectedPhotos([]);
      previewUrls.forEach((p) => URL.revokeObjectURL(p.url));
      setPreviewUrls([]);
      loadUpdates();
      loadInventory();
      if (taskId) dailyWorkApi.taskMaterials(taskId, undefined, subtaskId || undefined).then(setTaskInventory).catch(() => {});
      if (taskId) tasksApi.detail(taskId).then((d) => d && setCurrentTaskDetail(d)).catch(() => {});
      setAreaDone('');
      loadTaskArea();

      // Switch to table view to see the new record
      setActiveTab('table');
      if (res?.id) {
        setSelectedDetailId(res.id);
      }
    } catch (err) {
      if (err?.response?.data?.error?.details?.excess_reason) setNeedsExcessReason(true);
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  // Filtered updates for the Excel-style table
  const filteredUpdates = useMemo(() => {
    return updates.filter((u) => {
      if (filterProjectId && String(u.projectId) !== String(filterProjectId)) return false;
      if (filterSiteId && String(u.siteId) !== String(filterSiteId)) return false;
      if (filterDate && u.workDate !== filterDate) return false;
      if (tableSearch.trim()) {
        const q = tableSearch.toLowerCase();
        const matchTask = `${u.taskName || u.phaseTitle || ''} ${u.subtaskName || ''}`.toLowerCase().includes(q);
        const matchWork = (u.workDone || '').toLowerCase().includes(q);
        const matchSite = (u.siteName || '').toLowerCase().includes(q);
        const matchPrj = (u.projectName || u.projectCode || '').toLowerCase().includes(q);
        const matchRemarks = (u.remarks || '').toLowerCase().includes(q);
        if (!matchTask && !matchWork && !matchSite && !matchPrj && !matchRemarks) return false;
      }
      return true;
    });
  }, [updates, filterProjectId, filterSiteId, filterDate, tableSearch]);

  // CSV Export function
  const handleExportCSV = () => {
    const headers = [
      'Date',
      'Project Code',
      'Project Name',
      'Site',
      'Task',
      'Workers Count',
      'Work Completed',
      'Progress %',
      'Status',
      'Material Used',
      'Quantity Used',
      'Misc Expense (₹)',
      'Remarks',
    ];

    const rows = filteredUpdates.map((u) => [
      `"${u.workDate || ''}"`,
      `"${u.projectCode || ''}"`,
      `"${(u.projectName || '').replace(/"/g, '""')}"`,
      `"${(u.siteName || '').replace(/"/g, '""')}"`,
      `"${`${u.taskName || u.phaseTitle || ''}${u.subtaskName ? ` > ${u.subtaskName}` : ''}`.replace(/"/g, '""')}"`,
      `"${u.workerCount || 0}"`,
      `"${(u.workDone || '').replace(/"/g, '""')}"`,
      `"${u.progressPercentage ?? ''}"`,
      `"${u.workStatus || ''}"`,
      `"${(u.materialName || '').replace(/"/g, '""')}"`,
      `"${u.quantityUsed ? `${u.quantityUsed} ${u.unit || ''}` : ''}"`,
      `"${(u.remarks || '').replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `daily_work_records_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const ownWorkers = useMemo(
    () => (Array.isArray(workforceLookupList) ? workforceLookupList : []).filter((w) => w.workerType !== 'company_labour' && !w.isCompanyLabour),
    [workforceLookupList]
  );

  const filteredWorkforce = useMemo(() => {
    const list = Array.isArray(workforceLookupList) ? workforceLookupList : [];
    if (!workerSearchTerm.trim()) return list.slice(0, 8);
    const q = workerSearchTerm.toLowerCase();
    return list.filter(
      (w) =>
        (w.name || '').toLowerCase().includes(q) ||
        (w.code && w.code.toLowerCase().includes(q)) ||
        (w.trade && w.trade.toLowerCase().includes(q))
    ).slice(0, 10);
  }, [workforceLookupList, workerSearchTerm]);

  return (
    <>
      <PageHeader
        title="Daily Work Updates & Tracking"
        description="Excel-style task tracking, labour attendance, material consumption, and photo progress."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant={activeTab === 'table' ? 'secondary' : 'primary'}
              size="sm"
              onClick={() => setActiveTab(activeTab === 'table' ? 'form' : 'table')}
            >
              {activeTab === 'table' ? (
                <>
                  <Plus className="h-4 w-4" />
                  + Record Today's Work
                </>
              ) : (
                <>
                  <FileSpreadsheet className="h-4 w-4" />
                  View All Daily Records
                </>
              )}
            </Button>
            {activeTab === 'table' && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleExportCSV}
                disabled={filteredUpdates.length === 0}
              >
                <Download className="h-4 w-4" />
                Export CSV
              </Button>
            )}
          </div>
        }
      />

      {error && <Alert tone="error" className="mb-4">{error.message}</Alert>}
      {successMsg && <Alert tone="success" className="mb-4">{successMsg}</Alert>}

      {/* Tab Switcher */}
      <div className="mb-6 flex border-b border-line bg-white px-2 pt-2 rounded-t-xl">
        <button
          type="button"
          onClick={() => setActiveTab('table')}
          className={`flex items-center gap-2 border-b-2 px-5 py-3 text-xs font-semibold transition-colors ${
            activeTab === 'table'
              ? 'border-brand-600 text-brand-700 bg-brand-50/20'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          <FileSpreadsheet className="h-4 w-4" />
          <span>Daily Work Records (Excel Table)</span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-ink">
            {updates.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('form')}
          className={`flex items-center gap-2 border-b-2 px-5 py-3 text-xs font-semibold transition-colors ${
            activeTab === 'form'
              ? 'border-brand-600 text-brand-700 bg-brand-50/20'
              : 'border-transparent text-ink-muted hover:text-ink'
          }`}
        >
          <Plus className="h-4 w-4" />
          <span>+ Record Today's Work</span>
        </button>
      </div>

      {/* Hidden file inputs for direct camera and gallery upload */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple
        onChange={handlePhotoAdd}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handlePhotoAdd}
        className="hidden"
      />

      {/* TAB 1: EXCEL-STYLE TABLE VIEW */}
      {activeTab === 'table' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <Card>
            <CardBody className="p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5">
                {/* Search */}
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-muted" />
                  <input
                    type="text"
                    placeholder="Search task, site, work..."
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    className="w-full rounded-lg border border-line bg-white pl-8 pr-3 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                  />
                </div>

                {/* Project Filter */}
                <div>
                  <SearchableSelect
                    value={filterProjectId}
                    onChange={(e) => setFilterProjectId(e.target.value)}
                    className="w-full rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                  >
                    <option value="">All Projects</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} - {p.name}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>

                {/* Site Filter */}
                <div>
                  <SearchableSelect
                    value={filterSiteId}
                    onChange={(e) => setFilterSiteId(e.target.value)}
                    className="w-full rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                  >
                    <option value="">All Sites</option>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </SearchableSelect>
                </div>

                {/* Date Filter */}
                <div>
                  <input
                    type="date"
                    value={filterDate}
                    onChange={(e) => setFilterDate(e.target.value)}
                    className="w-full rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                  />
                </div>

                {/* Clear Filters */}
                <div className="flex items-center gap-2">
                  {(tableSearch || filterProjectId || filterSiteId || filterDate) && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setTableSearch('');
                        setFilterProjectId('');
                        setFilterSiteId('');
                        setFilterDate('');
                      }}
                      className="text-xs"
                    >
                      Clear Filters
                    </Button>
                  )}
                  <div className="ml-auto text-xs font-semibold text-ink-muted">
                    {filteredUpdates.length} of {updates.length} records
                  </div>
                </div>
              </div>
            </CardBody>
          </Card>

          {/* Excel-Style Table View */}
          <Card>
            <CardBody className="p-0">
              {loading ? (
                <div className="p-8 space-y-3">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : filteredUpdates.length === 0 ? (
                <div className="py-12">
                  <EmptyState
                    icon={Calendar}
                    title="No daily work updates found"
                    description="No updates match your filter criteria or none have been submitted yet. Click '+ Record Today\'s Work' to submit."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="border-b border-line bg-canvas/80 text-[11px] font-bold text-ink-muted uppercase tracking-wider sticky top-0">
                      <tr>
                        <th className="px-3.5 py-3 border-r border-line/60">Date</th>
                        <th className="px-3.5 py-3 border-r border-line/60">Project</th>
                        <th className="px-3.5 py-3 border-r border-line/60">Site</th>
                        <th className="px-3.5 py-3 border-r border-line/60">Task</th>
                        <th className="px-3 py-3 border-r border-line/60 text-center">Workers</th>
                        <th className="px-4 py-3 border-r border-line/60 min-w-[220px]">Work Done</th>
                        <th className="px-3 py-3 border-r border-line/60 text-center">Progress</th>
                        <th className="px-3.5 py-3 min-w-[160px]">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/70">
                      {filteredUpdates.map((u) => {
                        const isCompleted = u.workStatus === 'completed';
                        const photosCount = u.photos?.length || 0;

                        return (
                          <tr
                            key={u.id}
                            onClick={() => setSelectedDetailId(u.id)}
                            className="group cursor-pointer hover:bg-brand-50/40 transition-colors"
                            title="Click to view full work details, workers and photos"
                          >
                            {/* Date */}
                            <td className="px-3.5 py-3 font-semibold text-ink border-r border-line/60 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <Calendar className="h-3.5 w-3.5 text-brand-600" />
                                <span>{formatDate(u.workDate)}</span>
                              </div>
                            </td>

                            {/* Project */}
                            <td className="px-3.5 py-3 border-r border-line/60 whitespace-nowrap">
                              <span className="font-bold text-brand-700">{u.projectCode}</span>
                              <div className="text-[11px] text-ink-muted max-w-[140px] truncate" title={u.projectName}>
                                {u.projectName}
                              </div>
                            </td>

                            {/* Site */}
                            <td className="px-3.5 py-3 border-r border-line/60 whitespace-nowrap font-medium text-ink">
                              <div className="flex items-center gap-1">
                                <MapPin className="h-3 w-3 text-ink-subtle" />
                                <span>{u.siteName || '—'}</span>
                              </div>
                            </td>

                            {/* Task */}
                            <td className="px-3.5 py-3 border-r border-line/60">
                              <div className="font-semibold text-ink flex items-center gap-1.5">
                                <span>{u.taskName || u.phaseTitle || 'Task'}</span>
                              </div>
                              {u.subtaskName && (
                                <span className="block text-[11px] font-medium text-brand-700">› {u.subtaskName}</span>
                              )}
                              <span className="text-[10px] text-ink-subtle">
                                Status: {u.taskStatus || u.workStatus}
                              </span>
                            </td>

                            {/* Workers */}
                            <td className="px-3 py-3 border-r border-line/60 text-center whitespace-nowrap">
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-800 border border-slate-200">
                                <Users className="h-3 w-3 text-slate-600" />
                                {u.workerCount || 0}
                              </span>
                            </td>

                            {/* Work Done */}
                            <td className="px-4 py-3 border-r border-line/60 text-ink leading-relaxed">
                              <div className="line-clamp-2">{u.workDone}</div>
                              {/* Photo / Material indicators */}
                              <div className="mt-1 flex items-center gap-2">
                                {photosCount > 0 && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-brand-700">
                                    <Camera className="h-3 w-3" />
                                    {photosCount} photo{photosCount > 1 ? 's' : ''}
                                  </span>
                                )}
                                {(u.quantityUsed || u.quantity_used) && (
                                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                                    <Package className="h-3 w-3" />
                                    {u.quantityUsed || u.quantity_used} {u.unit} used
                                    {u.litresUsed != null && !isLitreUnit(u.unit) ? ` (${formatLitres(u.litresUsed)})` : ''}
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Progress */}
                            <td className="px-3 py-3 border-r border-line/60 text-center whitespace-nowrap">
                              <div className="flex flex-col items-center gap-1">
                                <span className="font-bold text-ink tabular-nums">
                                  {u.progressPercentage != null ? `${u.progressPercentage}%` : '—'}{u.areaDone != null ? ` · ${formatNumber(u.areaDone)} area` : ''}
                                </span>
                                <Badge tone={isCompleted ? 'success' : 'warning'}>
                                  {isCompleted ? 'Completed' : 'In Progress'}
                                </Badge>
                              </div>
                            </td>

                            {/* Remarks */}
                            <td className="px-3.5 py-3 text-ink-muted">
                              <div className="line-clamp-2 italic text-[11px]">
                                {u.remarks || '—'}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>
      )}

      {/* TAB 2: RECORD TODAY'S WORK FORM */}
      {activeTab === 'form' && (
        <div className="max-w-4xl mx-auto space-y-6">
          <Card>
            <CardHeader
              title="Record Today's Work"
              description="Progress update logged against Project → Site → Task with individual labour tracking"
            />
            <CardBody className="pt-0">
              <form onSubmit={handleSubmit} className="space-y-5">
                {/* Project, Site and Task Selection */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">
                      Assigned Project <span className="text-rose-500">*</span>
                    </label>
                    <SearchableSelect
                      value={projectId}
                      onChange={(e) => setProjectId(e.target.value)}
                      required
                      className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} - {p.name}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">
                      Assigned Site <span className="text-rose-500">*</span>
                    </label>
                    <SearchableSelect
                      value={siteId}
                      onChange={(e) => setSiteId(e.target.value)}
                      required
                      disabled={sites.length === 0}
                      className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden disabled:bg-canvas"
                    >
                      {sites.length === 0 ? (
                        <option value="">No sites available</option>
                      ) : (
                        sites.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))
                      )}
                    </SearchableSelect>
                  </div>
                </div>

                {/* Task Selection */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-ink">
                      Assigned Task <span className="text-rose-500">*</span>
                    </label>
                    {tasksLoading && <span className="text-[11px] text-ink-muted">Loading tasks…</span>}
                  </div>
                  <SearchableSelect
                    value={taskId}
                    onChange={(e) => handleTaskChange(e.target.value)}
                    required
                    disabled={tasks.length === 0}
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden disabled:bg-canvas"
                  >
                    {tasks.length === 0 ? (
                      <option value="">No tasks created for this project/site yet</option>
                    ) : (
                      tasks.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} {t.siteName ? `(${t.siteName})` : ''} — {t.progress}% ({t.status})
                        </option>
                      ))
                    )}
                  </SearchableSelect>
                  {tasks.length === 0 && !tasksLoading && (
                    <p className="mt-1 text-[11px] text-amber-600">
                      Admin has not created tasks for this project/site yet. Work must be logged against a Task.
                    </p>
                  )}
                </div>

                {taskSubtasks.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">Subtask</label>
                    <SearchableSelect
                      value={subtaskId}
                      onChange={(e) => {
                        setSubtaskId(e.target.value);
                        const chosen = taskSubtasks.find((st) => String(st.id) === e.target.value);
                        if (chosen) setProgressPercentage(chosen.progress || 0);
                      }}
                      className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                    >
                      <option value="">Main task (not a specific subtask)</option>
                      {taskSubtasks.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} — {st.progress}% ({st.status})
                        </option>
                      ))}
                    </SearchableSelect>
                    <p className="mt-1 text-[11px] text-ink-muted">
                      Material, labour, machine and misc costs and progress below are booked to the chosen subtask.
                    </p>
                  </div>
                )}

                {taskId && (
                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">Area</label>
                    <SearchableSelect
                      value={areaId}
                      onChange={(e) => setAreaId(e.target.value)}
                      aria-label="Area"
                      className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-brand-500 focus:outline-hidden"
                    >
                      <option value="">No specific area</option>
                      {projectAreas
                        .filter((a) => !siteId || !a.siteId || String(a.siteId) === String(siteId))
                        .map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </SearchableSelect>
                  </div>
                )}

                {/* Date, Progress & Status */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">
                      Work Date <span className="text-rose-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={workDate}
                      onChange={(e) => setWorkDate(e.target.value)}
                      required
                      className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                    />
                  </div>

                  {taskId && !taskArea && !areaFromName && (
                    <div>
                      <label className="block text-xs font-medium text-ink mb-1.5">
                        Total area of this {subtaskId ? 'subtask' : 'task'} <span className="text-rose-500">*</span>
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={typedTotal}
                          onChange={(e) => setTotalArea(e.target.value)}
                          placeholder="e.g. 1200"
                          className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                        />
                        <select
                          value={typedUnit}
                          onChange={(e) => setAreaUnit(e.target.value)}
                          className="rounded-lg border border-line bg-white px-2 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                        >
                          {AREA_UNIT_OPTIONS.map((u) => <option key={u.value} value={u.value}>{u.short}</option>)}
                        </select>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-subtle">Asked once - saved on the {subtaskId ? 'subtask' : 'task'} for later logs.</p>
                    </div>
                  )}

                  {taskId && (
                    <div>
                      <label className="block text-xs font-medium text-ink mb-1.5">
                        Area covered today ({taskArea ? (taskArea.unit || 'area') : (AREA_UNIT_OPTIONS.find((u) => u.value === areaUnit)?.short || areaUnit)})
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={taskArea ? taskArea.remaining : (Number(totalArea) || undefined)}
                        step="any"
                        value={areaDone}
                        onChange={(e) => setAreaDone(e.target.value)}
                        placeholder={taskArea ? `Up to ${taskArea.remaining}` : 'Area covered today'}
                        className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                      />
                      {taskArea && (
                        <p className={`mt-1 text-[11px] ${Number(areaDone) > taskArea.remaining ? 'text-red-600 font-semibold' : 'text-ink-subtle'}`}>
                          Total {formatNumber(taskArea.total)} {taskArea.unit} · done {formatNumber(taskArea.done)} · left {formatNumber(taskArea.remaining)}
                          {Number(areaDone) > taskArea.remaining ? ' - more than what is left' : ''}
                        </p>
                      )}
                      {!taskArea && areaFromName && (
                        <p className="mt-1 text-[11px] text-ink-subtle">
                          Total area {formatNumber(areaFromName.value)} {AREA_UNIT_OPTIONS.find((u) => u.value === areaFromName.unit)?.short || areaFromName.unit} - from the Area chosen above
                        </p>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">
                      Task Progress (%) - worked out from area
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={progressPercentage}
                        readOnly
                        className="w-full rounded-lg border border-line px-3 py-2 text-xs text-ink bg-canvas font-semibold focus:outline-hidden"
                      />
                      <span className="text-xs font-bold text-ink-muted">%</span>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-subtle">(Area covered so far + today) ÷ total area.</p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink mb-1.5">
                      Work Status
                    </label>
                    <SearchableSelect
                      value={workStatus}
                      onChange={(e) => setWorkStatus(e.target.value)}
                      className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                    >
                      <option value="in-progress">In Progress</option>
                      <option value="needs-attention">Needs Attention</option>
                      <option value="delayed">Delayed</option>
                      <option value="completed">Completed (100%)</option>
                    </SearchableSelect>
                  </div>
                </div>

                {/* Work Description */}
                <div>
                  <label className="block text-xs font-medium text-ink mb-1.5">
                    Work Done Description <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    rows={3}
                    value={workDone}
                    onChange={(e) => setWorkDone(e.target.value)}
                    required
                    placeholder="Describe specific work executed today (e.g. Completed shuttering for beam B1-B4, casted 150 sq ft slab...)"
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden leading-relaxed"
                  />
                </div>

                {/* Labour Tracking Section */}
                <div className="rounded-xl border border-line bg-canvas/30 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <Users className="h-4 w-4 text-brand-600" />
                        Workers on Site Today ({workers.filter((w) => w.isPresent !== false).length})
                      </p>
                      <p className="text-[11px] text-ink-subtle">
                        {taskAssignedLabour.length > 0
                          ? `Task has ${taskAssignedLabour.length} assigned labourers. Check who worked today.`
                          : 'Record worker attendance, daily wages, and individual work performed.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* My registered workers (contractor's own) */}
                      {/* Labour Admin assigned to this task / subtask (Labour Directory -> Assign) */}
                      {taskAssignedLabour.some((l) => l.workerId || l.worker_id) && (
                        <SearchableSelect
                          value=""
                          onChange={(e) => {
                            const l = taskAssignedLabour.find((x) => String(x.workerId || x.worker_id) === e.target.value);
                            if (l) setWorkers((prev) => [...prev, assignedToRow(l)]);
                          }}
                          aria-label="Add assigned labour"
                          searchPlaceholder="Search assigned labour…"
                          className="min-w-[13rem] rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-1.5 text-xs text-emerald-900"
                        >
                          <option value="">+ Assigned labour…</option>
                          {taskAssignedLabour
                            .filter((l) => (l.workerId || l.worker_id) && !workers.some((w) => String(w.workerId) === String(l.workerId || l.worker_id)))
                            .map((l) => (
                              <option key={l.workerId || l.worker_id} value={l.workerId || l.worker_id}>
                                {l.workerName || l.labourName || 'Worker'}{l.trade ? ` · ${l.trade}` : ''}{l.subtaskName ? ` (${l.subtaskName})` : ''}
                              </option>
                            ))}
                        </SearchableSelect>
                      )}

                      <SearchableSelect
                        value=""
                        onChange={(e) => {
                          const w = ownWorkers.find((x) => String(x.workerId) === e.target.value);
                          if (w) handleAddWorkerFromWorkforce({ ...w, id: w.workerId, wage: w.dailyRate });
                        }}
                        aria-label="Add my worker"
                        searchPlaceholder="Search my workers by name or phone…"
                        className="min-w-[13rem] rounded-lg border border-line bg-white px-3 py-1.5 text-xs text-ink"
                      >
                        <option value="">+ My worker…</option>
                        {ownWorkers.map((w) => (
                          <option key={w.workerId} value={w.workerId}>
                            {w.name}{w.phone ? ` (${w.phone})` : ''}{w.trade ? ` · ${w.trade}` : ''}
                          </option>
                        ))}
                      </SearchableSelect>

                      {/* Company labour registered by Admin - shown as Name (phone) */}
                      <SearchableSelect
                        value=""
                        onChange={(e) => {
                          const w = companyLabour.find((x) => String(x.id) === e.target.value);
                          if (w) handleAddWorkerFromWorkforce({ id: w.id, workerType: 'company_labour', name: w.name, code: w.code, trade: 'Company Labour', isCompanyLabour: true });
                        }}
                        aria-label="Add company labour"
                        searchPlaceholder="Search company labour by name or phone…"
                        className="min-w-[13rem] rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-1.5 text-xs text-blue-900"
                      >
                        <option value="">+ Company labour…</option>
                        {companyLabour.map((w) => (
                          <option key={w.id} value={w.id}>{w.label}</option>
                        ))}
                      </SearchableSelect>

                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={handleAddManualWorker}
                      >
                        <Plus className="h-3 w-3" />
                        + Custom Worker
                      </Button>
                    </div>
                  </div>

                  {/* Task labour plan - schedule only. Contractors never see planned budgets or internal rates. */}
                  {currentTaskDetail && (
                    <div className="rounded-xl border border-blue-200/90 bg-blue-50/40 p-3.5 space-y-2.5">
                      <div className="flex items-center gap-1.5 border-b border-blue-200/60 pb-2">
                        <Users className="h-4 w-4 text-blue-700" />
                        <span className="text-xs font-bold text-blue-950">Task Labour Plan</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="rounded-lg bg-white p-2 border border-blue-100">
                          <span className="text-[10px] uppercase font-semibold text-ink-subtle">Days</span>
                          <p className="mt-0.5 font-semibold text-ink">
                            {currentTaskDetail.labourSummary?.daysWorked || 0} / {currentTaskDetail.labourSummary?.daysPlanned || currentTaskDetail.duration_days || 0} days worked
                          </p>
                        </div>
                        <div className="rounded-lg bg-white p-2 border border-blue-100">
                          <span className="text-[10px] uppercase font-semibold text-ink-subtle">Workers</span>
                          <p className="mt-0.5 font-semibold text-ink">
                            {currentTaskDetail.labourSummary?.workersWorked || 0} / {currentTaskDetail.labourSummary?.workersPlanned || (currentTaskDetail.labour?.length || 0)} workers active
                          </p>
                        </div>
                      </div>
                      {currentTaskDetail.labour && currentTaskDetail.labour.length > 0 && (
                        <div className="rounded-lg bg-white/80 p-2 border border-blue-100 text-[11px]">
                          <span className="font-semibold text-blue-900 mr-2">Planned crew:</span>
                          <div className="inline-flex flex-wrap gap-2 mt-1">
                            {currentTaskDetail.labour.map((pl, plIdx) => (
                              <span key={plIdx} className="rounded bg-blue-100/60 px-2 py-0.5 text-blue-900 border border-blue-200">
                                <strong>{pl.labourType || 'Labour'}</strong>: {pl.workerCount || 1} worker{pl.workerCount > 1 ? 's' : ''} × {pl.workingDays || 0} days
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <div className="pt-1 text-[11px] text-blue-900">
                        Today&apos;s wages entered: <strong>{formatCurrency(liveLabourCost)}</strong>
                      </div>
                    </div>
                  )}

                  {workers.length === 0 ? (
                    <div className="p-4 rounded-lg border border-dashed border-line bg-white text-center text-xs text-ink-subtle">
                      No workers added yet. Use the buttons above to record workers who worked today.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      {workers.map((worker, idx) => {
                        const isPresent = worker.isPresent !== false;
                        const isCompanyLabour =
                          worker.workerType === 'company_labour' ||
                          worker.workerType === 'company_employee' ||
                          worker.isCompanyLabour ||
                          (worker.labourType || '').toLowerCase().includes('company');

                        return (
                          <div
                            key={idx}
                            className={`rounded-xl border p-3 transition-colors ${
                              isPresent
                                ? 'border-line bg-white shadow-2xs'
                                : 'border-line/40 bg-canvas/60 opacity-60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-2 pb-1.5 border-b border-line/60">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleToggleWorkerPresence(idx)}
                                  className="text-brand-600 hover:text-brand-700"
                                  title={isPresent ? 'Mark Absent' : 'Mark Present'}
                                >
                                  {isPresent ? (
                                    <CheckSquare className="h-4 w-4 text-emerald-600" />
                                  ) : (
                                    <Square className="h-4 w-4 text-ink-muted" />
                                  )}
                                </button>
                                <span className="text-xs font-bold text-ink">
                                  {worker.workerName || 'Worker #' + (idx + 1)}
                                </span>
                                <Badge tone={isCompanyLabour ? 'info' : 'neutral'}>
                                  {isCompanyLabour ? 'Company Labour' : 'Labour'}
                                </Badge>
                                {!isPresent && (
                                  <span className="text-[10px] font-semibold text-rose-600">
                                    Absent / Not Present Today
                                  </span>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveWorker(idx)}
                                className="text-ink-muted hover:text-rose-600 p-1 rounded"
                                title="Remove Worker"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            {isPresent && (
                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                                <div>
                                  <label className="block text-[10px] font-medium text-ink-muted mb-0.5">
                                    Worker Name
                                  </label>
                                  <input
                                    type="text"
                                    value={worker.workerName}
                                    onChange={(e) => handleUpdateWorker(idx, 'workerName', e.target.value)}
                                    placeholder="Full Name"
                                    className="w-full rounded border border-line px-2 py-1 text-xs text-ink"
                                  />
                                </div>

                                <div>
                                  <label className="block text-[10px] font-medium text-ink-muted mb-0.5">
                                    Trade / Skill
                                  </label>
                                  <input
                                    type="text"
                                    value={worker.labourType}
                                    onChange={(e) => handleUpdateWorker(idx, 'labourType', e.target.value)}
                                    placeholder="Mason / Helper / Painter"
                                    className="w-full rounded border border-line px-2 py-1 text-xs text-ink"
                                  />
                                </div>

                                <div>
                                  <label className="block text-[10px] font-medium text-ink-muted mb-0.5">
                                    Hours Worked
                                  </label>
                                  <input
                                    type="number"
                                    min="1"
                                    max="24"
                                    value={worker.hoursWorked}
                                    onChange={(e) => handleUpdateWorker(idx, 'hoursWorked', Number(e.target.value))}
                                    className="w-full rounded border border-line px-2 py-1 text-xs text-ink"
                                  />
                                </div>

                                <div>
                                  <label className="block text-[10px] font-medium text-ink-muted mb-0.5">
                                    Daily Wage (₹)
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    value={isCompanyLabour ? 0 : worker.dailyWage}
                                    disabled={isCompanyLabour}
                                    onChange={(e) => handleUpdateWorker(idx, 'dailyWage', Number(e.target.value))}
                                    placeholder={isCompanyLabour ? '0' : '600'}
                                    className="w-full rounded border border-line px-2 py-1 text-xs text-ink disabled:bg-canvas disabled:text-ink-muted"
                                  />
                                  {isCompanyLabour && (
                                    <span className="text-[10px] text-blue-700 font-medium">₹0 (Company Labour - No Project Cost)</span>
                                  )}
                                </div>

                                <div className="sm:col-span-4">
                                  <label className="block text-[10px] font-medium text-ink-muted mb-0.5">
                                    Work Performed Today
                                  </label>
                                  <input
                                    type="text"
                                    placeholder="e.g. Column reinforcement, concrete pouring, brick laying..."
                                    value={worker.workPerformed}
                                    onChange={(e) => handleUpdateWorker(idx, 'workPerformed', e.target.value)}
                                    className="w-full rounded border border-line px-2 py-1 text-xs text-ink"
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      <div className="flex items-center justify-between bg-white px-3 py-2 rounded-lg border border-line text-xs font-semibold">
                        <span className="text-ink-muted">Total Wages Logged Today:</span>
                        <span className="text-emerald-700">
                          {formatCurrency(
                            workers
                              .filter((w) => w.isPresent !== false)
                              .reduce(
                                (sum, w) => sum + (Number(w.dailyWage || 0) * (Number(w.hoursWorked || 8) / 8)),
                                0
                              )
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Material Usage from Warehouse Inventory */}
                <div className="rounded-xl border border-amber-200/90 bg-amber-50/40 p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Package className="h-4 w-4 text-amber-700" />
                      <span className="text-xs font-semibold text-ink">Material Used Today</span>
                    </div>
                    <span className="text-[11px] text-ink-subtle">Deducted from your warehouse stock</span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Select Material
                      </label>
                      <SearchableSelect
                        value={selectedMaterialId}
                        onChange={(e) => {
                          setSelectedMaterialId(e.target.value);
                          setQuantityUsed(''); setLitresUsed('');
                        }}
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                      >
                        <option value="">-- No material used today --</option>
                        {taskInventory.map((item) => (
                          <option key={item.material_id} value={item.material_id}>
                            {item.name} ({item.code}) — {formatNumber(item.availableStock)} {item.unit} available
                            {/* Why it is short: received for this task, already logged, and actually in stock. */}
                            {Number(item.availableStock) <= 0 && ` (received ${formatNumber(item.procured)}, used ${formatNumber(item.used)}, in stock ${formatNumber(item.inStock ?? 0)})`}
                          </option>
                        ))}
                      </SearchableSelect>
                      {taskInventory.length === 0 && (
                        <p className="mt-1 text-[10px] text-ink-subtle">
                          {taskId ? 'No material has been procured and received for this task. Raise a procurement request for this task first.' : 'Select the task first - material is used task-wise.'}
                        </p>
                      )}
                    </div>

                    {selectedMaterialId && (() => {
                      const sel = taskInventory.find((m) => String(m.material_id) === String(selectedMaterialId));
                      if (!sel) return null;
                      const isOver = Number(quantityUsed) > sel.availableStock;
                      return (
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-medium text-ink">
                              Quantity Used <span className="text-rose-500">*</span>
                            </label>
                            <span className="text-[11px] font-medium text-emerald-700">
                              Stock: {formatNumber(sel.availableStock)} {sel.unit}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              step="any"
                              min="0.01"
                              max={sel.availableStock}
                              value={quantityUsed}
                              onChange={(e) => setQuantityUsed(e.target.value)}
                              placeholder="e.g. 15"
                              required={!!selectedMaterialId}
                              className={`w-full rounded-lg border bg-white px-2.5 py-1.5 text-xs text-ink focus:outline-hidden ${
                                isOver ? 'border-rose-400 bg-rose-50/30' : 'border-line focus:border-brand-500'
                              }`}
                            />
                            <span className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink-muted">
                              {sel.unit}
                            </span>
                          </div>
                          {isOver && (
                            <p className="mt-1 text-[11px] font-medium text-rose-600">
                              Cannot exceed available stock of {sel.availableStock} {sel.unit}!
                            </p>
                          )}
                          {sel.isLiquid && !isLitreUnit(sel.unit) && (() => {
                            const auto = litresFor(quantityUsed, { unit: sel.unit, litresPerUnit: sel.litresPerUnit });
                            return (
                              <div className="mt-2">
                                <label className="mb-1 block text-xs font-medium text-ink">Litres used</label>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={litresUsed}
                                    onChange={(e) => setLitresUsed(e.target.value)}
                                    placeholder={auto != null ? String(auto) : 'e.g. 40'}
                                    className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                                  />
                                  <span className="rounded-lg border border-line bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink-muted">L</span>
                                </div>
                                <p className="mt-1 text-[11px] text-ink-subtle">
                                  {auto != null
                                    ? `Leave blank to use ${formatLitres(auto)} (${formatNumber(sel.litresPerUnit)} L per ${sel.unit}).`
                                    : `Optional - total litres used from these ${sel.unit}.`}
                                </p>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* Machines / Tools Used Today (Requirement 2 & 3) */}
                <div className="rounded-xl border border-indigo-200/90 bg-indigo-50/40 p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Wrench className="h-4 w-4 text-indigo-700" />
                      <span className="text-xs font-semibold text-ink">Machines / Tools Used Today</span>
                    </div>
                    <span className="text-[11px] text-ink-subtle">Only machines procured for this task</span>
                  </div>
                  {toolsList.length === 0 && (
                    <p className="text-[11px] text-amber-700">
                      {taskId ? 'No machine/tool has been procured and received for this task. Raise a procurement request for this task first.' : 'Select the task first - machines are used task-wise.'}
                    </p>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Select Machine / Tool
                      </label>
                      <SearchableSelect
                        value={selectedToolId}
                        onChange={(e) => {
                          setSelectedToolId(e.target.value);
                          if (!e.target.value) setToolCost('');
                        }}
                        disabled={toolsList.length === 0}
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden disabled:bg-canvas"
                      >
                        <option value="">-- No machine/tool used --</option>
                        {toolsList.map((tool) => (
                          <option key={tool.tool_id} value={tool.tool_id}>
                            {tool.name} ({tool.code}) — {tool.type} · {tool.procured} procured
                          </option>
                        ))}
                      </SearchableSelect>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Machine / Tool Cost (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={toolCost}
                        onChange={(e) => setToolCost(e.target.value)}
                        disabled={!selectedToolId}
                        placeholder="e.g. 1500 (rental/fuel/operational)"
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden disabled:bg-canvas"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Equipment Remarks / Hours
                      </label>
                      <input
                        type="text"
                        value={toolRemarks}
                        onChange={(e) => setToolRemarks(e.target.value)}
                        placeholder="e.g. 6 hrs excavator operation, fuel refilled"
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                      />
                    </div>
                  </div>
                </div>

                {/* Miscellaneous Expenses Today (Requirement 3) */}
                <div className="rounded-xl border border-emerald-200/90 bg-emerald-50/40 p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <DollarSign className="h-4 w-4 text-emerald-700" />
                      <span className="text-xs font-semibold text-ink">Miscellaneous Expenses Today</span>
                    </div>
                    <span className="text-[11px] text-ink-subtle">Incidental site expenses</span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Expense Description
                      </label>
                      <input
                        type="text"
                        value={miscDescription}
                        onChange={(e) => setMiscDescription(e.target.value)}
                        placeholder="e.g. Local transport, courier, tea/water..."
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Amount (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={miscAmount}
                        onChange={(e) => setMiscAmount(e.target.value)}
                        placeholder="e.g. 500"
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink mb-1">
                        Receipt / Reference Notes
                      </label>
                      <input
                        type="text"
                        value={miscRemarks}
                        onChange={(e) => setMiscRemarks(e.target.value)}
                        placeholder="e.g. Cash paid with voucher/bill"
                        className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                      />
                    </div>
                  </div>
                </div>

                {/* Remarks */}
                <div>
                  <label className="block text-xs font-medium text-ink mb-1.5">
                    Remarks / Site Constraints (Optional)
                  </label>
                  <input
                    type="text"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Weather delays, tool repairs, delivery notes, or site constraints..."
                    className="w-full rounded-lg border border-line bg-white px-3 py-2 text-xs text-ink focus:border-brand-500 focus:outline-hidden"
                  />
                </div>

                {/* Direct Camera Capture & Photos */}
                <div className="rounded-xl border border-line bg-canvas/40 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-ink flex items-center gap-1.5">
                        <Camera className="h-4 w-4 text-brand-600" />
                        Site Work Photos
                      </p>
                      <p className="text-[11px] text-ink-subtle">
                        Capture directly from device camera or attach from gallery
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-brand-800 transition-colors"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Take Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-canvas transition-colors"
                      >
                        <ImageIcon className="h-3.5 w-3.5 text-ink-muted" />
                        Upload
                      </button>
                    </div>
                  </div>

                  {/* Thumbnail Previews */}
                  {previewUrls.length > 0 && (
                    <div className="flex flex-wrap gap-2.5 pt-2 border-t border-line/60">
                      {previewUrls.map((preview, idx) => (
                        <div
                          key={idx}
                          className="group relative h-20 w-20 overflow-hidden rounded-lg border border-line bg-white shadow-2xs"
                        >
                          <img
                            src={preview.url}
                            alt={preview.name}
                            className="h-full w-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemovePhoto(idx)}
                            className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-rose-600 text-white opacity-90 hover:opacity-100"
                            title="Remove photo"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Over the approved allocation: the server asks for a reason (no budget figures are shown to contractors). */}
                {taskId && needsExcessReason && (
                  <div className="rounded-lg border border-rose-300 bg-rose-50/80 p-3 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                      <p className="text-xs text-rose-900">
                        This update exceeds the approved allocation for the {selectedSubtask ? 'subtask' : 'task'}. Give a reason - the update is sent to Admin for approval.
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-rose-950 mb-1">
                        Reason <span className="text-rose-600">*</span>
                      </label>
                      <textarea
                        rows={2}
                        value={excessReason}
                        onChange={(e) => setExcessReason(e.target.value)}
                        required
                        placeholder="Why is the extra work / material needed (e.g. unforeseen rock excavation, design change)…"
                        className="w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus:border-rose-500 focus:outline-hidden"
                      />
                    </div>
                  </div>
                )}

                <Button type="submit" disabled={submitting} className="w-full justify-center">
                  <FileCheck className="h-4 w-4" />
                  {submitting ? 'Submitting Update...' : 'Submit Daily Work Update'}
                </Button>
              </form>
            </CardBody>
          </Card>
        </div>
      )}

      {/* Daily Work Detail Modal (Opens when user clicks on ANY row in the table) */}
      <DailyWorkDetailModal
        updateId={selectedDetailId}
        isOpen={Boolean(selectedDetailId)}
        onClose={() => setSelectedDetailId(null)}
      />
    </>
  );
}
