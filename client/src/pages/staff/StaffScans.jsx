import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiCamera, FiClipboard, FiCopy, FiDownload, FiEdit3, FiEye, FiFileText, FiImage, FiMonitor, FiPaperclip,
  FiRefreshCw, FiSend, FiShare2, FiSmartphone, FiTrash2, FiType, FiUser, FiUploadCloud,
} from "react-icons/fi";
import { deleteScan, fetchScanFile, listScans, sendText, uploadScan } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";
import { canShareFiles, canShareText, copyText, inSahayiApp, shareBlob, shareTextOut } from "@/utils/deskImage";
import { saveBlob } from "@/utils/saveFile";
import { DESK_PAGE } from "@/components/phone/DeskParts";

/* /dashboard/staff/scans — Phone ↔ Desk. One private inbox with two ends:
   "On my desk"  what was sent from the phone (scans, signatures, photos, files, text)
                 and what customers sent through an upload link;
   "On my phone" what was sent from the computer (a finished certificate or receipt to
                 share on WhatsApp, a number or address to type in).
   Text can be copied with one tap. The list refreshes by itself while the page is open,
   so something sent shows up a few seconds later. */

const REFRESH_MS = 8000;
const MAX_FILE = 15 * 1024 * 1024;
const when = (d) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const isPhoneScreen = () => typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches;

const TABS = [
  { id: "to_desk", param: "desk", label: "On my desk", icon: FiMonitor },
  { id: "to_phone", param: "phone", label: "On my phone", icon: FiSmartphone },
];

const KIND_LABEL = { scan: "Scan", signature: "Signature", photo: "Photo", file: "File", customer: "From customer" };

const TOOLS = [
  { to: "/dashboard/staff/scan", label: "Scan", icon: FiCamera },
  { to: "/dashboard/staff/sign", label: "Signature", icon: FiEdit3 },
  { to: "/dashboard/staff/photo", label: "Passport photo", icon: FiUser },
  { to: "/dashboard/staff/customer-upload", label: "Customer upload", icon: FiUploadCloud },
];

const describe = (s) => {
  const type = s.mime_type === "application/pdf" ? `PDF · ${s.pages} page${s.pages === 1 ? "" : "s"}` : s.mime_type === "image/png" ? "PNG" : "JPG";
  return [["signature", "photo"].includes(s.kind) ? KIND_LABEL[s.kind] : null, type, formatBytes(s.size_bytes), when(s.created_at), s.downloaded_at ? "downloaded" : null]
    .filter(Boolean).join(" · ");
};

// ---------- sending to the other end ----------

const Composer = ({ direction, onDirection, onSent }) => {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const fileInput = useRef(null);
  const toPhone = direction === "to_phone";
  const where = toPhone ? "phone" : "desk";

  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setText((old) => (old ? `${old}\n${t}` : t));
      else toast.info("There's nothing to paste.");
    } catch {
      toast.info("Press and hold in the box and choose Paste.");
    }
  };

  const send = async () => {
    if (!text.trim()) return;
    setBusy("text");
    try {
      await sendText(text, direction);
      setText("");
      toast.success(`Sent to your ${where}`);
      onSent();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy("");
    }
  };

  const sendFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const ok = files.filter((f) => /^(application\/pdf|image\/jpeg|image\/png)$/.test(f.type) && f.size <= MAX_FILE);
    if (ok.length < files.length) toast.warn("Only PDF, JPG and PNG files up to 15 MB can be sent. Others were left out.");
    if (!ok.length) return;
    setBusy("file");
    let sent = 0;
    try {
      for (let i = 0; i < ok.length; i += 1) {
        await uploadScan(ok[i], { name: ok[i].name, kind: "file", direction, notify: i === ok.length - 1 });
        sent += 1;
      }
      toast.success(`${sent} file${sent === 1 ? "" : "s"} sent to your ${where}`);
    } catch (err) {
      toast.error(sent ? `${sent} sent, then: ${err.message}` : err.message);
    } finally {
      setBusy("");
      onSent();
    }
  };

  return (
    <section aria-labelledby="pd-send" className="mb-5 rounded-2xl bg-white p-4 shadow-sm md:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="pd-send" className="text-base font-semibold text-slate-900">Send to my {where}</h2>
        <div role="group" aria-label="Send to" className="flex rounded-lg bg-slate-100 p-1">
          {[["to_phone", "Phone", FiSmartphone], ["to_desk", "Desk", FiMonitor]].map(([d, label, Icon]) => (
            <button key={d} type="button" onClick={() => onDirection(d)} aria-pressed={direction === d}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-md px-3 text-sm font-semibold ${direction === d ? "bg-white text-navy-800 shadow-sm" : "text-slate-600"}`}>
              <Icon className="h-4 w-4" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </div>
      <label htmlFor="pd-text" className="sr-only">Text to send</label>
      <textarea id="pd-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000}
        placeholder={toPhone ? "A number, an address, a message to send from your phone…" : "A number, an address, an OTP to type in on the computer…"}
        className="w-full rounded-lg border border-slate-400 px-3 py-2 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30" />
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={send} disabled={!text.trim() || !!busy}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
          <FiSend className="h-4 w-4" aria-hidden="true" /> {busy === "text" ? "Sending…" : "Send text"}
        </button>
        <button type="button" onClick={paste} disabled={!!busy}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900 disabled:opacity-50">
          <FiClipboard className="h-4 w-4" aria-hidden="true" /> Paste
        </button>
        <button type="button" onClick={() => fileInput.current.click()} disabled={!!busy}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900 disabled:opacity-50">
          <FiPaperclip className="h-4 w-4" aria-hidden="true" /> {busy === "file" ? "Sending…" : "Send a file"}
        </button>
        <input ref={fileInput} type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={sendFiles} className="hidden" />
      </div>
    </section>
  );
};

// ---------- the list ----------

const StaffScans = () => {
  const [params, setParams] = useSearchParams();
  const phone = isPhoneScreen();
  const tab = TABS.find((t) => t.param === params.get("tab"))?.id || (phone ? "to_phone" : "to_desk");
  const [sendDir, setSendDir] = useState(phone ? "to_desk" : "to_phone");
  const [items, setItems] = useState(null);
  const [keepDays, setKeepDays] = useState(7);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(null); // id being opened / downloaded / deleted
  const [confirmId, setConfirmId] = useState(null);
  const seen = useRef(null);
  const shareable = useRef(canShareFiles()).current;
  const currentTab = useRef(tab);
  currentTab.current = tab;

  const load = useCallback(async () => {
    try {
      const data = await listScans(tab);
      if (currentTab.current !== tab) return; // the tab was changed while this was loading
      setKeepDays(data.keep_days || 7);
      setItems(data.scans);
      setFailed(false);
      // Tell the person when something new arrives while they are looking at the page
      const ids = new Set(data.scans.map((s) => s.id));
      if (seen.current?.tab === tab) {
        const fresh = data.scans.filter((s) => !seen.current.ids.has(s.id));
        if (fresh.length) toast.info(fresh.length === 1 ? `New: ${fresh[0].file_name}` : `${fresh.length} new items`);
      }
      seen.current = { tab, ids };
    } catch {
      setFailed(true);
    }
  }, [tab]);

  useEffect(() => {
    setItems(null);
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const chooseTab = (id) => {
    const next = new URLSearchParams(params);
    next.set("tab", TABS.find((t) => t.id === id).param);
    setParams(next, { replace: true });
  };

  const open = async (item) => {
    // In the app there are no tabs: the app saves the file and opens it in the phone's viewer
    if (inSahayiApp()) { await download(item); return; }
    // Opened straight away, while this is still a click: a tab opened after the download is blocked as a pop-up
    const win = window.open("", "_blank");
    if (!win) { toast.error("Allow pop-ups for Sahayi to view a file, or download it."); return; }
    setWorking(item.id);
    try {
      const url = URL.createObjectURL(await fetchScanFile(item.id));
      win.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      win.close();
      toast.error(err.message);
    } finally {
      setWorking(null);
    }
  };

  const download = async (item) => {
    setWorking(item.id);
    try {
      // In the Android app the app writes it to Downloads and opens it; in a browser a download
      if ((await saveBlob(await fetchScanFile(item.id, { download: true }), item.file_name)) === "app") toast.success("Saved to Downloads");
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWorking(null);
    }
  };

  // The phone's share sheet: WhatsApp, Gmail, Files…
  const share = async (item) => {
    setWorking(item.id);
    try {
      const blob = await fetchScanFile(item.id);
      await shareBlob(blob.type ? blob : new Blob([blob], { type: item.mime_type }), item.file_name);
    } catch (err) {
      if (err?.name !== "AbortError") toast.error(err.message || "Couldn't share the file.");
    } finally {
      setWorking(null);
    }
  };

  const copy = async (item) => {
    if (await copyText(item.body)) toast.success("Copied");
    else toast.error("Couldn't copy. Select the text and copy it by hand.");
  };

  const shareText = async (item) => {
    try { await shareTextOut(item.body); } catch { /* closed */ }
  };

  const remove = async (item) => {
    setWorking(item.id);
    try {
      await deleteScan(item.id);
      setConfirmId(null);
      setItems((list) => list.filter((s) => s.id !== item.id));
      toast.success("Deleted");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWorking(null);
    }
  };

  const btn = "inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50";
  const btnMain = "inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-navy-700 px-3 text-sm font-semibold text-white disabled:opacity-50";

  return (
    <div className={DESK_PAGE}>
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-slate-900 max-md:sr-only">Phone ↔ Desk</h1>
        <p className="text-sm text-slate-600">Send files and text between your phone and your computer. Only you can see them, and each is deleted after {keepDays} days.</p>
      </div>

      {/* On a computer: sending on the left, what has arrived on the right */}
      <div className="lg:grid lg:grid-cols-[minmax(340px,420px)_1fr] lg:items-start lg:gap-6">
      <div>
      <nav aria-label="Phone tools" className="mb-4 grid grid-cols-4 gap-2 lg:grid-cols-2">
        {TOOLS.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl bg-white px-1 text-center text-[13px] font-semibold text-navy-900 shadow-sm hover:bg-navy-100 lg:min-h-[76px] lg:text-sm">
            <Icon className="h-5 w-5" aria-hidden="true" /> {label}
          </Link>
        ))}
      </nav>

      <Composer direction={sendDir} onDirection={setSendDir} onSent={() => { if (sendDir === tab) load(); }} />
      </div>

      <div className="min-w-0 lg:rounded-2xl lg:bg-white lg:p-5 lg:shadow-sm">

      <div role="tablist" aria-label="Where" className="mb-3 flex gap-2">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => chooseTab(id)}
            className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold ${tab === id ? "bg-navy-700 text-white" : "bg-white text-slate-800 ring-1 ring-slate-300"}`}>
            <Icon className="h-4 w-4" aria-hidden="true" /> {label}
          </button>
        ))}
      </div>

      {failed && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-950">
          <span>Couldn't load the list.</span>
          <button type="button" onClick={load} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold">
            <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {items === null && !failed && <p className="text-sm text-slate-600">Loading…</p>}

      {items?.length === 0 && (
        <div className="rounded-2xl bg-white p-6 text-center lg:bg-slate-50 lg:py-16">
          {tab === "to_desk"
            ? <FiSmartphone className="mx-auto h-8 w-8 text-navy-700" aria-hidden="true" />
            : <FiMonitor className="mx-auto h-8 w-8 text-navy-700" aria-hidden="true" />}
          <p className="mt-2 text-base font-semibold text-slate-900">Nothing here yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            {tab === "to_desk"
              ? <>On your phone, open Sahayi and use <b>Scan</b>, <b>Signature</b>, <b>Passport photo</b> or <b>Send to my desk</b>. Customer uploads also arrive here.</>
              : <>On your computer, open <b>Phone ↔ Desk</b> and use <b>Send to my phone</b>. It shows up here a few seconds later.</>}
          </p>
        </div>
      )}

      {items?.length > 0 && (
        <ul className="space-y-2">
          {items.map((s) => {
            const isBusy = working === s.id;
            const isText = s.kind === "text";
            const FileIcon = isText ? FiType : s.mime_type === "application/pdf" ? FiFileText : FiImage;
            return (
              <li key={s.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <FileIcon className="h-6 w-6 shrink-0 text-navy-700" aria-hidden="true" />
                  <div className="min-w-0 flex-1 basis-48">
                    {isText ? (
                      <>
                        <p className="whitespace-pre-wrap break-words text-[15px] font-medium text-slate-900">{s.body}</p>
                        <p className="text-sm text-slate-600">Text · {when(s.created_at)}</p>
                      </>
                    ) : (
                      <>
                        <p className="truncate text-[15px] font-semibold text-slate-900">{s.file_name}</p>
                        <p className="text-sm text-slate-600">{s.from_label ? `From ${s.from_label} · ` : ""}{describe(s)}</p>
                      </>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {isText ? (
                      <>
                        <button type="button" onClick={() => copy(s)} className={btnMain}>
                          <FiCopy className="h-4 w-4" aria-hidden="true" /> Copy
                        </button>
                        {canShareText() && phone && (
                          <button type="button" onClick={() => shareText(s)} className={btn}>
                            <FiShare2 className="h-4 w-4" aria-hidden="true" /> Share
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button type="button" onClick={() => open(s)} disabled={isBusy} className={btn}>
                          <FiEye className="h-4 w-4" aria-hidden="true" /> View
                        </button>
                        {shareable && phone && (
                          <button type="button" onClick={() => share(s)} disabled={isBusy} className={btn}>
                            <FiShare2 className="h-4 w-4" aria-hidden="true" /> Share
                          </button>
                        )}
                        <button type="button" onClick={() => download(s)} disabled={isBusy} className={btnMain}>
                          <FiDownload className="h-4 w-4" aria-hidden="true" /> Download
                        </button>
                      </>
                    )}
                    <button type="button" onClick={() => setConfirmId(s.id)} disabled={isBusy} aria-label={`Delete ${s.file_name}`} className="grid h-11 w-11 place-items-center rounded-xl text-red-700 hover:bg-red-50 disabled:opacity-50">
                      <FiTrash2 className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {confirmId === s.id && (
                  <div role="alertdialog" aria-label={`Delete ${s.file_name}?`} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2">
                    <p className="text-sm text-red-950">Delete this? It can't be brought back.</p>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setConfirmId(null)} className="min-h-[44px] rounded-lg px-3 text-sm font-semibold text-slate-800">Keep</button>
                      <button type="button" onClick={() => remove(s)} disabled={isBusy} className="min-h-[44px] rounded-lg bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-50">Delete</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      </div>
      </div>
    </div>
  );
};

export default StaffScans;
