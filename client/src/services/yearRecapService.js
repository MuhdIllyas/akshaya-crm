// Year recap (server: routes/yearRecap.js).
import axios from 'axios';

const api = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api/yearrecap` });
api.interceptors.request.use((config) => {
  config.headers.Authorization = `Bearer ${localStorage.getItem('token')}`;
  return config;
});

export const getPendingRecap = async () => (await api.get('/pending')).data;          // { year | null }
export const getRecapYears = async () => (await api.get('/years')).data;               // { years }
export const getMyRecap = async (year) => (await api.get(`/mine/${year}`)).data;      // { recap, message }
export const markRecapSeen = async (year) => (await api.post(`/mine/${year}/seen`)).data;
export const previewRecap = async (staffId) => (await api.get('/preview', { params: { staffId } })).data;
export const getRecapMessage = async (centreId) =>
  (await api.get('/message', { params: centreId ? { centre_id: centreId } : {} })).data;
export const saveRecapMessage = async (body) => (await api.put('/message', body)).data;
