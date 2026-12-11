import React, { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "react-toastify";
import { FiCopy, FiDownload, FiEye, FiFileText, FiImage, FiLock, FiMessageCircle, FiPlus, FiUploadCloud } from "react-icons/fi";
import { closeUploadLink, createUploadLink, fetchScanFile, getUploadLink, listUploadLinks } from "/src/services/scans";
import { formatBytes } from "@/utils/scanImage";
import { copyText, inSahayiApp } from "@/utils/deskImage";
import { saveBlob } from "@/utils/saveFile";
import { useIsPhone } from "@/utils/phoneDash";
import { Choice, ErrorBox, FIT_BODY, FIT_GRID, FIT_PAGE, PANEL, PhoneShell, PrimaryButton, TextField } from "@/components/phone/DeskParts";

/* /dashboard/staff/customer-upload — Customer upload. Make a short-lived link for one
   customer and show it as a QR code (on the computer screen or on the phone). The
   customer scans it with their own phone and sends photos or PDFs of their documents;
   they arrive here and in Phone ↔ Desk, without going through anyone's WhatsApp.
   On a computer the three steps sit side by side and fit the screen:
   new link | the customer scans | files arrive (and today's other links).
   On a phone: the form, then the QR code on its own screen.
   The server gives the link itself only once, when it is made; this page remembers it
   while it stays open, so a link made here can be shown again. */

const MINUTES = [[10, "10 min"], [30, "30 min"], [60, "1 hour"]];
const FILES = [[5, "5 files"], [10, "10 files"], [20, "20 files"]];
const POLL_MS = 4000;
const LINKS_MS = 20000;

const timeLeft = (iso, now) => {
  const s = Math.max(0, Math.round((new Date(iso) - now) / 1000));
  return s >= 60 ? `${Math.ceil(s / 60)} min left` : `${s} s left`;
};
const clock = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const linkState = (l) => (l.closed_at ? "Closed" : l.files_received >= l.max_files ? "Full" : new Date(l.expires_at) <= new Date() ? "Expired" : "Open");
const pill = (open) => `shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${open ? "bg-emerald-100 text-emerald-900" : "bg-slate-200 text-slate-800"}`;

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

// ---------- pieces ----------

const FileList = ({ files, open, className = "" }) => (
  files.length === 0 ? (
    <p className="text-sm text-slate-600">{open ? "Waiting for the customer… files show up here as they arrive." : "Nothing was sent."}</p>
  ) : (
    <ul className={`space-y-2 ${className}`}>
      {files.map((f) => {
        const Icon = f.mime_type === "application/pdf" ? FiFileText : FiImage;
        return (
          <li key={f.id} className="flex items-center gap-2 rounded-lg bg-navy-50 py-1 pl-3 pr-1">
            <Icon className="h-5 w-5 shrink-0 text-navy-700" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-slate-900" title={f.file_name}>{f.file_name}</span>
              <span className="block text-xs text-slate-600">{formatBytes(f.size_bytes)}</span>
            </span>
            <button type="button" onClick={() => openFile(f)} aria-label={`View ${f.file_name}`} title="View" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-navy-800 hover:bg-navy-100">
              <FiEye className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => openFile(f, true)} aria-label={`Download ${f.file_name}`} title="Download" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-navy-800 hover:bg-navy-100">
              <FiDownload className="h-4 w-4" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  )
);

const LinkList = ({ links, activeId, onPick }) => (
  <ul className="space-y-2">
    {links.map((l) => {
      const state = linkState(l);
      const on = l.id === activeId;
      return (
        <li key={l.id}>
          <button type="button" onClick={() => onPick(l)} aria-current={on ? "true" : undefined}
            className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl px-3 text-left ${on ? "bg-navy-100 ring-1 ring-navy-700" : "bg-white shadow-sm md:bg-navy-50 md:shadow-none md:hover:bg-navy-100"}`}>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold text-slate-900">{l.customer_name}</span>
              <span className="block text-sm text-slate-600">{clock(l.created_at)} · {l.files_received} file{l.files_received === 1 ? "" : "s"}</span>
            </span>
            <span className={pill(state === "Open")}>{state}</span>
          </button>
        </li>
      );
    })}
  </ul>
);

const QrBox = ({ active, fill }) => {
  const { link } = active;
  const state = linkState(link);
  if (active.url && state === "Open") {
    return fill ? (
      // Grows with the panel: as large as the space allows, up to 400 px
      <div className="relative min-h-[200px] w-full flex-1">
        <QRCodeSVG value={active.url} size={400} level="M" marginSize={2} title={`Upload link for ${link.customer_name}`}
          className="absolute inset-0 m-auto h-full max-h-[400px] w-full max-w-[400px]" />
      </div>
    ) : (
      <div className="mx-auto w-fit rounded-xl bg-white p-2 ring-1 ring-slate-200">
        <QRCodeSVG value={active.url} size={240} level="M" marginSize={2} title={`Upload link for ${link.customer_name}`} />
      </div>
    );
  }
  return (
    <div className={`mx-auto grid place-items-center rounded-xl bg-slate-100 p-4 text-center text-slate-600 ${fill ? "min-h-[200px] w-full flex-1" : "h-[240px] w-[240px]"}`}>
      <div>
        <FiLock className="mx-auto h-8 w-8" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold">{active.url ? `Link ${state.toLowerCase()}` : "The QR code is shown only on the screen where the link was made"}</p>
      </div>
    </div>
  );
};

const statusText = (link, now) => (linkState(link) === "Open"
  ? `${timeLeft(link.expires_at, now)} · ${link.files_received} of ${link.max_files} files`
  : `${linkState(link)} · ${link.files_received} file${link.files_received === 1 ? "" : "s"} received`);

// ---------- the page ----------

const StaffCustomerUpload = () => {
  const phone = useIsPhone();
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [maxFiles, setMaxFiles] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(null); // { link, url?, mobile? }
  const [files, setFiles] = useState([]);
  const [recent, setRecent] = useState([]);
  const [now, setNow] = useState(Date.now());
  const made = useRef({}); // link id -> { url, mobile } for links made on this page

  const loadRecent = useCallback(() => listUploadLinks().then((d) => setRecent(d.links)).catch(() => {}), []);
  useEffect(() => {
    loadRecent();
    if (phone) return undefined;
    // On a computer the other links stay in view, so keep their counts fresh
    const t = setInterval(() => { if (!document.hidden) loadRecent(); }, LINKS_MS);
    return () => clearInterval(t);
  }, [loadRecent, phone]);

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

  const show = (link) => { setFiles([]); setActive({ link, ...made.current[link.id] }); };

  const make = async () => {
    setError("");
    if (!name.trim()) { setError("Enter the customer's name."); return; }
    setBusy(true);
    try {
      const d = await createUploadLink({ customerName: name.trim(), minutes, maxFiles });
      const { url, ...link } = d;
      made.current[link.id] = { url, mobile };
      setFiles([]);
      setActive({ link, url, mobile });
      setName("");
      setMobile("");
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

  const centre = localStorage.getItem("centre_name") || "our centre";
  const message = active?.url
    ? `Please send photos of your documents to ${centre} using this link (it works until ${clock(active.link.expires_at)}): ${active.url}`
    : "";
  const shownMobile = active?.mobile || "";
  const digits = shownMobile.replace(/\D/g, "");
  const waNumber = digits.length === 10 ? `91${digits}` : digits;
  const waLink = message ? `https://wa.me/${waNumber}?text=${encodeURIComponent(message)}` : "";
  const isOpen = active ? linkState(active.link) === "Open" : false;

  const copyLink = async () => { if (await copyText(active.url)) toast.success("Link copied"); else toast.error("Couldn't copy"); };

  const form = (
    <>
      <TextField id="cu-name" label="Customer name" value={name} onChange={setName} maxLength={60}
        onKeyDown={(e) => { if (e.key === "Enter") make(); }} />
      <TextField id="cu-mobile" label={phone ? "Mobile (optional, to send the link by WhatsApp)" : "Mobile (optional, for WhatsApp)"} value={mobile} onChange={setMobile} type="tel" inputMode="tel" maxLength={15} />
      <Choice legend="Link works for" name="cu-min" options={MINUTES} value={minutes} onChange={setMinutes} />
      <Choice legend="Up to" name="cu-files" options={FILES} value={maxFiles} onChange={setMaxFiles} />
    </>
  );

  // ---------- phone: the form, then the QR code on its own screen ----------

  if (phone && active) {
    const { link } = active;
    return (
      <PhoneShell title="Customer upload" back={newLink}>
        <div className="space-y-3">
          <div className="rounded-2xl bg-white p-4 text-center shadow-sm">
            <p className="mb-3 text-base font-semibold text-slate-900">{link.customer_name}</p>
            <QrBox active={active} />
            {active.url && isOpen && <p className="mt-2 text-sm text-slate-700">Ask the customer to scan this with their phone camera.</p>}
            <p role="status" className={`mt-3 inline-block ${pill(isOpen)} px-3 py-1 text-sm`}>{statusText(link, now)}</p>
          </div>

          {active.url && isOpen && (
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-sm font-semibold text-slate-800">Or send the link</p>
              <p className="mt-1 break-all rounded-lg bg-slate-50 px-2 py-1.5 font-mono text-xs text-slate-700">{active.url}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={copyLink} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-900">
                  <FiCopy className="h-4 w-4" aria-hidden="true" /> Copy link
                </button>
                <a href={waLink} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white">
                  <FiMessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp{digits ? ` ${shownMobile}` : ""}
                </a>
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="mb-2 text-sm font-semibold text-slate-800">Received</p>
            <FileList files={files} open={isOpen} />
            <p className="mt-2 text-xs text-slate-600">They are also in Phone ↔ Desk, and are deleted after 7 days.</p>
          </div>

          {isOpen && (
            <button type="button" onClick={close} className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-red-300 text-sm font-semibold text-red-800">
              <FiLock className="h-4 w-4" aria-hidden="true" /> Close the link now
            </button>
          )}
          <PrimaryButton onClick={newLink}>
            <FiPlus className="h-5 w-5" aria-hidden="true" /> New link for another customer
          </PrimaryButton>
        </div>
      </PhoneShell>
    );
  }

  if (phone) {
    return (
      <PhoneShell title="Customer upload">
        <div className="rounded-3xl bg-navy-100 p-5 text-navy-900">
          <p className="flex items-center gap-2 text-base font-semibold"><FiUploadCloud className="h-5 w-5" aria-hidden="true" /> Let the customer send their documents</p>
          <p className="mt-1 text-sm text-navy-800">Make a link, show the QR code, and the customer sends photos or PDFs from their own phone. No WhatsApp forwarding, and the link stops working on its own.</p>
        </div>
        <div className="mt-4 space-y-4">{form}</div>
        <ErrorBox error={error} />
        <PrimaryButton onClick={make} disabled={busy} className="mt-4">
          {busy ? "Making…" : "Make link and QR code"}
        </PrimaryButton>
        {recent.length > 0 && (
          <section aria-labelledby="cu-recent" className="mt-6">
            <h2 id="cu-recent" className="mb-2 text-sm font-semibold text-slate-800">Today's links</h2>
            <LinkList links={recent} onPick={show} />
          </section>
        )}
      </PhoneShell>
    );
  }

  // ---------- computer: three panels ----------

  const others = recent.filter((l) => l.id !== active?.link.id);
  const head = "mb-3 flex shrink-0 items-center gap-2 [@media(max-height:719px)]:mb-2";
  const h2 = "flex-1 text-base font-semibold text-slate-900";

  return (
    <div className={FIT_PAGE}>
      <div className={FIT_BODY}>
        <div className="mb-4 shrink-0 [@media(max-height:719px)]:mb-3">
          <h1 className="text-2xl font-bold text-slate-900">Customer upload</h1>
          <p className="text-sm text-slate-600">The customer scans the QR code and sends photos or PDFs from their own phone. No WhatsApp forwarding, and the link stops working on its own.</p>
        </div>
        <div className={FIT_GRID}>
          <section aria-labelledby="cu-new" className={`${PANEL} @min-[820px]:overflow-y-auto`}>
            <div className={head}><h2 id="cu-new" className={h2}>1. New link</h2></div>
            <div className="space-y-3 [@media(max-height:719px)]:space-y-1.5 [&_input]:min-h-[44px] [@media(max-height:719px)]:[&_input]:min-h-[40px] [&_label>span]:justify-center [&_fieldset>div>label]:flex-1 [&_fieldset>div>label>span]:w-full [@media(max-height:719px)]:[&_fieldset>div>label>span]:min-h-[40px]">
              {form}
            </div>
            <ErrorBox error={error} />
            <PrimaryButton onClick={make} disabled={busy} className="mt-4 min-h-[48px]! rounded-xl! [@media(max-height:719px)]:mt-2 [@media(max-height:719px)]:min-h-[44px]!">
              {busy ? "Making…" : "Make link and QR code"}
            </PrimaryButton>
          </section>

          <section aria-labelledby="cu-scan" className={PANEL}>
            <div className={head}>
              <h2 id="cu-scan" className={h2}>2. Customer scans</h2>
              {active && <span role="status" className={pill(isOpen)}>{isOpen ? timeLeft(active.link.expires_at, now) : linkState(active.link)}</span>}
            </div>
            {active ? (
              <>
                <div className="flex min-h-0 flex-1 flex-col items-center gap-2">
                  <QrBox active={active} fill />
                  <p className="flex w-full shrink-0 items-center justify-center gap-2 text-center">
                    <span className="truncate text-base font-semibold text-slate-900">{active.link.customer_name}</span>
                    {isOpen && (
                      <button type="button" onClick={close} className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-red-800 hover:bg-red-50">
                        <FiLock className="h-4 w-4" aria-hidden="true" /> Close link
                      </button>
                    )}
                  </p>
                </div>
                {active.url && isOpen && (
                  <div className="mt-3 grid shrink-0 grid-cols-2 gap-2 [@media(max-height:719px)]:mt-2">
                    <button type="button" onClick={copyLink} className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 px-2 text-sm font-semibold text-slate-900 hover:bg-slate-50">
                      <FiCopy className="h-4 w-4" aria-hidden="true" /> Copy link
                    </button>
                    <a href={waLink} target="_blank" rel="noreferrer" title={digits ? `WhatsApp ${shownMobile}` : "WhatsApp"}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-2 text-sm font-semibold text-white hover:bg-emerald-800">
                      <FiMessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
                    </a>
                  </div>
                )}
              </>
            ) : (
              <div className="grid min-h-[200px] flex-1 place-items-center rounded-xl bg-slate-50 p-6 text-center">
                <div>
                  <FiUploadCloud className="mx-auto h-8 w-8 text-navy-700" aria-hidden="true" />
                  <p className="mt-2 text-base font-semibold text-slate-900">The QR code shows here</p>
                  <p className="mx-auto mt-1 max-w-xs text-sm text-slate-600">Enter the customer's name and make a link. Turn the screen towards the customer so they can scan it.</p>
                </div>
              </div>
            )}
          </section>

          <section aria-labelledby="cu-files" className={`${PANEL} md:col-span-2 @min-[820px]:col-span-1`}>
            <div className={head}>
              <h2 id="cu-files" className={h2}>3. Files arrive</h2>
              {active && <span className={pill(isOpen)}>{active.link.files_received} of {active.link.max_files}</span>}
            </div>
            <div className="-mr-2 space-y-4 pr-2 @min-[820px]:min-h-0 @min-[820px]:flex-1 @min-[820px]:overflow-y-auto">
              {active ? (
                <div>
                  <FileList files={files} open={isOpen} />
                  {files.length > 0 && <p className="mt-2 text-xs text-slate-600">They are also in Phone ↔ Desk, and are deleted after 7 days.</p>}
                </div>
              ) : (
                <p className="text-sm text-slate-600">Files the customer sends show up here as they arrive.</p>
              )}
              {others.length > 0 && (
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-slate-700">{active ? "Other links today" : "Today's links"}</h3>
                  <LinkList links={others} activeId={active?.link.id} onPick={show} />
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default StaffCustomerUpload;
