import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "react-toastify";
import {
  FiCamera, FiClipboard, FiCopy, FiDownload, FiEdit3, FiEye, FiFileText, FiImage, FiMonitor, FiMoreHorizontal,
  FiPaperclip, FiRefreshCw, FiSend, FiShare2, FiSmartphone, FiTrash2, FiType, FiUser, FiUploadCloud, FiX,
} from "react-icons/fi";
import { deleteScan, fetchScanFile, listScans, sendText, uploadScan } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";
import { canShareFiles, canShareText, copyText, inSahayiApp, shareBlob, shareTextOut } from "@/utils/deskImage";
import { saveBlob } from "@/utils/saveFile";
import { useIsPhone } from "@/utils/phoneDash";
import { FIT_BODY, FIT_GRID, FIT_PAGE, PANEL } from "@/components/phone/DeskParts";

/* /dashboard/staff/scans — Phone ↔ Desk. One private inbox with two ends:
   "On my desk"  what was sent from the phone (scans, signatures, photos, files, text)
                 and what customers sent through an upload link;
   "On my phone" what was sent from the computer (a finished certificate or receipt to
                 share on WhatsApp, a number or address to type in).
   On a phone: tabs for the two ends and a box to send to the desk.
   On a computer: three panels that fit the screen: on my phone | send | on my desk.
   The lists refresh by themselves while the page is open. */

const REFRESH_MS = 8000;
const MAX_FILE = 15 * 1024 * 1024;
const FILE_TYPES = /^(application\/pdf|image\/jpeg|image\/png)$/;
const when = (d) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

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

/** Sends files one by one; returns how many went. The last one rings the other device. */
const sendFiles = async (files, direction, onEach = () => {}) => {
  let sent = 0;
  for (let i = 0; i < files.length; i += 1) {
    await uploadScan(files[i], { name: files[i].name, kind: "file", direction, notify: i === files.length - 1 });
    sent += 1;
    onEach(sent);
  }
  return sent;
};

/** Keeps PDF, JPG and PNG up to 15 MB, and says so when others were left out. */
const usableFiles = (list) => {
  const files = Array.from(list || []);
  const ok = files.filter((f) => FILE_TYPES.test(f.type) && f.size <= MAX_FILE);
  if (ok.length < files.length) toast.warn("Only PDF, JPG and PNG files up to 15 MB can be sent. Others were left out.");
  return ok;
};

const pasteInto = async (setText) => {
  try {
    const t = await navigator.clipboard.readText();
    if (t) setText((old) => (old ? `${old}\n${t}` : t));
    else toast.info("There's nothing to paste.");
  } catch {
    toast.info("Click in the box and paste it there (Ctrl+V, or press and hold on a phone).");
  }
};

const btn = "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50";
const btnMain = "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-navy-700 px-3 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50";
const iconBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-lg hover:bg-navy-50 disabled:opacity-50";

// ---------- sending: phone ----------

const PhoneComposer = ({ direction, onDirection, onSent }) => {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const fileInput = useRef(null);
  const toPhone = direction === "to_phone";
  const where = toPhone ? "phone" : "desk";

  const send = async () => {
    if (!text.trim()) return;
    setBusy("text");
    try {
      await sendText(text, direction);
      setText("");
      toast.success(`Sent to your ${where}`);
      onSent(direction);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy("");
    }
  };

  const pick = async (e) => {
    const ok = usableFiles(e.target.files);
    e.target.value = "";
    if (!ok.length) return;
    setBusy("file");
    let sent = 0;
    try {
      await sendFiles(ok, direction, (n) => { sent = n; });
      toast.success(`${sent} file${sent === 1 ? "" : "s"} sent to your ${where}`);
    } catch (err) {
      toast.error(sent ? `${sent} sent, then: ${err.message}` : err.message);
    } finally {
      setBusy("");
      onSent(direction);
    }
  };

  return (
    <section aria-labelledby="pd-send" className="mb-5 rounded-2xl bg-white p-4 shadow-sm">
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
        <button type="button" onClick={send} disabled={!text.trim() || !!busy} className={`${btnMain} px-4`}>
          <FiSend className="h-4 w-4" aria-hidden="true" /> {busy === "text" ? "Sending…" : "Send text"}
        </button>
        <button type="button" onClick={() => pasteInto(setText)} disabled={!!busy} className={btn}>
          <FiClipboard className="h-4 w-4" aria-hidden="true" /> Paste
        </button>
        <button type="button" onClick={() => fileInput.current.click()} disabled={!!busy} className={btn}>
          <FiPaperclip className="h-4 w-4" aria-hidden="true" /> {busy === "file" ? "Sending…" : "Send a file"}
        </button>
        <input ref={fileInput} type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={pick} className="hidden" />
      </div>
    </section>
  );
};

// ---------- sending: computer (the middle panel) ----------

const SendPanel = ({ onSent }) => {
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const hasSomething = !!text.trim() || files.length > 0;

  const add = (list) => {
    const ok = usableFiles(list);
    if (ok.length) setFiles((old) => [...old, ...ok]);
  };

  const send = async (direction) => {
    if (!hasSomething || busy) return;
    const where = direction === "to_phone" ? "phone" : "desk";
    setBusy(direction);
    let sentFiles = 0;
    try {
      if (text.trim()) {
        await sendText(text, direction);
        setText("");
      }
      await sendFiles(files, direction, (n) => { sentFiles = n; });
      setFiles([]);
      toast.success(`Sent to your ${where}`);
    } catch (err) {
      // What went stays out of the box; what didn't stays in it, to send again
      if (sentFiles) setFiles((old) => old.slice(sentFiles));
      toast.error(sentFiles ? `${sentFiles} file${sentFiles === 1 ? "" : "s"} sent, then: ${err.message}` : err.message);
    } finally {
      setBusy("");
      onSent(direction);
    }
  };

  return (
    <section aria-labelledby="pd-send" className={`${PANEL} gap-3 md:col-span-2 md:row-start-1 @min-[820px]:col-span-1 @min-[820px]:col-start-2`}
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); add(e.dataTransfer.files); }}>
      <h2 id="pd-send" className="sr-only">Send</h2>
      <nav aria-label="Phone tools" className="grid shrink-0 grid-cols-2 gap-2">
        {TOOLS.map(({ to, label, icon: Icon }) => (
          <Link key={to} to={to} className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-navy-50 px-2 text-[13px] font-semibold @min-[1050px]:gap-2 @min-[1050px]:px-3 @min-[1050px]:text-sm text-navy-900 hover:bg-navy-100">
            <Icon className="h-[18px] w-[18px] shrink-0 text-navy-700" aria-hidden="true" /> <span className="truncate">{label}</span>
          </Link>
        ))}
      </nav>
      <label htmlFor="pd-text" className="sr-only">Text to send</label>
      <textarea id="pd-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000}
        placeholder="Type or paste a number, an address or a message… or drop files here"
        className={`min-h-[6rem] w-full flex-1 resize-none rounded-lg border px-3 py-2 text-base focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-500/30 ${dragging ? "border-2 border-dashed border-navy-600 bg-navy-50" : "border-slate-400"}`} />
      {files.length > 0 && (
        <ul aria-label="Files to send" className="max-h-28 shrink-0 space-y-1 overflow-y-auto">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-lg bg-navy-50 py-1 pl-2.5 pr-1 text-sm">
              {f.type === "application/pdf" ? <FiFileText className="h-4 w-4 shrink-0 text-navy-700" aria-hidden="true" /> : <FiImage className="h-4 w-4 shrink-0 text-navy-700" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate text-slate-900" title={f.name}>{f.name}</span>
              <span className="shrink-0 text-xs text-slate-600">{formatBytes(f.size)}</span>
              <button type="button" onClick={() => setFiles((old) => old.filter((_, j) => j !== i))} disabled={!!busy} aria-label={`Remove ${f.name}`} className="grid h-8 w-8 place-items-center rounded-md text-slate-700 hover:bg-navy-100">
                <FiX className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid shrink-0 grid-cols-2 gap-2">
        <button type="button" onClick={() => pasteInto(setText)} disabled={!!busy} className={btn}>
          <FiClipboard className="h-4 w-4" aria-hidden="true" /> Paste
        </button>
        <button type="button" onClick={() => fileInput.current.click()} disabled={!!busy} className={btn}>
          <FiPaperclip className="h-4 w-4" aria-hidden="true" /> Choose files
        </button>
        <input ref={fileInput} type="file" multiple accept="application/pdf,image/jpeg,image/png" onChange={(e) => { add(e.target.files); e.target.value = ""; }} className="hidden" />
        <button type="button" onClick={() => send("to_phone")} disabled={!hasSomething || !!busy} className={btnMain}>
          <FiSmartphone className="h-4 w-4" aria-hidden="true" /> {busy === "to_phone" ? "Sending…" : "Send to phone"}
        </button>
        <button type="button" onClick={() => send("to_desk")} disabled={!hasSomething || !!busy} className={btnMain}>
          <FiMonitor className="h-4 w-4" aria-hidden="true" /> {busy === "to_desk" ? "Sending…" : "Send to desk"}
        </button>
      </div>
    </section>
  );
};

// ---------- one end's list ----------

const useInbox = (direction, reload) => {
  const [items, setItems] = useState(null);
  const [keepDays, setKeepDays] = useState(7);
  const [failed, setFailed] = useState(false);
  const seen = useRef(null);
  const current = useRef(direction);
  current.current = direction;

  // quiet: what came from this page itself (just sent) is not announced as new
  const load = useCallback(async (quiet = false) => {
    try {
      const data = await listScans(direction);
      if (current.current !== direction) return; // the tab was changed while this was loading
      setKeepDays(data.keep_days || 7);
      setItems(data.scans);
      setFailed(false);
      const ids = new Set(data.scans.map((s) => s.id));
      if (!quiet && seen.current?.direction === direction) {
        const fresh = data.scans.filter((s) => !seen.current.ids.has(s.id));
        if (fresh.length) toast.info(fresh.length === 1 ? `New: ${fresh[0].file_name}` : `${fresh.length} new items`);
      }
      seen.current = { direction, ids };
    } catch {
      setFailed(true);
    }
  }, [direction]);

  useEffect(() => {
    setItems(null);
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => { if (reload) load(true); }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return { items, setItems, keepDays, failed, load };
};

const Item = ({ s, compact, phone, actions }) => {
  const [more, setMore] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const { working, open, download, share, copy, shareText, remove, shareable } = actions;
  const isBusy = working === s.id;
  const isText = s.kind === "text";
  const longText = isText && (s.body.length > 180 || s.body.split("\n").length > 4);
  const FileIcon = isText ? FiType : s.mime_type === "application/pdf" ? FiFileText : FiImage;
  const name = isText ? "this text" : s.file_name;

  const body = isText ? (
    <>
      <p className={`whitespace-pre-wrap break-words text-[15px] font-medium text-slate-900 ${compact && longText && !showAll ? "line-clamp-4" : ""}`}>{s.body}</p>
      <p className="text-sm text-slate-600">
        Text · {when(s.created_at)}
        {compact && longText && (
          <> · <button type="button" onClick={() => setShowAll((v) => !v)} className="font-semibold text-navy-700 underline">{showAll ? "Show less" : "Show all"}</button></>
        )}
      </p>
    </>
  ) : (
    <>
      <p className="truncate text-[15px] font-semibold text-slate-900" title={s.file_name}>{s.file_name}</p>
      <p className="text-sm text-slate-600">{s.from_label ? `From ${s.from_label} · ` : ""}{describe(s)}</p>
    </>
  );

  const confirmBox = confirm && (
    <div role="alertdialog" aria-label={`Delete ${name}?`} className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2">
      <p className="text-sm text-red-950">Delete this? It can't be brought back.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setConfirm(false)} className="min-h-[40px] rounded-lg px-3 text-sm font-semibold text-slate-800">Keep</button>
        <button type="button" onClick={() => remove(s)} disabled={isBusy} className="min-h-[40px] rounded-lg bg-red-700 px-3 text-sm font-semibold text-white disabled:opacity-50">Delete</button>
      </div>
    </div>
  );

  if (compact) {
    // A panel on a computer: the main action as an icon; View and Delete beside it when
    // the panel is wide, behind "More" when it is narrow
    return (
      <li className="rounded-xl border border-slate-200 bg-white p-2 pl-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-1 hidden h-8 w-8 shrink-0 place-items-center rounded-lg bg-navy-50 text-navy-700 @min-[340px]/list:grid"><FileIcon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
          <div className="min-w-0 flex-1 py-0.5">{body}</div>
          <div className="flex shrink-0 items-center">
            {isText ? (
              <button type="button" onClick={() => copy(s)} aria-label="Copy the text" title="Copy" className={`${iconBtn} text-navy-800`}>
                <FiCopy className="h-5 w-5" aria-hidden="true" />
              </button>
            ) : (
              <>
                <button type="button" onClick={() => open(s)} disabled={isBusy} aria-label={`View ${s.file_name}`} title="View" className={`${iconBtn} hidden text-navy-800 @min-[420px]/list:grid`}>
                  <FiEye className="h-5 w-5" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => download(s)} disabled={isBusy} aria-label={`Download ${s.file_name}`} title="Download" className={`${iconBtn} text-navy-800`}>
                  <FiDownload className="h-5 w-5" aria-hidden="true" />
                </button>
              </>
            )}
            <button type="button" onClick={() => setConfirm(true)} disabled={isBusy} aria-label={`Delete ${name}`} title="Delete" className={`${iconBtn} hidden text-red-700 hover:bg-red-50 @min-[420px]/list:grid`}>
              <FiTrash2 className="h-5 w-5" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} aria-label={`More for ${name}`} title="More" className={`${iconBtn} text-slate-700 @min-[420px]/list:hidden`}>
              <FiMoreHorizontal className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </div>
        {more && (
          <div className="mt-2 flex gap-2 @min-[420px]/list:hidden">
            {!isText && (
              <button type="button" onClick={() => open(s)} disabled={isBusy} className={`${btn} min-h-[40px] flex-1`}>
                <FiEye className="h-4 w-4" aria-hidden="true" /> View
              </button>
            )}
            <button type="button" onClick={() => setConfirm(true)} disabled={isBusy} className={`${btn} min-h-[40px] flex-1 border-red-300 text-red-800 hover:bg-red-50`}>
              <FiTrash2 className="h-4 w-4" aria-hidden="true" /> Delete
            </button>
          </div>
        )}
        {confirmBox}
      </li>
    );
  }

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-3">
        <FileIcon className="h-6 w-6 shrink-0 text-navy-700" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-48">{body}</div>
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
          <button type="button" onClick={() => setConfirm(true)} disabled={isBusy} aria-label={`Delete ${name}`} className="grid h-11 w-11 place-items-center rounded-xl text-red-700 hover:bg-red-50 disabled:opacity-50">
            <FiTrash2 className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
      {confirmBox}
    </li>
  );
};

const EMPTY = {
  to_desk: <>On your phone, open Sahayi and use <b>Scan</b>, <b>Signature</b>, <b>Passport photo</b> or <b>Send to my desk</b>. Customer uploads also arrive here.</>,
  to_phone: <>On your computer, open <b>Phone ↔ Desk</b> and use <b>Send to my phone</b>. It shows up here a few seconds later.</>,
  to_phone_desk: <>Send a file or text to your phone from the middle panel. It waits here until you open it on the phone.</>,
};

const Inbox = ({ direction, compact, phone, reload, onKeepDays, onCount }) => {
  const { items, setItems, keepDays, failed, load } = useInbox(direction, reload);
  const [working, setWorking] = useState(null); // id being opened / downloaded / deleted
  const shareable = useRef(canShareFiles()).current;

  useEffect(() => { onKeepDays?.(keepDays); }, [keepDays, onKeepDays]);
  useEffect(() => { onCount?.(direction, items ? items.length : null); }, [items, direction, onCount]);

  const busyWith = async (item, fn) => {
    setWorking(item.id);
    try {
      await fn();
    } catch (err) {
      if (err?.name !== "AbortError") toast.error(err.message || "Something went wrong.");
    } finally {
      setWorking(null);
    }
  };

  const download = (item) => busyWith(item, async () => {
    // In the Android app the app writes it to Downloads and opens it; in a browser a download
    if ((await saveBlob(await fetchScanFile(item.id, { download: true }), item.file_name)) === "app") toast.success("Saved to Downloads");
    load(true);
  });

  const actions = {
    working,
    shareable,
    download,
    open: async (item) => {
      // In the app there are no tabs: the app saves the file and opens it in the phone's viewer
      if (inSahayiApp()) { await download(item); return; }
      // Opened straight away, while this is still a click: a tab opened after the download is blocked as a pop-up
      const win = window.open("", "_blank");
      if (!win) { toast.error("Allow pop-ups for Sahayi to view a file, or download it."); return; }
      await busyWith(item, async () => {
        try {
          const url = URL.createObjectURL(await fetchScanFile(item.id));
          win.location.href = url;
          setTimeout(() => URL.revokeObjectURL(url), 60000);
        } catch (err) {
          win.close();
          throw err;
        }
      });
    },
    // The phone's share sheet: WhatsApp, Gmail, Files…
    share: (item) => busyWith(item, async () => {
      const blob = await fetchScanFile(item.id);
      await shareBlob(blob.type ? blob : new Blob([blob], { type: item.mime_type }), item.file_name);
    }),
    copy: async (item) => {
      if (await copyText(item.body)) toast.success("Copied");
      else toast.error("Couldn't copy. Select the text and copy it by hand.");
    },
    shareText: async (item) => {
      try { await shareTextOut(item.body); } catch { /* closed */ }
    },
    remove: (item) => busyWith(item, async () => {
      await deleteScan(item.id);
      setItems((list) => list.filter((s) => s.id !== item.id));
      toast.success("Deleted");
    }),
  };

  const EmptyIcon = direction === "to_desk" ? FiSmartphone : FiMonitor;

  return (
    <>
      {failed && (
        <div role="alert" className="mb-3 flex shrink-0 items-center justify-between gap-3 rounded-xl bg-red-100 px-4 py-2 text-sm text-red-950">
          <span>Couldn't load the list.</span>
          <button type="button" onClick={() => load()} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold">
            <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {items === null && !failed && <p className="text-sm text-slate-600">Loading…</p>}

      {items?.length === 0 && (
        <div className={`rounded-2xl p-6 text-center ${compact ? "bg-slate-50 @min-[820px]:my-auto" : "bg-white"}`}>
          <EmptyIcon className="mx-auto h-8 w-8 text-navy-700" aria-hidden="true" />
          <p className="mt-2 text-base font-semibold text-slate-900">Nothing here yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">{EMPTY[compact && direction === "to_phone" ? "to_phone_desk" : direction]}</p>
        </div>
      )}

      {items?.length > 0 && (
        <ul className={`space-y-2 ${compact ? "@container/list -mr-2 pr-2 @min-[820px]:min-h-0 @min-[820px]:flex-1 @min-[820px]:overflow-y-auto" : ""}`}>
          {items.map((s) => <Item key={s.id} s={s} compact={compact} phone={phone} actions={actions} />)}
        </ul>
      )}
    </>
  );
};

// ---------- the page ----------

const StaffScans = () => {
  const [params, setParams] = useSearchParams();
  const phone = useIsPhone();
  const tab = TABS.find((t) => t.param === params.get("tab"))?.id || "to_phone";
  const [sendDir, setSendDir] = useState("to_desk");
  const [keepDays, setKeepDays] = useState(7);
  const [counts, setCounts] = useState({});
  const [reload, setReload] = useState({ to_desk: 0, to_phone: 0 });
  const sent = useCallback((direction) => setReload((r) => ({ ...r, [direction]: r[direction] + 1 })), []);
  const count = useCallback((direction, n) => setCounts((c) => (c[direction] === n ? c : { ...c, [direction]: n })), []);

  const chooseTab = (id) => {
    const next = new URLSearchParams(params);
    next.set("tab", TABS.find((t) => t.id === id).param);
    setParams(next, { replace: true });
  };

  const intro = `Send files and text between your phone and your computer. Only you can see them, and each is deleted after ${keepDays} days.`;

  if (phone) {
    return (
      <div className={FIT_PAGE}>
        <div className="p-4 pb-6">
          <h1 className="sr-only">Phone ↔ Desk</h1>
          <p className="mb-4 text-sm text-slate-600">{intro}</p>
          <nav aria-label="Phone tools" className="mb-4 grid grid-cols-4 gap-2">
            {TOOLS.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} className="flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl bg-white px-1 text-center text-[13px] font-semibold text-navy-900 shadow-sm hover:bg-navy-100">
                <Icon className="h-5 w-5" aria-hidden="true" /> {label}
              </Link>
            ))}
          </nav>
          <PhoneComposer direction={sendDir} onDirection={setSendDir} onSent={sent} />
          <div role="tablist" aria-label="Where" className="mb-3 flex gap-2">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => chooseTab(id)}
                className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl text-sm font-semibold ${tab === id ? "bg-navy-700 text-white" : "bg-white text-slate-800 ring-1 ring-slate-300"}`}>
                <Icon className="h-4 w-4" aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
          <Inbox key={tab} direction={tab} phone reload={reload[tab]} onKeepDays={setKeepDays} />
        </div>
      </div>
    );
  }

  const panelHead = (direction, Icon, title) => (
    <div className="mb-3 flex shrink-0 items-center gap-2">
      <Icon className="h-5 w-5 text-navy-700" aria-hidden="true" />
      <h2 id={`pd-h-${direction}`} className="flex-1 text-base font-semibold text-slate-900">{title}</h2>
      {counts[direction] > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-semibold text-slate-700">{counts[direction]}</span>}
    </div>
  );

  return (
    <div className={FIT_PAGE}>
      <div className={FIT_BODY}>
        <div className="mb-4 shrink-0 [@media(max-height:719px)]:mb-3">
          <h1 className="text-2xl font-bold text-slate-900">Phone ↔ Desk</h1>
          <p className="text-sm text-slate-600">{intro}</p>
        </div>
        <div className={FIT_GRID}>
          <section aria-labelledby="pd-h-to_phone" className={`${PANEL} @min-[820px]:col-start-1 @min-[820px]:row-start-1`}>
            {panelHead("to_phone", FiSmartphone, "On my phone")}
            <Inbox direction="to_phone" compact reload={reload.to_phone} onCount={count} />
          </section>
          <SendPanel onSent={sent} />
          <section aria-labelledby="pd-h-to_desk" className={`${PANEL} @min-[820px]:col-start-3 @min-[820px]:row-start-1`}>
            {panelHead("to_desk", FiMonitor, "On my desk")}
            <Inbox direction="to_desk" compact reload={reload.to_desk} onKeepDays={setKeepDays} onCount={count} />
          </section>
        </div>
      </div>
    </div>
  );
};

export default StaffScans;
