'use strict';

const { pool } = require('../config/db');
const ApiError = require('../utils/ApiError');

/**
 * PAYROLL.
 *
 * Company employees - salary structure entered per employee (Basic, HRA, Conveyance, Special,
 * Other; EPF, ESIC, PT, TDS). A month's payslip:
 *   per day     = component / days in the month
 *   paid days   = days in month - LOP days (absent days + unpaid leave, editable)
 *   earnings    = each component x paid days / days in month
 *   EPF / ESIC  = scaled the same way; PT and TDS are fixed monthly amounts
 *   net pay     = earnings - (EPF + ESIC + TDS + PT + salary advance)
 *
 * Company labour (daily wages / salary based) - month bifurcation from attendance:
 *   days worked = present + half days x 0.5; leave / absent days are unpaid
 *   per day     = monthly salary / days in month (salary based) or the daily rate
 *   earned      = per day x days worked
 *   paid        = part payments made during the month (+ the month-end settlement)
 *   balance     = earned - paid  -> what is still to be paid at month end
 */

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const EARN = ['basic', 'hra', 'conveyance', 'special', 'other'];
const SCALED_DED = ['epf', 'esic'];
const FIXED_DED = ['pt', 'tds'];

function monthInfo(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw ApiError.badRequest('Check the highlighted fields.', { month: 'Choose the month.' });
  const [y, m] = month.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  return { month, first: `${month}-01`, last: `${month}-${String(days).padStart(2, '0')}`, days };
}

// ---------------------------------------------------------------- salary structure
const SALARY_COLS = ['pay_basic', 'pay_hra', 'pay_conveyance', 'pay_special', 'pay_other', 'pay_epf', 'pay_esic', 'pay_pt', 'pay_tds'];
const INFO_COLS = ['pay_uan', 'pay_pf_no', 'pay_esic_no', 'pay_pan', 'pay_bank_name', 'pay_bank_account', 'pay_bank_ifsc', 'pay_function'];

const toSalary = (e) => ({
  employeeId: e.id, employeeCode: e.employee_code, name: e.full_name, designation: e.designation, department: e.department,
  joiningDate: e.joining_date, userId: e.user_id, email: e.email, phone: e.phone, isActive: Boolean(e.is_active ?? 1),
  basic: num(e.pay_basic), hra: num(e.pay_hra), conveyance: num(e.pay_conveyance), special: num(e.pay_special), other: num(e.pay_other),
  epf: num(e.pay_epf), esic: num(e.pay_esic), pt: num(e.pay_pt), tds: num(e.pay_tds),
  gross: r2(num(e.pay_basic) + num(e.pay_hra) + num(e.pay_conveyance) + num(e.pay_special) + num(e.pay_other)),
  uan: e.pay_uan, pfNo: e.pay_pf_no, esicNo: e.pay_esic_no, pan: e.pay_pan, bankName: e.pay_bank_name,
  bankAccount: e.pay_bank_account, bankIfsc: e.pay_bank_ifsc, function: e.pay_function || e.department,
});

async function listSalaries({ search } = {}) {
  const params = [];
  let where = "WHERE COALESCE(e.status, 'active') <> 'terminated'";
  if (search) { where += ' AND (e.full_name LIKE ? OR e.employee_code LIKE ? OR e.designation LIKE ?)'; params.push(...Array(3).fill(`%${search}%`)); }
  const [rows] = await pool.query(`SELECT e.* FROM employees e ${where} ORDER BY e.full_name`, params);
  return rows.map(toSalary);
}

async function updateSalary(employeeId, payload) {
  const [[e]] = await pool.query('SELECT id FROM employees WHERE id = ?', [employeeId]);
  if (!e) throw ApiError.notFound('Employee not found.');
  const camel = (c) => c.replace(/^pay_/, '').replace(/_([a-z])/g, (_, x) => x.toUpperCase());
  const alias = { pay_pf_no: 'pfNo', pay_esic_no: 'esicNo', pay_bank_name: 'bankName', pay_bank_account: 'bankAccount', pay_bank_ifsc: 'bankIfsc' };
  const sets = [];
  const params = [];
  const errs = {};
  for (const c of SALARY_COLS) {
    const v = payload[c] ?? payload[camel(c)];
    if (v === undefined) continue;
    const n = v === '' || v === null ? null : Number(v);
    if (n !== null && !(n >= 0)) { errs[camel(c)] = 'Enter 0 or more.'; continue; }
    sets.push(`${c} = ?`); params.push(n);
  }
  for (const c of INFO_COLS) {
    const v = payload[c] ?? payload[alias[c] || camel(c)];
    if (v === undefined) continue;
    sets.push(`${c} = ?`); params.push(String(v || '').trim() || null);
  }
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);
  if (sets.length) await pool.query(`UPDATE employees SET ${sets.join(', ')} WHERE id = ?`, [...params, employeeId]);
  const [[fresh]] = await pool.query('SELECT * FROM employees WHERE id = ?', [employeeId]);
  return toSalary(fresh);
}

// ---------------------------------------------------------------- payslips
/** LOP suggestion from the HR attendance: absent days + approved unpaid leave in the month. */
async function suggestedLop(employee, info) {
  if (!employee.user_id) return 0;
  const [[a]] = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN status = 'absent' THEN 1 WHEN status = 'half_day' THEN 0.5 ELSE 0 END), 0) AS lop
     FROM staff_attendance WHERE user_id = ? AND attendance_date BETWEEN ? AND ?`,
    [employee.user_id, info.first, info.last]
  ).catch(() => [[{ lop: 0 }]]);
  const [[l]] = await pool.query(
    `SELECT COALESCE(SUM(
        (DATEDIFF(LEAST(end_date, ?), GREATEST(start_date, ?)) + 1) * CASE WHEN half_day = 1 THEN 0.5 ELSE 1 END
      ), 0) AS lop
     FROM staff_leaves WHERE user_id = ? AND status = 'approved'
       AND LOWER(leave_type) IN ('unpaid', 'lop', 'loss_of_pay', 'without_pay')
       AND start_date <= ? AND end_date >= ?`,
    [info.last, info.first, employee.user_id, info.last, info.first]
  ).catch(() => [[{ lop: 0 }]]);
  return Math.min(info.days, num(a.lop) + num(l.lop));
}

function calcPayslip(sal, days, lopDays, advance) {
  const lop = Math.min(days, Math.max(0, num(lopDays)));
  const paid = r2(days - lop);
  const f = days > 0 ? paid / days : 0;
  const out = { days_in_month: days, lop_days: lop, paid_days: paid };
  for (const k of EARN) out[k] = r2(num(sal[k]) * f);
  for (const k of SCALED_DED) out[k] = r2(num(sal[k]) * f);
  for (const k of FIXED_DED) out[k] = paid > 0 ? r2(num(sal[k])) : 0;
  out.advance = r2(Math.max(0, num(advance)));
  out.total_earnings = r2(EARN.reduce((s, k) => s + out[k], 0));
  out.total_deductions = r2(out.epf + out.esic + out.tds + out.pt + out.advance);
  out.net_pay = r2(out.total_earnings - out.total_deductions);
  return out;
}

const PAYSLIP_SELECT = `SELECT ps.*, e.employee_code, e.full_name, e.designation, e.department, e.joining_date, e.email, e.phone,
    e.pay_uan, e.pay_pf_no, e.pay_esic_no, e.pay_pan, e.pay_bank_name, e.pay_bank_account, e.pay_bank_ifsc, e.pay_function
  FROM payslips ps JOIN employees e ON e.id = ps.employee_id`;

function toPayslip(r) {
  const money = (k) => num(r[k]);
  return {
    id: r.id, employeeId: r.employee_id, month: r.month, status: r.status, paidOn: r.paid_on, notes: r.notes,
    employee: {
      code: r.employee_code, name: r.full_name, designation: r.designation, function: r.pay_function || r.department,
      joiningDate: r.joining_date, email: r.email, phone: r.phone, uan: r.pay_uan, pfNo: r.pay_pf_no, esicNo: r.pay_esic_no,
      pan: r.pay_pan, bankName: r.pay_bank_name, bankAccount: r.pay_bank_account, bankIfsc: r.pay_bank_ifsc,
    },
    daysInMonth: Number(r.days_in_month), lopDays: Number(r.lop_days), paidDays: Number(r.paid_days),
    earnings: { basic: money('basic'), hra: money('hra'), conveyance: money('conveyance'), special: money('special'), other: money('other') },
    deductions: { epf: money('epf'), esic: money('esic'), tds: money('tds'), advance: money('advance'), pt: money('pt') },
    totalEarnings: money('total_earnings'), totalDeductions: money('total_deductions'), netPay: money('net_pay'),
  };
}

async function payslipCompany() {
  const [[c]] = await pool.query('SELECT * FROM company_profiles ORDER BY is_default_payslip DESC, id DESC LIMIT 1');
  return c ? require('./billsService').toCompany(c) : null;
}

async function getPayslip(id) {
  const [[r]] = await pool.query(`${PAYSLIP_SELECT} WHERE ps.id = ?`, [id]);
  if (!r) throw ApiError.notFound('Payslip not found.');
  return { ...toPayslip(r), company: await payslipCompany() };
}

/** The month's payroll: every employee with a salary, with their payslip if made. */
async function monthPayroll({ month, search } = {}) {
  const info = monthInfo(month);
  const staff = (await listSalaries({ search })).filter((s) => s.gross > 0 || s.isActive);
  const [slips] = await pool.query(`${PAYSLIP_SELECT} WHERE ps.month = ?`, [info.month]);
  const byEmp = new Map(slips.map((r) => [Number(r.employee_id), toPayslip(r)]));
  const rows = staff.map((s) => ({ ...s, payslip: byEmp.get(Number(s.employeeId)) || null }));
  const made = rows.filter((r) => r.payslip);
  return {
    month: info.month, daysInMonth: info.days, rows,
    summary: {
      employees: rows.length, payslips: made.length,
      gross: r2(made.reduce((s, r) => s + r.payslip.totalEarnings, 0)),
      deductions: r2(made.reduce((s, r) => s + r.payslip.totalDeductions, 0)),
      net: r2(made.reduce((s, r) => s + r.payslip.netPay, 0)),
      paid: r2(made.filter((r) => r.payslip.status === 'paid').reduce((s, r) => s + r.payslip.netPay, 0)),
    },
  };
}

/** Make (or remake) payslips for the month. Existing paid payslips are never changed. */
async function generatePayslips({ month, employee_ids: ids, overwrite }, userId) {
  const info = monthInfo(month);
  const params = [];
  let where = "WHERE COALESCE(e.status, 'active') <> 'terminated'";
  if (Array.isArray(ids) && ids.length) { where += ' AND e.id IN (?)'; params.push(ids.map(Number)); }
  const [emps] = await pool.query(`SELECT e.* FROM employees e ${where}`, params);
  let created = 0; let skipped = 0;
  for (const e of emps) {
    const sal = toSalary(e);
    if (!(sal.gross > 0)) { skipped += 1; continue; }
    const [[ex]] = await pool.query('SELECT id, status, advance FROM payslips WHERE employee_id = ? AND month = ?', [e.id, info.month]);
    if (ex && (ex.status === 'paid' || !overwrite)) { skipped += 1; continue; }
    const lop = await suggestedLop(e, info);
    const c = calcPayslip(sal, info.days, lop, ex ? ex.advance : 0);
    if (ex) {
      await pool.query(`UPDATE payslips SET ${Object.keys(c).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(c), ex.id]);
    } else {
      await pool.query(
        `INSERT INTO payslips (employee_id, month, ${Object.keys(c).join(', ')}, created_by) VALUES (?, ?, ${Object.keys(c).map(() => '?').join(', ')}, ?)`,
        [e.id, info.month, ...Object.values(c), userId || null]
      );
    }
    created += 1;
  }
  return { month: info.month, created, skipped };
}

/** Edit one payslip: LOP days, advance, notes - or set any amount by hand. Recalculated unless amounts are given. */
async function updatePayslip(id, payload) {
  const [[ps]] = await pool.query('SELECT * FROM payslips WHERE id = ?', [id]);
  if (!ps) throw ApiError.notFound('Payslip not found.');
  if (ps.status === 'paid' && payload.status !== 'draft') throw ApiError.badRequest('This payslip is marked paid. Mark it unpaid first to change it.');
  const [[e]] = await pool.query('SELECT * FROM employees WHERE id = ?', [ps.employee_id]);
  const lop = payload.lop_days !== undefined ? num(payload.lop_days) : num(ps.lop_days);
  if (lop < 0 || lop > ps.days_in_month) throw ApiError.badRequest('Check the highlighted fields.', { lop_days: `Between 0 and ${ps.days_in_month}.` });
  const advance = payload.advance !== undefined ? num(payload.advance) : num(ps.advance);
  if (advance < 0) throw ApiError.badRequest('Check the highlighted fields.', { advance: 'Enter 0 or more.' });
  let c = calcPayslip(toSalary(e), Number(ps.days_in_month), lop, advance);
  // Manual amounts (e.g. a one-off allowance) override the calculation.
  const manual = payload.amounts && typeof payload.amounts === 'object' ? payload.amounts : null;
  if (manual) {
    for (const k of [...EARN, ...SCALED_DED, ...FIXED_DED]) if (manual[k] !== undefined && manual[k] !== '') c[k] = r2(Math.max(0, num(manual[k])));
    c.total_earnings = r2(EARN.reduce((s, k) => s + c[k], 0));
    c.total_deductions = r2(c.epf + c.esic + c.tds + c.pt + c.advance);
    c.net_pay = r2(c.total_earnings - c.total_deductions);
  }
  if (payload.status === 'draft') c = { ...c, status: 'draft', paid_on: null };
  if (payload.notes !== undefined) c.notes = String(payload.notes || '').trim() || null;
  await pool.query(`UPDATE payslips SET ${Object.keys(c).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(c), id]);
  return getPayslip(id);
}

async function markPayslipPaid(id, { paid_on: paidOn } = {}) {
  const [[ps]] = await pool.query('SELECT id FROM payslips WHERE id = ?', [id]);
  if (!ps) throw ApiError.notFound('Payslip not found.');
  await pool.query("UPDATE payslips SET status = 'paid', paid_on = ? WHERE id = ?", [paidOn || new Date().toISOString().slice(0, 10), id]);
  return getPayslip(id);
}

async function deletePayslip(id) {
  const [[ps]] = await pool.query('SELECT status FROM payslips WHERE id = ?', [id]);
  if (!ps) throw ApiError.notFound('Payslip not found.');
  if (ps.status === 'paid') throw ApiError.badRequest('A paid payslip cannot be deleted. Mark it unpaid first.');
  await pool.query('DELETE FROM payslips WHERE id = ?', [id]);
  await pool.query("DELETE FROM share_links WHERE kind = 'payslip' AND ref_id = ?", [id]);
  return { id: Number(id), deleted: true };
}

// ---------------------------------------------------------------- company labour
const COMPANY_WHERE = "(w.is_company_labour = 1 OR w.worker_type = 'company_labour')";
const FACTOR = "CASE a.status WHEN 'PRESENT' THEN 1 WHEN 'HALF_DAY' THEN 0.5 ELSE 0 END";

/** The month's bifurcation for every company labourer. */
async function labourMonth({ month, search } = {}) {
  const info = monthInfo(month);
  const params = [info.first, info.last, info.first, info.last, info.first, info.last, info.first, info.last, info.month, info.month];
  let where = `WHERE ${COMPANY_WHERE}`;
  if (search) { where += ' AND (w.full_name LIKE ? OR w.worker_code LIKE ? OR w.skill_category LIKE ?)'; params.push(...Array(3).fill(`%${search}%`)); }
  const [rows] = await pool.query(
    `SELECT w.id, w.worker_code, w.full_name, w.phone, w.skill_category, w.daily_rate, w.monthly_salary, w.status,
       (SELECT COALESCE(SUM(${FACTOR}), 0) FROM attendance_records a WHERE a.contractor_worker_id = w.id AND a.labour_type = 'company_labour' AND a.attendance_date BETWEEN ? AND ?) AS days_worked,
       (SELECT COUNT(*) FROM attendance_records a WHERE a.contractor_worker_id = w.id AND a.labour_type = 'company_labour' AND a.attendance_date BETWEEN ? AND ? AND a.status = 'HALF_DAY') AS half_days,
       (SELECT COUNT(*) FROM attendance_records a WHERE a.contractor_worker_id = w.id AND a.labour_type = 'company_labour' AND a.attendance_date BETWEEN ? AND ? AND a.status IN ('ABSENT', 'LEAVE')) AS leave_days,
       (SELECT COALESCE(SUM(${FACTOR} * COALESCE(a.daily_wage, w.daily_rate, 0)), 0) FROM attendance_records a WHERE a.contractor_worker_id = w.id AND a.labour_type = 'company_labour' AND a.attendance_date BETWEEN ? AND ?) AS wage_earned,
       (SELECT COALESCE(SUM(p.amount), 0) FROM company_labour_payments p WHERE p.worker_id = w.id AND p.month = ? AND p.kind <> 'settlement') AS part_paid,
       (SELECT COALESCE(SUM(p.amount), 0) FROM company_labour_payments p WHERE p.worker_id = w.id AND p.month = ? AND p.kind = 'settlement') AS settled
     FROM contractor_workers w ${where}
     ORDER BY w.status = 'active' DESC, w.full_name`,
    params
  );
  const out = rows.map((r) => {
    const salaryBased = num(r.monthly_salary) > 0;
    const perDay = salaryBased ? r2(num(r.monthly_salary) / info.days) : num(r.daily_rate);
    const worked = num(r.days_worked);
    const earned = salaryBased ? r2(perDay * worked) : r2(num(r.wage_earned));
    const partPaid = r2(num(r.part_paid));
    const settled = r2(num(r.settled));
    return {
      workerId: r.id, code: r.worker_code, name: r.full_name, phone: r.phone, skill: r.skill_category, status: r.status,
      payBasis: salaryBased ? 'monthly' : 'daily', monthlySalary: num(r.monthly_salary) || null, dailyRate: num(r.daily_rate),
      perDay, daysInMonth: info.days, daysWorked: worked, halfDays: Number(r.half_days), leaveDays: Number(r.leave_days),
      earned, partPaid, settled, totalPaid: r2(partPaid + settled), balance: r2(earned - partPaid - settled),
    };
  }).filter((r) => r.status === 'active' || r.daysWorked > 0 || r.totalPaid > 0);
  const sum = (k) => r2(out.reduce((s, r) => s + r[k], 0));
  return {
    month: info.month, daysInMonth: info.days, rows: out,
    summary: { workers: out.length, earned: sum('earned'), partPaid: sum('partPaid'), settled: sum('settled'), balance: sum('balance') },
  };
}

/** One labourer's month: day-wise attendance and the payments made. */
async function labourDetail(workerId, month) {
  const info = monthInfo(month);
  const [[w]] = await pool.query(`SELECT w.* FROM contractor_workers w WHERE w.id = ? AND ${COMPANY_WHERE}`, [workerId]);
  if (!w) throw ApiError.notFound('Company labourer not found.');
  const [days] = await pool.query(
    `SELECT a.attendance_date, a.status, COALESCE(a.daily_wage, ?) AS daily_wage, s.name AS site_name
     FROM attendance_records a LEFT JOIN sites s ON s.id = a.site_id
     WHERE a.contractor_worker_id = ? AND a.labour_type = 'company_labour' AND a.attendance_date BETWEEN ? AND ?
     ORDER BY a.attendance_date`,
    [w.daily_rate || 0, workerId, info.first, info.last]
  );
  const [payments] = await pool.query(
    `SELECT p.*, u.full_name AS created_by_name FROM company_labour_payments p LEFT JOIN users u ON u.id = p.created_by
     WHERE p.worker_id = ? AND p.month = ? ORDER BY p.pay_date, p.id`,
    [workerId, info.month]
  );
  const summary = (await labourMonth({ month: info.month })).rows.find((r) => Number(r.workerId) === Number(workerId)) || null;
  return {
    summary,
    days: days.map((d) => ({ date: d.attendance_date, status: d.status, dailyWage: num(d.daily_wage), site: d.site_name })),
    payments: payments.map((p) => ({
      id: p.id, payDate: p.pay_date, amount: num(p.amount), kind: p.kind, mode: p.mode, reference: p.reference,
      notes: p.notes, createdByName: p.created_by_name,
    })),
  };
}

async function addLabourPayment(workerId, payload, userId) {
  const [[w]] = await pool.query(`SELECT w.id FROM contractor_workers w WHERE w.id = ? AND ${COMPANY_WHERE}`, [workerId]);
  if (!w) throw ApiError.notFound('Company labourer not found.');
  const info = monthInfo(payload.month);
  const amount = num(payload.amount);
  const errs = {};
  if (!(amount > 0)) errs.amount = 'Enter the amount paid.';
  const payDate = payload.pay_date || new Date().toISOString().slice(0, 10);
  const kind = payload.kind === 'settlement' ? 'settlement' : 'part';
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);
  await pool.query(
    `INSERT INTO company_labour_payments (worker_id, month, pay_date, amount, kind, mode, reference, notes, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [workerId, info.month, payDate, r2(amount), kind, String(payload.mode || 'cash').slice(0, 20),
      String(payload.reference || '').trim().slice(0, 80) || null, String(payload.notes || '').trim().slice(0, 255) || null, userId || null]
  );
  return labourDetail(workerId, info.month);
}

async function deleteLabourPayment(paymentId) {
  const [[p]] = await pool.query('SELECT worker_id, month FROM company_labour_payments WHERE id = ?', [paymentId]);
  if (!p) throw ApiError.notFound('Payment not found.');
  await pool.query('DELETE FROM company_labour_payments WHERE id = ?', [paymentId]);
  return labourDetail(p.worker_id, p.month);
}

async function setLabourPay(workerId, payload) {
  const [[w]] = await pool.query(`SELECT w.id FROM contractor_workers w WHERE w.id = ? AND ${COMPANY_WHERE}`, [workerId]);
  if (!w) throw ApiError.notFound('Company labourer not found.');
  const errs = {};
  const monthly = payload.monthly_salary === '' || payload.monthly_salary == null ? null : Number(payload.monthly_salary);
  if (monthly !== null && !(monthly >= 0)) errs.monthly_salary = 'Enter 0 or more.';
  const daily = payload.daily_rate === undefined || payload.daily_rate === '' ? undefined : Number(payload.daily_rate);
  if (daily !== undefined && !(daily >= 0)) errs.daily_rate = 'Enter 0 or more.';
  if (Object.keys(errs).length) throw ApiError.badRequest('Check the highlighted fields.', errs);
  await pool.query('UPDATE contractor_workers SET monthly_salary = ? WHERE id = ?', [monthly || null, workerId]);
  if (daily !== undefined) await pool.query('UPDATE contractor_workers SET daily_rate = ? WHERE id = ?', [daily, workerId]);
  return { workerId: Number(workerId), monthlySalary: monthly || null, dailyRate: daily };
}

module.exports = {
  monthInfo, calcPayslip, listSalaries, updateSalary, monthPayroll, generatePayslips, getPayslip, updatePayslip,
  markPayslipPaid, deletePayslip, labourMonth, labourDetail, addLabourPayment, deleteLabourPayment, setLabourPay,
};
