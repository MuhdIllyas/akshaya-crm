import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { ToastContainer, toast } from "react-toastify";
import { FiAlertCircle, FiAlertTriangle, FiCheck, FiInfo, FiCopy } from "react-icons/fi";
import "react-toastify/dist/ReactToastify.css";
import { socket , connectSocket, disconnectSocket } from "@/services/socket";
import { copyOtp, playOtpChime } from "@/utils/otpAlert";
import { getAlertSettings } from "@/utils/alertSettings";
// Attaches the online-status listeners before the socket connects.
import "@/components/staff/staffDirectory";
import DashboardLayout from "./layouts/DashboardLayout";
import PortalEntry from "./pages/PortalEntry";
import Logout from "./pages/Logout";
import DefaultOrgRoute from "./tenancy/DefaultOrgRoute";
import PlatformLogin from "./pages/platform/PlatformLogin";
import PlatformAdmin from "./pages/platform/PlatformAdmin";
import AdminDashboard from "./pages/AdminDashboard";
import StaffDashboard from "./pages/StaffDashboard";
import SupervisorAccounts from "./pages/supervisor/SupervisorAccounts";
import SupervisorEntries from "./pages/supervisor/SupervisorEntries";
import SupervisorHome from "./pages/supervisor/SupervisorHome";
import AdminHome from "./pages/admin/AdminHome";
import SuperadminHome from "./pages/superadmin/SuperadminHome";
import PhoneMore from "./pages/PhoneMore";
import CloseDay from "./pages/accounts/CloseDay";
import WalletCount from "./pages/accounts/WalletCount";
import StaffPhonesPage from "./pages/StaffPhonesPage";
import TasksEntry from "./pages/TasksEntry";
import SupervisorDashboard from "./pages/SupervisorDashboard";
import SupervisorWorkStrip from "./components/SupervisorWorkStrip";
import SuperadminDashboard from "./pages/SuperadminDashboard";
import CalendarPage from "./pages/CalendarEntry";
import StaffManagement from "./pages/admin/StaffManagement";
import StaffProfile from "./pages/admin/StaffProfile";
import EditStaffForm from "./components/EditStaffForm";
import WalletManagement from "./pages/admin/wallet/WalletManagement";
import WalletActivity from "./pages/admin/wallet/WalletActivity";
import ServiceManagement from "./pages/admin/service/ServiceManagement";
import ExpiryReview from "./pages/admin/ExpiryReview";
import AgentSummary from "./pages/admin/AgentSummary";
import Bills from "./pages/bills/Bills";
import PassportEmails from "./pages/admin/PassportEmails";
import PassportEmailLinks from "./pages/staff/PassportEmailLinks";
import ServiceLogs from "./pages/admin/ServiceLogs";
import AdminTokenManagement from "./pages/admin/AdminTokenManagement";
import AdminAttendance from './pages/admin/AdminAttendance';
import AdminExpenseManagement from "./pages/admin/AdminExpenseManagement";
import AdminReports from './pages/reports/AdminReports';
import { AdminEntriesPage, AdminReportsPage, SuperadminReportsPage } from './pages/admin/AdminPhonePages';
import CentreManagement from "./pages/superadmin/CentreManagement";
import SuperadminStaffManagement from './pages/superadmin/SuperadminStaffManagement';
import WalletManagementSuperAdmin from './pages/superadmin/WalletManagementSuperAdmin';
import ServiceManagementSuperAdmin from './pages/superadmin/ServiceManagementSuperAdmin';
import SuperadminServiceLogs from './pages/superadmin/SuperadminServiceLogs';
import AttendanceSuperAdmin from './pages/superadmin/AttendanceSuperAdmin';
import CampaignManagementSuperAdmin from './pages/superadmin/CampaignManagementSuperAdmin';
import Messenger from './pages/superadmin/MessengerPage';
import CommunicationSettings from './pages/superadmin/CommunicationSettings';
import TeamManagement from "./pages/team/TeamManagement";
import TokenGenerator from "./pages/staff/TokenGenerator";
import NotesPage from "./pages/notes/NotesEntry";
import CampaignTokenManagementStaff from "./pages/staff/CampaignTokenManagementStaff";
import ServiceWorkspace from './components/ServiceWorkspace';
import StaffPerformance from './pages/staff/StaffPerformance';
import StaffAttendance from "./pages/staff/StaffAttendancePage";
import StaffHome from "./pages/staff/StaffHome";
import StaffMore from "./pages/staff/StaffMore";
import StaffQuickEntry from "./pages/staff/StaffQuickEntry";
import StaffFlaggedEntry from "./pages/staff/StaffFlaggedEntry";
import StaffMobileEntry from "./pages/staff/StaffMobileEntry";
import StaffScan from "./pages/staff/StaffScan";
import StaffScans from "./pages/staff/StaffScans";
import StaffSign from "./pages/staff/StaffSign";
import StaffPhoto from "./pages/staff/StaffPhoto";
import StaffCustomerUpload from "./pages/staff/StaffCustomerUpload";
import PublicUpload from "./pages/PublicUpload";
import ServiceEntry from "./pages/staff/ServiceEntry";
import Leads from "./pages/leads/Leads";
import LiveScreens from "./pages/screens/LiveScreens";
import ServiceRequirementsPrint from './pages/staff/ServiceRequirementsPrint';
import ExpenseEntry from "./pages/staff/ExpenseEntryPage";
import StaffTeamDashboard from "./pages/staff/StaffTeamDashboard";
import PendingPayments from "./pages/staff/PendingPaymentsPage";
import TrackService from "./pages/staff/TrackServiceEntry";
import MyProfile from "./pages/staff/MyProfile";
import AllEntries from './pages/AllEntries';
import StaffEntries from './pages/staff/StaffEntries';
import CustomerProfileSystem from './pages/CustomersEntry';
import CampaignManagement from "./pages/campaign/CampaignManagement";
import axios from "axios";
import Login from "./pages/Login";
import Home from "./pages/Home";

// Self Service Print Portal
import SelfServicePrint from './pages/printing/SelfServicePrint';
import AdminSettings from './pages/admin/AdminSettings';

//Operations Hub
import OperationsHub from './pages/operationshub/OperationsHub';

//Notification Page
import NotificationsPage from './pages/notifications/NotificationsEntry';
import { NotificationProvider } from './context/NotificationContext';
import { useTheme } from './context/ThemeContext';

//Analytics Page
import ReportsSection from './pages/ReportsSection';

import CustomerRegistration from './pages/CustomerRegistration';
import CustomerDashboard from './pages/customers/CustomerDashboard';
import CustomerMyServices from './pages/customers/MyServices';
import CustomerChat from './pages/customers/CustomerChat';
import ChooseCentre from './pages/customers/ChooseCentre';
import { fetchCustomerPortalContext } from './tenancy/centres';
import CustomerMyDocuments from './pages/customers/MyDocuments';
import CustomerProfile from './pages/customers/CustomerProfile';
import ContinueApplication from './components/ContinueApplication';
import ConfirmationPage from './components/ConfirmationPage';
import ViewServiceDetails from './components/ViewServiceDetails';

//Public Pages
import PublicReview from './components/PublicReview';
import PublicTrackingPage from './pages/PublicTrackingPage';
import AadhaarDocu from './pages/AadhaarDocu';
import Contact from './pages/Contact';

// ---------------------------------------------------------------------
// Protected Route Component (FIXED - No toasts, no retry logic)
// ---------------------------------------------------------------------
const ProtectedRoute = ({ allowedRoles, children }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(null);
  const { adoptAccountColourTheme } = useTheme();
  const token = localStorage.getItem("token")?.trim();
  const role = localStorage.getItem("role")?.trim()?.toLowerCase();

  useEffect(() => {
    const verifyToken = async () => {
      if (!token) {
        console.log("ProtectedRoute: No token found in localStorage");
        setIsAuthenticated(false);
        return;
      }

      try {
        const response = await axios.get(`${import.meta.env.VITE_API_URL}/api/auth/verify`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        console.log("ProtectedRoute: Token verification successful");
        // Follow the colour theme saved on the account (staff may have changed it on another computer)
        if (role !== "customer") adoptAccountColourTheme(response.data);
        
        // Check role permissions
        if (allowedRoles && !allowedRoles.includes(role)) {
          console.warn(`ProtectedRoute: Role ${role} not allowed. Allowed roles: ${allowedRoles}`);
          setIsAuthenticated(false);
          return;
        }
        
        setIsAuthenticated(true);
        connectSocket(token); // Connect socket after successful verification
      } catch (err) {
        console.warn("ProtectedRoute: Token verification failed - Session expired");
        disconnectSocket(); // Disconnect socket on failed verification
        setIsAuthenticated(false);
      }
    };
    
    verifyToken();
  }, [token, role, allowedRoles, adoptAccountColourTheme]);

  // Loading state
  if (isAuthenticated === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="flex items-center justify-center">
          <svg className="animate-spin h-8 w-8 text-navy-600 mr-2" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            ></path>
          </svg>
          <span className="text-gray-600">Verifying session...</span>
        </div>
      </div>
    );
  }

  // Redirect with state for Login page to handle toast
  if (!isAuthenticated || !token) {
    console.log("ProtectedRoute: Redirecting to /login due to no authentication");
    return <Navigate to="/login" replace state={{ reason: "session_expired" }} />;
  }

  return children ? children : <Outlet />;
};

// ---------------------------------------------------------------------
// Customer Protected Route Component (FIXED - No toasts)
// ---------------------------------------------------------------------
const CustomerProtectedRoute = ({ children }) => {
  const [isAuthenticated, setIsAuthenticated] = useState(null);
  // The token that still has to choose a centre (per-centre portal). Tied to the
  // token so a new session (after choosing) isn't sent back by the old answer.
  const [needsCentreFor, setNeedsCentreFor] = useState(null);
  const customerToken = localStorage.getItem("customer_token");
  const location = useLocation();

  useEffect(() => {
    const verifyCustomerToken = async () => {
      if (!customerToken) {
        console.log("CustomerProtectedRoute: No customer token found");
        setIsAuthenticated(false);
        return;
      }

      try {
        await axios.get(`${import.meta.env.VITE_API_URL}/api/customer/verify`, {
          headers: { Authorization: `Bearer ${customerToken}` },
        });
        console.log("CustomerProtectedRoute: Token verification successful");
        // Per-centre portal: they must be working at one of their centres.
        try {
          const ctx = await fetchCustomerPortalContext();
          setNeedsCentreFor(ctx.needs_centre ? customerToken : null);
        } catch {
          setNeedsCentreFor(null); // older server: no centres to choose
        }
        setIsAuthenticated(true);
      } catch (err) {
        console.warn("CustomerProtectedRoute: Token verification failed - Session expired");
        // Don't show toast here - will be handled by Login page via state
        setIsAuthenticated(false);
      }
    };
    
    verifyCustomerToken();
  }, [customerToken]);

  if (isAuthenticated === null) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="flex items-center justify-center">
          <svg className="animate-spin h-8 w-8 text-navy-600 mr-2" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            ></path>
          </svg>
          <span className="text-gray-600">Verifying session...</span>
        </div>
      </div>
    );
  }

  // Redirect with state for Login page to handle toast
  if (!isAuthenticated || !customerToken) {
    return <Navigate to="/login" replace state={{ reason: "customer_session_expired" }} />;
  }

  if (needsCentreFor && needsCentreFor === customerToken && location.pathname !== "/customer/choose-centre") {
    return <Navigate to="/customer/choose-centre" replace />;
  }

  return children;
};

// ---------------------------------------------------------------------
// Main App Component
// ---------------------------------------------------------------------
const TOAST_ICONS = { success: FiCheck, error: FiAlertCircle, warning: FiAlertTriangle };

const toastIcon = ({ type, isLoading }) => {
  if (isLoading) return <div className="Toastify__spinner" />;
  const Icon = TOAST_ICONS[type] || FiInfo;
  return <Icon aria-hidden="true" />;
};

const App = () => {
  const { isDark } = useTheme();

  // OTPs from the companion phone: a toast with the code, a Copy button and a chime.
  // (They are not chat messages or notifications, so nothing is left unread.)
  // Only the latest OTP is shown: a new one replaces the old toast instead of
  // stacking (the top-bar OTP strip lists all of them). My Profile → Alerts
  // can switch the pop-up or the chime off.
  useEffect(() => {
    if (!socket) return;
    let shownId = null;
    let recent = []; // arrival times, for "+2 more"

    const handleOtp = (otp) => {
      const alerts = getAlertSettings();
      if (alerts.sound) playOtpChime();
      if (!alerts.otpPopup) return;
      const now = Date.now();
      recent = [...recent.filter((t) => now - t < (otp.live_minutes || 10) * 60000), now];
      const more = recent.length - 1;
      if (shownId) toast.dismiss(shownId);
      shownId = `otp-${otp.id}`;
      // Styled like the OTP strip in the top bar: orange dot, code, sender, outline Copy
      toast.warning(
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <strong className="text-[13px] font-normal text-slate-600">OTP</strong>
              {otp.code
                ? <span className="font-mono text-lg font-semibold tracking-wider text-[var(--toast-title)]">{otp.code}</span>
                : <span className="truncate text-sm text-[var(--toast-title)]">{otp.message}</span>}
            </div>
            <div className="truncate text-xs text-[var(--toast-text)]" title={otp.message}>
              {[otp.sender, `${otp.live_minutes || 10} min left`, more > 0 && `+${more} more`].filter(Boolean).join(" · ")}
            </div>
          </div>
          {otp.code && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); copyOtp(otp.code); }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FiCopy className="h-3.5 w-3.5" /> Copy
            </button>
          )}
        </div>,
        { autoClose: 8000, toastId: shownId, closeOnClick: false, className: "otp-toast" }
      );
    };

    socket.on("centre_otp", handleOtp);
    return () => {
      socket.off("centre_otp", handleOtp);
    };
  }, []);

  return (
    <NotificationProvider>
      <ToastContainer
        position="top-right"
        autoClose={5000}
        hideProgressBar={false}
        newestOnTop={true}
        closeOnClick
        rtl={false}
        pauseOnFocusLoss
        draggable
        pauseOnHover
        theme={isDark ? "dark" : "light"}
        icon={toastIcon}
        style={{ zIndex: 999999 }}
      />
      <Routes>
        {/* 1. CORE PUBLIC ROUTES */}
        {/* Make the Home page the true root of your website */}
        <Route path="/" element={<Home />} />
        
        {/* Optional: If anyone has bookmarked /home, push them to the root */}
        <Route path="/home" element={<Navigate to="/" replace />} />

        {/* 2. AUTH & PUBLIC SERVICES */}
        <Route path="/login" element={<DefaultOrgRoute path="login"><Login /></DefaultOrgRoute>} />
        {/* Signs out and opens the organization's own login */}
        <Route path="/logout" element={<Logout />} />
        {/* A business's own portal link: /portal/<slug>/login, /portal/<slug>/customer/register … */}
        <Route path="/portal/:slug/*" element={<PortalEntry />} />
        {/* Platform admin (software owner): organizations, plans, billing */}
        <Route path="/platform/login" element={<PlatformLogin />} />
        <Route path="/platform" element={<PlatformAdmin />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="/aadhaar-docufinder" element={<AadhaarDocu />} />
        <Route path="/customer/register" element={<DefaultOrgRoute path="customer/register"><CustomerRegistration /></DefaultOrgRoute>} />
        
        {/* 3. DYNAMIC PUBLIC PAGES */}
        <Route path="/review/:token" element={<PublicReview />} />
        <Route path="/track/:trackingId" element={<PublicTrackingPage />} />
        {/* Customer upload: a customer sends documents from their own phone, by a staff member's link */}
        <Route path="/upload/:token" element={<PublicUpload />} />
        <Route path="/print" element={<SelfServicePrint />} />

        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<DashboardLayout />}>
            <Route index element={<Navigate to={`/dashboard/${localStorage.getItem("role")?.trim()?.toLowerCase() || "staff"}`} replace />} />
            <Route path="superadmin" element={<ProtectedRoute allowedRoles={["superadmin"]}><SuperadminHome /></ProtectedRoute>} />
            <Route path="superadmin/more" element={<ProtectedRoute allowedRoles={["superadmin"]}><PhoneMore /></ProtectedRoute>} />
            <Route path="admin" element={<ProtectedRoute allowedRoles={["admin"]}><AdminHome /></ProtectedRoute>} />
            <Route path="admin/close-day" element={<ProtectedRoute allowedRoles={["admin"]}><CloseDay /></ProtectedRoute>} />
            <Route path="admin/wallet-count" element={<ProtectedRoute allowedRoles={["admin"]}><WalletCount /></ProtectedRoute>} />
            <Route path="admin/staff-phones" element={<ProtectedRoute allowedRoles={["admin"]}><StaffPhonesPage /></ProtectedRoute>} />
            <Route path="admin/more" element={<ProtectedRoute allowedRoles={["admin"]}><PhoneMore /></ProtectedRoute>} />
            <Route path="staff" element={<ProtectedRoute allowedRoles={["staff"]}><StaffHome /></ProtectedRoute>} />
            <Route path="staff/more" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffMore /></ProtectedRoute>} />
            {/* Phone entry form, and an entry the supervisor sent back */}
            <Route path="staff/new-entry" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffQuickEntry /></ProtectedRoute>} />
            <Route path="staff/entry/:id" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffMobileEntry /></ProtectedRoute>} />
            <Route path="staff/flagged/:flagId" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffFlaggedEntry /></ProtectedRoute>} />
            {/* Supervisor home: centre accounts first, then their own work */}
            <Route path="supervisor" element={<ProtectedRoute allowedRoles={["supervisor"]}><SupervisorHome /></ProtectedRoute>} />
            {/* Closing the day in three steps, made for a phone */}
            <Route path="supervisor/close-day" element={<ProtectedRoute allowedRoles={["supervisor"]}><CloseDay /></ProtectedRoute>} />
            <Route path="supervisor/wallet-count" element={<ProtectedRoute allowedRoles={["supervisor"]}><WalletCount /></ProtectedRoute>} />
            <Route path="supervisor/staff-phones" element={<ProtectedRoute allowedRoles={["supervisor"]}><StaffPhonesPage /></ProtectedRoute>} />
            <Route path="supervisor/accounts" element={<ProtectedRoute allowedRoles={["supervisor"]}><SupervisorAccounts /></ProtectedRoute>} />
            {/* Scan to desk: scan on the phone, pick it up on the computer */}
            <Route path="staff/scan" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffScan /></ProtectedRoute>} />
            <Route path="staff/scans" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffScans /></ProtectedRoute>} />
            {/* Phone <-> desk: signature and passport photo from the phone, customers' own uploads */}
            <Route path="staff/sign" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffSign /></ProtectedRoute>} />
            <Route path="staff/photo" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffPhoto /></ProtectedRoute>} />
            <Route path="staff/customer-upload" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffCustomerUpload /></ProtectedRoute>} />
            {/* The supervisor's own staff dashboard (token queue, online work, punch in) */}
            <Route path="supervisor/mywork" element={<ProtectedRoute allowedRoles={["supervisor"]}><StaffDashboard bannerSlot={<SupervisorWorkStrip />} /></ProtectedRoute>} />
            <Route path="supervisor/expenses" element={<ProtectedRoute allowedRoles={["supervisor"]}><AdminExpenseManagement /></ProtectedRoute>} />
            <Route path="supervisor/settings" element={<ProtectedRoute allowedRoles={["supervisor"]}><AdminSettings /></ProtectedRoute>} />
            {/* The day's entries for the whole centre, with the staff collection summary and charge checks (replaces Service Logs) */}
            <Route path="supervisor/entries" element={<ProtectedRoute allowedRoles={["supervisor"]}><SupervisorEntries /></ProtectedRoute>} />

            {/* Unified My Profile route for staff, admin, superadmin */}
            <Route
              path="my-profile"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><MyProfile /></ProtectedRoute>}
            />

            <Route
              path="admin/calendar"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><CalendarPage /></ProtectedRoute>}
            />

            <Route
              path="admin/notes"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><NotesPage /></ProtectedRoute>}
            />

            <Route
              path="admin/staff"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><StaffManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/staff/:id"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><StaffProfile /></ProtectedRoute>}
            />
            <Route
              path="admin/staff/edit/:id"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><EditStaffForm /></ProtectedRoute>}
            />
            <Route
              path="admin/wallets"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><WalletManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/wallets/:walletId"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><WalletActivity /></ProtectedRoute>}
            />
            <Route
              path="admin/services"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><ServiceManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/expiry-review"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><ExpiryReview /></ProtectedRoute>}
            />
            <Route
              path="admin/agent-summary"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AgentSummary /></ProtectedRoute>}
            />
            <Route
              path="admin/passport-emails"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><PassportEmails /></ProtectedRoute>}
            />
            <Route
              path="admin/servicelogs"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AdminEntriesPage /></ProtectedRoute>}
            />
            <Route
              path="admin/messenger"
              element={<ProtectedRoute allowedRoles={["admin"]}><Messenger /></ProtectedRoute>}
            />
            <Route
              path="admin/leads"
              element={<ProtectedRoute allowedRoles={["admin"]}><Leads /></ProtectedRoute>}
            />
            <Route
              path="admin/livescreens"
              element={<ProtectedRoute allowedRoles={["admin"]}><LiveScreens /></ProtectedRoute>}
            />
            <Route
              path="admin/operationshub"
              element={<ProtectedRoute allowedRoles={["admin", "supervisor"]}><OperationsHub /></ProtectedRoute>}
            />
            <Route
              path="admin/operationshub/:serviceId"
              element={<ProtectedRoute allowedRoles={["admin", "supervisor"]}><OperationsHub /></ProtectedRoute>}
            />
            <Route
              path="admin/notifications"
              element={<ProtectedRoute allowedRoles={["admin"]}><NotificationsPage /></ProtectedRoute>}
            />
            <Route
              path="admin/token"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AdminTokenManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/attendancemanagement"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AdminAttendance /></ProtectedRoute>}
            />
            <Route
              path="admin/expensemanagement"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AdminExpenseManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/teams"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><TeamManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/campaigns"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><CampaignManagement /></ProtectedRoute>}
            />
            <Route
              path="admin/settings"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AdminSettings /></ProtectedRoute>}
            />
            <Route
              path="admin/reports"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><AdminReportsPage /></ProtectedRoute>}
            />
            <Route
              path="admin/analytics"
              element={<ProtectedRoute allowedRoles={["admin", "superadmin"]}><ReportsSection /></ProtectedRoute>}
            />
            <Route
              path="superadmin/centremanagement"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><CentreManagement /></ProtectedRoute>}
            />
            <Route
              path="superadmin/calendar"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><CalendarPage /></ProtectedRoute>}
            />
            <Route
              path="superadmin/notes"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><NotesPage /></ProtectedRoute>}
            />
            <Route
              path="superadmin/staffmanagement"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><SuperadminStaffManagement /></ProtectedRoute>}
            />
            <Route
              path="superadmin/walletmanagement"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><WalletManagementSuperAdmin /></ProtectedRoute>}
            />
            <Route
              path="superadmin/servicemanagement"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><ServiceManagementSuperAdmin /></ProtectedRoute>}
            />
            <Route
              path="superadmin/documenttypes"
              element={<Navigate to="/dashboard/superadmin/servicemanagement?tab=documents" replace />}
            />
            <Route
              path="superadmin/servicelogs"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><SuperadminServiceLogs /></ProtectedRoute>}
            />
            <Route
              path="superadmin/attendance"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><AttendanceSuperAdmin /></ProtectedRoute>}
            />
            <Route
              path="superadmin/expensemanagement"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><AdminExpenseManagement /></ProtectedRoute>}
            />
            <Route
              path="superadmin/teams"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><TeamManagement /></ProtectedRoute>}
            />
            <Route
              path="superadmin/reports"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><SuperadminReportsPage /></ProtectedRoute>}
            />
            <Route
              path="superadmin/analytics"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><ReportsSection /></ProtectedRoute>}
            />
            <Route
              path="superadmin/messenger"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><Messenger /></ProtectedRoute>}
            />
            <Route
              path="superadmin/leads"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><Leads /></ProtectedRoute>}
            />
            <Route
              path="superadmin/livescreens"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><LiveScreens /></ProtectedRoute>}
            />
            <Route
              path="superadmin/operationshub"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><OperationsHub /></ProtectedRoute>}
            />
            {/* Operations Hub: direct links to a service (e.g. /operationshub/49) */}
            <Route
              path="superadmin/operationshub/:serviceId"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><OperationsHub /></ProtectedRoute>}
            />
            <Route
              path="superadmin/notifications"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><NotificationsPage /></ProtectedRoute>}
            />
            <Route
              path="superadmin/campaigns"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><CampaignManagementSuperAdmin /></ProtectedRoute>}
            />  
            <Route
              path="superadmin/settings"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><CommunicationSettings /></ProtectedRoute>}
            />
            <Route
              path="staff/token"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><TokenGenerator /></ProtectedRoute>}
            />
            <Route
              path="staff/campaigns"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><CampaignTokenManagementStaff /></ProtectedRoute>}
            />
            <Route
              path="staff/calendar"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><CalendarPage /></ProtectedRoute>}
            />
            {/* Tasks: a phone screen below 768 px; on a computer they live in Messenger → Tasks */}
            {/* My checks (a tab of Service Tracking): one person's own part of the Agent Summary */}
            <Route path="staff/bills" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><Bills /></ProtectedRoute>} />
            <Route path="admin/bills" element={<ProtectedRoute allowedRoles={["admin"]}><Bills /></ProtectedRoute>} />
            <Route path="staff/track_service/my-checks" element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><AgentSummary mine /></ProtectedRoute>} />
            <Route path="supervisor/agent-summary" element={<ProtectedRoute allowedRoles={["supervisor"]}><AgentSummary /></ProtectedRoute>} />
            <Route
              path="staff/tasks"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><TasksEntry /></ProtectedRoute>}
            />
            <Route path="admin/tasks" element={<ProtectedRoute allowedRoles={["admin"]}><TasksEntry /></ProtectedRoute>} />
            <Route path="superadmin/tasks" element={<ProtectedRoute allowedRoles={["superadmin"]}><TasksEntry /></ProtectedRoute>} />
            <Route
              path="staff/notes"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><NotesPage /></ProtectedRoute>}
            />
            <Route
              path="staff/performance"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffPerformance /></ProtectedRoute>}
            />
            <Route
              path="staff/attendance"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffAttendance /></ProtectedRoute>}
            />
            <Route
              path="staff/service_entry"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><ServiceEntry /></ProtectedRoute>}
            />
            <Route
              path="staff/leads"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><Leads /></ProtectedRoute>}
            />
            <Route
              path="staff/service_checklist"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><ServiceRequirementsPrint /></ProtectedRoute>}
            />
            <Route
              path="staff/token/:tokenId/service"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><ServiceEntry /></ProtectedRoute>}
            />
            <Route
              path="staff/online-service/:customerServiceId"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><ServiceEntry /></ProtectedRoute>}
            />
            <Route
              path="staff/all-entries"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffEntries /></ProtectedRoute>}
            />
            <Route
              path="staff/expense_entry"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><ExpenseEntry /></ProtectedRoute>}
            />
            <Route
              path="staff/pending_payments"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><PendingPayments /></ProtectedRoute>}
            />
            <Route
              path="staff/teams"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><StaffTeamDashboard /></ProtectedRoute>}
            />
            <Route
              path="staff/notifications"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><NotificationsPage /></ProtectedRoute>}
            />
            <Route
              path="staff/messenger"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><Messenger /></ProtectedRoute>}
            />
            <Route
              path="staff/operationshub"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><OperationsHub /></ProtectedRoute>}
            />
            {/* Operations Hub: direct links to a service (e.g. /operationshub/49) */}
            <Route
              path="staff/operationshub/:serviceId"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><OperationsHub /></ProtectedRoute>}
            />
            <Route
              path="staff/track_service"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><TrackService /></ProtectedRoute>}
            />
            <Route
              path="staff/track_service/passport-emails"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><PassportEmailLinks /></ProtectedRoute>}
            />
            <Route
              path="staff/track_service/:id"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><TrackService /></ProtectedRoute>}
            />
            <Route
              path="staff/service-workspace/:selectedServiceId"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor"]}><ServiceWorkspace /></ProtectedRoute>}
            />
            <Route
              path="staff/customers"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><CustomerProfileSystem /></ProtectedRoute>}
            />
            <Route
              path="staff/customers/:customerId"
              element={<ProtectedRoute allowedRoles={["staff", "supervisor", "admin", "superadmin"]}><CustomerProfileSystem /></ProtectedRoute>}
            />
            {/* Same customers page under each role's own path (see utils/customersPath) */}
            <Route
              path="admin/customers"
              element={<ProtectedRoute allowedRoles={["admin"]}><CustomerProfileSystem /></ProtectedRoute>}
            />
            <Route
              path="admin/customers/:customerId"
              element={<ProtectedRoute allowedRoles={["admin"]}><CustomerProfileSystem /></ProtectedRoute>}
            />
            <Route
              path="superadmin/customers"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><CustomerProfileSystem /></ProtectedRoute>}
            />
            <Route
              path="superadmin/customers/:customerId"
              element={<ProtectedRoute allowedRoles={["superadmin"]}><CustomerProfileSystem /></ProtectedRoute>}
            />
          </Route>
        </Route>

        {/* Customer Protected Routes (separate from staff/admin) */}
        <Route element={<DashboardLayout />}>
          <Route
            path="/customer/dashboard"
            element={<CustomerProtectedRoute><CustomerDashboard /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/myservices"
            element={<CustomerProtectedRoute><CustomerMyServices /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/myservices/continue/:id"
            element={<CustomerProtectedRoute><ContinueApplication /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/myservices/:id/documents"
            element={<CustomerProtectedRoute><ContinueApplication /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/myservices/:id/confirmation"
            element={<CustomerProtectedRoute><ConfirmationPage /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/myservices/:id/timeline"
            element={<CustomerProtectedRoute><ViewServiceDetails /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/mydocuments"
            element={<CustomerProtectedRoute><CustomerMyDocuments /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/myprofile"
            element={<CustomerProtectedRoute><CustomerProfile /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/messages"
            element={<CustomerProtectedRoute><CustomerChat /></CustomerProtectedRoute>}
          />
          <Route
            path="/customer/choose-centre"
            element={<CustomerProtectedRoute><ChooseCentre /></CustomerProtectedRoute>}
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </NotificationProvider>
  );
};

export default App;
