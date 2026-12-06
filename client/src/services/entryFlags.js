/* Flagged entries (server/routes/entryFlags.js): a supervisor sends an entry back to
   its staff member with a reason; the staff member replies; the supervisor closes it. */

const API = import.meta.env.VITE_API_URL;

const call = async (method, path, body) => {
  const res = await fetch(`${API}/api/entry-flags${path}`, {
    method,
    headers: { Authorization: `Bearer ${localStorage.getItem("token")}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed (${res.status})`);
  return data;
};

export const getMyFlags = () => call("GET", "/mine");
export const getCentreFlags = () => call("GET", "");
export const flagEntry = (entryId, reason) => call("POST", "", { entry_id: entryId, reason });
export const replyToFlag = (flagId, reply) => call("POST", `/${flagId}/reply`, { reply });
export const resolveFlag = (flagId) => call("POST", `/${flagId}/resolve`);
