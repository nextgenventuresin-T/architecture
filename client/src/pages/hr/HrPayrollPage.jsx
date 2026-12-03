import { useState } from 'react';
import PageHeader from '../../components/layout/PageHeader';
import EmployeePayrollPanel from '../../components/finance/EmployeePayrollPanel';
import LabourPayrollPanel from '../../components/finance/LabourPayrollPanel';

/** HR > Payroll: employee payslips and company labour month bifurcation (same screens as Finance). */
export default function HrPayrollPage() {
  const [tab, setTab] = useState('employees');
  const tabs = [['employees', 'Company Employee Finance'], ['labour', 'Daily Wages Worker Finance']];
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll" description="Monthly payslips for employees and month-end settlement for company labour." />
      <div className="flex gap-1 overflow-x-auto rounded-lg border border-slate-200 bg-white p-1.5 shadow-sm">
        {tabs.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)}
            className={`whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium ${tab === id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'employees' ? <EmployeePayrollPanel /> : <LabourPayrollPanel />}
    </div>
  );
}
