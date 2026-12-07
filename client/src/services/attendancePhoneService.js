import axios from "axios";
import { thisPhone } from "../utils/attendancePhone";

/* One phone per staff member (attendance): /api/attendance-phones */

const api = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api/attendance-phones` });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token")?.trim();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Where the signed-in person stands with this phone
export const getMyAttendancePhone = async () => (await api.post("/mine", { device: thisPhone() })).data;

// Ask to make this phone the attendance phone
export const requestAttendancePhone = async (reason) => (await api.post("/requests", { device: thisPhone(), reason })).data;

// Supervisor / admin: the centre's staff and their phones (a superadmin passes centreId)
export const getAttendancePhones = async (centreId) =>
  (await api.get("/", { params: centreId ? { centre_id: centreId } : {} })).data;

export const answerPhoneRequest = async (id, action, centreId) =>
  (await api.put(`/requests/${id}`, { action, ...(centreId ? { centre_id: centreId } : {}) })).data;

export const removeAttendancePhone = async (staffId, centreId) =>
  (await api.delete(`/${staffId}`, { params: centreId ? { centre_id: centreId } : {} })).data;
