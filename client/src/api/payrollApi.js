import axiosClient from './axiosClient';

/** Payroll: employee salary + payslips, company labour month bifurcation (server routes/payrollRoutes.js). */
const data = (r) => r.data.data;

export const payrollApi = {
  salaries: (params) => axiosClient.get('/payroll/salaries', { params }).then(data),
  updateSalary: (employeeId, payload) => axiosClient.put(`/payroll/salaries/${employeeId}`, payload).then(data),
  month: (month, search) => axiosClient.get('/payroll/payslips', { params: { month, search } }).then(data),
  generate: (payload) => axiosClient.post('/payroll/payslips/generate', payload).then(data),
  payslip: (id) => axiosClient.get(`/payroll/payslips/${id}`).then(data),
  updatePayslip: (id, payload) => axiosClient.patch(`/payroll/payslips/${id}`, payload).then(data),
  markPaid: (id, paidOn) => axiosClient.post(`/payroll/payslips/${id}/paid`, { paid_on: paidOn }).then(data),
  deletePayslip: (id) => axiosClient.delete(`/payroll/payslips/${id}`).then(data),
  sharePayslip: (id) => axiosClient.post(`/payroll/payslips/${id}/share`, {}).then(data),
  labour: (month, search) => axiosClient.get('/payroll/labour', { params: { month, search } }).then(data),
  labourDetail: (workerId, month) => axiosClient.get(`/payroll/labour/${workerId}`, { params: { month } }).then(data),
  addLabourPayment: (workerId, payload) => axiosClient.post(`/payroll/labour/${workerId}/payments`, payload).then(data),
  deleteLabourPayment: (id) => axiosClient.delete(`/payroll/labour/payments/${id}`).then(data),
  setLabourPay: (workerId, payload) => axiosClient.put(`/payroll/labour/${workerId}/pay`, payload).then(data),
};
