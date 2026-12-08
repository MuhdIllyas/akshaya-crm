import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { QRCodeCanvas } from 'qrcode.react';
import { FiSmartphone, FiPrinter, FiShield, FiRefreshCw, FiTrash2, FiImage, FiCreditCard, FiClock, FiStar, FiMapPin, FiGrid } from 'react-icons/fi';
import { toast } from 'react-toastify';
import AdminPrintSettings from '../printing/AdminPrintSettings';
import PostersSettings from '../printing/PostersSettings';
import SignInHistory from '../../components/security/SignInHistory';
import WalletUpiSettings from '../../components/upi/WalletUpiSettings';
import SupervisorCloseTimeSettings from '../../components/SupervisorCloseTimeSettings';
import YearRecapSettings from '../../components/recap/YearRecapSettings';
import AttendanceLocationSettings from '../../components/AttendanceLocationSettings';
import LudoSettings from '../../components/ludo/LudoSettings';

// A supervisor only gets what the accounts need: the companion phone and the UPI payment check.
const SETTINGS_TABS = [
    { id: 'companion', label: 'Companion App', icon: FiSmartphone, roles: ['admin', 'superadmin', 'supervisor'] },
    { id: 'upi', label: 'Payment check', icon: FiCreditCard, roles: ['supervisor'] },
    { id: 'print', label: 'Print Routing', icon: FiPrinter, roles: ['admin', 'superadmin'] },
    { id: 'posters', label: 'Posters', icon: FiImage, roles: ['admin', 'superadmin'] },
    { id: 'security', label: 'Security', icon: FiShield, roles: ['admin', 'superadmin'] },
    { id: 'attendance', label: 'GPS attendance', icon: FiMapPin, roles: ['admin', 'superadmin'] },
    { id: 'supervisor', label: 'Supervisor', icon: FiClock, roles: ['admin'] },
    { id: 'recap', label: 'Year recap', icon: FiStar, roles: ['admin', 'superadmin'] },
    // The hidden Ludo game: this switch is the only place it is named. A superadmin has no centre of their own.
    { id: 'games', label: 'Game room', icon: FiGrid, roles: ['admin'] },
];

const AdminSettings = () => {
    const role = localStorage.getItem('role');
    const tabs = SETTINGS_TABS.filter((t) => t.roles.includes(role));
    const [activeTab, setActiveTab] = useState('companion');

    return (
        <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row">
            
            {/* Sidebar Navigation */}
            <div className="w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 p-4 sm:p-6 flex-shrink-0">
                <h1 className="text-2xl font-bold text-slate-900 mb-4 md:mb-8">Settings</h1>
                
                <nav className="flex gap-2 overflow-x-auto md:block md:space-y-2 md:overflow-visible -mx-1 px-1 pb-1 md:pb-0" aria-label="Settings sections">
                    {tabs.map((tab) => {
                        const TabIcon = tab.icon;
                        return (
                            <button
                                key={tab.id}
                                onClick={() => setActiveTab(tab.id)}
                                className={`md:w-full shrink-0 whitespace-nowrap flex items-center gap-2 md:gap-3 px-4 py-2.5 min-h-[44px] rounded-xl text-sm md:text-base font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/40 ${activeTab === tab.id ? 'bg-navy-700 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'}`}
                            >
                                <TabIcon className="text-lg" />
                                {tab.label}
                            </button>
                        );
                    })}
                </nav>
            </div>

            {/* Main Content Area */}
            <div className="flex-1 min-w-0 p-4 sm:p-6 md:p-8 overflow-y-auto">
                {activeTab === 'companion' && <CompanionSetupTab />}
                {activeTab === 'upi' && <WalletUpiSettings />}
                {activeTab === 'attendance' && tabs.some((t) => t.id === 'attendance') && <AttendanceLocationSettings />}
                {activeTab === 'supervisor' && tabs.some((t) => t.id === 'supervisor') && <SupervisorCloseTimeSettings />}
                {activeTab === 'print' && tabs.some((t) => t.id === 'print') && <AdminPrintSettings />}
                {activeTab === 'posters' && tabs.some((t) => t.id === 'posters') && <PostersSettings />}
                {activeTab === 'security' && tabs.some((t) => t.id === 'security') && <SignInHistory />}
                {activeTab === 'recap' && tabs.some((t) => t.id === 'recap') && <YearRecapSettings />}
                {activeTab === 'games' && tabs.some((t) => t.id === 'games') && <LudoSettings />}
            </div>
        </div>
    );
};

// --- Sub-Component for Companion App Setup ---
const CompanionSetupTab = () => {
    const [pairingToken, setPairingToken] = useState(null);
    const [loading, setLoading] = useState(true);
    const [devices, setDevices] = useState([]); 

    const fetchData = async () => {
        setLoading(true);
        try {
            // 1. Get the pairing token for the QR code
            const tokenRes = await axios.get(`${import.meta.env.VITE_API_URL}/api/companion/generate-pairing-token`, {
                headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
            });
            setPairingToken(tokenRes.data.pairingToken);

            // 2. Fetch the initial list of devices
            await fetchDevicesOnly();
        } catch (error) {
            console.error("Failed to fetch companion data", error);
        } finally {
            setLoading(false);
        }
    };

    // A lightweight function just for updating the device list silently
    const fetchDevicesOnly = async () => {
        try {
            const devicesRes = await axios.get(`${import.meta.env.VITE_API_URL}/api/companion/devices`, {
                headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
            });
            setDevices(devicesRes.data.filter(d => d.is_active));
        } catch (error) {
            console.error("Background device fetch failed", error);
        }
    };

    useEffect(() => {
        fetchData(); // Run once heavily on mount to get the QR code

        // ---> NEW: Set up a silent polling interval every 5 seconds <---
        const intervalId = setInterval(() => {
            fetchDevicesOnly();
        }, 5000);

        // Cleanup the interval when the user leaves the tab
        return () => clearInterval(intervalId);
    }, []);

    // ---> NEW: Function to handle device removal <---
    const handleRemoveDevice = async (deviceId, deviceName) => {
        if (!window.confirm(`Are you sure you want to unpair "${deviceName}"? It will stop receiving messages.`)) {
            return;
        }

        try {
            await axios.delete(`${import.meta.env.VITE_API_URL}/api/companion/devices/${deviceId}`, {
                headers: { Authorization: `Bearer ${localStorage.getItem("token")}` }
            });
            
            toast.success("Device removed successfully.");
            
            // Instantly remove it from the UI without reloading the page
            setDevices(prev => prev.filter(device => device.id !== deviceId));
        } catch (error) {
            console.error(error);
            toast.error("Failed to remove device.");
        }
    };

    const qrPayload = JSON.stringify({ pairingToken });

    return (
        <div className="max-w-4xl">
            <h2 className="text-2xl font-bold text-slate-900 mb-2">Companion Devices</h2>
            <p className="text-slate-600 mb-6 sm:mb-8">Manage physical Android phones acting as hardware gateways for your centre.</p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-8">
                {/* QR Code Section */}
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-8 flex flex-col items-center text-center">
                    {loading ? (
                        <div className="h-64 flex flex-col items-center justify-center">
                            <FiRefreshCw className="animate-spin text-3xl text-navy-700 mb-4" />
                            <p className="text-slate-500">Generating secure pairing token...</p>
                        </div>
                    ) : (
                        <>
                            <div className="p-4 bg-white border-4 border-slate-100 rounded-2xl mb-6 inline-block max-w-full">
                                <QRCodeCanvas value={qrPayload} size={200} level={"H"} />
                            </div>
                            <h3 className="font-semibold text-slate-900 text-lg mb-2">Setup New Device</h3>
                            <p className="text-sm text-slate-500 max-w-sm mb-6">Scan this 15-minute token with the Companion App to link a new phone.</p>
                            <button onClick={fetchData} className="flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-300 text-navy-700 hover:bg-slate-50 font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-500/40">
                                <FiRefreshCw /> Refresh Data
                            </button>
                        </>
                    )}
                </div>

                {/* Connected Devices List */}
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-6">
                    <h3 className="font-semibold text-slate-900 text-lg mb-4">Active Gateways</h3>
                    {devices.length === 0 ? (
                        <div className="text-center text-slate-500 py-10 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                            No active devices found.
                        </div>
                    ) : (
                        <div className="space-y-4">
                            {devices.map(device => (
                                <div key={device.id} className="p-4 border border-slate-200 rounded-xl bg-slate-50 hover:bg-slate-100 transition-colors relative group">
                                    
                                    {/* ---> NEW: Delete Button <--- */}
                                    <button 
                                        onClick={() => handleRemoveDevice(device.id, device.device_name)}
                                        className="absolute top-2 right-2 sm:top-4 sm:right-4 p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                                        title="Unpair Device"
                                    >
                                        <FiTrash2 className="text-lg" />
                                    </button>

                                    <div className="flex justify-between items-start mb-2 pr-10">
                                        <div className="font-semibold text-slate-900 flex items-center gap-2 min-w-0 break-words">
                                            <FiSmartphone className="text-navy-700 shrink-0" />
                                            {device.device_name}
                                        </div>
                                    </div>
                                    <DeviceHealth device={device} />
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2 gap-y-1.5 text-sm text-slate-600 mt-3">
                                        <div><strong className="text-slate-700">Battery:</strong> {device.battery_level ? `${device.battery_level}%` : 'Unknown'}</div>
                                        <div><strong className="text-slate-700">Network:</strong> {device.network_status || 'Unknown'}</div>
                                        <div><strong className="text-slate-700">App Version:</strong> v{device.app_version || '1.0.0'}</div>
                                        <div className="truncate" title={new Date(device.last_seen).toLocaleString()}>
                                            <strong className="text-slate-700">Last Seen:</strong> {new Date(device.last_seen).toLocaleTimeString()}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

// Is this phone actually forwarding SMS and UPI payments? The first problem found,
// in plain words. Fields from app 1.3+ are null on older apps and are skipped.
const minutesSince = (value) => (value ? (Date.now() - new Date(value).getTime()) / 60000 : Infinity);
const agoText = (value) => {
    const m = minutesSince(value);
    if (!Number.isFinite(m)) return 'never';
    if (m < 1) return 'just now';
    if (m < 60) return `${Math.round(m)} min ago`;
    if (m < 1440) return `${Math.round(m / 60)} h ago`;
    return `${Math.round(m / 1440)} days ago`;
};

const deviceProblem = (d) => {
    if (minutesSince(d.last_seen) > 3) return { level: 'bad', text: `Phone not reachable since ${agoText(d.last_seen)}. Open the Companion app on it.` };
    if (d.notification_access === false) return { level: 'bad', text: 'Notification access is off: UPI app payments are not read.' };
    if (d.reader_connected === false) return { level: 'bad', text: 'Payment reader is not connected. Open the app and tap UPI Payment Alerts.' };
    if (d.socket_connected === false) return { level: 'bad', text: `Not connected to the server${d.outbox_pending ? `: ${d.outbox_pending} waiting on the phone` : ''}.` };
    if (d.battery_unrestricted === false) return { level: 'warn', text: 'Battery saving is on: payments can be missed while the phone is idle. Turn on "Keep running in background" in the app.' };
    return { level: 'ok', text: 'Forwarding SMS and UPI payments.' };
};

const DeviceHealth = ({ device }) => {
    const p = deviceProblem(device);
    const tone = {
        ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
        warn: 'border-amber-200 bg-amber-50 text-amber-800',
        bad: 'border-rose-200 bg-rose-50 text-rose-800',
    }[p.level];
    return (
        <div className={`mt-2 rounded-lg border px-3 py-2 text-sm ${tone}`}>
            <div>{p.text}</div>
            {device.notification_access !== null && device.notification_access !== undefined && (
                <div className="mt-0.5 text-xs opacity-80">
                    Last payment read {agoText(device.last_payment_notification_at)}
                    {device.recovered_payments ? ` · ${device.recovered_payments} missed payment(s) recovered from the notification bar` : ''}
                </div>
            )}
        </div>
    );
};

export default AdminSettings;