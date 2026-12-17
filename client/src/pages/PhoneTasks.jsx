import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiPlus, FiCalendar, FiUser, FiPlayCircle, FiCheck, FiCornerUpLeft, FiXCircle, FiUserPlus, FiBriefcase, FiX,
} from "react-icons/fi";
import {
  isServiceTask, isClosedTask, isOpenTask, serviceLabel, closeTask, reassignTask, startServiceEntry,
  fetchServiceTitle, ServiceTaskFields,
} from "/src/components/tasks/ServiceTaskBits";
import { LoadError } from "@/components/phone/PhoneParts";
import { indiaDay as ymd, plural } from "@/utils/phoneDash";
import { AskCustomerButton } from "@/components/tasks/AskCustomer";

/* Tasks on a phone, for every role: /dashboard/<role>/tasks below 768 px.
   One list at a time (To do, Doing, Done, Closed) instead of the board, with the same
   rules as Messenger → Tasks on a computer: the person a task is given to moves it on;
   a service task is finished by saving its service entry; handing back or cancelling
   needs a note; an admin gives a closed task to someone else. Recurring templates and
   deleting a task stay on the full page. */

const API = import.meta.env.VITE_API_URL;
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("token")?.trim() || ""}` });

const call = async (path, options) => {
  const res = await fetch(`${API}${path}`, { headers: headers(), ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
};

const TABS = [
  ["pending", "To do"],
  ["in_progress", "Doing"],
  ["completed", "Done"],
  ["closed", "Closed"],
];
const tabOf = (t) => (isClosedTask(t) ? "closed" : t.status || "pending");

const QUICK_REASONS = {
  cancel: ["Customer does not have the required documents", "Customer no longer needs the service", "Customer not reachable"],
  decline: ["Not trained for this service", "Too much work today", "Needs a different centre"],
};

const todayYmd = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const dayText = (v) => {
  const [y, m, d] = ymd(v).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
};
const PRIORITY = {
  high: "bg-red-100 text-red-900",
  medium: "bg-amber-100 text-amber-950",
  low: "bg-emerald-100 text-emerald-900",
};

const NEW_TASK = { title: "", description: "", assignee: "", dueDate: "", priority: "medium", isService: false, serviceId: "", subcategoryId: "", customerName: "", customerPhone: "" };

const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const labelCls = "mb-1 block text-sm font-semibold text-slate-900";
const big = "inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-60";

// A sheet that rises from the bottom of the screen
const Sheet = ({ title, onClose, children }) => {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-slate-900/50" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
        className="max-h-[90%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-6">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-lg font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-11 w-11 place-items-center rounded-full text-slate-800 hover:bg-slate-100">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

const PhoneTasks = () => {
  const navigate = useNavigate();
  const role = (localStorage.getItem("role") || "staff").toLowerCase();
  const myId = String(localStorage.getItem("id") || "");
  const myName = localStorage.getItem("name") || "Me";
  const myCentre = localStorage.getItem("centre_id") || "";
  const isAdmin = role === "admin" || role === "superadmin";
  const messenger = `/dashboard/${role === "supervisor" ? "staff" : role}/messenger`;

  const [tasks, setTasks] = useState(null);
  const [staff, setStaff] = useState([]);
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState("mine");
  const [tab, setTab] = useState("pending");
  const [busy, setBusy] = useState(null); // task id being saved
  const [sheet, setSheet] = useState(null); // { kind: "new" } | { kind: "cancel" | "decline" | "reassign", task }
  const [form, setForm] = useState(NEW_TASK);
  const [note, setNote] = useState("");
  const [toStaff, setToStaff] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const centre = role !== "superadmin" && myCentre ? `&centre_id=${myCentre}` : "";
      const list = await call(`/api/tasks/all?limit=500${centre}`);
      setTasks(Array.isArray(list) ? list : []);
    } catch {
      setFailed(true);
      setTasks((t) => t || []);
    }
  }, [role, myCentre]);

  useEffect(() => {
    load();
    call("/api/chat/staff").then((d) => setStaff(Array.isArray(d) ? d : [])).catch(() => setStaff([]));
  }, [load]);

  const nameOf = useCallback((id) => {
    if (String(id) === myId) return "You";
    return staff.find((s) => String(s.id) === String(id))?.name || "";
  }, [staff, myId]);

  const scoped = useMemo(
    () => (tasks || []).filter((t) => scope === "all" || String(t.assigned_to) === myId || String(t.assigned_by) === myId),
    [tasks, scope, myId]
  );
  const counts = useMemo(() => {
    const c = { pending: 0, in_progress: 0, completed: 0, closed: 0 };
    scoped.forEach((t) => { c[tabOf(t)] = (c[tabOf(t)] || 0) + 1; });
    return c;
  }, [scoped]);
  const shown = useMemo(() => {
    const list = scoped.filter((t) => tabOf(t) === tab);
    // Open tasks: the ones due soonest first, undated last
    if (tab === "pending" || tab === "in_progress") {
      return [...list].sort((a, b) => (ymd(a.due_date) || "9999").localeCompare(ymd(b.due_date) || "9999"));
    }
    return list;
  }, [scoped, tab]);

  const closeSheet = useCallback(() => { setSheet(null); setError(""); setNote(""); setToStaff(""); }, []);

  const move = async (task, status) => {
    if (busy) return;
    setBusy(task.id);
    try {
      await call(`/api/tasks/${task.id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
      setTasks((list) => list.map((t) => (t.id === task.id ? { ...t, status } : t)));
      toast.success(status === "completed" ? "Task done" : status === "in_progress" ? "Task started" : "Moved back to To do");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const saveClose = async () => {
    if (saving) return;
    if (note.trim().length < 5) { setError("Write a short note saying why."); return; }
    setSaving(true);
    setError("");
    try {
      await closeTask(sheet.task.id, sheet.kind, note.trim());
      toast.success(sheet.kind === "cancel" ? "Task cancelled" : "Task handed back to the admin");
      closeSheet();
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveReassign = async () => {
    if (saving) return;
    if (!toStaff) { setError("Choose who gets this task."); return; }
    setSaving(true);
    setError("");
    try {
      await reassignTask(sheet.task.id, parseInt(toStaff, 10));
      toast.success("Task given to someone else");
      closeSheet();
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const assigneeCentre = () => {
    if (!form.assignee) return null;
    if (String(form.assignee) === myId) return myCentre || null;
    return staff.find((s) => String(s.id) === String(form.assignee))?.centre_id || null;
  };

  const saveNew = async (e) => {
    e.preventDefault();
    if (saving) return;
    const asService = form.isService && isAdmin;
    if (!asService && !form.title.trim()) { setError("Say what needs to be done."); return; }
    if (!form.assignee) { setError("Choose who the task is for."); return; }
    if (asService && !form.serviceId) { setError("Choose the service."); return; }
    if (asService && form.customerPhone && form.customerPhone.replace(/\D/g, "").length < 10) { setError("The customer's phone should have 10 digits."); return; }
    setSaving(true);
    setError("");
    try {
      let title = form.title.trim();
      if (asService && !title) {
        const svc = await fetchServiceTitle(assigneeCentre(), form.serviceId, form.subcategoryId);
        title = [svc || "Service", form.customerName.trim()].filter(Boolean).join(" for ");
      }
      await call("/api/tasks/add", {
        method: "POST",
        body: JSON.stringify({
          title,
          description: form.description,
          assigned_to: parseInt(form.assignee, 10),
          due_date: form.dueDate || null,
          priority: form.priority,
          ...(asService ? {
            task_kind: "service",
            related_service_id: parseInt(form.serviceId, 10),
            related_subcategory_id: form.subcategoryId ? parseInt(form.subcategoryId, 10) : null,
            customer_name: form.customerName.trim() || null,
            customer_phone: form.customerPhone.trim() || null,
          } : {}),
        }),
      });
      toast.success("Task added");
      closeSheet();
      setForm(NEW_TASK);
      setTab("pending");
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const onForm = (e) => { setForm((f) => ({ ...f, [e.target.name]: e.target.value })); setError(""); };
  const errorBox = error && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>;
  const today = todayYmd();

  const card = (t) => {
    const mine = String(t.assigned_to) === myId;
    const open = isOpenTask(t);
    const service = isServiceTask(t);
    const due = ymd(t.due_date);
    const late = open && due && due < today;
    const customer = [t.service_customer_name, t.service_phone].filter(Boolean).join(" · ");
    const saving_ = busy === t.id;
    return (
      <li key={t.id} className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex items-start gap-2">
          <h3 className="min-w-0 flex-1 break-words text-base font-semibold text-slate-900">{t.title}</h3>
          <span className={`shrink-0 rounded-lg px-2 py-0.5 text-xs font-semibold capitalize ${PRIORITY[String(t.priority || "medium").toLowerCase()] || PRIORITY.medium}`}>
            {t.priority || "medium"}
          </span>
        </div>
        {t.description && <p className="mt-1 whitespace-pre-line break-words text-sm text-slate-700">{t.description}</p>}

        {service && (
          <p className="mt-2 flex items-start gap-1.5 text-sm font-medium text-navy-800">
            <FiBriefcase className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{serviceLabel(t) || "Service"}{customer ? ` · ${customer}` : ""}</span>
          </p>
        )}

        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
          {due && (
            <span className={`inline-flex items-center gap-1.5 ${late ? "font-semibold text-red-800" : ""}`}>
              <FiCalendar className="h-4 w-4" aria-hidden="true" /> {late ? "Was due" : "Due"} {due === today ? "today" : dayText(due)}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <FiUser className="h-4 w-4" aria-hidden="true" />
            {mine ? (t.assigned_by_name && String(t.assigned_by) !== myId ? `From ${t.assigned_by_name}` : "For you") : `For ${nameOf(t.assigned_to) || "someone else"}`}
          </span>
        </p>

        {isClosedTask(t) && (
          <p className="mt-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950">
            <span className="font-semibold">{t.status === "declined" ? "Handed back" : "Cancelled"}{t.closed_by_name ? ` by ${t.closed_by_name}` : ""}.</span>{" "}
            {t.close_reason || ""}
          </p>
        )}

        {(mine || isAdmin) && (open || isClosedTask(t) || (mine && t.status === "completed" && !service)) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {mine && open && service && !t.related_service_entry_id && (
              <button type="button" onClick={() => startServiceEntry(navigate, t)} className={`${big} flex-1 bg-navy-700 text-white`}>
                <FiPlayCircle className="h-5 w-5" aria-hidden="true" /> Start the entry
              </button>
            )}
            {mine && open && !service && (t.status || "pending") === "pending" && (
              <button type="button" disabled={saving_} onClick={() => move(t, "in_progress")} className={`${big} flex-1 border border-navy-700 bg-white text-navy-800`}>
                <FiPlayCircle className="h-5 w-5" aria-hidden="true" /> Start
              </button>
            )}
            {mine && open && (!service || t.related_service_entry_id) && (
              <button type="button" disabled={saving_} onClick={() => move(t, "completed")} className={`${big} flex-1 bg-navy-700 text-white`}>
                <FiCheck className="h-5 w-5" aria-hidden="true" /> {saving_ ? "Saving…" : "Done"}
              </button>
            )}
            {mine && t.status === "completed" && !service && (
              <button type="button" disabled={saving_} onClick={() => move(t, "pending")} className={`${big} border border-slate-500 bg-white text-slate-900`}>
                Not done yet
              </button>
            )}
            {mine && open && service && (
              <button type="button" onClick={() => setSheet({ kind: "decline", task: t })} className={`${big} border border-slate-500 bg-white text-slate-900`}>
                <FiCornerUpLeft className="h-5 w-5" aria-hidden="true" /> Hand back
              </button>
            )}
            <AskCustomerButton task={t} user={{ id: myId, role: isAdmin ? "admin" : "staff" }} iconSize={20} className={`${big} border border-slate-500 bg-white text-slate-900`} />
            {open && (mine || isAdmin) && (
              <button type="button" onClick={() => setSheet({ kind: "cancel", task: t })} className={`${big} border border-red-700 bg-white text-red-800`}>
                <FiXCircle className="h-5 w-5" aria-hidden="true" /> Cancel
              </button>
            )}
            {isAdmin && isClosedTask(t) && (
              <button type="button" onClick={() => setSheet({ kind: "reassign", task: t })} className={`${big} flex-1 bg-navy-700 text-white`}>
                <FiUserPlus className="h-5 w-5" aria-hidden="true" /> Give to someone else
              </button>
            )}
          </div>
        )}
        {mine && open && service && !t.related_service_entry_id && (
          <p className="mt-2 text-sm text-slate-600">Saving the service entry finishes this task.</p>
        )}
      </li>
    );
  };

  const closing = sheet && (sheet.kind === "cancel" || sheet.kind === "decline");
  const sameCentre = sheet?.kind === "reassign" ? staff.filter((s) => String(s.centre_id) === String(sheet.task.centre_id)) : [];

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-24 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl">
      <fieldset className="mb-3">
        <legend className="sr-only">Whose tasks</legend>
        <div className="grid grid-cols-2 gap-2">
          {[["mine", "Mine"], ["all", role === "superadmin" ? "All centres" : "Whole centre"]].map(([v, text]) => (
            <label key={v} className="cursor-pointer">
              <input type="radio" name="task-scope" checked={scope === v} onChange={() => setScope(v)} className="peer sr-only" />
              <span className="flex min-h-[44px] items-center justify-center rounded-full border border-slate-400 bg-white px-3 text-sm font-semibold text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2">
                {text}
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div role="tablist" aria-label="Task lists" className="mb-4 grid grid-cols-4 gap-1 rounded-2xl bg-navy-100 p-1">
        {TABS.map(([id, text]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl text-sm font-semibold ${tab === id ? "bg-white text-navy-900 shadow-sm" : "text-navy-900/80"}`}>
            <span>{text}</span>
            <span className="text-xs font-medium">{counts[id] || 0}</span>
          </button>
        ))}
      </div>

      {failed && <LoadError text="Couldn't load the tasks." onRetry={load} />}

      {tasks === null ? (
        <p className="px-1 text-sm text-slate-700">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">
          {tab === "pending" ? "Nothing to do here. Tap “New task” to add one." : tab === "in_progress" ? "Nothing in progress." : tab === "completed" ? "No finished tasks yet." : "No tasks were handed back or cancelled."}
        </p>
      ) : (
        <>
          <p className="mb-2 px-1 text-sm text-slate-700">{plural(shown.length, "task")}</p>
          <ul className="space-y-2">{shown.map(card)}</ul>
        </>
      )}

      <Link to={messenger} state={{ openTasksView: true, tasksScope: scope, fullTasks: true }}
        className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white text-sm font-semibold text-navy-700">
        Full page (board, repeating tasks, delete)
      </Link>

      <button type="button" onClick={() => { setForm({ ...NEW_TASK, assignee: isAdmin ? "" : myId }); setSheet({ kind: "new" }); }}
        className="fixed bottom-24 right-4 z-30 inline-flex min-h-[56px] items-center gap-2 rounded-2xl bg-navy-700 px-5 text-base font-semibold text-white shadow-lg md:bottom-8">
        <FiPlus className="h-5 w-5" aria-hidden="true" /> New task
      </button>

      {closing && (
        <Sheet title={sheet.kind === "cancel" ? "Cancel this task" : "Hand this task back"} onClose={closeSheet}>
          <p className="break-words text-sm text-slate-700">{sheet.task.title}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {QUICK_REASONS[sheet.kind].map((r) => (
              <button key={r} type="button" onClick={() => { setNote(r); setError(""); }}
                className="min-h-[44px] rounded-full border border-slate-400 bg-white px-3 text-left text-sm text-slate-900">{r}</button>
            ))}
          </div>
          <label htmlFor="pt-note" className={`${labelCls} mt-3`}>Why?</label>
          <textarea id="pt-note" rows={3} maxLength={1000} value={note} onChange={(e) => { setNote(e.target.value); setError(""); }}
            className={`${field} py-2`} />
          <p className="mt-1 text-sm text-slate-600">
            {sheet.kind === "cancel" ? "The note is saved on the task and sent to the person who gave it." : "The admin is told and can give the task to someone else."}
          </p>
          {errorBox}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" onClick={closeSheet} className={`${big} border border-slate-500 bg-white text-slate-900`}>Keep the task</button>
            <button type="button" onClick={saveClose} disabled={saving} className={`${big} bg-red-700 text-white`}>
              {saving ? "Saving…" : sheet.kind === "cancel" ? "Cancel task" : "Hand back"}
            </button>
          </div>
        </Sheet>
      )}

      {sheet?.kind === "reassign" && (
        <Sheet title="Give to someone else" onClose={closeSheet}>
          <p className="break-words text-sm text-slate-700">{sheet.task.title}</p>
          <label htmlFor="pt-to" className={`${labelCls} mt-3`}>Who gets it?</label>
          <select id="pt-to" value={toStaff} onChange={(e) => { setToStaff(e.target.value); setError(""); }} className={field}>
            <option value="">Choose a person</option>
            {sameCentre.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{String(s.id) === String(sheet.task.assigned_to) ? " (had it before)" : ""}</option>
            ))}
          </select>
          <p className="mt-1 text-sm text-slate-600">The task opens again in their To do list.</p>
          {errorBox}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" onClick={closeSheet} className={`${big} border border-slate-500 bg-white text-slate-900`}>Back</button>
            <button type="button" onClick={saveReassign} disabled={saving} className={`${big} bg-navy-700 text-white`}>{saving ? "Saving…" : "Give task"}</button>
          </div>
        </Sheet>
      )}

      {sheet?.kind === "new" && (
        <Sheet title="New task" onClose={closeSheet}>
          <form onSubmit={saveNew} noValidate>
            {isAdmin && (
              <fieldset className="mb-3">
                <legend className={labelCls}>Kind of task</legend>
                <div className="grid grid-cols-2 gap-2">
                  {[[false, "Ordinary task"], [true, "A service to do"]].map(([v, text]) => (
                    <label key={String(v)} className="cursor-pointer">
                      <input type="radio" name="pt-kind" checked={form.isService === v} onChange={() => { setForm((f) => ({ ...f, isService: v })); setError(""); }} className="peer sr-only" />
                      <span className="flex min-h-[44px] items-center justify-center rounded-xl border border-slate-400 bg-white px-2 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500">{text}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <label htmlFor="pt-title" className={labelCls}>What needs to be done?{form.isService && isAdmin ? " (optional)" : ""}</label>
            <input id="pt-title" name="title" value={form.title} onChange={onForm} maxLength={200} className={field}
              placeholder={form.isService && isAdmin ? "Left empty: the service and customer name" : ""} />

            <label htmlFor="pt-desc" className={`${labelCls} mt-3`}>Details (optional)</label>
            <textarea id="pt-desc" name="description" rows={2} value={form.description} onChange={onForm} className={`${field} py-2`} />

            <label htmlFor="pt-who" className={`${labelCls} mt-3`}>Who is it for?</label>
            <select id="pt-who" name="assignee" value={form.assignee} onChange={onForm} className={field}>
              <option value="">Choose a person</option>
              {!staff.some((s) => String(s.id) === myId) && <option value={myId}>{myName} (me)</option>}
              {staff.map((s) => <option key={s.id} value={s.id}>{s.name}{String(s.id) === myId ? " (me)" : ` (${s.role || "staff"})`}</option>)}
            </select>

            {form.isService && isAdmin && (
              <div className="mt-3">
                <ServiceTaskFields form={form} onChange={onForm} centreId={assigneeCentre()} />
              </div>
            )}

            <div className="mt-3 grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="pt-due" className={labelCls}>Due (optional)</label>
                <input id="pt-due" type="date" name="dueDate" value={form.dueDate} onChange={onForm} className={field} />
              </div>
              <div>
                <label htmlFor="pt-pri" className={labelCls}>Priority</label>
                <select id="pt-pri" name="priority" value={form.priority} onChange={onForm} className={field}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>
            {errorBox}
            <button type="submit" disabled={saving} className={`${big} mt-4 w-full bg-navy-700 text-white`}>{saving ? "Saving…" : "Add task"}</button>
          </form>
        </Sheet>
      )}
    </div>
  );
};

export default PhoneTasks;
