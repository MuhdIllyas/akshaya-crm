// The picture at the top of the bill reminder, for one WhatsApp account. It is sent with every
// reminder, and reminders can't be sent without it.

import { useRef, useState } from "react";
import axios from "axios";
import { toast } from "react-toastify";
import { FiImage } from "react-icons/fi";

const API = import.meta.env.VITE_API_URL;

export default function ReminderImage({ account, onSaved }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  if (!account) return null;

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same file can be chosen again
    if (!file) return;
    setBusy(true);
    setProblem("");
    try {
      const form = new FormData();
      form.append("image", file);
      const { data } = await axios.put(`${API}/api/communication/accounts/${account.id}/reminder-image`, form, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
      });
      onSaved(account.id, data.reminder_image);
      if (data.warning) setProblem(data.warning);
      else toast.success("Picture saved");
    } catch (err) {
      setProblem(err.response?.data?.error || "Couldn't save the picture. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 md:max-w-xl">
      <p className="text-sm font-medium text-slate-800">Picture at the top</p>
      <p className="text-sm text-slate-600">
        {account.reminder_image ? "Sent with every bill reminder from this account." : "Reminders can't be sent until you add it. Use a JPG or PNG, 1200 × 628."}
      </p>
      {account.reminder_image && (
        <img src={`${API}${account.reminder_image}`} alt="Picture sent with bill reminders" className="mt-2 w-full max-w-xs rounded-xl border border-slate-200" />
      )}
      <input ref={input} type="file" accept="image/png,image/jpeg" onChange={upload} className="hidden" aria-label="Picture for bill reminders" />
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="mt-2 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
      >
        <FiImage aria-hidden="true" /> {busy ? "Saving…" : account.reminder_image ? "Change picture" : "Add picture"}
      </button>
      {problem && <p role="alert" className="mt-2 text-sm text-rose-700 [overflow-wrap:anywhere]">{problem}</p>}
    </div>
  );
}
