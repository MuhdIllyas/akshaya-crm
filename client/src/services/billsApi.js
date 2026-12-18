import axios from "axios";

const API = `${import.meta.env.VITE_API_URL}/api/bills`;
const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
const data = (p) => p.then((r) => r.data);

export const billError = (err) =>
  err.response?.data?.error || "Couldn't reach the server. Check the connection and try again.";

// Phone numbers and bill numbers go in the body, never in the address
export const savedBills = (serviceId, subcategoryId, phone, signal) =>
  data(axios.post(`${API}/saved`, { serviceId, subcategoryId, phone }, { ...auth(), signal }));
export const findBill = (serviceId, subcategoryId, details, phone, signal) =>
  data(axios.post(`${API}/find`, { serviceId, subcategoryId, details, phone }, { ...auth(), signal }));
export const saveBillSettings = (serviceId, kind, settings) =>
  data(axios.put(`${API}/settings/${serviceId}`, { kind, settings }, auth()));
/** One type's own bill details; settings null = the same as the service. */
export const saveTypeBillSettings = (serviceId, typeId, settings) =>
  data(axios.put(`${API}/settings/${serviceId}/types/${typeId}`, { settings }, auth()));

// Fetch bill: the website's CAPTCHA picture comes first, staff type it, then the bill
export const startFetch = (site) => data(axios.post(`${API}/fetch/start`, { site }, auth()));
export const refreshCaptcha = (session) => data(axios.post(`${API}/fetch/captcha`, { session }, auth()));
export const getFetched = (body) => data(axios.post(`${API}/fetch/get`, body, auth()));

export const listBills = (body) => data(axios.post(`${API}/list`, body, auth()));
export const getBill = (id) => data(axios.get(`${API}/${id}`, auth()));
export const billAction = (id, action, body = {}) => data(axios.post(`${API}/${id}/${action}`, body, auth()));
export const updateBillAccount = (accountId, body) => data(axios.put(`${API}/accounts/${accountId}`, body, auth()));

// Who may open the page: asked once per sign-in
let asked = null;
export function billsAccess() {
  const token = localStorage.getItem("token");
  if (asked?.token !== token) {
    const answer = data(axios.get(`${API}/access`, auth())).then((d) => !!d.allowed);
    const mine = { token, answer };
    asked = mine;
    answer.catch(() => { if (asked === mine) asked = null; });
  }
  return asked.answer.catch(() => false);
}
