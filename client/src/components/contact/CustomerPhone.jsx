// A customer's phone number that opens a "contact this customer" sheet when
// clicked: call from the centre's companion phone (or this device), message in
// the customer portal (registered customers only), or WhatsApp.
//
//   <CustomerPhone phone={c.phone} name={c.name} customerId={c.id} />
//   <CustomerPhone phone={p} name={n}><FiPhone /> {p}</CustomerPhone>   custom look
//
// Staff screens only (it opens Messenger and uses staff APIs).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { toast } from "react-toastify";
import { FaWhatsapp } from "react-icons/fa";
import { FiPhone, FiPhoneCall, FiSmartphone, FiMessageSquare, FiCopy, FiX, FiLoader, FiExternalLink } from "react-icons/fi";

const API = import.meta.env.VITE_API_URL;
const auth = () => {
  const token = localStorage.getItem("token")?.trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
};

const messengerPath = () => {
  const role = localStorage.getItem("role");
  if (role === "superadmin") return "/dashboard/superadmin/messenger";
  if (role === "admin") return "/dashboard/admin/messenger";
  return "/dashboard/staff/messenger";
};

const digitsOf = (phone) => String(phone || "").replace(/\D/g, "");
const tenDigits = (phone) => digitsOf(phone).slice(-10);
const telHref = (phone) => {
  const d = digitsOf(phone);
  return d.length === 10 ? `tel:+91${d}` : `tel:${d.length > 10 ? `+${d}` : d}`;
};
const waHref = (phone) => {
  const d = digitsOf(phone);
  const full = d.length === 10 ? `91${d}` : d.length === 11 && d.startsWith("0") ? `91${d.slice(1)}` : d;
  return `https://wa.me/${full}`;
};

export default function CustomerPhone({ phone, name = "", customerId = null, className = "", children }) {
  const [open, setOpen] = useState(false);
  if (!phone || digitsOf(phone).length < 6) return children ?? (phone || null);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation(); // phones often sit inside clickable rows
          setOpen(true);
        }}
        className={className || "inline-flex items-center gap-1 text-navy-700 hover:underline"}
        title={`Call or message ${name || phone}`}
      >
        {children ?? phone}
      </button>
      {open && <ContactSheet phone={phone} name={name} customerId={customerId} onClose={() => setOpen(false)} />}
    </>
  );
}

function ContactSheet({ phone, name, customerId, onClose }) {
  const navigate = useNavigate();
  const [info, setInfo] = useState(null); // lookup result
  const [busy, setBusy] = useState(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    let live = true;
    axios
      .get(`${API}/api/customer-contact/lookup`, { headers: auth(), params: { phone, customer_id: customerId || undefined } })
      .then(({ data }) => live && setInfo(data))
      .catch(() => live && setInfo({ customer: null, whatsapp_inbox: false, centre_phone: null, failed: true }));
    const onKey = (e) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => {
      live = false;
      window.removeEventListener("keydown", onKey);
    };
  }, [phone, customerId]);

  const customer = info?.customer;
  const displayName = name || customer?.name || "";
  const shown = tenDigits(phone).length === 10 ? tenDigits(phone) : phone;

  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.error(err.response?.data?.error || err.message || "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const callFromCentrePhone = () =>
    run("call", async () => {
      const { data } = await axios.post(`${API}/api/customer-contact/call`, { phone, name: displayName }, { headers: auth() });
      toast.success(
        data.mode === "notification"
          ? `Tap the call notification on ${data.device_name}`
          : data.mode === "dialer"
            ? `Number opened on ${data.device_name} — press call`
            : `Calling from ${data.device_name}…`
      );
      onClose();
    });

  const portalChat = () =>
    run("portal", async () => {
      const { data } = await axios.post(`${API}/api/customer-contact/portal-chat`, { customer_id: customer.id }, { headers: auth() });
      onClose();
      navigate(messengerPath(), { state: { openConversationId: data.conversation_id } });
    });

  const whatsappInbox = () =>
    run("wa", async () => {
      const { data } = await axios.post(
        `${API}/api/chat/conversation`,
        { channel: "whatsapp", phoneNumber: tenDigits(phone) || phone, name: displayName || shown, customerId: customer?.id },
        { headers: auth() }
      );
      onClose();
      navigate(messengerPath(), { state: { openConversationId: data.id } });
    });

  const copy = () =>
    navigator.clipboard?.writeText(shown).then(
      () => toast.success("Number copied"),
      () => toast.error("Couldn't copy")
    );

  return createPortal(
    <div className="fixed inset-0 z-[1000] flex items-end justify-center bg-slate-900/40 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Contact ${displayName || shown}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl"
        style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
      >
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-navy-500/10 text-navy-700">
            <FiPhone className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold text-slate-900">{displayName || "Customer"}</p>
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <span className="tabular-nums">{shown}</span>
              <button type="button" onClick={copy} className="text-slate-400 hover:text-slate-700" aria-label="Copy number">
                <FiCopy className="h-3.5 w-3.5" />
              </button>
              {customer && (
                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">Portal customer</span>
              )}
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <FiX className="h-5 w-5" />
          </button>
        </div>

        {info === null ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
            <FiLoader className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <section>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Call</p>
              <div className="space-y-2">
                {info.centre_phone && (
                  <Action
                    icon={FiPhoneCall}
                    tone="navy"
                    label="Call from centre phone"
                    sub={info.centre_phone.name}
                    onClick={callFromCentrePhone}
                    busy={busy === "call"}
                    disabled={!!busy}
                  />
                )}
                <Action
                  icon={FiSmartphone}
                  tone={info.centre_phone ? "plain" : "navy"}
                  label="Call from this device"
                  sub={info.centre_phone ? null : "No centre phone online"}
                  href={telHref(phone)}
                  onClick={onClose}
                />
              </div>
            </section>

            <section>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Message</p>
              <div className="space-y-2">
                {customer && (
                  <Action
                    icon={FiMessageSquare}
                    tone="sky"
                    label="Message via portal"
                    sub="Shows in their Sahayi portal"
                    onClick={portalChat}
                    busy={busy === "portal"}
                    disabled={!!busy}
                  />
                )}
                {info.whatsapp_inbox ? (
                  <Action
                    icon={FaWhatsapp}
                    tone="green"
                    label="WhatsApp"
                    sub="From the centre's WhatsApp, in Messenger"
                    onClick={whatsappInbox}
                    busy={busy === "wa"}
                    disabled={!!busy}
                    extra={
                      <a
                        href={waHref(phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={onClose}
                        className="ml-1 shrink-0 rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-emerald-700"
                        title="Open in the WhatsApp app instead"
                        aria-label="Open in the WhatsApp app"
                      >
                        <FiExternalLink className="h-4 w-4" />
                      </a>
                    }
                  />
                ) : (
                  <Action icon={FaWhatsapp} tone="green" label="WhatsApp" sub="Opens WhatsApp" href={waHref(phone)} external onClick={onClose} />
                )}
              </div>
              {!customer && !info.failed && (
                <p className="mt-2 text-xs text-slate-400">Not registered on the portal, so portal messages aren't available.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

const TONES = {
  navy: "bg-navy-700 text-white hover:bg-navy-800",
  sky: "bg-sky-50 text-sky-800 hover:bg-sky-100",
  green: "bg-emerald-50 text-emerald-800 hover:bg-emerald-100",
  plain: "border border-slate-200 text-slate-700 hover:bg-slate-50",
};

function Action({ icon, label, sub, tone, href, external, onClick, busy, disabled, extra }) {
  const Icon = icon;
  const cls = `flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm font-medium transition-colors disabled:opacity-60 ${TONES[tone]}`;
  const body = (
    <>
      {busy ? <FiLoader className="h-5 w-5 shrink-0 animate-spin" /> : <Icon className="h-5 w-5 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        {sub && <span className="block truncate text-xs font-normal opacity-75">{sub}</span>}
      </span>
    </>
  );
  const main = href ? (
    <a href={href} onClick={onClick} className={cls} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      {body}
    </a>
  ) : (
    <button type="button" onClick={onClick} disabled={disabled} className={cls}>
      {body}
    </button>
  );
  return extra ? (
    <div className="flex items-center">
      {main}
      {extra}
    </div>
  ) : (
    main
  );
}
