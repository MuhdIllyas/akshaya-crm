import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { toast } from "react-toastify";
import { FiPlus, FiX, FiSearch } from "react-icons/fi";
import notesApi, { createNote, updateNote, deleteNote } from "@/services/noteService";
import { getStaff } from "@/services/serviceService";
import { LoadError } from "@/components/phone/PhoneParts";
import { plural } from "@/utils/phoneDash";

/* Notes on a phone: the same notes as the board on the computer
   (pages/notes/NotesPage.jsx), as a list. Read, search, add a note (for the centre,
   only yourself, or only the people you name) and correct or delete your own.
   Colours, tags, linking a note to a service and sharing in chat stay on the board.
   A person is named in the text as "@[Name](id)", the same way the board stores it. */

const root = "-m-3 min-h-full bg-navy-50 p-4 pb-44 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl";
const field = "min-h-[48px] w-full rounded-xl border border-slate-400 bg-white px-3 text-base text-slate-900 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/40";
const labelCls = "mb-1 block text-sm font-semibold text-slate-900";
const chip = "flex min-h-[44px] items-center whitespace-nowrap rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";
const WHO = [["centre", "Everyone at the centre"], ["private", "Only me"], ["mentioned_only", "Only the people I name"]];
const WHO_SHORT = { centre: "Centre", private: "Only me", mentioned_only: "Named people only" };
const FILTERS = [["all", "All"], ["mentioned", "Names me"], ["mine", "Written by me"], ["private", "Only me"]];
const DEFAULT_TITLE = "Note";

const dayTime = (v) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
};
const TOKEN = /(@\[.*?\]\(\w+\))/g;
const plain = (text) => String(text || "").replace(/@\[(.*?)\]\(\w+\)/g, "@$1");
const Body = ({ text }) =>
  String(text || "").split(TOKEN).map((part, i) => {
    const m = part.match(/^@\[(.*?)\]\((\w+)\)$/);
    return m ? <span key={i} className="font-semibold text-navy-800">@{m[1]}</span> : part;
  });
const errText = (err, fallback) => err?.response?.data?.error || err?.response?.data?.message || fallback;

const NoteSheet = ({ note, staff, me, centreId, onClose, onSaved }) => {
  const editing = !!note;
  const [title, setTitle] = useState(editing && note.title !== DEFAULT_TITLE ? note.title || "" : "");
  const [content, setContent] = useState(editing ? note.content || "" : "");
  const [who, setWho] = useState(editing ? note.visibility || "centre" : "centre");
  const [named, setNamed] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  const toggle = (id) => { setNamed((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); setError(""); };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const text = content.trim();
    if (!text) { setError("Write the note first."); return; }
    if (!editing && who === "mentioned_only" && named.length === 0) { setError("Choose at least one person to name."); return; }
    setSaving(true);
    setError("");
    try {
      if (editing) {
        await updateNote(note.id, { title: title.trim() || DEFAULT_TITLE, content: text, visibility: who, color: note.color });
        toast.success("Note updated");
      } else {
        const tokens = staff.filter((s) => named.includes(s.id)).map((s) => `@[${s.name}](${s.id})`).join(" ");
        await createNote({
          title: title.trim() || DEFAULT_TITLE,
          content: tokens ? `${text}\n${tokens}` : text,
          visibility: who,
          mentions: named,
          centre_id: centreId,
          created_by: me,
          related_service_id: null,
          color: "default",
        });
        toast.success("Note added");
      }
      onSaved();
    } catch (err) {
      setError(errText(err, "Couldn't save the note. Please try again."));
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end bg-slate-900/50" onClick={() => !saving && onClose()}>
      <form role="dialog" aria-modal="true" aria-label={editing ? "Correct note" : "Add note"} onSubmit={save} noValidate onClick={(e) => e.stopPropagation()}
        className="max-h-[92%] w-full overflow-y-auto rounded-t-3xl bg-white p-4 pb-6">
        <div className="mb-3 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 text-lg font-semibold text-slate-900">{editing ? "Correct note" : "Add note"}</h2>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-800 hover:bg-slate-100">
            <FiX className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <label htmlFor="nt-title" className={labelCls}>Title (optional)</label>
        <input id="nt-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={field} />

        <label htmlFor="nt-content" className={`${labelCls} mt-3`}>Note</label>
        <textarea id="nt-content" rows={5} value={content} onChange={(e) => { setContent(e.target.value); setError(""); }} className={`${field} py-2`} />
        {editing && /@\[/.test(content) && <p className="mt-1 text-sm text-slate-700">Text like @[Name](12) names a person. Leave it as it is to keep them named.</p>}

        <fieldset className="mt-3">
          <legend className={labelCls}>Who can see it?</legend>
          <div className="flex flex-wrap gap-2">
            {WHO.map(([v, text]) => (
              <label key={v} className="relative cursor-pointer">
                <input type="radio" name="nt-who" checked={who === v} onChange={() => { setWho(v); setError(""); }} className="peer sr-only" />
                <span className={chip}>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {!editing && who !== "private" && (
          <fieldset className="mt-3">
            <legend className={labelCls}>{who === "mentioned_only" ? "Who is it for?" : "Name someone (optional)"}</legend>
            <p className="mb-2 text-sm text-slate-700">People you name get a notification.</p>
            {staff.length === 0 ? <p className="text-sm text-slate-700">No other staff to name.</p> : (
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                {staff.map((s) => (
                  <label key={s.id} className="relative cursor-pointer">
                    <input type="checkbox" checked={named.includes(s.id)} onChange={() => toggle(s.id)} className="peer sr-only" />
                    <span className={chip}>{s.name}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
        )}

        {error && <p role="alert" className="mt-3 rounded-lg bg-red-100 px-3 py-2 text-sm text-red-900">{error}</p>}

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="min-h-[52px] rounded-full border border-slate-500 bg-white text-sm font-semibold text-slate-900 disabled:opacity-60">Not now</button>
          <button type="submit" disabled={saving} className="min-h-[52px] rounded-full bg-navy-700 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "Saving…" : editing ? "Save changes" : "Add note"}
          </button>
        </div>
      </form>
    </div>
  );
};

const PhoneNotes = () => {
  const location = useLocation();
  const me = Number(localStorage.getItem("id"));
  const role = (localStorage.getItem("role") || "staff").trim().toLowerCase();
  const centreId = localStorage.getItem("centre_id");
  const manager = role === "admin" || role === "superadmin";
  const base = `/dashboard/${manager ? role : "staff"}/notes`;

  const [notes, setNotes] = useState(null);
  const [failed, setFailed] = useState(false);
  const [staff, setStaff] = useState([]);
  const [term, setTerm] = useState("");
  const [which, setWhich] = useState("all");
  const [sheet, setSheet] = useState(null); // null | "new" | note
  const [asking, setAsking] = useState(null); // note id waiting for "Delete?" confirmation
  const [busy, setBusy] = useState(false);
  const [wide, setWide] = useState({}); // note id -> whole text shown
  const wanted = useRef(location.state?.openNoteId);

  const load = useCallback(() => {
    setFailed(false);
    notesApi.get("/all")
      .then((r) => setNotes(Array.isArray(r.data) ? r.data : []))
      .catch(() => { setFailed(true); setNotes((p) => p || []); });
  }, []);
  useEffect(() => {
    load();
    // the board has been looked at: clears the "new notes" badge, as the computer page does
    notesApi.post("/mark-viewed", {}).catch(() => {});
  }, [load]);
  useEffect(() => {
    getStaff(centreId)
      .then((r) => setStaff((Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : []).filter((s) => Number(s.id) !== me).map((s) => ({ id: Number(s.id), name: s.name }))))
      .catch(() => setStaff([]));
  }, [centreId, me]);

  // opened from a notification: bring that note into view once
  useEffect(() => {
    if (!notes || !wanted.current) return;
    const el = document.getElementById(`note-${wanted.current}`);
    if (el) { setWide((p) => ({ ...p, [wanted.current]: true })); el.scrollIntoView({ block: "center" }); }
    wanted.current = null;
  }, [notes]);

  const rows = useMemo(() => {
    const q = term.trim().toLowerCase();
    return (notes || []).filter((n) => {
      if (which === "mentioned" && !(parseInt(n.is_mentioned, 10) > 0)) return false;
      if (which === "mine" && Number(n.created_by) !== me) return false;
      if (which === "private" && n.visibility !== "private") return false;
      if (!q) return true;
      return [n.title, plain(n.content), n.creator_name, n.customer_name, n.linked_service_name].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [notes, term, which, me]);

  const remove = async (n) => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteNote(n.id);
      toast.success("Note deleted");
    } catch (err) {
      if (err?.response?.status === 404) toast.success("Note already deleted");
      else { toast.error(errText(err, "Couldn't delete the note.")); setBusy(false); setAsking(null); return; }
    }
    setNotes((p) => p.filter((x) => x.id !== n.id));
    setBusy(false);
    setAsking(null);
  };

  return (
    <div className={root}>
      <label htmlFor="nt-search" className="sr-only">Search notes</label>
      <div className="relative mb-2">
        <FiSearch className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-600" aria-hidden="true" />
        <input id="nt-search" type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search notes" className={`${field} pl-10`} />
      </div>
      <div role="radiogroup" aria-label="Which notes" className="mb-3 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map(([v, text]) => (
          <label key={v} className="relative shrink-0 cursor-pointer">
            <input type="radio" name="nt-which" checked={which === v} onChange={() => setWhich(v)} className="peer sr-only" />
            <span className={chip}>{text}</span>
          </label>
        ))}
      </div>

      {failed && <LoadError text="Couldn't load the notes." onRetry={load} />}

      {notes === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{term || which !== "all" ? "No notes match." : "No notes yet. Tap “Add note” to write one."}</p>
      ) : (
        <>
          <p className="mb-2 px-1 text-sm text-slate-700" aria-live="polite">{plural(rows.length, "note")}</p>
          <ul className="space-y-2">
            {rows.map((n) => {
              const mine = Number(n.created_by) === me;
              const long = plain(n.content).length > 220;
              const open = wide[n.id] || !long;
              const linked = [n.customer_name, n.linked_service_name].filter(Boolean).join(" · ");
              return (
                <li key={n.id} id={`note-${n.id}`} className={`rounded-2xl p-4 shadow-sm ${parseInt(n.is_mentioned, 10) > 0 ? "bg-navy-100" : "bg-white"}`}>
                  {n.title && n.title !== DEFAULT_TITLE && <h2 className="break-words text-base font-semibold text-slate-900">{n.title}</h2>}
                  <p className={`whitespace-pre-wrap break-words text-sm text-slate-900 ${open ? "" : "line-clamp-4"}`}><Body text={n.content} /></p>
                  {long && (
                    <button type="button" aria-expanded={!!wide[n.id]} onClick={() => setWide((p) => ({ ...p, [n.id]: !p[n.id] }))}
                      className="mt-1 min-h-[44px] text-sm font-semibold text-navy-700">{wide[n.id] ? "Show less" : "Show all"}</button>
                  )}
                  {linked && <p className="mt-1 break-words text-sm text-slate-700">About: {linked}</p>}
                  <p className="mt-2 break-words text-sm text-slate-700">
                    {[mine ? "You" : n.creator_name, dayTime(n.created_at), WHO_SHORT[n.visibility] || "", parseInt(n.is_mentioned, 10) > 0 ? "Names you" : ""].filter(Boolean).join(" · ")}
                  </p>
                  {(mine || manager) && (
                    asking === n.id ? (
                      <div className="mt-3 rounded-xl bg-red-100 p-3">
                        <p className="text-sm font-semibold text-red-900">Delete this note? It can't be brought back.</p>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <button type="button" onClick={() => setAsking(null)} disabled={busy} className="min-h-[44px] rounded-full border border-slate-500 bg-white text-sm font-semibold text-slate-900">Keep it</button>
                          <button type="button" onClick={() => remove(n)} disabled={busy} className="min-h-[44px] rounded-full bg-red-700 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Deleting…" : "Delete"}</button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 grid grid-cols-2 gap-2">
                        <button type="button" onClick={() => setSheet(n)} className="min-h-[44px] rounded-full border border-slate-400 bg-white text-sm font-semibold text-slate-900">Correct</button>
                        <button type="button" onClick={() => setAsking(n.id)} className="min-h-[44px] rounded-full border border-red-300 bg-white text-sm font-semibold text-red-800">Delete</button>
                      </div>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <Link to={`${base}?full=1`} className="mt-5 flex min-h-[48px] items-center justify-center rounded-full border border-slate-300 bg-white px-4 text-center text-sm font-semibold text-navy-700">
        Full board (colours, tags, link to a service)
      </Link>

      <button type="button" onClick={() => setSheet("new")}
        className="fixed bottom-24 right-4 z-30 inline-flex min-h-[56px] items-center gap-2 rounded-2xl bg-navy-700 px-5 text-base font-semibold text-white shadow-lg md:bottom-8">
        <FiPlus className="h-5 w-5" aria-hidden="true" /> Add note
      </button>

      {sheet && (
        <NoteSheet note={sheet === "new" ? null : sheet} staff={staff} me={me} centreId={centreId}
          onClose={() => setSheet(null)} onSaved={() => { setSheet(null); load(); }} />
      )}
    </div>
  );
};

export default PhoneNotes;
