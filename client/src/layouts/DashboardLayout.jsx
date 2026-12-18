import React, { useState, useEffect, useRef } from 'react';
import { showsHere, thisDevice } from "@/utils/notificationDevices";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { socket } from '@/services/socket';
import { FiHome, FiList, FiMessageSquare, FiGrid, FiBookOpen, FiMapPin, FiArrowLeft, FiBell } from 'react-icons/fi';
import { useNotifications } from '../context/NotificationContext';
import ThemeToggle from '../components/ThemeToggle';
import PhotoBackdrop from '../components/PhotoBackdrop';
import QuickServiceModal from '@/components/QuickServiceModal';
import YearRecapGate from '@/components/recap/YearRecapGate';
import StaffChatDock, { ChatBubblesButton } from '@/components/staff/StaffChatDock';
import LudoHost from '@/components/ludo/LudoHost';
import { getWalletsForCentre } from '@/services/walletService';
import { toast } from 'react-toastify';
import { customerAuthHeaders } from '@/tenancy/centres';
import useLiveOtps from '@/hooks/useLiveOtps';
import useUpiCreditAlerts from '@/hooks/useUpiCreditAlerts';
import useMyQueue from '@/hooks/useMyQueue';
import useBillsAccess from '@/hooks/useBillsAccess';
import UpiChip from '@/components/upi/UpiChip';
import ScreenShareChip from '@/components/screenshare/ScreenShareChip';
import { copyOtp, otpTimeLeft } from '@/utils/otpAlert';
import { FiCopy } from 'react-icons/fi';
import { pushReconcile } from '@/utils/pushClient';

// Phone bottom bar for staff. `match` decides which tab is lit for a path.
const STAFF_TABS = [
  { to: "/dashboard/staff", label: "Home", icon: FiHome, match: (p) => p === "/dashboard/staff" || p === "/dashboard/staff/" },
  { to: "/dashboard/staff/all-entries", label: "Entries", icon: FiList, match: (p) => /\/staff\/(all-entries|service_entry|new-entry)/.test(p) },
  { to: "/dashboard/staff/messenger", label: "Messages", icon: FiMessageSquare, match: (p) => p.startsWith("/dashboard/staff/messenger"), badge: "messages" },
  { to: "/dashboard/staff/more", label: "More", icon: FiGrid, match: (p) => p.startsWith("/dashboard/staff/more") },
];
// Supervisors: the centre's accounts are one tap away
const SUPERVISOR_TABS = [
  { to: "/dashboard/supervisor", label: "Home", icon: FiHome, match: (p) => p === "/dashboard/supervisor" || p === "/dashboard/supervisor/" },
  { to: "/dashboard/supervisor/entries", label: "Entries", icon: FiList, match: (p) => /\/supervisor\/entries|\/staff\/(all-entries|service_entry|new-entry)/.test(p) },
  { to: "/dashboard/supervisor/accounts", label: "Accounts", icon: FiBookOpen, match: (p) => /\/supervisor\/(accounts|expenses|close-day|wallet-count)/.test(p) },
  { to: "/dashboard/staff/messenger", label: "Messages", icon: FiMessageSquare, match: (p) => p.startsWith("/dashboard/staff/messenger"), badge: "messages" },
  { to: "/dashboard/staff/more", label: "More", icon: FiGrid, match: (p) => p.startsWith("/dashboard/staff/more") },
];
// Admins: their centre. Superadmins: every centre.
const ADMIN_TABS = [
  { to: "/dashboard/admin", label: "Home", icon: FiHome, match: (p) => p === "/dashboard/admin" || p === "/dashboard/admin/" },
  { to: "/dashboard/admin/servicelogs", label: "Entries", icon: FiList, match: (p) => p.startsWith("/dashboard/admin/servicelogs") },
  { to: "/dashboard/admin/reports", label: "Reports", icon: FiBookOpen, match: (p) => p.startsWith("/dashboard/admin/reports") },
  { to: "/dashboard/admin/messenger", label: "Messages", icon: FiMessageSquare, match: (p) => p.startsWith("/dashboard/admin/messenger"), badge: "messages" },
  { to: "/dashboard/admin/more", label: "More", icon: FiGrid, match: (p) => p.startsWith("/dashboard/admin/more") },
];
const SUPERADMIN_TABS = [
  { to: "/dashboard/superadmin", label: "Home", icon: FiHome, match: (p) => p === "/dashboard/superadmin" || p === "/dashboard/superadmin/" },
  { to: "/dashboard/superadmin/centremanagement", label: "Centres", icon: FiMapPin, match: (p) => p.startsWith("/dashboard/superadmin/centremanagement") },
  { to: "/dashboard/superadmin/reports", label: "Reports", icon: FiBookOpen, match: (p) => p.startsWith("/dashboard/superadmin/reports") },
  { to: "/dashboard/superadmin/messenger", label: "Messages", icon: FiMessageSquare, match: (p) => p.startsWith("/dashboard/superadmin/messenger"), badge: "messages" },
  { to: "/dashboard/superadmin/more", label: "More", icon: FiGrid, match: (p) => p.startsWith("/dashboard/superadmin/more") },
];
const PHONE_TABS = { staff: STAFF_TABS, supervisor: SUPERVISOR_TABS, admin: ADMIN_TABS, superadmin: SUPERADMIN_TABS };

// Phone app bar. Pages that draw their own header (a back arrow and a title) get no bar.
const PHONE_OWN_HEADER = /\/(new-entry|close-day|wallet-count|scan|messenger)\/?$|\/flagged\/|\/staff\/entry\//;
// Titles for pages that are not in the side menu
const PHONE_TITLES = [
  [/\/service_entry|\/token\/[^/]+\/service|\/online-service\//, "Service entry"],
  [/\/all-entries/, "Entries"],
  [/\/passport-emails/, "Passport emails"],
  [/\/my-checks/, "My checks"],
  [/\/track_service\/[^/]+/, "Application"],
  [/\/customers\/[^/]+/, "Customer"],
  [/\/pending_payments/, "Pending payments"],
  [/\/expense_entry/, "Expenses"],
  [/\/my-profile/, "My profile"],
  [/\/staff\/scans/, "Phone ↔ Desk"],
  [/\/staff\/sign/, "Signature"],
  [/\/staff\/photo/, "Passport photo"],
  [/\/staff\/customer-upload/, "Customer upload"],
  [/\/staff\/attendance/, "Attendance and salary"],
  [/\/staff-phones/, "Attendance phones"],
  [/\/tasks\/?$/, "Tasks"],
  [/\/expiry-review/, "Expiry review"],
  [/\/agent-summary/, "Agent summary"],
  [/\/supervisor\/mywork/, "My work"],
];

const DashboardLayout = () => {
  const role = localStorage.getItem("role");
  // A notification-bar subscription left in this browser by someone else is dropped
  useEffect(() => { pushReconcile(); }, []);
  const staffName = localStorage.getItem("name");
  const customerName = localStorage.getItem("customer_name");
  const [collapsedPref, setCollapsedPref] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(min-width: 768px)').matches : true
  );
  // Collapsed (icon-only) mode is a desktop feature; the phone drawer always shows labels
  const isCollapsed = collapsedPref && isDesktop;
  // Everyone who signs in as themselves gets a bottom bar on a phone
  const phoneTabs = PHONE_TABS[role] || null;
  const showStaffTabs = !isDesktop && !!phoneTabs;
  const [activePath, setActivePath] = useState(window.location.pathname);
  const location = useLocation();
  // Keep the highlighted menu item in step with the page, also when it changes
  // without a menu click (dashboard links, the queue chip, redirects)
  useEffect(() => { setActivePath(location.pathname); }, [location.pathname]);
  const navigate = useNavigate();

  // Top bar "jump to page" box (Ctrl/Cmd + K focuses it)
  const [jumpQuery, setJumpQuery] = useState("");
  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpRef = useRef(null);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === "k") {
        e.preventDefault();
        jumpRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const token = localStorage.getItem("token");

  // Centre name shown under the admin's name. Read from localStorage ("centre_name", saved at login);
  // no API call here because /api/centres is superadmin-only.
  const centreName = localStorage.getItem("centre_name") || "";
  // Customer in a per-centre portal: the centre they're signed in at (saved by tenancy/centres).
  const customerCentreName = role === "customer" && localStorage.getItem("customer_portal_mode") === "per_centre"
    ? localStorage.getItem("customer_centre_name") || ""
    : "";
  // Previous sign-in (saved at login), shown under the name: "Last sign-in: 11 Nov, 9:42 pm"
  const previousSignIn = (() => {
    try {
      const p = JSON.parse(localStorage.getItem("previous_sign_in") || "null");
      return p?.created_at
        ? new Date(p.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
        : null;
    } catch {
      return null;
    }
  })();
  
  // Add state for conversations and unread count
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadNotesCount, setUnreadNotesCount] = useState(0);
  const [newLeadsCount, setNewLeadsCount] = useState(0);
  const [socketConnected, setSocketConnected] = useState(false);
  const [initialLoadDone, setInitialLoadDone] = useState(false);

  // global notification count
  const { unreadCount: notificationsCount } = useNotifications();

  // Get current user info for socket
  let currentUserId = null;
  if (token) {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(window.atob(base64));
      currentUserId = payload.id || payload.staff_id || payload.userId || payload.sub;
    } catch (err) {
      console.error("Could not decode token", err);
    }
  }

  const API_BASE_URL = import.meta.env.VITE_API_URL;
    if (!API_BASE_URL) {
      throw new Error("VITE_API_URL is not defined");
  }

  // Fetch all unread counts from the new API endpoint
  const fetchAllUnreadCounts = async () => {
    if (!token) return;
    
    try {
      console.log("Fetching unread counts...");
      const res = await fetch(`${API_BASE_URL}/api/chat/unread/all`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch unread counts');
      const unreadMap = await res.json();
      
      // Calculate total unread count
      const totalUnread = Object.values(unreadMap).reduce((acc, count) => acc + count, 0);
      console.log("Total unread count:", totalUnread);
      setUnreadCount(totalUnread);
      setInitialLoadDone(true);
      
    } catch (err) {
      console.error('Error fetching unread counts:', err);
    }
  };

  // Fetch unread notes count
  const fetchUnreadNotesCount = async () => {
    if (!token) return;
    try {
      // Fix route path depending on how your Axios instance is set up, normally:
      const res = await fetch(`${API_BASE_URL}/api/notes/unread`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch unread notes');
      const data = await res.json();
      setUnreadNotesCount(data.count);
    } catch (err) {
      console.error('Error fetching unread notes:', err);
    }
  };

  // New leads waiting for a reply (badge on "Leads")
  const hasLeads = ["staff", "admin", "superadmin"].includes(role);
  const fetchNewLeadsCount = async () => {
    if (!token || !hasLeads) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/leads/summary`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setNewLeadsCount(Number(data.new) || 0);
    } catch (err) {
      console.error('Error fetching leads count:', err);
    }
  };

  // Customer portal: unread replies from the centre (badge on "Messages")
  const [customerUnread, setCustomerUnread] = useState(0);
  useEffect(() => {
    if (role !== "customer") return undefined;
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/customer/chat/unread`, { headers: customerAuthHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (!stopped) setCustomerUnread(Number(data.total) || 0);
      } catch {
        /* try again next round */
      }
    };
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 20000);
    window.addEventListener("customer-chat-read", load); // the Messages page read a chat
    window.addEventListener("focus", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("customer-chat-read", load);
      window.removeEventListener("focus", load);
    };
  }, [role, location.pathname]);

  // Initial fetch on component mount
  useEffect(() => {
    if (token && currentUserId) {
      fetchAllUnreadCounts();
      fetchUnreadNotesCount();
      fetchNewLeadsCount();
    }
  }, [token, currentUserId]);

  // Socket connection for real-time unread updates
  useEffect(() => {
    if (!token || !currentUserId) return;

    console.log("Setting up socket listeners for dashboard...");

    const handleConnect = () => {
      console.log("Dashboard socket connected");
      setSocketConnected(true);
      fetchAllUnreadCounts();
      fetchUnreadNotesCount();
      fetchNewLeadsCount();
    };

    // A lead was created or changed anywhere → refresh the badge (server counts only this user's centre)
    let leadsTimer;
    const handleLeadsChange = () => {
      clearTimeout(leadsTimer);
      leadsTimer = setTimeout(fetchNewLeadsCount, 500);
    };

    const handleUnreadNotesUpdate = () => {
      console.log("New note event received!");
      fetchUnreadNotesCount(); // 🔥 Add this
    };

    const handleUnreadUpdate = (data) => {
      console.log("Unread update received in dashboard:", data);
      fetchAllUnreadCounts();
    };

    const handleNewMessage = (msg) => {
      const isCurrentUser = String(msg.sender_id) === String(currentUserId);
      if (!isCurrentUser) {
        fetchAllUnreadCounts();
      }
    };

    const handleMessagesRead = (data) => {
      fetchAllUnreadCounts();
    };

    const handleDisconnect = () => {
      setSocketConnected(false);
    };

    // Attach listeners
    socket.on("connect", handleConnect);
    socket.on("unread_update", handleUnreadUpdate);
    socket.on("unread_notes_update", handleUnreadNotesUpdate);
    socket.on("new_message", handleNewMessage);
    socket.on("messages_read", handleMessagesRead);
    socket.on("disconnect", handleDisconnect);
    socket.on("new_lead_global", handleLeadsChange);
    socket.on("lead_changed_global", handleLeadsChange);

    // If socket is already connected when this component mounts, run logic manually
    if (socket.connected) {
      handleConnect();
    }

    // Cleanup ONLY these specific functions
    return () => {
      socket.off("connect", handleConnect);
      socket.off("unread_update", handleUnreadUpdate);
      socket.off("unread_notes_update", handleUnreadNotesUpdate);
      socket.off("new_message", handleNewMessage);
      socket.off("messages_read", handleMessagesRead);
      socket.off("disconnect", handleDisconnect);
      socket.off("new_lead_global", handleLeadsChange);
      socket.off("lead_changed_global", handleLeadsChange);
      clearTimeout(leadsTimer);
    };
  }, [token, currentUserId]);

  // Poll as fallback when socket is disconnected or initial load not done
  useEffect(() => {
    // Only start polling if we have token
    if (!token) return;
    
    const interval = setInterval(() => {
      if (!socketConnected || !initialLoadDone) {
        console.log("Polling for unread counts...");
        fetchAllUnreadCounts();
        fetchUnreadNotesCount();
        fetchNewLeadsCount();
      }
    }, 15000); // Poll every 15 seconds as fallback
    
    return () => clearInterval(interval);
  }, [token, socketConnected, initialLoadDone]);

  // 🔥 Instantly clear the badge when they open the page
  useEffect(() => {
    if (location.pathname.includes('/notes')) {
      setUnreadNotesCount(0);
      // We also trigger a fetch just to sync the backend
      fetchUnreadNotesCount(); 
    }
  }, [location.pathname]);

  // Track the desktop breakpoint
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener ? mq.addEventListener('change', onChange) : mq.addListener(onChange);
    return () => {
      mq.removeEventListener ? mq.removeEventListener('change', onChange) : mq.removeListener(onChange);
    };
  }, []);

  // Close the phone drawer after navigating
  useEffect(() => {
    setIsMobileOpen(false);
  }, [location.pathname]);

  // Drawer open: close on Escape and lock background scroll
  useEffect(() => {
    if (!isMobileOpen) return;
    const onKey = (e) => { if (e.key === 'Escape') setIsMobileOpen(false); };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileOpen]);

  // Updated Role-based navigation configuration with MessengerIconWithBadge
  const roleNavigation = {
    superadmin: [
      { path: "/dashboard/superadmin", label: "Overview", icon: DashboardIcon },
      { path: "/dashboard/superadmin/centremanagement", label: "Centre Management", icon: CentreIcon },
      { path: "/dashboard/superadmin/calendar", label: "Calendar", icon: EventsIcon },
      { path: "/dashboard/superadmin/notes", label: "Notes", icon: NotesIconWithBadge },
      { path: "/dashboard/superadmin/staffmanagement", label: "Staff Management", icon: UsersIcon },
      { path: "/dashboard/superadmin/livescreens", label: "Live Screens", icon: LiveScreensIcon },
      { path: "/dashboard/superadmin/walletmanagement", label: "Wallets", icon: WalletIcon },
      { path: "/dashboard/superadmin/servicemanagement", label: "Service Management", icon: ServicesIcon },
      { path: "/dashboard/superadmin/servicelogs", label: "Service Logs", icon: ServiceLogsIcon },
      { path: "/dashboard/admin/agent-summary", label: "Agent Summary", icon: TasksIcon },
      { path: "/dashboard/superadmin/customers", label: "Customers", icon: CustomersIcon },
      { path: "/dashboard/superadmin/attendance", label: "Salary Calculations", icon: SalaryIcon },
      { path: "/dashboard/superadmin/expensemanagement", label: "Expense Management", icon: ExpenseManagementIcon },
      { path: "/dashboard/superadmin/teams", label: "Teams", icon: TeamIcon },
      { path: "/dashboard/superadmin/notifications", label: "Notifications", icon: NotificationsIconWithBadge },
      { path: "/dashboard/superadmin/leads", label: "Leads", icon: LeadsIconWithBadge },
      { path: "/dashboard/superadmin/messenger", label: "Messenger", icon: MessengerIconWithBadge },
      { path: "/dashboard/superadmin/operationshub", label: "Knowledge Hub", icon: KnowledgeHubIcon },
      { path: "/dashboard/superadmin/campaigns", label: "Campaigns", icon: CampaignIcon },
      { path: "/dashboard/superadmin/reports", label: "Reports", icon: ReportsIcon },
      { path: "/dashboard/superadmin/analytics", label: "Analytics", icon: AnalyticsIcon },
      { path: "/dashboard/superadmin/settings", label: "Settings", icon: SettingsIcon }
    ],
    
    admin: [
      { path: "/dashboard/admin", label: "Overview", icon: DashboardIcon },
      { path: "/dashboard/admin/calendar", label: "Calendar", icon: EventsIcon },
      { path: "/dashboard/admin/notes", label: "Notes", icon: NotesIconWithBadge },
      { path: "/dashboard/admin/staff", label: "Staff Management", icon: UsersIcon },
      { path: "/dashboard/admin/livescreens", label: "Live Screens", icon: LiveScreensIcon },
      { path: "/dashboard/admin/wallets", label: "Wallets", icon: WalletIcon },
      { path: "/dashboard/admin/services", label: "Service Management", icon: ServicesIcon },
      { path: "/dashboard/admin/servicelogs", label: "Service Logs", icon: ServiceLogsIcon },
      { path: "/dashboard/admin/agent-summary", label: "Agent Summary", icon: TasksIcon },
      { path: "/dashboard/admin/bills", label: "Bills & Renewals", icon: BillsIcon },
      { path: "/dashboard/admin/customers", label: "Customers", icon: CustomersIcon },
      { path: "/dashboard/admin/token", label: "Token Generator", icon: TokenGeneratorIcon },
      { path: "/dashboard/admin/attendancemanagement", label: "Salary Calculations", icon: SalaryIcon },
      { path: "/dashboard/admin/expensemanagement", label: "Expense Management", icon: ExpenseManagementIcon },
      { path: "/dashboard/admin/notifications", label: "Notifications", icon: NotificationsIconWithBadge },
      { path: "/dashboard/admin/leads", label: "Leads", icon: LeadsIconWithBadge },
      { path: "/dashboard/admin/messenger", label: "Messenger", icon: MessengerIconWithBadge },
      { path: "/dashboard/admin/operationshub", label: "Knowledge Hub", icon: KnowledgeHubIcon },
      { path: "/dashboard/admin/teams", label: "Teams", icon: TeamIcon },
      { path: "/dashboard/admin/campaigns", label: "Campaigns", icon: CampaignIcon },
      { path: "/dashboard/admin/reports", label: "Reports", icon: ReportsIcon },
      { path: "/dashboard/admin/analytics", label: "Analytics", icon: AnalyticsIcon },
      { path: "/dashboard/admin/settings", label: "Settings", icon: SettingsIcon }
    ],
    staff: [
      { path: "/dashboard/staff", label: "My Dashboard", icon: DashboardIcon },
      { path: "/dashboard/staff/calendar", label: "Calendar", icon: CalendarIcon },
      { path: "/dashboard/staff/tasks", label: "My Tasks", icon: TasksIcon },
      { path: "/dashboard/staff/notes", label: "Notes", icon: NotesIconWithBadge },
      { path: "/dashboard/staff/performance", label: "Performance", icon: ChartIcon },
      { path: "/dashboard/staff/attendance", label: "Salary & Attendance", icon: SalaryAttendanceIcon },
      { path: "/dashboard/staff/service_entry", label: "Service Entry", icon: ServiceEntryIcon },
      { path: "/dashboard/staff/scans", label: "Phone ↔ Desk", icon: PhoneDeskIcon },
      { path: "/dashboard/staff/customer-upload", label: "Customer Upload", icon: CustomerUploadIcon },
      { path: "/dashboard/staff/leads", label: "Leads", icon: LeadsIconWithBadge },
      { path: "/dashboard/staff/expense_entry", label: "Expense Entry", icon: ExpenseEntryIcon },
      { path: "/dashboard/staff/pending_payments", label: "Pending Payments", icon: PendingPaymentIcon },
      { path: "/dashboard/staff/notifications", label: "Notifications", icon: NotificationsIconWithBadge }, 
      { path: "/dashboard/staff/teams", label: "My Team", icon: TeamIcon },
      { path: "/dashboard/staff/messenger", label: "Messenger", icon: MessengerIconWithBadge },
      { path: "/dashboard/staff/operationshub", label: "Knowledge Hub", icon: KnowledgeHubIcon },
      { path: "/dashboard/staff/token", label: "Token Generator", icon: TokenGeneratorIcon },
      { path: "/dashboard/staff/campaigns", label: "Campaigns", icon: CampaignIcon },
      { path: "/dashboard/staff/track_service", label: "Track Service", icon: TrackServiceIcon },
      { path: "/dashboard/staff/bills", label: "Bills & Renewals", icon: BillsIcon },
      { path: "/dashboard/staff/customers", label: "Customers Profile", icon: CustomersIcon }
    ],
    // Staff work + the centre's accounts and the settings the accounts need.
    supervisor: [
      { path: "/dashboard/supervisor", label: "Dashboard", icon: DashboardIcon },
      { path: "/dashboard/supervisor/accounts", label: "Accounts", icon: ReportsIcon },
      { path: "/dashboard/supervisor/expenses", label: "Expense Approvals", icon: ExpenseManagementIcon },
      { path: "/dashboard/supervisor/entries", label: "Today's Entries", icon: ServiceLogsIcon },
      { path: "/dashboard/supervisor/agent-summary", label: "Agent Summary", icon: TasksIcon },
      { path: "/dashboard/supervisor/mywork", label: "My Work", icon: TasksIcon },
      { path: "/dashboard/staff/calendar", label: "Calendar", icon: CalendarIcon },
      { path: "/dashboard/staff/tasks", label: "My Tasks", icon: TasksIcon },
      { path: "/dashboard/staff/notes", label: "Notes", icon: NotesIconWithBadge },
      { path: "/dashboard/staff/performance", label: "Performance", icon: ChartIcon },
      { path: "/dashboard/staff/attendance", label: "Salary & Attendance", icon: SalaryAttendanceIcon },
      { path: "/dashboard/staff/service_entry", label: "Service Entry", icon: ServiceEntryIcon },
      { path: "/dashboard/staff/scans", label: "Phone ↔ Desk", icon: PhoneDeskIcon },
      { path: "/dashboard/staff/customer-upload", label: "Customer Upload", icon: CustomerUploadIcon },
      { path: "/dashboard/staff/leads", label: "Leads", icon: LeadsIconWithBadge },
      { path: "/dashboard/staff/expense_entry", label: "Expense Entry", icon: ExpenseEntryIcon },
      { path: "/dashboard/staff/pending_payments", label: "Pending Payments", icon: PendingPaymentIcon },
      { path: "/dashboard/staff/notifications", label: "Notifications", icon: NotificationsIconWithBadge }, 
      { path: "/dashboard/staff/teams", label: "My Team", icon: TeamIcon },
      { path: "/dashboard/staff/messenger", label: "Messenger", icon: MessengerIconWithBadge },
      { path: "/dashboard/staff/operationshub", label: "Knowledge Hub", icon: KnowledgeHubIcon },
      { path: "/dashboard/staff/token", label: "Token Generator", icon: TokenGeneratorIcon },
      { path: "/dashboard/staff/campaigns", label: "Campaigns", icon: CampaignIcon },
      { path: "/dashboard/staff/track_service", label: "Track Service", icon: TrackServiceIcon },
      { path: "/dashboard/staff/bills", label: "Bills & Renewals", icon: BillsIcon },
      { path: "/dashboard/staff/customers", label: "Customers Profile", icon: CustomersIcon },
      { path: "/dashboard/supervisor/settings", label: "Settings", icon: SettingsIcon }
    ],
    customer: [
      { path: "/customer/dashboard", label: "Home", icon: DashboardIcon },
      { path: "/customer/myservices", label: "My Services", icon: ServicesIcon },
      { path: "/customer/mydocuments", label: "My Documents", icon: ServiceLogsIcon },
      { path: "/customer/messages", label: "Messages", icon: MessengerIconWithBadge },
      { path: "/customer/myprofile", label: "Profile", icon: ProfileIcon }
    ]
  };

  // Get user-specific navigation
  // (Bills & Renewals is only for the staff who do that work)
  const billsAllowed = useBillsAccess();
  const userNavigation = (roleNavigation[role] || []).filter((item) => billsAllowed || item.label !== "Bills & Renewals");

  // Role display names
  const roleDisplayNames = {
    superadmin: staffName || "Super Admin",
    admin: staffName || "Administrator",
    staff: staffName || "Staff Member",
    supervisor: staffName || "Supervisor",
    customer: customerName
  };

  const toggleSidebar = () => {
    setCollapsedPref(!collapsedPref);
  };

  const handleNavigation = (path) => {
    setActivePath(path);
  };

  // Group the menu into sections (display only; routes and labels are unchanged)
  const sectionByLabel = {
    "Overview": "Main", "My Dashboard": "Main", "Team Overview": "Main", "Home": "Main",
    "Calendar": "Workspace", "My Tasks": "Workspace", "Notes": "Workspace", "Messenger": "Workspace",
    "Notifications": "Workspace", "Knowledge Hub": "Workspace",
    "Service Entry": "Operations", "Track Service": "Operations", "Service Logs": "Operations", "Agent Summary": "Operations", "Bills & Renewals": "Operations",
    "Service Management": "Operations", "Document Types": "Operations", "Token Generator": "Operations", "Pending Payments": "Operations",
    "Leads": "Operations", "Campaigns": "Operations", "Customers Profile": "Operations", "Customers": "Operations",
    "My Services": "Operations", "My Documents": "Operations", "Approvals": "Operations",
    "Staff Management": "People", "Live Screens": "People", "Teams": "People", "My Team": "People", "Centre Management": "People",
    "Salary Calculations": "People", "Salary & Attendance": "People", "Performance": "People",
    "Wallets": "Money", "Expense Management": "Money", "Expense Entry": "Money",
    "Reports": "Insights", "Analytics": "Insights",
    "Settings": "System", "Profile": "System"
  };
  // Supervisor: the centre's accounts pages come first, then their own work
  const isSupervisor = role === "supervisor";
  const sectionFor = (label) => {
    if (isSupervisor && ["Dashboard", "Accounts", "Expense Approvals", "Today's Entries", "Agent Summary"].includes(label)) return "Centre";
    if (isSupervisor && label === "My Work") return "My work";
    return sectionByLabel[label] || "Main";
  };
  const sectionOrder = ["Centre", "My work", "Main", "Workspace", "Operations", "People", "Money", "Insights", "System"];
  const navSections = sectionOrder
    .map((name) => ({
      name,
      items: userNavigation.filter((item) => sectionFor(item.label) === name)
    }))
    .filter((section) => section.items.length > 0);
  const showSectionTitles = userNavigation.length > 6;

  const notificationsItem = userNavigation.find((item) => item.label === "Notifications");
  const jumpMatches = jumpQuery.trim()
    ? userNavigation.filter((item) => item.label.toLowerCase().includes(jumpQuery.trim().toLowerCase())).slice(0, 6)
    : [];
  const goTo = (path) => {
    navigate(path);
    setJumpQuery("");
    setJumpOpen(false);
    jumpRef.current?.blur();
  };
  const quickTokenItem = userNavigation.find((item) => item.label === "Token Generator");

  // ---- Phone frame (the "app" look): a slim bar instead of the website's top bar ----
  const phonePath = location.pathname.replace(/\/+$/, "");
  const phoneIsTabRoot = !!phoneTabs && (phoneTabs.some((t) => t.to === phonePath) || /\/more$/.test(phonePath));
  const phoneOwnHeader = PHONE_OWN_HEADER.test(phonePath);
  const phoneTitle = (() => {
    const extra = PHONE_TITLES.find(([re]) => re.test(phonePath));
    if (extra) return extra[1];
    // the menu item whose path is the longest start of this page's path
    const hit = userNavigation
      .filter((item) => phonePath === item.path || phonePath.startsWith(`${item.path}/`))
      .sort((a, b) => b.path.length - a.path.length)[0];
    return hit ? hit.label : "Sahayi";
  })();
  const phoneBack = () => {
    // history.state.idx is 0 on the first page of this visit: nothing to go back to
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate(phoneTabs?.[0]?.to || "/dashboard");
  };
  // A page can ask for the whole screen (an open chat): the bottom bar steps aside
  const [phoneImmersive, setPhoneImmersive] = useState(false);
  useEffect(() => {
    const onImmersive = (e) => setPhoneImmersive(!!e.detail);
    window.addEventListener("sahayi:phone-immersive", onImmersive);
    return () => window.removeEventListener("sahayi:phone-immersive", onImmersive);
  }, []);
  useEffect(() => { setPhoneImmersive(false); }, [location.pathname]);
  // The More page's "All pages" row opens the full menu
  useEffect(() => {
    const open = () => setIsMobileOpen(true);
    window.addEventListener("sahayi:open-menu", open);
    return () => window.removeEventListener("sahayi:open-menu", open);
  }, []);
  // Notification / event strip in the top bar (desktop only; not for customers or supervisors)
  // supervisors too: they serve customers like staff, even while on the Accounts pages
  const showTicker = ["staff", "supervisor", "admin", "superadmin"].includes(role) && !!notificationsItem;
  // OTPs from the companion phone: shown live in the top bar, never counted as unread
  const otpsPath = notificationsItem ? `${notificationsItem.path}?tab=otps` : null;
  const { otps: liveOtps } = useLiveOtps({ token, apiBase: API_BASE_URL, enabled: showTicker });
  // UPI payments caught by the companion phone: a live "₹100 received" toast
  useUpiCreditAlerts({ enabled: showTicker });
  // Supervisor: their own waiting work, shown on every page so the accounts don't hide it
  const { queue: myQueue, waiting: myQueueWaiting } = useMyQueue({ enabled: role === "supervisor" });
  const quickEntryItem = userNavigation.find((item) => item.label === "Service Entry");
  const userInitials = String(roleDisplayNames[role] || "U").split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

  // Staff photo (same source as the Staff Dashboard); initials are the fallback
  const rawPhoto = localStorage.getItem("photo");
  const profilePhoto =
    role !== "customer" && rawPhoto && rawPhoto !== "null" && rawPhoto !== "undefined"
      ? (rawPhoto.startsWith("http") || rawPhoto.startsWith("data:image") ? rawPhoto : `${API_BASE_URL}${rawPhoto}`)
      : "";

  // Quick Service Entry is a pop-up (not a page): the layout owns it so "Q" works from any page (staff only)
  const quickEnabled = role === "staff" || role === "supervisor";
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickWallets, setQuickWallets] = useState([]);
  const quickWalletsLoaded = useRef(false);
  useEffect(() => {
    if (!quickOpen || quickWalletsLoaded.current) return;
    quickWalletsLoaded.current = true;
    getWalletsForCentre()
      .then((w) => setQuickWallets(Array.isArray(w) ? w : []))
      .catch(() => { quickWalletsLoaded.current = false; toast.error("Failed to load wallets"); });
  }, [quickOpen]);

  // Single-key shortcuts: T = Track Service, S = Service Entry, Q = Quick Service (ignored while typing or with Ctrl/Alt/Cmd held)
  const trackPath = userNavigation.find((item) => item.label === "Track Service")?.path;
  const entryPath = quickEntryItem?.path;
  useEffect(() => {
    if (!trackPath && !entryPath && !quickEnabled) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return;
      const el = e.target;
      const tag = el?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el?.isContentEditable) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;
      const k = String(e.key).toLowerCase();
      if (k === "t" && trackPath) { e.preventDefault(); navigate(trackPath); }
      if (k === "s" && entryPath) { e.preventDefault(); navigate(entryPath); }
      if (k === "q" && quickEnabled) { e.preventDefault(); setQuickOpen(true); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [trackPath, entryPath, quickEnabled, navigate]);

  // Unread total in the browser tab title, e.g. "(3) Akshaya Sahayi" (same total as the phone menu dot)
  const unreadTotal = role === "customer" ? customerUnread : (unreadCount || 0) + (unreadNotesCount || 0) + (notificationsCount || 0) + (newLeadsCount || 0);
  const baseTitleRef = useRef(null);
  useEffect(() => {
    if (baseTitleRef.current === null) baseTitleRef.current = document.title.replace(/^\(\d+\+?\)\s*/, "");
    const base = baseTitleRef.current;
    document.title = unreadTotal > 0 ? `(${unreadTotal > 99 ? "99+" : unreadTotal}) ${base}` : base;
  }, [unreadTotal, location.pathname]);
  useEffect(() => () => { if (baseTitleRef.current !== null) document.title = baseTitleRef.current; }, []);

  return (
    <div className={`photo-app flex min-h-[100dvh] ${showStaffTabs ? "bg-navy-50" : "bg-slate-50"}`}>
      <PhotoBackdrop />
      {/* Phone: dimmed backdrop behind the open drawer */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-40 md:hidden"
          onClick={() => setIsMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar with original navy blue colors (off-canvas drawer on phones) */}
      <aside 
        id="app-sidebar"
        className={`photo-glass bg-slate-50 text-slate-700 p-2 gap-2 fixed top-0 left-0 bottom-0 flex flex-col transition-all duration-300 z-50 w-64 max-w-[85vw] max-md:overflow-y-auto max-md:overscroll-contain ${
          isMobileOpen ? "translate-x-0" : "-translate-x-full"
        } md:translate-x-0 md:max-w-none ${
          isCollapsed ? "md:w-20" : "md:w-64"
        }`}
      >
        {/* Header Section */}
        <div className={`rounded-2xl border shadow-sm border-slate-200 bg-white ${isCollapsed ? "p-2" : "p-3"}`}>
          
          <div className={`relative flex items-center ${isCollapsed ? "justify-center" : "justify-between"}`}>
            <div className="flex items-center">
              <div className={`p-2 rounded-xl bg-navy-700 text-white`}>
                <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <path d="M20 7H4C2.89543 7 2 7.89543 2 9V19C2 20.1046 2.89543 21 4 21H20C21.1046 21 22 20.1046 22 19V9C22 7.89543 21.1046 7 20 7Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                  <path d="M16 21V5C16 4.46957 15.7893 3.96086 15.4142 3.58579C15.0391 3.21071 14.5304 3 14 3H10C9.46957 3 8.96086 3.21071 8.58579 3.58579C8.21071 3.96086 8 4.46957 8 5V21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                </svg>
              </div>
              {!isCollapsed && (
                <div className="ml-3">
                  <h1 className={`text-base font-semibold text-slate-900`}>
                    {role === "customer" ? "Client Suite" : "Office Suite"}
                  </h1>
                  <p className={isSupervisor ? "text-[11px] font-bold tracking-wider text-amber-700" : "text-slate-500 text-xs"}>
                    {role === "customer" ? "Service Portal" : isSupervisor ? "SUPERVISOR" : "Management Portal"}
                  </p>
                </div>
              )}
            </div>
            {!isCollapsed && (
              <button
                onClick={toggleSidebar}
                className={`hidden md:block p-2 rounded-lg transition duration-200 text-slate-400 hover:text-slate-900 hover:bg-slate-100`}
                title="Collapse Sidebar"
              >
                <CollapseIcon />
              </button>
            )}
            <button
              onClick={() => setIsMobileOpen(false)}
              className={`md:hidden grid h-11 w-11 place-items-center rounded-lg transition duration-200 text-slate-400 hover:text-slate-900 hover:bg-slate-100`}
              aria-label="Close menu"
            >
              <CloseIcon />
            </button>
          </div>
          {isCollapsed && (
            <div className="mt-3 flex justify-center">
              <span className={`grid h-9 w-9 place-items-center overflow-hidden rounded-full text-xs font-semibold bg-navy-500/10 text-navy-700`}><UserAvatar photo={profilePhoto} initials={userInitials} /></span>
            </div>
          )}
          {!isCollapsed && (
            <div className={`relative mt-3 flex items-center gap-2.5 rounded-xl p-2 border bg-slate-50 border-slate-200`}>
              <span className={`grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full text-xs font-semibold bg-navy-500/10 text-navy-700`}><UserAvatar photo={profilePhoto} initials={userInitials} /></span>
              <div className="min-w-0 leading-tight">
                <p className={`truncate text-sm font-semibold text-slate-900`}>{roleDisplayNames[role] || "User"}</p>
                <p className={`mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-500`}>
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"></span>
                  {role === "customer" ? "Customer" : (
                    <>
                      <span>Online</span>
                      <span className="text-slate-300">•</span>
                      <span className={isSupervisor ? "truncate rounded-full bg-amber-100 px-1.5 text-[11px] font-bold text-amber-900 ring-1 ring-amber-200" : "truncate font-medium text-navy-700"}>
                        {{ superadmin: "Super Admin", admin: "Admin", staff: "Staff", supervisor: "Supervisor" }[role] || role}
                      </span>
                    </>
                  )}
                </p>
                {role === "admin" && centreName && (
                  <p className="truncate text-[11px] text-slate-500" title={centreName}>{centreName}</p>
                )}
                {customerCentreName && (
                  <p className="truncate text-[11px] text-slate-500" title={customerCentreName}>
                    {customerCentreName} ·{" "}
                    <button type="button" onClick={() => navigate("/customer/choose-centre")} className="font-medium text-navy-700 hover:underline">
                      Switch
                    </button>
                  </p>
                )}
                {role !== "customer" && previousSignIn && (
                  <p className={`truncate text-[11px] text-slate-400`} title="Your sign-in before this one">Last sign-in: {previousSignIn}</p>
                )}
              </div>
            </div>
          )}
        </div>
        
        {/* Navigation Section - Custom scrollbar */}
        <div className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar rounded-2xl border py-2 shadow-sm border-slate-200 bg-white`}>
          <nav className={isCollapsed ? "px-2" : "px-3"} aria-label="Main navigation">
            {navSections.map((section) => (
              <div key={section.name} className={showSectionTitles ? "mb-2" : ""}>
                {showSectionTitles && !isCollapsed && (
                  <p className={`px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider ${isSupervisor ? "text-amber-700" : "text-slate-400"}`}>{section.name}</p>
                )}
                {showSectionTitles && isCollapsed && (
                  <div className={`mx-3 my-2 border-t border-slate-200`}></div>
                )}
                <div className="space-y-0.5">
            {section.items.map((item) => {
              const index = userNavigation.indexOf(item);
              const isActive = activePath === item.path;
              const IconComponent = item.icon;
              const isMessenger = item.label === "Messenger";
              const isCustomerMessages = role === "customer" && item.label === "Messages";
              const isNotes = item.label === "Notes";
              const isNotifications = item.label === "Notifications";
              const isLeads = item.label === "Leads";
              
              return (
                <Link 
                  key={index}
                  to={item.path}
                  onClick={() => handleNavigation(item.path)}
                  className={`flex items-center rounded-xl transition-all duration-200 group relative ${
                    isCollapsed ? "justify-center p-3" : "px-3 py-2.5"
                  } ${
                    isActive 
                      ? "bg-navy-700 text-white shadow-sm"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                  title={isCollapsed ? item.label : ""}
                >
                  <div className={`transition-transform duration-200 relative ${
                    isActive ? "scale-110" : "group-hover:scale-105"
                  } ${isCollapsed ? "w-6 h-6" : "w-5 h-5"}`}>
                    <IconComponent 
                      isActive={isActive} 
                      isCollapsed={isCollapsed} 
                      unreadCount={
                        isMessenger ? unreadCount :
                        isCustomerMessages ? customerUnread : 
                        isNotes ? unreadNotesCount : 
                        isNotifications ? notificationsCount :
                        isLeads ? newLeadsCount : 0 
                      }
                    />
                  </div>
                  {!isCollapsed && (
                    <span className={`ml-3 font-medium transition-all duration-200 ${
                      isActive ? "text-white" : "text-slate-600 group-hover:text-slate-900"
                    }`}>
                      {item.label}
                    </span>
                  )}
                  {!isCollapsed && item.label === "My Work" && myQueueWaiting > 0 && (
                    <span className="ml-auto mr-5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900 ring-1 ring-amber-200" aria-label={`${myQueueWaiting} waiting`}>
                      {myQueueWaiting > 99 ? "99+" : myQueueWaiting}
                    </span>
                  )}

                  {/* Enhanced Tooltip */}
                  {isCollapsed && (
                    <div className="absolute left-full ml-3 px-3 py-2 bg-slate-900 text-white text-sm rounded-lg opacity-0 group-hover:opacity-100 transition-all duration-200 whitespace-nowrap z-10 shadow-lg">
                      {item.label}
                      
                      {isCustomerMessages && customerUnread > 0 && (
                        <span className="ml-2 bg-red-500 px-1.5 py-0.5 rounded-full text-xs">
                          {customerUnread > 99 ? '99+' : customerUnread}
                        </span>
                      )}

                      {/* Messenger Badge */}
                      {isMessenger && unreadCount > 0 && (
                        <span className="ml-2 bg-red-500 px-1.5 py-0.5 rounded-full text-xs">
                          {unreadCount > 99 ? '99+' : unreadCount}
                        </span>
                      )}
                      
                      {/* 🔥 ADDED: Notes Badge */}
                      {isNotes && unreadNotesCount > 0 && (
                        <span className="ml-2 bg-red-500 px-1.5 py-0.5 rounded-full text-xs">
                          {unreadNotesCount > 99 ? '99+' : unreadNotesCount}
                        </span>
                      )}

                      {isLeads && newLeadsCount > 0 && (
                        <span className="ml-2 bg-red-500 px-1.5 py-0.5 rounded-full text-xs">
                          {newLeadsCount > 99 ? '99+' : newLeadsCount}
                        </span>
                      )}

                      {/* 🔥 ADDED: Notifications Badge */}
                      {isNotifications && notificationsCount > 0 && (
                        <span className="ml-2 bg-red-500 px-1.5 py-0.5 rounded-full text-xs">
                          {notificationsCount > 99 ? '99+' : notificationsCount}
                        </span>
                      )}

                      <div className="absolute right-full top-1/2 transform -translate-y-1/2 w-0 h-0 border-t-2 border-b-2 border-l-0 border-r-2 border-r-slate-900 border-transparent"></div>
                    </div>
                  )}
                  {!isCollapsed && isActive && (
                    <div className={`absolute right-3 w-2 h-2 rounded-full bg-white/70`}></div>
                  )}
                </Link>
              );
            })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Common Actions Section */}
        <div className={`rounded-2xl border border-slate-200 bg-white py-2 shadow-sm ${isCollapsed ? "px-2" : "px-3"}`}>
          <nav className="space-y-1">
            <ThemeToggle collapsed={isCollapsed} />
            {role?.toLowerCase() !== "customer" && <ChatBubblesButton collapsed={isCollapsed} />}
            <Link
              to="/dashboard/my-profile"   // Changed from "/dashboard/profile" to the unified profile route
              onClick={() => handleNavigation("/dashboard/my-profile")}
              className={`flex items-center rounded-xl transition-all duration-200 group relative ${
                isCollapsed ? "justify-center p-3" : "px-3 py-2.5"
              } ${
                activePath === "/dashboard/my-profile"
                  ? "bg-navy-700 text-white shadow-sm" 
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
              title={isCollapsed ? "My Profile" : ""}
            >
              <div className={isCollapsed ? "w-6 h-6" : "w-5 h-5"}>
                <ProfileIcon isActive={activePath === "/dashboard/my-profile"} isCollapsed={isCollapsed} />
              </div>
              {!isCollapsed && (
                <span className={`ml-3 font-medium ${
                  activePath === "/dashboard/my-profile" ? "text-white" : "text-slate-600"
                }`}>
                  My Profile
                </span>
              )}
              {isCollapsed && (
                <div className="absolute left-full ml-3 px-3 py-2 bg-slate-900 text-white text-sm rounded-lg opacity-0 group-hover:opacity-100 transition-all duration-200 whitespace-nowrap shadow-lg">
                  My Profile
                  <div className="absolute right-full top-1/2 transform -translate-y-1/2 w-0 h-0 border-t-2 border-b-2 border-l-0 border-r-2 border-r-slate-900 border-transparent"></div>
                </div>
              )}
            </Link>

            <Link 
              to="/logout"
              className={`flex items-center rounded-xl transition-all duration-200 group relative ${
                isCollapsed ? "justify-center p-3" : "px-3 py-2.5"
              } text-slate-600 hover:bg-slate-100 hover:text-slate-900`}
              title={isCollapsed ? "Logout" : ""}
            >
              <div className={isCollapsed ? "w-6 h-6" : "w-5 h-5"}>
                <LogoutIcon isActive={false} isCollapsed={isCollapsed} />
              </div>
              {!isCollapsed && <span className="ml-3 font-medium">Logout</span>}
              {isCollapsed && (
                <div className="absolute left-full ml-3 px-3 py-2 bg-slate-900 text-white text-sm rounded-lg opacity-0 group-hover:opacity-100 transition-all duration-200 whitespace-nowrap shadow-lg">
                  Logout
                  <div className="absolute right-full top-1/2 transform -translate-y-1/2 w-0 h-0 border-t-2 border-b-2 border-l-0 border-r-2 border-r-slate-900 border-transparent"></div>
                </div>
              )}
            </Link>
          </nav>
        </div>
        
        {/* Footer Section */}
        <div className="pb-[max(0.25rem,env(safe-area-inset-bottom))]">
          {/* Toggle Button for collapsed state */}
          {isCollapsed && (
            <button
              onClick={toggleSidebar}
              className="w-full flex items-center justify-center p-3 rounded-2xl border border-slate-200 bg-white shadow-sm hover:bg-slate-100 transition duration-200 text-slate-500 hover:text-slate-900"
              title="Expand Sidebar"
            >
              <ExpandIcon />
            </button>
          )}

          {!isCollapsed && (
            <div className="px-4 [@media(max-height:820px)]:hidden">
              <p className="text-slate-400 text-xs text-center">© 2026 Business Management System</p>
              <p className="text-slate-400 text-xs text-center mt-1">All rights reserved</p>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={`flex-1 min-w-0 flex flex-col transition-all duration-300 ml-0 ${
          isCollapsed ? "md:ml-20" : "md:ml-64"
        }`}
      >
        {/* Top bar: menu button on phones, jump-to-page search, quick actions, notifications, profile */}
        {showStaffTabs && !phoneOwnHeader && (
          <header className="photo-phonebar sticky top-0 z-30 flex min-h-[56px] items-center gap-1 bg-navy-50 px-2 pt-[env(safe-area-inset-top)]">
            {phoneIsTabRoot ? (
              <p className="flex min-w-0 flex-1 items-center gap-2 pl-2 text-lg font-bold text-navy-900">
                <img src="/logo-128.png" alt="" width="32" height="32" data-hold-logo draggable={false} className="h-8 w-8 shrink-0 select-none rounded-lg bg-white object-contain p-0.5" />
                <span className="truncate">Akshaya Sahayi</span>
              </p>
            ) : (
              <>
                <button type="button" onClick={phoneBack} aria-label="Back"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-900 hover:bg-navy-100">
                  <FiArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <h1 className="min-w-0 flex-1 truncate text-lg font-semibold text-slate-900">{phoneTitle}</h1>
              </>
            )}
            {role === "supervisor" && myQueue && myQueueWaiting > 0 && (
              <Link to="/dashboard/supervisor/mywork"
                aria-label={`My queue: ${myQueue.tokens_waiting} tokens and ${myQueue.online_waiting} online bookings waiting`}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-amber-100 px-3 text-sm font-semibold text-amber-900">
                <span className="h-2 w-2 rounded-full bg-amber-600" aria-hidden="true" />{myQueueWaiting} waiting
              </Link>
            )}
            {notificationsItem && (
              <Link to={notificationsItem.path} aria-label={notificationsCount > 0 ? `Notifications, ${notificationsCount} unread` : "Notifications"}
                className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-900 hover:bg-navy-100">
                <FiBell className="h-5 w-5" aria-hidden="true" />
                {notificationsCount > 0 && (
                  <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white" aria-hidden="true">
                    {notificationsCount > 99 ? "99+" : notificationsCount}
                  </span>
                )}
              </Link>
            )}
          </header>
        )}
        {/* The website's top bar: computers, and anyone without the phone frame.
            Not on the phone frame: it carries the OTP and UPI strips, which stay off personal phones. */}
        {!showStaffTabs && (
        <div className="photo-glass sticky top-0 z-30 bg-slate-50 px-2 pb-2 pt-2 sm:px-4 sm:pt-4 md:px-6">
        <header className="photo-bar flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-sm sm:px-4">
          <button
            onClick={() => setIsMobileOpen(true)}
            className="md:hidden relative grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-600 hover:bg-slate-100"
            aria-label="Open menu"
            aria-expanded={isMobileOpen}
            aria-controls="app-sidebar"
          >
            <MenuIcon />
            {(role === "customer" ? customerUnread : unreadCount + unreadNotesCount + (notificationsCount || 0) + newLeadsCount) > 0 && (
              <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-white"></span>
            )}
          </button>

          <div className={`relative min-w-0 flex-1 max-w-md ${showTicker ? "xl:max-w-[240px]" : ""}`}>
            <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4-4M11 18a7 7 0 110-14 7 7 0 010 14z" />
            </svg>
            <input
              ref={jumpRef}
              type="text"
              value={jumpQuery}
              onChange={(e) => { setJumpQuery(e.target.value); setJumpOpen(true); }}
              onFocus={() => setJumpOpen(true)}
              onBlur={() => setTimeout(() => setJumpOpen(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && jumpMatches[0]) goTo(jumpMatches[0].path);
                if (e.key === "Escape") { setJumpQuery(""); e.currentTarget.blur(); }
              }}
              placeholder="Jump to page…"
              aria-label="Jump to page"
              className="min-h-[44px] w-full rounded-xl border border-transparent bg-slate-100 py-2 pl-9 pr-3 text-base focus:border-navy-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-navy-500/30 sm:text-sm md:pr-14"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded bg-white px-1.5 py-0.5 text-[11px] text-slate-400 md:block">Ctrl K</span>
            {jumpOpen && jumpMatches.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                {jumpMatches.map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => goTo(item.path)}
                    className="flex min-h-[40px] w-full items-center rounded-lg px-3 text-left text-sm text-slate-700 hover:bg-slate-100"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {showTicker && (
            <HeaderTicker
              token={token}
              apiBase={API_BASE_URL}
              unreadSignal={notificationsCount}
              notificationsPath={notificationsItem?.path}
              navigate={navigate}
              liveOtps={liveOtps}
              otpsPath={otpsPath}
            />
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {role === "supervisor" && myQueue && (
              <Link
                to="/dashboard/supervisor/mywork"
                title="Your walk-in tokens and online bookings waiting"
                aria-label={`My queue: ${myQueue.tokens_waiting} tokens and ${myQueue.online_waiting} online bookings waiting`}
                className={`inline-flex h-11 items-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors ${
                  myQueueWaiting > 0
                    ? "border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${myQueueWaiting > 0 ? "bg-amber-500" : "bg-emerald-500"}`} aria-hidden="true" />
                <span className="hidden sm:inline">
                  {myQueueWaiting > 0
                    ? `${myQueue.tokens_waiting} waiting · ${myQueue.online_waiting} online`
                    : "Queue clear"}
                </span>
                <span className="sm:hidden">{myQueueWaiting}</span>
              </Link>
            )}
            {(role === "staff" || role === "supervisor" || role === "admin") && <UpiChip />}
            {(role === "staff" || role === "supervisor" || role === "admin") && (
              <ScreenShareChip role={role} liveScreensPath={role === "admin" ? "/dashboard/admin/livescreens" : null} />
            )}
            {showTicker && liveOtps.length > 0 && (
              <OtpPill otp={liveOtps[0]} count={liveOtps.length} onOpen={() => otpsPath && navigate(otpsPath)} />
            )}
            {quickTokenItem && (
              <Link
                to={quickTokenItem.path}
                className="inline-flex h-11 items-center gap-1.5 rounded-xl bg-navy-700 px-3 text-sm font-medium text-white transition-colors hover:bg-navy-800"
                title="New Token"
              >
                <span className="text-lg leading-none">+</span>
                <span className="hidden lg:inline">New Token</span>
              </Link>
            )}
            {quickEntryItem && (
              <Link
                to={quickEntryItem.path}
                className="hidden h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-navy-700 transition-colors hover:bg-slate-50 sm:inline-flex"
                title="Service Entry (S)"
              >
                <span className="text-lg leading-none">+</span>
                <span className="hidden lg:inline">Service Entry</span>
              </Link>
            )}
            {notificationsItem && (
              <Link
                to={notificationsItem.path}
                className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Notifications"
              >
                <NotificationsIcon />
                {notificationsCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[11px] leading-[18px] text-center border-2 border-white">
                    {notificationsCount > 99 ? '99+' : notificationsCount}
                  </span>
                )}
              </Link>
            )}
          </div>
        </header>
        </div>
        )}

        {/* Hidden scrollbar. On the phone frame pages go edge to edge: no card around them. */}
        <main className={`flex-1 min-w-0 overflow-auto main-content-scrollbar ${showStaffTabs ? `photo-phonepage bg-white ${phoneImmersive ? "" : "pb-[calc(4.5rem+env(safe-area-inset-bottom))]"}` : ""}`}>
          {showStaffTabs ? (
            <div className="min-h-full p-3">
              <Outlet />
            </div>
          ) : (
          <div className="px-2 pb-2 sm:px-4 sm:pb-4 md:px-6 md:pb-6">
            <div className="photo-sheet bg-white rounded-2xl shadow-sm p-3 sm:p-5 md:p-6 min-h-full border border-slate-200">
              <Outlet />
            </div>
          </div>
          )}
        </main>
      </div>

      {/* Phone bottom bar for staff (the "staff app"): Home, Entries, Messages, More */}
      {showStaffTabs && !phoneImmersive && (
        <nav
          aria-label="Main pages"
          className="photo-phonebar fixed inset-x-0 bottom-0 z-30 grid border-t border-navy-200 bg-navy-100 px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          style={{ gridTemplateColumns: `repeat(${phoneTabs.length}, minmax(0, 1fr))` }}
        >
          {phoneTabs.map(({ to, label, icon: TabIcon, match, badge }) => {
            const active = match(location.pathname);
            const count = badge === "messages" ? unreadCount : 0;
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? "page" : undefined}
                className="flex min-h-[52px] flex-col items-center justify-center gap-1 text-navy-900"
              >
                <span className={`relative grid h-8 w-14 place-items-center rounded-full ${active ? "bg-navy-200" : ""}`}>
                  <TabIcon className="h-5 w-5" aria-hidden="true" />
                  {count > 0 && (
                    <span className="absolute -top-0.5 right-2 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-[18px] text-white">
                      {count > 99 ? "99+" : count}
                      <span className="sr-only"> unread</span>
                    </span>
                  )}
                </span>
                <span className={`text-xs ${active ? "font-bold" : "font-medium"}`}>{label}</span>
              </Link>
            );
          })}
        </nav>
      )}

      {role?.toLowerCase() !== "customer" && <StaffChatDock />}

      {/* Hidden game room: no menu item; opened by typing "ludo" on an empty part of a page (see LudoHost) */}
      {role?.toLowerCase() !== "customer" && <LudoHost />}

      {quickEnabled && <YearRecapGate />}

      {quickEnabled && (
        <QuickServiceModal open={quickOpen} onClose={() => setQuickOpen(false)} wallets={quickWallets} />
      )}

      {/* Color definitions and custom scrollbar styles */}
      <style>{`
        .bg-navy-800 { background-color: var(--color-navy-800); }
        .bg-navy-700 { background-color: var(--color-navy-700); }
        .border-navy-700 { border-color: var(--color-navy-700); }
        .text-blue-200 { color: #bfdbfe; }
        
        /* Sidebar scrollbar - hidden by default, shows on hover */
        .custom-scrollbar {
          scrollbar-width: none; /* Firefox */
          -ms-overflow-style: none; /* IE and Edge */
        }
        
        .custom-scrollbar::-webkit-scrollbar {
          width: 0px;
          background: transparent; /* Chrome, Safari, Opera */
        }
        
        .custom-scrollbar:hover::-webkit-scrollbar {
          width: 6px;
        }
        
        .custom-scrollbar:hover::-webkit-scrollbar-track {
          background: #f1f5f9;
        }
        
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background: #cbd5e1;
          border-radius: 3px;
        }
        
        .custom-scrollbar:hover::-webkit-scrollbar-thumb:hover {
          background: #94a3b8;
        }
        
        .header-ticker-fade { animation: headerTickerFade 0.35s ease-out; }
        @keyframes headerTickerFade { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .header-ticker-fade { animation: none; } }

        /* Main content scrollbar - completely hidden */
        .main-content-scrollbar {
          scrollbar-width: none; /* Firefox */
          -ms-overflow-style: none; /* IE and Edge */
        }
        
        .main-content-scrollbar::-webkit-scrollbar {
          display: none; /* Chrome, Safari, Opera */
        }
      `}</style>
    </div>
  );
};

// ---- Top bar strip: rotates through your recent unread notifications ----
const timeAgoShort = (value) => {
  const diff = Math.max(0, Date.now() - new Date(value).getTime());
  const m = Math.floor(diff / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
};
// ---- Live OTP in the top bar (calm strip: dot, code, sender, copy) ----
const OtpCopyButton = ({ code }) => (
  <button
    type="button"
    onClick={(e) => { e.stopPropagation(); copyOtp(code); }}
    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-900"
    aria-label={`Copy OTP ${code}`}
    title="Copy"
  >
    <FiCopy className="h-4 w-4" />
  </button>
);

const OtpDot = () => <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />;

// Below the xl breakpoint the ticker is hidden, so show the newest OTP as a small pill
const OtpPill = ({ otp, count, onOpen }) => (
  <div
    role="button"
    tabIndex={0}
    onClick={onOpen}
    onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
    className="flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 pl-3 pr-1 hover:bg-slate-100 xl:hidden"
    title={`OTP from ${otp.sender || "unknown"}: ${otp.message}`}
  >
    <OtpDot />
    <span className="font-mono text-[15px] font-semibold tracking-wider text-slate-900">{otp.code || "OTP"}</span>
    {count > 1 && <span className="text-xs text-slate-500">+{count - 1}</span>}
    {otp.code && <OtpCopyButton code={otp.code} />}
  </div>
);

const HeaderTicker = ({ token, apiBase, unreadSignal, notificationsPath, navigate, liveOtps = [], otpsPath }) => {
  const [notifs, setNotifs] = useState([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  // recent notifications (same route as the Notifications page)
  useEffect(() => {
    if (!token || !apiBase) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${apiBase}/api/notifications?limit=20&device=${thisDevice()}`, { headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok) return;
        const data = await res.json();
        const list = Array.isArray(data) ? data : Array.isArray(data?.notifications) ? data.notifications : [];
        if (!cancelled) setNotifs(list);
      } catch { /* the strip simply stays empty */ }
    })();
    return () => { cancelled = true; };
  }, [token, apiBase, unreadSignal]);

  useEffect(() => {
    const onNew = (n) => showsHere(n) && setNotifs((prev) => [n, ...prev.filter((x) => x.id !== n.id)]);
    const onUpd = (n) => setNotifs((prev) => prev.map((x) => (x.id === n.id ? { ...x, ...n } : x)));
    socket.on("notification", onNew);
    socket.on("notification_updated", onUpd);
    return () => { socket.off("notification", onNew); socket.off("notification_updated", onUpd); };
  }, []);

  const items = React.useMemo(() => {
    const sorted = [...notifs].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const unread = sorted.filter((n) => !n.is_read).slice(0, 4);
    const noteItems = (unread.length ? unread : sorted.slice(0, 2)).map((n) => ({
      key: `n${n.id}`,
      title: n.title || "Notification",
      meta: [n.sender_name, timeAgoShort(n.created_at)].filter(Boolean).join(" · "),
    }));
    return noteItems;
  }, [notifs]);

  useEffect(() => { if (index >= items.length) setIndex(0); }, [items.length, index]);
  useEffect(() => {
    if (paused || items.length < 2) return undefined;
    const t = setInterval(() => setIndex((i) => (i + 1) % items.length), 5000);
    return () => clearInterval(t);
  }, [paused, items.length]);

  // A fresh OTP takes over the strip until it expires
  if (liveOtps.length > 0) {
    const otp = liveOtps[0];
    const openOtps = () => { if (otpsPath) navigate(otpsPath); };
    return (
      <div className="hidden min-w-0 flex-1 xl:block">
        <div
          role="button"
          tabIndex={0}
          onClick={openOtps}
          onKeyDown={(e) => { if (e.key === "Enter") openOtps(); }}
          className="flex h-11 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 pl-3 pr-1.5 text-left transition-colors hover:bg-slate-100"
          title={otp.message}
        >
          <OtpDot />
          <span className="shrink-0 text-sm text-slate-600">OTP</span>
          {otp.code && <span className="shrink-0 font-mono text-[15px] font-semibold tracking-wider text-slate-900">{otp.code}</span>}
          <span className="min-w-0 truncate text-xs text-slate-500">
            {[otp.sender && `from ${otp.sender}`, otpTimeLeft(otp.received_at)].filter(Boolean).join(" · ")}
          </span>
          <span className="ml-auto" />
          {liveOtps.length > 1 && <span className="shrink-0 text-xs text-slate-500">+{liveOtps.length - 1} more</span>}
          {otp.code && <OtpCopyButton code={otp.code} />}
        </div>
      </div>
    );
  }

  if (items.length === 0) return <div className="hidden min-w-0 flex-1 xl:block" />;
  const item = items[Math.min(index, items.length - 1)];
  const go = () => { if (notificationsPath) navigate(notificationsPath); };

  return (
    <div className="hidden min-w-0 flex-1 xl:block" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <button
        type="button"
        onClick={go}
        className="flex h-11 w-full min-w-0 items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-left transition-colors hover:bg-slate-100"
        title={`${item.title} — ${item.meta}`}
      >
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-navy-500/10 text-navy-700">
          <span className="block h-4 w-4 [&>svg]:h-4 [&>svg]:w-4"><NotificationsIcon /></span>
        </span>
        <span key={item.key} className="header-ticker-fade flex min-w-0 flex-1 items-baseline gap-2">
          <span className="truncate text-sm font-medium text-slate-900">{item.title}</span>
          <span className="shrink-0 whitespace-nowrap text-xs text-slate-500">{item.meta}</span>
        </span>
        {items.length > 1 && (
          <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
            {items.map((it, i) => (
              <span key={it.key} className={`h-1.5 rounded-full transition-all ${i === index ? "w-3 bg-navy-700" : "w-1.5 bg-slate-300"}`} />
            ))}
          </span>
        )}
      </button>
    </div>
  );
};

// Staff photo when there is one, otherwise the initials
const UserAvatar = ({ photo, initials }) => {
  const [failed, setFailed] = useState(false);
  if (photo && !failed) {
    return <img src={photo} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} />;
  }
  return <>{initials}</>;
};

// Toggle Icons
const CollapseIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
  </svg>
);

const CloseIcon = () => (
  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
  </svg>
);

const MenuIcon = () => (
  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);

const ExpandIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
  </svg>
);

// Icon Factory
const createIcon = (paths) => ({ isActive = false, isCollapsed = false }) => (
  <svg 
    className={isCollapsed ? "w-6 h-6" : "w-5 h-5"} 
    fill="none" 
    stroke="currentColor" 
    viewBox="0 0 24 24"
  >
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={isActive ? 2.2 : 1.8} d={paths} />
  </svg>
);

// Messenger Icon with Badge (special component that shows unread count)
const MessengerIconWithBadge = ({ isActive = false, isCollapsed = false, unreadCount = 0 }) => (
  <div className="relative inline-block">
    <svg 
      className={isCollapsed ? "w-6 h-6" : "w-5 h-5"} 
      fill="none" 
      stroke="currentColor" 
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={isActive ? 2.2 : 1.8} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
    </svg>
    {unreadCount > 0 && (
      <span className={`absolute ${
        isCollapsed ? '-top-2 -right-2' : '-top-2 -right-3'
      } bg-red-500 text-white text-xs rounded-full min-w-[18px] h-[18px] 
      flex items-center justify-center px-1 border-2 border-white z-10`}>
        {unreadCount > 99 ? '99+' : unreadCount}
      </span>
    )}
  </div>
);

// Notes Icon with Badge
const NotesIconWithBadge = ({ isActive = false, isCollapsed = false, unreadCount = 0 }) => (
  <div className="relative inline-block">
    <svg 
      className={isCollapsed ? "w-6 h-6" : "w-5 h-5"} 
      fill="none" 
      stroke="currentColor" 
      viewBox="0 0 24 24"
    >
      {/* This is the exact path from your NotesIcon */}
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={isActive ? 2.2 : 1.8} d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8" />
    </svg>
    {unreadCount > 0 && (
      <span className={`absolute ${
        isCollapsed ? '-top-2 -right-2' : '-top-2 -right-3'
      } bg-red-500 text-white text-xs rounded-full min-w-[18px] h-[18px] 
      flex items-center justify-center px-1 border-2 border-white z-10`}>
        {unreadCount > 99 ? '99+' : unreadCount}
      </span>
    )}
  </div>
);

// Notifications Icon with Badge
const NotificationsIconWithBadge = ({ isActive = false, isCollapsed = false, unreadCount = 0 }) => (
  <div className="relative inline-block">
    <svg 
      className={isCollapsed ? "w-6 h-6" : "w-5 h-5"} 
      fill="none" 
      stroke="currentColor" 
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={isActive ? 2.2 : 1.8} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
    </svg>
    {unreadCount > 0 && (
      <span className={`absolute ${
        isCollapsed ? '-top-2 -right-2' : '-top-2 -right-3'
      } bg-red-500 text-white text-xs rounded-full min-w-[18px] h-[18px] 
      flex items-center justify-center px-1 border-2 border-white z-10`}>
        {unreadCount > 99 ? '99+' : unreadCount}
      </span>
    )}
  </div>
);

// Leads Icon with Badge (new leads waiting for a reply)
const LeadsIconWithBadge = ({ isActive = false, isCollapsed = false, unreadCount = 0 }) => (
  <div className="relative inline-block">
    <svg
      className={isCollapsed ? "w-6 h-6" : "w-5 h-5"}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={isActive ? 2.2 : 1.8} d="M3 4h18l-7 8.5V19l-4 2v-8.5L3 4z" />
    </svg>
    {unreadCount > 0 && (
      <span className={`absolute ${
        isCollapsed ? '-top-2 -right-2' : '-top-2 -right-3'
      } bg-red-500 text-white text-xs rounded-full min-w-[18px] h-[18px]
      flex items-center justify-center px-1 border-2 border-white z-10`}>
        {unreadCount > 99 ? '99+' : unreadCount}
      </span>
    )}
  </div>
);

// Icon Definitions
const MessengerIcon = createIcon("M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z");
const DashboardIcon = createIcon("M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6");
const EventsIcon = createIcon(`M8 7V3m8 4V3m-9 8h10 M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z M12 16h.01 M12 12h.01 M12 20h.01`);
const CentreIcon = createIcon("M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 8v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4");
const UsersIcon = createIcon("M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z");
const WalletIcon = createIcon("M3 10h18M7 15h1m2 0h1m-1 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z");
const ServicesIcon = createIcon("M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z");
const SalaryIcon = createIcon("M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z");
const SalaryAttendanceIcon = createIcon("M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z M12 11v5m0 0l-2-2m2 2l2-2");
const ExpenseManagementIcon = createIcon("M8 4H6a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2V6a2 2 0 00-2-2h-2M8 4v2h8V4M8 4a2 2 0 012-2h4a2 2 0 012 2 M12 8v8 M10 10l2-2 2 2 M10 14l2 2 2-2");
const CampaignIcon = createIcon("M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z");
const SettingsIcon = createIcon("M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z");
const ReportsIcon = createIcon("M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z");
const TasksIcon = createIcon("M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2");
const NotesIcon = createIcon(`M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8`);
const CalendarIcon = createIcon("M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z");
const ChartIcon = createIcon("M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z");
const TeamIcon = createIcon("M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z");
const ApprovalIcon = createIcon("M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z");
const AnalyticsIcon = createIcon("M16 8v8m-4-5v5m-4-2v2m-2 4h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z");
const ProfileIcon = createIcon("M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z");
const LogoutIcon = createIcon("M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1");
const ServiceEntryIcon = createIcon("M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z");
const ExpenseEntryIcon = createIcon("M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z");
const PendingPaymentIcon = createIcon("M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 15h-2v-2h2v2zm0-4h-2V7h2v6zM9.5 10.5h5v2h-5z");
const NotificationsIcon = createIcon("M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9");
const TokenGeneratorIcon = createIcon("M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z");
const TrackServiceIcon = createIcon("M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7");
const CustomersIcon = createIcon("M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z");
// A computer with a phone in front of it
const PhoneDeskIcon = createIcon("M12 16H5a2 2 0 01-2-2V6a2 2 0 012-2h13a2 2 0 012 2M8 20h4m-2-4v4M17 10h3a1 1 0 011 1v8a1 1 0 01-1 1h-3a1 1 0 01-1-1v-8a1 1 0 011-1zm1.5 7.5h.01");
// A cloud with an arrow going up
const CustomerUploadIcon = createIcon("M7 16a4 4 0 01-.88-7.9A5 5 0 1115.9 6h.1a5 5 0 011 9.9M9 13l3-3m0 0l3 3m-3-3v11");
const ServiceLogsIcon = createIcon("M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01");
const BillsIcon = createIcon("M9 14l6-6M9.5 8.5h.01M14.5 13.5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z");
const KnowledgeHubIcon = createIcon("M12 2a7 7 0 00-4 12.74V17a1 1 0 001 1h6a1 1 0 001-1v-2.26A7 7 0 0012 2zm-2 18h4m-3 2h2");
const LiveScreensIcon = createIcon("M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z");
export default DashboardLayout;
