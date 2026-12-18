// pages/CalendarPage.jsx
import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { FiChevronLeft, FiChevronRight, FiExternalLink } from "react-icons/fi";
import { motion, AnimatePresence } from "framer-motion";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import {
  FiGrid,
  FiCalendar,
  FiList,
  FiPlus,
  FiUser,
  FiX,
  FiFlag,
  FiEye,
  FiClock,
  FiEdit,
  FiTrash2,
  FiMapPin,
  FiChevronDown,
  FiSearch,
  FiRefreshCw,
} from "react-icons/fi";
import useEvents from "../hooks/useEvents";
import { toast } from "react-toastify";
import { useNavigate } from "react-router-dom";
import { todayIST, addDays } from "@/utils/dates";
import StaffName from '@/components/staff/StaffName';
import { taskContext, eventContext, leaveContext } from '@/components/staff/staffDirectory';
import ShareInChat from '@/components/staff/ShareInChat';

// ----------------------------------------------------------------------
//  What kind of item is this?
//  The feed mixes rows from different tables, each with its own ids:
//    source 'calendar_event'  → calendar_events row  (edit/delete via /api/events)
//    source 'task'            → tasks row            (delete via /api/tasks, edit on the Tasks page)
//    expiry / delivery / announcement → generated from services & the hub (read-only here)
// ----------------------------------------------------------------------
const isCalendarRow = (e) => !!e && (!e.source || e.source === "calendar_event");
const isTaskItem = (e) => e?.source === "task";
// One line a day for Bills & Renewals. Superadmins see the counts; the page is the centres' own.
const isBillsItem = (e) => e?.source === "bills";
const billsPath = { admin: "/dashboard/admin/bills", staff: "/dashboard/staff/bills", supervisor: "/dashboard/staff/bills" };
const canEditItem = (e) => isCalendarRow(e);
// "Message about …" on the assigned staff name: tasks attach the task card,
// real calendar events the event card.
const calendarItemContext = (e) => {
  if (!e) return null;
  if (isTaskItem(e) || e.type === 'task') {
    const taskId = e.related_task_id || e.task_id || (isTaskItem(e) ? e.id : null);
    return taskContext({ title: e.title, conversation_id: e.conversation_id }, taskId);
  }
  return isCalendarRow(e) ? eventContext(e) : null;
};
const canDeleteItem = (e) => isCalendarRow(e) || isTaskItem(e);

// ----------------------------------------------------------------------
//  Tooltip Card
// ----------------------------------------------------------------------
function TooltipCard({ event, position }) {
  const adjustedStyle = useMemo(() => {
    const tw = 280,
      th = 200,
      pad = 16;
    let left = position.x + 10,
      top = position.y + 10;
    if (typeof window !== "undefined") {
      if (left + tw > window.innerWidth - pad) left = position.x - tw - 10;
      if (top + th > window.innerHeight - pad) top = position.y - th - 10;
    }
    return { left: `${left}px`, top: `${top}px` };
  }, [position.x, position.y]);

  if (!event) return null;

  const typeColors = {
    deadline: "text-orange-800 bg-orange-50 border-orange-200",
    start: "text-emerald-800 bg-emerald-50 border-emerald-200",
    announcement: "text-navy-700 bg-slate-100 border-slate-200",
    expiry: "text-violet-800 bg-violet-50 border-violet-200",
    bills: "text-sky-900 bg-sky-50 border-sky-200",
    task: "text-navy-700 bg-slate-100 border-slate-300",
    holiday: "text-orange-800 bg-orange-50 border-orange-200",
    working: "text-emerald-800 bg-emerald-50 border-emerald-200",
    weekend: "text-slate-700 bg-slate-50 border-slate-200",
    default: "text-slate-700 bg-slate-50 border-slate-200",
  };
  const typeStyle = typeColors[event.event_type] || typeColors[event.type] || typeColors.default;


  // 🔥 FIX 1 – helper to format a date string nicely
  const formatDate = (rawDate) => {
    if (!rawDate) return "";
    return new Date(rawDate).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.15 }}
      className="fixed z-[100] pointer-events-none"
      style={adjustedStyle}
    >
      <div className="bg-white rounded-xl shadow-xl border border-slate-100 p-4 w-72 backdrop-blur-sm">
        <div className="flex items-start justify-between mb-2">
          <h4 className="font-semibold text-slate-900 text-sm leading-tight pr-2">
            {event.title || event.description || event.type || "Untitled Event"}
          </h4>
          {event.priority === "high" && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-700">
              HIGH
            </span>
          )}
        </div>

        {event.start_datetime ? (
          <div className="flex items-center gap-2 text-xs text-slate-600 mb-1.5">
            <FiClock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span>
              {new Date(event.start_datetime).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
              {event.end_datetime &&
                ` – ${new Date(event.end_datetime).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}`}
            </span>
          </div>
        ) : (
          event.date && (
            <div className="flex items-center gap-2 text-xs text-slate-600 mb-1.5">
              <FiCalendar className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span>{formatDate(event.date)}</span>   {/* 🔥 formatted */}
            </div>
          )
        )}

        <div
          className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border mb-2 capitalize ${typeStyle}`}
        >
          {event.event_type || event.type || "Event"}
        </div>

        {event.service_name && (
          <div className="flex items-center gap-2 text-xs text-slate-600 mb-1">
            <FiEye className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{event.service_name}</span>
          </div>
        )}

        {event.assigned_staff_name && (
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <FiUser className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span><StaffName id={event.assigned_staff_id} name={event.assigned_staff_name} context={calendarItemContext(event)} /></span>
          </div>
        )}

        {event.description && (
          <p className="text-xs text-slate-500 mt-2 line-clamp-2 leading-relaxed">
            {event.description}
          </p>
        )}
      </div>
    </motion.div>
  );
}

// ----------------------------------------------------------------------
//  MiniCalendar
// ----------------------------------------------------------------------
function MiniCalendar({ events = [], currentDate, onDateChange }) {
  const [displayDate, setDisplayDate] = useState(
    currentDate ? new Date(currentDate) : new Date()
  );

  // 🔥 FIX 1: Create a helper function that forces local timezone extraction
  const getLocalYYYYMMDD = (d) => {
    if (!d) return null;
    const date = new Date(d);
    return (
      date.getFullYear() +
      "-" +
      String(date.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(date.getDate()).padStart(2, "0")
    );
  };

  // 🔥 FIX 2: Use the local helper instead of .toISOString()
  const selectedDateStr = getLocalYYYYMMDD(currentDate);

  useEffect(() => {
    if (currentDate) setDisplayDate(new Date(currentDate));
  }, [currentDate]);

  const year = displayDate.getFullYear();
  const month = displayDate.getMonth();
  const startOfMonth = new Date(year, month, 1);
  const startDay = (startOfMonth.getDay() + 6) % 7; // Monday start
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const eventMap = useMemo(() => {
    const map = {};
    events.forEach((e) => {
      const dateStr = (e.start_datetime || e.date)?.toString().slice(0, 10);
      if (!dateStr) return;
      if (!map[dateStr]) map[dateStr] = { count: 0, hasHigh: false };
      map[dateStr].count++;
      if (e.priority === "high") map[dateStr].hasHigh = true;
    });
    return map;
  }, [events]);

  // 🔥 FIX 3: Use the local helper for today's date
  const todayLocalStr = getLocalYYYYMMDD(new Date());

  const days = [];
  for (let i = 0; i < startDay; i++) days.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const dateObj = new Date(year, month, d);
    
    // 🔥 FIX 4: Use the local helper for the grid cells instead of .toISOString()
    const dateStr = getLocalYYYYMMDD(dateObj);
    
    days.push({
      day: d,
      dateStr,
      isToday: dateStr === todayLocalStr,
      isSelected: dateStr === selectedDateStr,
      events: eventMap[dateStr],
    });
  }

  const changeMonth = (delta) => {
    const newDate = new Date(displayDate);
    newDate.setMonth(newDate.getMonth() + delta);
    setDisplayDate(newDate);
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-100 p-4">
      <div className="flex items-center justify-between mb-3">
        <button
          onClick={() => changeMonth(-1)}
          className="p-1 hover:bg-slate-100 rounded-xl transition"
        >
          <FiChevronLeft className="h-4 w-4 text-slate-500" />
        </button>
        <h3 className="text-sm font-semibold text-slate-800">
          {displayDate.toLocaleDateString("en-US", {
            month: "long",
            year: "numeric",
          })}
        </h3>
        <button
          onClick={() => changeMonth(1)}
          className="p-1 hover:bg-slate-100 rounded-xl transition"
        >
          <FiChevronRight className="h-4 w-4 text-slate-500" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-xs text-center text-slate-400 mb-2">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((cell, i) =>
          !cell ? (
            <div key={i} />
          ) : (
            <button
              key={i}
              onClick={() => onDateChange?.(new Date(year, month, cell.day))}
              className={`aspect-square flex items-center justify-center text-xs rounded-full relative transition-all duration-150 ${
                cell.isSelected
                  ? "bg-navy-700 text-white font-bold shadow-md"
                  : cell.isToday
                  ? "border-2 border-navy-500 text-navy-700"
                  : "hover:bg-slate-100 text-slate-700"
              }`}
            >
              {cell.day}
              {cell.events && (
                <span
                  className={`absolute bottom-0.5 w-1.5 h-1.5 rounded-full ${
                    cell.events.hasHigh ? "bg-rose-500" : "bg-navy-500"
                  }`}
                />
              )}
            </button>
          )
        )}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------
//  AgendaView (unchanged)
// ----------------------------------------------------------------------
function AgendaView({
  calendarData = [],
  leavesData = [],
  onEventClick,
  onEdit,
  onDelete,
}) {
  const allItems = useMemo(() => {
    const items = [];
    calendarData.forEach((e) => {
      const date = e.date || e.start_datetime?.split("T")[0];
      if (!date) return;
      items.push({ ...e, itemType: "event", sortDate: date });
    });
    leavesData
      .filter((l) => l.status === "approved")
      .forEach((l) => {
        const date = l.from_date?.split("T")[0];
        if (!date) return;
        items.push({ ...l, itemType: "leave", sortDate: date });
      });
    return items;
  }, [calendarData, leavesData]);

  const grouped = useMemo(() => {
    const today = new Date();
    const todayStr = todayIST();
    const tomorrow = new Date();
    const tomorrowStr = addDays(todayStr, 1);

    const overdue = [],
      todayItems = [],
      tomorrowItems = [],
      upcoming = [];
    allItems.forEach((item) => {
      if (!item.sortDate) return;
      if (item.sortDate < todayStr) overdue.push(item);
      else if (item.sortDate === todayStr) todayItems.push(item);
      else if (item.sortDate === tomorrowStr) tomorrowItems.push(item);
      else upcoming.push(item);
    });

    const sortFn = (a, b) => {
      if (a.priority === "high" && b.priority !== "high") return -1;
      if (b.priority === "high" && a.priority !== "high") return 1;
      return new Date(a.sortDate) - new Date(b.sortDate);
    };
    return {
      overdue: overdue.sort(sortFn),
      today: todayItems.sort(sortFn),
      tomorrow: tomorrowItems.sort(sortFn),
      upcoming: upcoming.sort(sortFn),
    };
  }, [allItems]);

  const eventTypeStyles = {
    deadline: { dot: "bg-orange-500", label: "Deadline" },
    start: { dot: "bg-emerald-600", label: "Start" },
    announcement: { dot: "bg-navy-500", label: "Announcement" },
    expiry: { dot: "bg-violet-500", label: "Expiry" },
    bills: { dot: "bg-sky-600", label: "Bills" },
    task: { dot: "bg-slate-500", label: "Task" },
    default: { dot: "bg-slate-400", label: "Event" },
  };

  const renderSection = (title, items, highlight) => {
    if (!items.length) return null;
    return (
      <div>
        <h3
          className={`text-sm font-semibold mb-3 ${
            highlight === "overdue"
              ? "text-rose-600"
              : highlight === "today"
              ? "text-navy-700"
              : "text-slate-700"
          }`}
        >
          {title}
        </h3>
        <div className="space-y-2">
          {items.map((item, idx) => {
            if (item.itemType === "leave") {
              return (
                <div
                  key={`leave-${item.id}-${idx}`}
                  className="flex items-center gap-2 p-2 rounded-xl bg-amber-50 border border-amber-200 text-sm"
                >
                  <FiUser className="h-4 w-4 text-amber-600 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <span className="font-medium text-slate-800">
                      <StaffName id={item.staff_id} name={item.staff_name} fallback="Staff" context={leaveContext(item)} />
                    </span>
                    <span className="text-xs text-slate-500 ml-1">
                      Leave: {new Date(item.from_date).toLocaleDateString()} –{" "}
                      {new Date(item.to_date).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              );
            }
            const style =
              eventTypeStyles[item.event_type] || eventTypeStyles.default;
            return (
              <div
                key={`ev-${item.id}-${idx}`}
                onClick={() => onEventClick(item)}
                className={`group flex items-center justify-between p-2.5 rounded-xl border bg-white hover:shadow-sm transition cursor-pointer ${
                  highlight === "overdue"
                    ? "border-rose-200 bg-rose-50"
                    : highlight === "today"
                    ? "border-navy-500/40 bg-slate-100"
                    : "border-slate-200"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className={`w-2 h-2 rounded-full ${style.dot}`} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800 truncate">
                      {item.title || style.label}
                      {item.priority === "high" && (
                        <span className="ml-2 text-[10px] text-rose-600 font-semibold">
                          HIGH
                        </span>
                      )}
                    </p>
                    {item.service_name && (
                      <p className="text-xs text-slate-400 truncate">
                        {item.service_name}
                      </p>
                    )}
                    {item.description && (
                      <p className="text-xs text-slate-400 truncate">
                        {item.description}
                      </p>
                    )}
                    {item.start_datetime && (
                      <p className="text-xs text-slate-500 flex items-center gap-1">
                        <FiClock className="h-3 w-3" />
                        {new Date(item.start_datetime).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition">
                  {canEditItem(item) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(item);
                      }}
                      className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-navy-700"
                    >
                      <FiEdit className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {canDeleteItem(item) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(item);
                      }}
                      className="p-1 rounded hover:bg-slate-100 text-slate-400 hover:text-rose-600"
                    >
                      <FiTrash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  if (
    !grouped.overdue.length &&
    !grouped.today.length &&
    !grouped.tomorrow.length &&
    !grouped.upcoming.length
  ) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-slate-400">
        <FiCalendar className="h-12 w-12 mb-4 text-slate-200" />
        <p className="text-sm">No upcoming events 🎉</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {renderSection("Overdue", grouped.overdue, "overdue")}
      {renderSection("Today", grouped.today, "today")}
      {renderSection("Tomorrow", grouped.tomorrow)}
      {renderSection("Upcoming", grouped.upcoming)}
    </div>
  );
}

// ----------------------------------------------------------------------
//  CalendarView (with hover callbacks)
// ----------------------------------------------------------------------
const eventColors = {
  deadline: { bg: "var(--cal-deadline-bg, #fde7cf)", border: "var(--cal-deadline-border, #ea8a3a)", text: "var(--cal-deadline-text, #7c3a0a)" },
  start: { bg: "var(--cal-start-bg, #d4eadb)", border: "var(--cal-start-border, #3f9a6a)", text: "var(--cal-start-text, #14532d)" },
  announcement: { bg: "var(--cal-announcement-bg, #dbe5f2)", border: "var(--cal-announcement-border, #3b5d8f)", text: "var(--cal-announcement-text, #162c4a)" },
  expiry: { bg: "var(--cal-expiry-bg, #e8e4f6)", border: "var(--cal-expiry-border, #8b7ac7)", text: "var(--cal-expiry-text, #3b2f6b)" },
  bills: { bg: "var(--cal-bills-bg, #dceffa)", border: "var(--cal-bills-border, #0284c7)", text: "var(--cal-bills-text, #0c4a6e)" },
  task: { bg: "var(--cal-task-bg, #e2e8f0)", border: "var(--cal-task-border, #64748b)", text: "var(--cal-task-text, #0f172a)" },
  holiday: { bg: "var(--cal-holiday-bg, #fef0e0)", border: "var(--cal-holiday-border, #f2a766)", text: "var(--cal-holiday-text, #7c3a0a)" },
  working: { bg: "var(--cal-working-bg, #e3f2e8)", border: "var(--cal-working-border, #7fbf9a)", text: "var(--cal-working-text, #14532d)" },
  weekend: { bg: "var(--cal-weekend-bg, #f3f4f6)", border: "var(--cal-weekend-border, #d1d5db)", text: "var(--cal-weekend-text, #374151)" },
  default: { bg: "var(--cal-default-bg, #e5e7eb)", border: "var(--cal-default-border, #9ca3af)", text: "var(--cal-default-text, #374151)" },
};

function getEventStyle(event) {
  // Fallback to event.type if event_type is missing
  const key = event.event_type || event.type; 
  return eventColors[key] || eventColors.default;
}

function CalendarView({
  events,
  viewMode,
  onEventClick,
  onDateClick,
  onEventHover,
  onEventLeave,
}) {
  const mappedEvents = useMemo(() => {
    return events
      .sort((a, b) => {
        if (a.priority === "high" && b.priority !== "high") return -1;
        if (b.priority === "high" && a.priority !== "high") return 1;
        const aDate = new Date(a.start_datetime || a.date || 0);
        const bDate = new Date(b.start_datetime || b.date || 0);
        return aDate - bDate;
      })
      .map((ev) => {
        const colors = getEventStyle(ev);
        return {
          id: ev.id.toString(),
          // Fallback chain: title -> description -> type
          title: ev.title || ev.description || ev.type, 
          start: ev.start_datetime || ev.date,
          end: ev.end_datetime,
          allDay: !ev.start_datetime,
          backgroundColor: colors.bg,
          borderColor: colors.border,
          textColor: colors.text,
          extendedProps: ev,
        };
      });
  }, [events]);

  const handleDateClick = (arg) => {
    onDateClick?.({ date: arg.dateStr, isNew: true });
  };

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-6 fc-navy">
      <div className="flex flex-wrap gap-3 mb-3 text-xs">
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 bg-orange-500 rounded-full" /> Deadline
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 bg-emerald-600 rounded-full" /> Start
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 bg-violet-500 rounded-full" /> Expiry
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 bg-sky-600 rounded-full" /> Bills
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 bg-navy-500 rounded-full" /> Announcement
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2 h-2 bg-slate-500 rounded-full" /> Task
        </span>
      </div>
      <style>{`.fc-navy .fc .fc-button-primary{background:var(--color-navy-700);border-color:var(--color-navy-700);border-radius:.75rem;text-transform:capitalize;font-size:.8125rem}
.fc-navy .fc .fc-button-primary:hover{background:#162c4a;border-color:#162c4a}
.fc-navy .fc .fc-button-primary:disabled{background:var(--color-navy-700);border-color:var(--color-navy-700);opacity:.45}
.fc-navy .fc .fc-button-primary:not(:disabled):active,.fc-navy .fc .fc-button-primary:not(:disabled).fc-button-active{background:#162c4a;border-color:#162c4a}
.fc-navy .fc .fc-button:focus{box-shadow:0 0 0 3px rgba(59,93,143,.35)}
.fc-navy .fc .fc-toolbar-title{font-size:1.125rem;font-weight:700;color:#0f172a}
.fc-navy .fc-theme-standard td,.fc-navy .fc-theme-standard th,.fc-navy .fc-theme-standard .fc-scrollgrid{border-color:#e2e8f0}
.fc-navy .fc .fc-col-header-cell-cushion,.fc-navy .fc .fc-daygrid-day-number{color:#334155;text-decoration:none}
.fc-navy .fc .fc-day-today{background:#eef2f7 !important}
.fc-navy .fc .fc-timegrid-now-indicator-line{border-color:var(--color-navy-700)}`}</style>
      <FullCalendar
        key={viewMode}
        plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
        initialView={
          viewMode === "week" ? "timeGridWeek" : "dayGridMonth"
        }
        initialDate={new Date()}
        events={mappedEvents}
        eventClick={(info) =>
          onEventClick({
            ...info.event.extendedProps,
            start: info.event.start,
            end: info.event.end,
          })
        }
        eventMouseEnter={(info) => {
          if (onEventHover) {
            onEventHover(info.event.extendedProps, info.jsEvent);
          }
        }}
        eventMouseLeave={() => {
          if (onEventLeave) onEventLeave();
        }}
        dateClick={handleDateClick}
        headerToolbar={{ left: "prev,next today", center: "title", right: "" }}
        height="auto"
        dayMaxEvents={true}
        stickyHeaderDates={false}
        eventTimeFormat={{
          hour: "2-digit",
          minute: "2-digit",
          meridiem: "short",
        }}
        slotLabelFormat={{
          hour: "2-digit",
          minute: "2-digit",
          meridiem: "short",
        }}
        eventDisplay="block"
        nowIndicator={true}
        dayCellClassNames={(arg) => (arg.isToday ? ["bg-slate-100"] : [])}
        eventContent={(arg) => {
          const { event_type, type, priority } = arg.event.extendedProps;
          const displayType = event_type || type; // Fallback to type
          
          return (
            <div className="min-w-0 overflow-hidden px-1 py-0.5 text-xs font-medium leading-tight">
              <div className={displayType === "bills" ? "whitespace-normal" : "truncate capitalize"}>{arg.event.title}</div>
              {displayType && (
                <div className="text-[10px] opacity-70 capitalize truncate">
                  {displayType}
                  {priority && priority !== "medium" && ` · ${priority}`}
                </div>
              )}
            </div>
          );
        }}
        eventDidMount={(info) => {
          info.el.title = "";
        }}
      />
    </div>
  );
}

// ----------------------------------------------------------------------
//  EventModal (Staff Name Fix)
// ----------------------------------------------------------------------
// Only events that point at an actual service entry can open tracking.
// Plain tasks, or tasks that only name a service category, can't.
const canOpenServiceTracking = (event) => {
  if (!event) return false;
  const id = String(event.id || "");
  return Boolean(
    event.tracking_id ||
    event.related_service_entry_id ||
    event.service_entry_id ||
    id.startsWith("expiry-") ||
    id.startsWith("delivery-")
  );
};

function EventModal({ event, onClose, onDelete, onUpdate, onEdit, onViewService, onOpenBills }) {
  if (!event) return null;

  const eventTypeLabel = {
    deadline: "Deadline",
    start: "Start",
    expiry: "Expiry",
    bills: "Bills & Renewals",
    announcement: "Announcement",
    holiday: "Holiday",
    working: "Working Day",
    weekend: "Weekend"
  }[event.event_type || event.type] || (event.type || "Event");

  const colorSets = {
    deadline: "border-orange-200 bg-orange-50",
    start: "border-emerald-200 bg-emerald-50",
    expiry: "border-violet-200 bg-violet-50",
    bills: "border-sky-200 bg-sky-50",
    announcement: "border-slate-200 bg-slate-100",
    task: "border-slate-300 bg-slate-100",
    holiday: "border-orange-200 bg-orange-50",
    working: "border-emerald-200 bg-emerald-50",
    weekend: "border-slate-200 bg-slate-50",
    default: "border-slate-200 bg-slate-50",
  };
  const borderColor = colorSets[event.event_type] || colorSets[event.type] || colorSets.default;

  const priorityColor = {
    high: "bg-rose-100 text-rose-700",
    medium: "bg-amber-100 text-amber-700",
    low: "bg-emerald-100 text-emerald-700",
  };

  // 🔥 FIX 1 – helper for formatted date
  const formatDate = (rawDate) => {
    if (!rawDate) return "";
    return new Date(rawDate).toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          onClick={(e) => e.stopPropagation()}
          className={`relative bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 border ${borderColor}`}
        >
          <button
            onClick={onClose}
            className="absolute top-3 right-3 p-1.5 rounded-full hover:bg-black/5"
          >
            <FiX className="h-5 w-5 text-slate-400" />
          </button>
          <h2 className={`text-xl font-semibold text-slate-900 pr-8 mb-2 ${isBillsItem(event) ? "" : "capitalize"}`}>
            {event.title || event.description || event.type}
          </h2>
          {event.status === "completed" && (
            <span className="text-xs text-emerald-700 bg-emerald-100 px-2 py-1 rounded-full">
              Completed
            </span>
          )}
          {event.description && (
            <p className="text-slate-600 text-sm mt-3">{event.description}</p>
          )}
          <div className="space-y-3 text-sm mt-4">
            <div className="flex items-center gap-2 text-slate-700">
              <FiCalendar className="h-4 w-4 text-slate-400" />
              <span>
                {event.start_datetime
                  ? new Date(event.start_datetime).toLocaleDateString()
                  : formatDate(event.date)}   {/* 🔥 formatted */}
              </span>
            </div>
            {event.start_datetime && (
              <div className="flex items-center gap-2 text-slate-700">
                <FiClock className="h-4 w-4 text-slate-400" />
                <span>
                  {new Date(event.start_datetime).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {event.end_datetime &&
                    ` - ${new Date(event.end_datetime).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`}
                </span>
              </div>
            )}
            <div className="flex items-center gap-2 text-slate-700">
              <FiFlag className="h-4 w-4 text-slate-400" />
              <span>{eventTypeLabel}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-500">Priority:</span>
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                  priorityColor[event.priority] ||
                  "bg-slate-100 text-slate-600"
                }`}
              >
                {event.priority}
              </span>
            </div>
            {event.visibility && (
              <div className="flex items-center gap-2 text-slate-700">
                <FiEye className="h-4 w-4 text-slate-400" />
                <span className="capitalize">{event.visibility}</span>
              </div>
            )}
            {event.service_name && (
              <div className="flex items-center justify-between text-slate-700 bg-slate-50 p-2 rounded-xl border border-slate-100 mt-2">
                <div className="flex flex-col">
                  <span className="text-slate-500 text-xs">Linked Service:</span>
                  <span className="font-medium">{event.service_name}</span>
                </div>
                
                {/* 🔥 The new View Service shortcut button */}
                {onViewService && canOpenServiceTracking(event) && (
                  <button
                    onClick={() => {
                      onViewService(event);
                      onClose();
                    }}
                    className="flex items-center gap-1 text-xs bg-slate-200 text-navy-700 px-3 py-1.5 rounded-md hover:bg-slate-300 transition font-semibold"
                  >
                    View Details <FiExternalLink />
                  </button>
                )}
              </div>
            )}
            {event.assigned_staff_name && (
              <div className="flex items-center gap-2 text-slate-700">
                <FiUser className="h-4 w-4 text-slate-400" />
                <span><StaffName id={event.assigned_staff_id} name={event.assigned_staff_name} context={calendarItemContext(event)} /></span>
              </div>
            )}
          </div>
          {/* Send this event (or task) as a card to any staff member's chat */}
          {isBillsItem(event) && onOpenBills && (
            <button type="button" onClick={onOpenBills} className="mt-5 w-full rounded-xl bg-navy-700 py-2 text-sm font-semibold text-white hover:bg-navy-800">
              Open Bills &amp; Renewals
            </button>
          )}
          {!isBillsItem(event) && <ShareInChat context={calendarItemContext(event)} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-2 text-sm text-slate-700 hover:bg-slate-50" />}
          <div className={isBillsItem(event) ? "hidden" : "flex gap-2 mt-4 pt-4 border-t"}>
            {onEdit && canEditItem(event) && (
              <button
                onClick={() => {
                  onEdit(event);
                  onClose();
                }}
                className="flex-1 bg-navy-700 text-white py-2 rounded-xl text-sm"
              >
                <FiEdit className="inline mr-1" /> Edit
              </button>
            )}
            
            {/* 🔥 FIX: Check event_type and pass the FULL 'event' object to onUpdate */}
            {event.status !== "completed" && !isBillsItem(event) && (
              <button
                onClick={() => {
                  onUpdate(event, { status: "completed" }); // <-- Removed .id here
                  onClose();
                }}
                className="flex-1 bg-emerald-600 text-white py-2 rounded-xl text-sm"
              >
                Complete
              </button>
            )}
            
            {canDeleteItem(event) && (
              <button
                onClick={() => {
                  onDelete(event); // whole item, so tasks and events go to the right place
                  onClose();
                }}
                className="flex-1 bg-white border border-rose-200 text-rose-600 py-2 rounded-xl text-sm"
              >
                Delete
              </button>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// ----------------------------------------------------------------------
//  CreateEventModal (unchanged)
// ----------------------------------------------------------------------
function CreateEventModal({
  onSave,
  onClose,
  initialData,
  services = [],
  staffList = [],
  userRole = "admin",
}) {
  
  // 🔥 Helper 1: Get today's date in local time
  const getLocalIsoDate = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  // 🔥 Helper 2: Convert backend UTC string to local "YYYY-MM-DDTHH:mm" format
  const formatLocalDatetime = (dateString, fallbackDate, defaultTime) => {
    if (!dateString) return `${fallbackDate}T${defaultTime}`;
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return `${fallbackDate}T${defaultTime}`;
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };

  const [form, setForm] = useState(() => {
    const todayStr = getLocalIsoDate();
    const baseDate = initialData?.date ? String(initialData.date).split("T")[0] : todayStr;

    if (initialData && initialData.id) {
      // Editing existing event: Format securely so inputs don't crash
      return {
        ...initialData,
        date: baseDate,
        start_datetime: formatLocalDatetime(initialData.start_datetime, baseDate, "09:00"),
        end_datetime: formatLocalDatetime(initialData.end_datetime, baseDate, "17:00"),
        allDay: !initialData.start_datetime,
      };
    }

    // Creating new event
    return {
      title: "",
      description: "",
      date: baseDate,
      start_datetime: `${baseDate}T09:00`,
      end_datetime: `${baseDate}T17:00`,
      type: "task",
      event_type: "deadline",
      priority: "medium",
      visibility: "centre",
      related_service_id: null,
      assigned_to: null,
      allDay: false,
      ...initialData, // Preserves prepopulated dates from clicking calendar cells
    };
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.title.trim()) return;

    const payload = {
      ...form,
      start_datetime: form.allDay ? null : form.start_datetime,
      end_datetime: form.allDay ? null : form.end_datetime,
      assigned_to: form.assigned_to || null,
      related_service_id: form.related_service_id || null,
    };

    if (!form.allDay && payload.start_datetime && payload.end_datetime) {
      if (new Date(payload.end_datetime) < new Date(payload.start_datetime)) {
        toast.error("End time cannot be before start time");
        return;
      }
    }

    onSave(payload);
    onClose();
  };

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 backdrop-blur-sm"
        onClick={onClose}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
      >
        <motion.div
          onClick={(e) => e.stopPropagation()}
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ duration: 0.2 }}
          className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
        >
          {/* Header */}
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {initialData ? "Edit Event" : "Create New Event"}
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                {initialData
                  ? "Update the details of your event."
                  : "Fill in the details to schedule a new event."}
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-100 rounded-full transition text-slate-400 hover:text-slate-600"
            >
              <FiX className="h-5 w-5" />
            </button>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="p-6 space-y-6">
            {/* Event Title */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Event Title *
              </label>
              <input
                type="text"
                className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                placeholder="Enter event title"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                required
              />
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Description
              </label>
              <textarea
                rows={3}
                className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm resize-none"
                placeholder="Add a short description..."
                value={form.description}
                onChange={(e) =>
                  setForm({ ...form, description: e.target.value })
                }
              />
            </div>

            {/* Date */}
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Date *
              </label>
              <input
                type="date"
                className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                value={form.date}
                onChange={(e) => setForm({ ...form, date: e.target.value })}
              />
            </div>

            {/* All‑Day Toggle */}
            <div className="flex items-center gap-3">
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  className="sr-only peer"
                  checked={form.allDay}
                  onChange={(e) =>
                    setForm({ ...form, allDay: e.target.checked })
                  }
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:ring-2 peer-focus:ring-navy-500/30 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-navy-700"></div>
              </label>
              <span className="text-sm font-medium text-slate-700">
                All day event
              </span>
            </div>

            {/* Time fields – only if NOT allDay */}
            {!form.allDay && (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Start Time
                  </label>
                  <input
                    type="time"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                    value={form.start_datetime?.split("T")[1] || "09:00"}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        start_datetime: `${form.date}T${e.target.value}`,
                      })
                    }
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    End Time
                  </label>
                  <input
                    type="time"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                    value={form.end_datetime?.split("T")[1] || "17:00"}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        end_datetime: `${form.date}T${e.target.value}`,
                      })
                    }
                  />
                </div>
              </div>
            )}

            {/* Type & Priority Row */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Type
                </label>
                <select
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value })}
                >
                  <option value="application">Application</option>
                  <option value="task">Task</option>
                  <option value="service">Service</option>
                  <option value="holiday">Holiday</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Event Sub‑type
                </label>
                <select
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                  value={form.event_type}
                  onChange={(e) =>
                    setForm({ ...form, event_type: e.target.value })
                  }
                >
                  <option value="start">Start</option>
                  <option value="deadline">Deadline</option>
                  <option value="expiry">Expiry</option>
                  <option value="announcement">Announcement</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Priority
                </label>
                <select
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                  value={form.priority}
                  onChange={(e) =>
                    setForm({ ...form, priority: e.target.value })
                  }
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </div>
            </div>

            {/* Service & Staff Linking */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Link to Service
                </label>
                <select
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                  value={form.related_service_id || ""}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      related_service_id: e.target.value || null,
                    })
                  }
                >
                  <option value="">None</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Assigned Staff
                </label>
                <select
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                  value={form.assigned_to || ""}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      assigned_to: e.target.value || null,
                    })
                  }
                >
                  <option value="">Unassigned</option>
                  {staffList.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Visibility – available for both admin & superadmin */}
            {(userRole === "admin" || userRole === "superadmin") && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Visibility
                </label>
                <select
                  className="w-full px-4 py-2.5 border border-slate-300 rounded-xl focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500 transition text-sm"
                  value={form.visibility}
                  onChange={(e) =>
                    setForm({ ...form, visibility: e.target.value })
                  }
                >
                  <option value="centre">Centre</option>
                  <option value="global">Global</option>
                </select>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 bg-white border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-50 transition text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 bg-navy-700 text-white rounded-xl hover:bg-navy-800 transition text-sm font-medium shadow-sm"
              >
                {initialData ? "Update Event" : "Create Event"}
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}

// ----------------------------------------------------------------------
//  CalendarToolbar (unchanged, except minor visibility default)
// ----------------------------------------------------------------------
function CalendarToolbar({
  viewMode,
  setViewMode,
  filters,
  setFilters,
  onAddEvent,
  userRole = "admin",
  services = [],
}) {
  const viewOptions = [
    { key: "month", label: "Month", icon: <FiGrid className="h-4 w-4" /> },
    { key: "week", label: "Week", icon: <FiCalendar className="h-4 w-4" /> },
    {
      key: "agenda",
      label: "Agenda",
      icon: <FiList className="h-4 w-4" />,
    },
  ];

  const typeFilters = [
    { key: "application", label: "Applications" },
    { key: "task", label: "Tasks" },
    { key: "service", label: "Services" },
    { key: "holiday", label: "Holidays" },
  ];

  const handleTypeToggle = (type) => {
    setFilters((prev) => ({
      ...prev,
      type: prev.type === type ? null : type,
    }));
  };
  const handleMyEventsToggle = () => {
    setFilters((prev) => ({ ...prev, myEvents: !prev.myEvents }));
  };
  const handleClearFilters = () => {
    setFilters({
      type: null,
      priority: "",
      event_type: "",
      visibility: "", 
      service_id: "",
      myEvents: false,
    });
  };

  return (
    <motion.div
      initial={{ y: -10, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      className="relative bg-white/90 backdrop-blur-sm border-b border-slate-200 px-4 py-2.5"
    >
      <div className="flex items-center justify-between flex-wrap gap-2 mb-2">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex space-x-1 bg-slate-100 rounded-xl p-1" role="group">
            {viewOptions.map((opt) => (
              <button
                key={opt.key}
                onClick={() => setViewMode(opt.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  viewMode === opt.key
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-white/60"
                }`}
              >
                {opt.icon}
                {opt.label}
              </button>
            ))}
          </div>
          <button
            onClick={handleClearFilters}
            className="flex items-center gap-1 px-2 py-1 text-xs text-slate-500 hover:text-slate-800 transition"
          >
            <FiX className="h-3 w-3" /> Clear
          </button>
        </div>
        <button
          onClick={onAddEvent}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-navy-700 text-white text-xs font-medium rounded-xl hover:bg-navy-800 active:bg-navy-800 shadow-sm transition-all"
        >
          <FiPlus className="h-3.5 w-3.5" />
          <span>Add Event</span>
        </button>
      </div>
      <div className="flex items-center flex-wrap gap-2 text-xs">
        <div className="flex items-center gap-1">
          {typeFilters.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => handleTypeToggle(key)}
              className={`px-3 py-1 rounded-full border font-medium capitalize transition-colors ${
                filters.type === key
                  ? key === "application"
                    ? "bg-slate-200 text-navy-700 border-navy-500"
                    : key === "task"
                    ? "bg-slate-100 text-navy-700 border-slate-300"
                    : key === "service"
                    ? "bg-white text-navy-800 border-navy-500"
                    : "bg-rose-100 text-rose-700 border-rose-300"
                  : "bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          className="border border-slate-200 rounded-md px-2 py-1.5 bg-white text-slate-600 shadow-sm"
          value={filters.priority || ""}
          onChange={(e) =>
            setFilters({ ...filters, priority: e.target.value })
          }
        >
          <option value="">All Priorities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select
          className="border border-slate-200 rounded-md px-2 py-1.5 bg-white text-slate-600 shadow-sm"
          value={filters.event_type || ""}
          onChange={(e) =>
            setFilters({ ...filters, event_type: e.target.value })
          }
        >
          <option value="">All Event Types</option>
          <option value="start">Start</option>
          <option value="deadline">Deadline</option>
          <option value="expiry">Expiry</option>
          <option value="bills">Bills</option>
          <option value="announcement">Announcement</option>
        </select>
        {services.length > 0 && (
          <select
            className="border border-slate-200 rounded-md px-2 py-1.5 bg-white text-slate-600 shadow-sm"
            value={filters.service_id || ""}
            onChange={(e) =>
              setFilters({ ...filters, service_id: e.target.value })
            }
          >
            <option value="">All Services</option>
            {services.map((svc) => (
              <option key={svc.id} value={svc.id.toString()}>
                {svc.name}
              </option>
            ))}
          </select>
        )}
        {/* Visibility filter – available for both admin & superadmin */}
        {(userRole === "admin" || userRole === "superadmin") && (
          <select
            className="border border-slate-200 rounded-md px-2 py-1.5 bg-white text-slate-600 shadow-sm"
            value={filters.visibility ?? ""}
            onChange={(e) =>
              setFilters({ ...filters, visibility: e.target.value })
            }
          >
            <option value="">All Visibility</option>
            <option value="centre">Centre</option>
            <option value="global">Global</option>
          </select>
        )}
        <button
          onClick={handleMyEventsToggle}
          className={`flex items-center gap-1 px-3 py-1 rounded-full border text-xs font-medium transition-colors ${
            filters.myEvents
              ? "bg-slate-200 text-navy-700 border-navy-500"
              : "bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200"
          }`}
        >
          <FiUser className="h-3 w-3" /> My Events
        </button>
      </div>
    </motion.div>
  );
}

// ----------------------------------------------------------------------
//  Centre Switcher (unchanged)
// ----------------------------------------------------------------------
function CentreSwitcher({ centres, activeCentreId, onChange }) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef(null);

  const selected = centres.find((c) => c.id === activeCentreId);

  const filtered = centres.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      (c.location && c.location.toLowerCase().includes(search.toLowerCase()))
  );

  useEffect(() => {
    const handler = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 bg-white/80 backdrop-blur-sm border border-slate-200 rounded-xl px-4 py-2 text-sm font-medium text-slate-700 hover:bg-white hover:shadow-sm transition-all w-full md:w-auto justify-between min-w-[220px]"
      >
        <div className="flex items-center gap-2 truncate">
          <FiMapPin className="h-4 w-4 text-navy-500 shrink-0" />
          <span className="truncate">
            {selected ? selected.name : "Select centre"}
          </span>
        </div>
        <FiChevronDown
          className={`h-4 w-4 text-slate-400 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
            className="absolute top-full mt-2 w-full md:w-80 bg-white rounded-xl shadow-xl border border-slate-100 z-50 overflow-hidden"
          >
            <div className="p-3 border-b border-slate-100">
              <div className="relative">
                <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search centres..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-navy-500/30"
                />
              </div>
            </div>
            <div className="max-h-60 overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-4">
                  No centres found
                </p>
              ) : (
                filtered.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => {
                      onChange(c.id);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-sm transition-all flex items-center gap-3 ${
                      activeCentreId === c.id
                        ? "bg-slate-100 text-navy-700 font-medium"
                        : "hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    <FiMapPin
                      className={`h-4 w-4 ${
                        activeCentreId === c.id
                          ? "text-navy-500"
                          : "text-slate-400"
                      }`}
                    />
                    <div>
                      <p className="font-medium truncate">{c.name}</p>
                      {c.location && (
                        <p className="text-xs text-slate-500 truncate">
                          {c.location}
                        </p>
                      )}
                    </div>
                    {activeCentreId === c.id && (
                      <span className="ml-auto h-2 w-2 rounded-full bg-navy-700" />
                    )}
                  </button>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ----------------------------------------------------------------------
//  JWT helpers (inline)
// ----------------------------------------------------------------------
function getTokenClaims() {
  const token = localStorage.getItem("token");
  if (!token) return null;
  try {
    const payload = token.split(".")[1];
    const decoded = JSON.parse(atob(payload));
    return {
      id: decoded.id,
      role: decoded.role,
      centreId: decoded.centre_id,
      name: decoded.name,
    };
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------
//  Main CalendarPage
// ----------------------------------------------------------------------
export default function CalendarPage() {
  // ---------- Auth ----------
  const navigate = useNavigate();
  const claims = getTokenClaims();
  const userRole = claims?.role || "staff";
  const userId = claims?.id;
  const userCentreId = claims?.centreId;

  // ---------- Centres ----------
  const [centres, setCentres] = useState([]);
  
  // FIX 1: Initialize synchronously with the token's centreId to prevent a 'null' fetch
  const [activeCentreId, setActiveCentreId] = useState(userCentreId || null);

  useEffect(() => {
    if (userRole === "superadmin") {
      fetch(`${import.meta.env.VITE_API_URL}/api/wallet/centres`, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      })
        .then((res) => res.json())
        .then((data) => {
          setCentres(data);
          // Only fallback to data[0].id if the superadmin has no assigned centre
          if (data.length > 0 && !activeCentreId) {
            setActiveCentreId(data[0].id);
          }
        })
        .catch(() => setCentres([]));
    }
    
  }, [userRole]); 
  // ---------- Services & Staff ----------
  const [services, setServices] = useState([]);
  const [staff, setStaff] = useState([]);

  useEffect(() => {
    if (!activeCentreId) return;
    const token = localStorage.getItem("token");
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };

    fetch(
      `${import.meta.env.VITE_API_URL}/api/servicemanagement/services`,
      { headers }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (Array.isArray(data)) {
          setServices(data.map((s) => ({ id: s.id, name: s.name })));
        } else {
          setServices([]);
        }
      })
      .catch(() => setServices([]));

    fetch(
      `${import.meta.env.VITE_API_URL}/api/servicemanagement/staff?centre_id=${activeCentreId}`,
      { headers }
    )
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (Array.isArray(data)) {
          setStaff(data.map((s) => ({ id: s.id, name: s.name })));
        } else {
          setStaff([]);
        }
      })
      .catch(() => setStaff([]));
  }, [activeCentreId]);

  const servicesList = services;
  const leavesData = [];

  // ---------- Hook ----------
  const [hookFilters, setHookFilters] = useState({
    centreId: userCentreId || null,
  });
  useEffect(() => {
    setHookFilters((prev) => ({ ...prev, centreId: activeCentreId }));
  }, [activeCentreId]);

  const {
    events = [],
    loading,
    error,
    addEvent: hookCreateEvent,
    editEvent: hookUpdateEvent,
    removeEvent: hookDeleteEvent,
  } = useEvents(hookFilters);

  // ---------- UI state ----------
  const [filters, setFilters] = useState({
    // 🔥 FIX: Default to "application" for upper management to prevent rendering overload
    type: (userRole === "admin" || userRole === "superadmin") ? "application" : "",
    priority: "",
    event_type: "",
    visibility: "",
    service_id: "",
    myEvents: false,
  });
  const [viewMode, setViewMode] = useState("month");
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editEvent, setEditEvent] = useState(null);
  const [currentDate, setCurrentDate] = useState(new Date());

  // ---------- Tooltip State ----------
  const [hoveredEvent, setHoveredEvent] = useState(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });

  const handleEventHover = useCallback((event, jsEvent) => {
    setHoveredEvent(event);
    setTooltipPos({ x: jsEvent.clientX, y: jsEvent.clientY });
  }, []);

  const handleEventLeave = useCallback(() => {
    setHoveredEvent(null);
  }, []);

  // Toast on fetch error
  useEffect(() => {
    if (error) {
      toast.error("Failed to load calendar events");
    }
  }, [error]);

  // ---------- Filtered events ----------
  const filteredEvents = useMemo(() => {
    if (!Array.isArray(events)) return [];
    return events.filter((e) => {
      
      // Normalize visibility to catch exact matches
      const isGlobal = e.visibility === "global" || e.visibility === "Global";

      // 🔥 FIX 1: Race Condition Guard (Bypassed by Global Events)
      if (
        activeCentreId && 
        e.centre_id && 
        String(e.centre_id) !== String(activeCentreId) &&
        !isGlobal
      ) {
        return false;
      }

      // 🔥 FIX 2: Allow Global events to bypass the default "Application" UI filter
      // bills are one line a day, so they show with the default filter too
      if (filters.type && e.type !== filters.type && !isGlobal && !(isBillsItem(e) && filters.type === "application")) return false;
      if (filters.priority && e.priority !== filters.priority) return false;
      if (filters.event_type && e.event_type !== filters.event_type && !isGlobal) return false;
      if (filters.visibility && e.visibility !== filters.visibility) return false;
      if (
        filters.service_id &&
        e.related_service_id?.toString() !== filters.service_id
      )
        return false;
      if (filters.myEvents) {
        const isMine =
          e.created_by === userId || e.assigned_to === userId;
        if (!isMine) return false;
      }
      return true;
    });
  }, [events, filters, userId, activeCentreId]);

  // ---------- CRUD handlers (with toasts) ----------
  const handleAddEvent = useCallback(
    async (data) => {
      try {
        await hookCreateEvent(data);
        toast.success("Event created successfully");
        setShowCreateModal(false);
        setEditEvent(null);
      } catch (err) {
        toast.error(err?.message || "Failed to create event");
      }
    },
    [hookCreateEvent]
  );

  const handleEditEvent = useCallback(
    async (data) => {
      try {
        await hookUpdateEvent(data.id, data);
        toast.success("Event updated successfully");
        setShowCreateModal(false);
        setEditEvent(null);
      } catch (err) {
        toast.error(err?.message || "Failed to update event");
      }
    },
    [hookUpdateEvent]
  );

  // Tasks live in the tasks table: delete them through the Tasks route
  // (removes the calendar entry too). Only real calendar events go to /api/events.
  const handleDeleteEvent = useCallback(
    async (item) => {
      const ev = item && typeof item === "object" ? item : { id: item };
      try {
        if (isTaskItem(ev)) {
          if (!window.confirm(`Delete the task "${ev.title || "Untitled"}"?`)) return;
          const res = await fetch(`${import.meta.env.VITE_API_URL}/api/tasks/${ev.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.error || "Failed to delete task");
          }
          toast.success("Task deleted");
          setHookFilters((prev) => ({ ...prev, _refresh: Date.now() }));
        } else if (isCalendarRow(ev)) {
          await hookDeleteEvent(ev.id);
          toast.success("Event deleted");
        } else {
          toast.info("This comes from a service or announcement and can't be deleted here.");
          return;
        }
        setSelectedEvent(null);
      } catch (err) {
        toast.error(err?.message || "Failed to delete");
      }
    },
    [hookDeleteEvent]
  );

  const openCreateModal = () => {
    setEditEvent(null);
    setShowCreateModal(true);
  };
  const openEditModal = (event) => {
    setEditEvent(event);
    setShowCreateModal(true);
  };

  const handleMiniCalendarDateChange = (date) => setCurrentDate(date);

  const handleCalendarEventClick = (event) => {
    if (event.isNew) {
      setEditEvent({ date: event.date });
      setShowCreateModal(true);
    } else {
      setSelectedEvent(event);
    }
  };


  // 🔥 Open the tracking page for any event linked to a service.
  // Uses the tracking id when the event has one; otherwise asks the
  // backend to resolve it from the task or the service entry.
  const openServiceTracking = async (event) => {
    const eventIdStr = String(event.id || "");
    const isTask = event.type === "task" || event.event_type === "task";

    let trackingId =
      event.tracking_id ||
      (eventIdStr.startsWith("delivery-") ? eventIdStr.replace("delivery-", "") : null);

    if (!trackingId) {
      const entryId =
        event.related_service_entry_id ||
        event.service_entry_id ||
        (eventIdStr.startsWith("expiry-") ? eventIdStr.replace("expiry-", "") : null);
      const taskId = event.related_task_id || event.task_id || (isTask ? event.id : null);

      const query = entryId ? `entry_id=${entryId}` : taskId ? `task_id=${taskId}` : null;

      if (query) {
        try {
          const res = await fetch(`${import.meta.env.VITE_API_URL}/api/tasks/service-link?${query}`, {
            headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
          });
          if (res.ok) {
            const data = await res.json();
            trackingId = data.tracking_id;
            if (!trackingId && data.service_entry_id) {
              toast.info("This service has no tracking record yet.");
              return;
            }
          }
        } catch (err) {
          console.error("Could not resolve service tracking:", err);
        }
      }
    }

    if (trackingId) {
      navigate(`/dashboard/staff/track_service/${trackingId}`);
    } else {
      toast.error("Cannot open: this item is not linked to a tracked service.");
    }
  };

  // 🔥 Smart handler to complete different types of events directly from the calendar
  const handleCompleteAction = async (eventObj, updateData) => {
    try {
      // Convert ID to string safely so we can check it
      const eventIdStr = String(eventObj.id || "");

      // 1. HANDLE EXPIRIES
      if (eventIdStr.startsWith("expiry-")) {
        const entryId = eventIdStr.replace("expiry-", "");
        const res = await fetch(`${import.meta.env.VITE_API_URL}/api/servicemanagement/entry/${entryId}/dismiss-expiry`, {
          method: "PUT",
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        });
        if (!res.ok) throw new Error("Failed to dismiss expiry");
        toast.success("Expiry marked as completed!");
        setHookFilters((prev) => ({ ...prev, _refresh: Date.now() })); 
        return; // Stop execution here
      } 
      
      // 2. HANDLE DELIVERIES
      else if (eventIdStr.startsWith("delivery-")) {
        const trackingId = eventIdStr.replace("delivery-", "");
        const res = await fetch(`${import.meta.env.VITE_API_URL}/api/servicetracking/entries/${trackingId}/update-status`, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${localStorage.getItem("token")}`,
          },
          body: JSON.stringify({ status: "completed" }),
        });
        
        if (!res.ok) throw new Error("Failed to update delivery status");
        toast.success("Delivery marked as completed!");
        setHookFilters((prev) => ({ ...prev, _refresh: Date.now() })); 
        
      } 
      // 3. HANDLE TASKS
      else if (eventObj.type === "task" || eventObj.event_type === "task") {
        try {
          const taskId = eventObj.related_task_id || eventObj.task_id || eventObj.id;
          const res = await fetch(`${import.meta.env.VITE_API_URL}/api/tasks/${taskId}/status`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${localStorage.getItem("token")}`,
            },
            body: JSON.stringify({ status: "completed" }),
          });
          if (!res.ok) throw new Error();
          toast.success("Task completed!");
          setHookFilters((prev) => ({ ...prev, _refresh: Date.now() }));
        } catch {
           await hookUpdateEvent(eventObj.id, updateData);
        }
      } 
      // 4. NORMAL CALENDAR EVENTS
      else {
        await hookUpdateEvent(eventObj.id, updateData);
        toast.success("Event completed!");
      }
    } catch (err) {
      toast.error(err.message || "Failed to complete event");
    }
  };

  // ---------- Render ----------
  const isLoading = loading;
  const hasEvents = filteredEvents.length > 0;

  return (
    <div className="h-screen flex flex-col bg-slate-50">
      {/* Top Bar with Centre Switcher */}
      <div className="bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-bold text-slate-800 tracking-tight">
            📅 Calendar
          </h1>
          {userRole === "superadmin" && centres.length > 0 && (
            <CentreSwitcher
              centres={centres}
              activeCentreId={activeCentreId}
              onChange={setActiveCentreId}
            />
          )}
          {userRole !== "superadmin" && activeCentreId && (
            <div className="flex items-center gap-2 text-sm text-slate-500 ml-4">
              <FiMapPin className="h-4 w-4 text-navy-500" />
              <span>Your Centre</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setHookFilters({ centreId: activeCentreId })}
            className="p-2 hover:bg-slate-100 rounded-xl transition text-slate-500 hover:text-navy-700"
          >
            <FiRefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      <CalendarToolbar
        viewMode={viewMode}
        setViewMode={setViewMode}
        filters={filters}
        setFilters={setFilters}
        onAddEvent={openCreateModal}
        userRole={userRole}
        services={servicesList}
      />

      <div className="flex-1 flex overflow-hidden">
        {viewMode !== "agenda" && (
          <aside className="hidden lg:block w-72 p-4 border-r border-slate-200 overflow-y-auto bg-white/50 backdrop-blur-sm">
            <MiniCalendar
              events={filteredEvents}
              currentDate={currentDate}
              onDateChange={handleMiniCalendarDateChange}
            />
          </aside>
        )}
        <main className="flex-1 overflow-auto p-6 relative">
          {isLoading ? (
            <div className="flex items-center justify-center h-full text-slate-500">
              <div className="animate-spin mr-3 h-6 w-6 border-2 border-navy-700 border-t-transparent rounded-full"></div>
              Loading events…
            </div>
          ) : viewMode === "agenda" ? (
            <AgendaView
              calendarData={filteredEvents}
              leavesData={leavesData}
              onEventClick={setSelectedEvent}
              onEdit={openEditModal}
              onDelete={(item) => handleDeleteEvent(item)}
            />
          ) : !hasEvents ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-400">
              <svg
                className="w-20 h-20 mb-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={1}
                  d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
                />
              </svg>
              <p className="text-lg font-medium">No events found</p>
              <p className="text-sm mt-1">
                Try adjusting your filters or add a new event.
              </p>
            </div>
          ) : (
            <CalendarView
              events={filteredEvents}
              viewMode={viewMode}
              onEventClick={handleCalendarEventClick}
              onDateClick={handleCalendarEventClick}
              onEventHover={handleEventHover}
              onEventLeave={handleEventLeave}
            />
          )}
        </main>
      </div>

      {selectedEvent && (
        <EventModal
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          onDelete={handleDeleteEvent}
          onUpdate={handleCompleteAction}
          onEdit={openEditModal}

          // 🔥 Updated Unified Navigation Handler
          onViewService={(event) => openServiceTracking(event)}
          onOpenBills={billsPath[userRole] ? () => navigate(billsPath[userRole]) : null}
        />
      )}

      {showCreateModal && (
        <CreateEventModal
          initialData={editEvent || undefined}
          onSave={(data) => {
            if (editEvent?.id)
              handleEditEvent({ ...editEvent, ...data });
            else handleAddEvent(data);
          }}
          onClose={() => {
            setShowCreateModal(false);
            setEditEvent(null);
          }}
          userRole={userRole}
          services={services}
          staffList={staff}
        />
      )}

      {/* Custom Tooltip */}
      <AnimatePresence>
        {hoveredEvent && !showCreateModal && !selectedEvent && (
          <TooltipCard event={hoveredEvent} position={tooltipPos} />
        )}
      </AnimatePresence>
    </div>
  );
}