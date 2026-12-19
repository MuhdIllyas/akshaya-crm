import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate, Link, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { 
  FiUser, FiPhone, FiCreditCard, FiDollarSign, FiCheck, FiX, FiCheckCircle, 
  FiChevronDown, FiPlus, FiTrash2, FiCalendar, FiClock, FiEye, FiLink, 
  FiFileText, FiEdit3, FiRotateCcw, FiAlertCircle, FiClock as FiHistory,
  FiTrendingDown, FiMessageCircle, FiCornerDownLeft, FiPaperclip, FiPackage,
  FiLock, FiMapPin, FiAtSign, FiGlobe, FiBell, FiList, FiUserCheck, FiTarget,
  FiMail, FiFlag, FiActivity, FiZap, FiPrinter
} from 'react-icons/fi';
import { toast } from 'react-toastify';
import 'react-toastify/dist/ReactToastify.css';
import { MentionsInput, Mention } from 'react-mentions';
import { 
  getCategories, 
  getWallets, 
  getServiceEntries, 
  createServiceEntry, 
  getTokenById, 
  updateServiceEntry, 
  getStaff,
  updateTrackingEntry,
  updateTrackingStatus,
  getTrackingEntries
} from '/src/services/serviceService';
import { createNote } from '/src/services/noteService';
import api from '@/services/serviceService';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import NotesPanel from '/src/components/notes/NotesPanel';
import ApplicationNumberField from '/src/components/tracking/ApplicationNumberField';
import NumberWarning from '/src/components/tracking/NumberWarning';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import axios from 'axios';
import AutomationBuilder from '@/components/automations/AutomationBuilder';
import ScheduledActionsPanel from '@/components/automations/ScheduledActionsPanel';
import { validateDraft, toApiAction } from '@/utils/automations/automationUtils';
import { getPresets , createAutomations } from '@/services/automationService';
import { todayIST, ymdIST } from "@/utils/dates";
import { effectiveRule, isAuto, ruleHasExpiry, computeExpiry, describeRule, suggestedExpiry } from "@/utils/expiryRules";
import { printServiceChecklist, collectRequiredDocuments } from '@/utils/pdf/requiredDocumentsPdf';
import ServiceFilesPopover from '@/components/files/ServiceFilesPopover';
import StaffName from '@/components/staff/StaffName';
import { linkToEntries, isUpiWallet } from '@/components/upi/upiApi';
import CustomerPhone from "@/components/contact/CustomerPhone";
import { resolveStatusList, stageStyle } from "@/utils/statusLists";
import { resolveFields as resolveTrackingFields, missingFields as missingTrackingFields, APPLICATION_NUMBER } from "@/utils/trackingFields";
import TrackingFieldsInputs from "@/components/tracking/TrackingFieldsInputs";
import BillFields from "@/components/bills/BillFields";
import { billPayload, billProblem, dateLabel, followsBill, isBillService, serviceForType } from "@/utils/bills";

// UPI payments picker: loaded only when a payment uses a wallet with UPI check on
const UpiPaymentPicker = React.lazy(() => import('@/components/upi/UpiPaymentPicker'));

// 🔥 FIX: Automatically fetch the logged-in staff ID for the default assignee
const createEmptyService = () => {
  const currentStaffId = typeof window !== 'undefined' ? localStorage.getItem('id') : '';
  
  return {
    id: crypto.randomUUID(), 
    category: '', subcategory: '', serviceCharge: '', 
    departmentCharge: '', totalCharge: '', serviceWalletId: null, requiresWallet: false, 
    hasExpiry: false, expiryDate: '', initialNote: '', initialNoteMentions: [], 
    initialNoteVisibility: 'centre', createTask: false, taskTitle: '', taskAssignee: '', taskDueDate: null,
    showNoteArea: false,
    activeTab: 'service',        

    // --- TRACKING FIELDS ---
    applicationNumber: '',
    estimatedDelivery: '',
    averageTime: '',
    priority: 'medium',
    assignedTo: currentStaffId || '', // <-- DEFAULT TO LOGGED-IN STAFF
    currentStep: 'Submitted',
    trackingStatus: 'pending',
    trackingStatusKey: '', // a status from the service's list; '' = the list's first status
    trackingValues: {},    // the service's tracking details (date of birth, file number…)
    aadhaar: '',
    email: '',
    customerRemarks: '',

    // --- BILLS & RENEWALS --- (see utils/bills.js)
    bill: null,
    wantedBill: null,

    // --- SCHEDULED REMINDERS ---
    automations: []
  };
};

// 🔥 SAFETY LAYER: Get only latest non-reversal transactions per correction group
const getLatestTransactions = (transactions) => {
  if (!Array.isArray(transactions)) return [];
  
  const map = new Map();
  
  transactions.forEach((tx, index) => {
    if (tx.is_reversal) return;
    const txId = tx.transaction_id || tx.id || `fallback-${index}`;
    const groupId = tx.correction_group_id || `direct-${txId}`;
    const existing = map.get(groupId);
    if (!existing || new Date(tx.created_at) > new Date(existing.created_at)) {
      map.set(groupId, tx);
    }
  });
  
  return Array.from(map.values());
};


// ========== ADMIN: STAFF / WALLET MONEY FILTER (today's entries) ==========
// Built only from the entries already on the page, so the numbers always match the table.
// Collected = received payments (corrected/reversed ones are already removed by the server).
// Dept fee  = the live department-fee transaction and the wallet it was debited from.
const inrFmt = (n) => (Number(n) < 0 ? '−₹' : '₹') + Math.abs(Number(n || 0)).toLocaleString('en-IN', { maximumFractionDigits: 2 });

const entryMoney = (entry) => {
  const received = getLatestTransactions(entry.payments || [])
    .filter((p) => p.status === 'received' && Number(p.amount) > 0)
    .map((p) => ({ wallet: p.walletName || `Wallet #${p.wallet}`, amount: Number(p.amount) }));
  const d = entry.departmentChargeTransaction;
  const dept = d && d.id && Number(d.amount) > 0
    ? { wallet: d.wallet_name || `Wallet #${d.wallet_id}`, amount: Number(d.amount) }
    : null;
  return { received, dept };
};

const entryTouchesWallet = (entry, wallet) => {
  const m = entryMoney(entry);
  return m.received.some((r) => r.wallet === wallet) || (m.dept && m.dept.wallet === wallet);
};

const AdminMoneyFilter = ({ entries, filtered, selStaff, setSelStaff, selWallet, setSelWallet }) => {
  // staff and wallets that appear in today's entries
  const staffOptions = useMemo(() => {
    const m = new Map();
    entries.forEach((e) => {
      const k = String(e.staffId);
      if (!m.has(k)) m.set(k, { id: k, name: e.staffName || 'Unknown', count: 0 });
      m.get(k).count += 1;
    });
    return [...m.values()].sort((a, b) => b.count - a.count);
  }, [entries]);

  const walletOptions = useMemo(() => {
    const set = new Set();
    entries.forEach((e) => {
      const m = entryMoney(e);
      m.received.forEach((r) => set.add(r.wallet));
      if (m.dept) set.add(m.dept.wallet);
    });
    return [...set].sort();
  }, [entries]);

  const active = selStaff.length > 0 || Boolean(selWallet);

  const totals = useMemo(() => {
    const t = { sc: 0, dc: 0, collected: 0, due: 0, deptNoWallet: 0, rows: [] };
    const byKey = new Map();
    const bump = (key, field, amount) => {
      if (!byKey.has(key)) byKey.set(key, { name: key, in: 0, out: 0 });
      byKey.get(key)[field] += amount;
    };
    filtered.forEach((e) => {
      const m = entryMoney(e);
      t.sc += Number(e.serviceCharge || 0);
      t.dc += Number(e.departmentCharge || 0);
      t.due += Math.max(Number(e.balanceAmount || 0), 0);
      if (!m.dept && Number(e.departmentCharge || 0) > 0) t.deptNoWallet += Number(e.departmentCharge);
      if (selWallet) {
        // one wallet: who put money in / took money out of it
        const who = e.staffName || 'Unknown';
        m.received.forEach((r) => { if (r.wallet === selWallet) { bump(who, 'in', r.amount); t.collected += r.amount; } });
        if (m.dept && m.dept.wallet === selWallet) bump(who, 'out', m.dept.amount);
      } else {
        // staff picked: which wallets their money went into / came out of
        m.received.forEach((r) => { bump(r.wallet, 'in', r.amount); t.collected += r.amount; });
        if (m.dept) bump(m.dept.wallet, 'out', m.dept.amount);
      }
    });
    t.rows = [...byKey.values()].sort((a, b) => (b.in + b.out) - (a.in + a.out));
    return t;
  }, [filtered, selWallet]);

  const toggleStaff = (id) =>
    setSelStaff((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const totalIn = totals.rows.reduce((a, r) => a + r.in, 0);
  const totalOut = totals.rows.reduce((a, r) => a + r.out, 0);
  const staffLabel = selStaff.length
    ? staffOptions.filter((s) => selStaff.includes(s.id)).map((s) => s.name).join(', ')
    : 'All staff';

  return (
    <div className="mb-5">
      {/* filter bar */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider w-14">Staff</span>
          {staffOptions.map((s) => {
            const on = selStaff.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => toggleStaff(s.id)}
                className={`px-2.5 py-1 rounded-full border text-xs font-medium transition-colors ${
                  on ? 'bg-navy-700 border-navy-700 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {on && <FiCheck className="inline h-3 w-3 mr-1 -mt-0.5" />}
                {s.name} <span className={on ? 'text-white/70' : 'text-slate-400'}>({s.count})</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider w-14">Wallet</span>
          <select
            value={selWallet}
            onChange={(e) => setSelWallet(e.target.value)}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm bg-white"
          >
            <option value="">All wallets</option>
            {walletOptions.map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
          {active && (
            <button
              type="button"
              onClick={() => { setSelStaff([]); setSelWallet(''); }}
              className="inline-flex items-center gap-1 text-xs font-medium text-navy-700 hover:text-navy-800 ml-1"
            >
              <FiX className="h-3 w-3" /> Clear filters
            </button>
          )}
        </div>
      </div>

      {/* summary, only when a filter is picked */}
      {active && (
        <div className="mt-3">
          <div className="text-xs text-slate-500 mb-2">
            <span className="font-semibold text-slate-700">{staffLabel}</span>
            {selWallet && <> · wallet <span className="font-semibold text-slate-700">{selWallet}</span></>}
            {' '}· {filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
            <div className="rounded-xl border p-3 bg-navy-500/5 border-navy-500/15 text-navy-800">
              <div className="text-xs">Service charge</div>
              <div className="text-lg font-bold">{inrFmt(totals.sc)}</div>
            </div>
            <div className="rounded-xl border p-3 bg-slate-50 border-slate-200 text-slate-800">
              <div className="text-xs">Dept fees</div>
              <div className="text-lg font-bold">{inrFmt(totals.dc)}</div>
            </div>
            <div className="rounded-xl border p-3 bg-emerald-50 border-emerald-100 text-emerald-700">
              <div className="text-xs">{selWallet ? `Collected into ${selWallet}` : 'Collected'}</div>
              <div className="text-lg font-bold">{inrFmt(totals.collected)}</div>
            </div>
            <div className="rounded-xl border p-3 bg-amber-50 border-amber-100 text-amber-700">
              <div className="text-xs">Balance due</div>
              <div className="text-lg font-bold">{inrFmt(totals.due)}</div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">
                    {selWallet ? `Staff (${selWallet})` : 'Wallet'}
                  </th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">In</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Out</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-slate-500 uppercase tracking-wider">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {totals.rows.length === 0 ? (
                  <tr><td colSpan={4} className="px-3 py-3 text-slate-400">No money movement</td></tr>
                ) : totals.rows.map((r) => (
                  <tr key={r.name}>
                    <td className="px-3 py-1.5 text-slate-700">{r.name}</td>
                    <td className="px-3 py-1.5 text-right font-semibold text-emerald-700">{r.in ? inrFmt(r.in) : '—'}</td>
                    <td className="px-3 py-1.5 text-right font-semibold text-rose-600">{r.out ? inrFmt(r.out) : '—'}</td>
                    <td className="px-3 py-1.5 text-right font-semibold text-slate-800">{inrFmt(r.in - r.out)}</td>
                  </tr>
                ))}
                {totals.rows.length > 1 && (
                  <tr className="bg-slate-50 font-bold">
                    <td className="px-3 py-1.5">Total</td>
                    <td className="px-3 py-1.5 text-right text-emerald-700">{inrFmt(totalIn)}</td>
                    <td className="px-3 py-1.5 text-right text-rose-600">{inrFmt(totalOut)}</td>
                    <td className="px-3 py-1.5 text-right">{inrFmt(totalIn - totalOut)}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500 mt-1.5">
            In = customer payments received into the wallet · Out = department fees paid from it
          </p>
          {totals.deptNoWallet > 0 && (
            <p className="text-xs text-amber-700 mt-1">
              {inrFmt(totals.deptNoWallet)} of department fees in these entries was not debited from any wallet.
            </p>
          )}
        </div>
      )}
    </div>
  );
};

const getBase64ImageFromUrl = (imageUrl) => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous'; 
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const dataURL = canvas.toDataURL('image/png');
      resolve(dataURL);
    };
    img.onerror = error => reject(error);
    img.src = imageUrl;
  });
};

// Tracking status options (label ↔ API value) + dot colors for visual feedback
const TRACKING_STATUS_OPTIONS = [
  { value: 'pending',     label: 'Pending',     dot: 'bg-amber-500' },
  { value: 'in_progress', label: 'In Progress', dot: 'bg-blue-500' },
  { value: 'completed',   label: 'Completed',   dot: 'bg-emerald-500' },
  { value: 'rejected',    label: 'Delayed',     dot: 'bg-rose-500' },
  { value: 'resubmit',    label: 'Resubmit',    dot: 'bg-orange-500' },
  { value: 'paid',        label: 'Paid',        dot: 'bg-green-600' },
];

const getTrackingStatusStyle = (value) => {
  switch (value) {
    case 'in_progress': return 'border-blue-200 bg-blue-50 text-blue-700';
    case 'completed':   return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'rejected':    return 'border-rose-200 bg-rose-50 text-rose-700';
    case 'resubmit':    return 'border-orange-200 bg-orange-50 text-orange-700';
    case 'paid':        return 'border-green-200 bg-green-50 text-green-700';
    default:            return 'border-amber-200 bg-amber-50 text-amber-700';
  }
};

// One money line (department / service / payment) inside a phone entry card
const MobileMoneyLine = ({ label, amount, note, textClass, edited, onHistory, onCorrect, disabled }) => (
  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
    <div className="min-w-0 flex flex-wrap items-center gap-1.5">
      <span className={`text-sm font-medium ${textClass}`}>
        {label} <span className="whitespace-nowrap">{amount}</span>{note && <span className="text-xs font-normal text-slate-500"> {note}</span>}
      </span>
      {edited && (
        <span className="px-1.5 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-700 inline-flex items-center gap-0.5">
          <FiRotateCcw className="h-3 w-3" />
          Edited
        </span>
      )}
    </div>
    <div className="flex items-center gap-1.5 flex-shrink-0">
      <button type="button" onClick={onHistory} className="px-2.5 py-2 min-h-[40px] rounded-lg bg-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-300">
        History
      </button>
      {onCorrect && (
        <button type="button" onClick={onCorrect} disabled={disabled} className="px-2.5 py-2 min-h-[40px] rounded-lg bg-amber-100 text-amber-700 text-xs font-medium hover:bg-amber-200 disabled:opacity-50">
          Correct
        </button>
      )}
    </div>
  </div>
);

const ServiceEntry = () => {
  const { tokenId, customerServiceId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  
  // ========== STATE FOR TRANSACTION CORRECTION (UNIFIED) ==========
  const [correctionModal, setCorrectionModal] = useState({
    isOpen: false, transaction: null, loading: false,
    newAmount: '', newWalletId: '', reason: '', transactionType: ''
  });
  
  const [historyModal, setHistoryModal] = useState({
    isOpen: false, transactionId: null, history: [], loading: false, transactionType: ''
  });

  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false, title: '', message: '', onConfirm: null
  });
  
  const [correctionStatus, setCorrectionStatus] = useState({});
  
  const [formData, setFormData] = useState({
    tokenId: tokenId || '',
    customerName: '',
    phone: '',
    status: 'pending',
    payments: [],
    services: [createEmptyService()]
  });

  const [wallets, setWallets] = useState({ offline: [], online: [] });
  const [categories, setCategories] = useState([]);
  const [filteredSubcategories, setFilteredSubcategories] = useState([]);
  const [selectedSubcategory, setSelectedSubcategory] = useState(null);
  const [selectedCategoryDocuments, setSelectedCategoryDocuments] = useState([]);
  const [selectedSubcategoryDocuments, setSelectedSubcategoryDocuments] = useState([]);
  const [selectedWebsite, setSelectedWebsite] = useState(null);
  const [totalCharge, setTotalCharge] = useState(0);
  const [grandTotal, setGrandTotal] = useState(0);
  const [paidAmount, setPaidAmount] = useState(0);
  const [pendingAmount, setPendingAmount] = useState(0);
  const [balanceAmount, setBalanceAmount] = useState(0);
  const [daysRemaining, setDaysRemaining] = useState(null);
  const [serviceEntries, setServiceEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [editingEntryId, setEditingEntryId] = useState(null);
  const isEditMode = Boolean(editingEntryId);
  const [staffList, setStaffList] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false); // a ref, so a fast double click can't slip past a stale closure
  // Lead being converted (opened from the Leads page with "Create service entry")
  const [fromLead, setFromLead] = useState(null);
  const [fromTask, setFromTask] = useState(null); // service task assigned by an admin

  // This centre's wallets, split the way the payment rows use them.
  const splitWallets = (list, centreId) => ({
    offline: list.filter(w => w.wallet_type === 'cash' && w.centre_id === centreId),
    online: list.filter(w => ['digital', 'bank', 'card'].includes(w.wallet_type) && w.status === 'online' && w.centre_id === centreId),
  });

  // Refresh today's table and the wallet balances shown in the payment
  // dropdowns (a saved entry moves money) without blocking the user. Only the
  // displayed balances change; chosen wallets and amounts are left alone.
  const refreshEntries = async () => {
    try {
      const res = await getServiceEntries(true, null, 500);
      setServiceEntries(res.data || []);
    } catch (err) {
      console.warn('ServiceEntry.jsx: could not refresh today\'s entries', err.response?.data || err.message);
    }
    try {
      const centreId = parseInt(localStorage.getItem('centre_id'));
      const walletsRes = await getWallets();
      if (Array.isArray(walletsRes.data) && !isNaN(centreId)) setWallets(splitWallets(walletsRes.data, centreId));
    } catch (err) {
      console.warn('ServiceEntry.jsx: could not refresh wallet balances', err.response?.data || err.message);
    }
  };

  const [automationPresets, setAutomationPresets] = useState([]);
  const [showAutomationErrors, setShowAutomationErrors] = useState(false);

  useEffect(() => {
    getPresets().then(setAutomationPresets).catch(err => console.error('Failed to load automation presets', err));
  }, []);

  const [centreDetails, setCentreDetails] = useState({
    name: 'Akshaya e Centre',
    address: '', district: '', state: '', pincode: '', phone: '', logo: '/logo-light.png'
  });

  // --- MENTIONS LOGIC FOR INITIAL NOTE ---
  useEffect(() => {
    const loadStaffForMentions = async () => {
      try {
        const centreId = localStorage.getItem('centre_id');
        if (!centreId) return;
        const response = await getStaff(centreId);
        
        const formattedStaff = response.data.map(staff => ({
          id: staff.id,
          display: staff.name,
          role: staff.role,
          status: staff.status
        }));
        setStaffList(formattedStaff);
      } catch (error) {
        console.error('Failed to load staff for mentions', error);
      }
    };
    loadStaffForMentions();
  }, []);

  const fetchStaffSuggestions = (query, callback) => {
    if (query.length === 0) return callback(staffList);
    const filtered = staffList.filter(s => 
      s.display.toLowerCase().includes(query.toLowerCase())
    );
    callback(filtered);
  };

  const handleInitialNoteMentionChange = (event, newValue, newPlainTextValue, mentionsArray) => {
    const mentionedIds = mentionsArray.map(m => parseInt(m.id));
    setFormData(prev => ({
      ...prev,
      initialNote: newValue,
      initialNoteMentions: mentionedIds
    }));
  };
  // ----------------------------------------
  
  // ========== INVOICE GENERATOR STATE ==========
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [invoiceData, setInvoiceData] = useState({
    customerName: '', phone: '', items: [{ description: '', amount: '' }], notes: ''
  });

  // ========== DELETE MODAL STATE ==========
  const [deleteDialog, setDeleteDialog] = useState({
    isOpen: false, entryId: null, loading: false,
  });
  
  const userRole = localStorage.getItem('role') || 'staff';
  const userId = localStorage.getItem('id');
  const isAdminUser = userRole === 'admin' || userRole === 'superadmin';
  // A supervisor does their own entries like staff (same limits on this page's list)
  const isStaffRole = userRole === 'staff' || userRole === 'supervisor';

  // Admin, superadmin and supervisor can save an entry for another staff member
  // (evening accounts, when that person isn't here). The entry, its charges and
  // payments, and the application all go to that staff member.
  const canEnterForOthers = ['admin', 'superadmin', 'supervisor'].includes(userRole);
  const [entryForStaffId, setEntryForStaffId] = useState('');   // '' = myself
  const entryForOptions = staffList.filter(s =>
    String(s.id) !== String(userId) &&
    String(s.status || 'active').toLowerCase() === 'active' &&
    String(s.role || '').toLowerCase() !== 'superadmin'
  );
  const entryForName = entryForStaffId ? (staffList.find(s => String(s.id) === String(entryForStaffId))?.display || 'another staff member') : null;

  // Admin-only staff / wallet filter for today's entries (staff always see all of their own)
  const [moneyStaff, setMoneyStaff] = useState([]);   // staff ids as strings, more than one allowed
  const [moneyWallet, setMoneyWallet] = useState(''); // wallet name
  const visibleEntries = useMemo(() => {
    if (!isAdminUser) return serviceEntries;
    return serviceEntries.filter((e) =>
      (moneyStaff.length === 0 || moneyStaff.includes(String(e.staffId))) &&
      (!moneyWallet || entryTouchesWallet(e, moneyWallet)));
  }, [serviceEntries, moneyStaff, moneyWallet, isAdminUser]);

  const handleEditEntry = (entry) => {
    setEditingEntryId(entry.id);

    setFormData({
      tokenId: entry.tokenId || '',
      customerName: entry.customerName || '',
      phone: entry.phone || '',
      status: entry.status || 'pending',
      payments: entry.payments || [],
      services: [{
        id: crypto.randomUUID(),
        category: entry.category ? String(entry.category) : '',
        subcategory: entry.subcategory ? String(entry.subcategory) : '',
        serviceCharge: String(entry.serviceCharge ?? ''),
        departmentCharge: String(entry.departmentCharge ?? ''),
        totalCharge: String(entry.totalCharge ?? ''),
        serviceWalletId: entry.serviceWalletId ? parseInt(entry.serviceWalletId) : null,
        requiresWallet: entry.requiresWallet || false,
        hasExpiry: Boolean(entry.expiryDate),
        expiryDate: entry.expiryDate || '',
        appliedOn: entry.createdAt ? ymdIST(entry.createdAt) : undefined,
        initialNote: '', initialNoteMentions: [], initialNoteVisibility: 'private',
        createTask: false, taskTitle: '', taskAssignee: '', taskDueDate: null,
        showNoteArea: false,
        activeTab: 'service',
        // Preserve tracking fields on edit
        applicationNumber: entry.applicationNumber || '',
        estimatedDelivery: entry.estimatedDelivery || '',
        averageTime: entry.averageTime || '',
        priority: entry.priority || 'medium',
        assignedTo: entry.assignedTo || '',
        currentStep: entry.currentStep || 'Submitted',
        trackingStatus: entry.trackingStatus || entry.tracking_status || 'pending',
        aadhaar: entry.aadhaar || '',
        email: entry.email || '',
        customerRemarks: entry.customerRemarks || entry.notes || ''
      }]
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const paymentStatusOptions = [
    { id: 'received', name: 'Received', color: 'bg-emerald-100 text-emerald-800' },
    { id: 'pending', name: 'Pending', color: 'bg-amber-100 text-amber-800' },
  ];

  const getServiceStatusDisplay = (status) => {
    switch(status) {
      case 'completed': return { name: 'Completed', color: 'bg-emerald-100 text-emerald-800' };
      case 'pending': return { name: 'Pending', color: 'bg-amber-100 text-amber-800' };
      case 'processed': return { name: 'Processed', color: 'bg-blue-100 text-blue-800' };
      case 'cancelled': return { name: 'Cancelled', color: 'bg-rose-100 text-rose-800' };
      default: return { 
        name: status ? status.charAt(0).toUpperCase() + status.slice(1).replace('_', ' ') : 'Unknown', 
        color: 'bg-slate-100 text-slate-800' 
      };
    }
  };

  const isToday = (dateStr) => {
    if (!dateStr) return false;
    const d = new Date(dateStr);
    const t = new Date();
    d.setHours(0,0,0,0);
    t.setHours(0,0,0,0);
    return d.getTime() === t.getTime();
  };

  // ========== UNIFIED TRANSACTION CORRECTION FUNCTIONS ==========
  
  const checkCorrectionStatus = async (transactionId) => {
    try {
      const response = await api.get(`/transactions/${transactionId}/correction-status`);
      setCorrectionStatus(prev => ({
        ...prev,
        [transactionId]: response.data
      }));
      return response.data;
    } catch (err) {
      console.error('Error checking correction status:', err);
      return null;
    }
  };

  const openCorrectionModal = async (transaction, entry, type) => {
    const correctionId = transaction.transaction_id || transaction.id;
    
    console.log("🔍 Opening correction modal for:", {
      providedId: transaction.id,
      transactionId: transaction.transaction_id,
      correctionId,
      type: type,
      amount: transaction.amount,
      is_reversal: transaction.is_reversal,
      wallet_id: transaction.wallet || transaction.wallet_id,
      correction_group_id: transaction.correction_group_id
    });
    
    if (transaction.is_reversal) {
      toast.error('Cannot correct a reversal transaction');
      return;
    }
    
    const status = await checkCorrectionStatus(correctionId);
    
    if (!status) {
      toast.error('Unable to check correction status');
      return;
    }
    
    if (!status.can_correct) {
      toast.error(`Correction limit reached (max ${status.max_corrections_staff} corrections). Please contact admin.`);
      return;
    }
    
    setCorrectionModal({
      isOpen: true,
      transaction: {
        ...transaction,
        id: correctionId,
        serviceEntryId: entry.id,
        originalAmount: transaction.amount,
        wallet_id: transaction.wallet || transaction.wallet_id,
        correction_group_id: transaction.correction_group_id
      },
      loading: false,
      newAmount: transaction.amount,
      newWalletId: transaction.wallet || transaction.wallet_id,
      reason: '',
      transactionType: type
    });
  };

  const submitCorrection = async () => {
    const { transaction, newAmount, newWalletId, reason, transactionType } = correctionModal;
    
    console.log("🚀 Submitting correction for:", {
      id: transaction.id,
      type: transactionType,
      originalAmount: transaction.originalAmount,
      newAmount: newAmount,
      is_reversal: transaction.is_reversal,
      correction_group_id: transaction.correction_group_id,
      wallet_id: transaction.wallet_id
    });
    
    const parsedAmount = parseFloat(newAmount);
    if (isNaN(parsedAmount) || parsedAmount < 0) {
      toast.error('Please enter a valid amount (can be 0 to cancel the charge)');
      return;
    }
    
    const parsedWalletId = parseInt(newWalletId);
    if (!parsedWalletId || isNaN(parsedWalletId)) {
      toast.error('Please select a wallet');
      return;
    }
    
    if (!reason || reason.trim().length < 5) {
      toast.error('Please provide a reason (at least 5 characters)');
      return;
    }

    const payload = {
      reason: reason.trim()
    };
    
    const originalAmount = parseFloat(transaction.originalAmount);
    if (Math.abs(parsedAmount - originalAmount) > 0.001) {
      payload.new_amount = parsedAmount;
    }
    
    const originalWalletId = transaction.wallet_id || transaction.wallet;
    if (parsedWalletId !== parseInt(originalWalletId)) {
      payload.new_wallet_id = parsedWalletId;
    }
    
    if (transaction.correction_group_id) {
      payload.correction_group_id = transaction.correction_group_id;
    }

    const executeCorrectionApi = async () => {
      setCorrectionModal(prev => ({ ...prev, loading: true }));
      try {
        console.log('📤 Correction API Payload:', payload);
        console.log('📤 Correcting Transaction ID:', transaction.id);
        
        await api.put(`/transactions/${transaction.id}/correct`, payload);
        
        toast.success(`${getTransactionTypeLabel(transactionType)} corrected successfully!`);
        
        const entriesRes = await getServiceEntries(true, null, 500);
        setServiceEntries(entriesRes.data);
        
        setCorrectionStatus(prev => {
          const updated = { ...prev };
          delete updated[transaction.id];
          return updated;
        });
        
        setCorrectionModal({ 
          isOpen: false, transaction: null, loading: false, 
          newAmount: '', newWalletId: '', reason: '', transactionType: '' 
        });
      } catch (err) {
        console.error('❌ Correction error:', err);
        console.error('❌ Error response:', err.response?.data);
        console.error('❌ Transaction ID used:', transaction.id);
        toast.error(err.response?.data?.error || 'Failed to correct transaction');
      } finally {
        setCorrectionModal(prev => ({ ...prev, loading: false }));
      }
    };

    const allWallets = [...wallets.offline, ...wallets.online];
    const targetWallet = allWallets.find(w => w.id === parsedWalletId);
    
    if (targetWallet && targetWallet.is_shared === false && targetWallet.assigned_staff_id !== null) {
      setConfirmDialog({
        isOpen: true,
        title: 'Correction Verification',
        message: `You are processing this correction using a personal wallet (${targetWallet.name}). Do you want to proceed?`,
        onConfirm: () => {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
          executeCorrectionApi();
        }
      });
      return;
    }

    executeCorrectionApi();
  };

  const viewTransactionHistory = async (transactionId, type) => {
    console.log("📜 Fetching transaction history for ID:", transactionId);
    
    setHistoryModal({ 
      isOpen: true, transactionId, history: [], loading: true, transactionType: type 
    });
    
    try {
      const response = await api.get(`/transactions/${transactionId}/history`);
      console.log('Transaction history response:', response.data);
      
      let historyData = [];
      if (Array.isArray(response.data)) {
        historyData = response.data;
      } else if (response.data && typeof response.data === 'object') {
        historyData = [response.data];
      }
      
      setHistoryModal(prev => ({ ...prev, history: historyData, loading: false }));
    } catch (err) {
      console.error('Error fetching transaction history:', err);
      toast.error('Failed to load transaction history');
      setHistoryModal(prev => ({ ...prev, history: [], loading: false }));
    }
  };

  const canCorrectTransaction = (transaction, entry, type) => {
    if (transaction.is_reversal) return false;
    if (isStaffRole) return isToday(entry.created_at);
    return userRole === 'admin' || userRole === 'superadmin';
  };

  const getTransactionTypeLabel = (type) => {
    switch (type) {
      case 'payment': return 'Payment';
      case 'department_charge': return 'Department Charge';
      case 'service_charge': return 'Service Charge';
      default: return 'Transaction';
    }
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    try {
      const date = new Date(dateStr);
      if (isNaN(date.getTime())) return 'Invalid Date';
      return date.toLocaleString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch { return 'Invalid Date'; }
  };

  const formatAmount = (amount) => {
    const num = parseFloat(amount);
    return isNaN(num) ? '0.00' : num.toFixed(2);
  };

  const handleDeleteEntry = async () => {
    const entryId = deleteDialog.entryId;
    if (!entryId) return;

    setDeleteDialog(prev => ({ ...prev, loading: true }));
    try {
      const response = await api.delete(`/entry/${entryId}/force`);
      toast.success(response.data.message || 'Service entry deleted successfully');

      setServiceEntries(prev => prev.filter(entry => entry.id !== entryId));
      
      setDeleteDialog({ isOpen: false, entryId: null, loading: false });
    } catch (err) {
      console.error('Delete error:', err);
      toast.error(err.response?.data?.error || 'Failed to delete service entry', {
        autoClose: 7000
      });
      setDeleteDialog(prev => ({ ...prev, loading: false }));
    }
  };

  const openInvoiceModal = () => {
    const items = [];

    (formData.services || []).forEach((svc) => {
      if (!svc.category) return;

      const catName = getCategoryName(svc.category);
      const subName = getSubcategoryName(svc.category, svc.subcategory);
      const name = subName !== 'N/A' ? `${catName} - ${subName}` : catName;

      if (parseFloat(svc.serviceCharge) > 0) {
        items.push({ description: `${name} (Service)`, amount: String(svc.serviceCharge) });
      }
      if (parseFloat(svc.departmentCharge) > 0) {
        items.push({ description: `${name} (Dept)`, amount: String(svc.departmentCharge) });
      }
    });

    if (items.length === 0) {
      items.push({ description: 'Service Charge', amount: '0' });
    }

    setInvoiceData({
      customerName: formData.customerName,
      phone: formData.phone,
      items,
      notes: '',
    });
    setInvoiceModalOpen(true);
  };

  const generateInvoicePDF = async () => {
    const doc = new jsPDF();
    const navy = '#0F172A';        
    const textDark = '#333333';
    const textLight = '#666666';
    const rightMargin = 196;

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(14, 42, rightMargin, 42);

    try {
      if (centreDetails.logo) {
        const fullLogoUrl = centreDetails.logo.startsWith('http') 
          ? centreDetails.logo 
          : `${import.meta.env.VITE_API_URL}${centreDetails.logo}`;
        
        const base64Img = await getBase64ImageFromUrl(fullLogoUrl);
        doc.addImage(base64Img, 'PNG', 14, 10, 26, 26); 
      } else {
        throw new Error("No logo available"); 
      }
    } catch (e) {
      console.warn("Could not load invoice logo:", e);
      doc.setTextColor(navy);
      doc.setFontSize(16);
      doc.setFont('helvetica', 'bold');
      doc.text(centreDetails.name || 'Akshaya e Centre', 14, 24);
    }

    doc.setTextColor(navy);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text(centreDetails.name || 'Akshaya e Centre', rightMargin, 16, { align: 'right' });
    
    doc.setTextColor('#475569');
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    
    const addrParts = [centreDetails.address, centreDetails.district].filter(Boolean);
    if (addrParts.length > 0) {
      doc.text(addrParts.join(', '), rightMargin, 22, { align: 'right' });
    }
    
    const stateParts = [centreDetails.state, centreDetails.pincode ? `Pin - ${centreDetails.pincode}` : null].filter(Boolean);
    if (stateParts.length > 0) {
      doc.text(stateParts.join(', '), rightMargin, 27, { align: 'right' });
    }
    
    if (centreDetails.phone) {
      doc.text(`Phone: ${centreDetails.phone}`, rightMargin, 32, { align: 'right' });
    }

    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(textLight);
    doc.text('BILL TO:', 14, 52);
    
    doc.setTextColor(textDark);
    doc.setFontSize(12);
    doc.text(invoiceData.customerName, 14, 58);
    
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.text(`Phone: ${invoiceData.phone}`, 14, 64);

    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(navy);
    doc.text('INVOICE', rightMargin, 52, { align: 'right' });
    
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(textDark);
    doc.text(`Date: ${new Date().toLocaleDateString('en-IN')}`, rightMargin, 60, { align: 'right' });
    
    const staffName = localStorage.getItem('name') || 'Staff';
    doc.text(`Served by: ${staffName}`, rightMargin, 66, { align: 'right' });

    const serviceNamesList = (formData.services || [])
      .filter(svc => svc.category)
      .map(svc => {
        const catName = getCategoryName(svc.category);
        const subName = getSubcategoryName(svc.category, svc.subcategory);
        return subName !== 'N/A' ? `${catName} (${subName})` : catName;
      });

    const serviceName = serviceNamesList.length > 0 ? serviceNamesList.join(', ') : 'General Service';
    const displayServiceName = serviceName.length > 80 ? serviceName.substring(0, 77) + '...' : serviceName;

    doc.setFont('helvetica', 'bold');
    doc.text('Service Summary:', 14, 78);
    doc.setFont('helvetica', 'normal');
    doc.text(displayServiceName, 14, 84);

    const tableBody = invoiceData.items.map((item, idx) => [
      idx + 1,
      item.description,
      `Rs. ${parseFloat(item.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
    ]);
    const total = invoiceData.items.reduce((sum, it) => sum + parseFloat(it.amount || 0), 0);

    autoTable(doc, {
      startY: 92,  
      head: [['#', 'Description', 'Amount (Rs.)']],
      body: tableBody,
      foot: [['', 'Total Amount', `Rs. ${total.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`]],
      theme: 'striped',
      styles: { font: 'helvetica', fontSize: 10, cellPadding: 5 },
      headStyles: { fillColor: navy, textColor: '#FFFFFF', fontStyle: 'bold' },
      footStyles: { fillColor: '#E2E8F0', textColor: navy, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: '#F8FAFC' },
      columnStyles: { 0: { cellWidth: 12 }, 1: { cellWidth: 'auto' }, 2: { halign: 'right', cellWidth: 40 } },
    });

    let finalY = doc.lastAutoTable.finalY + 12;

    if (invoiceData.notes) {
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(textDark);
      doc.text('Notes:', 14, finalY);
      
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(textLight);
      doc.text(invoiceData.notes, 14, finalY + 6);
      finalY += 16;
    }

    doc.setFontSize(8);
    doc.setTextColor('#94A3B8');
    doc.text(`Thank you for your visit — ${centreDetails.name}`, 105, finalY + 10, { align: 'center' });

    doc.save(`invoice_${Date.now()}.pdf`);
    setInvoiceModalOpen(false);
  };

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const staffId = localStorage.getItem('id')?.trim();
        const centreId = localStorage.getItem('centre_id')?.trim();
        console.log('ServiceEntry.jsx: Logged-in staffId:', staffId, 'centreId:', centreId);
        if (!staffId || isNaN(parseInt(staffId)) || !centreId) {
          setError('Staff ID or Centre ID missing or invalid in localStorage. Please log in again.');
          toast.error('Staff ID or Centre ID missing or invalid. Please log in again.');
          return;
        }

        let categoriesData = [];
        try {
          const categoriesRes = await getCategories();
          console.log('ServiceEntry.jsx: Categories response:', JSON.stringify(categoriesRes.data, null, 2));
          categoriesData = categoriesRes.data || [];
          setCategories(categoriesData);
        } catch (err) {
          console.error('ServiceEntry.jsx: Failed to fetch categories:', err.response?.data || err.message);
          toast.error(`Failed to fetch categories: ${err.response?.data?.error || err.message}`);
        }

        try {
          const walletsRes = await getWallets();
          console.log('ServiceEntry.jsx: Wallets response:', JSON.stringify(walletsRes.data, null, 2));
          const { offline: offlineWallets, online: onlineWallets } = splitWallets(walletsRes.data, parseInt(centreId));
          setWallets({ offline: offlineWallets, online: onlineWallets });
          if (offlineWallets.length === 0) toast.warn('No offline wallets available for your centre.');
          if (onlineWallets.length === 0) toast.warn('No online wallets available for your centre.');
        } catch (err) {
          console.error('ServiceEntry.jsx: Failed to fetch wallets:', err.response?.data || err.message);
          toast.error(`Failed to fetch wallets: ${err.response?.data?.error || err.message}`);
        }

        try {
          const entriesRes = await getServiceEntries(true, null, 500);
          console.log('ServiceEntry.jsx: Today\'s service entries response:', JSON.stringify(entriesRes.data, null, 2));
          setServiceEntries(entriesRes.data);
        } catch (err) {
          console.error('ServiceEntry.jsx: Failed to fetch today\'s service entries:', err.response?.data || err.message);
          toast.error(`Failed to fetch today\'s service entries: ${err.response?.data?.error || err.message}`);
        }

        try {
          const centreId = localStorage.getItem('centre_id');
          if (centreId) {
            const centreRes = await axios.get(`${import.meta.env.VITE_API_URL}/api/centres/${centreId}`, {
              headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
            });
            
            if (centreRes.data) {
              setCentreDetails({
                name: centreRes.data.name || 'Akshaya e Centre',
                address: centreRes.data.address || '',
                district: centreRes.data.district || '',
                state: centreRes.data.state || '',
                pincode: centreRes.data.pincode || '',
                phone: centreRes.data.phone || '',
                logo: centreRes.data.logo || ''
              });
            }
          }
        } catch (err) {
          console.warn('Failed to fetch centre details for invoice:', err.response?.data || err.message);
        }

        if (tokenId) {
          try {
            const tokenRes = await getTokenById(tokenId);
            const tokenData = tokenRes.data;
            console.log('ServiceEntry.jsx: Token data response:', JSON.stringify(tokenData, null, 2));
            if (!tokenData || (String(tokenData.staff_id) !== String(staffId) && tokenData.staff_id)) {
              setError('Token not found or not assigned to this staff');
              toast.error('Token not found or not assigned to this staff');
              return;
            }

            const category = tokenData.category_id ? categoriesData.find(cat => cat.id === parseInt(tokenData.category_id)) : null;
            const subcategory = category && tokenData.subcategory_id ? category.subcategories?.find(sub => sub.id === parseInt(tokenData.subcategory_id)) : null;
            const serviceCharge = parseFloat(subcategory?.service_charges || tokenData.service_charges || 0);
            const departmentCharge = parseFloat(subcategory?.department_charges || tokenData.department_charges || 0);
            const totalCharge = serviceCharge + departmentCharge;

            const newFormData = {
              tokenId,
              customerName: tokenData.customer_name || '',
              phone: tokenData.phone || '',
              status: tokenData.status === 'done' ? 'completed' : tokenData.status || 'pending',
              payments: tokenData.payments?.length > 0 ? tokenData.payments.map(p => ({
                wallet: String(p.wallet || ''),
                method: p.method || 'cash',
                amount: String(p.amount || ''),
                status: p.status || 'pending',
              })) : [],
              services: [{
                id: crypto.randomUUID(),
                category: tokenData.category_id ? String(tokenData.category_id) : '',
                subcategory: tokenData.subcategory_id ? String(tokenData.subcategory_id) : '',
                serviceCharge: String(serviceCharge),
                departmentCharge: String(departmentCharge),
                totalCharge: String(totalCharge),
                serviceWalletId: tokenData.service_wallet_id ? parseInt(tokenData.service_wallet_id) : category?.wallet_id ? parseInt(category.wallet_id) : null,
                requiresWallet: category?.requires_wallet || subcategory?.requires_wallet || tokenData.requires_wallet || false,
                hasExpiry: category?.has_expiry || tokenData.has_expiry || false,
                expiryDate: tokenData.expiry_date || '',
                initialNote: '', 
                initialNoteMentions: [], 
                initialNoteVisibility: 'centre', 
                createTask: false, 
                taskTitle: '', 
                taskAssignee: '', 
                taskDueDate: null,
                showNoteArea: false,
                activeTab: 'service',
                applicationNumber: '',
                estimatedDelivery: '',
                averageTime: '',
                priority: 'medium',
                assignedTo: staffId || '', // <-- DEFAULT TO LOGGED-IN STAFF
                currentStep: 'Submitted',
                trackingStatus: 'pending',
                aadhaar: tokenData.aadhaar || '',
                email: tokenData.email || '',
                customerRemarks: ''
              }]
            };

            setFormData(newFormData);

            console.log('ServiceEntry.jsx: Set formData from token:', JSON.stringify(newFormData, null, 2));

            if (!tokenData.customer_name) toast.warn('Token is missing customer name. Please enter manually.');
            if (!tokenData.category_id) toast.warn('Token is missing category. Please select manually.');
            if (!tokenData.subcategory_id) toast.warn('Token is missing subcategory. Please select manually.');
            if (!category) toast.warn('Category not found in categories data. Please ensure categories are loaded.');
            if (category && !subcategory) toast.warn('Subcategory not found for the selected category. Please select manually.');
            if ((category?.requires_wallet || subcategory?.requires_wallet || tokenData.requires_wallet) && !tokenData.service_wallet_id && !category?.wallet_id) {
              toast.warn('Selected service requires a wallet but none is assigned. Please contact admin.');
            }
            if (serviceCharge === 0 || departmentCharge === 0) {
              toast.warn('Service or department charges are not defined. Please enter manually or contact admin.');
            }
          } catch (err) {
            console.error('ServiceEntry.jsx: Error fetching token data:', err.response?.data || err.message);
            setError('Failed to load token data.');
            toast.error(`Failed to load token data: ${err.response?.data?.error || err.message}`);
          }
        }

        if (customerServiceId) {
          try {
            const bookingRes = await api.get(`/customer-services/${customerServiceId}`);
            const booking = bookingRes.data;

            const category = categoriesData.find(cat => cat.id === parseInt(booking.service_id));
            const subcategory = category?.subcategories?.find(
              sub => sub.id === parseInt(booking.subcategory_id)
            );

            const serviceCharge = parseFloat(subcategory?.service_charges || 0);
            const departmentCharge = parseFloat(subcategory?.department_charges || 0);
            const totalCharge = serviceCharge + departmentCharge;

            // Documents the customer didn't upload when booking: collect them at the counter.
            const missingDocs = Array.isArray(booking.service_data?.missing_documents) ? booking.service_data.missing_documents : [];
            const collectNote = missingDocs.length ? `Documents to collect from the customer: ${missingDocs.join(', ')}` : '';

            setFormData(prev => ({
              ...prev,
              tokenId: null,
              customerName: booking.customer_name || '',
              phone: booking.phone || '',
              services: [{
                id: crypto.randomUUID(),
                category: booking.service_id ? String(booking.service_id) : '',
                subcategory: booking.subcategory_id ? String(booking.subcategory_id) : '',
                serviceCharge: String(serviceCharge),
                departmentCharge: String(departmentCharge),
                totalCharge: String(totalCharge),
                serviceWalletId: category?.wallet_id ? parseInt(category.wallet_id) : null,
                requiresWallet: category?.requires_wallet || subcategory?.requires_wallet || false,
                hasExpiry: category?.has_expiry || false,
                expiryDate: '',
                initialNote: collectNote, 
                initialNoteMentions: [], 
                initialNoteVisibility: 'centre', 
                createTask: false, 
                taskTitle: '', 
                taskAssignee: '', 
                taskDueDate: null,
                showNoteArea: Boolean(collectNote),
                activeTab: 'service',
                applicationNumber: '',
                estimatedDelivery: '',
                averageTime: '',
                priority: 'medium',
                assignedTo: staffId || '', // <-- DEFAULT TO LOGGED-IN STAFF
                currentStep: 'Submitted',
                trackingStatus: 'pending',
                aadhaar: booking.aadhaar || '',
                email: booking.email || '',
                customerRemarks: ''
              }]
            }));

          } catch (err) {
            toast.error("Failed to load online booking details");
          }
        }          
      } catch (err) {
        console.error('ServiceEntry.jsx: Error fetching data:', err);
        setError(`Failed to load data: ${err.message}`);
        toast.error(`Failed to load data: ${err.message}`);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [tokenId, customerServiceId]);

  useEffect(() => {
    const newGrandTotal = formData.services.reduce((sum, svc) => {
      return sum + (parseFloat(svc.totalCharge) || 0);
    }, 0);
    setGrandTotal(newGrandTotal);

    const received = formData.payments.filter(p => p.status === 'received').reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
    const pending = formData.payments.filter(p => p.status === 'pending').reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);

    setPaidAmount(received);
    setPendingAmount(pending);
    setBalanceAmount(newGrandTotal - received);

    if (!isEditMode) {
      if (received >= newGrandTotal && newGrandTotal > 0) {
        setFormData(prev => ({ ...prev, status: 'completed' }));
      } else {
        setFormData(prev => ({ ...prev, status: 'pending' }));
      }
    }
  }, [formData.services, formData.payments, isEditMode]);

  const calculateDaysRemaining = (dateString) => {
    if (!dateString) {
      setDaysRemaining(null);
      return;
    }
    const expiryDate = new Date(dateString);
    const today = new Date();
    const timeDiff = expiryDate - today;
    const days = Math.ceil(timeDiff / (1000 * 60 * 60 * 24));
    setDaysRemaining(days);
  };

  // ===== Customers page → "New entry": fill the customer's name and phone =====
  useEffect(() => {
    const prefill = location.state?.prefillCustomer;
    if (!prefill) return;
    setEditingEntryId(null);
    setFormData(prev => ({
      ...prev,
      customerName: prefill.name || prev.customerName || '',
      phone: String(prefill.phone || '').replace(/\D/g, '').slice(-10) || prev.phone || '',
    }));
    window.history.replaceState({}, document.title); // don't refill on refresh
  }, [location.state]);

  // ===== Bills & Renewals → "Enter the payment": fill the customer, the service and the bill =====
  useEffect(() => {
    const b = location.state?.prefillBill;
    if (!b || categories.length === 0) return;
    setEditingEntryId(null);
    setFromLead(null);
    setFromTask(null);
    setFormData(prev => ({ ...prev, tokenId: null, customerName: b.name || '', phone: b.phone || '', services: [createEmptyService()] }));
    const cat = categories.find(c => c.id === b.serviceId);
    if (cat) {
      handleCartChange(0, 'category', String(cat.id));
      if ((cat.subcategories || []).some(sc => sc.id === b.subcategoryId)) handleCartChange(0, 'subcategory', String(b.subcategoryId));
      handleCartChange(0, 'wantedBill', b.accountId);
    } else {
      toast.warn('This service is not available at your centre. Please pick it manually.');
    }
    window.history.replaceState({}, document.title); // don't refill on refresh
  }, [location.state, categories.length]);

  // ===== Lead → Service Entry: fill name, phone and service from the lead =====
  useEffect(() => {
    const lead = location.state?.fromLead;
    if (!lead || categories.length === 0) return;

    setFromLead(lead);
    const phone10 = String(lead.phone || '').replace(/\D/g, '').slice(-10);
    setEditingEntryId(null);
    setFormData(prev => ({
      ...prev,
      tokenId: null,
      customerName: lead.customer_name || prev.customerName || '',
      phone: phone10 || prev.phone || '',
      services: [createEmptyService()],
    }));

    // The bot saves the service as "Service – Sub-category"; match it to the catalogue
    const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const [svcPart, subPart] = String(lead.service || '').split(/\s+[–-]\s+/);
    const cat = categories.find(c => norm(c.name) === norm(svcPart))
      || categories.find(c => (c.subcategories || []).some(sc => norm(`${c.name} ${sc.name}`) === norm(lead.service)));
    if (cat) {
      handleCartChange(0, 'category', String(cat.id));
      const sub = (cat.subcategories || []).find(sc => norm(sc.name) === norm(subPart))
        || (cat.subcategories || []).find(sc => norm(`${cat.name} ${sc.name}`) === norm(lead.service));
      if (sub) handleCartChange(0, 'subcategory', String(sub.id));
      else toast.info('Please pick the sub-category for this service.');
    } else if (lead.service) {
      toast.info(`Customer asked for "${lead.service}". Please pick the service.`);
    }

    window.history.replaceState({}, document.title); // don't refill on refresh
  }, [location.state, categories.length]);

  // ===== Service task → Service Entry: fill customer and service from the task =====
  useEffect(() => {
    const task = location.state?.fromTask;
    if (!task || categories.length === 0) return;

    setFromTask(task);
    setFromLead(null);
    setEditingEntryId(null);
    const phone10 = String(task.customer_phone || '').replace(/\D/g, '').slice(-10);
    setFormData(prev => ({
      ...prev,
      tokenId: null,
      customerName: task.customer_name || prev.customerName || '',
      phone: phone10 || prev.phone || '',
      services: [createEmptyService()],
    }));

    const cat = categories.find(c => String(c.id) === String(task.service_id));
    if (cat) {
      handleCartChange(0, 'category', String(cat.id));
      const sub = (cat.subcategories || []).find(sc => String(sc.id) === String(task.subcategory_id));
      if (sub) handleCartChange(0, 'subcategory', String(sub.id));
      else if ((cat.subcategories || []).length) toast.info('Please pick the sub-category for this service.');
    } else {
      toast.warn('The service on this task is not available at your centre. Please pick it manually.');
    }

    window.history.replaceState({}, document.title); // don't refill on refresh
  }, [location.state, categories.length]);

  // After the entry is saved: mark the lead converted and link the first new entry to it
  const completeLeadConversion = async (serviceEntryId) => {
    if (!fromLead?.lead_id) return;
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/leads/${fromLead.lead_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ status: 'converted', ...(serviceEntryId ? { converted_service_entry_id: serviceEntryId } : {}) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not update the lead');
      toast.success('Lead marked as converted');
    } catch (err) {
      console.error('Lead conversion failed:', err);
      toast.warn(`Service saved, but the lead was not updated: ${err.message}. Mark it converted on the Leads page.`);
    } finally {
      setFromLead(null);
    }
  };

  useEffect(() => {
    if (location.state && location.state.adminEditEntry && categories.length > 0) {
      const adminEntry = location.state.adminEditEntry;
      
      console.log("Catching Admin Edit Entry:", adminEntry);

      const mappedEntry = {
        id: adminEntry.serviceEntryId || adminEntry.id, 
        tokenId: adminEntry.tokenId || '',
        customerName: adminEntry.customerName || '',
        phone: adminEntry.phone || (adminEntry.customerPhone !== 'N/A' ? adminEntry.customerPhone : '') || '', // 'N/A' is a display label, never save it
        category: adminEntry.categoryId || adminEntry.category || '',
        subcategory: adminEntry.subcategoryId || adminEntry.subcategory || '',
        serviceCharge: adminEntry.serviceCharge || 0,
        departmentCharge: adminEntry.departmentCharge || 0,
        totalCharge: adminEntry.totalCharge || 0,
        status: adminEntry.status?.toLowerCase() === 'completed' ? 'completed' : 
                adminEntry.status?.toLowerCase() === 'pending' ? 'pending' : 'pending',
        expiryDate: adminEntry.expiryDate && adminEntry.expiryDate !== 'Not set' 
                    ? adminEntry.expiryDate.split('T')[0] : '',
        payments: adminEntry.payments || [],
        serviceWalletId: adminEntry.serviceWalletId || null,
        requiresWallet: adminEntry.requiresWallet || false,
        applicationNumber: adminEntry.applicationNumber || '',
        estimatedDelivery: adminEntry.estimatedDelivery || '',
        averageTime: adminEntry.averageTime || '',
        priority: adminEntry.priority || 'medium',
        assignedTo: adminEntry.assignedTo || '',
        currentStep: adminEntry.currentStep || 'Submitted',
        trackingStatus: adminEntry.trackingStatus || adminEntry.tracking_status || 'pending',
        aadhaar: adminEntry.aadhaar && adminEntry.aadhaar !== 'N/A' ? adminEntry.aadhaar : '', // 'N/A' is a display label
        email: adminEntry.email || '',
        customerRemarks: adminEntry.customerRemarks || adminEntry.notes || ''
      };

      setTimeout(() => {
        handleEditEntry(mappedEntry);
        toast.info("Admin Override Mode Activated", { icon: "🔓" });
      }, 500);
      
      window.history.replaceState({}, document.title);
    }
  }, [location.state, categories.length]);

  const handleTopLevelChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
  };

  const addServiceToCart = () => setFormData(prev => ({ ...prev, services: [...prev.services, createEmptyService()] }));

  const removeServiceFromCart = (indexToRemove) => {
    if (formData.services.length <= 1) return;
    setFormData(prev => ({ ...prev, services: prev.services.filter((_, idx) => idx !== indexToRemove) }));
  };

  // The expiry rule for a cart line: the sub-category's own rule, else the service's.
  const expiryRuleFor = (svc) => {
    const cat = categories.find(c => c.id === parseInt(svc.category));
    if (!cat) return { type: svc.hasExpiry ? 'manual' : 'none' };
    const sub = (cat.subcategories || []).find(s => s.id === parseInt(svc.subcategory));
    return effectiveRule(cat, sub);
  };
  // The chosen service, with the type's own website and bill details where it has them
  const serviceOf = (svc) => {
    const cat = categories.find(c => String(c.id) === String(svc.category));
    return serviceForType(cat, cat?.subcategories?.find(s => String(s.id) === String(svc.subcategory)));
  };
  const expiryDateFor = (svc) => {
    if (!isEditMode && followsBill(serviceOf(svc), svc.bill)) return null; // the bill gives the date
    const rule = expiryRuleFor(svc);
    if (isAuto(rule)) return computeExpiry(rule, svc.appliedOn || todayIST());
    return rule.type === 'manual' ? (svc.expiryDate || null) : null;
  };

  // Tracking details the chosen service asks for (Service Management → Tracking details)
  const [showTrackingFieldErrors, setShowTrackingFieldErrors] = useState(false);
  const trackingFieldsFor = (svc) => {
    const cat = categories.find(c => String(c.id) === String(svc.category));
    const sub = cat?.subcategories?.find(x => String(x.id) === String(svc.subcategory));
    return cat && !isBillService(cat) ? resolveTrackingFields(cat.tracking_fields, sub?.tracking_fields) : [];
  };
  const trackingValuesFor = (svc) => ({ ...(svc.trackingValues || {}), [APPLICATION_NUMBER]: svc.applicationNumber || '' });

  const handleCartChange = (index, field, value) => {
    if (field === 'aadhaar') {
      value = String(value).replace(/\D/g, '').slice(0, 12);
    }

    setFormData(prev => {
      const updated = [...prev.services];
      const svc = { ...updated[index], [field]: value };

      if (field === 'category') {
        const cat = categories.find(c => c.id === parseInt(value));
        svc.bill = null;
        svc.wantedBill = null;
        if (cat) {
          svc.automations = [];
          svc.serviceWalletId = cat.wallet_id ? parseInt(cat.wallet_id) : svc.serviceWalletId;
          svc.requiresWallet = cat.requires_wallet || false;
          svc.hasExpiry = cat.has_expiry || false;
          svc.expiryDate = ''; // automatic rules fill it in; "staff enter the date" starts empty
          
          if (cat.subcategories && cat.subcategories.length > 0) {
            const firstSub = cat.subcategories[0];
            svc.subcategory = String(firstSub.id);
            svc.serviceCharge = String(parseFloat(firstSub.service_charges) || 0);
            svc.departmentCharge = String(parseFloat(firstSub.department_charges) || 0);
            svc.requiresWallet = firstSub.requires_wallet || svc.requiresWallet;
          } else {
            svc.subcategory = ''; svc.serviceCharge = '0'; svc.departmentCharge = '0';
          }
        }
      }

      if (field === 'subcategory') {
        const cat = categories.find(c => c.id === parseInt(svc.category));
        if (cat && cat.subcategories) {
          const sub = cat.subcategories.find(s => s.id === parseInt(value));
          if (sub) {
            svc.serviceCharge = String(parseFloat(sub.service_charges) || 0);
            svc.departmentCharge = String(parseFloat(sub.department_charges) || 0);
            svc.requiresWallet = sub.requires_wallet || cat.requires_wallet;
          }
        }
      }

      if (['serviceCharge', 'departmentCharge', 'category', 'subcategory'].includes(field)) {
        svc.totalCharge = String((parseFloat(svc.serviceCharge) || 0) + (parseFloat(svc.departmentCharge) || 0));
      }

      // A "staff enter the date" rule with a suggested period starts with that date filled in
      if (field === 'category' || field === 'subcategory') {
        const suggested = suggestedExpiry(expiryRuleFor(svc), svc.appliedOn || todayIST());
        if (suggested) svc.expiryDate = suggested;
      }

      updated[index] = svc;
      return { ...prev, services: updated };
    });
  };

  const handleNoteMentionChangeCart = (index, event, newValue, newPlainTextValue, mentionsArray) => {
    const mentionedIds = mentionsArray.map(m => parseInt(m.id));
    setFormData(prev => {
      const updated = [...prev.services];
      updated[index] = { ...updated[index], initialNote: newValue, initialNoteMentions: mentionedIds };
      return { ...prev, services: updated };
    });
  };

  const updatePaymentState = (index, field, value) => {
    const updatedPayments = [...formData.payments];
    updatedPayments[index] = { ...updatedPayments[index], [field]: value };
    // Ticked UPI payments belong to the wallet they came in on
    if (field === 'wallet' || field === 'method' || field === 'status') updatedPayments[index].upiCreditIds = [];

    if (field === 'method') {
      const availableWallets = value === 'cash' ? wallets.offline : wallets.online;
      updatedPayments[index].wallet = availableWallets.length > 0 ? String(availableWallets[0].id) : '';
      if (availableWallets.length === 0) {
        toast.warn(`No ${value === 'cash' ? 'cash' : 'digital'} wallets available for your centre.`);
      }
    }

    if (field === 'amount') {
      const entered = parseFloat(value) || 0;
      const otherReceived = formData.payments
        .filter((_, i) => i !== index && _.status === 'received')
        .reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);

      const maxAllowed = grandTotal - otherReceived; 

      if (entered > maxAllowed) {
        toast.error(`Amount exceeds remaining balance (₹${maxAllowed})`);
        return;
      }
    }

    setFormData(prev => ({ ...prev, payments: updatedPayments }));
  };

  const handlePaymentChange = (index, field, value) => {
    if (field === 'wallet' && value) {
      const allWallets = [...wallets.offline, ...wallets.online];
      const selectedWallet = allWallets.find(w => w.id === parseInt(value));
      if (selectedWallet && selectedWallet.is_shared === false && selectedWallet.assigned_staff_id !== null) {
        setConfirmDialog({
          isOpen: true,
          title: 'Personal Wallet Selected',
          message: `You are selecting a personal wallet (${selectedWallet.name}). Do you want to proceed?`,
          onConfirm: () => {
            setConfirmDialog(prev => ({ ...prev, isOpen: false }));
            updatePaymentState(index, field, value);
          }
        });
        return;
      }
    }
    updatePaymentState(index, field, value);
  };

  const addPayment = () => {
    const remaining = Math.max(0, balanceAmount);
    if (remaining === 0) return toast.warn('Total amount already covered.');

    const defaultMethod = wallets.offline.length > 0 ? 'cash' : 'wallet';
    const defaultWallet = wallets.offline.length > 0 ? String(wallets.offline[0].id) : wallets.online.length > 0 ? String(wallets.online[0].id) : '';
    if (!defaultWallet) return toast.error('No wallets available for your centre.');

    setFormData(prev => ({
      ...prev,
      payments: [...prev.payments, { method: defaultMethod, wallet: defaultWallet, amount: String(remaining), status: 'received' }],
    }));
  };

  const removePayment = (index) => {
    setFormData(prev => {
      const updated = [...prev.payments];
      updated.splice(index, 1);
      return { ...prev, payments: updated };
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLock.current) return;
    const errors = [];

    if (!formData.customerName.trim()) errors.push('Customer name is required');
    if (!formData.phone.trim()) errors.push('Phone number is required');

    formData.services.forEach((svc, i) => {
      const prefix = formData.services.length > 1 ? `Service ${i+1}: ` : '';
      if (!svc.category) errors.push(`${prefix}Category is required`);
      if (!svc.subcategory) errors.push(`${prefix}Subcategory is required`);
      if (svc.serviceCharge === '' || parseFloat(svc.serviceCharge) < 0) errors.push(`${prefix}Valid service charge required`);
      if (svc.departmentCharge === '' || parseFloat(svc.departmentCharge) < 0) errors.push(`${prefix}Valid department charge required`);
      if (svc.requiresWallet && (!svc.serviceWalletId || isNaN(parseInt(svc.serviceWalletId)))) errors.push(`${prefix}Requires a wallet assignment`);
      if (expiryRuleFor(svc).type === 'manual' && (isEditMode || !followsBill(serviceOf(svc), svc.bill)) && (!svc.expiryDate || isNaN(Date.parse(svc.expiryDate)))) errors.push(`${prefix}Expiry date required`);
      // Tracking, notes and reminders tabs are hidden while editing and the
      // edit doesn't send them, so only check them for a new entry.
      if (isEditMode) return;
      const billWrong = billProblem(serviceOf(svc), svc.bill);
      if (billWrong) errors.push(`${prefix}${billWrong}`);
      if (svc.createTask && (!svc.taskTitle || !svc.taskAssignee)) errors.push(`${prefix}Task Title & Assignee required`);
      if (svc.createTask && !svc.initialNote?.trim()) errors.push(`${prefix}Write a note before converting it to a task`);
      if (svc.aadhaar && !/^\d{12}$/.test(svc.aadhaar)) errors.push(`${prefix}Aadhaar must be exactly 12 digits`);
      if (svc.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(svc.email)) errors.push(`${prefix}Please enter a valid email address`);
      {
        const missing = missingTrackingFields(trackingFieldsFor(svc), trackingValuesFor(svc), 'entry');
        if (missing.length) errors.push(`${prefix}Add ${missing.map((f) => f.label).join(', ')}`);
      }
      (svc.automations || []).forEach((draft) => {
        const preset = automationPresets.find(p => p.id === draft.presetId);
        if (!preset) return errors.push(`${prefix}Reminder type not found`);
        validateDraft(preset, draft).forEach(e => errors.push(`${prefix}${preset.name}: ${e}`));
      });
    });

    // Payments are locked while editing: the edit sends none, the server
    // refuses any, and it re-works the entry's status from the payments it
    // holds. So the payment checks only apply to a new entry.
    if (!isEditMode) {
      if (formData.payments.length === 0) errors.push('At least one payment is required');
      if (balanceAmount > 0 && formData.status === 'completed') errors.push(`Balance amount of ₹${balanceAmount} remains. Add payments or keep status as pending.`);
      if (paidAmount > grandTotal) errors.push('Collected amount exceeds total charge');
    }

    const staffId = localStorage.getItem('id')?.trim();
    if (!staffId) errors.push('Staff ID missing. Please log in again.');

    if (errors.length > 0) {
      setShowAutomationErrors(true);
      setShowTrackingFieldErrors(true);
      // open the Service tab of the first service with a missing tracking detail
      if (!isEditMode) {
        const firstMissing = formData.services.findIndex((svc) =>
          missingTrackingFields(trackingFieldsFor(svc), trackingValuesFor(svc), 'entry').length > 0);
        const firstBill = formData.services.findIndex((svc) => billProblem(serviceOf(svc), svc.bill));
        if (firstMissing >= 0) handleCartChange(firstMissing, 'activeTab', 'tracking');
        if (firstBill >= 0) handleCartChange(firstBill, 'activeTab', 'service');
      }
      errors.forEach(err => toast.error(err, { autoClose: 5000 }));
      return;
    }
    setShowAutomationErrors(false);

    const payload = {
      tokenId: formData.tokenId || null,
      customerServiceId: customerServiceId || null,
      serviceTaskId: fromTask?.id || null,
      customerName: formData.customerName.trim(),
      phone: formData.phone.trim(),
      status: formData.status,
      staffId: parseInt(entryForStaffId || staffId),
      services: formData.services.map(svc => ({
        categoryId: parseInt(svc.category),
        subcategoryId: parseInt(svc.subcategory),
        serviceCharge: parseFloat(svc.serviceCharge),
        departmentCharge: parseFloat(svc.departmentCharge),
        totalCharge: parseFloat(svc.totalCharge),
        serviceWalletId: svc.serviceWalletId ? parseInt(svc.serviceWalletId) : null,
        hasExpiry: ruleHasExpiry(expiryRuleFor(svc)),
        expiryDate: expiryDateFor(svc),
        initialNote: svc.initialNote,
        initialNoteMentions: svc.initialNoteMentions,
        initialNoteVisibility: svc.initialNoteVisibility,
        createTask: svc.createTask,
        taskTitle: svc.taskTitle,
        taskAssignee: svc.taskAssignee ? parseInt(svc.taskAssignee) : null,
        taskDueDate: svc.taskDueDate ? new Date(svc.taskDueDate).toLocaleDateString('en-CA') : null,
        ...(!isEditMode ? {
          trackingValues: svc.trackingValues || {},
          applicationNumber: svc.applicationNumber?.trim() || null,
          bill: billPayload(serviceOf(svc), svc.bill, formData.phone),
        } : {}),
      })),
      payments: formData.payments.map(p => ({
        wallet: parseInt(p.wallet),
        method: p.method,
        amount: parseFloat(p.amount),
        status: p.status,
      }))
    };

    const executeFinalSubmit = async () => {
      if (submitLock.current) return; // already saving
      submitLock.current = true;
      setSubmitting(true);
      try {
        if (editingEntryId) {
          const editPayload = {
             ...payload,
             categoryId: payload.services[0].categoryId,
             subcategoryId: payload.services[0].subcategoryId,
             serviceCharge: payload.services[0].serviceCharge,
             departmentCharge: payload.services[0].departmentCharge,
             totalCharge: payload.services[0].totalCharge,
             serviceWalletId: payload.services[0].serviceWalletId,
             hasExpiry: payload.services[0].hasExpiry,
             expiryDate: payload.services[0].expiryDate,
          };
          delete editPayload.payments;
          delete editPayload.services;
          delete editPayload.staffId;

          await updateServiceEntry(editingEntryId, editPayload);
          toast.success('Service entry updated successfully!');
          
          setFormData({
            tokenId: '', customerName: '', phone: '', status: 'pending', payments: [],
            services: [createEmptyService()]
          });
          setEditingEntryId(null);
          refreshEntries(); // in the background: the form is already free
          
        } else {
          const submittedServicesData = [...formData.services];
          const submittedPayments = [...formData.payments];

          const response = await api.post('/entry/bulk', payload);
          const createdServices = response.data.createdServices || [];
          // saved anyway; the supervisor is alerted and the evening close asks why
          const below = response.data.walletWarnings || [];
          if (below.length) {
            toast.warn(`Saved. ${below.map((w) => `${w.name} is now −₹${Math.abs(Number(w.balance)).toLocaleString('en-IN')}`).join(', ')}: ask the supervisor to record the top-up.`, { autoClose: 9000 });
          }

          // Link the UPI payments the staff ticked to the new entries (one call per wallet)
          const upiByWallet = {};
          submittedPayments.forEach(p => {
            if (p.status === 'received' && p.upiCreditIds?.length) {
              upiByWallet[p.wallet] = [...(upiByWallet[p.wallet] || []), ...p.upiCreditIds];
            }
          });
          const newEntryIds = createdServices.map(svc => svc.serviceEntryId || svc.id).filter(Boolean);
          Object.entries(upiByWallet).forEach(([walletId, ids]) => {
            linkToEntries([...new Set(ids)], newEntryIds, walletId)
              .then(() => toast.success('UPI payment linked — entry verified'))
              .catch(err => toast.warn(
                err?.response?.data?.error || 'Saved, but the UPI payment could not be linked. Link it from the UPI chip.',
                { autoClose: 8000 }
              ));
          });

          toast.success('Services successfully created and paid!');
          if (fromTask) {
            if (response.data.serviceTask) toast.success(`Task "${fromTask.title}" completed`);
            setFromTask(null);
          }
          if (fromLead) {
            const firstEntry = createdServices[0];
            completeLeadConversion(firstEntry ? (firstEntry.serviceEntryId || firstEntry.id) : null);
          }
          
          setFormData({
            tokenId: '', customerName: '', phone: '', status: 'pending', payments: [],
            services: [createEmptyService()]
          });
          setEditingEntryId(null);

          // The new row exists as soon as the POST returns, so show it now.
          refreshEntries();

          const processBackgroundTasks = async () => {
            try {
              // A tracking update is only needed when the user changed something from the defaults.
              // (assignedTo defaults to the logged-in staff, which the server already assigns.)
              const hasTrackingData = (f) =>
                !isBillService(serviceOf(f)) && Boolean(
                  f.applicationNumber ||
                  (f.assignedTo && String(f.assignedTo) !== String(staffId)) ||
                  f.estimatedDelivery ||
                  f.aadhaar || f.email || f.averageTime || f.customerRemarks ||
                  (f.priority && f.priority !== 'medium') ||
                  Boolean(f.trackingStatusKey)
                );

              const entryIdOf = (svc) => svc.serviceEntryId || svc.id;
              const needTrackingIds = createdServices
                .filter((svc, i) => hasTrackingData(submittedServicesData[i] || {}))
                .map(entryIdOf);

              // Look the tracking rows up only if we need them, and retry briefly instead of
              // always sleeping 1.5s first.
              const loadTrackingRows = async () => {
                if (needTrackingIds.length === 0) return [];
                let rows = [];
                for (const wait of [0, 600, 1500]) {
                  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
                  try {
                    const trackRes = await getTrackingEntries({ limit: 100 });
                    rows = Array.isArray(trackRes?.data) ? trackRes.data : Array.isArray(trackRes) ? trackRes : [];
                  } catch (err) {
                    console.warn('Could not fetch tracking entries to map IDs', err);
                    continue;
                  }
                  const have = new Set(rows.map(t => Number(t.service_entry_id ?? t.serviceEntryId)));
                  if (needTrackingIds.every(id => have.has(Number(id)))) break;
                }
                return rows;
              };
              const trackingRowsPromise = loadTrackingRows();

              let tableNeedsRefresh = false;

              const backgroundPromises = createdServices.map(async (svc, i) => {
                const svcFormData = submittedServicesData[i];
                if (!svcFormData) return;
                const serviceEntryId = entryIdOf(svc);

                // Tracking, note (+ task) and reminders don't depend on each other: run them together.
                const trackingJob = async () => {
                  if (!hasTrackingData(svcFormData)) return;
                  try {
                    const recentTrackingRecords = await trackingRowsPromise;
                    const trackingRecord = recentTrackingRecords.find(t =>
                      Number(t.service_entry_id) === Number(serviceEntryId) || Number(t.serviceEntryId) === Number(serviceEntryId)
                    );

                    if (trackingRecord) {
                      // Status goes in the same call, so the customer gets one WhatsApp message, not two.
                      await updateTrackingEntry(trackingRecord.id, {
                        applicationNumber: svcFormData.applicationNumber || null,
                        assignedTo: svcFormData.assignedTo ? parseInt(svcFormData.assignedTo) : null,
                        estimatedDelivery: svcFormData.estimatedDelivery || null,
                        averageTime: svcFormData.averageTime || '7 days',
                        notes: svcFormData.customerRemarks || null,
                        aadhaar: svcFormData.aadhaar || null,
                        email: svcFormData.email || null,
                        priority: svcFormData.priority || 'medium',
                        ...(svcFormData.trackingStatusKey ? { statusKey: svcFormData.trackingStatusKey } : {})
                      });
                    } else {
                      console.warn(`Tracking row not found for Service Entry ${serviceEntryId}.`);
                    }
                  } catch (trackErr) {
                    console.error(`Failed to link tracking data for Entry ${serviceEntryId}:`, trackErr);
                    toast.warn('Entry saved, but some tracking details were not applied. Open the entry to update them.');
                  }
                };

                const noteJob = async () => {
                  if (!svcFormData.initialNote || svcFormData.initialNote.trim() === '') return;
                  try {
                    const noteRes = await createNote({
                      title: 'Initial Note', content: svcFormData.initialNote.trim(), visibility: svcFormData.initialNoteVisibility,
                      related_service_entry_id: serviceEntryId, mentions: svcFormData.initialNoteMentions
                    });
                    tableNeedsRefresh = true; // the notes badge changes

                    const savedNoteId = noteRes?.data?.id || noteRes?.id;

                    if (svcFormData.createTask && svcFormData.taskTitle && svcFormData.taskAssignee && savedNoteId) {
                      const taskBaseUrl = (api.defaults.baseURL || '').replace('servicemanagement', 'tasks');
                      await api.post('/add', {
                        title: svcFormData.taskTitle.trim(), description: svcFormData.initialNote.trim(), assigned_to: parseInt(svcFormData.taskAssignee),
                        due_date: svcFormData.taskDueDate ? new Date(svcFormData.taskDueDate).toLocaleDateString('en-CA') : null,
                        priority: 'medium', related_service_entry_id: serviceEntryId, note_id: savedNoteId
                      }, { baseURL: taskBaseUrl });
                    }
                  } catch (noteErr) {
                    console.error('Failed to save note/task for Entry:', noteErr);
                    toast.warn('Entry saved, but the note or task could not be saved. Add it from the entry.');
                  }
                };

                const automationJob = async () => {
                  if (!svcFormData.automations?.length) return;
                  try {
                    const res = await createAutomations(
                      serviceEntryId,
                      svcFormData.automations.map(d =>
                        toApiAction(d, { service_name: getServiceLabel(svcFormData.category, svcFormData.subcategory) })
                      )
                    );
                    toast.success(`⏰ ${res.created.length} reminder(s) scheduled`);
                  } catch (autoErr) {
                    toast.error(
                      `Entry saved, but reminders were not scheduled: ${autoErr.response?.data?.error || autoErr.message}. Open the entry to schedule them again.`,
                      { autoClose: 10000 }
                    );
                  }
                };

                await Promise.allSettled([trackingJob(), noteJob(), automationJob()]);
              });

              await Promise.allSettled(backgroundPromises);

              // The table was already refreshed right after saving; only reload if something changed since.
              if (tableNeedsRefresh) await refreshEntries();

            } catch (err) {
              console.error("Background task execution failed:", err);
            }
          };

          processBackgroundTasks();
        }
      } catch (err) {
        toast.error(err.response?.data?.error || 'Failed to submit service entries');
      } finally {
        submitLock.current = false;
        setSubmitting(false);
      }
    };

    const allWallets = [...wallets.offline, ...wallets.online];
    const personalWalletUsed = [...formData.payments.map(p => parseInt(p.wallet)), ...formData.services.map(s => parseInt(s.serviceWalletId))]
      .filter(id => !isNaN(id))
      .some(id => {
        const w = allWallets.find(wallet => wallet.id === id);
        return w && w.is_shared === false && w.assigned_staff_id !== null;
      });

    if (personalWalletUsed) {
      setConfirmDialog({
        isOpen: true,
        title: 'Personal Wallet Verification',
        message: 'A personal wallet is currently selected. Are you sure you want to proceed?',
        onConfirm: () => {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
          executeFinalSubmit();
        }
      });
      return;
    }

    executeFinalSubmit();
  };

  const getCategoryName = (categoryId) => {
    const category = categories.find(c => c.id === parseInt(categoryId));
    return category ? category.name : 'N/A';
  };

  const getSubcategoryName = (categoryId, subcategoryId) => {
    const category = categories.find(c => c.id === parseInt(categoryId));
    if (category && category.subcategories) {
      const subcategory = category.subcategories.find(s => s.id === parseInt(subcategoryId));
      return subcategory ? subcategory.name : 'N/A';
    }
    return 'N/A';
  };

  const getSuggestedDocs = (categoryId, subcategoryId) => {
    const cat = categories.find(c => c.id === parseInt(categoryId));
    if (!cat) return [];
    return collectRequiredDocuments(cat, cat.subcategories?.find(s => s.id === parseInt(subcategoryId)));
  };

  const getServiceLabel = (categoryId, subcategoryId) => {
    const sub = getSubcategoryName(categoryId, subcategoryId);
    return sub !== 'N/A' ? sub : getCategoryName(categoryId);
  };

  const formatPayments = (payments = [], totalCharge = 0) => {
    const walletSummary = {};

    payments.forEach(p => {
      const walletId = String(p.wallet);

      if (!walletSummary[walletId]) {
        walletSummary[walletId] = { received: 0, pending: 0, method: p.method };
      }

      if (p.status === 'received') {
        walletSummary[walletId].received += Number(p.amount) || 0;
      }

      if (p.status === 'pending') {
        walletSummary[walletId].pending += Number(p.amount) || 0;
      }
    });

    const output = [];

    Object.entries(walletSummary).forEach(([walletId, data]) => {
      let walletName = 'Counter';

      const wallet =
        data.method === 'cash'
          ? wallets.offline.find(w => w.id === parseInt(walletId))
          : wallets.online.find(w => w.id === parseInt(walletId));

      if (wallet) {
        walletName = wallet.name;
      }

      if (data.received > 0) {
        output.push(`${walletName}: ₹${data.received} (received)`);
      }

      if (data.pending > 0) {
        output.push(`${walletName}: ₹${data.pending} (pending)`);
      }
    });

    return output.join(', ');
  };

  const getWalletName = (walletId) => {
    const wallet = [...wallets.offline, ...wallets.online].find(w => w.id === parseInt(walletId));
    return wallet ? wallet.name : 'Unknown Wallet';
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto p-6 flex justify-center items-center h-[80vh]">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-navy-500 border-t-transparent rounded-full animate-spin mx-auto"></div>
          <p className="mt-4 text-slate-600 font-medium">Loading service data...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-6xl mx-auto p-6 text-center">
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-6 max-w-md mx-auto">
          <div className="text-rose-600 text-4xl mb-3">⚠️</div>
          <h3 className="text-lg font-medium text-rose-800 mb-2">Data Loading Error</h3>
          <p className="text-slate-600">{error}</p>
          <button 
            onClick={() => window.location.reload()}
            className="mt-4 px-4 py-2 bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  return (
      <div className="min-h-screen bg-gradient-to-br from-gray-50 to-indigo-50 p-4 sm:p-6">
      
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 mb-8"
      >
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {isEditMode ? 'Edit Service Entry' : tokenId ? 'Token-Based Service Entry' : 'New Service Entry'}
            </h1>
            <p className="text-slate-600 mt-1">
              {isEditMode
                ? `Editing entry #${editingEntryId} · payments can't be changed here`
                : tokenId ? `Processing token #${tokenId}` : 'Create a new service entry'}
            </p>
          </div>
          
          {tokenId && (
            <div className="bg-navy-500/5 px-4 py-2 rounded-lg border border-navy-500/15">
              <div className="flex items-center gap-2">
                <span className="text-navy-800 font-medium">Token ID</span>
                <span className="bg-navy-500/10 text-navy-800 font-bold px-2.5 py-0.5 rounded-md">
                  #{tokenId}
                </span>
              </div>
            </div>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-8">
          {canEnterForOthers && !isEditMode && (
            <div className={`flex flex-wrap items-center gap-3 rounded-lg border p-4 ${entryForStaffId ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
              <label htmlFor="entry-for-staff" className="text-sm font-semibold text-slate-800">Entry for</label>
              <select
                id="entry-for-staff"
                value={entryForStaffId}
                onChange={(e) => setEntryForStaffId(e.target.value)}
                className="min-h-[40px] min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-navy-500/30"
              >
                <option value="">Myself</option>
                {entryForOptions.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
              </select>
              <p className={`text-sm ${entryForStaffId ? 'font-medium text-amber-900' : 'text-slate-600'}`}>
                {entryForStaffId
                  ? `Saving for ${entryForName}: the service charge, department charge and payments count for them, and they get the application.`
                  : "Pick a staff member to add a service for someone who isn't here."}
              </p>
            </div>
          )}
          {fromTask && (
            <div className="bg-indigo-50 p-4 rounded-lg border border-indigo-200 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-indigo-800">Service task: {fromTask.title}</p>
                <p className="text-sm text-indigo-900 mt-0.5">
                  {[fromTask.customer_name, fromTask.customer_phone, fromTask.service_label].filter(Boolean).join(' · ')}
                </p>
                {fromTask.description && <p className="text-xs text-indigo-800 mt-1 whitespace-pre-line">{fromTask.description}</p>}
                <p className="text-xs text-indigo-800 mt-1">When you save this entry, the task will be marked completed and linked to it.</p>
              </div>
              <button type="button" onClick={() => setFromTask(null)}
                      className="text-sm font-semibold text-indigo-800 underline underline-offset-2">
                Not for this task
              </button>
            </div>
          )}
          {fromLead && (
            <div className="bg-green-50 p-4 rounded-lg border border-green-200 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-green-800">Converting a WhatsApp lead</p>
                <p className="text-sm text-green-900 mt-0.5">
                  {fromLead.customer_name || 'Customer'} · {fromLead.phone}{fromLead.service ? ` · asked for ${fromLead.service}` : ''}
                </p>
                <p className="text-xs text-green-800 mt-1">When you save this entry, the lead will be marked Converted and linked to it.</p>
              </div>
              <button type="button" onClick={() => setFromLead(null)}
                      className="text-sm font-semibold text-green-800 underline underline-offset-2">
                Not converting this lead
              </button>
            </div>
          )}
          {tokenId && (
            <div className="bg-blue-50 p-4 rounded-lg border border-blue-200">
              <div className="flex items-start">
                <div className="bg-blue-100 p-2 rounded-md mt-0.5 mr-3">
                  <FiCheck className="h-5 w-5 text-blue-600" />
                </div>
                <p className="text-blue-800">
                  Working from token <span className="font-semibold">#{tokenId}</span> - Customer information has been pre-filled
                </p>
              </div>
            </div>
          )}

          {/* MAIN 2-COLUMN GRID */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            
            {/* LEFT COLUMN: CUSTOMER INFO & CART */}
            <div className="space-y-6">
              
              {/* 1. Customer Information */}
              <div className="bg-slate-50 p-5 rounded-xl border border-slate-200">
                <div className="flex items-center gap-2 mb-5">
                  <div className="bg-navy-500/10 p-2 rounded-lg">
                    <FiUser className="h-5 w-5 text-navy-700" />
                  </div>
                  <h3 className="text-lg font-semibold text-slate-800">Customer Information</h3>
                </div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      Customer Name <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <FiUser className="h-5 w-5 text-slate-400" />
                      </div>
                      <input
                        type="text"
                        name="customerName"
                        value={formData.customerName}
                        onChange={handleTopLevelChange}
                        required
                        className="w-full pl-10 pr-4 py-3 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-transparent"
                        placeholder="Full name"
                      />
                    </div>
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">
                      Phone Number <span className="text-rose-500">*</span>
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                        <FiPhone className="h-5 w-5 text-slate-400" />
                      </div>
                      <input
                        type="tel"
                        name="phone"
                        value={formData.phone}
                        onChange={handleTopLevelChange}
                        required
                        pattern="\+?[1-9]\d{1,14}"
                        className="w-full pl-10 pr-4 py-3 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30 focus:border-transparent"
                        placeholder="+91 XXXXXXXXXX"
                      />
                    </div>
                  </div>
                </div>
              </div>
                  
              {/* 2. DYNAMIC SERVICES ARRAY (THE CART) */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 mb-2">
                  <div className="bg-navy-500/10 p-2 rounded-lg"><FiCreditCard className="h-5 w-5 text-navy-700" /></div>
                  <h3 className="text-lg font-semibold text-slate-800">Service Cart</h3>
                </div>
                
                <AnimatePresence>
                  {(formData.services || []).map((svc, index) => {
                    const subcategories = categories.find(c => c.id === parseInt(svc.category))?.subcategories || [];
                    // Service-level + sub-category docs, each listed once (a doc can be on both).
                    const requiredDocs = collectRequiredDocuments(
                      categories.find(c => c.id === parseInt(svc.category)),
                      subcategories.find(s => s.id === parseInt(svc.subcategory))
                    );
                    const website = serviceOf(svc)?.website || null;

                    // ===== Tab state & counters =====
                    const paysBill = isBillService(serviceOf(svc)); // a paid bill has nothing to track
                    const activeTab = paysBill && svc.activeTab === 'tracking' ? 'service' : svc.activeTab || 'service';
                    const trackingFilledCount = [
                      svc.applicationNumber,
                      svc.aadhaar,
                      svc.email,
                      svc.assignedTo,
                      svc.estimatedDelivery,
                      svc.averageTime,
                      svc.priority !== 'medium' ? 1 : null,
                      svc.trackingStatusKey ? 1 : null,
                      svc.customerRemarks
                    ].filter(Boolean).length;
                    const statusIsActive = Boolean(svc.trackingStatusKey);
                    // Tracking details this service asks for (date of birth, ARN…)
                    const tFields = isEditMode ? [] : trackingFieldsFor(svc);
                    const tValues = trackingValuesFor(svc);
                    const entryDetailsMissing = missingTrackingFields(tFields, tValues, 'entry');
                    const hasAppNoField = tFields.some((f) => f.key === APPLICATION_NUMBER);

                    // 🔥 UI UPDATE: Hide the specific tabs during Edit mode
                    const tabDefs = [
                      { id: 'service',  label: 'Service',  icon: FiCreditCard, badge: null },
                      ...(!isEditMode && !paysBill ? [{ id: 'tracking', label: 'Tracking', icon: FiPackage, badge: trackingFilledCount || null, dot: statusIsActive, warn: entryDetailsMissing.length > 0 }] : []),
                      ...(!isEditMode ? [{ id: 'notes', label: 'Notes', icon: FiMessageCircle, badge: svc.initialNote ? 1 : null }] : []),
                      ...(!isEditMode ? [{ id: 'automations', label: 'Reminders', icon: FiZap, badge: svc.automations?.length || null }] : [])
                    ];

                    return (
                      <motion.div key={svc.id} initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }}
                        className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden relative">

                        {/* Compact Header */}
                        <div className="bg-slate-50 border-b border-slate-200 px-4 py-3 flex justify-between items-center">
                          <div className="flex items-center gap-3">
                            <span className="bg-navy-700 text-white h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold shadow-sm">{index + 1}</span>
                            <h4 className="font-semibold text-slate-800 text-sm">
                              {svc.category ? getCategoryName(svc.category) : 'Configure New Service'}
                            </h4>
                          </div>
                          <div className="flex items-center gap-2">
                            {/* Forms linked to this service in the File Repository (view-only, not part of the entry) */}
                            <ServiceFilesPopover
                              categoryId={svc.category}
                              fillValues={[
                                { label: 'Name', value: formData.customerName },
                                { label: 'Phone', value: formData.phone },
                                { label: 'Aadhaar', value: svc.aadhaar },
                                { label: 'Email', value: svc.email },
                                { label: 'Application no', value: svc.applicationNumber },
                              ]}
                            />
                            {!isEditMode && formData.services.length > 1 && (
                              <button type="button" onClick={() => removeServiceFromCart(index)} className="text-slate-400 hover:text-rose-500 hover:bg-rose-50 p-2.5 sm:p-1.5 rounded transition">
                                <FiTrash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* ===== TABS ===== */}
                        <div className="flex border-b border-slate-200 bg-white">
                          {tabDefs.map(tab => {
                            const Icon = tab.icon;
                            const isActive = activeTab === tab.id;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => handleCartChange(index, 'activeTab', tab.id)}
                                className={`relative flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition-colors border-b-2 ${
                                  isActive
                                    ? 'border-navy-700 text-navy-800 bg-navy-500/5'
                                    : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                                }`}
                              >
                                <Icon className={`h-3.5 w-3.5 ${isActive ? 'text-navy-700' : ''}`} />
                                <span>{tab.label}</span>
                                {tab.badge && (
                                  <span className={`inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[10px] font-bold ${
                                    isActive ? 'bg-navy-700 text-white' : 'bg-slate-200 text-slate-700'
                                  }`}>
                                    {tab.badge}
                                  </span>
                                )}
                                {tab.dot && !tab.badge && !tab.warn && (
                                  <span className="w-1.5 h-1.5 rounded-full bg-navy-500 animate-pulse"></span>
                                )}
                                {tab.warn && (
                                  <span className="w-2 h-2 rounded-full bg-amber-500" title="Details needed to save" aria-label="Details needed to save"></span>
                                )}
                              </button>
                            );
                          })}
                        </div>

                        {/* ===== TAB CONTENT ===== */}
                        <div className="p-4">

                          {/* ---------- SERVICE TAB (default) ---------- */}
                          {activeTab === 'service' && (
                            <div className="space-y-4">
                              {/* Selectors */}
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                  <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                                  <div className="relative">
                                    <select value={svc.category} onChange={(e) => handleCartChange(index, 'category', e.target.value)} required
                                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-sm bg-white appearance-none">
                                      <option value="">Select Category</option>
                                      {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                                    </select>
                                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2"><FiChevronDown className="text-slate-400"/></div>
                                  </div>
                                </div>
                                <div>
                                  <label className="block text-xs font-medium text-slate-700 mb-1">Subcategory *</label>
                                  <div className="relative">
                                    <select value={svc.subcategory} onChange={(e) => handleCartChange(index, 'subcategory', e.target.value)} required disabled={!svc.category}
                                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-sm bg-white appearance-none disabled:bg-slate-50">
                                      <option value="">Select Subcategory</option>
                                      {subcategories.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                    </select>
                                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2"><FiChevronDown className="text-slate-400"/></div>
                                  </div>
                                </div>
                              </div>

                              {/* Docs & Web */}
                              {(website || requiredDocs.length > 0) && (
                                <div className="bg-blue-50/50 p-3 rounded-lg border border-blue-100 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      printServiceChecklist({
                                        items: [{
                                          category: categories.find(c => c.id === parseInt(svc.category)),
                                          subcategory: subcategories.find(s => s.id === parseInt(svc.subcategory)) || null,
                                        }],
                                        customerName: formData.customerName,
                                        phone: formData.phone,
                                      }).catch(err => toast.error(err.message))
                                    }
                                    className="ml-auto inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2 py-1 font-medium text-blue-700 hover:bg-blue-50"
                                  >
                                    <FiPrinter className="h-3.5 w-3.5" /> Print checklist
                                  </button>
                                  {website && (
                                    <div className="flex items-center gap-1.5">
                                      <FiLink className="text-blue-500 shrink-0" />
                                      <a href={website} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline [overflow-wrap:anywhere]">{website}</a>
                                    </div>
                                  )}
                                  {requiredDocs.length > 0 && (
                                    <div className="flex items-start gap-1.5">
                                      <FiFileText className="text-navy-500 shrink-0 mt-0.5" />
                                      <div className="flex flex-wrap gap-2">
                                        <span className="font-semibold text-slate-700 mr-1">Required Docs:</span>
                                        {requiredDocs.map((name) => (
                                          <span key={name} className="inline-flex items-center gap-1 text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                                            <FiCheckCircle className="text-emerald-500 w-3 h-3" /> {name}
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* A bill (KSEB, tax, welfare payment): its own details */}
                              {!isEditMode && svc.subcategory && isBillService(serviceOf(svc)) && (
                                <BillFields
                                  key={`${svc.category}:${serviceOf(svc).billType || ""}`}
                                  service={serviceOf(svc)}
                                  subcategory={subcategories.find(s => String(s.id) === String(svc.subcategory))}
                                  phone={formData.phone}
                                  value={svc.bill}
                                  wanted={svc.wantedBill}
                                  showError={showTrackingFieldErrors}
                                  onAmount={(amount) => handleCartChange(index, 'departmentCharge', String(amount))}
                                  onChange={(bill) => handleCartChange(index, 'bill', bill)}
                                />
                              )}

                              {/* Financials */}
                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                <div>
                                  <label className="block text-xs font-medium text-slate-700 mb-1">Service (₹)</label>
                                  <input type="number" value={svc.serviceCharge} onChange={(e) => handleCartChange(index, 'serviceCharge', e.target.value)} min="0" step="0.01" required className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-sm" />
                                </div>
                                <div>
                                  <label className="block text-xs font-medium text-slate-700 mb-1">Dept (₹)</label>
                                  <input type="number" value={svc.departmentCharge} onChange={(e) => handleCartChange(index, 'departmentCharge', e.target.value)} min="0" step="0.01" required className="w-full px-3 py-2 border border-slate-300 rounded-lg text-base sm:text-sm" />
                                </div>
                                <div className="col-span-2 sm:col-span-1">
                                  <label className="block text-xs font-medium text-slate-700 mb-1">Total (₹)</label>
                                  <input type="text" value={svc.totalCharge} readOnly className="w-full px-3 py-2 bg-navy-500/5 border border-navy-500/15 font-bold text-navy-800 rounded-lg text-base sm:text-sm" />
                                </div>
                              </div>

                              {/* Expiry: worked out from the service's rule, or typed when the rule says so */}
                              {(() => {
                                const rule = expiryRuleFor(svc);
                                if (!ruleHasExpiry(rule)) return null;
                                const bill = isBillService(serviceOf(svc));
                                if (!isEditMode && followsBill(serviceOf(svc), svc.bill)) return null;
                                const auto = isAuto(rule);
                                // a saved bill's own date may differ from the service's rule
                                const billDate = isEditMode && auto && bill ? svc.expiryDate : '';
                                const date = billDate || expiryDateFor(svc);
                                const daysLeft = date ? Math.ceil((new Date(`${date}T00:00:00`) - new Date()) / 86400000) : null;
                                return (
                                  <div>
                                    <label className="block text-xs font-medium text-slate-700 mb-1">
                                      {bill ? dateLabel(serviceOf(svc)) : 'Service Expiry Date'}{auto ? '' : ' *'}
                                    </label>
                                    {auto ? (
                                      <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-base sm:text-sm text-slate-800">
                                        <FiCalendar className="h-4 w-4 text-slate-400 shrink-0" />
                                        <span className="font-medium">
                                          {date ? new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                                        </span>
                                        <span className="text-xs text-slate-500">· {billDate ? 'saved with this bill' : `${describeRule(rule)} (set automatically)`}</span>
                                      </div>
                                    ) : (
                                      <div className="relative">
                                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                                          <FiCalendar className="h-4 w-4 text-slate-400" />
                                        </div>
                                        <input type="date" value={svc.expiryDate} onChange={(e) => handleCartChange(index, 'expiryDate', e.target.value)} required
                                          className="w-full pl-9 pr-3 py-2 border border-slate-300 rounded-lg text-base sm:text-sm focus:ring-navy-500/30 focus:border-navy-500" />
                                      </div>
                                    )}
                                    {!auto && (
                                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5" role="group" aria-label="Quick expiry periods">
                                        {[1, 2, 3, 5].map((years) => {
                                          const quick = computeExpiry({ type: 'after', amount: years, unit: 'years' }, svc.appliedOn || todayIST());
                                          return (
                                            <button
                                              key={years}
                                              type="button"
                                              onClick={() => handleCartChange(index, 'expiryDate', quick)}
                                              className={`px-2 py-0.5 rounded-md border text-xs font-medium ${
                                                svc.expiryDate === quick
                                                  ? 'border-navy-500 bg-navy-500/10 text-navy-800'
                                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                              }`}
                                            >
                                              +{years} yr
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                    {daysLeft !== null && (
                                      <p className={`text-xs mt-1.5 font-medium ${daysLeft < 30 ? 'text-amber-600' : 'text-emerald-600'}`}>
                                        <FiClock className="inline mr-1" />
                                        {daysLeft} days remaining
                                      </p>
                                    )}
                                  </div>
                                );
                              })()}

                              {/* Details for tracking that this service needs at entry are asked in the Tracking tab */}
                              {!isEditMode && entryDetailsMissing.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleCartChange(index, 'activeTab', 'tracking')}
                                  className="w-full flex items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-left text-xs font-medium text-amber-900 hover:bg-amber-100"
                                >
                                  <span>Add {entryDetailsMissing.map((f) => f.label).join(', ')} in the Tracking tab (needed to save)</span>
                                  <span aria-hidden="true">→</span>
                                </button>
                              )}

                              {/* Tab hint when empty */}
                              {(!isEditMode && !paysBill && trackingFilledCount === 0) && (
                                <button
                                  type="button"
                                  onClick={() => handleCartChange(index, 'activeTab', 'tracking')}
                                  className="w-full text-left text-xs text-slate-400 hover:text-navy-700 flex items-center justify-center gap-1 py-1 transition-colors"
                                >
                                  <FiPackage className="h-3 w-3" />
                                  <span>Optional: add tracking / fulfillment details →</span>
                                </button>
                              )}
                            </div>
                          )}

                          {/* ---------- TRACKING TAB ---------- */}
                          {activeTab === 'tracking' && !isEditMode && (
                            <div className="space-y-3">
                              {tFields.length > 0 && (
                                <div className="rounded-lg border border-navy-100 bg-navy-50/40 p-3">
                                  <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                                    <FiPackage className="h-3.5 w-3.5" /> Details for tracking
                                    <span className="font-normal text-slate-500">· needed to follow it up on the portal</span>
                                  </p>
                                  <TrackingFieldsInputs
                                    fields={tFields}
                                    values={tValues}
                                    requiredNow="entry"
                                    idPrefix={`tf-${svc.id}`}
                                    highlight={showTrackingFieldErrors ? entryDetailsMissing.map((f) => f.key) : []}
                                    onChange={(key, value) => {
                                      if (key === APPLICATION_NUMBER) handleCartChange(index, 'applicationNumber', value);
                                      else handleCartChange(index, 'trackingValues', { ...(svc.trackingValues || {}), [key]: value });
                                    }}
                                  />
                                  {hasAppNoField && <NumberWarning serviceId={svc.category} subcategoryId={svc.subcategory} number={svc.applicationNumber} />}
                                </div>
                              )}
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                {/* Application No (full width so long numbers stay readable).
                                    Hidden when the service has its own application-number field above. */}
                                {!hasAppNoField && (
                                <div className="md:col-span-3">
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide">Application No.</label>
                                  <ApplicationNumberField
                                    mode="form"
                                    value={svc.applicationNumber}
                                    placeholder="Type or paste the application number"
                                    onChange={(v) => handleCartChange(index, 'applicationNumber', v)}
                                  />
                                  <NumberWarning serviceId={svc.category} subcategoryId={svc.subcategory} number={svc.applicationNumber} />
                                </div>
                                )}

                                {/* Aadhaar */}
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide">Aadhaar</label>
                                  <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                      <FiCreditCard className="h-3.5 w-3.5 text-slate-400" />
                                    </div>
                                    <input type="text" inputMode="numeric" placeholder="12-digit Aadhaar"
                                      value={svc.aadhaar}
                                      onChange={(e) => handleCartChange(index, 'aadhaar', e.target.value)}
                                      maxLength="12"
                                      className={`w-full pl-8 pr-12 py-2 text-xs border rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm ${
                                        svc.aadhaar && !/^\d{12}$/.test(svc.aadhaar) ? 'border-rose-300 focus:border-rose-500' : 'border-slate-300 focus:border-navy-500'
                                      }`} />
                                    <span className={`absolute inset-y-0 right-2 flex items-center text-[10px] font-medium ${
                                      svc.aadhaar?.length === 12 ? 'text-emerald-600' : 'text-slate-400'
                                    }`}>{svc.aadhaar?.length || 0}/12</span>
                                  </div>
                                </div>

                                {/* Email */}
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide">Email</label>
                                  <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                      <FiMail className="h-3.5 w-3.5 text-slate-400" />
                                    </div>
                                    <input type="email" placeholder="customer@email.com"
                                      value={svc.email}
                                      onChange={(e) => handleCartChange(index, 'email', e.target.value)}
                                      className={`w-full pl-8 pr-3 py-2 text-xs border rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm ${
                                        svc.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(svc.email) ? 'border-rose-300 focus:border-rose-500' : 'border-slate-300 focus:border-navy-500'
                                      }`} />
                                  </div>
                                </div>

                                {/* Assign To */}
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide">Assign To</label>
                                  <select value={svc.assignedTo}
                                    onChange={(e) => handleCartChange(index, 'assignedTo', e.target.value)}
                                    className="w-full px-3 py-2 text-base sm:text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm">
                                    <option value="">Unassigned Staff</option>
                                    {staffList.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
                                  </select>
                                </div>

                                {/* Est Delivery */}
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide">Est. Delivery</label>
                                  <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                      <FiCalendar className="h-3.5 w-3.5 text-slate-400" />
                                    </div>
                                    <input type="date" value={svc.estimatedDelivery}
                                      onChange={(e) => handleCartChange(index, 'estimatedDelivery', e.target.value)}
                                      className="w-full pl-8 pr-3 py-2 text-base sm:text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm text-slate-700" />
                                  </div>
                                </div>

                                {/* Avg Time */}
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide">Avg. Time</label>
                                  <div className="relative">
                                    <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                      <FiClock className="h-3.5 w-3.5 text-slate-400" />
                                    </div>
                                    <input type="text" placeholder="e.g., 7 days"
                                      value={svc.averageTime}
                                      onChange={(e) => handleCartChange(index, 'averageTime', e.target.value)}
                                      className="w-full pl-8 pr-3 py-2 text-base sm:text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm" />
                                  </div>
                                </div>

                                {/* Priority */}
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide flex items-center gap-1">
                                    <FiFlag className="h-3 w-3" /> Priority
                                  </label>
                                  <select value={svc.priority}
                                    onChange={(e) => handleCartChange(index, 'priority', e.target.value)}
                                    className={`w-full px-3 py-2 text-xs border rounded-md focus:ring-2 focus:ring-navy-500/30 shadow-sm font-medium ${
                                      svc.priority === 'high' ? 'border-rose-200 bg-rose-50 text-rose-700' :
                                      svc.priority === 'low' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' :
                                      'border-amber-200 bg-amber-50 text-amber-700'
                                    }`}>
                                    <option value="low">Low</option>
                                    <option value="medium">Medium</option>
                                    <option value="high">High</option>
                                  </select>
                                </div>

                                {/* Status: this service's own list (Service Management → Statuses) */}
                                {(() => {
                                  const cat = categories.find(c => String(c.id) === String(svc.category));
                                  const sub = cat?.subcategories?.find(x => String(x.id) === String(svc.subcategory));
                                  const statusOptions = resolveStatusList(cat?.status_list, sub?.status_list);
                                  const chosen = statusOptions.find(o => o.key === svc.trackingStatusKey) || statusOptions[0];
                                  const st = stageStyle(chosen?.stage);
                                  return (
                                    <div className="md:col-span-2">
                                      <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide flex items-center gap-1">
                                        <FiActivity className="h-3 w-3" /> Status
                                      </label>
                                      <div className="relative">
                                        <span className={`absolute left-3 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full pointer-events-none z-10 ${st.dot}`} />
                                        <select value={svc.trackingStatusKey || ''}
                                          onChange={(e) => handleCartChange(index, 'trackingStatusKey', e.target.value)}
                                          className={`w-full pl-7 pr-8 py-2 text-xs border rounded-md focus:ring-2 focus:ring-navy-500/30 shadow-sm font-medium appearance-none ${st.bg} ${st.color} ${st.border}`}>
                                          {statusOptions.map((opt, oi) => (
                                            <option key={opt.key} value={oi === 0 ? '' : opt.key}>{opt.label}</option>
                                          ))}
                                        </select>
                                        <FiChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400 pointer-events-none" />
                                      </div>
                                    </div>
                                  );
                                })()}
                              </div>

                              {/* Customer Remarks */}
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1 uppercase tracking-wide flex items-center gap-1">
                                  <FiMessageCircle className="h-3 w-3" /> Customer Remarks <span className="text-slate-400 normal-case font-normal">(sent via WhatsApp)</span>
                                </label>
                                <textarea rows="2" placeholder="Remarks visible to customer..."
                                  value={svc.customerRemarks}
                                  onChange={(e) => handleCartChange(index, 'customerRemarks', e.target.value)}
                                  className="w-full px-3 py-2 text-base sm:text-xs border border-slate-300 rounded-md focus:ring-2 focus:ring-navy-500/30 bg-white shadow-sm resize-none" />
                              </div>

                              {/* Quick "Clear all" link */}
                              {trackingFilledCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    ['applicationNumber','estimatedDelivery','averageTime','assignedTo','aadhaar','email','customerRemarks'].forEach(f => handleCartChange(index, f, ''));
                                    handleCartChange(index, 'priority', 'medium');
                                    handleCartChange(index, 'trackingStatusKey', '');
                                  }}
                                  className="text-[11px] text-slate-400 hover:text-rose-600 flex items-center gap-1 transition-colors"
                                >
                                  <FiTrash2 className="h-3 w-3" /> Clear all tracking fields
                                </button>
                              )}
                            </div>
                          )}

                          {/* ---------- NOTES TAB (hidden in edit mode) ---------- */}
                          {activeTab === 'notes' && !isEditMode && (
                            <div className="space-y-3">
                              <div className="flex items-center gap-2">
                                <FiMessageCircle className="text-navy-500 h-4 w-4" />
                                <span className="text-sm font-semibold text-slate-800">Internal Note & Task</span>
                              </div>

                              <MentionsInput
                                value={svc.initialNote}
                                onChange={(e, nv, nt, ma) => handleNoteMentionChangeCart(index, e, nv, nt, ma)}
                                className="mentions-input text-sm"
                                placeholder="Write an internal note... Type @ to assign staff members"
                                style={{
                                  control: { backgroundColor: 'var(--ui-card, #fff)', border: '1px solid var(--ui-line, #e2e8f0)', borderRadius: '0.5rem', minHeight: '60px', overflow: 'hidden' },
                                  highlighter: { padding: '0.65rem', boxSizing: 'border-box', margin: 0, lineHeight: 1.5 },
                                  input: { padding: '0.65rem', border: 'none', outline: 'none', boxSizing: 'border-box', height: '100%', margin: 0, lineHeight: 1.5 },
                                  suggestions: { list: { backgroundColor: 'var(--ui-card, white)', border: '1px solid var(--ui-line, #e2e8f0)', zIndex: 100, borderRadius: '0.5rem' }, item: { padding: '5px 10px', borderBottom: '1px solid var(--ui-line, #f1f5f9)' } }
                                }}
                              >
                                <Mention trigger="@" data={fetchStaffSuggestions} markup="@[__display__](__id__)" displayTransform={(id, d) => `@${d}`}
                                  renderSuggestion={(suggestion, search, highlightedDisplay) => (<div className="flex items-center gap-2"><FiUser className="text-navy-500 h-3 w-3"/>{highlightedDisplay}</div>)} />
                              </MentionsInput>

                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <select value={svc.initialNoteVisibility} onChange={(e) => handleCartChange(index, 'initialNoteVisibility', e.target.value)}
                                  className="text-base sm:text-xs bg-white border border-slate-300 rounded px-2 py-1.5 text-slate-700 shadow-sm">
                                  <option value="centre">🏢 Centre View</option>
                                  <option value="private">🔒 Private</option>
                                  <option value="mentioned_only">👥 Mentions Only</option>
                                </select>
                                <label className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded shadow-sm border transition ${
                                    svc.initialNote?.trim()
                                      ? 'cursor-pointer text-navy-800 bg-white border-navy-500/20 hover:bg-navy-500/5'
                                      : 'cursor-not-allowed text-slate-400 bg-slate-50 border-slate-200'
                                  }`}
                                    title={svc.initialNote?.trim() ? '' : 'Write a note first'}>
                                    <input type="checkbox"
                                      checked={svc.createTask}
                                      disabled={!svc.initialNote?.trim()}
                                      onChange={(e) => handleCartChange(index, 'createTask', e.target.checked)}
                                      className="rounded text-navy-700" />
                                    Convert to Task
                                </label>
                              </div>

                              {svc.createTask && (
                                <div className="bg-navy-500/5 p-3 rounded-lg border border-navy-500/15 space-y-3">
                                  <input type="text" value={svc.taskTitle} onChange={(e) => handleCartChange(index, 'taskTitle', e.target.value)} placeholder="Task Title *" required
                                    className="w-full px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-md focus:ring-navy-500/30" />
                                  <div className="grid grid-cols-2 gap-2">
                                    <select value={svc.taskAssignee} onChange={(e) => handleCartChange(index, 'taskAssignee', e.target.value)} required
                                      className="w-full px-3 py-2 text-base sm:text-sm border border-slate-300 rounded-md bg-white">
                                      <option value="">Assign To *</option>
                                      {staffList.map(s => <option key={s.id} value={s.id}>{s.display}</option>)}
                                    </select>
                                    <DatePicker selected={svc.taskDueDate} onChange={(date) => handleCartChange(index, 'taskDueDate', date)} placeholderText="Due Date"
                                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md" minDate={new Date()} dateFormat="dd/MM/yyyy" />
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* ---------- AUTOMATIONS TAB (hidden in edit mode) ---------- */}
                          {activeTab === 'automations' && !isEditMode && (
                            <AutomationBuilder
                              value={svc.automations || []}
                              onChange={(next) => handleCartChange(index, 'automations', next)}
                              presets={automationPresets}
                              categoryId={svc.category}
                              subcategoryId={svc.subcategory}
                              staffList={staffList}
                              suggestedDocs={getSuggestedDocs(svc.category, svc.subcategory)}
                              customerName={formData.customerName}
                              serviceName={getServiceLabel(svc.category, svc.subcategory)}
                              defaultAssignee={svc.assignedTo || userId}
                              showErrors={showAutomationErrors}
                            />
                          )}
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>

                {/* ADD ANOTHER SERVICE BUTTON */}
                {!isEditMode && (
                  <button type="button" onClick={addServiceToCart} className="w-full py-3 border-2 border-dashed border-navy-500/20 rounded-xl text-navy-700 font-semibold hover:bg-navy-500/5 hover:border-navy-500/30 transition flex items-center justify-center gap-2 shadow-sm">
                    <FiPlus className="h-5 w-5" /> Add Another Service for this Customer
                  </button>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: PAYMENT DETAILS */}
            <div>
              <div className="bg-slate-50 p-5 rounded-xl border border-slate-200 h-full flex flex-col">
                <div className="flex justify-between items-center mb-5">
                  <div className="flex items-center gap-2">
                    <div className="bg-navy-500/10 p-2 rounded-lg">
                      <FiDollarSign className="h-5 w-5 text-navy-700" />
                    </div>
                    <h3 className="text-lg font-semibold text-slate-800">Payment Details</h3>
                  </div>
                  <button
                    type="button"
                    onClick={addPayment}
                    disabled={isEditMode}
                    className={`flex items-center gap-1 px-3 py-2 rounded-lg text-sm transition-colors
                      ${isEditMode
                        ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                        : 'bg-navy-700 text-white hover:bg-navy-800'}
                    `}
                  >
                    <FiPlus className="h-4 w-4" />
                    Add Payment
                  </button>
                </div>
                
                <div>
                  {isEditMode && (
                    <div className="mb-3 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                      ⚠️ Payments are locked during edit to protect accounting records.
                    </div>
                  )}
                </div>
                
                <div className="flex-grow space-y-4">
                  {formData.payments.length === 0 ? (
                    <div className="bg-slate-100 border-2 border-dashed border-slate-300 rounded-xl p-8 text-center h-full flex flex-col justify-center">
                      <FiCreditCard className="mx-auto h-12 w-12 text-slate-400 mb-3" />
                      <p className="text-slate-600 font-medium">No payments added</p>
                      <p className="text-slate-500 text-sm mt-1">Add your first payment method</p>
                    </div>
                  ) : (
                    (formData.payments || []).map((payment, index) => (
                      <div key={index} className="bg-white p-4 rounded-xl border border-slate-200 relative">
                        <div className="absolute top-3 right-3">
                          <button
                            type="button"
                            onClick={() => removePayment(index)}
                            disabled={isEditMode}
                            className={`transition-colors
                              ${isEditMode
                                ? 'text-slate-300 cursor-not-allowed'
                                : 'text-slate-400 hover:text-rose-500'}
                            `}
                          >
                            <FiTrash2 className="h-5 w-5" />
                          </button>
                        </div>
                        
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-sm font-medium text-slate-700 mb-2">
                              Payment Method <span className="text-rose-500">*</span>
                            </label>
                            <select
                              value={payment.method}
                              disabled={isEditMode}
                              onChange={(e) => handlePaymentChange(index, 'method', e.target.value)}
                              className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30 text-base sm:text-sm"
                            >
                              <option value="cash">Cash</option>
                              <option value="wallet">Digital Wallet</option>
                            </select>
                          </div>
                          
                          <div>
                            <label className="block text-sm font-medium text-slate-700 mb-2">
                              Wallet <span className="text-rose-500">*</span>
                            </label>
                            <select
                              value={payment.wallet}
                              disabled={isEditMode}
                              onChange={(e) => handlePaymentChange(index, 'wallet', e.target.value)}
                              className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30 text-base sm:text-sm"
                            >
                              <option value="">Select wallet</option>
                              {(payment.method === 'cash' ? wallets.offline : wallets.online).map(wallet => (
                                <option key={wallet.id} value={String(wallet.id)}>
                                  {wallet.name} (₹{wallet.balance})
                                </option>
                              ))}
                            </select>
                          </div>
                          
                          <div>
                            <label className="block text-sm font-medium text-slate-700 mb-2">
                              Amount (₹) <span className="text-rose-500">*</span>
                            </label>
                            <div className="relative">
                              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                                <FiDollarSign className="h-4 w-4 text-slate-400" />
                              </div>
                              <input
                                type="number"
                                value={payment.amount}
                                disabled={isEditMode}
                                onChange={(e) => handlePaymentChange(index, 'amount', e.target.value)}
                                required
                                min="0"
                                step="0.01"
                                className="w-full pl-9 pr-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30 text-base sm:text-sm"
                                placeholder="0.00"
                              />
                            </div>
                          </div>
                          
                          <div>
                            <label className="block text-sm font-medium text-slate-700 mb-2">
                              Status <span className="text-rose-500">*</span>
                            </label>
                            <select
                              value={payment.status}
                              disabled={isEditMode}
                              onChange={(e) => handlePaymentChange(index, 'status', e.target.value)}
                              className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30 text-base sm:text-sm"
                            >
                              {paymentStatusOptions.map(option => (
                                <option key={option.id} value={option.id}>
                                  {option.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* UPI payments the companion phone caught in this wallet */}
                        {!isEditMode && payment.status === 'received' && (() => {
                          const w = [...wallets.offline, ...wallets.online].find(x => String(x.id) === String(payment.wallet));
                          if (!isUpiWallet(w)) return null;
                          return (
                            <React.Suspense fallback={null}>
                              <UpiPaymentPicker
                                walletId={w.id}
                                walletName={w.name}
                                amount={payment.amount}
                                selected={payment.upiCreditIds || []}
                                onChange={(ids, total) => setFormData(prev => {
                                  const list = [...prev.payments];
                                  const cur = list[index];
                                  if (!cur) return prev;
                                  const next = { ...cur, upiCreditIds: ids };
                                  if (ids.length && !(parseFloat(cur.amount) > 0)) next.amount = String(total);
                                  list[index] = next;
                                  return { ...prev, payments: list };
                                })}
                              />
                            </React.Suspense>
                          );
                        })()}
                      </div>
                    ))
                  )}
                </div>
                
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6 p-4 bg-white rounded-xl border border-slate-200 shadow-sm">
                  <div className="space-y-1"><p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">Grand Total</p><p className="text-2xl font-black text-slate-900">₹{grandTotal.toFixed(2)}</p></div>
                  <div className="space-y-1"><p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">Paid Amount</p><p className="text-2xl font-black text-emerald-600">₹{paidAmount.toFixed(2)}</p></div>
                  <div className="space-y-1"><p className="text-xs text-slate-500 uppercase tracking-wider font-semibold">Pending</p><p className="text-2xl font-black text-amber-500">₹{pendingAmount.toFixed(2)}</p></div>
                  <div className="bg-rose-50 -m-4 p-4 rounded-r-xl border-l border-rose-100 flex flex-col justify-center"><p className="text-xs text-rose-600 uppercase tracking-wider font-semibold">Balance Due</p><p className="text-2xl font-black text-rose-600">₹{balanceAmount.toFixed(2)}</p></div>
                </div>
              </div>
            </div>
            
          </div>

          {/* ACTION BUTTONS */}
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end mt-2 gap-3 sm:gap-4 [&>button]:justify-center">
            <button
              type="button"
              onClick={() => {
                setFormData({
                  tokenId: '',
                  customerName: '',
                  phone: '',
                  status: 'pending',
                  payments: [],
                  services: [createEmptyService()]
                });
                setEditingEntryId(null);
              }}
              className="px-6 py-3 bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 transition-colors flex items-center gap-2"
            >
              <FiX className="h-5 w-5" />
              Cancel
            </button>
            <button
              type="button"
              onClick={openInvoiceModal}
              className="px-4 py-3 bg-teal-600 text-white rounded-lg hover:bg-teal-700 flex items-center gap-2 shadow-md"
            >
              <FiFileText className="h-5 w-5" />
              Preview Invoice
            </button>
            <button
              type="button"
              onClick={() => {
                const items = formData.services.filter(s => s.category).map(s => {
                  const category = categories.find(c => c.id === parseInt(s.category));
                  return { category, subcategory: category?.subcategories?.find(x => x.id === parseInt(s.subcategory)) || null };
                });
                printServiceChecklist({ items, customerName: formData.customerName, phone: formData.phone })
                  .catch(err => toast.error(err.message));
              }}
              className="px-4 py-3 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-2"
            >
              <FiPrinter className="h-5 w-5" /> Print Doc Checklist
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-3 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors flex items-center gap-2 shadow-md hover:shadow-lg disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting ? (
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
              ) : (
                <FiCheckCircle className="h-5 w-5" />
              )}
              {submitting ? 'Saving...' : editingEntryId ? 'Update Service Entry' : 'Submit Service Entry'}
            </button>
          </div>
        </form>
      </motion.div>

      {/* ========== UPGRADED NOTES SECTION (EDIT MODE ONLY) ========== */}
      {isEditMode && editingEntryId && (
        <div className="mb-8 transition-all duration-300">
          <div className="bg-gradient-to-r from-navy-500/5 to-white rounded-xl p-5 border border-navy-500/15 shadow-sm">
            <div className="flex items-center gap-2 mb-4">
              <div className="bg-navy-500/10 p-2 rounded-lg">
                <FiMessageCircle className="h-5 w-5 text-navy-700" />
              </div>
              <h3 className="text-lg font-semibold text-slate-800">Service Notes & Comments</h3>
              <span className="ml-auto text-xs text-slate-400 bg-white px-2 py-1 rounded-full shadow-sm">
                Real-time updates
              </span>
            </div>
            <NotesPanel
              contextType="service_entry"
              contextId={editingEntryId}
              embedded={true}
              showHeader={false}
            />
          </div>

          <div className="mt-4 bg-white rounded-xl p-5 border border-slate-200 shadow-sm">
            <ScheduledActionsPanel
              serviceEntryId={editingEntryId}
              categoryId={formData.services[0]?.category}
              subcategoryId={formData.services[0]?.subcategory}
              customerName={formData.customerName}
              serviceName={getServiceLabel(formData.services[0]?.category, formData.services[0]?.subcategory)}
              staffList={staffList}
              suggestedDocs={getSuggestedDocs(formData.services[0]?.category, formData.services[0]?.subcategory)}
              presets={automationPresets}
              defaultAssignee={userId}
            />
          </div>
        </div>
      )}

      {/* ========== TODAY'S SERVICE ENTRIES TABLE ========== */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-5">
          <h3 className="text-lg font-semibold text-slate-900">Today's Service Entries</h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="text-sm text-slate-500">
              {visibleEntries.length !== serviceEntries.length
                ? `${visibleEntries.length} of ${serviceEntries.length} records`
                : `${serviceEntries.length} records`}
            </div>
            <Link
              to="/dashboard/staff/all-entries"
              className="text-navy-700 hover:text-navy-800 text-sm font-medium flex items-center gap-2"
            >
              <FiLink className="h-4 w-4" />
              View All Entries
            </Link>
          </div>
        </div>
        
        {isAdminUser && serviceEntries.length > 0 && (
          <AdminMoneyFilter
            entries={serviceEntries}
            filtered={visibleEntries}
            selStaff={moneyStaff}
            setSelStaff={setMoneyStaff}
            selWallet={moneyWallet}
            setSelWallet={setMoneyWallet}
          />
        )}

        {visibleEntries.length === 0 ? (
          <div className="bg-slate-50 border-2 border-dashed border-slate-200 rounded-xl p-8 text-center">
            <FiEye className="mx-auto h-12 w-12 text-slate-400 mb-3" />
            <p className="text-slate-600 font-medium">
              {serviceEntries.length > 0 ? 'No entries match the staff / wallet filter' : 'No service entries found for today'}
            </p>
            <p className="text-slate-500 text-sm mt-1">
              {serviceEntries.length > 0 ? 'Change or clear the filter above' : "Today's submitted service entries will appear here"}
            </p>
          </div>
        ) : (
          <>
          {/* Phones: one card per entry */}
          <div className="md:hidden space-y-3">
            {visibleEntries.map((entry) => {
              const deptTx = entry.departmentChargeTransaction;
              const serviceTx = entry.serviceChargeTransaction;
              const safePayments = getLatestTransactions(entry.payments || []);
              const statusDisplay = getServiceStatusDisplay(entry.status);
              const hasMoneyLines = (deptTx && deptTx.id && !deptTx.is_reversal) || (serviceTx && serviceTx.id && !serviceTx.is_reversal) || safePayments.length > 0;

              return (
                <div key={entry.id} className="rounded-2xl border border-slate-200 bg-white shadow-sm p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-slate-400 font-medium">{entry.tokenId ? `#${entry.tokenId}` : 'No token'}</div>
                      <div className="font-semibold text-slate-900 flex items-center gap-2 flex-wrap">
                        <span className="break-words">{entry.customerName}</span>
                        {entry.notes_count > 0 && (
                          <span className="inline-flex items-center gap-1 bg-navy-500/5 text-navy-700 text-xs font-bold px-2 py-0.5 rounded-full border border-navy-500/15">
                            <FiMessageCircle className="h-3 w-3" />
                            {entry.notes_count}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500"><CustomerPhone phone={entry.phone} name={entry.customerName} className="hover:text-navy-700 hover:underline" /></div>
                      {(userRole === 'admin' || userRole === 'superadmin') && (
                        <div className="text-xs text-slate-500 mt-0.5">Staff: <span className="font-medium text-slate-700"><StaffName id={entry.staffId} name={entry.staffName} fallback="Unknown" /></span></div>
                      )}
                    </div>
                    <span className={`flex-shrink-0 px-2.5 py-1 text-xs font-medium rounded-full ${statusDisplay.color}`}>
                      {statusDisplay.name}
                    </span>
                  </div>

                  <div className="mt-2 text-sm">
                    <span className="font-semibold text-slate-900">{getCategoryName(entry.category)}</span>
                    <span className="text-slate-500"> · {getSubcategoryName(entry.category, entry.subcategory)}</span>
                  </div>
                  {entry.expiryDate && entry.expiryDate !== 'N/A' && (
                    <div className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 text-navy-700 text-xs font-medium border border-slate-200">
                      <FiCalendar className="h-3 w-3" />
                      Exp: {new Date(entry.expiryDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                    </div>
                  )}

                  {hasMoneyLines && (
                    <div className="mt-3 rounded-xl bg-slate-50 border border-slate-100 divide-y divide-slate-100">
                      {deptTx && deptTx.id && !deptTx.is_reversal && (
                        <MobileMoneyLine
                          label="Dept:"
                          amount={`₹${Number(deptTx.amount).toFixed(2)}`}
                          textClass="text-rose-600"
                          edited={correctionStatus[deptTx.id]?.corrections_used > 0}
                          onHistory={() => viewTransactionHistory(deptTx.id, 'department_charge')}
                          onCorrect={canCorrectTransaction(deptTx, entry, 'department_charge') ? () => openCorrectionModal(deptTx, entry, 'department_charge') : null}
                          disabled={deptTx.is_reversal}
                        />
                      )}
                      {serviceTx && serviceTx.id && !serviceTx.is_reversal && (
                        <MobileMoneyLine
                          label="Service:"
                          amount={`₹${Number(serviceTx.amount).toFixed(2)}`}
                          textClass="text-rose-600"
                          edited={correctionStatus[serviceTx.id]?.corrections_used > 0}
                          onHistory={() => viewTransactionHistory(serviceTx.id, 'service_charge')}
                          onCorrect={canCorrectTransaction(serviceTx, entry, 'service_charge') ? () => openCorrectionModal(serviceTx, entry, 'service_charge') : null}
                          disabled={serviceTx.is_reversal}
                        />
                      )}
                      {safePayments.map((payment, idx) => {
                        const correctionId = payment.transaction_id || payment.id;
                        return (
                          <MobileMoneyLine
                            key={idx}
                            label={`${getWalletName(payment.wallet)}:`}
                            amount={`₹${Number(payment.amount).toFixed(2)}`}
                            note={`(${payment.status})`}
                            textClass="text-slate-700"
                            edited={correctionStatus[correctionId]?.corrections_used > 0}
                            onHistory={() => viewTransactionHistory(correctionId, 'payment')}
                            onCorrect={canCorrectTransaction(payment, entry, 'payment') && payment.status === 'received' ? () => openCorrectionModal(payment, entry, 'payment') : null}
                            disabled={payment.is_reversal}
                          />
                        );
                      })}
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <div className="text-xs text-slate-400">Total</div>
                      <div className="text-lg font-bold text-slate-900">₹{entry.totalCharge.toFixed(2)}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => setSelectedEntry(entry)} className="px-4 py-2 min-h-[40px] rounded-lg bg-navy-700 text-white text-sm font-medium hover:bg-navy-800">
                        View
                      </button>
                      {isToday(entry.created_at) && (!entry.is_edited || userRole === 'admin' || userRole === 'superadmin') && (
                        <button
                          type="button"
                          onClick={() => handleEditEntry(entry)}
                          className={`px-4 py-2 min-h-[40px] rounded-lg text-sm font-medium ${entry.is_edited ? 'bg-amber-50 text-amber-700 hover:bg-amber-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}
                        >
                          Edit
                        </button>
                      )}
                      {isToday(entry.created_at) && entry.is_edited && isStaffRole && (
                        <span className="px-2 py-1 text-xs font-medium rounded-full bg-slate-200 text-slate-700">
                          Edited
                        </span>
                      )}
                      {(userRole === 'admin' || userRole === 'superadmin') && (
                        <button
                          type="button"
                          onClick={() => setDeleteDialog({ isOpen: true, entryId: entry.id, loading: false })}
                          className="p-2.5 min-h-[40px] rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100"
                          aria-label="Delete this entry completely"
                        >
                          <FiTrash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tablets and computers: the table */}
          <div className="hidden md:block overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">#</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Token ID</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Customer</th>
                  
                  {(userRole === 'admin' || userRole === 'superadmin') && (
                    <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Staff</th>
                  )}
                  
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Service</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Total</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Transactions</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-slate-200">
                {visibleEntries.map((entry, index) => {
                  const deptTx = entry.departmentChargeTransaction;
                  const serviceTx = entry.serviceChargeTransaction;
                  const safePayments = getLatestTransactions(entry.payments || []);
                  
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                      <td className="px-4 py-4 whitespace-nowrap text-sm text-slate-500 font-medium">
                        {index + 1}
                      </td>

                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-slate-900">
                        {entry.tokenId ? `#${entry.tokenId}` : 'N/A'}
                      </td>

                      <td className="px-6 py-4 text-sm text-slate-900">
                        <div className="font-medium flex items-center gap-2">
                          <span className="whitespace-normal break-words min-w-[110px] max-w-[200px]">
                            {entry.customerName}
                          </span>
                          
                          {entry.notes_count > 0 && (
                            <span 
                              className="inline-flex items-center gap-1 bg-navy-500/5 text-navy-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-navy-500/15 flex-shrink-0 cursor-help transition-all hover:bg-navy-500/10"
                              title={`${entry.notes_count} note(s) attached. Click details to view.`}
                            >
                              <FiMessageCircle className="h-3 w-3" />
                              {entry.notes_count}
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 mt-0.5"><CustomerPhone phone={entry.phone} name={entry.customerName} className="hover:text-navy-700 hover:underline" /></div>
                      </td>

                      {(userRole === 'admin' || userRole === 'superadmin') && (
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-600 font-medium">
                          <StaffName id={entry.staffId} name={entry.staffName} fallback="Unknown" />
                        </td>
                      )}

                      <td className="px-6 py-4 text-sm">
                        <div className="font-semibold text-slate-900">{getCategoryName(entry.category)}</div>
                        <div className="text-slate-500 mb-1.5">{getSubcategoryName(entry.category, entry.subcategory)}</div>
                        {entry.expiryDate && entry.expiryDate !== 'N/A' && (
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-xs font-medium border border-blue-100">
                            <FiCalendar className="h-3 w-3" /> 
                            Exp: {new Date(entry.expiryDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-slate-900">
                        ₹{entry.totalCharge.toFixed(2)}
                       </td>
                      <td className="px-6 py-4 text-sm text-slate-500 min-w-[230px] max-w-xs">
                        <div className="space-y-2">
                          {deptTx && deptTx.id && !deptTx.is_reversal && (
                            <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-rose-600">
                                  <FiTrendingDown className="inline h-3 w-3 mr-1" />
                                  Dept: ₹{Number(deptTx.amount).toFixed(2)}
                                </span>
                                {correctionStatus[deptTx.id]?.corrections_used > 0 && (
                                  <span className="px-1.5 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-700 flex items-center gap-0.5">
                                    <FiRotateCcw className="h-3 w-3" />
                                    Edited
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => viewTransactionHistory(deptTx.id, 'department_charge')}
                                  className="text-slate-400 hover:text-navy-700 p-0.5 rounded"
                                  title="View correction history"
                                >
                                  <FiHistory className="h-3.5 w-3.5" />
                                </button>
                                {canCorrectTransaction(deptTx, entry, 'department_charge') && (
                                  <button
                                    onClick={() => openCorrectionModal(deptTx, entry, 'department_charge')}
                                    className="text-amber-500 hover:text-amber-700 p-0.5 rounded"
                                    title="Correct department charge"
                                    disabled={deptTx.is_reversal}
                                  >
                                    <FiEdit3 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {serviceTx && serviceTx.id && !serviceTx.is_reversal && (
                            <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-100">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-rose-600">
                                  <FiTrendingDown className="inline h-3 w-3 mr-1" />
                                  Service: ₹{Number(serviceTx.amount).toFixed(2)}
                                </span>
                                {correctionStatus[serviceTx.id]?.corrections_used > 0 && (
                                  <span className="px-1.5 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-700 flex items-center gap-0.5">
                                    <FiRotateCcw className="h-3 w-3" />
                                    Edited
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => viewTransactionHistory(serviceTx.id, 'service_charge')}
                                  className="text-slate-400 hover:text-navy-700 p-0.5 rounded"
                                  title="View correction history"
                                >
                                  <FiHistory className="h-3.5 w-3.5" />
                                </button>
                                {canCorrectTransaction(serviceTx, entry, 'service_charge') && (
                                  <button
                                    onClick={() => openCorrectionModal(serviceTx, entry, 'service_charge')}
                                    className="text-amber-500 hover:text-amber-700 p-0.5 rounded"
                                    title="Correct service charge"
                                    disabled={serviceTx.is_reversal}
                                  >
                                    <FiEdit3 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {safePayments.map((payment, idx) => {
                            const status = correctionStatus[payment.transaction_id || payment.id];
                            const hasBeenCorrected = status?.corrections_used > 0;
                            const correctionId = payment.transaction_id || payment.id;
                            return (
                              <div key={idx} className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span>
                                    {getWalletName(payment.wallet)}: ₹{Number(payment.amount).toFixed(2)} ({payment.status})
                                  </span>
                                  {hasBeenCorrected && (
                                    <span className="px-1.5 py-0.5 text-xs font-medium rounded-full bg-amber-100 text-amber-700 flex items-center gap-0.5">
                                      <FiRotateCcw className="h-3 w-3" />
                                      Edited
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => viewTransactionHistory(correctionId, 'payment')}
                                    className="text-slate-400 hover:text-navy-700 p-0.5 rounded"
                                    title="View correction history"
                                  >
                                    <FiHistory className="h-3.5 w-3.5" />
                                  </button>
                                  {canCorrectTransaction(payment, entry, 'payment') && payment.status === 'received' && (
                                    <button
                                      onClick={() => {
                                        openCorrectionModal(payment, entry, 'payment');
                                      }}
                                      className="text-amber-500 hover:text-amber-700 p-0.5 rounded"
                                      title="Correct this payment"
                                      disabled={payment.is_reversal}
                                    >
                                      <FiEdit3 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                       </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2.5 py-1 text-xs font-medium rounded-full ${getServiceStatusDisplay(entry.status).color}`}>
                          {getServiceStatusDisplay(entry.status).name}
                        </span>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                       <div className="flex items-center gap-1">
                        <button
                          onClick={() => setSelectedEntry(entry)}
                          className="text-navy-700 hover:text-navy-800 p-1.5 rounded-lg hover:bg-navy-500/5"
                          title="View details"
                        >
                          <FiEye className="h-5 w-5" />
                        </button>
                        {isToday(entry.created_at) && (!entry.is_edited || userRole === 'admin' || userRole === 'superadmin') && (
                          <button
                            onClick={() => handleEditEntry(entry)}
                            className={`p-1.5 rounded-lg ${entry.is_edited ? 'text-amber-600 hover:bg-amber-50' : 'text-emerald-600 hover:bg-emerald-50'}`}
                            title={entry.is_edited ? "Admin Override Edit" : "Edit this entry (once only)"}
                          >
                            <FiEdit3 className="h-5 w-5" />
                          </button>
                        )}
                        {isToday(entry.created_at) && entry.is_edited && isStaffRole && (
                          <span className="px-2 py-1 text-xs font-medium rounded-full bg-slate-200 text-slate-700">
                            Edited
                          </span>
                        )}
                        {(userRole === 'admin' || userRole === 'superadmin') && (
                          <button
                            onClick={() => setDeleteDialog({ isOpen: true, entryId: entry.id, loading: false })}
                            className="text-rose-600 hover:text-rose-900 p-1.5 rounded-lg hover:bg-rose-50"
                            title="Delete this entry completely"
                          >
                            <FiTrash2 className="h-5 w-5" />
                          </button>
                        )}
                       </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* ========== CUSTOM CONFIRMATION MODAL (BLURRED BACKGROUND) ========== */}
      {confirmDialog.isOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-[60]">
          <div className="bg-white rounded-xl p-6 max-w-sm w-full mx-4 shadow-2xl transform transition-all">
            <div className="flex items-center gap-3 mb-4">
              <div className="bg-amber-100 p-2 rounded-full">
                <FiAlertCircle className="h-6 w-6 text-amber-600" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">{confirmDialog.title}</h3>
            </div>
            <p className="text-slate-600 text-sm mb-6">{confirmDialog.message}</p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setConfirmDialog({ isOpen: false, title: '', message: '', onConfirm: null })}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors font-medium text-sm"
              >
                Cancel
              </button>
              <button
                onClick={confirmDialog.onConfirm}
                className="px-4 py-2 bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors font-medium text-sm shadow-sm"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== UPGRADED ENTRY DETAILS MODAL ========== */}
      {selectedEntry && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-40">
          <div className="bg-white rounded-xl p-6 max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4 sticky top-0 bg-white pb-2 border-b">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <FiFileText className="h-5 w-5 text-navy-700" />
                Service Entry Details
              </h2>
              <button onClick={() => setSelectedEntry(null)} className="text-slate-500 hover:text-slate-700 p-1 rounded-full hover:bg-slate-100">
                <FiX className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <p><strong>Token ID:</strong> {selectedEntry.tokenId ? `#${selectedEntry.tokenId}` : 'N/A'}</p>
                <p><strong>Customer Name:</strong> {selectedEntry.customerName}</p>
                <p><strong>Phone:</strong> <CustomerPhone phone={selectedEntry.phone} name={selectedEntry.customerName} /></p>
                <p><strong>Service:</strong> {getCategoryName(selectedEntry.category)}</p>
                <p><strong>Subcategory:</strong> {getSubcategoryName(selectedEntry.category, selectedEntry.subcategory)}</p>
                <p><strong>Service Charge:</strong> ₹{selectedEntry.serviceCharge.toFixed(2)}</p>
                <p><strong>Department Charge:</strong> ₹{selectedEntry.departmentCharge.toFixed(2)}</p>
                <p><strong>Total Charge:</strong> ₹{selectedEntry.totalCharge.toFixed(2)}</p>
                <p><strong>Status:</strong> 
                  <span className={`ml-2 px-2 py-0.5 text-xs rounded-full ${getServiceStatusDisplay(selectedEntry.status).color}`}>
                    {getServiceStatusDisplay(selectedEntry.status).name}
                  </span>
                </p>
                <p><strong>Expiry Date:</strong> {selectedEntry.expiryDate || 'N/A'}</p>
                {selectedEntry.aadhaar && <p><strong>Aadhaar:</strong> {selectedEntry.aadhaar}</p>}
                {selectedEntry.email && <p><strong>Email:</strong> {selectedEntry.email}</p>}
                {selectedEntry.applicationNumber && <p><strong>Application No:</strong> {selectedEntry.applicationNumber}</p>}
                {selectedEntry.estimatedDelivery && <p><strong>Est. Delivery:</strong> {selectedEntry.estimatedDelivery}</p>}
                {selectedEntry.averageTime && <p><strong>Avg. Time:</strong> {selectedEntry.averageTime}</p>}
                {(selectedEntry.trackingStatus || selectedEntry.tracking_status) && (
                  <p><strong>Tracking Status:</strong> {selectedEntry.trackingStatus || selectedEntry.tracking_status}</p>
                )}
              </div>
              <div>
                <strong className="block mb-2">Payments:</strong>
                <ul className="list-disc pl-5 space-y-1 text-sm">
                  {getLatestTransactions(selectedEntry.payments || []).map((p, i) => (
                    <li key={i}>{formatPayments([p])}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="mt-6 border-t border-slate-200 pt-5">
              <div className="flex items-center gap-2 mb-3">
                <FiMessageCircle className="h-4 w-4 text-navy-500" />
                <h4 className="font-semibold text-slate-800">Notes & Comments</h4>
                {selectedEntry.notes_count > 0 && (
                  <span className="text-xs bg-navy-500/10 text-navy-800 px-2 py-0.5 rounded-full">
                    {selectedEntry.notes_count} note(s)
                  </span>
                )}
              </div>
              <NotesPanel 
                contextType="service_entry" 
                contextId={selectedEntry.id} 
                embedded={true} 
                showHeader={false}
              />
            </div>
            <div className="mt-6 border-t border-slate-200 pt-5">
              <ScheduledActionsPanel
                serviceEntryId={selectedEntry.id}
                categoryId={selectedEntry.category}
                subcategoryId={selectedEntry.subcategory}
                customerName={selectedEntry.customerName}
                serviceName={getServiceLabel(selectedEntry.category, selectedEntry.subcategory)}
                staffList={staffList}
                suggestedDocs={getSuggestedDocs(selectedEntry.category, selectedEntry.subcategory)}
                presets={automationPresets}
                defaultAssignee={userId}
              />
            </div>
          </div>
        </div>
      )}

      {/* ========== UNIFIED TRANSACTION CORRECTION MODAL ========== */}
      {correctionModal.isOpen && correctionModal.transaction && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-4 sm:p-6 max-w-md w-full mx-4 max-h-[90dvh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <FiRotateCcw className="h-5 w-5 text-amber-600" />
                Correct {getTransactionTypeLabel(correctionModal.transactionType)}
              </h2>
              <button 
                onClick={() => setCorrectionModal({ isOpen: false, transaction: null, loading: false, newAmount: '', newWalletId: '', reason: '', transactionType: '' })}
                className="text-slate-500 hover:text-slate-700"
              >
                <FiX className="h-6 w-6" />
              </button>
            </div>
            
            <div className="space-y-4">
              <div className="bg-amber-50 p-4 rounded-lg border border-amber-200">
                <p className="text-sm text-amber-800 font-medium mb-2">
                  Original {getTransactionTypeLabel(correctionModal.transactionType)}
                </p>
                <p className="text-slate-700">
                  <strong>Amount:</strong> ₹{formatAmount(correctionModal.transaction.amount)}
                </p>
                <p className="text-slate-700">
                  <strong>Wallet:</strong> {getWalletName(correctionModal.transaction.wallet_id || correctionModal.transaction.wallet)}
                </p>
                <p className="text-slate-700 text-xs mt-1">
                  <strong>Type:</strong> {correctionModal.transactionType === 'payment' ? 'Credit (Money In)' : 'Debit (Money Out)'}
                </p>
              </div>
              
              {isStaffRole && correctionStatus[correctionModal.transaction.id] && (
                <div className="bg-blue-50 p-3 rounded-lg border border-blue-200">
                  <p className="text-sm text-blue-800">
                    <FiAlertCircle className="inline mr-1" />
                    Corrections used: {correctionStatus[correctionModal.transaction.id].corrections_used} of 2
                  </p>
                </div>
              )}
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  New Amount (₹) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  value={correctionModal.newAmount}
                  onChange={(e) => setCorrectionModal(prev => ({ ...prev, newAmount: e.target.value }))}
                  min="0.01"
                  step="0.01"
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30"
                  placeholder="Enter new amount"
                />
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  New Wallet <span className="text-rose-500">*</span>
                </label>
                <select
                  value={correctionModal.newWalletId}
                  onChange={(e) => {
                  const value = e.target.value;
                  if (value) {
                    const allWallets = [...wallets.offline, ...wallets.online];
                    const selectedWallet = allWallets.find(w => w.id === parseInt(value));
                    
                    if (selectedWallet && selectedWallet.is_shared === false && selectedWallet.assigned_staff_id !== null) {
                      setConfirmDialog({
                        isOpen: true,
                        title: 'Personal Wallet Selected',
                        message: `You are selecting a personal wallet (${selectedWallet.name}). Do you want to use it for this correction?`,
                        onConfirm: () => {
                          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
                          setCorrectionModal(prev => ({ ...prev, newWalletId: value }));
                        }
                      });
                      return;
                    }
                  }
                  setCorrectionModal(prev => ({ ...prev, newWalletId: value }));
                }}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30"
                >
                  <option value="">Select wallet</option>
                  <optgroup label="Cash Wallets">
                    {wallets.offline.map(w => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name} (₹{w.balance})
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Digital Wallets">
                    {wallets.online.map(w => (
                      <option key={w.id} value={String(w.id)}>
                        {w.name} (₹{w.balance})
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Correction Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  value={correctionModal.reason}
                  onChange={(e) => setCorrectionModal(prev => ({ ...prev, reason: e.target.value }))}
                  rows={3}
                  className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-navy-500/30"
                  placeholder="Explain why this transaction needs correction..."
                />
                <p className="text-xs text-slate-500 mt-1">Minimum 5 characters</p>
              </div>
              
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                <p className="text-xs text-slate-600">
                  <FiAlertCircle className="inline mr-1 text-amber-600" />
                  <strong>Note:</strong> This will reverse the original transaction and create a new corrected one. 
                  All changes are logged for audit purposes.
                </p>
              </div>
            </div>
            
            <div className="flex justify-end gap-3 mt-6 pt-3 border-t border-slate-100 sticky bottom-0 bg-white">
              <button
                onClick={() => setCorrectionModal({ isOpen: false, transaction: null, loading: false, newAmount: '', newWalletId: '', reason: '', transactionType: '' })}
                className="px-4 py-2 bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={submitCorrection}
                disabled={correctionModal.loading}
                className="px-4 py-2 bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                {correctionModal.loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Processing...
                  </>
                ) : (
                  <>
                    <FiCheck className="h-4 w-4" />
                    Confirm Correction
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== UNIFIED TRANSACTION HISTORY MODAL ========== */}
      {historyModal.isOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 max-w-lg w-full mx-4 max-h-[80vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <FiHistory className="h-5 w-5 text-navy-700" />
                {getTransactionTypeLabel(historyModal.transactionType)} Correction History
              </h2>
              <button 
                onClick={() => setHistoryModal({ isOpen: false, transactionId: null, history: [], loading: false, transactionType: '' })}
                className="text-slate-500 hover:text-slate-700"
              >
                <FiX className="h-6 w-6" />
              </button>
            </div>
            
            {historyModal.loading ? (
              <div className="flex justify-center py-8">
                <div className="w-8 h-8 border-4 border-navy-500 border-t-transparent rounded-full animate-spin"></div>
              </div>
            ) : !Array.isArray(historyModal.history) || historyModal.history.length === 0 ? (
              <p className="text-slate-500 text-center py-8">No correction history found</p>
            ) : (
              <div className="space-y-4">
                <div className="text-xs text-slate-500 mb-2 flex items-center gap-2">
                  <span>Showing all versions (oldest first)</span>
                  <span className="flex-1 h-px bg-slate-200"></span>
                </div>
                
                {[...historyModal.history]
                  .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                  .map((entry, idx, arr) => {
                    const nonReversal = arr.filter(t => !t.is_reversal);
                    const oldest = nonReversal[0];
                    let type = "correction";
                    if (entry.id === oldest?.id) type = "original";
                    else if (entry.is_reversal) type = "reversal";
                
                    const getEntryStyles = (type) => {
                      switch (type) {
                        case 'original':
                          return { bg: 'bg-blue-50', border: 'border-blue-200', badge: 'bg-blue-200 text-blue-700', icon: '💳', label: 'Original' };
                        case 'reversal':
                          return { bg: 'bg-rose-50', border: 'border-rose-200', badge: 'bg-rose-200 text-rose-700', icon: '↩️', label: 'Reversal' };
                        default:
                          return { bg: 'bg-emerald-50', border: 'border-emerald-200', badge: 'bg-emerald-200 text-emerald-700', icon: '✅', label: 'Correction' };
                      }
                    };
                
                    const styles = getEntryStyles(type);
                    const latestNonReversal = [...nonReversal].pop();
                    const isLatest = entry.id === latestNonReversal?.id;
                
                    return (
                      <div key={idx} className="relative">
                        {idx < arr.length - 1 && (
                          <div className="absolute left-5 top-12 bottom-0 w-0.5 bg-slate-300 -mb-4"></div>
                        )}
                
                        <div className={`p-4 rounded-lg border ${styles.bg} ${styles.border} relative ml-2`}>
                          <div className={`absolute -left-[13px] top-5 w-3 h-3 rounded-full ${
                            type === 'original' ? 'bg-blue-500' :
                            type === 'reversal' ? 'bg-rose-500' : 'bg-emerald-500'
                          } border-2 border-white`}></div>
                
                          <div className="flex justify-between items-start mb-2">
                            <div className="flex items-center gap-2">
                              <span className={`px-2.5 py-1 text-xs font-medium rounded-full ${styles.badge}`}>
                                {styles.icon} {styles.label}
                              </span>
                              {isLatest && type !== 'original' && (
                                <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-green-100 text-green-700">
                                  Current
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-slate-500">{formatDate(entry.created_at)}</span>
                          </div>
                
                          <div className="ml-1 space-y-1.5">
                            <p className="text-sm font-medium">
                              Amount: <span className="font-semibold">₹{formatAmount(entry.amount)}</span>
                              <span className="text-slate-500 mx-2">→</span>
                              <span className="font-medium">{entry.wallet_name || 'Unknown Wallet'}</span>
                            </p>
                            <p className="text-xs text-slate-500">
                              Type: <span className={entry.type === 'credit' ? 'text-emerald-600' : 'text-rose-600'}>
                                {entry.type === 'credit' ? 'Credit (Money In)' : 'Debit (Money Out)'}
                              </span>
                            </p>
                            {entry.description && entry.description.includes('Reason:') && (
                              <p className="text-sm text-slate-600 bg-white/50 p-2 rounded">
                                <strong>Reason:</strong> {entry.description.split('Reason:')[1]?.split('(Was:')[0]?.trim()}
                              </p>
                            )}
                            {entry.staff_name && (
                              <p className="text-xs text-slate-500 flex items-center gap-1">
                                <FiUser className="h-3 w-3" />
                                Corrected by: {entry.staff_name}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
            
            <div className="flex justify-end mt-6 pt-3 border-t border-slate-200">
              <button
                onClick={() => setHistoryModal({ isOpen: false, transactionId: null, history: [], loading: false, transactionType: '' })}
                className="px-4 py-2 bg-slate-200 text-slate-700 rounded-lg hover:bg-slate-300 transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== INVOICE GENERATOR MODAL ========== */}
      {invoiceModalOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-50">
          <div className="bg-white rounded-xl p-6 w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold">Edit Invoice</h2>
              <button
                onClick={() => setInvoiceModalOpen(false)}
                className="text-slate-500 hover:text-slate-700"
              >
                <FiX className="h-6 w-6" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Customer Name
                  </label>
                  <input
                    type="text"
                    value={invoiceData.customerName}
                    onChange={(e) =>
                      setInvoiceData({ ...invoiceData, customerName: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Phone
                  </label>
                  <input
                    type="text"
                    value={invoiceData.phone}
                    onChange={(e) =>
                      setInvoiceData({ ...invoiceData, phone: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Invoice Items
                </label>
                {invoiceData.items.map((item, idx) => (
                  <div key={idx} className="flex gap-2 mb-3 items-center">
                    <input
                      type="text"
                      placeholder="Description"
                      value={item.description}
                      onChange={(e) => {
                        const newItems = [...invoiceData.items];
                        newItems[idx].description = e.target.value;
                        setInvoiceData({ ...invoiceData, items: newItems });
                      }}
                      className="flex-1 px-3 py-2 border border-slate-300 rounded-md"
                    />
                    <input
                      type="number"
                      placeholder="Amount"
                      value={item.amount}
                      onChange={(e) => {
                        const newItems = [...invoiceData.items];
                        newItems[idx].amount = e.target.value;
                        setInvoiceData({ ...invoiceData, items: newItems });
                      }}
                      className="w-28 px-3 py-2 border border-slate-300 rounded-md"
                    />
                    {invoiceData.items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const newItems = invoiceData.items.filter((_, i) => i !== idx);
                          setInvoiceData({ ...invoiceData, items: newItems });
                        }}
                        className="text-rose-500 hover:text-rose-700"
                      >
                        <FiTrash2 className="h-5 w-5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setInvoiceData({
                      ...invoiceData,
                      items: [...invoiceData.items, { description: '', amount: '' }],
                    })
                  }
                  className="text-sm text-navy-700 hover:text-navy-800 flex items-center gap-1"
                >
                  <FiPlus className="h-4 w-4" /> Add Item
                </button>
              </div>

              <div className="bg-slate-50 p-3 rounded-lg flex justify-between">
                <span className="font-medium">Total</span>
                <span className="font-bold text-navy-800">
                  ₹
                  {invoiceData.items
                    .reduce((sum, it) => sum + parseFloat(it.amount || 0), 0)
                    .toFixed(2)}
                </span>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Notes (optional)
                </label>
                <textarea
                  value={invoiceData.notes}
                  onChange={(e) =>
                    setInvoiceData({ ...invoiceData, notes: e.target.value })
                  }
                  rows={2}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  placeholder="Any additional remarks…"
                />
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => setInvoiceModalOpen(false)}
                className="px-4 py-2 bg-slate-200 text-slate-700 rounded-md"
              >
                Cancel
              </button>
              <button
                onClick={generateInvoicePDF}
                className="px-4 py-2 bg-navy-700 text-white rounded-md hover:bg-navy-800 flex items-center gap-2"
              >
                <FiFileText className="h-4 w-4" />
                Download Invoice PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== DELETE CONFIRMATION MODAL ========== */}
      {deleteDialog.isOpen && (
        <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center z-[70]">
          <div className="bg-white rounded-xl p-6 max-w-sm w-full mx-4 shadow-2xl transform transition-all">
            <div className="flex items-center gap-3 mb-4">
              <div className="bg-rose-100 p-2 rounded-full">
                <FiAlertCircle className="h-6 w-6 text-rose-600" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">Delete Service Entry?</h3>
            </div>
            <p className="text-slate-600 text-sm mb-6">
              Are you sure you want to permanently delete this service entry?
              <br/><br/>
              <strong>Note:</strong> You cannot delete an entry if payments have already been collected. You must reverse the payments first.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setDeleteDialog({ isOpen: false, entryId: null, loading: false })}
                disabled={deleteDialog.loading}
                className="px-4 py-2 bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors font-medium text-sm"
              >
                Cancel
              </button>
              <button
                onClick={handleDeleteEntry}
                disabled={deleteDialog.loading}
                className="px-4 py-2 bg-rose-600 text-white rounded-lg hover:bg-rose-700 transition-colors font-medium text-sm shadow-sm flex items-center gap-2 disabled:opacity-50"
              >
                {deleteDialog.loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Deleting...
                  </>
                ) : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ServiceEntry;