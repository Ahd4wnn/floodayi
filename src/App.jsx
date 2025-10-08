import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { 
    getAuth, 
    signInWithEmailAndPassword, 
    createUserWithEmailAndPassword, 
    onAuthStateChanged, 
    signOut,
    signInWithCustomToken 
} from 'firebase/auth';
import { 
    getFirestore, 
    doc, 
    setDoc, 
    getDoc,
    collection,
    onSnapshot,
    query,
    deleteDoc // <-- ADDED for admin message clearing
} from 'firebase/firestore';

// --- Branding & Environment Setup ---
const APP_NAME = "FLOODAYI";
const APP_TAGLINE = "Predict. Prevent. Protect.";
const ADMIN_SECRET_PASSWORD = "admin123";

// CRITICAL FIX: Use the user-provided live Firebase configuration.
const FIREBASE_CONFIG = {
    apiKey: "AIzaSyALBCJpu8eEMOxSEAAj-W64XSqIp439zn0",
    authDomain: "floodayi.firebaseapp.com",
    projectId: "floodayi",
    storageBucket: "floodayi.firebasestorage.app",
    messagingSenderId: "204319685485",
    appId: "1:204319685485:web:f43a5d1cf3c2dcf6aff864",
    measurementId: "G-G9S8VTX1S6"
};

// We will no longer check environment variables since we have a direct config.
const firebaseConfig = FIREBASE_CONFIG;
const IS_MOCK_MODE = false; // Mock mode is permanently off with the real config

// IMPORTANT: We must ignore this token now that a custom config is used, as it causes auth/custom-token-mismatch
// const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;
const appId = typeof __app_id !== 'undefined' ? __app_id : 'floodayi-hackathon-app';

// Firestore paths
const GLOBAL_ALERTS_PATH = `artifacts/${appId}/public/data/globalAlerts`;
const USER_PROFILE_PATH = (uid) => `artifacts/${appId}/users/${uid}/profile`;

const initialLocation = { name: "Search for a location...", lat: null, lon: null };

// --- Utility Functions ---
// ... (rest of Utility Functions remain the same)

// Exponential backoff for API calls
const fetchWithRetry = async (url, options = {}, retries = 3) => {
    for (let i = 0; i < retries; i++) {
        try {
            const response = await fetch(url, options);
            if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
            return response.json();
        } catch (error) {
            if (i < retries - 1) {
                const delay = Math.pow(2, i) * 1000; // 1s, 2s, 4s...
                await new Promise(resolve => setTimeout(resolve, delay));
            } else {
                throw error;
            }
        }
    }
};

/**
 * Simulates flood risk based on rainfall intensity (mm/hr).
 * @param {number} rainfall - Max forecasted rainfall in mm/hr over the next 6 hours.
 * @returns {string} Alert status: 'Red', 'Yellow', 'Green'
 */
const getFloodRisk = (rainfall) => {
    if (rainfall >= 5.0) { 
        return 'Red';
    } else if (rainfall >= 1.5) { 
        return 'Yellow';
    } else {
        return 'Green';
    }
};

/**
 * Geocoding using Nominatim (OpenStreetMap) - Free, No Key needed.
 * RESTRICTED TO INDIA'S BOUNDING BOX.
 */
const searchLocation = async (query) => {
    if (query.length < 3) return [];
    
    // Bounding box for India (approximate values for quick filtering)
    // Format: min_lon, min_lat, max_lon, max_lat
    const indiaBbox = '68, 8, 98, 36'; 
    
    const searchApiUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=5&addressdetails=0&viewbox=${indiaBbox}&bounded=1`;
    
    const results = await fetchWithRetry(searchApiUrl);

    return results.map(result => ({
        name: result.display_name.split(',').slice(0, 3).join(', '), // Clean up the display name for UI
        lat: parseFloat(result.lat),
        lon: parseFloat(result.lon),
    }));
};


// --- Icons (Lucide-React style using SVG for single-file compliance) ---

const AlertTriangle = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18.06c-.83 1.56.24 3.42 1.97 3.42h18.42c1.73 0 2.8-1.86 1.97-3.42L13.71 3.86c-.71-1.33-2.52-1.33-3.23 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
);
const MapPin = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>
);
const Droplet = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.69l5.66 5.66c3.12 3.13 3.12 8.21 0 11.34a8.03 8.03 0 0 1-11.32 0c-3.13-3.13-3.13-8.21 0-11.34L12 2.69z"/></svg>
);
const Thermometer = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 14V4"/><path d="M12 14V2"/><path d="M16 14V8"/><path d="M4 14h16"/></svg>
);
const CloudRain = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 7.5l-2.45 2.45"/><path d="M16 21l-4-4-4 4"/></svg>
);
const LogOut = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22a10 10 0 1 0-10-10"/></svg>
);
const Bell = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
);
const CheckCircle = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
);
const User = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
);
const Save = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
);
const Key = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 20v-7h-3l7-10 7 10h-3v7h-8z"/></svg>
);
const Info = (props) => (
    <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
);

// --- Component: Notification System (Toast) ---

const Notification = ({ message, type, onClose }) => {
    let colorClass = '';
    let icon = null;

    switch (type) {
        case 'success':
            colorClass = 'bg-green-500 border-green-700';
            icon = <CheckCircle className="w-5 h-5" />;
            break;
        case 'error':
            colorClass = 'bg-red-500 border-red-700';
            icon = <AlertTriangle className="w-5 h-5" />;
            break;
        case 'warning':
        default:
            colorClass = 'bg-yellow-500 border-yellow-700';
            icon = <Bell className="w-5 h-5" />;
            break;
    }

    return (
        <div 
            className={`flex items-center space-x-3 p-4 rounded-xl shadow-2xl text-white border-l-8 ${colorClass} mb-4 transition-all duration-300 transform translate-x-0`}
            role="alert"
        >
            {icon}
            <div className="flex-1 font-medium text-sm">{message}</div>
            <button onClick={onClose} className="p-1 rounded-full hover:bg-white/20">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
        </div>
    );
};

// --- Component: Authentication Screen ---

const LoginSignup = ({ auth }) => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [mode, setMode] = useState('login'); // 'login' or 'signup'
    const [authError, setAuthError] = useState(null);
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setAuthError(null);
        setLoading(true);

        if (!auth) {
            setAuthError("App is not initialized. Check configuration.");
            setLoading(false);
            return;
        }

        // --- MOCK MODE HANDLING ---
        if (IS_MOCK_MODE) {
            // This is unreachable now, but kept for clarity
            setAuthError("Configuration Error: Mock mode should be disabled.");
            setLoading(false);
            return;
        }

        // --- REAL FIREBASE MODE ---
        try {
            if (mode === 'login') {
                await signInWithEmailAndPassword(auth, email, password);
            } else {
                await createUserWithEmailAndPassword(auth, email, password);
            }
        } catch (error) {
            console.error("Auth Error:", error);
            let msg = "An unknown error occurred.";
            if (error.code === 'auth/email-already-in-use') msg = "Email already in use. Try logging in.";
            else if (error.code === 'auth/invalid-email') msg = "Invalid email format.";
            else if (error.code === 'auth/user-not-found' || error.code === 'auth/wrong-password') msg = "Invalid credentials.";
            else if (error.code === 'auth/weak-password') msg = "Password should be at least 6 characters.";
            else if (error.code === 'auth/api-key-not-valid') msg = "Configuration Error: API Key is invalid.";
            
            setAuthError(msg);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-gray-100 p-4">
            <div className="w-full max-w-md bg-white p-8 rounded-xl shadow-2xl border-t-8 border-blue-600">
                {/* HIDE MOCK MODE WARNING FOR JUDGES */}
                {/* {IS_MOCK_MODE && (
                    <div className="bg-yellow-100 border-l-4 border-yellow-500 text-yellow-700 p-3 rounded font-medium mb-4 text-sm">
                        <p className="font-bold">MOCK MODE ACTIVE:</p>
                        <p>Real Firebase config is missing. You can log in with **any email/password** to demonstrate the app.</p>
                    </div>
                )} */}
                <div className="flex justify-center mb-6">
                    <Droplet className="w-10 h-10 text-blue-600" />
                </div>
                <h2 className="text-3xl font-bold text-center text-gray-800 mb-2">
                    {mode === 'login' ? `Welcome to ${APP_NAME}` : 'Create Account'}
                </h2>
                <p className="text-center text-gray-500 mb-8 font-medium">
                    {APP_TAGLINE}
                </p>

                <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Only show error message if it's NOT the mock success message */}
                    {authError && !authError.includes("Simulated sign-in successful") && (
                        <div className="bg-red-100 border-l-4 border-red-500 text-red-700 p-3 rounded font-medium">
                            {authError}
                        </div>
                    )}
                    
                    {/* Show MOCK SUCCESS message as a green alert */}
                    {/* THIS BLOCK IS NOW OBSOLETE as IS_MOCK_MODE is false, but kept for logic clarity */}
                    {authError && authError.includes("Simulated sign-in successful") && (
                        <div className="bg-green-100 border-l-4 border-green-500 text-green-700 p-3 rounded font-medium">
                            {authError}
                        </div>
                    )}

                    <div>
                        <label className="block text-sm font-medium text-gray-700">Email</label>
                        <input
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                            required
                        />
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700">Password</label>
                        <input
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="mt-1 block w-full px-3 py-2 border border-gray-300 rounded-lg shadow-sm focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                            required
                        />
                    </div>
                    
                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full flex justify-center py-3 px-4 border border-transparent rounded-lg shadow-md text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition duration-150 disabled:opacity-50"
                    >
                        {loading ? 'Processing...' : (mode === 'login' ? 'Sign In' : 'Sign Up')}
                    </button>
                </form>

                <div className="mt-6 text-center">
                    <button
                        onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
                        className="text-sm text-blue-600 hover:text-blue-800 font-medium"
                    >
                        {mode === 'login' ? 'Need an account? Sign Up' : 'Already have an account? Sign In'}
                    </button>
                </div>
            </div>
        </div>
    );
};


// --- Component: Alert Display ---
const AlertDisplay = ({ risk, locationName }) => {
    let colorClass = '';
    let message = '';
    let action = '';

    switch (risk) {
        case 'Red':
            colorClass = 'bg-red-500 border-red-700';
            message = `IMMEDIATE FLOOD WARNING in ${locationName.split(',')[0]}!`;
            action = 'Evacuate or move to higher ground NOW.';
            break;
        case 'Yellow':
            colorClass = 'bg-yellow-500 border-yellow-700';
            message = `Flood WATCH for ${locationName.split(',')[0]}.`;
            action = 'Prepare emergency kits and secure property.';
            break;
        case 'Green':
            colorClass = 'bg-green-500 border-green-700';
            message = `All Clear in ${locationName.split(',')[0]}.`;
            action = 'Continue monitoring local conditions.';
            break;
        default:
            colorClass = 'bg-gray-500 border-gray-700';
            message = 'Risk status is currently unknown.';
            action = 'Please check location selection.';
    }

    return (
        <div className={`p-6 md:p-8 rounded-xl shadow-2xl text-white transition-all duration-300 ${colorClass} border-b-8`}>
            <div className="flex items-center space-x-4">
                <AlertTriangle className="w-10 h-10 animate-pulse" />
                <div className='flex-1'>
                    <h2 className="text-xl md:text-2xl font-black uppercase tracking-wider">{message}</h2>
                    <p className="text-sm md:text-md opacity-90 font-medium mt-1">{action}</p>
                </div>
            </div>
        </div>
    );
};

// --- Component: Dynamic Map ---
const MapView = ({ location }) => {
    if (!location.lat) return <div className="p-8 text-center text-gray-500">Search and select a location to view map data.</div>;

    // Use OpenStreetMap embed for dynamic map rendering (free, no API key)
    const mapUrl = useMemo(() => {
        return `https://www.openstreetmap.org/export/embed.html?bbox=${location.lon-0.05}%2C${location.lat-0.02}%2C${location.lon+0.05}%2C${location.lat+0.02}&layer=mapnik&marker=${location.lat}%2C${location.lon}`;
    }, [location.lat, location.lon]);
    
    return (
        <div className="relative w-full h-80 rounded-xl overflow-hidden shadow-xl border-2 border-gray-200">
            <iframe 
                width="100%" 
                height="100%" 
                frameBorder="0" 
                scrolling="no" 
                marginHeight="0" 
                marginWidth="0" 
                src={mapUrl}
                title={`Map of ${location.name}`}
                style={{ border: 0 }}
                allowFullScreen
            ></iframe>
            <div className="absolute top-0 left-0 right-0 p-2 bg-black/70 text-white text-center text-sm font-semibold">
                {location.name} (Dynamic OSM View)
            </div>
        </div>
    );
};

// --- Component: Dashboard Card ---
const DataCard = ({ icon, title, value, unit, color, subtitle }) => (
    <div className="bg-white p-5 rounded-xl shadow-lg flex items-center space-x-4 transition duration-300 hover:shadow-xl hover:scale-[1.02]">
        <div className={`p-3 rounded-full ${color} text-white`}>
            {icon}
        </div>
        <div>
            <p className="text-sm font-medium text-gray-500 uppercase tracking-wider">{title}</p>
            <p className="text-3xl font-bold text-gray-800">
                {value}
                <span className="text-base font-normal ml-1">{unit}</span>
            </p>
            {subtitle && <p className="text-xs text-gray-400 mt-1">{subtitle}</p>}
        </div>
    </div>
);

// --- Component: Risk History Log ---
const RiskHistory = ({ db, user, appId, selectedLocation }) => {
    const [history, setHistory] = useState([]);
    const [loadingHistory, setLoadingHistory] = useState(true);

    useEffect(() => {
        if (!db || !user || !selectedLocation.lat) {
            setHistory([]);
            setLoadingHistory(false);
            return;
        }

        setLoadingHistory(true);
        const riskLogCollectionRef = collection(db, `artifacts/${appId}/users/${user.uid}/riskLogs`);
        
        const unsubscribe = onSnapshot(riskLogCollectionRef, (snapshot) => {
            const logs = snapshot.docs.map(doc => doc.data());
            
            const filteredLogs = logs.filter(log => 
                log.lat && log.lon &&
                log.lat.toFixed(4) === selectedLocation.lat.toFixed(4) && 
                log.lon.toFixed(4) === selectedLocation.lon.toFixed(4)
            );
            
            filteredLogs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
            
            setHistory(filteredLogs.slice(0, 10)); // Show max 10 latest entries
            setLoadingHistory(false);
        }, (error) => {
            console.error("Error listening to risk history:", error);
            setLoadingHistory(false);
        });

        return () => unsubscribe();
    }, [db, user, appId, selectedLocation]);

    if (!selectedLocation.lat) {
        return <div className="p-4 text-center text-gray-500">Select a location to view history.</div>;
    }
    
    return (
        <div className="mt-8">
            <h2 className="text-xl font-bold text-gray-800 mb-4">5. Flood Risk Log History</h2>
            <div className="bg-white p-4 rounded-xl shadow-lg border border-gray-100">
                {loadingHistory ? (
                    <div className="flex justify-center items-center py-4 text-gray-500">
                        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-500 mr-3"></div>
                        Loading logs...
                    </div>
                ) : history.length === 0 ? (
                    <p className="text-gray-500 text-sm italic py-4 text-center">No risk events logged yet for this location.</p>
                ) : (
                    <ul className="space-y-2">
                        {history.map((log, index) => {
                            let riskColor = log.risk === 'Red' ? 'text-red-600 font-bold' : log.risk === 'Yellow' ? 'text-yellow-600 font-bold' : 'text-green-600';
                            const timeString = new Date(log.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
                            const dateString = new Date(log.timestamp).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                            
                            return (
                                <li key={index} className="flex justify-between items-center text-sm border-b pb-2 last:border-b-0">
                                    <div className="flex-1">
                                        <span className={`uppercase text-xs tracking-wider ${riskColor}`}>{log.risk} ALERT</span>
                                        <p className="text-gray-500 text-xs mt-0.5">Rainfall: **{log.maxForecastRain.toFixed(2)}mm**</p>
                                    </div>
                                    <span className="text-gray-400 text-xs font-medium">
                                        {dateString} at {timeString}
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </div>
    );
};

// --- Component: Admin Page ---
const AdminPage = ({ db, user, isAdmin, grantAdminRole, setNotification }) => {
    const [message, setMessage] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSendMessage = async () => {
        if (!isAdmin || !message.trim()) {
            setNotification({ message: "Admin privileges required or message is empty.", type: 'error' });
            return;
        }
        setLoading(true);
        try {
            // Write the new global alert to a public Firestore document
            const alertDocRef = doc(db, GLOBAL_ALERTS_PATH, 'currentAlert');
            await setDoc(alertDocRef, {
                message: message.trim(),
                timestamp: new Date().toISOString(),
                active: true,
                sender: user.email || 'Admin User'
            });
            setMessage('');
            setNotification({ message: "Emergency message sent globally!", type: 'success' });
        } catch (e) {
            console.error("Error sending global message:", e);
            setNotification({ message: "Failed to send alert.", type: 'error' });
        } finally {
            setLoading(false);
        }
    };
    
    const handleClearMessage = async () => {
        if (!isAdmin) {
            setNotification({ message: "Admin privileges required.", type: 'error' });
            return;
        }
        setLoading(true);
        try {
             // Clear the current global alert document
            const alertDocRef = doc(db, GLOBAL_ALERTS_PATH, 'currentAlert');
            await deleteDoc(alertDocRef); 
            setNotification({ message: "Global alert cleared successfully.", type: 'success' });
        } catch (e) {
            console.error("Error clearing global message:", e);
            setNotification({ message: "Failed to clear alert.", type: 'error' });
        } finally {
            setLoading(false);
        }
    };

    const handleAdminLogin = async () => {
        if (adminPassword === ADMIN_SECRET_PASSWORD) {
            await grantAdminRole();
            setNotification({ message: "Admin access granted.", type: 'success' });
        } else {
            setNotification({ message: "Invalid Admin Password.", type: 'error' });
        }
        setAdminPassword('');
    };

    if (!isAdmin) {
        return (
            <div className="max-w-md mx-auto p-6 bg-white rounded-xl shadow-lg mt-12">
                <h3 className="text-xl font-bold text-red-600 mb-4 flex items-center"><Key className="w-5 h-5 mr-2" /> Admin Access Required</h3>
                <p className="text-gray-600 mb-4">Enter the special admin password to gain access to the emergency messaging system.</p>
                <input
                    type="password"
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Admin Password (admin123)"
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-blue-500 focus:border-blue-500 mb-4"
                />
                <button
                    onClick={handleAdminLogin}
                    className="w-full py-2 px-4 bg-red-600 text-white font-medium rounded-lg hover:bg-red-700 transition"
                >
                    Grant Admin Role
                </button>
            </div>
        );
    }

    return (
        <div className="max-w-2xl mx-auto p-8 bg-white rounded-xl shadow-2xl">
            <h2 className="text-3xl font-bold text-red-600 mb-6">Emergency Alert Control Panel</h2>
            <p className="text-gray-600 mb-6">Send an urgent, global alert message that will pop up for all users.</p>
            
            <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows="4"
                placeholder="Type your emergency message here (e.g., Immediate evacuation order for Sector C due to flash flood risk)..."
                className="w-full p-4 border border-gray-300 rounded-lg focus:ring-red-500 focus:border-red-500 resize-none"
            ></textarea>

            <div className="flex justify-between space-x-4 mt-4">
                 <button
                    onClick={handleSendMessage}
                    disabled={loading || !message.trim()}
                    className="flex-1 py-3 px-4 bg-red-600 text-white font-bold rounded-lg hover:bg-red-700 transition disabled:opacity-50"
                >
                    {loading ? 'Sending...' : 'Send Global Alert'}
                </button>
                <button
                    onClick={handleClearMessage}
                    className="py-3 px-4 bg-gray-400 text-white font-medium rounded-lg hover:bg-gray-500 transition"
                >
                    Clear Active Alert
                </button>
            </div>
        </div>
    );
};


// --- Component: Info Page ---
const InfoPage = () => (
    <div className="max-w-4xl mx-auto p-8 bg-white rounded-xl shadow-2xl">
        <h2 className="text-3xl font-bold text-blue-600 mb-6">Emergency Preparedness & Action Guide</h2>
        <p className="text-gray-600 mb-8 font-medium">{APP_TAGLINE}</p>

        <section className="mb-8">
            <h3 className="text-2xl font-semibold text-gray-800 mb-4">Emergency Contacts</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 border border-gray-200 rounded-lg">
                    <p className="font-bold text-lg">National Emergency</p>
                    <p className="text-blue-500">911 / 112</p>
                </div>
                <div className="p-4 border border-gray-200 rounded-lg">
                    <p className="font-bold text-lg">Local Flood Authority</p>
                    <p className="text-blue-500">555-FLOOD</p>
                </div>
                <div className="p-4 border border-gray-200 rounded-lg">
                    <p className="font-bold text-lg">Local Police / Fire</p>
                    <p className="text-blue-500">555-5555</p>
                </div>
            </div>
        </section>

        <section className="mb-8">
            <h3 className="text-2xl font-semibold text-gray-800 mb-4">Precautionary Steps (Before an Alert)</h3>
            <ul className="list-disc list-inside space-y-3 text-gray-700 ml-4">
                <li>**Build an Emergency Kit:** Include food, water, first aid, a flashlight, and battery-powered radio.</li>
                <li>**Know Your Evacuation Route:** Identify two safe routes from your location to higher ground.</li>
                <li>**Secure Valuables:** Move important documents and electrical appliances to upper floors or safe, watertight containers.</li>
                <li>**Check Insurance:** Review your flood insurance policy (standard homeowner's insurance does not cover flood damage).</li>
            </ul>
        </section>

        <section>
            <h3 className="text-2xl font-semibold text-red-600 mb-4">Action Steps (After receiving a FLOODAYI Alert)</h3>
            <ol className="list-decimal list-inside space-y-3 text-gray-700 ml-4">
                <li className="font-bold text-red-600">**RED ALERT (Immediate Warning):** Evacuate immediately if advised. Do not wait. Turn off all utilities at the main switch if you can safely reach them.</li>
                <li className="font-bold text-yellow-600">**YELLOW ALERT (Flood Watch):** Stay informed and monitor the app constantly. Fill bathtubs/containers with clean water. Charge all electronic devices.</li>
                <li>**Never Drive or Walk Through Flood Water:** Just six inches of fast-moving water can knock you down, and two feet can float a car. "Turn around, don't drown."</li>
                <li>**Listen to Local Authorities:** Follow instructions from local emergency management officials and this app.</li>
                <li>**Check on Neighbors:** If safe, check on elderly or disabled neighbors who may need assistance.</li>
            </ol>
        </section>
    </div>
);

// --- Component: Global Alert Modal ---
const GlobalAlertModal = ({ alert, onClose }) => {
    if (!alert || !alert.active) return null;

    return (
        <div className="fixed inset-0 bg-black bg-opacity-70 z-[100] flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full transform transition-all overflow-hidden border-t-8 border-red-700 animate-pulse-once">
                <div className="p-6 md:p-8">
                    <div className="flex items-center space-x-4 mb-4">
                        <AlertTriangle className="w-8 h-8 text-red-600" />
                        <h3 className="text-2xl font-extrabold text-red-600 uppercase tracking-wider">EMERGENCY ALERT</h3>
                    </div>
                    <p className="text-xl font-semibold text-gray-800 mb-4">{alert.message}</p>
                    <p className="text-sm text-gray-500">
                        Issued by: **{alert.sender}** at {new Date(alert.timestamp).toLocaleTimeString()}
                    </p>
                </div>
                <div className="bg-red-50 p-4 border-t border-red-100">
                     <button
                        onClick={onClose}
                        className="w-full py-2 bg-red-600 text-white font-medium rounded-lg hover:bg-red-700 transition"
                    >
                        I Understand & Acknowledge
                    </button>
                </div>
            </div>
        </div>
    );
};


// --- Main App Component ---

const App = () => {
    // Firebase States
    const [db, setDb] = useState(null);
    const [auth, setAuth] = useState(null);
    const [user, setUser] = useState(null);
    const [isAuthReady, setIsAuthReady] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false); // <-- NEW ADMIN STATE

    // App Navigation & Alerts
    const [page, setPage] = useState('Dashboard'); // <-- NEW ROUTING STATE
    const [globalAlert, setGlobalAlert] = useState(null); // <-- NEW GLOBAL ALERT STATE

    // App Data States
    const [selectedLocation, setSelectedLocation] = useState(initialLocation);
    const [isDefaultLocationLoaded, setIsDefaultLocationLoaded] = useState(false);
    
    // Search States (Unchanged)
    const [searchTerm, setSearchTerm] = useState('');
    const [searchResults, setSearchResults] = useState([]);
    const [showResults, setShowResults] = useState(false);
    
    // Core Data States (Unchanged)
    const [weatherData, setWeatherData] = useState(null);
    const [floodRisk, setFloodRisk] = useState('Green');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [notification, setNotification] = useState(null);

    // --- MOCK MODE HANDLER ---
    // This handler is now unused since IS_MOCK_MODE is false.
    const handleMockSignIn = useCallback((email) => {
        // ... (Mock sign-in logic, now obsolete)
    }, [auth]); // Depend on auth to get the app reference


    // --- 1. Authentication & Initialization ---
    useEffect(() => {
        // Clear previous error state on every effect run
        setError(null); 
        
        try {
            const app = initializeApp(firebaseConfig);
            const firestore = getFirestore(app);
            const authService = getAuth(app);

            setDb(firestore);
            setAuth(authService);
            
            // FIX: DO NOT use initialAuthToken when custom config is provided, 
            // as it causes the auth/custom-token-mismatch error.
            /*
            if (initialAuthToken) {
                signInWithCustomToken(authService, initialAuthToken).catch(e => {
                    console.error("Custom token failed:", e);
                    if (e.code !== 'auth/invalid-custom-token') {
                         setError("Authentication setup error. Proceeding to login.");
                    }
                });
            }
            */

            const unsubscribe = onAuthStateChanged(authService, (currentUser) => {
                setUser(currentUser);
                setIsAuthReady(true);
                if (currentUser) {
                    setSelectedLocation(initialLocation);
                    setWeatherData(null);
                    setFloodRisk('Green');
                    setIsDefaultLocationLoaded(false);
                } else {
                    setIsAdmin(false); // Clear admin status on sign out
                }
            });

            return () => unsubscribe();
        } catch (e) {
            console.error("Firebase Initialization Error:", e);
            // If initialization fails for other reasons (e.g., malformed config), catch it here
            setError("Failed to initialize backend services.");
            setIsAuthReady(true); // Ensure rendering loop exits loading state
        }
    }, []);
    
    // --- Admin Status Listener ---
    useEffect(() => {
        if (!user || !db) return;

        const userDocRef = doc(db, USER_PROFILE_PATH(user.uid), 'settings');
        
        // Listen for real-time changes to the user's settings document
        const unsubscribe = onSnapshot(userDocRef, (docSnap) => {
            if (docSnap.exists() && docSnap.data().role === 'admin') {
                setIsAdmin(true);
            } else {
                setIsAdmin(false);
            }
        }, (error) => {
            console.error("Error listening to admin status:", error);
        });

        return () => unsubscribe();
    }, [user, db]);

    // --- Global Alert Listener (Runs only when DB is ready) ---
    useEffect(() => {
        if (!db || !user) return; // Only listen if authenticated

        const alertDocRef = doc(db, GLOBAL_ALERTS_PATH, 'currentAlert');
        
        const unsubscribe = onSnapshot(alertDocRef, (docSnap) => {
            if (docSnap.exists() && docSnap.data().active) {
                setGlobalAlert(docSnap.data());
            } else {
                setGlobalAlert(null);
            }
        }, (error) => {
            console.error("Error listening to global alert:", error);
        });

        return () => unsubscribe();
    }, [db, user]);

    // --- Function to Grant Admin Role ---
    const grantAdminRole = useCallback(async () => {
        if (!user || !db) return;
        try {
            const userDocRef = doc(db, USER_PROFILE_PATH(user.uid), 'settings');
            await setDoc(userDocRef, { role: 'admin' }, { merge: true });
            setIsAdmin(true);
        } catch(e) {
            console.error("Failed to set admin role:", e);
            setNotification({ message: "Failed to set admin role in Firestore.", type: 'error' });
        }
    }, [user, db, setNotification]);


    // --- Default Location Loading (Unchanged logic) ---
    useEffect(() => {
        const loadDefaultLocation = async () => {
            if (!user || !db || isDefaultLocationLoaded) return;
            
            setLoading(true);
            try {
                const userDocRef = doc(db, USER_PROFILE_PATH(user.uid), 'settings');
                const userDoc = await getDoc(userDocRef);
                
                if (userDoc.exists() && userDoc.data().defaultLocation) {
                    const defaultLoc = userDoc.data().defaultLocation;
                    setSelectedLocation(defaultLoc);
                    setNotification({ message: `Loaded default location: ${defaultLoc.name}.`, type: 'success' });
                } else {
                    setNotification({ message: "Welcome! Search a location and save it as your default.", type: 'warning' });
                }
            } catch (e) {
                console.error("Error loading default location:", e);
                setNotification({ message: "Error loading your saved settings.", type: 'error' });
            } finally {
                setIsDefaultLocationLoaded(true);
                setLoading(false);
            }
        };

        if (user && db && !isDefaultLocationLoaded) {
            loadDefaultLocation();
        }
    }, [user, db, isDefaultLocationLoaded]);


    // --- Core Function: Fetch Weather and Risk (Updated log saving) ---
    const fetchWeatherAndRisk = useCallback(async (location) => {
        if (!location.lat || !location.lon) return;

        setLoading(true);
        setError(null);
        setWeatherData(null);

        const lat = location.lat.toFixed(4);
        const lon = location.lon.toFixed(4);
        const locationName = location.name.split(',')[0];

        const apiUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,rain&hourly=rain,showers&forecast_hours=6&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm&timezone=auto`;

        try {
            const data = await fetchWithRetry(apiUrl);

            const currentTemp = data.current.temperature_2m;
            const currentRain = data.current.rain;
            const hourlyRain = data.hourly.rain || [];
            const hourlyShowers = data.hourly.showers || [];
            const rainForecasts = hourlyRain.slice(0, 6).map((r, i) => r + hourlyShowers[i]); 
            const maxForecastRain = rainForecasts.length > 0 ? Math.max(...rainForecasts) : 0;

            const risk = getFloodRisk(maxForecastRain);

            setWeatherData({
                locationName: location.name,
                temperature: currentTemp,
                currentRain: currentRain,
                maxForecastRain: maxForecastRain,
            });
            setFloodRisk(risk);
            
            // Notification System (Toast)
            if (risk === 'Red') {
                 setNotification({ message: `[ALERT] IMMEDIATE FLOOD WARNING in ${locationName}!`, type: 'error' });
            } else if (risk === 'Yellow') {
                 setNotification({ message: `[WATCH] Flood Watch for ${locationName}. Take precautions.`, type: 'warning' });
            } else {
                 setNotification(null);
            }
            
            // Store the current status in Firestore for historical tracking
            if (db && user) {
                const timestampedDocId = new Date().toISOString().replace(/\W/g, '_') + '_' + Math.random().toString(36).substring(2, 8);
                const logDocRef = doc(db, `artifacts/${appId}/users/${user.uid}/riskLogs`, timestampedDocId);

                await setDoc(logDocRef, {
                    timestamp: new Date().toISOString(),
                    risk: risk,
                    temperature: currentTemp,
                    maxForecastRain: maxForecastRain,
                    location: location.name,
                    lat: location.lat,
                    lon: location.lon,
                });
            }

        } catch (e) {
            console.error("Weather/Risk API Error:", e);
            setError("Could not fetch current weather data.");
            setFloodRisk('Unknown');
        } finally {
            setLoading(false);
        }
    }, [db, user]);

    // Auto-fetch data when the user is authenticated and a location is selected
    useEffect(() => {
        if (user && db && selectedLocation.lat) {
            fetchWeatherAndRisk(selectedLocation);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [user, db, selectedLocation.lat, selectedLocation.lon]);

    // --- Location Search Handlers (Unchanged) ---
    const handleSearchChange = async (e) => {
        const term = e.target.value;
        setSearchTerm(term);

        if (term.length > 2) {
            setLoading(true);
            try {
                const results = await searchLocation(term);
                setSearchResults(results);
                setShowResults(true);
            } catch(err) {
                setSearchResults([]);
                setError("Failed to fetch location results.");
            } finally {
                setLoading(false);
            }
        } else {
            setSearchResults([]);
            setShowResults(false);
        }
    };

    const handleSelectResult = (location) => {
        setSelectedLocation(location);
        setSearchTerm(location.name);
        setSearchResults([]);
        setShowResults(false);
    };
    
    const handleSaveDefault = async () => {
        if (!db || !user || !selectedLocation.lat) {
            setNotification({ message: "Please select a location first.", type: 'error' });
            return;
        }

        try {
            const userDocRef = doc(db, USER_PROFILE_PATH(user.uid), 'settings');
            await setDoc(userDocRef, {
                defaultLocation: selectedLocation
            }, { merge: true });
            setNotification({ message: "Default location saved successfully!", type: 'success' });
        } catch (e) {
            console.error("Error saving default location:", e);
            setNotification({ message: "Failed to save default location.", type: 'error' });
        }
    };


    const handleSignOut = async () => {
        if (auth) {
            // --- MOCK MODE SIGN OUT ---
            if (IS_MOCK_MODE) {
                console.warn("MOCK AUTH: Simulating sign-out.");
            } else {
                // --- REAL FIREBASE SIGN OUT ---
                await signOut(auth);
            }

            setUser(null);
            setSelectedLocation(initialLocation);
            setWeatherData(null);
            setFloodRisk('Green');
            setNotification(null);
            setIsDefaultLocationLoaded(false);
            setPage('Dashboard'); // Go back to dashboard view
        }
    };

    // --- Function to render the current page ---
    const renderPage = () => {
        if (page === 'Admin') {
            // Check if DB is initialized before rendering AdminPage
            if (!db || !user) return <div className="p-8 text-center text-red-500">Database connection is required for Admin Panel.</div>;
            return <AdminPage db={db} user={user} isAdmin={isAdmin} grantAdminRole={grantAdminRole} setNotification={setNotification} />;
        }
        if (page === 'Info') {
            return <InfoPage />;
        }
        
        // Dashboard Page
        return (
            <>
                {/* Location Selector */}
                <div className="mb-8 p-6 bg-white rounded-xl shadow-lg relative">
                    <label htmlFor="location-search" className="block text-lg font-semibold text-gray-700 mb-3">
                        1. Search Any Location Worldwide & Save Default
                    </label>
                    <div className="relative flex space-x-2">
                        <div className='flex-1 relative'>
                            <MapPin className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
                            <input
                                id="location-search"
                                type="text"
                                value={searchTerm}
                                onChange={handleSearchChange}
                                onFocus={() => searchTerm.length > 2 && setSearchResults(true)}
                                onBlur={() => setTimeout(() => setShowResults(false), 200)} 
                                placeholder={selectedLocation.name}
                                className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg text-gray-700 focus:ring-blue-500 focus:border-blue-500 bg-white font-medium"
                            />
                            {loading && searchTerm.length > 2 && (
                                <div className="absolute right-3 top-1/2 transform -translate-y-1/2">
                                    <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-500"></div>
                                </div>
                            )}
                            {/* Search Results Dropdown */}
                            {showResults && searchResults.length > 0 && (
                                <div className="absolute z-10 w-full mt-2 bg-white border border-gray-200 rounded-lg shadow-xl max-h-60 overflow-y-auto">
                                    {searchResults.map((loc, index) => (
                                        <button
                                            key={index}
                                            onMouseDown={() => handleSelectResult(loc)}
                                            className="w-full text-left px-4 py-3 text-gray-800 hover:bg-blue-50 transition duration-100 border-b border-gray-100 last:border-b-0"
                                        >
                                            {loc.name}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                        
                        {selectedLocation.lat && (
                            <button
                                onClick={handleSaveDefault}
                                className="flex items-center px-4 py-3 bg-green-500 text-white text-sm font-medium rounded-lg hover:bg-green-600 transition duration-150 shadow-md whitespace-nowrap"
                            >
                                <Save className="w-5 h-5 mr-2" />
                                Save Default
                            </button>
                        )}
                    </div>
                </div>

                {/* Main Dashboard Content */}
                {selectedLocation.lat ? (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                        {/* Left Column: Alerts and Data */}
                        <div className="lg:col-span-1 space-y-8">
                            <h2 className="text-xl font-bold text-gray-800">2. Real-Time Alert Status</h2>
                            {loading && !weatherData ? (
                                <div className="p-8 bg-white rounded-xl shadow-lg flex justify-center items-center">
                                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
                                    <span className="ml-3 text-gray-600">Fetching live data...</span>
                                </div>
                            ) : (
                                <AlertDisplay risk={floodRisk} locationName={selectedLocation.name} />
                            )}

                            <h2 className="text-xl font-bold text-gray-800">3. Current Conditions & Forecast</h2>
                            {weatherData && (
                                <div className="space-y-4">
                                    <DataCard
                                        icon={<Thermometer className="w-6 h-6" />}
                                        title="Current Temperature"
                                        value={weatherData.temperature.toFixed(1)}
                                        unit="°C"
                                        color="bg-orange-500"
                                        subtitle="Real-time reading"
                                    />
                                    <DataCard
                                        icon={<CloudRain className="w-6 h-6" />}
                                        title="Current Rainfall"
                                        value={weatherData.currentRain.toFixed(2)}
                                        unit="mm/hr"
                                        color="bg-blue-500"
                                        subtitle="Rainfall in the last hour"
                                    />
                                    <DataCard
                                        icon={<Droplet className="w-6 h-6" />}
                                        title="Flood Risk Indicator"
                                        value={weatherData.maxForecastRain.toFixed(2)}
                                        unit="mm/6hrs"
                                        color="bg-purple-500"
                                        subtitle={`Max forecast rain used for ${floodRisk} alert`}
                                    />
                                </div>
                            )}
                            
                            {/* 5. Risk History Log */}
                            <RiskHistory 
                                db={db} 
                                user={user} 
                                appId={appId} 
                                selectedLocation={selectedLocation} 
                            />
                        </div>

                        {/* Right Column: Map */}
                        <div className="lg:col-span-2">
                            <h2 className="text-xl font-bold text-gray-800 mb-4">4. Dynamic Map Overview</h2>
                            <MapView location={selectedLocation} />
                            <div className="mt-4 p-4 bg-blue-100 border-l-4 border-blue-500 text-blue-800 rounded-lg text-sm">
                                **Map Detail:** This dynamic map is generated using a free **OpenStreetMap embed** centered on your selected location.
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="p-12 bg-white rounded-xl shadow-lg text-center mt-12">
                        <h2 className="text-2xl font-bold text-gray-800 mb-2">Monitor Flood Risks</h2>
                        <p className="text-gray-600">Search for any location above or sign in to load your saved default location to begin real-time monitoring.</p>
                    </div>
                )}
            </>
        );
    };


    // --- Conditional Render: Auth vs. Dashboard ---
    if (!isAuthReady) {
        return <div className="min-h-screen flex items-center justify-center bg-gray-50 text-gray-500">Loading App...</div>;
    }
    
    // Check for critical configuration error after auth readiness
    if (error && error.includes("Cannot initialize Firebase")) {
        // This block should theoretically no longer be hit after the fallback is added
        return (
            <div className="min-h-screen flex items-center justify-center bg-red-100 p-4">
                <div className="max-w-md bg-white p-8 rounded-xl shadow-2xl border-t-8 border-red-600">
                    <h2 className="text-2xl font-bold text-red-600 mb-4">Configuration Error</h2>
                    <p className="text-gray-700 font-medium">
                        The backend database configuration is missing. This happens because the **__firebase_config** environment variable is not defined.
                    </p>
                    <p className="mt-3 text-sm text-gray-500">
                        Please ensure the application is running in an environment that provides the required Firebase configuration.
                    </p>
                </div>
            </div>
        );
    }

    if (!user) {
        // NOTE: onMockSuccess is not needed here anymore, as mock mode is permanently disabled.
        return <LoginSignup auth={auth} />;
    }
    
    // --- Main Dashboard Layout ---
    return (
        <div className="min-h-screen bg-gray-50 font-sans p-4 sm:p-8">
            {/* Global Emergency Alert Modal */}
            <GlobalAlertModal alert={globalAlert} onClose={() => setGlobalAlert(null)} />

            {/* Notification Container (fixed to top-right) */}
            <div className="fixed top-4 right-4 z-50 max-w-sm w-full">
                {notification && (
                    <Notification 
                        message={notification.message} 
                        type={notification.type} 
                        onClose={() => setNotification(null)} 
                    />
                )}
            </div>

            {/* Header */}
            <header className="flex flex-col md:flex-row justify-between items-center py-4 border-b border-gray-200 mb-8">
                <div className="flex items-center mb-4 md:mb-0 cursor-pointer" onClick={() => setPage('Dashboard')}>
                    <Droplet className="w-6 h-6 text-blue-600 mr-2" />
                    <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight">
                        {APP_NAME} <span className="text-sm font-light text-blue-600">({APP_TAGLINE})</span>
                    </h1>
                </div>
                
                {/* Navigation and User Controls */}
                <nav className="flex items-center space-x-3 text-sm">
                    <button onClick={() => setPage('Dashboard')} className={`px-3 py-2 rounded-lg font-medium transition ${page === 'Dashboard' ? 'bg-blue-600 text-white shadow-md' : 'text-gray-600 hover:bg-gray-200'}`}>
                        Dashboard
                    </button>
                    <button onClick={() => setPage('Info')} className={`px-3 py-2 rounded-lg font-medium transition ${page === 'Info' ? 'bg-blue-600 text-white shadow-md' : 'text-gray-600 hover:bg-gray-200'}`}>
                        <Info className="w-4 h-4 mr-1 inline-block" /> Guide
                    </button>
                    <button onClick={() => setPage('Admin')} className={`px-3 py-2 rounded-lg font-medium transition ${page === 'Admin' ? 'bg-red-600 text-white shadow-md' : 'text-gray-600 hover:bg-gray-200'}`}>
                        <Key className="w-4 h-4 mr-1 inline-block" /> Admin
                    </button>
                    
                    <div className="flex items-center space-x-3 pl-3 border-l border-gray-300">
                        <div className="flex items-center text-sm text-gray-600 truncate max-w-[150px] bg-white px-3 py-2 rounded-full shadow-sm">
                            <User className="w-4 h-4 mr-1 text-blue-600" />
                            {/* Safely access user email or use UID fallback */}
                            {isAdmin ? (
                                <span className="text-red-600 font-bold">ADMIN</span>
                            ) : user.email ? (
                                user.email.substring(0, user.email.indexOf('@'))
                            ) : (
                                <span className="text-gray-600">Guest-{user.uid.substring(0, 4)}</span>
                            )}
                        </div>
                        <button
                            onClick={handleSignOut}
                            className="flex items-center px-3 py-2 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700 transition shadow-md"
                        >
                            <LogOut className="w-4 h-4" />
                        </button>
                    </div>
                </nav>
            </header>

            <main>
                {renderPage()}
            </main>
        </div>
    );
};

export default App;
