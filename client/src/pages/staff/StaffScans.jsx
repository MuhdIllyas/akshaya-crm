import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "react-toastify";
import { FiDownload, FiEye, FiFileText, FiImage, FiRefreshCw, FiSmartphone, FiTrash2 } from "react-icons/fi";
import { deleteScan, fetchScanFile, listScans } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";

/* /dashboard/staff/scans — the desk end of Scan to desk: what this person scanned
   with their phone, ready to download. The list refreshes by itself while the page
   is open, so a scan appears a few seconds after it is sent. */

const REFRESH_MS = 8000;
const when = (d) => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const StaffScans = () => {
  const [scans, setScans] = useState(null);
  const [keepDays, setKeepDays] = useState(7);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(null); // id being opened / downloaded / deleted
  const [confirmId, setConfirmId] = useState(null);
  const seen = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await listScans();
      setKeepDays(data.keep_days || 7);
      setScans(data.scans);
      setFailed(false);
      // Tell the person when something new arrives while they are looking at the page
      const ids = new Set(data.scans.map((s) => s.id));
      if (seen.current) {
        const fresh = data.scans.filter((s) => !seen.current.has(s.id));
        if (fresh.length) toast.info(fresh.length === 1 ? `New scan: ${fresh[0].file_name}` : `${fresh.length} new scans`);
      }
      seen.current = ids;
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const open = async (scan) => {
    // Opened straight away, while this is still a click: a tab opened after the download is blocked as a pop-up
    const tab = window.open("", "_blank");
    if (!tab) { toast.error("Allow pop-ups for Sahayi to view a scan, or download it."); return; }
    setWorking(scan.id);
    try {
      const url = URL.createObjectURL(await fetchScanFile(scan.id));
      tab.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      tab.close();
      toast.error(err.message);
    } finally {
      setWorking(null);
    }
  };

  const download = async (scan) => {
    setWorking(scan.id);
    try {
      const url = URL.createObjectURL(await fetchScanFile(scan.id, { download: true }));
      const a = document.createElement("a");
      a.href = url;
      a.download = scan.file_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWorking(null);
    }
  };

  const remove = async (scan) => {
    setWorking(scan.id);
    try {
      await deleteScan(scan.id);
      setConfirmId(null);
      setScans((list) => list.filter((s) => s.id !== scan.id));
      toast.success("Scan deleted");
    } catch (err) {
      toast.error(err.message);
    } finally {
      setWorking(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold text-slate-900">Scans</h1>
          <p className="text-sm text-slate-600">Documents you scanned with your phone. Only you can see them, and each is deleted after {keepDays} days.</p>
        </div>
        <Link to="/dashboard/staff/scan" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-navy-700 px-4 text-sm font-semibold text-white">
          <FiSmartphone className="h-4 w-4" aria-hidden="true" /> Scan with this device
        </Link>
      </div>

      {failed && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-red-100 px-4 py-3 text-sm text-red-950">
          <span>Couldn't load your scans.</span>
          <button type="button" onClick={load} className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold">
            <FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {scans === null && !failed && <p className="text-sm text-slate-600">Loading…</p>}

      {scans?.length === 0 && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6 text-center">
          <FiSmartphone className="mx-auto h-8 w-8 text-navy-700" aria-hidden="true" />
          <p className="mt-2 text-base font-semibold text-slate-900">No scans waiting</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Open Sahayi on your phone, tap <b>Scan</b>, photograph the document and send it. It shows up here a few seconds later.
          </p>
        </div>
      )}

      {scans?.length > 0 && (
        <ul className="space-y-2">
          {scans.map((s) => {
            const pdf = s.mime_type === "application/pdf";
            const FileIcon = pdf ? FiFileText : FiImage;
            const isBusy = working === s.id;
            return (
              <li key={s.id} className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <FileIcon className="h-6 w-6 shrink-0 text-navy-700" aria-hidden="true" />
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate text-[15px] font-semibold text-slate-900">{s.file_name}</p>
                    <p className="text-sm text-slate-600">
                      {pdf ? `PDF · ${s.pages} page${s.pages === 1 ? "" : "s"}` : "JPG"} · {formatBytes(s.size_bytes)} · {when(s.created_at)}
                      {s.downloaded_at ? " · downloaded" : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => open(s)} disabled={isBusy} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50">
                      <FiEye className="h-4 w-4" aria-hidden="true" /> View
                    </button>
                    <button type="button" onClick={() => download(s)} disabled={isBusy} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-navy-700 px-3 text-sm font-semibold text-white disabled:opacity-50">
                      <FiDownload className="h-4 w-4" aria-hidden="true" /> Download
                    </button>
                    <button type="button" onClick={() => setConfirmId(s.id)} disabled={isBusy} aria-label={`Delete ${s.file_name}`} className="grid h-11 w-11 place-items-center rounded-xl text-red-700 hover:bg-red-50 disabled:opacity-50">
                      <FiTrash2 className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {confirmId === s.id && (
                  <div role="alertdialog" aria-label={`Delete ${s.file_name}?`} className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2">
                    <p className="text-sm text-red-950">Delete this scan? It can't be brought back.</p>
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
  );
};

export default StaffScans;
