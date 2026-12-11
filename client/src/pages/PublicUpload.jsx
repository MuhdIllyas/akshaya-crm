import React, { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { FiAlertTriangle, FiCamera, FiCheckCircle, FiFileText, FiImage, FiLoader, FiLock, FiRefreshCw, FiUploadCloud } from "react-icons/fi";
import { openCustomerUpload, sendCustomerFile } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";
import { fileToCanvas, jpegShrunk } from "@/utils/deskImage";

/* /upload/:token — the customer's side of Customer upload. Opened from the QR code or
   link a staff member made (pages/staff/StaffCustomerUpload.jsx), on the customer's own
   phone, without logging in. Photos are made smaller on the phone first (clear enough
   to read, quick to send on a slow connection); PDFs are sent as they are. */

const MAX_PDF = 10 * 1024 * 1024;
const PHOTO_BYTES = 1.5 * 1024 * 1024;
const PHOTO_SIDE = 2400;

const clock = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

export default function PublicUpload() {
  const { token = "" } = useParams();
  const [info, setInfo] = useState(null);
  const [failed, setFailed] = useState("");
  const [queue, setQueue] = useState([]); // { id, name, status: making | sending | sent | failed, error?, file? }
  const cameraInput = useRef(null);
  const galleryInput = useRef(null);
  const nextId = useRef(1);
  const sending = useRef(Promise.resolve());

  useEffect(() => {
    openCustomerUpload(token).then(setInfo).catch((err) => setFailed(err.message));
  }, [token]);

  const update = (id, patch) => setQueue((q) => q.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  // One at a time, so a weak connection isn't asked to carry several at once
  const sendOne = (item, raw) => {
    sending.current = sending.current.then(async () => {
      try {
        let blob = raw, name = raw.name || "document";
        if (raw.type !== "application/pdf") {
          update(item.id, { status: "making" });
          const canvas = await fileToCanvas(raw, PHOTO_SIDE);
          blob = (await jpegShrunk(canvas, PHOTO_BYTES)).blob;
          name = name.replace(/\.[a-z0-9]+$/i, "") + ".jpg";
        }
        update(item.id, { status: "sending", size: blob.size });
        const r = await sendCustomerFile(token, blob, name);
        update(item.id, { status: "sent", file: null });
        setInfo((i) => ({ ...i, files_left: r.files_left, open: r.files_left > 0 && i.open }));
      } catch (err) {
        update(item.id, { status: "failed", error: err.message || "Couldn't send this one.", file: raw });
        // The link may have run out: check again
        openCustomerUpload(token).then(setInfo).catch(() => {});
      }
    });
  };

  const add = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length || !info) return;
    const waiting = queue.filter((q) => q.status !== "sent" && q.status !== "failed").length;
    const room = Math.max(0, info.files_left - waiting);
    const picked = files.slice(0, room);
    const items = [];
    for (const f of picked) {
      const item = { id: nextId.current++, name: f.name || "Photo", status: "waiting" };
      if (f.type === "application/pdf" && f.size > MAX_PDF) { item.status = "failed"; item.error = "This PDF is larger than 10 MB."; }
      else if (f.type !== "application/pdf" && !f.type.startsWith("image/")) { item.status = "failed"; item.error = "Only photos and PDF files can be sent."; }
      items.push([item, f]);
    }
    setQueue((q) => [...q, ...items.map(([i]) => i)]);
    for (const [item, f] of items) if (item.status === "waiting") sendOne(item, f);
    if (files.length > picked.length) {
      setQueue((q) => [...q, { id: nextId.current++, name: `${files.length - picked.length} more`, status: "failed", error: "Over the number of files this link allows." }]);
    }
  };

  const retry = (item) => {
    if (!item.file) return;
    update(item.id, { status: "waiting", error: "" });
    sendOne(item, item.file);
  };

  const sentCount = queue.filter((q) => q.status === "sent").length;
  const busy = queue.some((q) => ["waiting", "making", "sending"].includes(q.status));

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-6">
      <div className="mx-auto max-w-md">
        {!info && !failed && (
          <p role="status" className="mt-16 flex items-center justify-center gap-2 text-slate-600"><FiLoader className="h-5 w-5 animate-spin" aria-hidden="true" /> Opening…</p>
        )}

        {failed && (
          <div role="alert" className="mt-10 rounded-2xl bg-white p-6 text-center shadow-sm">
            <FiLock className="mx-auto h-10 w-10 text-slate-500" aria-hidden="true" />
            <h1 className="mt-3 text-lg font-semibold text-slate-900">This link can't be used</h1>
            <p className="mt-1 text-[15px] text-slate-700">{failed}</p>
          </div>
        )}

        {info && (
          <>
            <header className="mb-4 rounded-2xl bg-navy-800 p-5 text-white">
              <p className="text-sm text-navy-100">{info.centre_name || "Akshaya centre"}</p>
              <h1 className="mt-1 text-xl font-semibold">Hello {info.customer_name}</h1>
              <p className="mt-1 text-[15px] text-navy-50">
                {info.open
                  ? <>Send photos or PDFs of your documents here. They go straight to the staff member helping you. This link works until <b>{clock(info.expires_at)}</b>.</>
                  : <>This link is closed now. Thank you{sentCount ? `: ${sentCount} file${sentCount === 1 ? "" : "s"} were received` : ""}.</>}
              </p>
            </header>

            {info.open && (
              <div className="space-y-2">
                <input ref={cameraInput} type="file" accept="image/*" capture="environment" onChange={add} className="hidden" />
                <input ref={galleryInput} type="file" accept="image/*,application/pdf" multiple onChange={add} className="hidden" />
                <button type="button" onClick={() => cameraInput.current.click()}
                  className="inline-flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full bg-navy-700 text-base font-semibold text-white">
                  <FiCamera className="h-5 w-5" aria-hidden="true" /> Take a photo of a document
                </button>
                <button type="button" onClick={() => galleryInput.current.click()}
                  className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-navy-600 bg-white text-[15px] font-semibold text-navy-800">
                  <FiUploadCloud className="h-5 w-5" aria-hidden="true" /> Choose photos or PDF files
                </button>
                <p className="px-1 text-sm text-slate-600">You can send {info.files_left} more file{info.files_left === 1 ? "" : "s"}. Lay each page flat in good light so it can be read.</p>
              </div>
            )}

            {queue.length > 0 && (
              <ul className="mt-4 space-y-2" aria-live="polite">
                {queue.map((q) => (
                  <li key={q.id} className="flex items-center gap-3 rounded-xl bg-white p-3 shadow-sm">
                    {/pdf$/i.test(q.name) ? <FiFileText className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" /> : <FiImage className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-900">{q.name}</p>
                      <p className={`text-sm ${q.status === "failed" ? "text-red-800" : "text-slate-600"}`}>
                        {q.status === "waiting" && "Waiting…"}
                        {q.status === "making" && "Getting it ready…"}
                        {q.status === "sending" && `Sending${q.size ? ` (${formatBytes(q.size)})` : ""}…`}
                        {q.status === "sent" && "Sent"}
                        {q.status === "failed" && q.error}
                      </p>
                    </div>
                    {q.status === "sent" && <FiCheckCircle className="h-6 w-6 shrink-0 text-emerald-700" aria-label="Sent" />}
                    {["waiting", "making", "sending"].includes(q.status) && <FiLoader className="h-5 w-5 shrink-0 animate-spin text-slate-500" aria-hidden="true" />}
                    {q.status === "failed" && (q.file && info.open
                      ? <button type="button" onClick={() => retry(q)} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-semibold text-navy-800"><FiRefreshCw className="h-4 w-4" aria-hidden="true" /> Try again</button>
                      : <FiAlertTriangle className="h-5 w-5 shrink-0 text-red-700" aria-hidden="true" />)}
                  </li>
                ))}
              </ul>
            )}

            {sentCount > 0 && !busy && (
              <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-center text-[15px] font-semibold text-emerald-900">
                {sentCount} file{sentCount === 1 ? "" : "s"} received. You can close this page.
              </p>
            )}
            <p className="mt-6 text-center text-xs text-slate-500">Your files are seen only by the centre staff and are deleted from this service after 7 days.</p>
          </>
        )}
      </div>
    </main>
  );
}
