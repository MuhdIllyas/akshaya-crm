import React, { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "react-toastify";
import { FiCopy, FiDownload, FiEye, FiFileText, FiImage, FiLock, FiMessageCircle, FiPlus, FiUploadCloud } from "react-icons/fi";
import { closeUploadLink, createUploadLink, fetchScanFile, getUploadLink, listUploadLinks } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";
import { copyText, inSahayiApp } from "@/utils/deskImage";
import { saveBlob } from "@/utils/saveFile";
import { Choice, ErrorBox, PhoneShell, PrimaryButton, TextField } from "@/components/phone/DeskParts";

/* /dashboard/staff/customer-upload — Customer upload. Make a short-lived link for one
   customer and show it as a QR code (on the computer screen or on the phone). The
   customer scans it with their own phone and sends photos or PDFs of their documents;
   they arrive here and in Phone ↔ Desk, without going through anyone's WhatsApp.
   The link itself is shown only once, when it is made. */

const MINUTES = [[10, "10 min"], [30, "30 min"], [60, "1 hour"]];
const FILES = [[5, "5 files"], [10, "10 files"], [20, "20 files"]];
const POLL_MS = 4000;

const timeLeft = (iso, now) => {
  const s = Math.max(0, Math.round((new Date(iso) - now) / 1000));
  return s >= 60 ? `${Math.ceil(s / 60)} min left` : `${s} s left`;
};
const clock = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const linkState = (l) => (l.closed_at ? "Closed" : l.files_received >= l.max_files ? "Full" : new Date(l.expires_at) <= new Date() ? "Expired" : "Open");

const StaffCustomerUpload = () => {
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [maxFiles, setMaxFiles] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(null); // { link, url? }
  const [files, setFiles] = useState([]);
  const [recent, setRecent] = useState([]);
  const [now, setNow] = useState(Date.now());

  const loadRecent = useCallback(() => listUploadLinks().then((d) => setRecent(d.links)).catch(() => {}), []);
  useEffect(() => { loadRecent(); }, [loadRecent]);

  // While a link is shown: what has come in, and the time left
  useEffect(() => {
    if (!active) return undefined;
    let stop = false;
    const poll = async () => {
      try {
        const d = await getUploadLink(active.link.id);
        if (stop) return;
        setFiles((old) => {
          if (d.files.length > old.length && old.length) toast.info(`${d.files.length - old.length} new file${d.files.length - old.length === 1 ? "" : "s"} from ${d.link.customer_name}`);
          return d.files;
        });
        setActive((a) => (a && a.link.id === d.link.id ? { ...a, link: d.link } : a));
      } catch { /* try again on the next tick */ }
    };
    poll();
    const t = setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
    const c = setInterval(() => setNow(Date.now()), 1000);
    return () => { stop = true; clearInterval(t); clearInterval(c); };
  }, [active?.link.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const make = async () => {
    setError("");
    if (!name.trim()) { setError("Enter the customer's name."); return; }
    setBusy(true);
    try {
      const d = await createUploadLink({ customerName: name.trim(), minutes, maxFiles });
      const { url, ...link } = d;
      setFiles([]);
      setActive({ link, url });
      loadRecent();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    try {
      const d = await closeUploadLink(active.link.id);
      setActive((a) => ({ ...a, link: d.link }));
      loadRecent();
      toast.success("Link closed. The files already sent stay.");
    } catch (err) {
      toast.error(err.message);
    }
  };

  const newLink = () => { setActive(null); setFiles([]); setName(""); setMobile(""); setError(""); loadRecent(); };

  const openFile = async (f, download = false) => {
    // In the Android app there are no tabs: the app saves the file and opens it
    if (download || inSahayiApp()) {
      try {
        if ((await saveBlob(await fetchScanFile(f.id, { download: true }), f.file_name)) === "app") toast.success("Saved to Downloads");
      } catch (err) {
        toast.error(err.message);
      }
      return;
    }
    const win = window.open("", "_blank");
    if (!win) { toast.error("Allow pop-ups for Sahayi to view a file, or download it."); return; }
    try {
      const url = URL.createObjectURL(await fetchScanFile(f.id));
      win.location.href = url;
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      win?.close();
      toast.error(err.message);
    }
  };

  const centre = localStorage.getItem("centre_name") || "our centre";
  const message = active?.url
    ? `Please send photos of your documents to ${centre} using this link (it works until ${clock(active.link.expires_at)}): ${active.url}`
    : "";
  const digits = mobile.replace(/\D/g, "");
  const waNumber = digits.length === 10 ? `91${digits}` : digits;
  const waLink = message ? `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}` : "";

  if (active) {
    const { link } = active;
    const state = linkState(link);
    const open = state === "Open";
    return (
      <PhoneShell title="Customer upload" back={newLink}>
        <div className="grid gap-4 md:grid-cols-[minmax(290px,360px)_1fr] md:items-start md:gap-6">
          <div className="rounded-2xl bg-white p-4 text-center shadow-sm md:p-6">
            <p className="text-base font-semibold text-slate-900">{link.customer_name}</p>
            {active.url && open ? (
              <>
                <div className="mx-auto mt-3 w-fit rounded-xl bg-white p-2 ring-1 ring-slate-200">
                  <QRCodeSVG value={active.url} size={240} level="M" marginSize={2} title={`Upload link for ${link.customer_name}`} />
                </div>
                <p className="mt-2 text-sm text-slate-700">Ask the customer to scan this with their phone camera.</p>
              </>
            ) : (
              <div className="mx-auto mt-3 grid h-[240px] w-[240px] place-items-center rounded-xl bg-slate-100 text-slate-600">
                <div>
                  <FiLock className="mx-auto h-8 w-8" aria-hidden="true" />
                  <p className="mt-2 text-sm font-semibold">{active.url ? `Link ${state.toLowerCase()}` : "The QR code is shown only when the link is made"}</p>
                </div>
              </div>
            )}
            <p role="status" className={`mt-3 inline-block rounded-full px-3 py-1 text-sm font-semibold ${open ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-800"}`}>
              {open ? `${timeLeft(link.expires_at, now)} · ${link.files_received} of ${link.max_files} files` : `${state} · ${link.files_received} file${link.files_received === 1 ? "" : "s"} received`}
            </p>
          </div>

          <div className="min-w-0 space-y-3 md:space-y-4">
            {active.url && open && (
              <div className="rounded-2xl bg-white p-4 shadow-sm">
                <p className="text-sm font-semibold text-slate-800">Or send the link</p>
                <p className="mt-1 break-all rounded-lg bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-700">{active.url}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={async () => { if (await copyText(active.url)) toast.success("Link copied"); else toast.error("Couldn't copy"); }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900">
                    <FiCopy className="h-4 w-4" aria-hidden="true" /> Copy link
                  </button>
                  <a href={waLink} target="_blank" rel="noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white">
                    <FiMessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp{digits ? ` ${mobile}` : ""}
                  </a>
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-sm font-semibold text-slate-800">Received</p>
              {files.length === 0 ? (
                <p className="mt-1 text-sm text-slate-600">{open ? "Waiting for the customer… files show up here as they arrive." : "Nothing was sent."}</p>
              ) : (
                <ul className="mt-2 grid gap-2 xl:grid-cols-2">
                  {files.map((f) => {
                    const Icon = f.mime_type === "application/pdf" ? FiFileText : FiImage;
                    return (
                      <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-navy-50 px-3 py-2">
                        <Icon className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">{f.file_name}</span>
                        <span className="text-xs text-slate-600">{formatBytes(f.size_bytes)}</span>
                        <button type="button" onClick={() => openFile(f)} aria-label={`View ${f.file_name}`} className="grid h-10 w-10 place-items-center rounded-lg text-navy-800 hover:bg-navy-100">
                          <FiEye className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => openFile(f, true)} aria-label={`Download ${f.file_name}`} className="grid h-10 w-10 place-items-center rounded-lg text-navy-800 hover:bg-navy-100">
                          <FiDownload className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="mt-2 text-xs text-slate-600">They are also in Phone ↔ Desk, and are deleted after 7 days.</p>
            </div>

            <div className="space-y-3 md:flex md:flex-row-reverse md:gap-3 md:space-y-0">
            {open && (
              <button type="button" onClick={close} className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-red-300 text-sm font-semibold text-red-800">
                <FiLock className="h-4 w-4" aria-hidden="true" /> Close the link now
              </button>
            )}
            <PrimaryButton onClick={newLink}>
              <FiPlus className="h-5 w-5" aria-hidden="true" /> New link for another customer
            </PrimaryButton>
            </div>
          </div>
        </div>
      </PhoneShell>
    );
  }

  return (
    <PhoneShell title="Customer upload">
      <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
      <div className="md:rounded-2xl md:bg-white md:p-6 md:shadow-sm">
      <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
        <p className="flex items-center gap-2 text-base font-semibold"><FiUploadCloud className="h-5 w-5" aria-hidden="true" /> Let the customer send their documents</p>
        <p className="mt-1 text-sm text-navy-800">Make a link, show the QR code, and the customer sends photos or PDFs from their own phone. No WhatsApp forwarding, and the link stops working on its own.</p>
      </div>
      <div className="mt-4 space-y-4">
        <TextField id="cu-name" label="Customer name" value={name} onChange={setName} maxLength={60} />
        <TextField id="cu-mobile" label="Mobile (optional, to send the link by WhatsApp)" value={mobile} onChange={setMobile} type="tel" inputMode="tel" maxLength={15} />
        <Choice legend="Link works for" name="cu-min" options={MINUTES} value={minutes} onChange={setMinutes} />
        <Choice legend="Up to" name="cu-files" options={FILES} value={maxFiles} onChange={setMaxFiles} />
      </div>
      <ErrorBox error={error} />
      <PrimaryButton onClick={make} disabled={busy} className="mt-4">
        {busy ? "Making…" : "Make link and QR code"}
      </PrimaryButton>
      </div>

      {/* On a phone an empty list is left out; on a computer its column says so */}
        <section aria-labelledby="cu-recent" className={`mt-6 md:rounded-2xl md:bg-white md:p-6 md:shadow-sm lg:mt-0 ${recent.length ? "" : "max-lg:hidden"}`}>
          <h2 id="cu-recent" className="mb-2 text-sm font-semibold text-slate-800 md:text-base">Today's links</h2>
          {recent.length === 0 && <p className="text-sm text-slate-600">No links yet today. Each link you make is listed here with the files it brought in, so you can open it again.</p>}
          <ul className="space-y-2">
            {recent.map((l) => (
              <li key={l.id}>
                <button type="button" onClick={() => { setFiles([]); setActive({ link: l }); }}
                  className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl bg-white px-3 text-left shadow-sm md:bg-navy-50 md:shadow-none md:hover:bg-navy-100">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-semibold text-slate-900">{l.customer_name}</span>
                    <span className="block text-sm text-slate-600">{clock(l.created_at)} · {l.files_received} file{l.files_received === 1 ? "" : "s"}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${linkState(l) === "Open" ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-800"}`}>{linkState(l)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </PhoneShell>
  );
};

export default StaffCustomerUpload;
