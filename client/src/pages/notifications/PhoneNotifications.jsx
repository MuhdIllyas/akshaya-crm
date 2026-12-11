import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useNotifications } from "@/context/NotificationContext";
import { LoadError } from "@/components/phone/PhoneParts";
import PushCard from "@/components/phone/PushCard";
import { plural } from "@/utils/phoneDash";
import { mapDBNotificationToUI } from "./NotificationsPage";

/* Notifications on a phone: the latest 50, newest first. Tapping one marks it read
   and opens the page it is about (the same places the computer page opens). Pinning,
   search, payment receipts and the centre's OTP list stay on the computer page. */

const API = import.meta.env.VITE_API_URL;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });
const chip = "flex min-h-[44px] items-center rounded-full border border-slate-400 bg-white px-4 text-sm font-medium text-slate-900 peer-checked:border-navy-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-navy-500 peer-focus-visible:ring-offset-2";

/** Where a notification leads, and what the page there needs to open the right item. */
const targetOf = (n) => {
  if (!n.actionUrl || n.actionUrl === "#") return null;
  const state = { ...(n.actionState || {}) };
  if (n.related_entity_type === "note") state.openNoteId = n.related_entity_id;
  if (n.related_entity_type === "expense" || n.type.includes("expense")) state.openExpenseId = n.related_entity_id;
  if (n.related_entity_type === "conversation" || n.type === "whatsapp_message" || n.type === "mention") {
    state.openConversationId = n.conversationId || n.related_entity_id;
  }
  return { to: n.actionUrl, state };
};

const PhoneNotifications = () => {
  const navigate = useNavigate();
  const { unreadCount, decrementUnread, clearUnread } = useNotifications();
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [show, setShow] = useState("all");

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch(`${API}/api/notifications?limit=50&device=phone`, { headers: auth() });
      if (!res.ok) throw new Error("load");
      const data = await res.json();
      const list = Array.isArray(data?.notifications) ? data.notifications : Array.isArray(data) ? data : [];
      setItems(list.map(mapDBNotificationToUI));
    } catch {
      setFailed(true);
      setItems((p) => p || []);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // A new notification raises the shared unread count: fetch the list again then.
  const lastUnread = useRef(unreadCount);
  useEffect(() => {
    if (unreadCount > lastUnread.current) load();
    lastUnread.current = unreadCount;
  }, [unreadCount, load]);

  const markRead = (n) => {
    if (n.isRead) return;
    setItems((p) => p.map((x) => (x.id === n.id ? { ...x, isRead: true } : x)));
    lastUnread.current = Math.max(0, lastUnread.current - 1);
    decrementUnread();
    fetch(`${API}/api/notifications/${n.id}/read`, { method: "PATCH", headers: auth() }).catch(() => {});
  };
  const markAll = () => {
    setItems((p) => p.map((x) => ({ ...x, isRead: true })));
    lastUnread.current = 0;
    clearUnread();
    fetch(`${API}/api/notifications/read-all?device=phone`, { method: "PATCH", headers: auth() }).catch(() => {});
  };
  const open = (n) => {
    markRead(n);
    const target = targetOf(n);
    if (target) navigate(target.to, { state: target.state });
  };

  const unread = useMemo(() => (items || []).filter((n) => !n.isRead).length, [items]);
  const rows = useMemo(() => (items || []).filter((n) => show === "all" || !n.isRead), [items, show]);

  return (
    <div className="-m-3 min-h-full bg-navy-50 p-4 pb-6 sm:-m-5 md:m-0 md:max-w-2xl md:rounded-2xl">
      <PushCard />
      <div className="mb-3 flex items-center gap-2">
        <fieldset className="min-w-0 flex-1">
          <legend className="sr-only">Which notifications</legend>
          <div className="flex gap-2">
            {[["all", "All"], ["unread", unread > 0 ? `Unread (${unread})` : "Unread"]].map(([v, text]) => (
              <label key={v} className="cursor-pointer">
                <input type="radio" name="notif-show" checked={show === v} onChange={() => setShow(v)} className="peer sr-only" />
                <span className={chip}>{text}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <button type="button" onClick={markAll} disabled={unread === 0}
          className="min-h-[44px] shrink-0 rounded-full px-3 text-sm font-semibold text-navy-700 disabled:text-slate-500">
          Mark all read
        </button>
      </div>

      {failed && <LoadError text="Couldn't load your notifications." onRetry={load} />}

      {items === null ? <p className="px-1 text-sm text-slate-700">Loading…</p> : rows.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-slate-700">{show === "unread" ? "Nothing unread." : "No notifications yet."}</p>
      ) : (
        <>
          <p className="mb-2 px-1 text-sm text-slate-700">{plural(rows.length, "notification")}</p>
          <ul className="space-y-2">
            {rows.map((n) => {
              const Icon = n.icon;
              const leads = !!targetOf(n);
              return (
                <li key={n.id}>
                  <button type="button" onClick={() => open(n)}
                    className={`flex w-full items-start gap-3 rounded-2xl p-4 text-left shadow-sm ${n.isRead ? "bg-white" : "bg-navy-100"}`}>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-navy-800" aria-hidden="true">
                      {Icon ? <Icon className="h-5 w-5" /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start gap-2">
                        <span className={`min-w-0 flex-1 break-words text-base text-slate-900 ${n.isRead ? "font-medium" : "font-bold"}`}>{n.title}</span>
                        {!n.isRead && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-navy-700" aria-hidden="true" />}
                      </span>
                      {n.message && <span className="mt-0.5 block break-words text-sm text-slate-800">{n.message}</span>}
                      <span className="mt-1 block text-sm text-slate-700">
                        {[n.time, n.sender?.name, n.isRead ? "" : "Unread", leads ? "" : "Nothing to open"].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
};

export default PhoneNotifications;
