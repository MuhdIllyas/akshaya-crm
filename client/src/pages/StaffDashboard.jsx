import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { 
  FiUsers, FiClock, FiCheckCircle, FiPlayCircle, FiPlus, FiSearch, 
  FiAlertCircle, FiRefreshCw, FiCalendar, FiBarChart2, FiTrendingUp,
  FiUser, FiAward, FiXCircle, FiCheckSquare, FiTarget, FiDollarSign, FiGlobe,
  FiBriefcase, FiActivity, FiStar, FiInfo, FiChevronRight, FiExternalLink
} from 'react-icons/fi';
import { getCategories, getTokens } from '/src/services/serviceService';
import { getWalletsForCentre } from '@/services/walletService';
import { postAttendance, getAllAttendance } from '/src/services/salaryService';
import QuickServiceModal from '@/components/QuickServiceModal';
import api from '@/services/serviceService';
import { socket } from '@/services/socket';
import CustomerPhone from "@/components/contact/CustomerPhone";

// Helper functions
const formatCurrency = (amount) => {
  if (amount === undefined || amount === null) return '₹0';
  return `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
};

const formatDate = (date) => {
  if (!date) return '—';
  const d = new Date(date);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

// Stat Card Component
const StatCard = ({ title, value, icon: Icon, color, subtitle, loading }) => (
  <motion.div
    whileHover={{ y: -2 }}
    className="bg-white rounded-2xl border border-slate-200 hover:shadow-lg transition-all duration-300 p-5"
  >
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="font-medium text-slate-600 mb-1 text-sm">{title}</p>
        {loading ? (
          <div className="h-8 w-20 bg-slate-200 animate-pulse rounded"></div>
        ) : (
          <p className="font-bold text-slate-900 text-2xl">{value}</p>
        )}
        {subtitle && <p className="text-slate-500 text-sm mt-1">{subtitle}</p>}
      </div>
      <div className={`rounded-xl ${color} p-3 shrink-0`}>
        <Icon className="text-white h-6 w-6" />
      </div>
    </div>
  </motion.div>
);

// bannerSlot: extra content shown inside the welcome banner, above Quick Actions
// (the supervisor home puts its centre accounts chips there)
const StaffDashboard = ({ bannerSlot = null } = {}) => {
  const navigate = useNavigate();
  const [tokens, setTokens] = useState([]);
  const [categories, setCategories] = useState([]);
  const [recentServiceEntries, setRecentServiceEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [todayAttendance, setTodayAttendance] = useState(null);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [error, setError] = useState(null);
  const [filterStatus, setFilterStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeDate, setActiveDate] = useState('today');
  const [activeView, setActiveView] = useState('active');
  const [workspaceTab, setWorkspaceTab] = useState('tokens');
  const staffId = localStorage.getItem('id')?.trim();
  const centreId = localStorage.getItem('centre_id')?.trim();
  const [showQuickService, setShowQuickService] = useState(false);
  const [wallets, setWallets] = useState([]);
  const [attendanceHistory, setAttendanceHistory] = useState(null); // this + last month's punches, for the Hours Worked banner slide
  const [onlineBookings, setOnlineBookings] = useState([]);
  const [processingBookings, setProcessingBookings] = useState([]);
  const [lastUpdated, setLastUpdated] = useState(new Date());

  // Period state (same as StaffPerformance)
  const [period, setPeriod] = useState('month');
  const [customDateRange, setCustomDateRange] = useState({ from: '', to: '' });
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [performanceLoading, setPerformanceLoading] = useState(false);

  // Performance metrics from backend
  const [performance, setPerformance] = useState({
    completionRate: 0,
    avgTransactionValue: 0,
    customerSatisfaction: 'N/A',
    totalServices: 0,
    totalCollected: 0,
    collectionRate: 0,
    incentiveScore: 0,
    avgRating: 0,
    totalReviews: 0,
    monthlyTarget: 0,
    currentAchieved: 0,
    dailyTarget: 0,
    todayAchieved: 0,
    targetProgress: 0,
    targetHistory: [] ,
  });

  // Cancel modal state
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelTokenData, setCancelTokenData] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // --- Tasks & Events State ---
  const [myTasks, setMyTasks] = useState([]);
  const [upcomingEvents, setUpcomingEvents] = useState([]);

  // Dynamic Auto-Cycling States
  const [activeEventTab, setActiveEventTab] = useState('All');
  const [isEventsHovered, setIsEventsHovered] = useState(false);

  const getEventDayLabel = (dateStr) => {
    const date = new Date(dateStr);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === tomorrow.toDateString()) return 'Tomorrow';
    return date.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' });
  };

  // Application Tracking State
  const [trackingStats, setTrackingStats] = useState({ total: 0, pending: 0, in_progress: 0, completed: 0, delayed: 0 });
  const [statView, setStatView] = useState('applications'); 

  // --- Welcome banner state ---
  const [currentTime, setCurrentTime] = useState(new Date());
  const staffName = localStorage.getItem('username') || 'Staff';
  const staffInitials = staffName
    .split(' ')
    .map(n => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'ST';

  // --- Birthdays ---
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const [birthdays, setBirthdays] = useState([]);
  const [hideMyBirthday, setHideMyBirthday] = useState(() => {
    try { return localStorage.getItem(`bday-hidden-${todayKey}`) === '1'; } catch { return false; }
  });

  // Photo Formatting
  const [imageError, setImageError] = useState(false);
  const rawPhoto = localStorage.getItem('photo') ;
  
  let staffPhotoUrl = null;
  if (rawPhoto && rawPhoto !== 'null' && rawPhoto !== 'undefined') {
    staffPhotoUrl = rawPhoto.startsWith('http') || rawPhoto.startsWith('data:image') 
      ? rawPhoto 
      : `${import.meta.env.VITE_API_URL}${rawPhoto}`;
  }

  const fetchTrackingData = useCallback(async () => {
    try {
      const token = localStorage.getItem('token');
      const headers = { Authorization: `Bearer ${token}` };

      // Stats only (counts). The full application list lives on the Track Service page.
      const statsRes = await fetch(
        `${import.meta.env.VITE_API_URL}/api/servicetracking/stats?staff=${staffId}`,
        { headers }
      );
      if (!statsRes.ok) throw new Error('Failed to fetch tracking stats');
      const statsData = await statsRes.json();

      setTrackingStats(statsData || { total: 0, pending: 0, in_progress: 0, completed: 0, delayed: 0 });
    } catch (err) {
      console.error('Error fetching tracking data:', err);
    }
  }, [staffId]); // Added staffId to dependencies

  // Update clock every minute
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const getGreeting = () => {
    const hour = currentTime.getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  };

  const formatCurrentTime = (date) =>
    date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  const formatCurrentDate = (date) =>
    date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  // --- Socket global listeners ---
  useEffect(() => {
    const onConnectError = (error) => {
      if (error.message === 'Socket authentication failed') {
        toast.error('Session expired. Please login again.');
      }
    };

    socket.on('connect_error', onConnectError);

    return () => {
      socket.off('connect_error', onConnectError);
    };
  }, []);


  // --- Refresh tokens (unchanged) ---
  const refreshTokens = useCallback(async () => {
    try {
      const tokensRes = await getTokens(centreId, 'all', { scope: 'mine' });
      setTokens(tokensRes.data || []);
      setLastUpdated(new Date());
    } catch (err) {
      console.error('Error refreshing tokens:', err);
    }
  }, [centreId]);

  // --- Fetch Entire Workspace (Hybrid BFF) ---
  const workspaceReqRef = useRef(0);
  const fetchWorkspaceInit = useCallback(async () => {
    const reqId = ++workspaceReqRef.current;
    try {
      setPerformanceLoading(true);
      const token = localStorage.getItem('token');
      let params = new URLSearchParams();
      
      if (period === 'custom' && customDateRange.from && customDateRange.to) {
        params.append('from', customDateRange.from);
        params.append('to', customDateRange.to);
        params.append('period', 'custom');
      } else {
        params.append('period', period);
      }
      
      const response = await fetch(
        `${import.meta.env.VITE_API_URL}/api/staffperformance/workspace-init?${params.toString()}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      
      if (!response.ok) throw new Error('Failed to fetch workspace data');
      
      const result = await response.json();
      if (reqId !== workspaceReqRef.current) return; // a newer request superseded this one
      const { performance: perfData, tasks, events, recentActivity, onlinePending, onlineProcessing, todayAttendance: att } = result.data;

      setTodayAttendance(att);
      
      // 1. Set Performance
      setPerformance({
        completionRate: perfData.summary.collection_rate || 0,
        avgTransactionValue: perfData.summary.avg_transaction_value || 0,
        customerSatisfaction: perfData.ratings?.avg_rating ? `${perfData.ratings.avg_rating}/5` : 'N/A',
        totalServices: perfData.summary.total_services || 0,
        totalCollected: perfData.summary.total_collected || 0,
        collectionRate: perfData.summary.collection_rate || 0,
        incentiveScore: perfData.summary.incentive_score || 0,
        avgRating: perfData.ratings?.avg_rating || 0,
        totalReviews: perfData.ratings?.total_reviews || 0,

        monthlyTarget: perfData.target?.monthly_target || 0,
        currentAchieved: perfData.target?.current_achieved || 0,
        dailyTarget: perfData.target?.daily_target || 0,
        todayAchieved: perfData.target?.today_achieved || 0, 
        targetProgress: perfData.target?.progress_percentage || 0,
        targetHistory: perfData.target?.history || [],
      });

      // 2. Set Tasks & Events with STRICT isolation
      // Only keep tasks assigned strictly to this staff member
      setMyTasks(tasks || []);
      
      const validEvents = (events || [])
        .filter(e => {
          if (!e.assigned_to) return true;
          return String(e.assigned_to) === String(staffId);
        })
        // 🔥 Flip 'a' and 'b' to sort in descending order (largest dates first)
        .sort((a, b) => new Date(b.date || b.start_datetime) - new Date(a.date || a.start_datetime));
      setUpcomingEvents(validEvents);

      // 3. Set Activities & Bookings
      setRecentServiceEntries(recentActivity || []);
      setOnlineBookings(onlinePending || []);
      setProcessingBookings(onlineProcessing || []);

    } catch (err) {
      console.error('Error fetching workspace:', err);
      if (reqId === workspaceReqRef.current) toast.error('Failed to load workspace data');
    } finally {
      if (reqId === workspaceReqRef.current) setPerformanceLoading(false);
    }
  }, [period, customDateRange]);

  // Latest callbacks kept in refs so effects/socket listeners don't re-run when a period changes
  const fetchWorkspaceInitRef = useRef(fetchWorkspaceInit);
  const refreshTokensRef = useRef(refreshTokens);
  const fetchTrackingDataRef = useRef(fetchTrackingData);
  fetchWorkspaceInitRef.current = fetchWorkspaceInit;
  refreshTokensRef.current = refreshTokens;
  fetchTrackingDataRef.current = fetchTrackingData;

  // --- Auto-cycle Events Tabs ---
  useEffect(() => {
    if (isEventsHovered || upcomingEvents.length === 0) return;
    const tabs = ['All', 'Tasks', 'Deliveries', 'Expiries', 'Days'];
    
    const interval = setInterval(() => {
      setActiveEventTab(prev => {
        const currentIndex = tabs.indexOf(prev);
        return tabs[(currentIndex + 1) % tabs.length];
      });
    }, 5000); // Rotates every 5 seconds
    
    return () => clearInterval(interval);
  }, [isEventsHovered, upcomingEvents.length]);

  const handleCompleteTask = async (taskId) => {
    try {
      const tasksUrl = (api.defaults.baseURL || '').replace('servicemanagement', 'tasks');
      await api.patch(`/${taskId}/status`, { status: 'completed' }, { baseURL: tasksUrl });
      toast.success('Task completed!');
      fetchWorkspaceInit(); // 👈 And this here!
    } catch (err) {
      toast.error('Failed to complete task');
    }
  };

  // 🔥 Navigation Handler for Calendar Events
  const handleViewService = (event) => {
    const eventIdStr = String(event.id || "");
    let targetTrackingId;
    
    // 1. FOR EXPIRIES
    if (eventIdStr.startsWith("expiry-")) {
      targetTrackingId = event.tracking_id; 
    } 
    // 2. FOR DELIVERIES
    else if (eventIdStr.startsWith("delivery-")) {
      targetTrackingId = eventIdStr.replace("delivery-", ""); 
    } 
    // 3. FALLBACK FOR CUSTOM TASKS
    else if (event.tracking_id) {
      targetTrackingId = event.tracking_id;
    }

    if (targetTrackingId) {
      navigate(`/dashboard/staff/track_service/${targetTrackingId}`); 
    } else {
      toast.error("Cannot open: No tracking steps exist for this service yet.");
    }
  };

  // Load wallets (unchanged)
  useEffect(() => {
    getWalletsForCentre().then(setWallets).catch(() => toast.error('Failed to load wallets'));
  }, []);

  // This + last month's punches (so a rolling 7-day window never falls off the edge of a month),
  // just for the "Hours Worked" banner slide.
  useEffect(() => {
    const now = new Date();
    const thisMonth = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
    const prev = new Date(now);
    prev.setMonth(prev.getMonth() - 1);
    const prevMonth = prev.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7);
    Promise.all([getAllAttendance(thisMonth), getAllAttendance(prevMonth)])
      .then(([a, b]) => setAttendanceHistory([...(a || []), ...(b || [])]))
      .catch(() => setAttendanceHistory([]));
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('token');
    fetch(`${import.meta.env.VITE_API_URL}/api/staff/birthdays/today`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(res => (res.ok ? res.json() : []))
      .then(data => setBirthdays(Array.isArray(data) ? data : []))
      .catch(() => setBirthdays([]));
  }, []);

  const myBirthday = birthdays.find(b => b.isMe);
  const colleagueBirthdays = birthdays.filter(b => !b.isMe);

  const dismissMyBirthday = () => {
    setHideMyBirthday(true);
    try { localStorage.setItem(`bday-hidden-${todayKey}`, '1'); } catch {}
  };

  const MESSENGER_ROUTE = '/dashboard/staff/messenger';
  const [openingChatFor, setOpeningChatFor] = useState(null);

  // Open (or create) the direct chat with a colleague and pre-fill a birthday wish
  const handleSendWishes = async (person) => {
    if (openingChatFor) return;
    setOpeningChatFor(person.id);
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/chat/conversation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        },
        body: JSON.stringify({
          participants: [person.id],
          is_group: false,
          conversationType: 'internal',
          channel: 'internal',
        }),
      });
      if (!res.ok) throw new Error('Failed to open chat');
      const conv = await res.json();

      const firstName = (person.name || '').split(' ')[0];
      navigate(MESSENGER_ROUTE, {
        state: {
          openConversationId: conv.id,
          draftMessage: `Happy Birthday, ${firstName}! 🎉 Wishing you a wonderful year ahead.`,
        },
      });
    } catch (err) {
      console.error(err);
      toast.error('Could not open chat. Please try again.');
    } finally {
      setOpeningChatFor(null);
    }
  };

  // Initial data fetch
  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        if (!staffId || !centreId) throw new Error('Missing staff or centre ID');
        
        // Load the 3 main pillars concurrently
        await Promise.all([
          getCategories().then(res => setCategories(res.data || [])),
          refreshTokensRef.current(),
          fetchWorkspaceInitRef.current(),
          fetchTrackingDataRef.current()
        ]);
        
      } catch (err) {
        setError('Failed to load dashboard data: ' + (err.response?.data?.error || err.message));
        toast.error('Failed to load dashboard data');
      } finally {
        setLoading(false);
      }
    };
    
    fetchData();
  }, [staffId, centreId]);

  const isMounted = useRef(false);

  // Refetch when period changes
  useEffect(() => {
    if (loading) return;
    if (!isMounted.current) {
      isMounted.current = true;
      return;
    }
    // Wait until both dates are chosen for a custom range
    if (period === 'custom' && !(customDateRange.from && customDateRange.to)) return;
    fetchWorkspaceInit();
  }, [period, customDateRange, fetchWorkspaceInit, loading]);

  // --- Socket events (unchanged) ---
  useEffect(() => {
    // Several events often fire for one change: coalesce them into a single token refetch
    let refreshTimer = null;
    const scheduleRefreshTokens = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => refreshTokensRef.current(), 400);
    };
    const onCentreTokenUpdate = (data) => {
      setTokens(prev => prev.map(t => t.tokenId === data.tokenId ? { ...t, status: data.status } : t));
      scheduleRefreshTokens();
    };
    const onNewToken = (data) => {
      toast.info(data.message || 'New token created');
      scheduleRefreshTokens();
    };
    const onTokenReassigned = (data) => {
      toast.info(data.message || 'Token reassigned');
      scheduleRefreshTokens();
    };
    const onServiceEntryCreated = (data) => {
      const entryStaffId = String(data.staff_id || '').trim();
      if (!entryStaffId || entryStaffId === String(staffId).trim()) {
        clearTimeout(refreshTimer);
        // Run in parallel (was one after the other); also keeps the application counts fresh
        Promise.all([
          refreshTokensRef.current(),
          fetchWorkspaceInitRef.current(),
          fetchTrackingDataRef.current()
        ]);
      }
    };

    // Only the centre-room event is used: the backend also broadcasts a global 'tokenUpdate'
    // to every connected user of every centre, which would double the refetches.
    socket.on(`tokenUpdate:${centreId}`, onCentreTokenUpdate);
    socket.on('newToken', onNewToken);
    socket.on('tokenReassigned', onTokenReassigned);
    socket.on('serviceEntryCreated', onServiceEntryCreated);

    return () => {
      clearTimeout(refreshTimer);
      socket.off(`tokenUpdate:${centreId}`, onCentreTokenUpdate);
      socket.off('newToken', onNewToken);
      socket.off('tokenReassigned', onTokenReassigned);
      socket.off('serviceEntryCreated', onServiceEntryCreated);
    };
  }, [centreId, staffId]);

  // --- Helper functions (unchanged) ---
  const getCategoryName = (id) => categories.find(c => c.id === id)?.name || 'N/A';
  const getSubcategoryName = (catId, subId) => {
    const cat = categories.find(c => c.id === catId);
    return cat?.subcategories?.find(s => s.id === subId)?.name || 'N/A';
  };
  const shortenTokenId = (tokenId) => tokenId ? `#${tokenId.split('-').pop()}` : 'N/A';
  const handleStartService = async (tokenId, tokenStaffId, tokenStatus) => {
    try {
      if (!tokenStaffId || tokenStaffId === 'null' || tokenStaffId === '') {
        await api.put(`/token/${tokenId}/assign`, { staffId });
      }
      if (tokenStatus === 'pending') {
        await api.put(`/token/${tokenId}/status`, { status: 'in-progress' });
      }
      navigate(`/dashboard/staff/token/${tokenId}/service`);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to start service. Someone else might have already taken it.');
      refreshTokens(); 
    }
  };
  const openCancelModal = (token) => {
    setCancelTokenData({ tokenId: token.tokenId, customerName: token.customerName || 'Customer' });
    setCancelReason('');
    setShowCancelModal(true);
  };

  const handleCancelConfirm = async () => {
    if (!cancelTokenData) return;
    setCancelling(true);
    try {
      await api.put(`/tokens/${cancelTokenData.tokenId}/cancel`, { 
        reason: cancelReason.trim() || null 
      });
      toast.success(`Token ${cancelTokenData.tokenId} cancelled successfully`);
      setShowCancelModal(false);
      setCancelTokenData(null);
      setCancelReason('');
      refreshTokens(); // Refresh the list to remove the token
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || 'Failed to cancel token');
    } finally {
      setCancelling(false);
    }
  };
  const handleViewDetails = (tokenId, trackingId) => {
    if (trackingId) {
      navigate(`/dashboard/staff/track_service/${trackingId}`);
    } else if (tokenId) {
      // Fallback just in case it's a legacy token without a tracking entry
      navigate(`/dashboard/staff/token/${tokenId}/details`);
    } else {
      toast.info("No tracking details available for this quick service.");
    }
  };
  const formatTime = (dateString) => new Date(dateString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const formatDateUI = (dateString) => {
    const date = new Date(dateString);
    const today = new Date();
    const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  };

  // Token filtering optimized with useMemo
  const { activeTokens, completedTokens, campaignTokens, statusCounts } = useMemo(() => {
    const localStaff = String(staffId).trim();

    const active = tokens.filter(t => {
      const tokenStaff = String(t.staffId || '').trim();
      const isAssignedToMe = tokenStaff === localStaff;
      const isUnassigned = !tokenStaff || tokenStaff === 'null' || tokenStaff === '';
      return (isAssignedToMe || isUnassigned) && t.status !== 'completed' && t.status !== 'cancelled';
    });

    const completed = tokens.filter(t => {
      const tokenStaff = String(t.staffId || '').trim();
      return tokenStaff === localStaff && t.status === 'completed' && t.type !== 'campaign';
    });

    const campaign = tokens.filter(t => {
      const tokenStaff = String(t.staffId || '').trim();
      const isAssignedToMe = tokenStaff === localStaff;
      const isUnassigned = !tokenStaff || tokenStaff === 'null' || tokenStaff === '';
      return (isAssignedToMe || isUnassigned) && t.type === 'campaign' && t.status !== 'cancelled';
    });

    return {
      activeTokens: active,
      completedTokens: completed,
      campaignTokens: campaign,
      statusCounts: {
        pending: active.filter(t => t.status === 'pending').length,
        inProgress: active.filter(t => t.status === 'in-progress' || t.status === 'processing').length,
        completed: completed.length,
        campaign: campaign.length,
        total: active.length + completed.length
      }
    };
  }, [tokens, staffId]);

  const filteredTokens = useMemo(() => {
    let source = activeView === 'active' ? activeTokens : activeView === 'completed' ? completedTokens : campaignTokens;
    
    // 1. Calculate search string ONCE outside the loop (Performance)
    const searchLower = searchQuery.toLowerCase().trim();
    
    // 2. Safely calculate Dates ONCE outside the loop
    const todayObj = new Date();
    todayObj.setHours(0, 0, 0, 0); // Normalize today to midnight
    
    const yesterdayObj = new Date(todayObj);
    yesterdayObj.setDate(yesterdayObj.getDate() - 1);
    
    const weekAgoObj = new Date(todayObj);
    weekAgoObj.setDate(weekAgoObj.getDate() - 7);

    const todayStr = todayObj.toDateString();
    const yesterdayStr = yesterdayObj.toDateString();

    return source.filter(token => {
      // 3. Safe string conversion to prevent crashes if a number is passed
      const matchesSearch = !searchLower || 
                            String(token.customerName || '').toLowerCase().includes(searchLower) ||
                            String(token.tokenId || '').toLowerCase().includes(searchLower) ||
                            String(token.phone || '').toLowerCase().includes(searchLower);

      // 4. Accurate date matching ignoring the exact hour/minute
      const tokenDateObj = new Date(token.createdAt);
      tokenDateObj.setHours(0, 0, 0, 0);
      const tokenDateStr = tokenDateObj.toDateString();

      const matchesDate = activeDate === 'today' ? tokenDateStr === todayStr :
                          activeDate === 'yesterday' ? tokenDateStr === yesterdayStr :
                          activeDate === 'week' ? tokenDateObj >= weekAgoObj : 
                          true; // Fallback for 'all'

      return matchesSearch && matchesDate;
    });
  }, [activeTokens, completedTokens, campaignTokens, activeView, searchQuery, activeDate]);

  const groupedTokens = useMemo(() => {
    const grouped = {};
    filteredTokens.forEach(token => {
      const date = new Date(token.createdAt).toDateString();
      if (!grouped[date]) grouped[date] = [];
      grouped[date].push(token);
    });
    return Object.entries(grouped)
      .sort(([a], [b]) => new Date(b) - new Date(a))
      .reduce((acc, [date, arr]) => ({ ...acc, [date]: arr.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)) }), {});
  }, [filteredTokens]);

  const groupedRecentActivities = useMemo(() => {
    return recentServiceEntries.reduce((acc, entry) => {
      const date = new Date(entry.created_at).toDateString();
      if (!acc[date]) acc[date] = [];
      acc[date].push(entry);
      return acc;
    }, {});
  }, [recentServiceEntries]);

  // A booking made for another centre needs a confirmation first (server answers 409 OTHER_CENTRE).
  const handleTakeWork = async (bookingId, confirmOtherCentre = false) => {
    try {
      await api.put(`/customer-services/${bookingId}/take`, { confirm_other_centre: confirmOtherCentre });
      toast.success('Work assigned to you');
      await fetchWorkspaceInit(); // 👈 Just call this to refresh everything!
    } catch (err) {
      const data = err.response?.data;
      if (err.response?.status === 409 && data?.code === 'OTHER_CENTRE') {
        const ok = window.confirm(
          `This booking was made for ${data.requested_centre_name}.\n\n` +
          `Take it anyway? ${data.requested_centre_name} will be told that your centre took it.`
        );
        if (ok) return handleTakeWork(bookingId, true);
        return;
      }
      toast.error(data?.error || 'Already taken by another staff');
    }
  };

  const handleQuickPunch = async () => {
    try {
      setAttendanceLoading(true);
      const isPunchOut = todayAttendance && todayAttendance.punch_in && !todayAttendance.punch_out;
      
      // Get exact current time formatted for Asia/Kolkata to match backend validation perfectly
      const now = new Date();
      const formattedDate = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
      const formattedTime = now.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        timeZone: 'Asia/Kolkata'
      }); // HH:mm
      
      // Send the exact payload the backend expects
      await postAttendance({
        punch_type: isPunchOut ? 'out' : 'in',
        date: formattedDate,
        time: formattedTime
      });
      
      toast.success(`Successfully punched ${isPunchOut ? 'out' : 'in'}`);
      await fetchWorkspaceInit(); // Instantly refresh the dashboard!
    } catch (err) {
      console.error('Attendance Punch Error:', err.response?.data || err.message);
      toast.error(err.response?.data?.error || 'Failed to update attendance');
    } finally {
      setAttendanceLoading(false);
    }
  };

  const handleStartOnlineService = (booking) => {
    setProcessingBookings(prev => prev.filter(b => b.id !== booking.id));
    navigate(`/dashboard/staff/online-service/${booking.id}`, {
      state: {
        customerServiceId: booking.id,
        customerName: booking.customer_name,
        phone: booking.phone,
        categoryId: booking.service_id,
        subcategoryId: booking.subcategory_id
      }
    });
  };

  const getStatusBadgeColor = (status) => {
    switch(status) {
      case 'completed': return 'bg-emerald-100 text-emerald-800';
      case 'in-progress': case 'processing': return 'bg-slate-200 text-navy-800';
      case 'pending': return 'bg-amber-100 text-amber-800';
      default: return 'bg-slate-100 text-slate-800';
    }
  };
  const getStatusIcon = (status) => {
    switch(status) {
      case 'completed': return <FiCheckCircle className="h-4 w-4 text-emerald-500" />;
      case 'in-progress': case 'processing': return <FiPlayCircle className="h-4 w-4 text-navy-500" />;
      case 'pending': return <FiClock className="h-4 w-4 text-amber-500" />;
      default: return null;
    }
  };

  // history is newest-first; only months that had a real target count
  const targetHistory = (performance.targetHistory || []).filter(h => h.target > 0);
  const lastMonth = targetHistory[0];
  const targetStreak = (() => {
    let n = 0;
    for (const h of targetHistory) { if (h.percent >= 100) n++; else break; }
    return n;
  })();

  // ── STEP 1: derived values (Glance strip) ────────────────────────────
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  // Tasks tile
  const overdueTasks = myTasks.filter(t => t.due_date && new Date(t.due_date) < todayStart);
  const nextTask = [...myTasks]
    .filter(t => t.due_date)
    .sort((a, b) => new Date(a.due_date) - new Date(b.due_date))[0] || null;

  // Next event tile (upcomingEvents is sorted newest-first, so pick the nearest future one)
  const nextEvent = upcomingEvents
    .map(e => ({ ...e, _d: new Date(e.date || e.start_datetime) }))
    .filter(e => !isNaN(e._d) && e._d >= todayStart)
    .sort((a, b) => a._d - b._d)[0] || null;

  // Score tile
  const scoreLabel =
    performance.incentiveScore >= 80 ? 'Excellent' :
    performance.incentiveScore >= 60 ? 'Good' :
    performance.incentiveScore >= 40 ? 'Average' : 'Needs improvement';
  const scoreColor =
    performance.incentiveScore >= 80 ? 'bg-emerald-500' :
    performance.incentiveScore >= 60 ? 'bg-amber-400' : 'bg-rose-500';

  const barColor = (p) => (p >= 100 ? 'bg-emerald-500' : p >= 50 ? 'bg-amber-400' : 'bg-rose-500');
  const scrollToPerf = () =>
    document.getElementById('perf-details')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Rotating highlights shown inside the welcome banner: quick actions plus a few
  // real at-a-glance numbers, so the banner stays useful without a long static list.
  const circumference = 2 * Math.PI * 15;
  const trendMonths = [...targetHistory].reverse().slice(-6); // oldest -> newest
  const trendMaxPercent = Math.max(100, ...trendMonths.map((h) => h.percent || 0));
  const trendMaxAchieved = Math.max(1, ...trendMonths.map((h) => h.achieved || 0));
  const lastMonthHistory = trendMonths[trendMonths.length - 1];
  const prevMonthHistory = trendMonths[trendMonths.length - 2];
  const chargeGrowthPct = prevMonthHistory?.achieved
    ? Math.round(((lastMonthHistory.achieved - prevMonthHistory.achieved) / prevMonthHistory.achieved) * 100)
    : null;

  // Last 7 days of hours worked, live for today if still punched in
  const hoursByDate = {};
  (attendanceHistory || []).forEach((a) => { hoursByDate[a.date] = parseFloat(a.hours) || 0; });
  const todayKeyIST = currentTime.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  if (todayAttendance?.punch_in && !todayAttendance?.punch_out) {
    const [h, m] = todayAttendance.punch_in.split(':').map(Number);
    const punchInAt = new Date(currentTime);
    punchInAt.setHours(h, m, 0, 0);
    hoursByDate[todayKeyIST] = Math.round(Math.max(0, (currentTime - punchInAt) / 36e5) * 10) / 10;
  }
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(currentTime);
    d.setDate(d.getDate() - (6 - i));
    const key = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    return { key, hours: hoursByDate[key] || 0, label: d.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }) };
  });
  const weeklyHours = last7Days.reduce((s, d) => s + d.hours, 0);
  const maxDailyHours = Math.max(8, ...last7Days.map((d) => d.hours));

  // Today's completed-service breakdown by category, for the "Today's Services" banner slide.
  // Tokens only carry createdAt (when the token was first issued, not when the work was done),
  // so a walk-in token opened yesterday and finished today would never show up as "today" if we
  // filtered completedTokens by token creation date. service_entries.created_at is when the staff
  // actually logged/finished the service, which is what "today" should mean here.
  const todayServiceBreakdown = useMemo(() => {
    const todayStr = new Date().toDateString();
    const todayCompleted = recentServiceEntries.filter(
      e => e.status === 'completed' && new Date(e.created_at).toDateString() === todayStr
    );
    const counts = new Map();
    todayCompleted.forEach(e => {
      const name = getCategoryName(e.category);
      counts.set(name, (counts.get(name) || 0) + 1);
    });
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const top = sorted.slice(0, 3);
    const otherCount = sorted.slice(3).reduce((sum, [, c]) => sum + c, 0);
    const bars = [...top, ...(otherCount > 0 ? [['Other', otherCount]] : [])];
    return { total: todayCompleted.length, bars };
  }, [recentServiceEntries, categories]);
  const maxTodayServiceCount = Math.max(1, ...todayServiceBreakdown.bars.map(([, c]) => c));

  if (loading) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center">
      <div className="text-center"><div className="w-12 h-12 border-[3px] border-navy-700 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div><p className="text-slate-600">Loading dashboard...</p></div>
    </div>
  );
  if (error) return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="bg-white rounded-xl p-8 max-w-md w-full border border-slate-200 text-center">
        <FiAlertCircle className="mx-auto h-12 w-12 text-rose-600 mb-4" />
        <h3 className="text-lg font-semibold text-slate-900 mb-2">Data Loading Error</h3>
        <p className="text-slate-600 mb-6">{error}</p>
        <button onClick={() => window.location.reload()} className="px-6 py-3 bg-navy-700 text-white rounded-xl hover:bg-navy-800">Try Again</button>
      </div>
    </div>
  );

  // Wallets assigned to the logged-in staff member (there can be more than one)
  const myWallets = wallets.filter(w => String(w.assigned_staff_id) === String(staffId));
  const myWalletsTotal = myWallets.reduce((sum, w) => sum + (Number(w.balance) || 0), 0);

  return (
    <div className="min-h-screen bg-slate-50 sd-root">
      <style>{`.sd-root button:focus-visible,.sd-root a:focus-visible,.sd-root select:focus-visible,.sd-root input:focus-visible,.sd-root [tabindex]:focus-visible{outline:3px solid #3b5d8f;outline-offset:2px}`}</style>
      <a href="#sd-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:text-navy-800 focus:px-4 focus:py-2 focus:rounded-xl focus:font-semibold focus:shadow-lg">
        Skip to main content
      </a>

      {/* ===== MODERN HERO + ALERTS + HIGHLIGHTS ===== */}
      <div className="px-6 pt-6 flex flex-col gap-4">

        {/* ===== SLIM HERO ===== */}
        <div className="bg-gradient-to-r from-navy-800 via-navy-700 to-navy-800 text-white rounded-2xl px-5 py-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-3 flex-1 min-w-[240px]">
              <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center text-base font-bold flex-shrink-0 overflow-hidden shadow-sm">
                {staffPhotoUrl && !imageError ? (
                  <img
                    src={staffPhotoUrl}
                    alt="Profile"
                    className="w-full h-full object-cover"
                    onError={() => setImageError(true)}
                  />
                ) : (
                  staffInitials
                )}
              </div>
              <div>
                <h2 className="text-lg font-bold leading-tight">
                  {getGreeting()}, {staffName}!
                </h2>
                <p className="text-white/75 text-xs mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 bg-emerald-400 rounded-full"></span>
                    Online
                  </span>
                  <span className="text-white/40">·</span>
                  <button
                    onClick={() => navigate('/dashboard/my-profile')}
                    className="underline hover:text-white"
                  >
                    View Profile
                  </button>
                </p>
              </div>
            </div>

            {/* Compact attendance punch chip (same states/handler as before, just inline now) */}
            <button
              onClick={handleQuickPunch}
              disabled={attendanceLoading}
              className={`flex items-center gap-2 text-xs font-bold px-3.5 py-2 rounded-full transition-colors disabled:opacity-60 ${
                !todayAttendance || !todayAttendance.punch_in
                  ? 'bg-rose-100 text-rose-800 hover:bg-rose-200'
                  : !todayAttendance.punch_out
                    ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                    : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                  !todayAttendance || !todayAttendance.punch_in
                    ? 'bg-rose-500'
                    : !todayAttendance.punch_out
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                }`}
              ></span>
              {attendanceLoading
                ? 'Processing…'
                : !todayAttendance || !todayAttendance.punch_in
                  ? "You haven't punched in — tap to punch in"
                  : !todayAttendance.punch_out
                    ? `Punched in · ${new Date(`1970-01-01T${todayAttendance.punch_in}`).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} — tap to punch out`
                    : `Punched out · ${new Date(`1970-01-01T${todayAttendance.punch_out}`).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} — tap to punch back in`}
            </button>

            {/* The staff member's own wallets (only when some are assigned to them) */}
            {myWallets.length === 1 && (
              <div className="inline-flex items-center gap-2.5 rounded-xl bg-white/10 ring-1 ring-white/20 px-3 py-2 text-left">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15">
                  <FiBriefcase className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="flex flex-col">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-white/65">My wallet · {myWallets[0].name}</span>
                  <span className="text-sm font-bold leading-tight">{formatCurrency(myWallets[0].balance)}</span>
                </span>
              </div>
            )}
            {myWallets.length > 1 && (
              <div className="relative group">
                <div className="flex items-center gap-2.5 rounded-xl bg-white/10 ring-1 ring-white/20 px-3 py-2 text-left cursor-default">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15">
                    <FiBriefcase className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className="flex flex-col">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-white/65">My wallets · {myWallets.length}</span>
                    <span className="text-sm font-bold leading-tight">{formatCurrency(myWalletsTotal)}</span>
                  </span>
                </div>
                <ul className="hidden group-hover:flex group-focus-within:flex flex-col gap-1 absolute right-0 top-full mt-1 min-w-[220px] bg-white text-slate-800 rounded-xl shadow-lg border border-slate-200 p-2.5 text-sm z-20">
                  {myWallets.map(w => (
                    <li key={w.id} className="flex items-center justify-between gap-4">
                      <span className="truncate">{w.name}</span>
                      <span className="font-semibold">{formatCurrency(w.balance)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="text-right">
              <p className="text-lg font-light leading-tight">{formatCurrentTime(currentTime)}</p>
              <p className="text-white/60 text-[11px]">{formatCurrentDate(currentTime)}</p>
            </div>
          </div>

          {bannerSlot}

          <div className="mt-3 pt-3 border-t border-white/15 text-[11.5px] italic text-white/65">
            ✨ New: your Supervisor can now fix wrong charges and payments for you. 🐛 More bug fixes for smoother work. Stay sharp, team! ⚡
          </div>
        </div>

        {/* ===== COMPACT ALERTS (self + colleague birthdays) ===== */}
        {((myBirthday && !hideMyBirthday) || colleagueBirthdays.length > 0) && (
          <div className="flex flex-wrap gap-2.5">
            <AnimatePresence>
              {myBirthday && !hideMyBirthday && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="flex items-center gap-2.5 bg-white border border-amber-200 border-l-4 border-l-amber-400 rounded-xl pl-3 pr-2.5 py-2.5 shadow-sm"
                >
                  <span className="text-base" aria-hidden="true">🎂</span>
                  <p className="text-xs text-amber-900">
                    It's <strong>your birthday</strong> today — happy birthday, {myBirthday.name}! 🎉
                  </p>
                  <button
                    onClick={dismissMyBirthday}
                    className="ml-1 p-1 rounded-full text-amber-700 hover:bg-amber-100 hover:text-amber-900 shrink-0"
                    title="Dismiss"
                    aria-label="Dismiss birthday message"
                  >
                    <FiXCircle className="h-4 w-4" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            {colleagueBirthdays.map(b => (
              <div
                key={b.id}
                className="flex items-center gap-2.5 bg-white border border-rose-200 border-l-4 border-l-rose-500 rounded-xl pl-3 pr-2.5 py-2.5 shadow-sm"
              >
                <span className="text-base" aria-hidden="true">🎂</span>
                <p className="text-xs text-rose-900">
                  Today is <strong>{b.name}'s</strong> birthday — don't forget to wish them.
                </p>
                <button
                  onClick={() => handleSendWishes(b)}
                  disabled={!!openingChatFor}
                  className="bg-rose-600 text-white text-[11px] font-bold px-2.5 py-1 rounded-full hover:bg-rose-700 shrink-0 disabled:opacity-60"
                >
                  {openingChatFor === b.id ? 'Opening…' : 'Send Wishes'}
                </button>
              </div>
            ))}
          </div>
        )}

        {/* ===== ALWAYS-VISIBLE HIGHLIGHTS ROW (replaces the old rotating banner carousel) ===== */}
        <div className="flex flex-col gap-2.5">
          <p className="text-[13px] font-extrabold text-slate-900">Highlights</p>
          <div className="flex flex-wrap gap-3">

            {/* Quick actions */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-1.5" style={{ flex: '1 1 150px', minWidth: 150 }}>
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Quick Actions</p>
              <button
                onClick={() => navigate('/dashboard/staff/token')}
                className="text-left bg-slate-100 text-navy-800 text-[11.5px] font-bold px-2.5 py-1.5 rounded-lg hover:bg-slate-200 transition-colors"
              >
                + New Token
              </button>
              <button
                onClick={() => setShowQuickService(true)}
                className="text-left bg-slate-100 text-navy-800 text-[11.5px] font-bold px-2.5 py-1.5 rounded-lg hover:bg-slate-200 transition-colors"
              >
                ⚡ Quick Service
              </button>
              <button
                onClick={() => navigate('/dashboard/staff/performance')}
                className="text-left bg-slate-100 text-navy-800 text-[11.5px] font-bold px-2.5 py-1.5 rounded-lg hover:bg-slate-200 transition-colors"
              >
                📊 View Reports
              </button>
            </div>

            {/* Application status */}
            {trackingStats.total > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-2" style={{ flex: '1 1 150px', minWidth: 150 }}>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Applications · {trackingStats.total}</p>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 text-[11.5px] text-slate-700">
                  <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-amber-500 flex-shrink-0"></span>Pending {trackingStats.pending}</span>
                  <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-sky-500 flex-shrink-0"></span>In prog. {trackingStats.in_progress}</span>
                  <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0"></span>Done {trackingStats.completed}</span>
                  <span className="flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full bg-rose-500 flex-shrink-0"></span>Delayed {trackingStats.delayed}</span>
                </div>
              </div>
            )}

            {/* My work */}
            {statusCounts.total > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-1.5" style={{ flex: '1 1 150px', minWidth: 150 }}>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">My Work</p>
                <div className="flex flex-col gap-1 text-[12px] text-slate-700">
                  <span className="flex justify-between gap-2">Active tokens <strong className="text-slate-900">{statusCounts.total}</strong></span>
                  <span className="flex justify-between gap-2">Completed <strong className="text-slate-900">{statusCounts.completed}</strong></span>
                  <span className="flex justify-between gap-2">Collected ({period}) <strong className="text-slate-900">{formatCurrency(performance.totalCollected)}</strong></span>
                </div>
              </div>
            )}

            {/* Monthly target */}
            {performance.monthlyTarget > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex items-center gap-2.5" style={{ flex: '1 1 160px', minWidth: 160 }}>
                <div className="relative flex-shrink-0" style={{ width: 52, height: 52 }}>
                  <svg viewBox="0 0 36 36" width="52" height="52" className="-rotate-90">
                    <circle cx="18" cy="18" r="15" fill="none" stroke="#E2E8F0" strokeWidth="4" />
                    <circle
                      cx="18" cy="18" r="15" fill="none" stroke="#1E3A5F" strokeWidth="4" strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={circumference * (1 - Math.min(performance.targetProgress, 100) / 100)}
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-[11px] font-extrabold text-slate-900">
                    {Math.round(performance.targetProgress)}%
                  </span>
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-0.5">Monthly Target</p>
                  <p className="text-[11.5px] text-slate-600">{formatCurrency(performance.currentAchieved)} of {formatCurrency(performance.monthlyTarget)}</p>
                  <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold bg-slate-100 text-navy-800 rounded-full px-2 py-0.5">
                    <FiAward className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                    {performance.incentiveScore} · {scoreLabel}
                  </div>
                </div>
              </div>
            )}

            {/* Today's services: NEW */}
            <div
              className={`rounded-2xl border p-3 flex flex-col gap-2 ${
                todayServiceBreakdown.total > 0 ? 'border-sky-200 bg-sky-50/50' : 'border-slate-200 bg-white'
              }`}
              style={{ flex: '1 1 190px', minWidth: 190 }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <p className={`text-[11px] font-bold uppercase tracking-wide ${todayServiceBreakdown.total > 0 ? 'text-sky-700' : 'text-slate-400'}`}>
                  Today's Services{todayServiceBreakdown.total > 0 ? ` · ${todayServiceBreakdown.total}` : ''}
                </p>
                <span className="text-[9px] font-extrabold bg-sky-100 text-sky-700 px-1.5 py-0.5 rounded-full flex-shrink-0">NEW</span>
              </div>
              {todayServiceBreakdown.total > 0 ? (
                <div className="flex items-end gap-2.5">
                  {todayServiceBreakdown.bars.map(([name, count], i) => {
                    const barHeight = Math.max(6, (count / maxTodayServiceCount) * 26);
                    return (
                      <div key={name} className="flex flex-col items-center gap-1" style={{ width: 30 }}>
                        <span className="text-[9px] font-bold text-slate-700 leading-none">{count}</span>
                        <div
                          className={`w-full rounded-t ${i === 0 ? 'bg-navy-800' : i === 1 ? 'bg-sky-500' : i === 2 ? 'bg-sky-300' : 'bg-sky-100'}`}
                          style={{ height: barHeight }}
                        ></div>
                        <span className="text-[8.5px] text-slate-400 leading-none truncate" style={{ maxWidth: 30 }} title={name}>
                          {name}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11.5px] text-slate-400">No services completed yet today.</p>
              )}
            </div>

            {/* Target trend */}
            {trendMonths.length >= 2 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-2" style={{ flex: '1 1 170px', minWidth: 170 }}>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Target Trend · {trendMonths.length} mo.</p>
                <div className="flex items-end gap-1.5" style={{ height: 40 }}>
                  {trendMonths.map((h, i) => {
                    const pct = h.percent || 0;
                    const barHeight = Math.max(4, (pct / trendMaxPercent) * 26);
                    const isLast = i === trendMonths.length - 1;
                    return (
                      <div key={h.month} className="flex flex-col items-center justify-end gap-0.5" style={{ width: 20, height: 40 }}>
                        <span className="text-[8px] font-semibold text-slate-500 leading-none">{Math.round(pct)}%</span>
                        <div className={`w-full rounded-t ${pct >= 100 ? 'bg-emerald-500' : isLast ? 'bg-navy-800' : 'bg-slate-200'}`} style={{ height: barHeight }}></div>
                        <span className="text-[8px] text-slate-400 leading-none">{new Date(h.month).toLocaleString('en-IN', { month: 'short' })}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Service charge growth */}
            {trendMonths.length >= 2 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-2" style={{ flex: '1 1 170px', minWidth: 170 }}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Charge Growth</p>
                  {chargeGrowthPct !== null && (
                    <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-full flex-shrink-0 ${chargeGrowthPct >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                      {chargeGrowthPct >= 0 ? '↑' : '↓'} {Math.abs(chargeGrowthPct)}%
                    </span>
                  )}
                </div>
                <div className="flex items-end gap-1.5" style={{ height: 40 }}>
                  {trendMonths.map((h, i) => {
                    const amt = h.achieved || 0;
                    const barHeight = Math.max(4, (amt / trendMaxAchieved) * 26);
                    const isLast = i === trendMonths.length - 1;
                    return (
                      <div key={h.month} className="flex flex-col items-center justify-end gap-0.5" style={{ width: 24, height: 40 }} title={formatCurrency(amt)}>
                        <div className={`w-full rounded-t ${isLast ? 'bg-navy-800' : 'bg-slate-200'}`} style={{ height: barHeight }}></div>
                        <span className="text-[8px] text-slate-400 leading-none">{new Date(h.month).toLocaleString('en-IN', { month: 'short' })}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Hours worked */}
            {attendanceHistory !== null && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-2" style={{ flex: '1 1 170px', minWidth: 170 }}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Hours Worked · 7d</p>
                  <span className="text-[11px] font-bold text-slate-900">{weeklyHours.toFixed(1)}h</span>
                </div>
                <div className="flex items-end gap-1" style={{ height: 40 }}>
                  {last7Days.map((d, i) => {
                    const barHeight = Math.max(3, (d.hours / maxDailyHours) * 26);
                    const isToday = i === last7Days.length - 1;
                    return (
                      <div key={d.key} className="flex flex-col items-center justify-end gap-0.5" style={{ width: 16, height: 40 }} title={`${d.label}: ${d.hours > 0 ? d.hours.toFixed(1) + 'h' : '—'}`}>
                        <div className={`w-full rounded-t ${isToday ? 'bg-sky-500' : 'bg-slate-200'}`} style={{ height: barHeight }}></div>
                        <span className="text-[8px] text-slate-400 leading-none">{d.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Upcoming */}
            {(nextTask || nextEvent) && (
              <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col gap-1.5 justify-center" style={{ flex: '1 1 190px', minWidth: 190 }}>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Upcoming</p>
                {nextTask && (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-slate-700">
                    <FiCheckSquare className="h-3.5 w-3.5 text-navy-700 flex-shrink-0" aria-hidden="true" />
                    <span className="truncate" title={nextTask.title}>{nextTask.title} · due {formatDate(nextTask.due_date)}</span>
                  </div>
                )}
                {nextEvent && (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-slate-700">
                    <FiCalendar className="h-3.5 w-3.5 text-navy-700 flex-shrink-0" aria-hidden="true" />
                    <span className="truncate" title={nextEvent.title}>{nextEvent.title} · {getEventDayLabel(nextEvent.date || nextEvent.start_datetime)}</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {/* ========================================= */}
      
      {/* Original Header */}
      <div className="bg-white border-b border-slate-200 sticky top-0 z-10 shadow-sm">
        <div className="px-6 py-6">
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center space-x-3">
              <div className="w-12 h-12 bg-gradient-to-br from-navy-500 to-navy-700 rounded-xl flex items-center justify-center shadow-lg">
                <FiTrendingUp className="text-white h-6 w-6" />
              </div>
              <div>
                <h1 className="font-bold text-slate-900 text-2xl">Service Dashboard</h1>
                <p className="text-slate-600 text-sm">Manage tokens, track services, and view performance</p>
              </div>
            </div>
            <div className="flex items-center space-x-3">
              {/* Period Selector */}
              <div className="relative">
                <button
                  onClick={() => setShowDatePicker(!showDatePicker)}
                  className="flex items-center space-x-2 px-4 py-2 border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors"
                >
                  <FiCalendar className="h-4 w-4 text-slate-500" />
                  <span className="text-sm">
                    {period === 'today' && 'Today'}
                    {period === 'week' && 'This Week'}
                    {period === 'month' && 'This Month'}
                    {period === 'quarter' && 'This Quarter'}
                    {period === 'year' && 'This Year'}
                    {period === 'custom' && 'Custom Range'}
                  </span>
                  <FiChevronRight className="h-4 w-4 text-slate-500 transform rotate-90" />
                </button>
                
                <AnimatePresence>
                  {showDatePicker && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setShowDatePicker(false)} />
                      <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 10 }}
                        className="absolute top-full mt-2 right-0 bg-white border border-slate-200 rounded-xl shadow-lg z-50 w-64"
                      >
                        <div className="p-3">
                          <button
                            onClick={() => { setPeriod('today'); setShowDatePicker(false); }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-sm ${period === 'today' ? 'bg-slate-100 text-navy-700' : 'hover:bg-slate-50'}`}
                          >
                            Today
                          </button>
                          <button
                            onClick={() => { setPeriod('week'); setShowDatePicker(false); }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-sm ${period === 'week' ? 'bg-slate-100 text-navy-700' : 'hover:bg-slate-50'}`}
                          >
                            This Week
                          </button>
                          <button
                            onClick={() => { setPeriod('month'); setShowDatePicker(false); }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-sm ${period === 'month' ? 'bg-slate-100 text-navy-700' : 'hover:bg-slate-50'}`}
                          >
                            This Month
                          </button>
                          <button
                            onClick={() => { setPeriod('quarter'); setShowDatePicker(false); }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-sm ${period === 'quarter' ? 'bg-slate-100 text-navy-700' : 'hover:bg-slate-50'}`}
                          >
                            This Quarter
                          </button>
                          <button
                            onClick={() => { setPeriod('year'); setShowDatePicker(false); }}
                            className={`w-full text-left px-3 py-2 rounded-xl text-sm ${period === 'year' ? 'bg-slate-100 text-navy-700' : 'hover:bg-slate-50'}`}
                          >
                            This Year
                          </button>
                          <div className="border-t border-slate-200 my-2"></div>
                          <div className="space-y-2">
                            <input
                              type="date"
                              value={customDateRange.from}
                              onChange={(e) => setCustomDateRange(prev => ({ ...prev, from: e.target.value }))}
                              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                              placeholder="From Date"
                              aria-label="From date"
                            />
                            <input
                              type="date"
                              value={customDateRange.to}
                              onChange={(e) => setCustomDateRange(prev => ({ ...prev, to: e.target.value }))}
                              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
                              placeholder="To Date"
                              aria-label="To date"
                            />
                            <button
                              onClick={() => { setPeriod('custom'); setShowDatePicker(false); }}
                              className="w-full px-3 py-2 bg-navy-700 text-white rounded-xl text-sm hover:bg-navy-800"
                            >
                              Apply
                            </button>
                          </div>
                        </div>
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
              
              <span className="hidden md:inline text-xs text-slate-500">Last updated: {lastUpdated.toLocaleTimeString()}</span>
              <button
                onClick={refreshTokens}
                className="p-2 bg-slate-100 rounded-xl hover:bg-slate-200 transition-colors"
                title="Refresh"
                aria-label="Refresh tokens"
              >
                <FiRefreshCw className="h-4 w-4 text-slate-600" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <main id="sd-main" className="p-6 pb-24">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="w-full">
          
              {/* Stats Toggle Header */}
              <div className="flex items-center justify-between mb-4 mt-2">
                <h2 className="text-lg font-bold text-slate-900">Today at a glance</h2>
                <div className="bg-slate-100 p-1 rounded-xl inline-flex">
                  <button aria-pressed={statView === 'applications'} onClick={() => setStatView('applications')} className={`px-4 py-2 min-h-[40px] text-sm font-bold rounded-lg transition-all ${statView === 'applications' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>Applications</button>
                  <button aria-pressed={statView === 'tokens'} onClick={() => setStatView('tokens')} className={`px-4 py-2 min-h-[40px] text-sm font-bold rounded-lg transition-all ${statView === 'tokens' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>Walk-in Tokens</button>
                </div>
              </div>

              {/* Stats Row */}
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 mb-6">
                {statView === 'applications' ? (
                  <>
                    <StatCard title="Total Apps" value={trackingStats.total || 0} icon={FiTarget} color="bg-slate-600" />
                    <StatCard title="Pending" value={trackingStats.pending || 0} icon={FiClock} color="bg-amber-500" />
                    <StatCard title="In Progress" value={trackingStats.in_progress || 0} icon={FiPlayCircle} color="bg-navy-500" />
                    <StatCard title="Completed" value={trackingStats.completed || 0} icon={FiCheckCircle} color="bg-emerald-500" />
                    <StatCard title="Delayed" value={trackingStats.delayed || 0} icon={FiAlertCircle} color="bg-rose-500" />
                  </>
                ) : (
                  <>
                    <StatCard title="Total Tokens" value={statusCounts.total} icon={FiUsers} color="bg-slate-600" />
                    <StatCard title="Pending" value={statusCounts.pending} icon={FiClock} color="bg-amber-500" />
                    <StatCard title="In Progress" value={statusCounts.inProgress} icon={FiPlayCircle} color="bg-navy-500" />
                    <StatCard title="Completed" value={statusCounts.completed} icon={FiCheckCircle} color="bg-emerald-500" />
                    <StatCard title="Campaign" value={statusCounts.campaign} icon={FiAward} color="bg-navy-500" />
                  </>
                )}
              </div>

              {/* ===== STEP 2: GLANCE STRIP ===== */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">

                {/* Score */}
                <div
                  onClick={scrollToPerf}
                  role="button"
                  tabIndex={0}
                  aria-label="Performance score. Press to jump to performance details"
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); scrollToPerf(); } }}
                  className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm cursor-pointer hover:border-navy-500 transition-colors"
                >
                  <p className="text-xs font-semibold text-slate-600 flex items-center mb-3">
                    <FiAward className="h-3.5 w-3.5 mr-1.5 text-navy-700" />
                    Performance score
                  </p>
                  {performanceLoading ? (
                    <div className="h-14 bg-slate-200 animate-pulse rounded" />
                  ) : (
                    <>
                      <p className="text-2xl font-black text-slate-900">{performance.incentiveScore}%</p>
                      <p className="text-xs text-slate-500 mb-2">{scoreLabel}</p>
                      <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                        <div className={`h-full rounded-full ${scoreColor}`} style={{ width: `${Math.min(performance.incentiveScore, 100)}%` }} />
                      </div>
                      <p className="text-xs text-slate-500 mt-2">Score based on collection rate (50%), revenue efficiency (30%), and consistency (20%)</p>
                    </>
                  )}
                </div>

                {/* Tasks */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <p className="text-xs font-semibold text-slate-600 flex items-center mb-3">
                    <FiCheckSquare className="h-3.5 w-3.5 mr-1.5 text-navy-700" />
                    Pending tasks
                  </p>
                  <p className="text-2xl font-black text-slate-900">{myTasks.length}</p>
                  {overdueTasks.length > 0 ? (
                    <p className="text-xs font-bold text-rose-600 mt-1">{overdueTasks.length} overdue</p>
                  ) : nextTask ? (
                    <p className="text-xs text-slate-500 mt-1 truncate" title={nextTask.title}>
                      Next: {nextTask.title}
                    </p>
                  ) : (
                    <p className="text-xs text-emerald-700 mt-1">All clear</p>
                  )}
                </div>

                {/* Next event */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                  <p className="text-xs font-semibold text-slate-600 flex items-center mb-3">
                    <FiCalendar className="h-3.5 w-3.5 mr-1.5 text-navy-700" />
                    Next event
                  </p>
                  {nextEvent ? (
                    <>
                      <p className="text-sm font-bold text-slate-900 line-clamp-2" title={nextEvent.title}>{nextEvent.title}</p>
                      <p className="text-xs text-slate-500 mt-1">{getEventDayLabel(nextEvent.date || nextEvent.start_datetime)}</p>
                    </>
                  ) : (
                    <p className="text-xs text-slate-500">Nothing upcoming</p>
                  )}
                </div>
              </div>

          {/* ===== LAYOUT F: MAIN WORK AREA + MY DAY PANEL ===== */}
          <div className="flex flex-col xl:flex-row xl:flex-wrap 2xl:flex-nowrap gap-6 items-start">

            {/* Main column – stats, work queue, activity, performance */}
            <div className="flex-1 min-w-0 w-full">
              {/* Floating Action Button */}
              <button
                onClick={() => setShowQuickService(true)}
                aria-label="Quick service"
                title="Quick service"
                className="fixed bottom-8 right-8 bg-navy-700 text-white p-4 rounded-full shadow-lg hover:bg-navy-800 transition-all z-20"
              >
                <FiPlus className="h-6 w-6" />
              </button>

              {/* Search & Filter Bar */}
              <div className="flex flex-wrap gap-4 mb-6 items-center">
                <div className="relative flex-1 max-w-md">
                  <FiSearch className="absolute left-3 top-1/2 transform -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    aria-label="Search tokens"
                    placeholder="Search by token, customer name, or phone..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 pr-4 py-2.5 w-full border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500"
                  />
                </div>
                <select aria-label="Date range" value={activeDate} onChange={(e) => setActiveDate(e.target.value)} className="border border-slate-300 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500">
                  <option value="today">Today</option>
                  <option value="yesterday">Yesterday</option>
                  <option value="week">This Week</option>
                  <option value="all">All Time</option>
                </select>
                {/* The staff member's own wallet is shown in the welcome banner */}
              </div>

              <div className="flex flex-col gap-6">
              {/* Work queue: shown only when there is something to work on (or Applications is opened) */}
              {(activeTokens.length > 0 || campaignTokens.length > 0 || onlineBookings.length > 0 || processingBookings.length > 0) ? (
              <>
              <div role="region" aria-label="Work queue" className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col max-h-[min(850px,85vh)]">
                
                {/* Master Workspace Tabs */}
                <div role="tablist" aria-label="Work queue sections" className="flex p-3 border-b border-slate-200 bg-slate-50/80 gap-2 overflow-x-auto hide-scrollbar">
                  <button role="tab" aria-selected={workspaceTab === 'tokens'} onClick={() => { setWorkspaceTab('tokens'); setStatView('tokens'); }} className={`flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold whitespace-nowrap transition-all ${workspaceTab === 'tokens' ? 'bg-white text-navy-700 shadow-sm border border-slate-200' : 'text-slate-600 hover:bg-slate-200/50'}`}>
                    <FiUsers className="h-4 w-4" />
                    Walk-in Tokens
                    <span className={`px-2 py-0.5 rounded-full text-xs ${workspaceTab === 'tokens' ? 'bg-slate-200 text-navy-700' : 'bg-slate-200 text-slate-600'}`}>{statusCounts.total}</span>
                  </button>
                  <button role="tab" aria-selected={workspaceTab === 'queue'} onClick={() => setWorkspaceTab('queue')} className={`flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold whitespace-nowrap transition-all ${workspaceTab === 'queue' ? 'bg-white text-navy-700 shadow-sm border border-slate-200' : 'text-slate-600 hover:bg-slate-200/50'}`}>
                    <FiGlobe className="h-4 w-4" />
                    Online Queue
                    <span className={`px-2 py-0.5 rounded-full text-xs ${workspaceTab === 'queue' ? 'bg-slate-200 text-navy-700' : 'bg-slate-200 text-slate-600'}`}>{onlineBookings.length}</span>
                  </button>
                  <button role="tab" aria-selected={workspaceTab === 'processing'} onClick={() => setWorkspaceTab('processing')} className={`flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold whitespace-nowrap transition-all ${workspaceTab === 'processing' ? 'bg-white text-emerald-700 shadow-sm border border-slate-200' : 'text-slate-600 hover:bg-slate-200/50'}`}>
                    <FiPlayCircle className="h-4 w-4" />
                    My Online Work
                    <span className={`px-2 py-0.5 rounded-full text-xs ${workspaceTab === 'processing' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>{processingBookings.length}</span>
                  </button>
                  <button onClick={() => navigate('/dashboard/staff/track_service')} className="flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold whitespace-nowrap transition-all text-slate-600 hover:bg-slate-200/50">
                    <FiTarget className="h-4 w-4" />
                    Applications
                    <span className="px-2 py-0.5 rounded-full text-xs bg-slate-200 text-slate-600">{trackingStats.total || 0}</span>
                  </button>
                </div>

                {/* Workspace Content */}
                <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50/30 p-4 sm:p-6">
                  
                  {/* TAB 1: TOKENS */}
                  {workspaceTab === 'tokens' && (
                    <div className="space-y-4">
                      {/* Sub-Tabs for Tokens */}
                      <div className="flex gap-2 border-b border-slate-200 pb-3">
                        {['active', 'completed', 'campaign'].map(tab => (
                          <button
                            key={tab}
                            aria-pressed={activeView === tab}
                            onClick={() => setActiveView(tab)}
                            className={`px-4 py-2 min-h-[40px] rounded-full text-xs font-bold capitalize transition-colors ${
                              activeView === tab ? 'bg-navy-700 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                            }`}
                          >
                            {tab}
                          </button>
                        ))}
                      </div>

                      {Object.keys(groupedTokens).length === 0 ? (
                        <div className="text-center py-16 text-slate-500">
                          <FiPlayCircle className="mx-auto h-12 w-12 mb-3 opacity-30"/>
                          <p className="font-medium">No tokens found</p>
                        </div>
                      ) : (
                        <div className="space-y-6">
                          {Object.entries(groupedTokens).map(([date, dateTokens]) => (
                            <div key={date}>
                              <div className="flex items-center gap-2 mb-3 pl-1">
                                <FiCalendar className="h-4 w-4 text-navy-500" />
                                <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">{formatDateUI(date)}</h3>
                                <div className="h-px bg-slate-200 flex-1 ml-2"></div>
                              </div>
                              <div className="grid grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3 gap-3">
                                {dateTokens.map(token => {
                                  const isAssignedToMe = String(token.staffId || '').trim() === String(staffId).trim();
                                  const isUnassigned = !token.staffId || token.staffId === 'null';
                                  
                                  return (
                                    <div key={token.tokenId} className="flex items-center justify-between p-3 bg-white border border-slate-200 rounded-xl hover:shadow-md hover:border-navy-500 transition-all group">
                                      <div className="flex items-center gap-3 min-w-0 flex-1">
                                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 ${
                                          activeView === 'completed' ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' :
                                          activeView === 'campaign' ? 'bg-slate-100 text-navy-700 border border-slate-200' :
                                          'bg-slate-100 text-navy-700 border border-slate-200'
                                        }`}>
                                          {shortenTokenId(token.tokenId)}
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center gap-2 mb-0.5">
                                            <h4 className="font-bold text-slate-900 text-sm truncate">{token.customerName || 'Customer'}</h4>
                                            <span className={`px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wider ${getStatusBadgeColor(token.status)}`}>
                                              {token.status?.replace('-', ' ')}
                                            </span>
                                            {isAssignedToMe && activeView === 'active' && <span className="bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded text-xs font-bold">Mine</span>}
                                          </div>
                                          <p className="text-xs text-slate-500 truncate flex items-center gap-2">
                                            <span className="font-medium text-slate-700">{getCategoryName(token.categoryId)}</span>
                                            <span className="w-1 h-1 bg-slate-300 rounded-full"></span>
                                            <span>{formatTime(token.createdAt)}</span>
                                            {token.phone && <><span className="w-1 h-1 bg-slate-300 rounded-full"></span><CustomerPhone phone={token.phone} name={token.customerName} className="hover:text-navy-700 hover:underline" /></>}
                                          </p>
                                        </div>
                                      </div>
                                      
                                      <div className="flex items-center gap-2 pl-3 shrink-0">
                                        {(activeView === 'active' || activeView === 'campaign') && (token.status === 'pending' || token.status === 'in-progress') && (isAssignedToMe || isUnassigned) && (
                                          <>
                                            <button 
                                              onClick={() => handleStartService(token.tokenId, token.staffId, token.status)} 
                                              className="px-3 py-2 min-h-[40px] bg-navy-700 text-white rounded-xl hover:bg-navy-800 flex items-center gap-1.5 text-xs font-semibold shadow-sm transition-colors"
                                            >
                                              <FiPlayCircle className="h-3.5 w-3.5" /> {token.status === 'pending' ? 'Start' : 'Resume'}
                                            </button>
                                            <button 
                                              onClick={() => openCancelModal(token)} 
                                              className="p-2.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600 rounded-xl transition-colors"
                                              title="Cancel Token"
                                              aria-label={`Cancel token ${token.tokenId}`}
                                            >
                                              <FiXCircle className="h-4 w-4" />
                                            </button>
                                          </>
                                        )}
                                        {(activeView === 'completed' || (activeView === 'campaign' && token.status === 'completed')) && (
                                          <button onClick={() => handleViewDetails(token.tokenId, token.trackingId)} className="px-3 py-2 min-h-[40px] bg-white border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-50 flex items-center gap-1.5 text-xs font-semibold shadow-sm transition-colors">
                                            <FiBarChart2 className="h-3.5 w-3.5" /> Details
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* TAB 2: ONLINE QUEUE */}
                  {workspaceTab === 'queue' && (
                    <div className="space-y-3">
                      {onlineBookings.length === 0 ? (
                        <div className="text-center py-16 text-slate-500">
                          <FiGlobe className="mx-auto h-12 w-12 mb-3 opacity-30"/>
                          <p className="font-medium">No pending online bookings</p>
                        </div>
                      ) : (
                        onlineBookings.map(booking => (
                          <div key={booking.id} className="flex items-center justify-between p-4 bg-white border border-slate-200 rounded-xl hover:shadow-md transition-all group">
                            <div className="flex items-center gap-4 min-w-0">
                              <div className="w-10 h-10 bg-slate-100 text-navy-700 border border-slate-200 rounded-xl flex items-center justify-center font-bold text-sm shrink-0">#{booking.id}</div>
                              <div className="min-w-0">
                                <h4 className="font-bold text-slate-900 text-sm truncate">{booking.customer_name}</h4>
                                <p className="text-xs text-slate-500 mt-0.5 truncate">{getCategoryName(booking.service_id)} • {getSubcategoryName(booking.service_id, booking.subcategory_id)}</p>
                                <p className="text-xs text-slate-500 mt-1 font-mono">{new Date(booking.applied_at).toLocaleString()}</p>
                                {booking.requested_centre_id ? (
                                  <span className={`inline-block mt-1.5 px-2 py-0.5 rounded-full text-xs font-medium border ${
                                    String(booking.requested_centre_id) === String(localStorage.getItem('centre_id'))
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : 'bg-amber-50 text-amber-700 border-amber-200'
                                  }`}>
                                    Booked for {booking.requested_centre_name || `Centre #${booking.requested_centre_id}`}
                                  </span>
                                ) : (
                                  <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full text-xs font-medium border bg-slate-50 text-slate-600 border-slate-200">Any centre</span>
                                )}
                                {booking.service_data?.missing_documents?.length > 0 && (
                                  <span
                                    className="ml-1.5 inline-block mt-1.5 px-2 py-0.5 rounded-full text-xs font-medium border bg-amber-50 text-amber-700 border-amber-200"
                                    title={booking.service_data.missing_documents.join(', ')}
                                  >
                                    {booking.service_data.missing_documents.length} document{booking.service_data.missing_documents.length === 1 ? '' : 's'} to collect
                                  </span>
                                )}
                              </div>
                            </div>
                            <button onClick={() => handleTakeWork(booking.id)} className="px-4 py-2 min-h-[40px] bg-navy-700 text-white text-xs font-bold rounded-xl hover:bg-navy-800 shadow-sm shrink-0 transition-colors">
                              Take Work
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {/* TAB 3: MY ONLINE WORK */}
                  {workspaceTab === 'processing' && (
                    <div className="space-y-3">
                      {processingBookings.length === 0 ? (
                        <div className="text-center py-16 text-slate-500">
                          <FiCheckSquare className="mx-auto h-12 w-12 mb-3 opacity-30"/>
                          <p className="font-medium">No active online work</p>
                        </div>
                      ) : (
                        processingBookings.map(booking => (
                          <div key={booking.id} className="flex items-center justify-between p-4 bg-white border border-emerald-100 rounded-xl hover:shadow-md transition-all group">
                            <div className="flex items-center gap-4 min-w-0">
                              <div className="w-10 h-10 bg-emerald-50 text-emerald-700 border border-emerald-100 rounded-xl flex items-center justify-center font-bold text-sm shrink-0">#{booking.id}</div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 mb-0.5">
                                  <h4 className="font-bold text-slate-900 text-sm truncate">{booking.customer_name}</h4>
                                  <span className="bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded text-xs font-bold uppercase tracking-wider">Assigned to you</span>
                                </div>
                                <p className="text-xs text-slate-500 truncate">{getCategoryName(booking.service_id)} • {getSubcategoryName(booking.service_id, booking.subcategory_id)}</p>
                                <p className="text-xs text-slate-500 mt-1 font-mono">Taken at: {new Date(booking.taken_at || booking.applied_at).toLocaleString()}</p>
                              </div>
                            </div>
                            <button onClick={() => handleStartOnlineService(booking)} className="px-4 py-2 min-h-[40px] bg-emerald-700 text-white text-xs font-bold rounded-xl hover:bg-emerald-800 shadow-sm shrink-0 flex items-center gap-1.5 transition-colors">
                              <FiPlayCircle className="h-4 w-4" /> Start
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              </div>
              </>
              ) : (
              <div role="status" className="bg-white rounded-2xl border border-slate-200 shadow-sm px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <FiCheckCircle className="h-5 w-5 text-emerald-600 shrink-0" />
                  <p className="text-sm font-medium text-slate-800">No tokens or online requests right now. New ones will appear here automatically.</p>
                </div>
                <button
                  onClick={() => navigate('/dashboard/staff/track_service')}
                  className="px-4 py-2 min-h-[40px] rounded-xl text-sm font-semibold border border-slate-200 text-navy-700 hover:bg-slate-50 shrink-0"
                >
                  View applications ({trackingStats.total})
                </button>
              </div>
              )}


              </div>

              <div className="mt-6">
              {/* ===== STEP 3: PERFORMANCE DETAILS ROW ===== */}
              <div id="perf-details" role="region" aria-label="Performance details" className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-6 items-stretch scroll-mt-20">

                {/* 3a: MONTHLY & DAILY TARGET METER */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                  <h3 className="font-semibold text-slate-900 text-sm flex items-center mb-4">
                    <FiTarget className="h-4 w-4 mr-2 text-navy-700" />
                    Target (+10% Growth)
                  </h3>
              
                  {performanceLoading ? (
                    <div className="h-24 bg-slate-200 animate-pulse rounded"></div>
                  ) : (
                    <div>
                      {/* --- MONTHLY PROGRESS --- */}
                      <div className="flex justify-between items-end mb-2">
                        <div>
                          <p className="text-xs text-slate-500 font-medium">Month Achieved</p>
                          <p className="text-xl font-black text-slate-900">
                            {formatCurrency(performance.currentAchieved)}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs text-slate-500 font-medium">Month Target</p>
                          <p className="text-lg font-bold text-slate-900">
                            {formatCurrency(performance.monthlyTarget)}
                          </p>
                        </div>
                      </div>
                  
                      <div role="progressbar" aria-label="Monthly target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(performance.targetProgress, 100))} className="w-full bg-slate-100 rounded-full h-3 mb-1 overflow-hidden shadow-inner">
                        <div 
                          className={`h-full rounded-full transition-all duration-1000 ${
                            performance.targetProgress >= 100 ? 'bg-emerald-500' :
                            performance.targetProgress >= 50 ? 'bg-amber-400' : 
                            'bg-rose-500'
                          }`}
                          style={{ width: `${Math.min(performance.targetProgress, 100)}%` }}
                        ></div>
                      </div>
                      <p className="text-xs font-bold text-slate-500 text-right mb-4">
                        {performance.targetProgress.toFixed(1)}% Completed
                      </p>

                      <div className="border-t border-slate-100 mb-4"></div>

                      {/* --- DAILY PROGRESS --- */}
                      <div className="bg-slate-100/50 rounded-xl p-3 border border-slate-100">
                        <div className="flex justify-between items-center mb-2">
                          <h4 className="text-xs font-bold text-navy-800 flex items-center gap-1.5">
                            <FiActivity className="h-3 w-3 text-navy-700" />
                            Today's Goal
                          </h4>
                          <span className="text-xs font-bold text-navy-700">
                            {formatCurrency(performance.todayAchieved)} / {formatCurrency(performance.dailyTarget)}
                          </span>
                        </div>
                    
                        <div className="w-full bg-slate-200/50 rounded-full h-2 overflow-hidden">
                          <div 
                            className={`h-full rounded-full transition-all duration-1000 ${
                              performance.todayAchieved >= performance.dailyTarget ? 'bg-emerald-500' : 'bg-navy-500'
                            }`}
                            style={{ 
                              width: `${Math.min(performance.dailyTarget > 0 ? (performance.todayAchieved / performance.dailyTarget) * 100 : 0, 100)}%` 
                            }}
                          ></div>
                        </div>
                        {performance.todayAchieved >= performance.dailyTarget && performance.dailyTarget > 0 && (
                           <p className="text-xs font-bold text-emerald-700 mt-1.5 flex items-center gap-1">
                             <FiCheckCircle className="h-3 w-3" /> Daily target met!
                           </p>
                        )}
                      </div>
                      {/* --- PREVIOUS MONTHS --- */}
                      {targetHistory.length > 0 && (
                        <div className="mt-4 pt-4 border-t border-slate-100">
                          <div className="flex items-center justify-between mb-2">
                            <h4 className="text-xs font-bold text-slate-700">Previous months</h4>
                            {targetStreak >= 2 && (
                              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                                🔥 {targetStreak} months in a row
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {[...targetHistory].reverse().map((h) => {
                              const met = h.percent >= 100;
                              return (
                                <div
                                  key={h.month}
                                  title={`Target ${formatCurrency(h.target)} · Achieved ${formatCurrency(h.achieved)}`}
                                  className={`flex-shrink-0 rounded-xl px-2.5 py-1.5 text-center border ${
                                    met ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                        : 'bg-rose-50 border-rose-200 text-rose-700'
                                  }`}
                                >
                                  <p className="text-xs font-medium">
                                    {new Date(h.month).toLocaleString('en-IN', { month: 'short' })}
                                  </p>
                                  <p className="text-xs font-bold">
                                    {met ? '✓' : '✗'} {Math.round(h.percent || 0)}%
                                  </p>
                                </div>
                              );
                            })}
                          </div>

                          {lastMonth && (
                            <p className="text-xs text-slate-500 mt-2">
                              Last month:{' '}
                              {lastMonth.percent >= 100
                                ? <span className="font-semibold text-emerald-700">target achieved 🎉</span>
                                : <span className="font-semibold text-rose-600">
                                    {formatCurrency(Math.max(lastMonth.target - lastMonth.achieved, 0))} short of target
                                  </span>}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 3c: PERFORMANCE METRICS */}
                <div className="bg-white rounded-2xl border border-slate-200 p-5">
                  <h3 className="font-semibold text-slate-900 text-sm flex items-center mb-4">
                    <FiActivity className="h-4 w-4 mr-2 text-navy-700" />
                    Performance Metrics
                  </h3>
                  {performanceLoading ? (
                    <div className="space-y-3">
                      <div className="h-8 bg-slate-200 animate-pulse rounded"></div>
                      <div className="h-8 bg-slate-200 animate-pulse rounded"></div>
                      <div className="h-8 bg-slate-200 animate-pulse rounded"></div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div>
                        <div className="flex justify-between mb-1 text-sm">
                          <span className="text-slate-600">Completion Rate</span>
                          <span className="font-medium text-slate-900">{performance.completionRate}%</span>
                        </div>
                        <div role="progressbar" aria-label="Completion rate" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(performance.completionRate) || 0} className="w-full bg-slate-200 rounded-full h-2">
                          <div className="bg-emerald-600 h-2 rounded-full" style={{ width: `${performance.completionRate}%` }} />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between mb-1 text-sm">
                          <span className="text-slate-600">Avg Transaction Value</span>
                          <span className="font-medium text-slate-900">{formatCurrency(performance.avgTransactionValue)}</span>
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-2">
                          <div
                            className="bg-navy-700 h-2 rounded-full"
                            style={{ width: `${Math.min((performance.avgTransactionValue / 1000) * 100, 100)}%` }}
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between mb-1 text-sm">
                          <span className="text-slate-600">Customer Satisfaction</span>
                          <span className="font-medium text-slate-900">{performance.customerSatisfaction}</span>
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-2">
                          <div
                            className="bg-navy-700 h-2 rounded-full"
                            style={{ width: `${(performance.avgRating / 5) * 100}%` }}
                          />
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100">
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-600">Collection Rate</span>
                          <span className="font-medium text-slate-900">{performance.collectionRate}%</span>
                        </div>
                        <div className="flex justify-between text-sm mt-2">
                          <span className="text-slate-600">Total Revenue</span>
                          <span className="font-medium text-slate-900">{formatCurrency(performance.totalCollected)}</span>
                        </div>
                        <div className="flex justify-between text-sm mt-2">
                          <span className="text-slate-600">Total Services</span>
                          <span className="font-medium text-slate-900">{performance.totalServices}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Recent Activity (Compact Version) */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col md:col-span-2 2xl:col-span-1" role="region" aria-label="Recent activity">
                <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">Recent Activity</h3>
                  <span className="text-xs font-medium text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full shadow-sm">
                    {recentServiceEntries.length} items
                  </span>
                </div>
                <div className="p-4 overflow-y-auto overflow-x-hidden max-h-[420px]">
                  {Object.keys(groupedRecentActivities).length > 0 ? (
                    <div className="space-y-6">
                      {Object.entries(groupedRecentActivities).map(([date, entries]) => (
                        <div key={date} className="relative">
                          
                          {/* Compact Date Sticky Header */}
                          <div className="flex items-center gap-2 mb-3 sticky top-0 bg-white/95 backdrop-blur-sm py-1.5 z-20 -mx-1 px-1">
                            <div className="p-1 bg-slate-100 rounded text-slate-500">
                              <FiCalendar className="h-3 w-3" />
                            </div>
                            <h4 className="text-xs font-bold text-slate-800 uppercase tracking-widest">
                              {formatDateUI(date)}
                            </h4>
                            <div className="h-px bg-slate-200 flex-1 ml-1"></div>
                          </div>

                          {/* Compact Timeline Entries */}
                          <div className="space-y-2.5 relative">
                            {entries.map((entry, index) => (
                              <div key={entry.id} className="group relative flex gap-3">
                                {index !== entries.length - 1 && (
                                  <div className="absolute left-[15px] top-8 bottom-[-10px] w-[2px] bg-slate-100 group-hover:bg-slate-200 transition-colors"></div>
                                )}
                                
                                <div className="w-8 h-8 mt-1 bg-slate-100 border border-slate-200 rounded-full flex items-center justify-center shrink-0 z-10 transition-transform group-hover:scale-110">
                                  <FiUser className="h-3.5 w-3.5 text-navy-700" />
                                </div>

                                <div className="flex-1 min-w-0 bg-white border border-slate-100 rounded-xl p-3 shadow-sm hover:shadow-md transition-all group-hover:border-slate-300 flex flex-col justify-center">
                                  
                                  <div className="flex flex-wrap justify-between items-center mb-1.5 gap-x-2 gap-y-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <p className="text-sm font-bold text-slate-900 truncate">{entry.customerName || 'Customer'}</p>
                                      
                                      <span className={`px-1.5 py-0.5 rounded text-xs font-bold uppercase tracking-wider shrink-0 ${
                                        entry.status === 'completed' ? 'bg-emerald-50 text-emerald-700' :
                                        entry.status === 'in-progress' ? 'bg-slate-100 text-navy-700' :
                                        entry.status === 'pending' ? 'bg-amber-50 text-amber-700' : 
                                        'bg-slate-50 text-slate-700'
                                      }`}>
                                        {entry.status?.replace('-', ' ')}
                                      </span>
                                    </div>
                                    
                                    <span className="text-xs font-medium text-slate-600 shrink-0">
                                      {formatTime(entry.created_at)}
                                    </span>
                                  </div>
                                  
                                  <div className="flex flex-wrap justify-between items-end gap-x-2 gap-y-1.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <p className="text-xs font-medium text-slate-600 truncate max-w-[160px]">
                                        {getCategoryName(entry.category)}
                                      </p>
                                      
                                      {entry.tokenId && (
                                        <span className="text-xs text-slate-600 font-mono font-bold before:content-['•'] before:mr-1.5">
                                          {shortenTokenId(entry.tokenId)}
                                        </span>
                                      )}
                                      
                                      {entry.workSource === 'online' && (
                                        <span className="text-xs text-navy-700 font-bold uppercase border border-slate-200 bg-slate-100 px-1 rounded flex items-center gap-0.5 ml-1">
                                          <FiGlobe className="h-2 w-2" /> Online
                                        </span>
                                      )}
                                      {entry.is_edited && (
                                        <span className="text-xs text-slate-500 font-bold uppercase border border-slate-200 bg-slate-50 px-1 rounded ml-1">
                                          Edited
                                        </span>
                                      )}
                                    </div>
                                    
                                    {(entry.tokenId || entry.tracking_id) && (
                                      <button 
                                        onClick={() => handleViewDetails(entry.tokenId, entry.tracking_id)}
                                        className="text-xs font-bold text-navy-700 bg-slate-100 hover:bg-slate-200 px-3 py-1.5 rounded-md transition-colors shrink-0 flex items-center gap-1"
                                      >
                                        Details <FiChevronRight className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-10 text-slate-600">
                      <FiActivity className="h-8 w-8 mb-2 opacity-20" />
                      <p className="text-sm font-medium">No recent activity</p>
                    </div>
                  )}
                </div>
              </div>
              </div>

              </div>

            </div>

            {/* My day panel – target, tasks, attendance & wallet, calendar */}
            <aside aria-label="My day" className="w-full xl:w-[340px] xl:shrink-0 space-y-6">
              {/* ===== TARGET (summary) ===== */}
              <div
                onClick={scrollToPerf}
                role="button"
                tabIndex={0}
                aria-label="Monthly target. Press to jump to target details"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); scrollToPerf(); } }}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm cursor-pointer hover:border-navy-500 transition-colors"
              >
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-semibold text-slate-600 flex items-center">
                    <FiTarget className="h-3.5 w-3.5 mr-1.5 text-navy-700" />
                    Target (+10% Growth)
                  </p>
                  {!performanceLoading && performance.monthlyTarget > 0 && (
                    <span className={`text-xs font-bold ${performance.targetProgress >= 100 ? 'text-emerald-700' : 'text-slate-700'}`}>
                      {performance.targetProgress.toFixed(0)}%
                    </span>
                  )}
                </div>

                {performanceLoading ? (
                  <div className="h-14 bg-slate-200 animate-pulse rounded" />
                ) : performance.monthlyTarget > 0 ? (
                  <>
                    <div className="flex justify-between items-baseline text-sm mb-1">
                      <span className="font-black text-slate-900">{formatCurrency(performance.currentAchieved)}</span>
                      <span className="text-xs text-slate-500">of {formatCurrency(performance.monthlyTarget)}</span>
                    </div>
                    <div role="progressbar" aria-label="Monthly target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(performance.targetProgress, 100))} className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                      <div className={`h-full rounded-full ${barColor(performance.targetProgress)}`}
                           style={{ width: `${Math.min(performance.targetProgress, 100)}%` }} />
                    </div>

                    <div className="flex justify-between text-xs text-slate-500 mt-2.5 mb-1">
                      <span>Today's goal</span>
                      <span className={performance.dailyTarget > 0 && performance.todayAchieved >= performance.dailyTarget ? 'font-bold text-emerald-700' : ''}>
                        {formatCurrency(performance.todayAchieved)} / {formatCurrency(performance.dailyTarget)}
                      </span>
                    </div>
                    <div role="progressbar" aria-label="Today goal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(performance.dailyTarget > 0 ? (performance.todayAchieved / performance.dailyTarget) * 100 : 0, 100))} className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${performance.dailyTarget > 0 && performance.todayAchieved >= performance.dailyTarget ? 'bg-emerald-500' : 'bg-navy-500'}`}
                        style={{ width: `${Math.min(performance.dailyTarget > 0 ? (performance.todayAchieved / performance.dailyTarget) * 100 : 0, 100)}%` }}
                      />
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-500 py-3">No target set for this month yet</p>
                )}
              </div>



              {/* ===== MY TASKS ===== */}
              <div role="region" aria-label="My pending tasks" className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-slate-900 text-sm flex items-center">
                    <FiCheckSquare className="h-4 w-4 mr-2 text-navy-700" />
                    My Pending Tasks
                  </h3>
                  <span className="bg-slate-200 text-navy-800 text-xs font-bold px-2 py-0.5 rounded-full">
                    {myTasks.length}
                  </span>
                </div>
                
                {myTasks.length === 0 ? (
                  <div className="text-center py-4 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    <p className="text-sm text-slate-500">No pending tasks! 🎉</p>
                  </div>
                ) : (
                  <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                    {myTasks.map(task => (
                      <div key={task.id} className="flex gap-3 items-start p-3 border border-slate-100 rounded-xl bg-slate-50 hover:bg-white transition shadow-sm">
                        <button 
                          onClick={() => handleCompleteTask(task.id)}
                          className="mt-0.5 p-1 text-slate-500 hover:text-emerald-700 transition-colors"
                          title="Mark as complete"
                          aria-label={`Mark task complete: ${task.title}`}
                        >
                          <FiCheckCircle className="h-5 w-5" />
                        </button>
                        <div className="flex-1">
                          <p className="text-sm font-medium text-slate-800">{task.title}</p>
                          {task.due_date && (
                            <p className="text-xs text-rose-600 mt-1 flex items-center gap-1 font-medium">
                              <FiClock className="h-3 w-3" /> Due {getEventDayLabel(task.due_date)}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* ===== UPCOMING EVENTS (AUTO-CYCLING) ===== */}
              <div 
                role="region"
                aria-label="Upcoming calendar"
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm"
                onMouseEnter={() => setIsEventsHovered(true)}
                onMouseLeave={() => setIsEventsHovered(false)}
              >
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-semibold text-slate-900 text-sm flex items-center">
                    <FiCalendar className="h-4 w-4 mr-2 text-navy-700" />
                    Upcoming Calendar
                  </h3>
                  <span className="text-xs uppercase font-bold tracking-wider text-slate-500 flex items-center gap-1">
                    {isEventsHovered ? <FiClock className="text-amber-500" /> : <FiPlayCircle className="text-emerald-500 animate-pulse" />}
                    {isEventsHovered ? 'Paused' : 'Auto'}
                  </span>
                </div>

                {/* Event Tabs */}
                <div className="flex gap-2 mb-4 overflow-x-auto hide-scrollbar pb-1">
                  {['All', 'Tasks', 'Deliveries', 'Expiries', 'Days'].map(tab => {
                    const count = upcomingEvents.filter(e => {
                      const displayKey = e.event_type || e.type;
                      if (tab === 'All') return true;
                      if (tab === 'Tasks') return e.source === 'task' || displayKey === 'task' || displayKey === 'deadline';
                      if (tab === 'Deliveries') return e.source === 'service_delivery';
                      if (tab === 'Expiries') return e.source === 'service_expiry';
                      if (tab === 'Days') return ['working', 'holiday', 'weekend'].includes(displayKey);
                      return false;
                    }).length;

                    return (
                      <button
                        key={tab}
                        aria-pressed={activeEventTab === tab}
                        onClick={() => setActiveEventTab(tab)}
                        className={`text-xs px-3 py-2 min-h-[40px] rounded-full font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                          activeEventTab === tab 
                            ? 'bg-navy-700 text-white shadow-md' 
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {tab} 
                        <span className={`px-1.5 py-0.5 rounded-full text-xs ${activeEventTab === tab ? 'bg-white/20' : 'bg-slate-200'}`}>
                          {count}
                        </span>
                      </button>
                    )
                  })}
                </div>
                
                {/* Dynamic Event Feed */}
                <motion.div 
                  key={activeEventTab}
                  initial={{ opacity: 0, y: 5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3 }}
                  className="space-y-3 max-h-60 overflow-y-auto pr-1"
                >
                  {(() => {
                    const filteredEvents = upcomingEvents.filter(e => {
                      const displayKey = e.event_type || e.type;
                      if (activeEventTab === 'All') return true;
                      if (activeEventTab === 'Tasks') return e.source === 'task' || displayKey === 'task' || displayKey === 'deadline';
                      if (activeEventTab === 'Deliveries') return e.source === 'service_delivery';
                      if (activeEventTab === 'Expiries') return e.source === 'service_expiry';
                      if (activeEventTab === 'Days') return ['working', 'holiday', 'weekend'].includes(displayKey);
                      return false;
                    });

                    if (filteredEvents.length === 0) {
                      return (
                        <div className="text-center py-6 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                          <p className="text-sm text-slate-500">No {activeEventTab.toLowerCase()} scheduled.</p>
                        </div>
                      );
                    }

                    return filteredEvents.map(event => {
                      const dayLabel = getEventDayLabel(event.date || event.start_datetime);
                      const isToday = dayLabel === 'Today';
                      const isTomorrow = dayLabel === 'Tomorrow';
                      
                      const displayKey = event.event_type || event.type;
                      
                      let Icon = FiCalendar;
                      let typeColor = 'text-navy-700 bg-slate-100 border-slate-200';
                      let badgeLabel = 'Event';
                      
                      if (event.source === 'service_delivery') {
                        Icon = FiBriefcase;
                        typeColor = 'text-navy-700 bg-slate-100 border-slate-200';
                        badgeLabel = 'Delivery';
                      } else if (event.source === 'service_expiry') {
                        Icon = FiAlertCircle;
                        typeColor = 'text-rose-600 bg-rose-50 border-rose-100';
                        badgeLabel = 'Expiry';
                      } else if (event.source === 'task' || displayKey === 'task' || displayKey === 'deadline') {
                        Icon = FiCheckSquare;
                        typeColor = 'text-emerald-700 bg-emerald-50 border-emerald-100';
                        badgeLabel = 'Task';
                      } else if (displayKey === 'working' || displayKey === 'start') {
                        Icon = FiBriefcase;
                        typeColor = 'text-emerald-700 bg-emerald-50 border-emerald-100';
                        badgeLabel = displayKey === 'working' ? 'Working Day' : 'Start';
                      } else if (displayKey === 'holiday') {
                        Icon = FiStar;
                        typeColor = 'text-rose-600 bg-rose-50 border-rose-100';
                        badgeLabel = 'Holiday';
                      } else if (displayKey === 'weekend') {
                        Icon = FiClock; 
                        typeColor = 'text-slate-600 bg-slate-50 border-slate-200';
                        badgeLabel = 'Weekend';
                      } else if (displayKey === 'announcement') {
                        Icon = FiInfo;
                        typeColor = 'text-navy-700 bg-slate-100 border-slate-200';
                        badgeLabel = 'Announcement';
                      }

                      return (
                        <div key={event.id} className={`flex items-start gap-3 p-3 rounded-xl border ${typeColor} shadow-sm transition-all hover:shadow-md group`}>
                          <div className={`mt-0.5 p-1.5 rounded-md bg-white shadow-sm shrink-0`}>
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-bold text-slate-900 truncate" title={event.title}>{event.title}</p>
                            {event.description && <p className="text-xs text-slate-600 truncate mt-0.5">{event.description}</p>}
                            <div className="flex items-center justify-between mt-1.5">
                              <p className="text-xs font-medium flex items-center gap-1">
                                <FiClock className="h-3 w-3" />
                                <span className={`${isToday ? 'text-rose-600 font-bold' : isTomorrow ? 'text-amber-700 font-bold' : 'text-slate-600'}`}>
                                  {dayLabel}
                                </span>
                              </p>
                              <span className="text-xs uppercase tracking-wider font-bold opacity-70">
                                {badgeLabel}
                              </span>
                            </div>
                          </div>
                          
                          <div className="shrink-0 flex flex-col items-center justify-center self-stretch ml-1">
                            <button
                              onClick={() => handleViewService(event)}
                              className="p-2 bg-white/60 hover:bg-white rounded-full shadow-sm text-slate-500 hover:text-navy-700 transition-all border border-black/5 opacity-80 hover:opacity-100"
                              title="Go to Service Tracking"
                              aria-label={`Open ${event.title} in service tracking`}
                            >
                              <FiExternalLink className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    });
                  })()}
                </motion.div>
              </div>
            </aside>
          </div>

        </motion.div>
      </main>
      {/* Cancel Modal */}
        {showCancelModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-800/50 backdrop-blur-sm p-4">
            <div role="dialog" aria-modal="true" aria-label="Cancel token" className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
              <h3 className="text-xl font-semibold text-slate-900 mb-2">Cancel Token</h3>
              <p className="text-slate-600 mb-4">
                Are you sure you want to cancel token <span className="font-mono font-bold">{cancelTokenData?.tokenId}</span> for <span className="font-medium">{cancelTokenData?.customerName}</span>?
              </p>
              <div className="mb-4">
                <label htmlFor="cancel-reason" className="block text-sm font-medium text-slate-700 mb-1">Reason (optional)</label>
                <textarea 
                  id="cancel-reason"
                  value={cancelReason} 
                  onChange={(e) => setCancelReason(e.target.value)} 
                  rows="3" 
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-navy-500" 
                  placeholder="e.g., customer requested, duplicate entry..." 
                />
              </div>
              <div className="flex gap-3 justify-end">
                <button 
                  onClick={() => setShowCancelModal(false)} 
                  className="px-4 py-2 text-slate-700 bg-slate-100 rounded-xl hover:bg-slate-200 transition"
                >
                  No, Keep Token
                </button>
                <button 
                  onClick={handleCancelConfirm} 
                  disabled={cancelling} 
                  className="px-4 py-2 bg-rose-600 text-white rounded-xl hover:bg-rose-700 transition disabled:opacity-50"
                >
                  {cancelling ? 'Cancelling...' : 'Yes, Cancel Token'}
                </button>
              </div>
            </div>
          </div>
        )}

      <QuickServiceModal open={showQuickService} onClose={() => setShowQuickService(false)} wallets={wallets} />
    </div>
  );
};

export default StaffDashboard;