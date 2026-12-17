import React, { useState, useEffect, useRef } from "react";
import { followKeyboard } from "@/utils/followKeyboard";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  FiSend,
  FiPaperclip,
  FiSearch,
  FiMoreVertical,
  FiBell,
  FiMenu,
  FiX,
  FiFile,
  FiChevronLeft,
  FiPlus,
  FiMic,
  FiVideo as FiVideoCall,
  FiPhoneCall,
  FiUserPlus,
  FiStar,
  FiInfo,
  FiTrash2,
  FiMail,
  FiUser,
  FiBriefcase,
  FiCalendar,
  FiMapPin,
  FiCheckSquare,
  FiCheck,
  FiMessageSquare,
  FiActivity,
  FiClock,
  FiGrid,
  FiDownload,
  FiPlusCircle,
  FiList,
  FiFilter,
  FiRepeat,
  FiGlobe,
  FiHome,
  FiEdit,
  FiPause,
  FiPlay,
  FiUsers,
  FiHeart,
  FiCoffee,
  FiRefreshCw,
  FiAlertCircle,
  FiImage,
  FiChevronRight, FiLayout,
  FiSmartphone, FiPlayCircle
} from "react-icons/fi";
import { FaRegSmile, FaEllipsisH } from "react-icons/fa";
import { IoMdCheckmarkCircle, IoMdClose } from "react-icons/io";
import { BsCircleFill } from "react-icons/bs";
import { toast } from "react-toastify";
import FilesView from "@/components/chat/FilesView";
import CalendarView from "@/components/CalendarView";
import ActivityPanel from "@/components/ActivityPanel";
import EmojiPicker from 'emoji-picker-react';
import Chat from '@/components/Chat';
import ConversationList from "@/components/chat/ConversationList";
import ChatFolders from "@/components/chat/ChatFolders";
import ConversationDetails from "@/components/chat/ConversationDetails";
import MessengerNav from "@/components/chat/MessengerNav";
import SchedulesView from "@/components/automations/SchedulesView";
import ServiceLinkChip from "@/components/automations/ServiceLinkChip";
import {
  ServiceTaskFields, ServiceTaskBadge, ServiceTaskSummary, TaskCloseNote, TaskActionButtons,
  closedStatusStyles, isServiceTask, isClosedTask, fetchServiceTitle,
} from "@/components/tasks/ServiceTaskBits";
import { socket } from "@/services/socket";
import { useLocation } from "react-router-dom";
import { todayIST, addDays } from "@/utils/dates";
import { taskContext, useOnlineUsers } from "@/components/staff/staffDirectory";
import StaffName from '@/components/staff/StaffName';
import useTags from "@/hooks/useTags";
import { TagPickerModal, TagManagerModal } from "@/components/tags/TagModals";
import AddMembersModal from "@/components/chat/AddMembersModal";
import { hasEditableMembers, isGroupAdmin, getConversationDisplayName, isAutoTasksChat } from "@/components/chat/chatUtils";

// Message types that carry an attachment (WhatsApp media + uploads)
const FILE_TYPES = ['file', 'image', 'audio', 'video', 'document'];

// ============== NEW CHAT MODAL (Grouped by Centre) ==============
const NewChatModal = ({ isOpen, onClose, onCreate, staffList, centresMap }) => {
  const [selectedUsers, setSelectedUsers] = useState([]);
  const [groupName, setGroupName] = useState('');
  const [isGroup, setIsGroup] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [chatType, setChatType] = useState('internal'); 
  const [phoneNumber, setPhoneNumber] = useState('');
  const [customerName, setCustomerName] = useState('');

  if (!isOpen) return null;

  // 1. Filter by search
  const filteredStaff = staffList.filter(staff =>
    staff.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    staff.role?.toLowerCase().includes(searchTerm.toLowerCase())
  );

  // 2. Group the filtered staff by Centre Name
  const groupedStaff = filteredStaff.reduce((acc, staff) => {
    // Prefer backend name, fallback to map, fallback to ID
    const cName = staff.centre_name || centresMap?.[staff.centre_id] || (staff.centre_id ? `Centre ${staff.centre_id}` : 'Other Staff');
    if (!acc[cName]) acc[cName] = [];
    acc[cName].push(staff);
    return acc;
  }, {});

  const sortedCentres = Object.keys(groupedStaff).sort();

  const handleCreate = async () => {
    if (isCreating) return;
    setIsCreating(true);
    if (chatType === 'internal') {
      await onCreate(selectedUsers, isGroup ? groupName : null, 'internal');
    } else {
      if (!phoneNumber.trim()) {
        toast.error('Phone number is required for WhatsApp chat');
        setIsCreating(false);
        return;
      }
      await onCreate(null, null, 'whatsapp', phoneNumber, customerName);
    }
    handleClose();
  };

  const handleClose = () => {
    setSelectedUsers([]);
    setGroupName('');
    setIsGroup(false);
    setSearchTerm('');
    setChatType('internal');
    setPhoneNumber('');
    setCustomerName('');
    setIsCreating(false);
    onClose();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
      onClick={handleClose}
    >
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 20, opacity: 0 }}
        transition={{ type: "spring", damping: 25, stiffness: 300 }}
        className="bg-white rounded-xl w-full max-w-md shadow-xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        <div className="p-6 pb-0">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-xl font-bold text-gray-800">New Conversation</h3>
            <button onClick={handleClose} disabled={isCreating} className="p-2 rounded-full hover:bg-gray-100 transition">
              <IoMdClose className="text-gray-500" />
            </button>
          </div>

          <div className="space-y-4 mb-4">
            <div className="flex gap-2">
              <button type="button" onClick={() => setChatType('internal')} disabled={isCreating} className={`flex-1 py-2 rounded-lg transition ${chatType === 'internal' ? 'bg-navy-700 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>Internal</button>
              <button type="button" onClick={() => setChatType('whatsapp')} disabled={isCreating} className={`flex-1 py-2 rounded-lg transition ${chatType === 'whatsapp' ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>WhatsApp</button>
            </div>

            {chatType === 'internal' && (
              <>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setIsGroup(false)} disabled={isCreating} className={`flex-1 py-2 rounded-lg transition ${!isGroup ? 'bg-navy-700 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>Direct</button>
                  <button type="button" onClick={() => setIsGroup(true)} disabled={isCreating} className={`flex-1 py-2 rounded-lg transition ${isGroup ? 'bg-navy-700 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>Group</button>
                </div>

                {isGroup && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Group Name</label>
                    <input type="text" value={groupName} onChange={(e) => setGroupName(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="Enter group name" disabled={isCreating} />
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Search Staff</label>
                  <input type="text" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="Search by name or role..." disabled={isCreating} />
                </div>
              </>
            )}

            {chatType === 'whatsapp' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number *</label>
                  <input type="tel" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-600 focus:border-transparent" placeholder="+1234567890" disabled={isCreating} />
                  <p className="text-xs text-gray-500 mt-1">Include country code (e.g., +1 for US)</p>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Customer Name (Optional)</label>
                  <input type="text" value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-600 focus:border-transparent" placeholder="John Doe" disabled={isCreating} />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Scrollable Staff List Area */}
        {chatType === 'internal' && (
          <div className="px-6 pb-2 flex-1 overflow-hidden flex flex-col">
            <label className="block text-sm font-medium text-gray-700 mb-1 flex-shrink-0">
              Select Participants ({selectedUsers.length} selected)
            </label>
            <div className="flex-1 overflow-y-auto border border-gray-200 rounded-lg custom-scrollbar bg-white min-h-[150px]">
              {sortedCentres.length > 0 ? (
                sortedCentres.map(centreName => {
                  const members = groupedStaff[centreName];
                  const centreStaffIds = members.map(m => m.id);
                  const allSelected = centreStaffIds.every(id => selectedUsers.includes(id));

                  return (
                    <div key={centreName} className="mb-0 border-b border-gray-200 last:border-0">
                      <div className="bg-gray-50 px-3 py-2 flex justify-between items-center sticky top-0 z-10 border-b border-gray-200 shadow-sm">
                        <span className="text-xs font-bold text-gray-600 uppercase tracking-wider">{centreName}</span>
                        <div className="flex items-center gap-2">
                          {/* 🔥 NEW: Select All button for easy Group creation! */}
                          {isGroup && (
                            <button 
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                if (allSelected) {
                                  setSelectedUsers(selectedUsers.filter(id => !centreStaffIds.includes(id)));
                                } else {
                                  const newSelection = new Set([...selectedUsers, ...centreStaffIds]);
                                  setSelectedUsers(Array.from(newSelection));
                                }
                              }}
                              className="text-[10px] bg-white border border-gray-300 px-2 py-0.5 rounded text-navy-700 hover:bg-gray-100 font-medium transition"
                            >
                              {allSelected ? 'Deselect All' : 'Select All'}
                            </button>
                          )}
                          <span className="text-xs text-gray-500 bg-gray-200 px-2 py-0.5 rounded-full font-medium">{members.length}</span>
                        </div>
                      </div>
                      <div>
                        {members.map(staff => (
                          <label key={staff.id} className={`flex items-center p-3 hover:bg-blue-50 cursor-pointer border-b border-gray-50 last:border-0 transition ${isCreating ? 'opacity-50 pointer-events-none' : ''}`}>
                            <input
                              type={isGroup ? "checkbox" : "radio"}
                              name="participantSelection"
                              checked={selectedUsers.includes(staff.id)}
                              onChange={(e) => {
                                if (isGroup) {
                                  if (e.target.checked) setSelectedUsers([...selectedUsers, staff.id]);
                                  else setSelectedUsers(selectedUsers.filter(id => id !== staff.id));
                                } else {
                                  setSelectedUsers([staff.id]);
                                }
                              }}
                              disabled={isCreating}
                              className={`w-4 h-4 text-navy-700 border-gray-300 focus:ring-navy-700 mr-3 ${isGroup ? 'rounded' : ''}`}
                            />
                            <div className="flex-1">
                              <p className="font-medium text-gray-800 text-sm">{staff.name}</p>
                              <p className="text-[10px] text-gray-500 uppercase tracking-wide mt-0.5">{staff.role || 'Staff'}</p>
                            </div>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="p-8 text-center text-gray-500 flex flex-col items-center">
                  <FiUsers size={24} className="mb-2 text-gray-300" />
                  <p>No staff members found</p>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="p-6 pt-4 flex justify-end gap-3 border-t border-gray-100 flex-shrink-0 mt-auto">
          <button onClick={handleClose} disabled={isCreating} className="px-4 py-2 text-gray-600 hover:text-gray-800 font-medium disabled:opacity-50">Cancel</button>
          <button
            onClick={handleCreate}
            disabled={
              (chatType === 'internal' && (selectedUsers.length === 0 || (isGroup && !groupName))) ||
              (chatType === 'whatsapp' && !phoneNumber.trim()) ||
              isCreating
            }
            className="px-4 py-2 bg-navy-700 text-white rounded-lg font-medium hover:bg-navy-800 transition disabled:opacity-50 flex items-center gap-2 shadow-sm"
          >
            {isCreating ? <><div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>Creating...</> : 'Create Chat'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
};

// ============== MAIN MESSENGER PAGE ==============
const MessengerPage = ({ user }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const token = localStorage.getItem("token");

  let decodedPayload = null;
  if (token) {
    try {
      const base64Url = token.split('.')[1];
      const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
      decodedPayload = JSON.parse(window.atob(base64));
    } catch (err) {
      console.error("Could not decode token", err);
    }
  }

  // Safely extract the role and centre from the token if the `user` prop is missing
  const currentUser = {
    role: user?.role || decodedPayload?.role || localStorage.getItem("role") || "staff", 
    id: user?.id || decodedPayload?.id || 1,
    centreId: user?.centre_id || decodedPayload?.centre_id || localStorage.getItem("centreId") || null,
    // The login token only carries the username; the display name is saved at login as "name"
    name: user?.name || localStorage.getItem("name") || decodedPayload?.name || decodedPayload?.username || "Current User",
    username: user?.username || decodedPayload?.username || ""
  };

  const [activeView, setActiveView] = useState("chats");
  const [activeConversation, setActiveConversation] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isContactPanelOpen, setIsContactPanelOpen] = useState(() => {
    try { return localStorage.getItem("messenger_details_open") !== "false"; } catch { return true; }
  });
  useEffect(() => {
    try { localStorage.setItem("messenger_details_open", String(isContactPanelOpen)); } catch { /* storage unavailable */ }
  }, [isContactPanelOpen]);
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);

  const [conversationNotes, setConversationNotes] = useState([]);
  const [isQuickNoteModalOpen, setIsQuickNoteModalOpen] = useState(false);
  const [quickNoteForm, setQuickNoteForm] = useState({ title: "", content: "" });

  const [taskFilter, setTaskFilter] = useState("all");
  // "mine" = assigned to me or created by me; "all" = everyone in the centre
  const [taskScope, setTaskScope] = useState(currentUser.role === "staff" || currentUser.role === "supervisor" ? "mine" : "all");
  const [taskViewMode, setTaskViewMode] = useState("board");
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [isNewChatModalOpen, setIsNewChatModalOpen] = useState(false);

  // Draft message passed in via navigation (e.g. "Send Wishes" from the dashboard)
  const [pendingDraft, setPendingDraft] = useState(null);
  const handledNavKeyRef = useRef(null);

  const [conversations, setConversations] = useState([]);
  const [messages, setMessages] = useState({});
  const [staffList, setStaffList] = useState([]);
  // Tags (like WhatsApp lists) and group members
  const chatTags = useTags("conversations");
  // Folder shown in the chat list (All, Unread, Pinned, Customers, …, "tag:<id>"), remembered per browser
  const [chatFolder, setChatFolderState] = useState(() => {
    try {
      return localStorage.getItem("messenger_folder") || "all";
    } catch {
      return "all";
    }
  });
  const setChatFolder = (id) => {
    setChatFolderState(id);
    try {
      localStorage.setItem("messenger_folder", id);
    } catch {
      /* storage unavailable */
    }
  };
  // A tag deleted here or on another device: back to All chats
  useEffect(() => {
    if (chatTags.loaded && String(chatFolder).startsWith("tag:") && !chatTags.tags.some((t) => `tag:${t.id}` === chatFolder)) {
      setChatFolder("all");
    }
  }, [chatTags.loaded, chatTags.tags, chatFolder]); // eslint-disable-line react-hooks/exhaustive-deps
  const conversationsRef = useRef([]);
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);
  const [isTagPickerOpen, setIsTagPickerOpen] = useState(false);
  const [isTagManagerOpen, setIsTagManagerOpen] = useState(false);
  const [isAddMembersOpen, setIsAddMembersOpen] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [typingUsers, setTypingUsers] = useState({});
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  // Shared with the rest of the app; it holds the list sent when the socket
  // connected, which happened before this page opened.
  const onlineUsers = useOnlineUsers();
  const [socketConnected, setSocketConnected] = useState(false);

  const [serviceDetails, setServiceDetails] = useState(null);
  const [serviceDetailsError, setServiceDetailsError] = useState(null);
  const [isDetailsDrawerOpen, setIsDetailsDrawerOpen] = useState(false);

  // Fit the messenger exactly into the space left by the dashboard layout
  // (its top offset plus any padding/margins below it), so nothing gets pushed off-screen.
  const messengerRootRef = useRef(null);
  const [messengerHeight, setMessengerHeight] = useState(null);
  useEffect(() => {
    const measure = () => {
      const el = messengerRootRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top + window.scrollY;
      let below = 0;
      for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
        const cs = window.getComputedStyle(node);
        below += (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0) + (parseFloat(cs.marginBottom) || 0);
      }
      const viewport = window.visualViewport?.height || window.innerHeight;
      // On a phone the keyboard can leave less than 420 px; a taller messenger would put
      // the typing box under the keyboard.
      const least = window.innerWidth < 768 ? 220 : 420;
      setMessengerHeight(Math.max(least, Math.floor(viewport - top - Math.min(below, 96))));
    };
    // iPhone: with the keyboard open the messenger is held over the visible part of the
    // screen (see utils/followKeyboard.js); its normal height is measured again after.
    let keyboard = false;
    const measureIfFree = () => { if (!keyboard) measure(); };
    const stopFollowing = followKeyboard(() => messengerRootRef.current, (open) => {
      keyboard = open;
      // again a little later: from the Home Screen the height comes back late
      if (!open) { measure(); setTimeout(measureIfFree, 400); }
    });
    const vv = window.visualViewport;
    measure();
    window.addEventListener("resize", measureIfFree);
    vv?.addEventListener("resize", measureIfFree);
    return () => {
      window.removeEventListener("resize", measureIfFree);
      vv?.removeEventListener("resize", measureIfFree);
      stopFollowing();
    };
  }, []);

  // Messenger's own width (it changes with the window and with the app sidebar open or
  // collapsed). The layout is chosen from this, so every screen gets the same design.
  const [layoutWidth, setLayoutWidth] = useState(() => (typeof window !== "undefined" ? window.innerWidth : 1440));
  const [isPhoneLayout, setIsPhoneLayout] = useState(() => typeof window !== "undefined" && !window.matchMedia("(min-width: 768px)").matches);
  // On a phone the Tasks tab opens the phone tasks screen (pages/PhoneTasks.jsx), unless
  // that screen's "Full page" button asked for the board here.
  const wantsFullTasks = useRef(false);
  useEffect(() => {
    if (!isPhoneLayout || activeView !== "tasks" || wantsFullTasks.current) return;
    setActiveView("chats");
    const r = String(currentUser.role || "staff").toLowerCase();
    navigate(`/dashboard/${r === "supervisor" ? "staff" : r}/tasks`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhoneLayout, activeView]);
  useEffect(() => {
    const el = messengerRootRef.current;
    const update = () => {
      if (el) setLayoutWidth(Math.round(el.getBoundingClientRect().width));
      setIsPhoneLayout(!window.matchMedia("(min-width: 768px)").matches);
    };
    update();
    window.addEventListener("resize", update);
    let ro = null;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(update);
      ro.observe(el);
    }
    return () => {
      window.removeEventListener("resize", update);
      ro?.disconnect();
    };
  }, []);
  const [loadingServiceDetails, setLoadingServiceDetails] = useState(false);

  const lastMessageIdsRef = useRef(new Set());
  const typingTimeoutRef = useRef(null);
  const processedMessageIds = useRef(new Set());

  const [calendarData, setCalendarData] = useState([]);
  const [leavesData, setLeavesData] = useState([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarError, setCalendarError] = useState(null);
  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [eventForm, setEventForm] = useState({
    date: "",
    type: "working",
    description: ""
  });

  const [centres, setCentres] = useState([]);
  const [centresMap, setCentresMap] = useState({});
  const [centresLoading, setCentresLoading] = useState(false);

  const [tasks, setTasks] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState(null);

  const API_BASE_URL = import.meta.env.VITE_API_URL;
    if (!API_BASE_URL) {
      throw new Error("VITE_API_URL is not defined");
  }

  const getAvatarUrl = (photoPath) => {
    if (!photoPath) return null;
    if (photoPath.startsWith('http')) return photoPath;
    const safeBase = API_BASE_URL.replace(/\/$/, '');
    const safePath = photoPath.startsWith('/') ? photoPath : `/${photoPath}`;
    return `${safeBase}${safePath}`;
  };

  const EMPTY_TASK_FORM = {
    title: "", description: "", assignee: "", dueDate: "", priority: "medium",
    // service task (admin / superadmin)
    isService: false, serviceId: "", subcategoryId: "", customerName: "", customerPhone: "",
  };
  const [taskForm, setTaskForm] = useState(EMPTY_TASK_FORM);

  const [templateForm, setTemplateForm] = useState({
    title: "",
    description: "",
    priority: "medium",
    isRecurring: true,
    recurrenceType: "weekly",
    recurrenceInterval: 1,
    recurrenceDay: 1,
    recurrenceDate: 1,
    assignmentMode: "centre_admin",
    specificAssignee: "",
    dueOffsetDays: 0,
    isGlobal: false,
    isActive: true
  });

  const messagesEndRef = useRef(null);
  const emojiPickerRef = useRef(null);
  const fileInputRef = useRef(null);

  // ============== UNREAD COUNTS API FUNCTIONS ==============

  const fetchAllUnreadCounts = async () => {
    if (!token) return;

    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/unread/all`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch unread counts');
      const unreadMap = await res.json();

      // Update conversations with unread counts
      setConversations(prev => prev.map(conv => ({
        ...conv,
        unread: unreadMap[conv.id] || 0
      })));

    } catch (err) {
      console.error('Error fetching unread counts:', err);
    }
  };

  const fetchConversationUnreadCount = async (conversationId) => {
    if (!token) return 0;

    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/unread/${conversationId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch unread count');
      const data = await res.json();
      return data.unread;
    } catch (err) {
      console.error('Error fetching conversation unread count:', err);
      return 0;
    }
  };

  useEffect(() => {
    // 🔥 NEW: Fetch Notes for this Conversation
    if (activeConversation?.id) {
      fetch(`${API_BASE_URL}/api/notes/conversation/${activeConversation.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      .then(res => res.ok ? res.json() : [])
      .then(data => setConversationNotes(data))
      .catch(err => console.error("Failed to fetch notes", err));
    } else {
      setConversationNotes([]);
    }

  }, [activeConversation?.id, token, API_BASE_URL]);

  // ============== THE SERVICE IN THE DETAILS PANEL ==============
  // A service chat is about one service. In "Automatic tasks" it is the service of the clicked task.
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const inAutoTasks = isAutoTasksChat(activeConversation);
  const selectedTask = inAutoTasks && selectedTaskId
    ? (messages[activeConversation.id] || []).find(m => !m.isDeleted && String(m.live_task_data?.id) === String(selectedTaskId))?.live_task_data || null
    : null;
  const panelEntryId = inAutoTasks
    ? selectedTask?.related_service_entry_id || null
    : activeConversation?.context_type === 'service_entry' ? activeConversation.context_id : null;
  const panelTrackingId = selectedTask?.related_tracking_id || null;

  useEffect(() => { setSelectedTaskId(null); }, [activeConversation?.id]);

  useEffect(() => {
    let cancelled = false; // another task was clicked before this one's service arrived
    setServiceDetails(null);
    if (panelEntryId) {
      setLoadingServiceDetails(true);
      setServiceDetailsError(null);
      fetch(`${API_BASE_URL}/api/servicecollaboration/${panelEntryId}/summary${panelTrackingId ? `?tracking_id=${panelTrackingId}` : ""}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then(async res => {
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || body.message || `HTTP ${res.status}`);
          }
          return res.json();
        })
        .then(data => { if (!cancelled) setServiceDetails(data); })
        .catch(err => {
          if (cancelled) return;
          console.error("Failed to fetch service details", err);
          setServiceDetails(null);
          setServiceDetailsError(err.message);
        })
        .finally(() => { if (!cancelled) setLoadingServiceDetails(false); });
    } else {
      setLoadingServiceDetails(false);
      setServiceDetailsError(null);
    }
    return () => { cancelled = true; };
    // the task's status: a task that closes by itself means the application moved on
  }, [activeConversation?.id, panelEntryId, panelTrackingId, selectedTask?.status, token, API_BASE_URL]);

  const handleSelectTask = (task) => {
    setSelectedTaskId(task.id);
    if (detailsAsColumn) setIsContactPanelOpen(true);
    else setIsDetailsDrawerOpen(true);
  };

  // "Open service chat": the chat may be new or hidden, so it is opened once the list has it
  const [openWhenListed, setOpenWhenListed] = useState(null);
  useEffect(() => {
    if (!openWhenListed) return;
    const chat = conversations.find(c => String(c.id) === String(openWhenListed));
    if (!chat) return;
    setOpenWhenListed(null);
    setActiveConversation(chat);
  }, [openWhenListed, conversations]);

  const handleOpenServiceChat = async (entryId) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/servicecollaboration/${entryId}/conversation/open`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't open the service chat");
      await fetchConversations();
      setOpenWhenListed(data.id);
    } catch (err) {
      toast.error(err.message);
    }
  };

  useEffect(() => {
    setIsDetailsDrawerOpen(false);
  }, [activeConversation?.id]);

  // ============== SOCKET.IO INTEGRATION ==============
  useEffect(() => {
    if (!token) return;

    // 🔥 FIX 1: Create named functions for EVERY listener. 
    // This prevents `socket.off()` from wiping out DashboardLayout's listeners!
    const handleConnect = () => {
      console.log("Messenger socket connected");
      setSocketConnected(true);
      if (activeConversation) {
        socket.emit("join_conversation", activeConversation.id);
      }
    };

    const handleDisconnect = () => {
      console.log("Socket disconnected");
      setSocketConnected(false);
    };

    const handleConnectError = (err) => {
      console.error("Socket connection error:", err);
      toast.error("Realtime connection lost. Messages may be delayed.");
    };

    const handleNewMessage = (msg) => {
      const conversationId = msg.conversation_id;

      if (processedMessageIds.current.has(msg.id)) return;
      processedMessageIds.current.add(msg.id);

      setTimeout(() => {
        processedMessageIds.current.delete(msg.id);
      }, 60000);

      setMessages(prev => {
        const currentMessages = prev[conversationId] || [];

        if (currentMessages.some(m => m.id === msg.id)) return prev;

        const filteredMessages = currentMessages.filter(m => {
          if (!m.isOptimistic) return true;
          const sameSender = msg.sender_type !== 'customer' && String(msg.sender_id) === String(currentUser.id);
          const sameText = m.text === msg.message;
          if (sameSender && sameText) return false;
          return true;
        });

        let senderName = msg.sender_name;
        if (msg.sender_type === 'customer') {
          senderName = senderName || 'Customer';
        } else if (msg.sender_type !== 'customer' && String(msg.sender_id) === String(currentUser.id)) {
          senderName = 'You';
        } else {
          senderName = senderName || 'Unknown';
        }

        const formattedMsg = {
          id: msg.id,
          sender: senderName,
          senderId: msg.sender_id,
          text: msg.message,
          time: new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          createdAt: msg.created_at,
          isFile: FILE_TYPES.includes(msg.message_type),
          fileName: msg.file_name,
          fileUrl: msg.file_url,
          fileSize: msg.file_size,
          messageType: msg.message_type,
          isDeleted: msg.is_deleted,
          // a customer's id can equal a staff id: only staff messages can be mine
          isCurrentUser: msg.sender_type !== 'customer' && String(msg.sender_id) === String(currentUser.id),
          is_read_by_me: msg.sender_type !== 'customer' && String(msg.sender_id) === String(currentUser.id),
          isOptimistic: false,
          isSystem: msg.sender_type === 'system',
          sender_type: msg.sender_type,
          is_internal: !!msg.is_internal,
          direction: msg.direction,
          live_task_data: msg.live_task_data || null,
          mentions: msg.mentions || []
        };

        return {
          ...prev,
          [conversationId]: [...filteredMessages, formattedMsg]
        };
      });

      setConversations(prev => {
        const updated = prev.map(conv =>
          conv.id === conversationId
            ? {
              ...conv,
              last_message: msg.message || (msg.file_name ? 'Sent a file' : ''),
              lastMessage: msg.message || (msg.file_name ? 'Sent a file' : ''),
              last_message_at: msg.created_at,
              time: msg.created_at,
              last_message_sender_id: msg.sender_id,
              last_message_sender: msg.sender_type === 'customer' ? (msg.sender_name || 'Customer') : msg.sender_name,
            }
            : conv
        );
        return updated.sort((a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0));
      });

      if (conversationId === activeConversation?.id && String(msg.sender_id) !== String(currentUser.id) && socket.connected) {
        socket.emit("mark_read", {
          messageIds: [msg.id],
          conversationId
        });
      } else if (String(msg.sender_id) !== String(currentUser.id)) {
        fetchConversationUnreadCount(conversationId).then(unreadCount => {
          setConversations(prev => prev.map(conv =>
            conv.id === conversationId ? { ...conv, unread: unreadCount } : conv
          ));
        });
      }
    };

    const handleConversationUpdated = (data) => {
      console.log("📥 [Frontend] RECEIVED conversation update", data);
      setConversations(prev => {
        const exists = prev.some(c => String(c.id) === String(data.conversationId));
        if (!exists) {
          fetchConversations();
          return prev;
        }

        // Some updates (e.g. "assigned to") carry no message: keep the last message then
        const updated = prev.map(conv => {
          if (String(conv.id) !== String(data.conversationId)) return conv;
          const next = { ...conv, unread: data.unread !== undefined ? data.unread : conv.unread };
          if (data.assigned_staff_id !== undefined) next.assigned_staff_id = data.assigned_staff_id;
          // Marked done / reopened (also: a new message reopens a Done chat)
          if (data.status !== undefined) {
            next.status = data.status;
            next.archived_at = data.archived_at ?? (data.status === "archived" ? conv.archived_at : null);
          }
          if (data.lastMessage === undefined) return next;
          Object.assign(next, {
            last_message: data.lastMessage,
            lastMessage: data.lastMessage,
            last_message_sender_id: data.lastMessageSenderId,
            last_message_sender: data.lastMessageSender,
            last_message_sender_type: data.lastMessageSenderType,
            last_message_is_internal: !!data.isInternal,
            last_message_at: data.time,
            time: data.time,
          });
          // Customer wrote: start (or keep) the "waiting" clock. Staff replied: stop it.
          // An internal note is not a reply, so it leaves the clock alone.
          if (data.lastMessageSenderType === "customer") next.waiting_since = conv.waiting_since || data.time;
          else if (data.lastMessageSenderType === "staff" && !data.isInternal) next.waiting_since = null;
          return next;
        });
        return updated.sort((a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0));
      });
      if (data.status !== undefined) {
        setActiveConversation(prev => prev && String(prev.id) === String(data.conversationId)
          ? { ...prev, status: data.status, archived_at: data.archived_at ?? null }
          : prev);
      }
    };

    const handleTyping = (data) => {
      setTypingUsers(prev => {
        const currentTyping = prev[data.conversationId] || [];
        if (data.isTyping) {
          if (data.userId !== currentUser.id && !currentTyping.some(u => u.userId === data.userId)) {
            return {
              ...prev,
              [data.conversationId]: [...currentTyping, { name: data.userName, userId: data.userId }]
            };
          }
        } else {
          if (currentTyping.some(u => u.userId === data.userId)) {
            return {
              ...prev,
              [data.conversationId]: currentTyping.filter(u => u.userId !== data.userId)
            };
          }
        }
        return prev;
      });

      if (data.isTyping && data.userId !== currentUser.id) {
        setTimeout(() => {
          setTypingUsers(prev => {
            const currentTyping = prev[data.conversationId] || [];
            if (currentTyping.some(u => u.userId === data.userId)) {
              return {
                ...prev,
                [data.conversationId]: currentTyping.filter(u => u.userId !== data.userId)
              };
            }
            return prev;
          });
        }, 5000);
      }
    };

    const handleMessagesRead = (data) => {
      if (data.conversationId === activeConversation?.id) {
        setMessages(prev => ({
          ...prev,
          [data.conversationId]: prev[data.conversationId]?.map(msg =>
            data.messageIds.includes(msg.id) ? { ...msg, is_read_by_me: true } : msg
          )
        }));
      }
      fetchAllUnreadCounts();
    };

    const handleUnreadUpdate = (data) => {
      console.log("📥 [Frontend] RECEIVED unread_update", data);
      if (data.unread !== undefined) {
        setConversations(prev => prev.map(conv =>
          String(conv.id) === String(data.conversationId) ? { ...conv, unread: data.unread } : conv
        ));
      }
    };

    const handleNewConversation = (newConv) => {
      setConversations(prev => {
        if (!prev.some(c => c.id === newConv.id)) {
          return [{
            ...newConv,
            name: newConv.name || 'New Chat',
            avatarColor: getAvatarColor(newConv.id),
            unread: 0
          }, ...prev];
        }
        return prev;
      });
    };

    const handleAddedToConversation = (conversation) => {
      setConversations(prev => {
        if (!prev.some(c => c.id === conversation.id)) {
          return [{
            ...conversation,
            name: conversation.name || 'New Chat',
            avatarColor: getAvatarColor(conversation.id),
            unread: 0
          }, ...prev];
        }
        return prev;
      });
      toast.info(`You were added to a new conversation`);
    };

    const handleMessageDeleted = (data) => {
      if (data.conversationId === activeConversation?.id) {
        setMessages(prev => ({
          ...prev,
          [data.conversationId]: prev[data.conversationId]?.map(msg =>
            msg.id === data.messageId ? { ...msg, isDeleted: true, text: 'This message was deleted' } : msg
          )
        }));
      }
      fetchConversations();
    };

    // Members added / removed / renamed: refresh the members and name of that chat
    const handleMembersUpdated = (full) => {
      if (!full?.id) return;
      const patch = { name: full.name, context_name: full.context_name, participants: full.participants || [] };
      setConversations(prev => prev.map(c => String(c.id) === String(full.id) ? { ...c, ...patch } : c));
      setActiveConversation(prev => prev && String(prev.id) === String(full.id) ? { ...prev, ...patch } : prev);
    };

    // Someone saved a name for a WhatsApp number
    const handleContactNamed = (data) => {
      if (!data?.conversationId) return;
      const patch = { contact_name: data.contact_name || null };
      setConversations(prev => prev.map(c => String(c.id) === String(data.conversationId) ? { ...c, ...patch } : c));
      setActiveConversation(prev => prev && String(prev.id) === String(data.conversationId) ? { ...prev, ...patch } : prev);
    };

    // A task was finished, closed or reopened, by someone or by itself
    const handleTaskCardUpdated = ({ conversationId, task }) => {
      if (!task?.id) return;
      setMessages(prev => prev[conversationId] ? {
        ...prev,
        [conversationId]: prev[conversationId].map(m =>
          m.messageType === 'task' && String(m.live_task_data?.id) === String(task.id)
            ? { ...m, live_task_data: { ...m.live_task_data, ...task } }
            : m
        )
      } : prev);
      setTasks(prev => prev.map(t => String(t.id) === String(task.id) ? { ...t, status: task.status, completed_at: task.completed_at } : t));
    };

    const handleConversationDeleted = (data) => {
      if (data?.reason === "removed") {
        const gone = conversationsRef.current.find(c => String(c.id) === String(data.conversationId));
        if (gone) toast.info(`You were removed from ${gone.name || "a group chat"}`);
      }
      setConversations(prev => prev.filter(c => String(c.id) !== String(data.conversationId)));
      setActiveConversation(prevActive => {
        if (prevActive && String(prevActive.id) === String(data.conversationId)) return null;
        return prevActive;
      });
    };

    // Attach listeners safely
    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleConnectError);
    socket.on("new_message", handleNewMessage);
    socket.on("conversation_updated", handleConversationUpdated);
    socket.on("typing", handleTyping);
    socket.on("messages_read", handleMessagesRead);
    socket.on("unread_update", handleUnreadUpdate);
    socket.on("new_conversation", handleNewConversation);
    socket.on("added_to_conversation", handleAddedToConversation);
    socket.on("message_deleted", handleMessageDeleted);
    socket.on("task_card_updated", handleTaskCardUpdated);
    socket.on("conversation_deleted", handleConversationDeleted);
    socket.on("conversation_members_updated", handleMembersUpdated);
    socket.on("conversation_contact_named", handleContactNamed);

    // 🔥 FIX 2: Manually trigger if the global socket is already connected!
    if (socket.connected) {
      handleConnect();
    }

    return () => {
      // 🔥 FIX 3: Detach SPECIFIC references so we don't sever global listeners
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleConnectError);
      socket.off("new_message", handleNewMessage);
      socket.off("conversation_updated", handleConversationUpdated);
      socket.off("typing", handleTyping);
      socket.off("messages_read", handleMessagesRead);
      socket.off("unread_update", handleUnreadUpdate);
      socket.off("new_conversation", handleNewConversation);
      socket.off("added_to_conversation", handleAddedToConversation);
      socket.off("message_deleted", handleMessageDeleted);
      socket.off("task_card_updated", handleTaskCardUpdated);
      socket.off("conversation_deleted", handleConversationDeleted);
      socket.off("conversation_members_updated", handleMembersUpdated);
      socket.off("conversation_contact_named", handleContactNamed);
      
      // Removed disconnectSocket() completely!
    };
  }, [token, currentUser.id, currentUser.centreId, activeConversation]);

  // 🔥 Catch incoming navigation from Notifications / Dashboard (e.g. birthday wishes)
  useEffect(() => {
    if (!location.state) return;

    // Check if we need to open the Tasks tab
    if (location.state.openTasksView) {
      if (location.state.fullTasks) wantsFullTasks.current = true;
      setActiveView("tasks");
      if (location.state.tasksScope) setTaskScope(location.state.tasksScope);
      window.history.replaceState({}, document.title);
      return;
    }

    // Check if we need to open a specific Chat
    if (location.state.openConversationId && conversations.length > 0) {
      if (handledNavKeyRef.current === location.key) return; // handle each navigation only once
      const targetConvId = location.state.openConversationId;
      const chatToOpen = conversations.find(c => String(c.id) === String(targetConvId));

      if (chatToOpen) {
        handledNavKeyRef.current = location.key;
        setActiveView("chats");
        setActiveConversation(chatToOpen);
        if (location.state.draftMessage) {
          setPendingDraft({ conversationId: chatToOpen.id, text: location.state.draftMessage });
        }
        window.history.replaceState({}, document.title);
      }
    }
  }, [location.state, location.key, conversations]);

  // ============== CHAT API INTEGRATION ==============

  const fetchConversations = async () => {
    try {
      // "all": the inbox plus customer chats marked Done in the last 30 days
      const res = await fetch(`${API_BASE_URL}/api/chat/conversations?status=all`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch conversations');
      const data = await res.json();

      const processedData = data.map(conv => ({
        ...conv,
        id: conv.id,
        name: conv.name || null,
        is_group: conv.is_group || false,
        channel: conv.channel || 'internal', // important: 'whatsapp' or 'internal'
        context_type: conv.context_type,
        context_id: conv.context_id,
        context_name: conv.context_name,
        context_identifier: conv.context_identifier, // phone number for WhatsApp
        last_message: conv.last_message,
        lastMessage: conv.last_message,
        last_message_at: conv.last_message_at,
        time: conv.last_message_at,
        last_message_sender_id: conv.last_message_sender_id,
        last_message_sender: conv.last_message_sender,
        participants: conv.participants || [],
        unread: conv.unread || 0,
        avatarColor: getAvatarColor(conv.id)
      }));

      const sorted = processedData.sort((a, b) =>
        new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0)
      );

      setConversations(sorted);

      // Fetch fresh unread counts
      fetchAllUnreadCounts();

    } catch (err) {
      console.error('Error fetching conversations:', err);
      toast.error('Failed to load conversations');
    }
  };

  const fetchMessages = async (conversationId) => {
    setLoadingChat(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/messages/${conversationId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error('Failed to fetch messages');
      const data = await res.json();

      lastMessageIdsRef.current.clear();

      const formattedMessages = data.map(msg => {
        const isCurrentUser = msg.sender_type !== 'customer' && String(msg.sender_id) === String(currentUser.id);
        let senderName = msg.sender_name;
        if (msg.sender_type === 'customer') {
          senderName = senderName || 'Customer';
        } else if (isCurrentUser) {
          senderName = 'You';
        } else {
          senderName = senderName || 'Unknown User';
        }
        return {
          id: msg.id,
          sender: senderName,
          senderId: msg.sender_id,
          text: msg.text,
          time: new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          createdAt: msg.created_at,
          isFile: FILE_TYPES.includes(msg.type),
          fileName: msg.file_name,
          fileUrl: msg.file_url,
          fileSize: msg.file_size,
          messageType: msg.type,
          isDeleted: msg.is_deleted,
          isCurrentUser: isCurrentUser,
          is_read_by_me: msg.is_read_by_me || isCurrentUser,
          isOptimistic: false,
          isSystem: msg.sender_type === 'system',
          sender_type: msg.sender_type,
          is_internal: !!msg.is_internal,
          direction: msg.direction,
          live_task_data: msg.live_task_data || null,
          mentions: msg.mentions || []
        };
      });

      setMessages(prev => ({
        ...prev,
        [conversationId]: formattedMessages || []
      }));

      formattedMessages.forEach(msg => {
        processedMessageIds.current.add(msg.id);
      });

      const unreadIds = data
        .filter(m => String(m.sender_id) !== String(currentUser.id) && !m.is_read_by_me)
        .map(m => m.id);

      if (unreadIds.length > 0 && socket.connected) {
        socket.emit("mark_read", {
          messageIds: unreadIds,
          conversationId
        });

        // After marking as read, fetch updated unread count
        setTimeout(() => {
          fetchConversationUnreadCount(conversationId).then(unreadCount => {
            setConversations(prev => prev.map(conv =>
              conv.id === conversationId
                ? { ...conv, unread: unreadCount }
                : conv
            ));
          });
        }, 500);
      }

    } catch (err) {
      console.error('Error fetching messages:', err);
      toast.error('Failed to load messages');
    } finally {
      setLoadingChat(false);
    }
  };

  useEffect(() => {
    if (!activeConversation) return;

    if (socket.connected) {
      socket.emit("join_conversation", activeConversation.id);
    }

    fetchMessages(activeConversation.id);
    setTypingUsers(prev => ({ ...prev, [activeConversation.id]: [] }));

    return () => {
      if (socket.connected) {
        socket.emit("leave_conversation", activeConversation.id);
      }
    };
  }, [activeConversation?.id]);

  const handleSendMessage = async (message, file, optimisticMessage = null) => {
    if ((!message?.trim() && !file) || !activeConversation) return;

    // 🔥 FIX 1: Safely grab the exact temp ID passed from Chat.jsx
    const actualTempId = optimisticMessage?.tempId || `temp-${Date.now()}-${Math.random().toString(36).substring(2, 15)}`;

    const optimisticMsg = optimisticMessage || {
      id: actualTempId,
      tempId: actualTempId,
      sender: 'You',
      senderId: currentUser.id,
      text: message || (file ? (file.type?.startsWith('image/') ? '📷 Image' : '📎 File') : ''),
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isFile: !!file,
      fileName: file?.name,
      fileUrl: null,
      fileSize: file?.size,
      messageType: file ? (file.type?.startsWith('image/') ? 'image' : 'file') : 'text',
      isCurrentUser: true,
      is_read_by_me: true,
      isOptimistic: true
    };

    setMessages(prev => {
      const currentMessages = prev[activeConversation.id] || [];
      const exists = currentMessages.some(m => m.tempId === actualTempId || m.id === actualTempId);
      if (exists) return prev;
      return {
        ...prev,
        [activeConversation.id]: [...currentMessages, optimisticMsg]
      };
    });

    const formData = new FormData();
    formData.append('conversation_id', activeConversation.id);
    formData.append('message', message || '');
    formData.append('message_type', file ? (file.type?.startsWith('image/') ? 'image' : 'file') : 'text');
    if (optimisticMessage?.is_internal) formData.append('is_internal', 'true');

    // 🔥 Attach Mentions to the Form Payload
    if (optimisticMessage?.mentions?.length > 0) {
      formData.append('mentions', JSON.stringify(optimisticMessage.mentions));
    }
    
    if (file) {
      formData.append('file', file);
      setIsUploading(true);
      setUploadProgress(0);
    }

    try {
      let progressInterval;
      if (file) {
        progressInterval = setInterval(() => {
          setUploadProgress(prev => Math.min(prev + 10, 90));
        }, 200);
      }

      const onSendMessage = `${API_BASE_URL}/api/chat/message`;

      const res = await fetch(onSendMessage, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });

      if (file && progressInterval) clearInterval(progressInterval);
      if (!res.ok) throw new Error('Failed to send message');

      const newMsg = await res.json();
      
      // 🔥 NEW FIX: Swap the optimistic message with the real API response
      // This guarantees the sender sees their message instantly, even if WebSockets lag.
      setMessages(prev => {
        const currentMessages = prev[activeConversation.id] || [];
        const filtered = currentMessages.filter(m => m.tempId !== actualTempId);
        
        // Prevent duplication if the socket was somehow faster than the HTTP response
        if (filtered.some(m => m.id === newMsg.id)) {
            return { ...prev, [activeConversation.id]: filtered };
        }
        
        // Format the saved message for the UI
        const formattedMsg = {
          id: newMsg.id,
          sender: 'You',
          senderId: currentUser.id,
          text: newMsg.message,
          time: new Date(newMsg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          createdAt: newMsg.created_at,
          isFile: FILE_TYPES.includes(newMsg.message_type),
          fileName: newMsg.file_name,
          fileUrl: newMsg.file_url,
          fileSize: newMsg.file_size,
          messageType: newMsg.message_type,
          isDeleted: newMsg.is_deleted,
          isCurrentUser: true,
          is_read_by_me: true,
          isOptimistic: false,
          isSystem: newMsg.sender_type === 'system',
          sender_type: newMsg.sender_type,
          is_internal: !!newMsg.is_internal,
          live_task_data: newMsg.live_task_data || null,
          mentions: newMsg.mentions || (optimisticMessage ? optimisticMessage.mentions : [])
        };
        
        return {
          ...prev,
          [activeConversation.id]: [...filtered, formattedMsg]
        };
      });
      
    } catch (err) {
      console.error("Upload error:", err);
      toast.error("Failed to send message or file");
      
      // 🔥 FIX 3: Clean up the stuck message if the server rejects the file size!
      setMessages(prev => ({
        ...prev,
        [activeConversation.id]: prev[activeConversation.id].filter(m => m.tempId !== actualTempId)
      }));
    } finally {
      if (file) setIsUploading(false);
    }
  };

  const handleCreateConversation = async (participants, name = null, channel = 'internal', phoneNumber = null, customerName = null) => {
    try {
      let requestBody;
      if (channel === 'internal') {
        const isGroup = participants.length > 1 || (name && participants.length > 0);
        requestBody = {
          participants: participants,
          is_group: isGroup,
          conversationType: "internal",
          channel: "internal"
        };
        if (isGroup && name) {
          requestBody.name = name;
        }
      } else if (channel === 'whatsapp') {
        // Create WhatsApp conversation
        requestBody = {
          channel: "whatsapp",
          context_type: "customer",
          context_identifier: phoneNumber,
          context_name: customerName || phoneNumber,
          participants: [currentUser.id] // no staff participants initially? Actually, the staff will be added automatically.
          // We might need to add the current user as participant? The backend should handle.
        };
      } else {
        throw new Error('Invalid channel');
      }

      const res = await fetch(`${API_BASE_URL}/api/chat/conversation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(requestBody)
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || 'Failed to create conversation');
      }

      const newConv = await res.json();

      setIsNewChatModalOpen(false);
      await fetchConversations();

      if (newConv && newConv.id) {
        setActiveConversation(newConv);
      } else {
        const updatedConvs = await fetch(`${API_BASE_URL}/api/chat/conversations?status=all`, {
          headers: { Authorization: `Bearer ${token}` }
        }).then(res => res.json());

        const createdConv = updatedConvs.find(c => c.id === newConv.id);
        if (createdConv) {
          setActiveConversation(createdConv);
        }
      }

      toast.success(channel === 'whatsapp' ? 'WhatsApp conversation started' : ((participants?.length > 1 || (name && participants?.length > 0)) ? 'Group created' : 'Conversation started'));
    } catch (err) {
      console.error('Error creating conversation:', err);
      toast.error(err.message || 'Failed to create conversation');
      setIsNewChatModalOpen(false);
    }
  };

  const fetchStaff = async () => {
    try {
      if (!token) {
        toast.error("Authentication required");
        return;
      }

      const res = await fetch(`${API_BASE_URL}/api/chat/staff`, {
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        }
      });

      if (!res.ok) {
        const errorData = await res.json();
        throw new Error(errorData.error || `HTTP error ${res.status}`);
      }

      const data = await res.json();
      setStaffList(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Error fetching staff:', err);
      toast.error('Failed to load staff list');
      setStaffList([]);
    }
  };

  const handleDeleteMessage = async (messageId, conversationId) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/message/${messageId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });

      if (!res.ok) throw new Error('Failed to delete message');

      lastMessageIdsRef.current.delete(messageId);
      processedMessageIds.current.delete(messageId);

      setMessages(prev => ({
        ...prev,
        [conversationId]: prev[conversationId].map(msg =>
          msg.id === messageId ? { ...msg, isDeleted: true, text: 'This message was deleted' } : msg
        )
      }));

      toast.success('Message deleted');
    } catch (err) {
      console.error('Error deleting message:', err);
      toast.error('Failed to delete message');
    }
  };

  // ============== DELETE ENTIRE CONVERSATION ==============
  const handleDeleteConversation = async (conversationId) => {
    if (!window.confirm("Are you sure you want to delete this entire conversation? This action cannot be undone.")) return;

    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/conversation/${conversationId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });

      if (!res.ok) throw new Error('Failed to delete conversation');

      toast.success('Conversation deleted successfully');

      // Instantly remove it from the sidebar and clear the active view
      setConversations(prev => prev.filter(c => String(c.id) !== String(conversationId)));
      setActiveConversation(null);

    } catch (err) {
      console.error('Error deleting conversation:', err);
      toast.error('Failed to delete conversation');
    }
  };

  // ============== GROUP MEMBERS ==============
  const membersRequest = async (path, method, body) => {
    const res = await fetch(`${API_BASE_URL}/api/chat/conversation/${activeConversation.id}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  };

  const applyMembers = (full) => {
    if (!full?.id) return;
    const patch = { name: full.name, context_name: full.context_name, participants: full.participants || [] };
    setConversations(prev => prev.map(c => String(c.id) === String(full.id) ? { ...c, ...patch } : c));
    setActiveConversation(prev => prev && String(prev.id) === String(full.id) ? { ...prev, ...patch } : prev);
  };

  const handleAddMembers = async (staffIds) => {
    if (!activeConversation) return false;
    try {
      applyMembers(await membersRequest('/participants', 'POST', { staff_ids: staffIds }));
      toast.success(staffIds.length === 1 ? 'Added to the group' : `${staffIds.length} people added`);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    }
  };

  const handleRemoveMember = async (member) => {
    if (!activeConversation) return;
    if (!window.confirm(`Remove ${member.name} from this group?`)) return;
    try {
      applyMembers(await membersRequest(`/participants/${member.staff_id}`, 'DELETE'));
      toast.success(`${member.name} was removed`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleSetMemberRole = async (member, memberRole) => {
    if (!activeConversation) return;
    try {
      applyMembers(await membersRequest(`/participants/${member.staff_id}`, 'PATCH', { member_role: memberRole }));
      toast.success(memberRole === 'owner' ? `${member.name} is now a group admin` : `${member.name} is no longer a group admin`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleLeaveGroup = async () => {
    if (!activeConversation) return;
    const conv = activeConversation;
    if (!window.confirm(`Leave "${getConversationDisplayName(conv, currentUser.id)}"? You won't get its messages any more.`)) return;
    try {
      await membersRequest(`/participants/${currentUser.id}`, 'DELETE');
      setConversations(prev => prev.filter(c => String(c.id) !== String(conv.id)));
      setActiveConversation(null);
      setIsContactPanelOpen(false);
      setIsDetailsDrawerOpen(false);
      chatTags.reload();
      toast.success('You left the group');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRenameGroup = async (name) => {
    if (!activeConversation) return false;
    try {
      applyMembers(await membersRequest('/name', 'PATCH', { name }));
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    }
  };

  // ============== NAME A WHATSAPP NUMBER (optional) ==============
  const applyContactName = (conversationId, contactName) => {
    setConversations(prev => prev.map(c => String(c.id) === String(conversationId) ? { ...c, contact_name: contactName } : c));
    setActiveConversation(prev => prev && String(prev.id) === String(conversationId) ? { ...prev, contact_name: contactName } : prev);
  };

  const handleSaveContactName = async (name) => {
    if (!activeConversation) return false;
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/conversation/${activeConversation.id}/contact-name`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't save the name");
      applyContactName(activeConversation.id, data.contact_name || null);
      toast.success(data.contact_name ? 'Name saved' : 'Name cleared');
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    }
  };

  // ============== PIN A CHAT (for yourself) ==============
  const handleTogglePin = async (conv) => {
    const pinned = !conv.pinned_at;
    const apply = (value) => {
      setConversations(prev => prev.map(c => String(c.id) === String(conv.id) ? { ...c, pinned_at: value } : c));
      setActiveConversation(prev => prev && String(prev.id) === String(conv.id) ? { ...prev, pinned_at: value } : prev);
    };
    apply(pinned ? new Date().toISOString() : null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/conversation/${conv.id}/pin`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ pinned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't pin this chat");
      apply(data.pinned_at || null);
    } catch (err) {
      apply(conv.pinned_at || null);
      toast.error(err.message);
    }
  };

  // ============== MARK DONE / REOPEN (customer chats) ==============
  // Admins: any chat. Staff and supervisors: their own (assigned to them, or unassigned and in it).
  const canToggleDone = (conv) => {
    if (!conv || !['whatsapp', 'portal'].includes(conv.channel)) return false;
    if (currentUser.role === 'admin' || currentUser.role === 'superadmin') return true;
    if (conv.assigned_staff_id) return String(conv.assigned_staff_id) === String(currentUser.id);
    return (conv.participants || []).some(p => String(p.staff_id) === String(currentUser.id));
  };

  const handleToggleDone = async (conv) => {
    const done = conv.status !== 'archived';
    const apply = (status, archivedAt) => {
      const patch = { status, archived_at: archivedAt };
      setConversations(prev => prev.map(c => String(c.id) === String(conv.id) ? { ...c, ...patch } : c));
      setActiveConversation(prev => prev && String(prev.id) === String(conv.id) ? { ...prev, ...patch } : prev);
    };
    apply(done ? 'archived' : 'active', done ? new Date().toISOString() : null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/conversation/${conv.id}/done`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ done }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't update this chat");
      apply(data.status, data.archived_at || null);
      toast.success(done ? 'Marked done' : 'Moved back to the inbox');
    } catch (err) {
      apply(conv.status || 'active', conv.archived_at || null);
      toast.error(err.message);
    }
  };

  const activeConversationTags = activeConversation ? (chatTags.tagsByItem.get(String(activeConversation.id)) || []) : [];
  const canEditActiveMembers = isGroupAdmin(activeConversation, currentUser);
  const canLeaveActive = hasEditableMembers(activeConversation);

  // ============== ASSIGN CONVERSATION ==============
  const handleAssignChat = async (staffId) => {
    if (!activeConversation) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/chat/conversation/${activeConversation.id}/assign`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ staff_id: staffId || null })
      });

      if (!res.ok) throw new Error('Failed to assign conversation');
      
      // Update local state instantly so the dropdown reflects the change
      const newStaffId = staffId ? parseInt(staffId) : null;
      setActiveConversation(prev => ({ ...prev, assigned_staff_id: newStaffId }));
      setConversations(prev => prev.map(c => c.id === activeConversation.id ? { ...c, assigned_staff_id: newStaffId } : c));
      
      toast.success(staffId ? 'Chat assigned successfully' : 'Chat unassigned');
      fetchConversations(); // Refresh to pull down new participants array
      
    } catch (err) {
      console.error('Error assigning conversation:', err);
      toast.error('Failed to assign chat');
    }
  };

  // ============== HELPER FUNCTIONS ==============

  const getAvatarColor = (id) => {
    const colors = [
      "bg-navy-700",
      "bg-blue-600",
      "bg-pink-500",
      "bg-purple-600",
      "bg-orange-500",
      "bg-green-600",
      "bg-red-500",
      "bg-indigo-600",
    ];
    return colors[(id || 0) % colors.length];
  };

  // ============== TASK STATUS UPDATE FOR SERVICE CHAT ==============
  const handleServiceTaskStatusUpdate = async (taskId, newStatus) => {
    const serviceEntryId = activeConversation?.context_id;
    if (!serviceEntryId) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/servicecollaboration/${serviceEntryId}/tasks/${taskId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!res.ok) throw new Error('Failed to update task');
      
      // 🔥 FIX 1: Wrap in String() to prevent Type Mismatch bugs!
      setTasks(prevTasks =>
        prevTasks.map(t =>
          String(t.id) === String(taskId) ? { ...t, status: newStatus } : t
        )
      );
      toast.success(`Task marked as ${newStatus}`);
    } catch (err) {
      console.error('Error updating task:', err);
      toast.error('Failed to update task');
    }
  };

  // ============== TASK STATUS UPDATE FOR NORMAL CHAT ==============
  const handleNormalTaskStatusUpdate = async (taskId, currentStatus) => {
    const newStatus = currentStatus === 'completed' ? 'pending' : 'completed';
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/${taskId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);

      await fetchTasks();
      toast.success(`Task marked as ${newStatus}`);

      // 🔥 FIX 2: Update the new 'live_task_data' directly instead of trying to JSON.parse
      setMessages(prev => {
        const convId = activeConversation?.id;
        if (!convId || !prev[convId]) return prev;
        
        const updated = prev[convId].map(msg => {
          if (msg.messageType === 'task') {
            // Check if this message belongs to the task we just updated
            if (String(msg.text) === String(taskId) || (msg.live_task_data && String(msg.live_task_data.id) === String(taskId))) {
              return {
                ...msg,
                live_task_data: { ...(msg.live_task_data || {}), status: newStatus }
              };
            }
          }
          return msg;
        });
        
        return { ...prev, [convId]: updated };
      });
    } catch (err) {
      console.error('Error updating task:', err);
      toast.error('Failed to update task');
    }
  };

  // ============== DATA FETCHING FUNCTIONS ==============

  const fetchCentres = async () => {
    if (currentUser.role !== "superadmin") {
      return;
    }

    setCentresLoading(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/centres`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      const data = await res.json();
      setCentres(data);
      const map = {};
      data.forEach(centre => { map[centre.id] = centre.name; });
      setCentresMap(map);
    } catch (err) {
      console.error("Failed to fetch centres:", err);
    } finally {
      setCentresLoading(false);
    }
  };

  const fetchCalendarData = async () => {
    setCalendarLoading(true);
    setCalendarError(null);
    try {
      let url = `${API_BASE_URL}/api/calendar`;

      if (currentUser.role !== "superadmin" && currentUser.centreId) {
        url += `?centre_id=${currentUser.centreId}`;
      }

      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      setCalendarData(await res.json());
    } catch (err) {
      setCalendarError(err.message);
      setCalendarData([]);
    } finally {
      setCalendarLoading(false);
    }
  };

  const fetchLeavesData = async () => {
    try {
      let allLeavesData = [];

      if (currentUser.role === "superadmin") {
        if (centres.length === 0) {
          return;
        }

        const promises = centres.map(async (centre) => {
          try {
            const url = new URL(`${API_BASE_URL}/api/salary/leaves`);
            url.searchParams.append('centre_id', centre.id);
            const res = await fetch(url, {
              headers: token ? { Authorization: `Bearer ${token}` } : {}
            });
            if (!res.ok) return [];
            return (await res.json()).map(leave => ({
              ...leave,
              centre_id: centre.id,
              centre_name: centre.name,
              type: 'leave'
            }));
          } catch (err) {
            console.error(`Error fetching leaves for centre ${centre.id}:`, err);
            return [];
          }
        });

        allLeavesData = (await Promise.all(promises)).flat();
      } else {
        if (!currentUser.centreId) {
          return;
        }

        const url = new URL(`${API_BASE_URL}/api/salary/leaves`);
        url.searchParams.append('centre_id', currentUser.centreId);
        const res = await fetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });

        if (!res.ok) throw new Error(`HTTP error ${res.status}`);
        const data = await res.json();

        const centreName = currentUser.role === "superadmin"
          ? (centresMap[currentUser.centreId] || `Centre ${currentUser.centreId}`)
          : (user?.centre_name || `Centre ${currentUser.centreId}`);

        allLeavesData = data.map(leave => ({
          ...leave,
          centre_name: centreName,
          type: 'leave'
        }));
      }

      setLeavesData(allLeavesData);
    } catch (err) {
      console.error("Failed to fetch leaves data:", err);
      setLeavesData([]);
    }
  };

  const fetchTasks = async () => {
    setLoading(true);
    setApiError(null);
    try {
      let url = `${API_BASE_URL}/api/tasks/all?limit=500`;

      if (currentUser.role !== "superadmin" && currentUser.centreId) {
        url += `&centre_id=${currentUser.centreId}`;
      }

      const res = await fetch(url, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json'
        }
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      const data = await res.json();

      const tasksWithCentre = data.map(task => ({
        ...task,
        centre_name: centresMap[task.centre_id] || `Centre ${task.centre_id}`
      }));

      setTasks(tasksWithCentre);
    } catch (err) {
      setApiError("Could not load tasks");
      console.error("Error fetching tasks:", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchTemplates = async () => {
    try {
      let url = `${API_BASE_URL}/api/tasks/templates`;

      if (currentUser.role !== "superadmin" && currentUser.centreId) {
        url += `?centre_id=${currentUser.centreId}`;
      }

      const res = await fetch(url, {
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Content-Type': 'application/json'
        }
      });
      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      setTemplates(await res.json());
    } catch (err) {
      console.error("Failed to fetch templates:", err);
    }
  };

  useEffect(() => {
    if (currentUser.role === "superadmin") {
      fetchCentres();
    } else {
      if (currentUser.centreId) {
        setCentresMap({
          [currentUser.centreId]: user?.centre_name || `Centre ${currentUser.centreId}`
        });
      }
    }

    fetchTasks();
    fetchTemplates();
    fetchStaff();
    fetchConversations();
  }, [currentUser.role, currentUser.centreId]);

  useEffect(() => {
    if (Object.keys(centresMap).length > 0) {
      setTasks(prev => prev.map(task => ({
        ...task,
        centre_name: centresMap[task.centre_id] || `Centre ${task.centre_id}`
      })));
    }
  }, [centresMap]);

  useEffect(() => {
    fetchCalendarData();
    fetchLeavesData();
  }, [currentUser.role, currentUser.centreId, centres.length]);

  // ============== TASK & TEMPLATE FUNCTIONS ==============

  const canCreateRecurring = () => currentUser.role === "admin" || currentUser.role === "superadmin";
  const canCreateGlobal = () => currentUser.role === "superadmin";
  const canEditTemplate = (template) => currentUser.role === "superadmin" || (currentUser.role === "admin" && !template.is_global);

  const handleTaskFormChange = (e) => setTaskForm(prev => ({ ...prev, [e.target.name]: e.target.value }));
  const handleTemplateFormChange = (e) => setTemplateForm(prev => ({ ...prev, [e.target.name]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const handleEventFormChange = (e) => setEventForm(prev => ({ ...prev, [e.target.name]: e.target.value }));

  const resetTaskForm = () => setTaskForm(EMPTY_TASK_FORM);

  // Centre of the picked assignee (service tasks list only services set up there)
  const assigneeCentreId = () => {
    if (!taskForm.assignee) return null;
    if (String(taskForm.assignee) === String(currentUser.id)) return currentUser.centreId;
    return staffList.find(s => String(s.id) === String(taskForm.assignee))?.centre_id || null;
  };
  const resetTemplateForm = () => {
    setTemplateForm({
      title: "", description: "", priority: "medium", isRecurring: true, recurrenceType: "weekly", recurrenceInterval: 1, recurrenceDay: 1, recurrenceDate: 1, assignmentMode: "centre_admin", specificAssignee: "", dueOffsetDays: 0, isGlobal: false, isActive: true
    });
    setEditingTemplate(null);
  };

  const handleCreateTask = async () => {
    const asService = taskForm.isService && canCreateRecurring();
    if (!asService && !taskForm.title.trim()) return alert("Please enter a task title");
    if (!taskForm.assignee) return alert("Please select an assignee");
    if (asService && !taskForm.serviceId) return alert("Please pick the service");
    if (asService && taskForm.customerPhone && taskForm.customerPhone.replace(/\D/g, "").length < 10) {
      return alert("Customer phone should be a 10-digit number");
    }

    setLoading(true);
    try {
      let title = taskForm.title.trim();
      if (asService && !title) {
        const svc = await fetchServiceTitle(assigneeCentreId(), taskForm.serviceId, taskForm.subcategoryId);
        title = [svc || "Service", taskForm.customerName.trim()].filter(Boolean).join(" for ");
      }

      const taskData = {
        title,
        description: taskForm.description,
        assigned_to: parseInt(taskForm.assignee),
        due_date: taskForm.dueDate || null,
        priority: taskForm.priority,
        ...(asService ? {
          task_kind: "service",
          related_service_id: parseInt(taskForm.serviceId),
          related_subcategory_id: taskForm.subcategoryId ? parseInt(taskForm.subcategoryId) : null,
          customer_name: taskForm.customerName.trim() || null,
          customer_phone: taskForm.customerPhone.trim() || null,
        } : {}),
      };

      const res = await fetch(`${API_BASE_URL}/api/tasks/add`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(taskData)
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `API error: ${res.status}`);
      }
      await res.json();
      await fetchTasks(); // reload so service names / customer show on the new card

      await fetchCalendarData();
      resetTaskForm();
      setIsTaskModalOpen(false);
      toast.success("Task created successfully");
    } catch (err) {
      alert(`Failed to create task: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!templateForm.title.trim()) return alert("Please enter a template title");
    if (templateForm.assignmentMode === "specific_staff" && !templateForm.specificAssignee) return alert("Please select a staff member");

    setLoading(true);
    try {
      const templateData = {
        title: templateForm.title,
        description: templateForm.description,
        priority: templateForm.priority,
        recurrence_type: templateForm.recurrenceType,
        recurrence_interval: parseInt(templateForm.recurrenceInterval),
        due_offset_days: parseInt(templateForm.dueOffsetDays),
        assignment_mode: templateForm.assignmentMode,
        is_global: canCreateGlobal() ? templateForm.isGlobal : false
      };

      if (templateForm.recurrenceType === 'weekly') {
        templateData.recurrence_day = parseInt(templateForm.recurrenceDay);
      } else if (templateForm.recurrenceType === 'monthly') {
        templateData.recurrence_date = parseInt(templateForm.recurrenceDate);
      }

      if (templateForm.assignmentMode === "specific_staff") {
        templateData.assigned_to = parseInt(templateForm.specificAssignee);
      }

      let url = `${API_BASE_URL}/api/tasks/add`;
      let method = "POST";

      if (editingTemplate) {
        url = `${API_BASE_URL}/api/tasks/template/${editingTemplate.id}`;
        method = "PATCH";
        templateData.is_active = templateForm.isActive;
      }

      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(templateData)
      });

      if (!res.ok) throw new Error(`API error: ${res.status}`);
      const data = await res.json();

      if (editingTemplate) {
        await fetchTemplates();
        toast.success("Template updated successfully");
      } else {
        setTemplates(prev => [data.template || data, ...prev]);
        toast.success("Template created successfully");
      }

      resetTemplateForm();
      setIsTemplateModalOpen(false);
    } catch (err) {
      alert(`Failed to save template: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const toggleTemplateStatus = async (templateId, currentStatus) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/template/${templateId}/toggle`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      setTemplates(prev => prev.map(t => t.id === templateId ? { ...t, is_active: !currentStatus } : t));
      toast.success(`Template ${!currentStatus ? 'activated' : 'paused'} successfully`);
    } catch (err) {
      alert(`Failed to update template: ${err.message}`);
    }
  };

  const deleteTemplate = async (templateId) => {
    if (!window.confirm("Are you sure you want to delete this template?")) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/template/${templateId}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      setTemplates(prev => prev.filter(t => t.id !== templateId));
      toast.success("Template deleted successfully");
    } catch (err) {
      alert(`Failed to delete template: ${err.message}`);
    }
  };

  const toggleTaskCompletion = async (taskId, currentStatus) => {
    const t = tasks.find(x => String(x.id) === String(taskId));
    if (t && isClosedTask(t)) return toast.info(`This task was ${t.status}. An admin can reassign it.`);
    if (t && isServiceTask(t) && !t.related_service_entry_id && currentStatus !== "completed") {
      return toast.info("Open the task with Start entry; saving the service entry completes it.");
    }
    const newStatus = currentStatus === "completed" ? "pending" : "completed";
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/${taskId}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ status: newStatus })
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      await fetchTasks();
      await fetchCalendarData();
      toast.success(`Task marked as ${newStatus}`);
    } catch (err) {
      alert(`Failed to update task: ${err.message}`);
    }
  };

  const deleteTask = async (taskId) => {
    if (!window.confirm("Are you sure you want to delete this task?")) return;
    try {
      const res = await fetch(`${API_BASE_URL}/api/tasks/${taskId}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      await fetchTasks();
      await fetchCalendarData();
      toast.success("Task deleted successfully");
    } catch (err) {
      alert(`Failed to delete task: ${err.message}`);
    }
  };

  const openTaskModal = () => {
    resetTaskForm();
    setIsTaskModalOpen(true);
  };

  const openTemplateModal = (template = null) => {
    if (template && canEditTemplate(template)) {
      setEditingTemplate(template);
      setTemplateForm({
        title: template.title,
        description: template.description || "",
        priority: template.priority,
        recurrenceType: template.recurrence_type,
        recurrenceInterval: template.recurrence_interval || 1,
        recurrenceDay: template.recurrence_day || 1,
        recurrenceDate: template.recurrence_date || 1,
        assignmentMode: template.assignment_mode || "centre_admin",
        specificAssignee: template.assigned_to || "",
        dueOffsetDays: template.due_offset_days || 0,
        isGlobal: template.is_global || false,
        isActive: template.is_active
      });
    } else {
      resetTemplateForm();
    }
    setIsTemplateModalOpen(true);
  };

  const isMyTask = (task) =>
    String(task.assigned_to) === String(currentUser.id) ||
    String(task.assigned_by) === String(currentUser.id);

  const getScopedTasks = () => (taskScope === "mine" ? tasks.filter(isMyTask) : tasks);

  const getFilteredTasks = () => {
    const scoped = getScopedTasks();
    switch (taskFilter) {
      case "pending": return scoped.filter(task => task.status === "pending" || !task.status);
      case "in_progress": return scoped.filter(task => task.status === "in_progress");
      case "completed": return scoped.filter(task => task.status === "completed");
      case "closed": return scoped.filter(isClosedTask);
      default: return scoped;
    }
  };

  // ============== CALENDAR EVENT FUNCTIONS ==============

  const handleSaveEvent = async () => {
    if (!eventForm.date) return alert("Please select a date");
    setLoading(true);
    try {
      let centreIdToUse = currentUser.role === "superadmin" ? null : currentUser.centreId;

      if (currentUser.role === "superadmin" && !eventForm.centre_id) {
        alert("Please select a centre from the dropdown in the modal");
        setLoading(false);
        return;
      }

      if (currentUser.role !== "superadmin" && !centreIdToUse) {
        throw new Error("No centre selected");
      }

      const eventData = {
        ...eventForm,
        centre_id: currentUser.role === "superadmin" ? eventForm.centre_id : centreIdToUse
      };

      let url = `${API_BASE_URL}/api/calendar`;
      let method = "POST";
      if (editingEvent) {
        url = `${API_BASE_URL}/api/calendar/${editingEvent.id}`;
        method = "PUT";
      }

      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(eventData)
      });

      if (!res.ok) throw new Error(`API error: ${res.status}`);
      await fetchCalendarData();
      setIsEventModalOpen(false);
      setEditingEvent(null);
      setEventForm({ date: "", type: "working", description: "" });
      toast.success("Event saved successfully");
    } catch (err) {
      alert(`Failed to save event: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteEvent = async (event) => {
    if (event.type === 'task') return alert("Tasks cannot be deleted from calendar.");
    if (!window.confirm("Are you sure you want to delete this event?")) return;

    try {
      let centreIdToUse = currentUser.role === "superadmin" ? event.centre_id : currentUser.centreId;
      const url = new URL(`${API_BASE_URL}/api/calendar/${event.id}`);
      url.searchParams.append('centre_id', centreIdToUse);

      const res = await fetch(url, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });

      if (!res.ok) throw new Error(`API error: ${res.status}`);
      await fetchCalendarData();
      toast.success("Event deleted successfully");
    } catch (err) {
      alert(`Failed to delete event: ${err.message}`);
    }
  };

  const handleUpdateEvent = async (eventId, updatedEvent) => {
    try {
      let centreIdToUse = currentUser.role === "superadmin" ? updatedEvent.centre_id : currentUser.centreId;
      const res = await fetch(`${API_BASE_URL}/api/calendar/${eventId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ ...updatedEvent, centre_id: centreIdToUse })
      });
      if (!res.ok) throw new Error(`API error: ${res.status}`);
      await fetchCalendarData();
      toast.success("Event moved successfully");
    } catch (err) {
      throw err;
    }
  };

  const openAddEventModal = () => {
    setEditingEvent(null);
    setEventForm({
      date: todayIST(),
      type: "working",
      description: "",
      centre_id: currentUser.role === "superadmin" ? "" : currentUser.centreId
    });
    setIsEventModalOpen(true);
  };

  const openEditEventModal = (event) => {
    if (event.type === 'task') return alert("Tasks cannot be edited from calendar.");
    setEditingEvent(event);
    setEventForm({
      date: event.date,
      type: event.type,
      description: event.description || "",
      centre_id: event.centre_id
    });
    setIsEventModalOpen(true);
  };

  // ============== LAYOUT HELPERS (UI moved into components/chat/*) ==============

  const unreadTotal = conversations.reduce((acc, c) => acc + (c.unread || 0), 0);
  // Phones keep the single-pane layout with the folders dropdown and bottom bar (design A
  // on a phone). Anything with 900px+ of Messenger width gets the folders column.
  const showFoldersColumn = !isPhoneLayout && layoutWidth >= 900;
  // The Details column needs room for folders + list + details + a readable chat;
  // below that it slides in over the chat area.
  // (folders 208 + list 300 + details 320 + chat 400+)
  // "Automatic tasks" is worked with the panel open, and its cards need less room than a chat
  const detailsAsColumn = !isPhoneLayout && layoutWidth >= (showFoldersColumn ? 1240 : 1040) - (inAutoTasks ? 120 : 0);
  const foldersWidth = layoutWidth >= 1250 ? 232 : 208;
  const listWidth = layoutWidth >= 1400 ? 340 : 300;
  // Tasks row in the folders column: admins see what was handed back, staff what is waiting for them
  const tasksBadge = (() => {
    if (currentUser.role === "admin" || currentUser.role === "superadmin") {
      const n = tasks.filter((t) => t.status === "declined").length;
      return n ? { label: `${n} handed back`, tone: "red" } : null;
    }
    const n = tasks.filter((t) => String(t.assigned_to) === String(currentUser.id) && (t.status === "pending" || !t.status)).length;
    return n ? { label: `${n} to do`, tone: "blue" } : null;
  })();
  const showChatOnMobile = activeView === "chats" && !!activeConversation;
  // Phones: an open chat takes the whole screen. The dashboard layout hides its bottom bar
  // while this is on (see "sahayi:phone-immersive" there); then the height is measured again.
  useEffect(() => {
    const tell = (on) => {
      window.dispatchEvent(new CustomEvent("sahayi:phone-immersive", { detail: on }));
      requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    };
    tell(showChatOnMobile);
    return () => tell(false);
  }, [showChatOnMobile]);

  // Room for it: toggle the Details column. Otherwise: toggle the panel that slides in over the chat.
  const handleOpenDetails = () => {
    if (detailsAsColumn) setIsContactPanelOpen(prev => !prev);
    else setIsDetailsDrawerOpen(prev => !prev);
  };

  const handleCompleteTaskFromPanel = (task) => {
    if (task.related_service_entry_id) handleServiceTaskStatusUpdate(task.id, 'completed');
    else handleNormalTaskStatusUpdate(task.id, task.status);
  };

  // /api/chat/staff leaves out the logged-in user. Add them back (and the assigned person, if missing),
  // otherwise the "Assigned to" box shows "Unassigned" when the chat is assigned to the viewer.
  const detailsStaffList = (() => {
    const list = [...staffList];
    if (currentUser?.id && !list.some((s) => String(s.id) === String(currentUser.id))) {
      list.unshift({ id: Number(currentUser.id), name: `${currentUser.name} (Me)`, role: currentUser.role });
    }
    const assignedId = activeConversation?.assigned_staff_id;
    if (assignedId && !list.some((s) => String(s.id) === String(assignedId))) {
      list.push({
        id: Number(assignedId),
        name: activeConversation.assigned_staff_name || "Assigned staff",
        role: "staff",
      });
    }
    return list;
  })();

  const renderDetails = (onClose) => (
    <ConversationDetails
      conversation={activeConversation}
      currentUser={currentUser}
      onlineUsers={onlineUsers}
      staffList={detailsStaffList}
      onAssign={handleAssignChat}
      serviceDetails={serviceDetails}
      loadingServiceDetails={loadingServiceDetails}
      serviceDetailsError={serviceDetailsError}
      messages={activeConversation ? (messages[activeConversation.id] || []) : []}
      notes={conversationNotes}
      onAddNote={() => setIsQuickNoteModalOpen(true)}
      tasks={tasks}
      onCompleteTask={handleCompleteTaskFromPanel}
      onOpenTracking={(id) => navigate(`/dashboard/staff/track_service/${id}`)}
      socketConnected={socketConnected}
      onClose={onClose}
      conversationTags={activeConversationTags}
      onOpenTagPicker={() => setIsTagPickerOpen(true)}
      onAddMembers={canEditActiveMembers ? () => setIsAddMembersOpen(true) : undefined}
      onRemoveMember={handleRemoveMember}
      onSetMemberRole={handleSetMemberRole}
      onLeaveGroup={canLeaveActive ? handleLeaveGroup : undefined}
      onRenameGroup={handleRenameGroup}
      onSaveContactName={handleSaveContactName}
      selectedTask={selectedTask}
      onOpenServiceChat={handleOpenServiceChat}
      onCustomerAsked={(asked) => setMessages((prev) => ({
        ...prev,
        [activeConversation.id]: (prev[activeConversation.id] || []).map((m) =>
          String(m.live_task_data?.id) === String(selectedTask?.id)
            ? { ...m, live_task_data: { ...m.live_task_data, customer_asked_at: asked?.at } } : m),
      }))}
    />
  );

  // 🔥 Save Quick Note Logic
  const handleCreateQuickNote = async () => {
    if (!quickNoteForm.content.trim()) return toast.error("Note content is required");
    setLoading(true);
    try {
      const payload = {
        title: quickNoteForm.title || null,
        content: quickNoteForm.content,
        related_conversation_id: activeConversation?.id,
        related_service_entry_id: activeConversation?.context_type === 'service_entry' ? activeConversation?.context_id : null
      };

      const res = await fetch(`${API_BASE_URL}/api/notes`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) throw new Error("Failed to create note");
      const newNote = await res.json();
      
      setConversationNotes(prev => [newNote, ...prev]);
      setIsQuickNoteModalOpen(false);
      setQuickNoteForm({ title: "", content: "" });
      toast.success("Note saved to conversation ⭐");
    } catch (err) {
      toast.error("Failed to save note");
    } finally {
      setLoading(false);
    }
  };

  // 🔥 Quick Note Modal UI
  const renderQuickNoteModal = () => (
    <AnimatePresence>
      {isQuickNoteModalOpen && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setIsQuickNoteModalOpen(false)}
        >
          <motion.div
            initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }}
            className="bg-white rounded-xl w-full max-w-md shadow-xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold text-gray-800">Add Quick Note</h3>
                <button onClick={() => setIsQuickNoteModalOpen(false)} className="p-2 rounded-full hover:bg-gray-100">
                  <IoMdClose className="text-gray-500" />
                </button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Title (Optional)</label>
                  <input type="text" value={quickNoteForm.title} onChange={e => setQuickNoteForm({...quickNoteForm, title: e.target.value})} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="e.g. Needs Follow-up" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Content *</label>
                  <textarea value={quickNoteForm.content} onChange={e => setQuickNoteForm({...quickNoteForm, content: e.target.value})} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="Type your secure note here..." rows={4} />
                </div>
              </div>
              <div className="mt-6 flex justify-end gap-3">
                <button onClick={() => setIsQuickNoteModalOpen(false)} className="px-4 py-2 text-gray-600 hover:text-gray-800 font-medium">Cancel</button>
                <button onClick={handleCreateQuickNote} disabled={loading || !quickNoteForm.content.trim()} className="px-4 py-2 bg-navy-700 text-white rounded-lg font-medium hover:bg-navy-800 transition disabled:opacity-50 flex items-center gap-2">
                  <FiStar size={16} /> Save Note
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderRegularTaskModal = () => (
    <AnimatePresence>
      {isTaskModalOpen && (
        <motion.div
          key="task-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setIsTaskModalOpen(false)}
        >
          <motion.div
            key="task-modal-content"
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            className="bg-white rounded-xl w-full max-w-md shadow-xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold text-gray-800">Create New Task</h3>
                <button onClick={() => setIsTaskModalOpen(false)} className="p-2 rounded-full hover:bg-gray-100">
                  <IoMdClose className="text-gray-500" />
                </button>
              </div>

              <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
                {canCreateRecurring() && (
                  <div className="flex bg-gray-100 p-1 rounded-lg border border-gray-200">
                    {[{ v: false, label: "General task" }, { v: true, label: "Service task" }].map(opt => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setTaskForm(prev => ({ ...prev, isService: opt.v }))}
                        className={`flex-1 px-3 py-1.5 rounded-md text-xs font-bold transition-all ${
                          taskForm.isService === opt.v ? "bg-white shadow-sm text-navy-700" : "text-gray-500 hover:text-gray-700"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Task Title {taskForm.isService ? "" : "*"}</label>
                  <input type="text" name="title" value={taskForm.title} onChange={handleTaskFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder={taskForm.isService ? "Leave blank to use the service and customer name" : "What needs to be done?"} />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                  <textarea name="description" value={taskForm.description} onChange={handleTaskFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="Add details..." rows={3} />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Assign To *</label>
                  <select name="assignee" value={taskForm.assignee} onChange={handleTaskFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent">
                    <option value="">Select assignee</option>

                    {/* Check if current user is missing, and manually inject them if so */}
                    {!staffList.some(s => String(s.id) === String(currentUser.id)) && (
                      <option value={currentUser.id}>{currentUser.name} (Me)</option>
                    )}

                    {staffList.map(staff => (
                      <option key={staff.id} value={staff.id}>
                        {staff.name} ({staff.role || 'Staff'})
                      </option>
                    ))}
                  </select>
                </div>

                {taskForm.isService && canCreateRecurring() && (
                  <ServiceTaskFields form={taskForm} onChange={handleTaskFormChange} centreId={assigneeCentreId()} />
                )}

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Due Date</label>
                    <input type="date" name="dueDate" value={taskForm.dueDate} onChange={handleTaskFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Priority</label>
                    <select name="priority" value={taskForm.priority} onChange={handleTaskFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent">
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button onClick={() => setIsTaskModalOpen(false)} className="px-4 py-2 text-gray-600 hover:text-gray-800 font-medium">Cancel</button>
                <button onClick={handleCreateTask} disabled={loading} className="px-4 py-2 bg-navy-700 text-white rounded-lg font-medium hover:bg-navy-800 transition disabled:opacity-50">{loading ? "Creating..." : "Create Task"}</button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderEventModal = () => (
    <AnimatePresence>
      {isEventModalOpen && (
        <motion.div
          key="event-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => { setIsEventModalOpen(false); setEditingEvent(null); }}
        >
          <motion.div
            key="event-modal-content"
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            className="bg-white rounded-xl w-full max-w-md shadow-xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold text-gray-800">{editingEvent ? "Edit Event" : "Add Calendar Event"}</h3>
                <button onClick={() => { setIsEventModalOpen(false); setEditingEvent(null); }} className="p-2 rounded-full hover:bg-gray-100"><IoMdClose className="text-gray-500" /></button>
              </div>

              <div className="space-y-4">
                <div><label className="block text-sm font-medium text-gray-700 mb-1">Date *</label><input type="date" name="date" value={eventForm.date} onChange={handleEventFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" /></div>

                <div><label className="block text-sm font-medium text-gray-700 mb-1">Event Type *</label><select name="type" value={eventForm.type} onChange={handleEventFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent"><option value="working">Working Day</option><option value="holiday">Holiday</option><option value="weekend">Weekend</option></select></div>

                <div><label className="block text-sm font-medium text-gray-700 mb-1">Description</label><textarea name="description" value={eventForm.description} onChange={handleEventFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="Add description..." rows={3} /></div>

                {currentUser.role === "superadmin" && (
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Centre *</label><select name="centre_id" value={eventForm.centre_id || ""} onChange={handleEventFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" required><option value="">Select a centre</option>{centres.map(centre => (<option key={centre.id} value={centre.id}>{centre.name}</option>))}</select></div>
                )}
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button onClick={() => { setIsEventModalOpen(false); setEditingEvent(null); }} className="px-4 py-2 text-gray-600 hover:text-gray-800 font-medium">Cancel</button>
                <button onClick={handleSaveEvent} disabled={loading} className="px-4 py-2 bg-navy-700 text-white rounded-lg font-medium hover:bg-navy-800 transition disabled:opacity-50">{loading ? "Saving..." : (editingEvent ? "Update Event" : "Add Event")}</button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderTemplateModal = () => (
    <AnimatePresence>
      {isTemplateModalOpen && (
        <motion.div
          key="template-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => { setIsTemplateModalOpen(false); resetTemplateForm(); }}
        >
          <motion.div
            key="template-modal-content"
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 20, opacity: 0 }}
            className="bg-white rounded-xl w-full max-w-2xl shadow-xl overflow-y-auto max-h-[90vh]"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-xl font-bold text-gray-800 flex items-center gap-2"><FiRepeat className="text-navy-700" />{editingTemplate ? "Edit Recurring Template" : "Create Recurring Template"}</h3>
                <button onClick={() => { setIsTemplateModalOpen(false); resetTemplateForm(); }} className="p-2 rounded-full hover:bg-gray-100"><IoMdClose className="text-gray-500" /></button>
              </div>

              <div className="space-y-4">
                <div><label className="block text-sm font-medium text-gray-700 mb-1">Template Title *</label><input type="text" name="title" value={templateForm.title} onChange={handleTemplateFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="e.g., Weekly Team Sync" /></div>

                <div><label className="block text-sm font-medium text-gray-700 mb-1">Description</label><textarea name="description" value={templateForm.description} onChange={handleTemplateFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" placeholder="Template description..." rows={2} /></div>

                <div className="p-4 bg-blue-50 rounded-lg">
                  <h4 className="font-medium text-blue-800 mb-3 flex items-center gap-2"><FiRepeat size={16} />Recurrence Settings</h4>

                  <div className="grid grid-cols-2 gap-4">
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Repeat</label><select name="recurrenceType" value={templateForm.recurrenceType} onChange={handleTemplateFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent bg-white"><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Every (n)</label><input type="number" name="recurrenceInterval" value={templateForm.recurrenceInterval} onChange={handleTemplateFormChange} min="1" max="30" className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" /></div>

                    {templateForm.recurrenceType === 'weekly' && (<div><label className="block text-sm font-medium text-gray-700 mb-1">Day of Week</label><select name="recurrenceDay" value={templateForm.recurrenceDay} onChange={handleTemplateFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent bg-white"><option value="1">Monday</option><option value="2">Tuesday</option><option value="3">Wednesday</option><option value="4">Thursday</option><option value="5">Friday</option><option value="6">Saturday</option><option value="0">Sunday</option></select></div>)}

                    {templateForm.recurrenceType === 'monthly' && (<div><label className="block text-sm font-medium text-gray-700 mb-1">Day of Month</label><input type="number" name="recurrenceDate" value={templateForm.recurrenceDate} onChange={handleTemplateFormChange} min="1" max="31" className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" /></div>)}

                    <div className="col-span-2">
                      <label className="block text-sm font-medium text-gray-700 mb-1">Assign To</label>
                      <div className="flex gap-4 mb-2 flex-wrap">
                        <label className="flex items-center gap-2"><input type="radio" name="assignmentMode" value="centre_admin" checked={templateForm.assignmentMode === "centre_admin"} onChange={handleTemplateFormChange} className="w-4 h-4 text-navy-700" /><span className="flex items-center gap-1 text-sm"><FiUser size={14} />Centre Admin</span></label>
                        <label className="flex items-center gap-2"><input type="radio" name="assignmentMode" value="all_staff" checked={templateForm.assignmentMode === "all_staff"} onChange={handleTemplateFormChange} className="w-4 h-4 text-navy-700" /><span className="flex items-center gap-1 text-sm"><FiUsers size={14} />All Staff</span></label>
                        <label className="flex items-center gap-2"><input type="radio" name="assignmentMode" value="specific_staff" checked={templateForm.assignmentMode === "specific_staff"} onChange={handleTemplateFormChange} className="w-4 h-4 text-navy-700" /><span className="flex items-center gap-1 text-sm"><FiUserPlus size={14} />Specific Staff</span></label>
                      </div>

                      {templateForm.assignmentMode === "specific_staff" && (<div className="mt-2"><select name="specificAssignee" value={templateForm.specificAssignee} onChange={handleTemplateFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent bg-white" required><option value="">Select staff member</option>{staffList.map(staff => (<option key={staff.id} value={staff.id}>{staff.name} ({staff.role || 'Staff'})</option>))}</select></div>)}
                    </div>

                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Due After (days)</label><input type="number" name="dueOffsetDays" value={templateForm.dueOffsetDays} onChange={handleTemplateFormChange} min="0" max="30" className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent" /><p className="text-xs text-gray-500 mt-1">Days from generation</p></div>

                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Priority</label><select name="priority" value={templateForm.priority} onChange={handleTemplateFormChange} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-navy-700 focus:border-transparent bg-white"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></div>
                  </div>

                  {canCreateGlobal() && (<div className="mt-4 pt-4 border-t border-blue-200"><label className="flex items-center gap-3"><input type="checkbox" name="isGlobal" checked={templateForm.isGlobal} onChange={handleTemplateFormChange} className="w-4 h-4 text-navy-700 border-gray-300 rounded focus:ring-navy-700" /><span className="flex items-center gap-2 text-sm font-medium text-gray-700"><FiGlobe className="text-purple-600" />Make this a global template (applies to all centres)</span></label></div>)}

                  <div className="mt-4"><label className="flex items-center gap-3"><input type="checkbox" name="isActive" checked={templateForm.isActive} onChange={handleTemplateFormChange} className="w-4 h-4 text-navy-700 border-gray-300 rounded focus:ring-navy-700" /><span className="text-sm font-medium text-gray-700">Template is active (will generate tasks on schedule)</span></label></div>
                </div>

                <div className="p-3 bg-yellow-50 rounded-lg text-sm text-yellow-700"><FiInfo className="inline mr-2" />This template will not create tasks immediately. It will generate tasks on its next scheduled cycle (daily at 1 AM).{editingTemplate && " Changes will only affect future tasks, not existing ones."}</div>
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button onClick={() => { setIsTemplateModalOpen(false); resetTemplateForm(); }} className="px-4 py-2 text-gray-600 hover:text-gray-800 font-medium">Cancel</button>
                <button onClick={handleSaveTemplate} disabled={loading} className="px-4 py-2 bg-navy-700 text-white rounded-lg font-medium hover:bg-navy-800 transition disabled:opacity-50 flex items-center gap-2">{loading ? "Saving..." : (<><FiCheck size={16} />{editingTemplate ? "Update Template" : "Create Template"}</>)}</button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderTask = (task) => {
    const priorityColors = { high: "bg-red-100 text-red-800 border-red-200", medium: "bg-yellow-100 text-yellow-800 border-yellow-200", low: "bg-green-100 text-green-800 border-green-200" };
    const assignee = staffList.find(s => s.id === task.assigned_to);
    const isFromTemplate = task.template_id !== null && task.template_id !== undefined;

    return (
      <motion.div key={task.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="bg-white border rounded-lg p-4 shadow-sm hover:shadow-md transition">
        <div className="flex justify-between items-start">
          <div className="flex items-start gap-3 flex-1">
            <button onClick={() => toggleTaskCompletion(task.id, task.status)} className={`mt-1 p-1 rounded flex-shrink-0 ${task.status === 'completed' ? 'bg-navy-700 text-white' : 'border border-gray-300 text-transparent hover:border-navy-700'}`}><FiCheck size={14} /></button>
            <div className="flex-1">
              <div className="flex items-center gap-2 flex-wrap"><h4 className={`font-medium ${task.status === 'completed' ? 'line-through text-gray-500' : 'text-gray-800'}`}>{task.title}</h4>{isFromTemplate && (<span className="text-xs bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full flex items-center gap-1"><FiRepeat size={10} />Recurring</span>)}{task.centre_name && (<span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">{task.centre_name}</span>)}</div>
              {task.description && (<p className="text-sm text-gray-600 mt-1">{task.description}</p>)}
              <div className="flex flex-wrap items-center gap-3 mt-2"><span className={`text-xs px-2 py-1 rounded-full border ${priorityColors[task.priority] || priorityColors.medium}`}>{task.priority?.charAt(0).toUpperCase() + task.priority?.slice(1) || 'Medium'}</span>{task.due_date && (<div className="flex items-center gap-1 text-sm text-gray-500"><FiCalendar size={14} /><span className="text-xs">{new Date(task.due_date).toLocaleDateString()}</span></div>)}<div className="flex items-center gap-1 text-sm text-gray-500"><FiUser size={14} /><span className="text-xs"><StaffName id={task.assigned_to} name={assignee?.name} fallback={`Staff #${task.assigned_to}`} context={taskContext(task)} /></span></div></div>
            </div>
          </div>
          <button onClick={() => deleteTask(task.id)} className="p-1 text-gray-400 hover:text-red-500 transition flex-shrink-0"><FiTrash2 size={16} /></button>
        </div>
      </motion.div>
    );
  };

  const renderTemplate = (template) => {
    const getRecurrenceText = () => {
      const interval = template.recurrence_interval || 1;
      const type = template.recurrence_type;
      if (type === 'daily') return `Every ${interval} day${interval > 1 ? 's' : ''}`;
      if (type === 'weekly') { const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']; return `Every ${interval} week${interval > 1 ? 's' : ''} on ${days[template.recurrence_day]}`; }
      if (type === 'monthly') return `Every ${interval} month${interval > 1 ? 's' : ''} on day ${template.recurrence_date}`;
      return '';
    };

    const getAssignmentText = () => {
      switch (template.assignment_mode) {
        case "centre_admin": return "Centre Admin";
        case "all_staff": return "All Staff";
        case "specific_staff": const assignee = staffList.find(s => s.id === template.assigned_to); return assignee ? assignee.name : "Specific Staff";
        default: return "Unknown";
      }
    };

    return (
      <motion.div key={template.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="bg-white border rounded-lg p-4 shadow-sm hover:shadow-md transition">
        <div className="flex justify-between items-start">
          <div className="flex-1">
            <div className="flex items-center gap-2 flex-wrap mb-2"><h4 className="font-medium text-gray-800">{template.title}</h4>{template.is_global && (<span className="text-xs bg-purple-100 text-purple-800 px-2 py-0.5 rounded-full flex items-center gap-1"><FiGlobe size={10} />Global</span>)}<span className={`text-xs px-2 py-0.5 rounded-full ${template.is_active ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}`}>{template.is_active ? 'Active' : 'Paused'}</span></div>
            {template.description && (<p className="text-sm text-gray-600 mb-2">{template.description}</p>)}
            <div className="flex flex-wrap items-center gap-3 text-sm text-gray-500"><div className="flex items-center gap-1"><FiRepeat size={14} /><span className="text-xs">{getRecurrenceText()}</span></div><div className="flex items-center gap-1"><FiUser size={14} /><span className="text-xs">{getAssignmentText()}</span></div>{template.due_offset_days > 0 && (<div className="flex items-center gap-1"><FiCalendar size={14} /><span className="text-xs">Due +{template.due_offset_days} days</span></div>)}{template.last_generated_at && (<div className="flex items-center gap-1"><FiClock size={14} /><span className="text-xs">Last: {new Date(template.last_generated_at).toLocaleDateString()}</span></div>)}</div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => toggleTemplateStatus(template.id, template.is_active)} className={`p-2 rounded-lg transition ${template.is_active ? 'text-yellow-600 hover:bg-yellow-50' : 'text-green-600 hover:bg-green-50'}`} title={template.is_active ? 'Pause Template' : 'Activate Template'}>{template.is_active ? <FiPause size={16} /> : <FiPlay size={16} />}</button>
            {canEditTemplate(template) && (<><button onClick={() => openTemplateModal(template)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition" title="Edit Template"><FiEdit size={16} /></button><button onClick={() => deleteTemplate(template.id)} className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition" title="Delete Template"><FiTrash2 size={16} /></button></>)}
          </div>
        </div>
      </motion.div>
    );
  };

const renderTasksView = () => {
    const filteredTasks = getFilteredTasks();
    const scopedTasks = getScopedTasks();
    const pendingCount = scopedTasks.filter(t => t.status === "pending" || !t.status).length;
    const inProgressCount = scopedTasks.filter(t => t.status === "in_progress").length;
    const completedCount = scopedTasks.filter(t => t.status === "completed").length;

    // --- Safely get assignee, prioritizing the REAL name from local storage ---
    const getAssigneeDetails = (task) => {
      if (!task.assigned_to) return null;
      
      // If the task belongs to the logged-in user
      if (String(task.assigned_to) === String(currentUser.id)) {
        // Pull the actual name stored in localStorage
        const realName = localStorage.getItem("name") || task.assigned_to_name || currentUser.name;
        return {
          name: `${realName} (You)`,
          photo: user?.photo || localStorage.getItem('photo') || null
        };
      }
      
      // Otherwise, find them in the staff list
      return staffList.find(s => String(s.id) === String(task.assigned_to));
    };

    // --- Styling Helpers ---
    const getPriorityStyles = (priority) => {
      switch(priority?.toLowerCase()) {
        case 'high': return 'bg-rose-50 text-rose-700 border-rose-200';
        case 'medium': return 'bg-amber-50 text-amber-700 border-amber-200';
        case 'low': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
        default: return 'bg-gray-50 text-gray-700 border-gray-200';
      }
    };

    const getStatusStyles = (status) => {
      if (closedStatusStyles(status)) return closedStatusStyles(status);
      switch(status) {
        case 'completed': return 'bg-emerald-100 text-emerald-700';
        case 'in_progress': return 'bg-blue-100 text-blue-700';
        default: return 'bg-amber-100 text-amber-700';
      }
    };

    const columns = [
      { id: 'pending', title: 'To Do', icon: <FiCheckSquare className="text-gray-500 h-4 w-4" /> },
      { id: 'in_progress', title: 'In Progress', icon: <FiPlayCircle className="text-blue-500 h-4 w-4" /> },
      { id: 'completed', title: 'Completed', icon: <FiCheck className="text-emerald-500 h-4 w-4" /> },
      { id: 'closed', title: 'Handed back / Cancelled', icon: <FiAlertCircle className="text-rose-500 h-4 w-4" /> }
    ];
    // 'closed' groups the two statuses that need a note
    const inColumn = (t, columnId) => columnId === 'closed' ? isClosedTask(t) : (t.status || 'pending') === columnId;
    const onTaskChanged = () => { fetchTasks(); fetchCalendarData(); };

    // --- Drag & Drop Handlers ---
    const updateTaskStatus = async (taskId, newStatus) => {
      // Optimistic UI update
      setTasks(prev => prev.map(t => String(t.id) === String(taskId) ? { ...t, status: newStatus } : t));
      try {
        const res = await fetch(`${API_BASE_URL}/api/tasks/${taskId}/status`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({ status: newStatus })
        });
        if (!res.ok) throw new Error();
        toast.success(`Task moved to ${newStatus.replace('_', ' ')}`);
        fetchCalendarData(); // Refresh calendar sync
      } catch (err) {
        fetchTasks(); // Revert on failure
        toast.error("Failed to update task");
      }
    };

    const handleDragStart = (e, taskId) => {
      e.dataTransfer.setData('taskId', taskId);
      e.dataTransfer.effectAllowed = 'move';
    };
    const handleDragOver = (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    };
    const handleDrop = (e, status) => {
      e.preventDefault();
      const taskId = e.dataTransfer.getData('taskId');
      const task = tasks.find(t => String(t.id) === taskId);
      if (!task || task.status === status) return;
      if (status === 'closed') return toast.info("Use Hand back or Cancel on the card, so you can add a note.");
      if (isClosedTask(task)) return toast.info(`This task was ${task.status}. An admin can reassign it.`);
      if (status === 'completed' && isServiceTask(task) && !task.related_service_entry_id) {
        return toast.info("Saving the service entry completes this task. Use Start entry on the card.");
      }
      updateTaskStatus(taskId, status);
    };

    return (
      <div className="h-full overflow-y-auto p-6 bg-gray-50">
        <div className="max-w-7xl mx-auto">
          
          {/* Header */}
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                <FiCheckSquare className="text-navy-700" /> Task Management
              </h1>
              <p className="text-gray-500 text-sm mt-1">Manage tasks and recurring templates</p>
            </div>
            <div className="flex gap-3">
              {canCreateRecurring() && (
                <button onClick={() => openTemplateModal()} className="px-4 py-2 bg-purple-600 text-white rounded-lg hover:bg-purple-700 transition flex items-center gap-2 shadow-sm text-sm font-medium">
                  <FiRepeat size={16} /> <span className="hidden sm:inline">New Template</span>
                </button>
              )}
              <button onClick={openTaskModal} className="px-4 py-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition flex items-center gap-2 shadow-sm text-sm font-medium">
                <FiPlusCircle size={16} /> <span className="hidden sm:inline">New Task</span>
              </button>
            </div>
          </div>

          {/* Compact Stats Grid */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
            {[
              { title: taskScope === 'mine' ? 'My Tasks' : 'Total Tasks', value: scopedTasks.length, color: 'bg-gray-600', icon: FiCheckSquare },
              { title: 'To Do', value: pendingCount, color: 'bg-amber-500', icon: FiAlertCircle },
              { title: 'In Progress', value: inProgressCount, color: 'bg-blue-500', icon: FiPlayCircle },
              { title: 'Completed', value: completedCount, color: 'bg-emerald-500', icon: FiCheck },
            ].map(stat => (
              <motion.div key={stat.title} whileHover={{ y: -2 }} className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-bold text-gray-500 mb-1 uppercase tracking-wider">{stat.title}</p>
                    <p className="text-2xl font-black text-gray-900">{stat.value}</p>
                  </div>
                  <div className={`p-2.5 rounded-xl ${stat.color}`}>
                    <stat.icon className="h-5 w-5 text-white" />
                  </div>
                </div>
              </motion.div>
            ))}
          </div>

          {/* Recurring Templates (Admins Only) */}
          {canCreateRecurring() && templates.length > 0 && (
            <div className="mb-8">
              <h2 className="text-lg font-semibold text-gray-800 mb-3 flex items-center gap-2">
                <FiRepeat className="text-purple-600" /> Recurring Templates
              </h2>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {templates.map(template => renderTemplate(template))}
              </div>
            </div>
          )}

          {/* Filters & View Toggle */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-4 bg-white p-2.5 rounded-xl border border-gray-200 shadow-sm">
            <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar w-full sm:w-auto">
              <div className="flex bg-gray-100 p-1 rounded-lg border border-gray-200 flex-shrink-0">
                {[
                  { id: 'mine', label: 'Mine', icon: FiUser },
                  { id: 'all', label: 'Everyone', icon: FiUsers },
                ].map(opt => (
                  <button
                    key={opt.id}
                    onClick={() => setTaskScope(opt.id)}
                    className={`px-3 py-1 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap ${
                      taskScope === opt.id ? 'bg-white shadow-sm text-navy-700' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    <opt.icon size={12} /> {opt.label}
                  </button>
                ))}
              </div>
              <span className="w-px h-5 bg-gray-200 flex-shrink-0" />
              <FiFilter className="text-gray-400 ml-1 mr-1 h-4 w-4 flex-shrink-0" />
              {['all', 'pending', 'in_progress', 'completed', 'closed'].map(f => (
                <button
                  key={f}
                  onClick={() => setTaskFilter(f)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold capitalize transition-colors whitespace-nowrap ${
                    taskFilter === f
                      ? 'bg-navy-700 text-white shadow-sm'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {f === 'closed' ? 'Handed back / Cancelled' : f.replace('_', ' ')}
                </button>
              ))}
            </div>
            <div className="flex bg-gray-100 p-1 rounded-lg border border-gray-200 w-full sm:w-auto justify-center">
              <button
                onClick={() => setTaskViewMode('board')}
                className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 ${
                  taskViewMode === 'board' ? 'bg-white shadow-sm text-navy-700' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <FiLayout size={14} /> Board
              </button>
              <button
                onClick={() => setTaskViewMode('list')}
                className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all flex items-center gap-1.5 ${
                  taskViewMode === 'list' ? 'bg-white shadow-sm text-navy-700' : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <FiList size={14} /> List
              </button>
            </div>
          </div>

          {loading ? (
            <div className="text-center py-12">
              <div className="inline-block animate-spin rounded-full h-8 w-8 border-4 border-navy-700 border-t-transparent"></div>
              <p className="text-gray-500 mt-2 text-sm font-medium">Syncing tasks...</p>
            </div>
          ) : tasks.length === 0 ? (
            <div className="text-center py-16 bg-white rounded-xl border border-dashed border-gray-300 shadow-sm">
              <FiCheckSquare className="mx-auto text-gray-300 text-5xl mb-3" />
              <h3 className="text-lg font-bold text-gray-900 mb-1">No tasks assigned yet</h3>
              <p className="text-gray-500 text-sm mb-4">Get started by creating your first task.</p>
              <button onClick={openTaskModal} className="px-4 py-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition inline-flex items-center gap-2 text-sm font-medium shadow-sm">
                <FiPlusCircle size={16} /> Create New Task
              </button>
            </div>
          ) : taskViewMode === 'board' ? (
            
            /* KANBAN BOARD VIEW */
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5 items-start">
              {columns.map(column => (
                <div 
                  key={column.id}
                  onDragOver={handleDragOver}
                  onDrop={(e) => handleDrop(e, column.id)}
                  className="bg-gray-100/80 rounded-xl p-3 min-h-[50vh] flex flex-col border border-gray-200"
                >
                  <div className="flex items-center justify-between mb-3 px-1">
                    <div className="flex items-center gap-1.5">
                      {column.icon}
                      <h3 className="font-bold text-gray-800 text-sm">{column.title}</h3>
                    </div>
                    <span className="bg-white text-gray-600 text-[10px] font-bold px-2 py-0.5 rounded shadow-sm border border-gray-200">
                      {scopedTasks.filter(t => inColumn(t, column.id)).length}
                    </span>
                  </div>
                  
                  <div className="flex-1 space-y-2.5">
                    <AnimatePresence>
                      {scopedTasks.filter(t => inColumn(t, column.id)).map(task => {
                        // Safely Map Staff details
                        const assignee = getAssigneeDetails(task);
                        const assigneePhoto = assignee?.photo ? getAvatarUrl(assignee.photo) : null;

                        return (
                          <motion.div
                            key={task.id}
                            layout
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            draggable
                            onDragStart={(e) => handleDragStart(e, task.id)}
                            className="bg-white border border-gray-200 rounded-xl p-3 shadow-sm hover:border-navy-300 hover:shadow transition-all cursor-grab active:cursor-grabbing group"
                          >
                            <div className="flex items-start justify-between gap-2 mb-1.5">
                              <h4 className={`text-sm font-bold text-gray-900 leading-tight ${task.status === 'completed' ? 'line-through text-gray-400' : ''}`}>
                                {task.title}
                              </h4>
                              <button onClick={() => deleteTask(task.id)} className="text-gray-300 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                                <FiTrash2 size={14} />
                              </button>
                            </div>
                            
                            {task.description && (
                              <p className="text-xs text-gray-500 line-clamp-2 mb-3 leading-relaxed">
                                {task.description}
                              </p>
                            )}

                            {(isServiceTask(task) || isClosedTask(task)) && (
                              <div className="mb-1.5 flex items-center gap-1.5 min-w-0">
                                <ServiceTaskBadge task={task} />
                                {isClosedTask(task) && (
                                  <span className={`text-[9px] px-1.5 py-0.5 rounded uppercase font-bold tracking-wider ${getStatusStyles(task.status)}`}>{task.status}</span>
                                )}
                              </div>
                            )}
                            <ServiceTaskSummary task={task} />

                            {task.related_service_entry_id && (
                              <div className="mb-2">
                                <ServiceLinkChip item={task} compact />
                              </div>
                            )}

                            <TaskCloseNote task={task} />
                            <div className="mt-2">
                              <TaskActionButtons task={task} currentUser={currentUser} staffList={staffList} onChanged={onTaskChanged} compact />
                            </div>

                            {/* Board Card Footer: Stacked Date/Priority & User Pill */}
                            <div className="flex items-end justify-between mt-2 pt-2 border-t border-gray-50">
                              
                              {/* Left Side: Priority & Date Stacked */}
                              <div className="flex flex-col gap-1.5">
                                <span className={`w-fit text-[9px] px-1.5 py-0.5 rounded uppercase tracking-wider font-bold border ${getPriorityStyles(task.priority)}`}>
                                  {task.priority || 'Medium'}
                                </span>
                                {task.due_date && (
                                  <div className="flex items-center gap-1 text-[10px] text-gray-500 font-medium" title="Due Date">
                                    <FiCalendar /> {new Date(task.due_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                  </div>
                                )}
                              </div>
                              
                              {/* Right Side: Photo + Name Pill */}
                              <div className="flex items-center gap-1.5 bg-gray-50 pl-1 pr-2 py-1 rounded-full border border-gray-100 shadow-sm" title={assignee?.name || 'Unassigned'}>
                                <div className="w-5 h-5 rounded-full bg-indigo-50 flex items-center justify-center text-[9px] font-bold text-indigo-700 border border-indigo-100 overflow-hidden shrink-0">
                                  {assigneePhoto ? (
                                    <img src={assigneePhoto} alt="Assignee" className="w-full h-full object-cover" />
                                  ) : (
                                    assignee?.name?.charAt(0) || 'U'
                                  )}
                                </div>
                                <span className="text-[10px] font-bold text-gray-700 truncate max-w-[65px]">
                                  <StaffName id={task.assigned_to} name={assignee?.name?.split(' ')[0]} fallback="Unassigned" showDot={false} context={taskContext(task)} />
                                </span>
                              </div>

                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                </div>
              ))}
            </div>

          ) : (

            /* COMPACT LIST VIEW */
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50/50">
                      <th className="py-3 px-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider w-10">Status</th>
                      <th className="py-3 px-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider">Task Name</th>
                      <th className="py-3 px-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider w-40">Assignee</th>
                      <th className="py-3 px-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider w-24">Priority</th>
                      <th className="py-3 px-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider w-28">Due Date</th>
                      <th className="py-3 px-4 text-left text-[10px] font-bold text-gray-500 uppercase tracking-wider w-28">Stage</th>
                      <th className="py-3 px-4 text-right text-[10px] font-bold text-gray-500 uppercase tracking-wider w-12"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    <AnimatePresence>
                      {filteredTasks.map(task => {
                        // Apply mapped staff details
                        const assignee = getAssigneeDetails(task);
                        const assigneePhoto = assignee?.photo ? getAvatarUrl(assignee.photo) : null;

                        return (
                          <motion.tr 
                            key={task.id}
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="hover:bg-gray-50 transition-colors group"
                          >
                            <td className="py-3 px-4">
                              <button
                                onClick={() => {
                                  if (isClosedTask(task)) return toast.info(`This task was ${task.status}. An admin can reassign it.`);
                                  if (isServiceTask(task) && !task.related_service_entry_id && task.status !== 'completed') {
                                    return toast.info("Saving the service entry completes this task. Use Start entry.");
                                  }
                                  updateTaskStatus(task.id, task.status === 'completed' ? 'pending' : 'completed');
                                }}
                                className={`w-5 h-5 rounded flex items-center justify-center transition-colors ${
                                  task.status === 'completed'
                                    ? 'bg-emerald-500 border-emerald-500 text-white'
                                    : 'border-2 border-gray-300 text-transparent hover:border-emerald-500'
                                }`}
                              >
                                <FiCheck size={12} strokeWidth={3} />
                              </button>
                            </td>
                            <td className="py-3 px-4 min-w-[200px]">
                              <div className="flex items-center gap-2">
                                <p className={`text-sm font-semibold text-gray-900 ${task.status === 'completed' ? 'line-through text-gray-400' : ''}`}>
                                  {task.title}
                                </p>
                                {task.template_id && (
                                  <span className="text-[9px] bg-blue-50 text-blue-700 border border-blue-100 px-1.5 py-0.5 rounded flex items-center gap-1 uppercase font-bold tracking-wider">
                                    <FiRepeat size={8} /> Recurring
                                  </span>
                                )}
                                <ServiceTaskBadge task={task} />
                              </div>
                              <ServiceTaskSummary task={task} />
                              {task.description && (
                                <p className="text-xs text-gray-500 truncate max-w-md mt-0.5">
                                  {task.description}
                                </p>
                              )}
                              {task.related_service_entry_id && (
                                <div className="mt-1">
                                  <ServiceLinkChip item={task} />
                                </div>
                              )}
                              <TaskCloseNote task={task} />
                              <div className="mt-1.5">
                                <TaskActionButtons task={task} currentUser={currentUser} staffList={staffList} onChanged={onTaskChanged} compact />
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2 text-xs text-gray-600 font-medium">
                                <div className="w-6 h-6 rounded-full bg-indigo-50 text-indigo-700 flex items-center justify-center text-[10px] font-bold border border-indigo-100 overflow-hidden shrink-0 shadow-sm">
                                  {assigneePhoto ? (
                                    <img src={assigneePhoto} alt="Assignee" className="w-full h-full object-cover" />
                                  ) : (
                                    assignee?.name?.charAt(0) || 'U'
                                  )}
                                </div>
                                <span className="truncate max-w-[120px]"><StaffName id={task.assigned_to} name={assignee?.name} fallback="Unassigned" context={taskContext(task)} /></span>
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <span className={`inline-flex items-center text-[9px] px-1.5 py-0.5 rounded uppercase tracking-wider font-bold border ${getPriorityStyles(task.priority)}`}>
                                {task.priority || 'Medium'}
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              {task.due_date ? (
                                <span className="text-xs text-gray-600 font-medium flex items-center gap-1.5">
                                  <FiCalendar className="text-gray-400" />
                                  {new Date(task.due_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                </span>
                              ) : (
                                <span className="text-xs text-gray-400">-</span>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <span className={`px-2 py-1 rounded text-[9px] font-bold uppercase tracking-wider ${getStatusStyles(task.status || 'pending')}`}>
                                {(task.status || 'pending').replace('_', ' ')}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <button onClick={() => deleteTask(task.id)} className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors opacity-0 group-hover:opacity-100">
                                <FiTrash2 size={14} />
                              </button>
                            </td>
                          </motion.tr>
                        );
                      })}
                    </AnimatePresence>
                  </tbody>
                </table>
                {filteredTasks.length === 0 && (
                  <div className="text-center py-10">
                    <FiList className="h-8 w-8 text-gray-300 mx-auto mb-2" />
                    <p className="text-sm font-medium text-gray-500">No tasks match your filter.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderCalendarView = () => {
    return (
      <div className="h-full overflow-y-auto p-6 bg-gray-50">
        {calendarLoading ? (<div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-12 w-12 border-b-2 border-navy-700"></div></div>) : calendarError ? (<div className="flex flex-col items-center justify-center h-64 text-red-500"><FiAlertCircle size={48} className="mb-4" /><p className="text-lg">Error loading calendar</p><p className="text-sm">{calendarError}</p><button onClick={fetchCalendarData} className="mt-4 px-4 py-2 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition flex items-center gap-2"><FiRefreshCw size={16} />Retry</button></div>) : (<CalendarView calendarData={calendarData} leavesData={leavesData} onAddEvent={openAddEventModal} onEditEvent={openEditEventModal} onDeleteEvent={handleDeleteEvent} onUpdateEvent={handleUpdateEvent} userRole={currentUser.role} centresMap={centresMap} />)}
      </div>
    );
  };

  const renderPlaceholderView = (title) => (
    <div className="flex flex-col items-center justify-center p-6 text-center h-full">
      <div className="bg-gray-200 border-2 border-dashed rounded-xl w-16 h-16 flex items-center justify-center mb-6">
        {activeView === "chats" && <FiMessageSquare size={24} className="text-gray-500" />}
        {activeView === "activity" && <FiActivity size={24} className="text-gray-500" />}
        {activeView === "calendar" && <FiCalendar size={24} className="text-gray-500" />}
        {activeView === "files" && <FiGrid size={24} className="text-gray-500" />}
        {activeView === "tasks" && <FiCheckSquare size={24} className="text-gray-500" />}
        {activeView === "schedules" && <FiClock size={24} className="text-gray-500" />}
      </div>
      <h3 className="text-xl font-bold text-gray-800 mb-2">{title} View</h3>
      <p className="text-gray-500 max-w-md">{title} content will be displayed here. This is a placeholder view.</p>
    </div>
  );

  // ============== MAIN RETURN ==============

  return (
    <div
      ref={messengerRootRef}
      style={{ height: messengerHeight ? `${messengerHeight}px` : "100dvh" }}
      className="no-focus-slide relative flex flex-col md:flex-row w-full overflow-hidden bg-slate-50 max-md:-m-3 max-md:w-[calc(100%+1.5rem)]"
    >
      <AnimatePresence mode="wait">
        {isNewChatModalOpen && (<NewChatModal key="new-chat-modal" isOpen={isNewChatModalOpen} onClose={() => setIsNewChatModalOpen(false)} onCreate={handleCreateConversation} staffList={staffList} centresMap={centresMap} />)}
      </AnimatePresence>

      <TagPickerModal
        open={isTagPickerOpen && !!activeConversation}
        onClose={() => setIsTagPickerOpen(false)}
        itemLabel={activeConversation ? getConversationDisplayName(activeConversation, currentUser.id) : ""}
        tags={chatTags.tags}
        memberOf={new Set(activeConversationTags.map((l) => String(l.id)))}
        onToggle={(tag, tagged) => chatTags.toggleItem(tag.id, activeConversation.id, tagged)}
        onCreate={async (name, color) => {
          const tag = await chatTags.create(name, color);
          if (tag && activeConversation) await chatTags.toggleItem(tag.id, activeConversation.id, false);
          return !!tag;
        }}
      />
      <TagManagerModal
        open={isTagManagerOpen}
        onClose={() => setIsTagManagerOpen(false)}
        tags={chatTags.tags}
        countOf={(l) => (l.conversation_ids?.length || 0) + (l.note_ids?.length || 0)}
        onCreate={chatTags.create}
        onUpdate={chatTags.update}
        onDelete={chatTags.remove}
        onReorder={chatTags.reorder}
      />
      <AddMembersModal
        open={isAddMembersOpen && !!activeConversation}
        onClose={() => setIsAddMembersOpen(false)}
        conversationName={activeConversation ? getConversationDisplayName(activeConversation, currentUser.id) : ""}
        staffList={staffList}
        memberIds={(activeConversation?.participants || []).map((p) => p.staff_id)}
        onAdd={handleAddMembers}
      />

      {renderRegularTaskModal()}
      {renderTemplateModal()}
      {renderEventModal()}
      {renderQuickNoteModal()}

      {apiError && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl bg-rose-600 text-white text-sm px-4 py-2 shadow-lg">
          {apiError}
          <button onClick={() => setApiError(null)} className="text-xs font-medium underline">Dismiss</button>
        </div>
      )}

      {/* Left rail (desktop) + bottom tab bar (mobile, hidden while a chat is open) */}
      <MessengerNav
        activeView={activeView}
        onChange={setActiveView}
        unreadTotal={unreadTotal}
        hideMobileBar={showChatOnMobile}
        hideDesktopRail={showFoldersColumn}
      />

      <main className="flex-1 min-h-0 min-w-0 flex">
        {/* Folders column (design A): chat folders on top, the other views at the bottom.
            Phones get the folders as a dropdown in the list header and the bottom bar. */}
        {showFoldersColumn && (
          <aside style={{ width: foldersWidth }} className="flex shrink-0 flex-col min-h-0 border-r border-slate-200 bg-white">
            <ChatFolders
              folder={chatFolder}
              onChange={(id) => { setChatFolder(id); setActiveView("chats"); }}
              conversations={conversations}
              tags={chatTags.tags}
              onManageTags={() => setIsTagManagerOpen(true)}
              onNewChat={() => setIsNewChatModalOpen(true)}
              activeView={activeView}
              onViewChange={setActiveView}
              tasksBadge={tasksBadge}
            />
          </aside>
        )}
        {activeView === "chats" ? (
          <>

            {/* Conversation list: full screen on mobile until a chat is opened */}
            <aside
              style={showFoldersColumn ? { width: listWidth } : undefined}
              className={`${showChatOnMobile ? "hidden" : "flex"} md:flex w-full md:w-72 lg:w-[300px] shrink-0 flex-col min-h-0 border-r border-slate-200 bg-white`}
            >
              <ConversationList
                conversations={conversations}
                activeConversationId={activeConversation?.id}
                currentUser={currentUser}
                onlineUsers={onlineUsers}
                typingUsers={typingUsers}
                onSelect={setActiveConversation}
                onNewChat={() => setIsNewChatModalOpen(true)}
                folder={chatFolder}
                onFolderChange={setChatFolder}
                tags={chatTags.tags}
                tagsByConversation={chatTags.tagsByItem}
                foldersInColumn={showFoldersColumn}
                onManageTags={() => setIsTagManagerOpen(true)}
              />
            </aside>

            {/* Chat window */}
            <section className={`${showChatOnMobile ? "flex" : "hidden"} md:flex flex-1 min-w-0 min-h-0 flex-col`}>
              <Chat
                activeConversation={activeConversation}
                messages={messages}
                currentUser={currentUser}
                loadingChat={loadingChat}
                typingUsers={typingUsers}
                onSendMessage={handleSendMessage}
                onDeleteMessage={handleDeleteMessage}
                onOpenTaskModal={openTaskModal}
                onOpenNewChatModal={() => setIsNewChatModalOpen(true)}
                onBack={() => setActiveConversation(null)}
                onlineUsers={onlineUsers}
                serviceEntryId={activeConversation?.context_type === 'service_entry' ? activeConversation.context_id : null}
                serviceInfo={{ tasks: tasks }}
                allTasks={tasks}
                onTaskStatusUpdate={handleServiceTaskStatusUpdate}
                onNormalTaskStatusUpdate={handleNormalTaskStatusUpdate}
                onDeleteConversation={handleDeleteConversation}
                onOpenDetails={handleOpenDetails}
                isDetailsOpen={detailsAsColumn ? isContactPanelOpen : isDetailsDrawerOpen}
                initialDraft={pendingDraft}
                onDraftConsumed={() => setPendingDraft(null)}
                onAddPeople={canEditActiveMembers ? () => setIsAddMembersOpen(true) : null}
                onAddTag={() => setIsTagPickerOpen(true)}
                activeTags={activeConversationTags}
                onLeaveGroup={canLeaveActive ? handleLeaveGroup : null}
                assignedName={(() => {
                  const s = activeConversation?.assigned_staff_id
                    ? detailsStaffList.find((x) => String(x.id) === String(activeConversation.assigned_staff_id))
                    : null;
                  return s ? String(s.name).replace(/ \(Me\)$/, "") : null;
                })()}
                isPinned={!!activeConversation?.pinned_at}
                onTogglePin={() => activeConversation && handleTogglePin(activeConversation)}
                isDone={activeConversation?.status === 'archived'}
                onSelectTask={handleSelectTask}
                selectedTaskId={selectedTask?.id || null}
                onToggleDone={canToggleDone(activeConversation) ? () => handleToggleDone(activeConversation) : null}
              />
            </section>

            {/* Details column, when Messenger is wide enough for it */}
            {detailsAsColumn && activeConversation && isContactPanelOpen && (
              <aside className="flex w-[320px] shrink-0 flex-col min-h-0 border-l border-slate-200 bg-white">
                {renderDetails(() => setIsContactPanelOpen(false))}
              </aside>
            )}
          </>
        ) : (
          <div className="flex-1 min-w-0 min-h-0 overflow-y-auto">
            {activeView === "activity" ? (
              <ActivityPanel token={token} userRole={currentUser.role} onOpenTasks={() => setActiveView("tasks")} />
            ) : activeView === "calendar" ? (
              renderCalendarView()
            ) : activeView === "files" ? (
              <FilesView user={currentUser} />
            ) : activeView === "tasks" ? (
              renderTasksView()
            ) : activeView === "schedules" ? (
              <SchedulesView currentUser={currentUser} centresMap={centresMap} />
            ) : (
              renderPlaceholderView("Chat")
            )}
          </div>
        )}
      </main>

      {/* Details when there's no room for the column: slides in over the chat area (inside
          Messenger, not over the whole page); full screen on phones */}
      <AnimatePresence>
        {!detailsAsColumn && activeView === "chats" && activeConversation && isDetailsDrawerOpen && (
          <motion.div
            key="details-drawer"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className={`${isPhoneLayout ? "fixed" : "absolute"} inset-y-0 right-0 z-40 w-full sm:w-[340px] bg-white shadow-2xl border-l border-slate-200`}
          >
            {renderDetails(() => setIsDetailsDrawerOpen(false))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default MessengerPage;

const styles = `
  :root { --navy-700: #1e3a8a; --navy-800: #172554; }
  .bg-navy-700 { background-color: var(--navy-700); }
  .bg-navy-800 { background-color: var(--navy-800); }
  .text-navy-700 { color: var(--navy-700); }
  .hover\\:bg-navy-800:hover { background-color: var(--navy-800); }
  .hover\\:text-navy-700:hover { color: var(--navy-700); }
  .border-navy-700 { border-color: var(--navy-700); }
  .custom-scrollbar::-webkit-scrollbar { width: 6px; }
  .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
  .custom-scrollbar::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.15); border-radius: 10px; }
  .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(0,0,0,0.3); }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
  .animate-pulse { animation: pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite; }
  .fixed { -webkit-transform: translateZ(0); -moz-transform: translateZ(0); -ms-transform: translateZ(0); -o-transform: translateZ(0); transform: translateZ(0); backface-visibility: hidden; perspective: 1000px; }
  .lg\\:flex.absolute { pointer-events: auto; z-index: 30; }
`;

export const MessengerStyle = () => <style>{styles}</style>;