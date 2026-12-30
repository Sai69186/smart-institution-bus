import React, { createContext, useState, useEffect, useCallback, useRef } from 'react';
import { io as socketIO } from 'socket.io-client';
import { getStudentAlerts } from '../utils/studentHelpers';
import { apiFetch, apiFetchJson } from '../utils/apiFetch';
import { API_URL as API, SOCKET_URL } from '../utils/config';

export { getMyStudent, getStudentAlerts, minsToTime, computeHistoryStats, weatherDelayMins } from '../utils/studentHelpers';

export const AppContext = createContext();

// ── Geo constants — expanded bounding box covering all routes ─────────────────
// NW: Narasaraopeta (16.22°N, 80.06°E) → SE: Repalle/Bapatla (15.89°N, 80.83°E)
// Also covers Gollapudi/Vijayawada (16.52°N, 80.60°E)
const CANVAS_W = 800, CANVAS_H = 480;
const GEO_TOP_LEFT     = { lat: 16.6000, lng: 79.6000 };  // NW corner — past Narasaraopeta
const GEO_BOTTOM_RIGHT = { lat: 15.8000, lng: 81.0000 };  // SE corner — past Bapatla/Repalle

export const canvasToLatLng = (x, y) => ({
  lat: GEO_TOP_LEFT.lat + (y / CANVAS_H) * (GEO_BOTTOM_RIGHT.lat - GEO_TOP_LEFT.lat),
  lng: GEO_TOP_LEFT.lng + (x / CANVAS_W) * (GEO_BOTTOM_RIGHT.lng - GEO_TOP_LEFT.lng)
});

export const latLngToCanvas = (lat, lng) => ({
  x: Math.round(((lng - GEO_TOP_LEFT.lng) / (GEO_BOTTOM_RIGHT.lng - GEO_TOP_LEFT.lng)) * CANVAS_W),
  y: Math.round(((lat - GEO_TOP_LEFT.lat) / (GEO_BOTTOM_RIGHT.lat - GEO_TOP_LEFT.lat)) * CANVAS_H)
});

export const haversineKm = (a, b) => {
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const sin2 = Math.sin(dLat/2)**2 + Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.asin(Math.sqrt(sin2));
};

// Real GPS coordinates for all bus stops on routes to Vignan LARA (Vadlamudi)
// Covers: Guntur, Tenali, Amaravati, Chebrolu, Narasaraopeta,
//         Bapatla, Repalle, Ponnuru, Gollapudi directions
// Sources: Wikipedia, latlong.net, OpenStreetMap
export const STOP_COORDS = {
  // ── Campus ────────────────────────────────────────────────────────────────
  'Vignan LARA — Main Campus':     { lat: 16.2328, lng: 80.5501 },
  'Hostel Block — VLITS':          { lat: 16.2322, lng: 80.5510 },
  // ── Vadlamudi / Ippatam ───────────────────────────────────────────────────
  'Vadlamudi Bus Stand':           { lat: 16.2370, lng: 80.5580 },
  'Ippatam Village':               { lat: 16.4376, lng: 80.6155 },
  // ── Guntur city ───────────────────────────────────────────────────────────
  'Guntur RTC Complex':            { lat: 16.2956, lng: 80.4561 },
  'Lakshmipuram, Guntur':          { lat: 16.3095, lng: 80.4323 },
  'Brodipet Stop':                 { lat: 16.2890, lng: 80.4780 },
  'Arundelpet Junction':           { lat: 16.3040, lng: 80.4560 },
  'Guntur Highway Gate':           { lat: 16.2950, lng: 80.4700 },
  'Nallapadu Gate':                { lat: 16.2680, lng: 80.5050 },
  // ── Chebrolu / Thullur ────────────────────────────────────────────────────
  'Chebrolu Bus Stand':            { lat: 16.1975, lng: 80.5258 },
  'Thullur Village':               { lat: 16.5275, lng: 80.4681 },
  // ── Tenali area ───────────────────────────────────────────────────────────
  'Tenali Bus Stand':              { lat: 16.2378, lng: 80.6464 },
  'Tenali Railway Station Stop':   { lat: 16.2440, lng: 80.6400 },
  'Angalakuduru':                  { lat: 16.2392, lng: 80.6117 },
  'Kollipara Village Stop':        { lat: 16.2877, lng: 80.7519 },
  'Kolluru Village':               { lat: 16.1847, lng: 80.7961 },
  // ── Amaravati / Mangalagiri ───────────────────────────────────────────────
  'Amaravati Capital Stop':        { lat: 16.5165, lng: 80.5159 },
  'Undavalli Junction':            { lat: 16.4890, lng: 80.5940 },
  'Tadepalli Gate':                { lat: 16.4820, lng: 80.6020 },
  'Mangalagiri Bypass':            { lat: 16.4300, lng: 80.5580 },
  // ── Narasaraopeta (~60 km NW) ────────────────────────────────────────────
  'Narasaraopeta Bus Stand':       { lat: 16.2253, lng: 80.0655 },
  'Sattenapalli Junction':         { lat: 16.3916, lng: 80.1511 },
  'Piduguralla Stop':              { lat: 16.4730, lng: 79.8870 },
  'Vinukonda Road Stop':           { lat: 16.0539, lng: 79.7366 },
  // ── Bapatla (~55 km south) ────────────────────────────────────────────────
  'Bapatla Bus Stand':             { lat: 15.8966, lng: 80.4604 },
  'Bapatla Railway Station Stop':  { lat: 15.9010, lng: 80.4580 },
  'Cherukupalli Junction':         { lat: 16.0494, lng: 80.6805 },
  // ── Repalle ───────────────────────────────────────────────────────────────
  'Repalle Bus Stand':             { lat: 16.0170, lng: 80.8280 },
  'Karlapalem Stop':               { lat: 16.0700, lng: 80.6900 },
  'Nizampatnam Road Stop':         { lat: 15.9030, lng: 80.6770 },
  // ── Ponnuru (~30 km S) ────────────────────────────────────────────────────
  'Ponnuru Bus Stand':             { lat: 16.0655, lng: 80.5520 },
  'Muppalla Village':              { lat: 16.3207, lng: 80.0919 },
  'Bhattiprolu Stop':              { lat: 16.1026, lng: 80.7807 },
  // ── Gollapudi / Vijayawada ────────────────────────────────────────────────
  'Gollapudi Bus Stop':            { lat: 16.5000, lng: 80.5720 },
  'Vijayawada Bypass':             { lat: 16.5150, lng: 80.6000 },
  'Kankipadu Road Stop':           { lat: 16.4300, lng: 80.6500 },
};

// ETA calculation from lat/lng using stop sequence
// Improvements: road factor, dwell time per stop, speed floor, peak hour penalty
// Accepts optional extraCoords map (DB stop coords) to supplement static STOP_COORDS
export const calcStopETAs = (busLat, busLng, stopSequence, speedKmh = 30, extraCoords = {}) => {
  if (!busLat || !busLng || !stopSequence?.length) return {};

  const ROAD_FACTOR  = 1.35;  // road distance ≈ 35% longer than straight-line
  const DWELL_MINS   = 1.5;   // minutes dwell at each intermediate stop
  const MIN_SPEED    = 25;    // floor when bus is slow/stopped (km/h)
  const PEAK_PENALTY = 0.15;  // 15% extra during 7–9 AM school rush

  const effectiveSpeed = Math.min(60, Math.max(MIN_SPEED, speedKmh || MIN_SPEED));

  const hour = new Date().getHours();
  const peakMult = (hour >= 7 && hour < 9) ? (1 + PEAK_PENALTY) : 1;

  const busPos = { lat: busLat, lng: busLng };
  const etas   = {};
  let travelMins = 0;
  let prev       = busPos;

  for (let i = 0; i < stopSequence.length; i++) {
    const stopName = stopSequence[i];
    const coord    = extraCoords[stopName] || STOP_COORDS[stopName];
    if (!coord) continue;

    const segKm   = haversineKm(prev, coord) * ROAD_FACTOR;
    travelMins   += (segKm / effectiveSpeed) * 60 * peakMult;

    // Dwell at every stop except the last
    if (i < stopSequence.length - 1) travelMins += DWELL_MINS;

    etas[stopName] = Math.max(0, Math.round(travelMins));
    prev = coord;
  }
  return etas;
};

// Legacy canvas-based ETA (kept for StudentBusMap compatibility)
export const calcStopETAsCanvas = (busX, busY, coordIndex, routeCoords, speedKmh = 30) => {
  const busPos = canvasToLatLng(busX, busY);
  const etas = {};
  let distKm = 0, prev = busPos;
  for (let i = coordIndex; i < routeCoords.length; i++) {
    const pt = routeCoords[i];
    const ptPos = canvasToLatLng(pt.x, pt.y);
    distKm += haversineKm(prev, ptPos);
    if (pt.stop) etas[pt.stop] = Math.round((distKm / speedKmh) * 60);
    prev = ptPos;
  }
  return etas;
};

// Build routeCoords array from stopSequence for canvas rendering
export const buildRouteCoords = (stopSequence) =>
  (stopSequence || []).map(name => {
    const coord = STOP_COORDS[name];
    if (!coord) return { x: 400, y: 240, stop: name };
    return latLngToCanvas(coord.lat, coord.lng);
  }).map((pt, i) => ({ ...pt, stop: stopSequence[i] }));

// Normalise a DB bus document → frontend bus object
const normaliseBus = (b) => ({
  id:            b._id || b.id,
  number:        b.busNumber,
  driver:        b.driverName || 'Unassigned',
  driverId:      b.driverId,
  capacity:      b.capacity || 50,
  occupied:      b.occupied || 0,
  status:        b.status   || 'Standby',
  route:         b.route    || '',
  stopSequence:  b.stopSequence || [],
  remainingStops: b.remainingStops || b.stopSequence || [],
  startingPoint: b.startingPoint || (b.stopSequence?.[0] || ''),
  startingLat:   b.startingLat,
  startingLng:   b.startingLng,
  routeCoords:   buildRouteCoords(b.stopSequence),
  coordIndex:    b.coordIndex  || 0,
  x:             b.canvasX     || 400,
  y:             b.canvasY     || 240,
  gpsLat:        b.gpsLat,
  gpsLng:        b.gpsLng,
  gpsUpdatedAt:  b.gpsUpdatedAt,
  speed:         b.speed        || 0,
  fuel:          b.fuel         || 100,
  nextStop:      b.nextStop     || (b.stopSequence?.[0] || ''),
  eta:           b.etaToNextStop || 0,
  driverRiskScore:      b.driverRiskScore || 0,
  driverSuspended:      b.driverSuspended || false,
  lastOptimizedAt:      b.lastOptimizedAt || null,
  totalRouteDistanceKm: b.totalRouteDistanceKm ?? null,
  driverChecklist:      (b.driverChecklist || []).map(c => ({ task: c.task, done: c.done }))
});

export const AppProvider = ({ children }) => {
  // Theme state
  const [theme, setTheme] = useState('light');
  
  // Auth state — currentUser includes: { id, role, name, email, phone, studentId?, busId?, token }
  const [currentUser, setCurrentUser] = useState(() => {
    // Restore session from localStorage on page reload
    try {
      const saved = localStorage.getItem('transitUser');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  // ── Stable primitive extracts — used in useEffect/useCallback dep arrays ──
  // Rolldown (Vite 8) does not support optional chaining inside dep arrays.
  // Extract here once; components read these stable references.
  const userToken       = currentUser ? currentUser.token          : null;
  const userRole        = currentUser ? currentUser.role           : null;
  const userInstitutionId = currentUser ? currentUser.institutionId  : null;
  const userId          = currentUser ? (currentUser._id || currentUser.id) : null;
  const userStudentId   = currentUser ? currentUser.studentId       : null;

  // ── Central API fetch helper with current user session bound ─────────────
  const contextApiFetch = useCallback((path, opts = {}) => {
    return apiFetchJson(path, { user: currentUser, setCurrentUser, ...opts });
  }, [currentUser]);

  // Persist / clear session
  useEffect(() => {
    if (currentUser) {
      localStorage.setItem('transitUser', JSON.stringify(currentUser));
    } else {
      localStorage.removeItem('transitUser');
    }
  }, [currentUser]);

  // ── Startup: expire stale tokens, proactively refresh tokens near expiry ──
  useEffect(() => {
    if (!currentUser?.token) return;

    // Decode exp without verifying signature (client-side check only)
    const decodeExp = (t) => {
      try { return JSON.parse(atob(t.split('.')[1])).exp; } catch { return 0; }
    };
    const exp = decodeExp(currentUser.token);
    const msRemaining = exp * 1000 - Date.now();

    // Already expired — log out immediately
    if (msRemaining <= 0) {
      setCurrentUser(null);
      return;
    }

    // Within 24h of expiry — refresh in background
    if (msRemaining < 24 * 60 * 60 * 1000) {
      fetch(`${API}/auth/refresh`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      })
        .then(r => r.ok ? r.json() : null)
        .then(data => {
          if (data?.token) setCurrentUser(u => ({ ...u, token: data.token }));
        })
        .catch(() => {});
    }

    // Schedule auto-logout 30s before token expires (safety net)
    const logoutIn = Math.max(0, msRemaining - 30_000);
    const timer = setTimeout(() => setCurrentUser(null), logoutIn);
    return () => clearTimeout(timer);
  }, [userToken]);

  const [studentFeedbacks, setStudentFeedbacks] = useState([]);

  // ── API: Register new user ──
  const registerUser = async ({ name, email, password, phone, role, dept, year, boardingStop, busNumber, institutionId }) => {
    try {
      const res = await fetch(`${API}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, phone, role, dept, year, boardingStop, busNumber, institutionId })
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message || 'Registration failed.' };
      return { success: true };
    } catch {
      return { success: false, message: 'Cannot reach server. Is the backend running?' };
    }
  };

  // ── API: Fetch public institutions list (for signup dropdown) ──
  const fetchPublicInstitutions = async () => {
    try {
      const res = await fetch(`${API}/institutions/public`);
      if (!res.ok) return [];
      return await res.json(); // [{ _id, name, city }]
    } catch { return []; }
  };

  // ── API: Login ──
  const loginUser = async ({ email, password }) => {
    try {
      const res = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message || 'Login failed.' };
      return { success: true, user: data.user, token: data.token };
    } catch {
      return { success: false, message: 'Cannot reach server. Is the backend running?' };
    }
  };

  // ── API: Request MFA OTP ──
  const requestOTP = async (email) => {
    try {
      const res = await fetch(`${API}/auth/request_otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message };
      return { success: true, message: data.message, devCode: data.devCode };
    } catch {
      return { success: false, message: 'Cannot reach server.' };
    }
  };

  // ── API: Verify MFA OTP ──
  const verifyOTP = async (email, code) => {
    try {
      const res = await fetch(`${API}/auth/verify_otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code })
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message };
      return { success: true };
    } catch {
      return { success: false, message: 'Cannot reach server.' };
    }
  };

  // ── API: Fetch & merge student transit profile ──
  const fetchStudentProfile = useCallback(async (user) => {
    if (!user?.token || user.role !== 'student') return null;
    try {
      const res = await fetch(`${API}/students/me`, {
        headers: { Authorization: `Bearer ${user.token}` }
      });
      const data = await res.json();
      if (!res.ok) return null;

      const raw = data.student;

      // Normalise DB field names → frontend field names used across all views
      const profile = {
        ...raw,
        id:           raw._id?.toString() || raw.id,
        dept:         raw.department  || raw.dept || '',
        boardingStop: raw.pickupPoint || raw.boardingStop || '',
        assignedBus:  raw.assignedBus  || '',
        assignedRoute: raw.assignedRoute || '',
        predBoardingTime:   raw.predBoardingTime   || '--:--',
        actualBoardingTime: raw.actualBoardingTime || '--:--',
        attendanceStatus:   raw.attendanceStatus   || 'Waiting',
      };

      setStudents(prev => {
        // Match by _id, id, studentId, or email — whichever lands first
        const idx = prev.findIndex(s =>
          s.id        === profile.id ||
          s._id       === profile.id ||
          s.studentId === profile.studentId ||
          s.email     === profile.email
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...profile };
          return next;
        }
        return [profile, ...prev];
      });

      const profileId = profile.id || profile._id;
      if (profileId && user.studentId !== profileId) {
        setCurrentUser(prev => prev ? { ...prev, studentId: profileId } : prev);
      }

      return profile;
    } catch {
      return null;
    }
  }, []);

  // ── API: Update student transit profile ──
  const updateStudentProfile = async ({ dept, year, phone, boardingStop }) => {
    try {
      const res = await fetch(`${API}/students/me`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentUser?.token}`
        },
        body: JSON.stringify({ dept, year, phone, boardingStop })
      });
      const data = await res.json();
      if (!res.ok) {
        triggerToast(data.message || 'Update failed.', 'danger');
        return false;
      }

      const profile = data.student;
      setStudents(prev => {
        const idx = prev.findIndex(s => s.id === profile.id || s.id === profile._id);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...profile };
          return next;
        }
        return [...prev, profile];
      });
      triggerToast('Transit profile updated!', 'success');
      return true;
    } catch {
      triggerToast('Cannot reach server.', 'danger');
      return false;
    }
  };

  // ── API: Load student's feedback history ──
  const fetchStudentFeedbacks = useCallback(async (user) => {
    if (!user?.token || user.role !== 'student') return;
    try {
      const res = await fetch(`${API}/students/me/feedbacks`, {
        headers: { Authorization: `Bearer ${user.token}` }
      });
      const data = await res.json();
      if (!res.ok) return;

      setStudentFeedbacks(data.feedbacks || []);
    } catch { /* keep local state */ }
  }, []);

  // ── API: Save notification preferences ──
  const saveNotificationPrefs = async (prefs) => {
    if (currentUser?.role !== 'student' || !currentUser?.token) {
      triggerToast('Notification preferences saved.', 'success');
      return true;
    }
    try {
      const res = await fetch(`${API}/students/me/notifications`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentUser.token}`
        },
        body: JSON.stringify(prefs)
      });
      if (!res.ok) {
        triggerToast('Failed to save preferences.', 'danger');
        return false;
      }
      triggerToast('Notification preferences saved.', 'success');
      return true;
    } catch {
      triggerToast('Cannot reach server.', 'danger');
      return false;
    }
  };

  // Sync student profile & feedbacks when student logs in
  useEffect(() => {
    if (currentUser?.role === 'student' && currentUser?.token) {
      fetchStudentProfile(currentUser);
      fetchStudentFeedbacks(currentUser);
    } else {
      setStudentFeedbacks([]);
    }
  }, [userId, userRole, userToken, fetchStudentProfile, fetchStudentFeedbacks]);

  // ── API: Update profile ──
  const updateUserProfile = async ({ name, email, phone, password }) => {
    try {
      const res = await fetch(`${API}/auth/update_profile`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${currentUser?.token}`
        },
        body: JSON.stringify({ name, email, phone, password })
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Update failed.', 'danger'); return; }
      // Update currentUser with new values from DB
      setCurrentUser(prev => ({ ...prev, ...data.user }));
      triggerToast('Profile updated successfully!', 'success');
    } catch {
      triggerToast('Cannot reach server.', 'danger');
    }
  };

  // Live weather & academic state (controls AI prediction behavior)
  const [weather, setWeather] = useState('Sunny');
  const [weatherSource, setWeatherSource] = useState('loading'); // 'loading' | 'campus' | 'gps' | 'manual'
  const [weatherToday,   setWeatherToday]   = useState('Sunny'); // current
  const [weatherTomorrow,setWeatherTomorrow] = useState(null);   // tomorrow forecast
  const [academicPeriod, setAcademicPeriod] = useState('Regular Semester');
  const [academicPeriodUpdatedBy, setAcademicPeriodUpdatedBy] = useState(null);

  // ── WMO code → our 3-state model ──────────────────────────────────────────
  const wmoToCondition = (code, precip = 0) => {
    if (code === 45 || code === 48) return 'Foggy';
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || precip > 0.2) return 'Rainy';
    if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) return 'Rainy';
    if (code >= 95) return 'Rainy';
    return 'Sunny';
  };

  // ── Fetch weather from Open-Meteo for any lat/lng ─────────────────────────
  // Returns { today, tomorrow } conditions. No API key required.
  const fetchWeatherForLocation = useCallback(async (lat, lng) => {
    try {
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${lat}&longitude=${lng}` +
        `&current=weather_code,precipitation` +
        `&daily=weather_code,precipitation_sum` +
        `&timezone=auto&forecast_days=2`
      );
      if (!res.ok) return null;
      const data = await res.json();
      const todayCode    = data.current?.weather_code  ?? 0;
      const todayPrecip  = data.current?.precipitation ?? 0;
      const todayCondition = wmoToCondition(todayCode, todayPrecip);

      // Tomorrow: day index 1 in daily arrays
      let tomorrowCondition = null;
      if (data.daily?.weather_code?.length > 1) {
        const tCode   = data.daily.weather_code[1]     ?? 0;
        const tPrecip = data.daily.precipitation_sum[1] ?? 0;
        tomorrowCondition = wmoToCondition(tCode, tPrecip);
      }
      return { today: todayCondition, tomorrow: tomorrowCondition };
    } catch {
      return null;
    }
  }, []);

  // ── Auto-fetch weather on login using campus GPS ───────────────────────────
  // Runs once when the user logs in and their institutionId is known.
  // For drivers: re-runs on each GPS push (real device location).
  useEffect(() => {
    if (!currentUser?.token || !currentUser?.institutionId) return;
    let cancelled = false;

    const fetchCampusWeather = async () => {
      try {
        // Get institution campus coords
        const res = await fetch(`${API}/institutions/${currentUser.institutionId}`, {
          headers: { Authorization: `Bearer ${currentUser.token}` },
        });
        if (!res.ok || cancelled) return;
        const inst = await res.json();
        const lat  = inst?.campusLat;
        const lng  = inst?.campusLng;

        if (lat && lng) {
          const wx = await fetchWeatherForLocation(lat, lng);
          if (wx && !cancelled) {
            setWeather(wx.today);
            setWeatherToday(wx.today);
            setWeatherTomorrow(wx.tomorrow);
            setWeatherSource('campus');
          }
        }

        // Sync academicPeriod from institution DB
        if (inst?.academicPeriod && !cancelled) {
          setAcademicPeriod(inst.academicPeriod);
          setAcademicPeriodUpdatedBy(inst.academicPeriodUpdatedBy || null);
        }
      } catch { /* keep defaults */ }
    };

    fetchCampusWeather();
    return () => { cancelled = true; };
  }, [userInstitutionId, userToken, fetchWeatherForLocation]);

  // ── Update weather from driver's live GPS (overrides campus-based) ─────────
  // Called every time the driver pushes GPS. No API key required.
  const fetchWeatherFromGPS = async (lat, lng) => {
    const wx = await fetchWeatherForLocation(lat, lng);
    if (wx) {
      setWeather(wx.today);
      setWeatherToday(wx.today);
      if (wx.tomorrow) setWeatherTomorrow(wx.tomorrow);
      setWeatherSource('gps');
    }
  };

  // ── Update academic period (institution_admin only) ───────────────────────
  const updateAcademicPeriod = useCallback(async (newPeriod) => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/institutions/me/academic-period`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ academicPeriod: newPeriod }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Could not update.', 'danger'); return false; }
      setAcademicPeriod(newPeriod);
      triggerToast(`Academic calendar set to "${newPeriod}".`, 'success');
      return true;
    } catch { triggerToast('Server error.', 'danger'); return false; }
  }, [userToken]);

  // Emergency SOS state
  const [sosActive, setSosActive]   = useState(false);
  const [sosMessages, setSosMessages] = useState([]);

  // ── Safety risk state ─────────────────────────────────────────────────────
  // Live overspeed events received via socket (for admin dashboard live feed)
  const [riskEvents,    setRiskEvents]    = useState([]);   // last 50 overspeed events this session
  const [unackRiskCount, setUnackRiskCount] = useState(0); // unacknowledged count badge
  // Buzzer state for driver — fires when bus:overspeed_buzzer is received
  const [buzzerActive,  setBuzzerActive]  = useState(false);
  const [buzzerEvent,   setBuzzerEvent]   = useState(null); // the triggering event payload

  // Socket.io connection status — shown in Header
  const [socketConnected, setSocketConnected] = useState(false);

  // ── Real buses — fetched from MongoDB via /api/buses ────────────────────────
  const [buses, setBuses] = useState([]);
  const [busesLoading, setBusesLoading] = useState(false);

  const fetchBuses = useCallback(async () => {
    if (!currentUser?.token) return;
    setBusesLoading(true);
    try {
      const res  = await apiFetch('/buses', {
        user: currentUser, setCurrentUser
      });
      if (!res.ok) return;
      const data = await res.json();
      setBuses(data.map(normaliseBus));
    } catch { /* keep existing state */ }
    finally { setBusesLoading(false); }
  }, [userToken]);

  // Fetch buses on login (initial full load)
  // Also fetch institution campus coords so maps show the correct pinned location
  useEffect(() => {
    if (currentUser?.token) {
      fetchBuses();
      fetchBoardingStops();
      fetchInstitutionCampus(currentUser); // inject admin-pinned campus into dbStopCoords
    } else {
      setBuses([]);
    }
  }, [userToken, fetchBuses]);

  // ── Real-time bus updates via Socket.io ───────────────────────────────────
  // Replaces the old 10-second polling interval.
  // Server emits bus:gps_update and bus:status_update whenever a driver pushes.
  useEffect(() => {
    if (!userToken || !userInstitutionId) return;

    const socket = socketIO(SOCKET_URL, {
      // Start with polling, upgrade to WebSocket once connection is stable.
      // This prevents the "WebSocket closed before connection established" error
      // that occurs when WebSocket is tried first on a cold server start.
      transports:           ['polling', 'websocket'],
      auth:                 { token: userToken },
      reconnectionDelay:    3000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: 15,
      timeout:              10000,
    });

    // Join institution room so we only receive our own data
    socket.on('connect', () => {
      setSocketConnected(true);
      socket.emit('join_institution', userInstitutionId);
      // Join personal room so targeted notifications arrive only to this user
      if (userId) {
        socket.emit('join_user', userId);
      }
      // Join role room so role-scoped notifications are routed correctly:
      //   role:student:{instId}  — boarding alerts for all students
      //   role:driver:{instId}   — driver operational alerts
      //   role:admin:{instId}    — fleet/safety alerts for admin + institution_admin
      socket.emit('join_role', {
        role:          userRole,
        institutionId: userInstitutionId,
      });
    });

    socket.on('disconnect', () => setSocketConnected(false));
    socket.on('connect_error', () => setSocketConnected(false));

    // Patch a single bus in state with the GPS update — no full re-fetch needed
    socket.on('bus:gps_update', (update) => {
      setBuses(prev => prev.map(b =>
        b.number === update.busNumber
          ? {
              ...b,
              gpsLat:          update.gpsLat,
              gpsLng:          update.gpsLng,
              gpsUpdatedAt:    update.gpsUpdatedAt,
              speed:           update.speed,
              fuel:            update.fuel      ?? b.fuel,
              status:          update.status,
              nextStop:        update.nextStop,
              eta:             update.etaToNextStop,
              remainingStops:  update.remainingStops || b.remainingStops,
              stopETAs:        update.stopETAs       ?? b.stopETAs,
              driverRiskScore: update.driverRiskScore ?? b.driverRiskScore,
              driverSuspended: update.driverSuspended ?? b.driverSuspended,
            }
          : b
      ));
    });

    // Bus GPS went stale (>5 min silence) — cron flipped it to Standby
    socket.on('bus:gps_stale', (update) => {
      setBuses(prev => prev.map(b =>
        b.number === update.busNumber
          ? { ...b, status: 'Standby', speed: 0, gpsStaleAt: update.staleAt }
          : b
      ));
    });

    // Driver explicitly confirmed arrival at a stop
    socket.on('bus:stop_arrived', (update) => {
      setBuses(prev => prev.map(b =>
        b.number === update.busNumber
          ? { ...b, nextStop: update.nextStop }
          : b
      ));
    });

    // Driver ended the trip
    socket.on('bus:trip_ended', (update) => {
      setBuses(prev => prev.map(b =>
        b.number === update.busNumber
          ? { ...b, status: 'Standby', speed: 0, eta: 0, remainingStops: [] }
          : b
      ));
    });

    // Patch status/delay change
    socket.on('bus:status_update', (update) => {
      setBuses(prev => prev.map(b =>
        b.number === update.busNumber
          ? { ...b, status: update.status, eta: update.etaToNextStop }
          : b
      ));
    });

    // Real-time notification — append to alerts so Header badge + Notifications view update instantly
    socket.on('notification:new', (notif) => {
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const alert = {
        id:      notif._id || Date.now(),
        message: notif.message,
        type:    notif.type || 'info',
        time,
      };
      // Add to persistent alert log (deduplicate by id)
      setAlerts(prev => {
        if (prev.some(a => a.id === alert.id)) return prev;
        return [alert, ...prev.slice(0, 19)];
      });
      // Also show as auto-dismiss toast
      setToasts(prev => [...prev, { ...alert }]);
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== alert.id));
      }, 5000);
    });

    // Academic period changed by institution_admin — sync all open sessions
    socket.on('institution:academic_period_updated', (data) => {
      setAcademicPeriod(data.academicPeriod);
      setAcademicPeriodUpdatedBy(data.updatedBy || null);
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const alert = {
        id:      `academic-${Date.now()}`,
        message: `📅 Academic calendar updated to "${data.academicPeriod}" by ${data.updatedBy || 'admin'}.`,
        type:    'info',
        time,
      };
      setAlerts(prev => prev.some(a => a.id === alert.id) ? prev : [alert, ...prev.slice(0, 19)]);
      setToasts(prev => [...prev, { ...alert }]);
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== alert.id)), 5000);
    });

    // Real-time route optimization — update affected fleet buses instantly across all views
    socket.on('bus:route_optimized', (data) => {
      const updatedSet = new Set((data.busNumbers || []).map(n => n.toUpperCase()));
      setBuses(prev => prev.map(b => {
        if (!updatedSet.has((b.number || '').toUpperCase())) return b;
        return {
          ...b,
          stopSequence:         data.stopSequence || b.stopSequence,
          startingPoint:        data.startingPoint || b.startingPoint,
          totalRouteDistanceKm: data.totalKm ?? b.totalRouteDistanceKm,
          lastOptimizedAt:      data.lastOptimizedAt || new Date().toISOString(),
          routeCoords:          buildRouteCoords(data.stopSequence || b.stopSequence),
          ...(b.status === 'Standby' && data.stopSequence ? {
            remainingStops: data.stopSequence,
            nextStop:       data.stopSequence[0] || b.nextStop,
          } : {}),
        };
      }));
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const alert = {
        id:      `opt-${Date.now()}-${data.route || ''}`,
        message: `🛣 Route optimized & synced to ${updatedSet.size} bus(es)${data.route ? ` (${data.route})` : ''}${data.totalKm ? ` · ${data.totalKm} km` : ''}.`,
        type:    'success',
        time,
      };
      setAlerts(prev => prev.some(a => a.id === alert.id) ? prev : [alert, ...prev.slice(0, 19)]);
      setToasts(prev => [...prev, { ...alert }]);
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== alert.id)), 5000);
    });

    // Real-time attendance — update student status and bus occupied count instantly
    socket.on('attendance:boarded', (data) => {
      // Update the student's status in context (student portal sees it immediately)
      setStudents(prev => prev.map(s =>
        (s.studentId === data.studentId || s.id === data.studentId)
          ? { ...s, attendanceStatus: 'Boarded', actualBoardingTime: data.time }
          : s
      ));
      // Update bus occupied count
      setBuses(prev => prev.map(b =>
        b.number === data.busNumber
          ? { ...b, occupied: data.occupied }
          : b
      ));
    });

    socket.on('attendance:absent', (data) => {
      setStudents(prev => prev.map(s =>
        (s.studentId === data.studentId || s.id === data.studentId)
          ? { ...s, attendanceStatus: 'Absent', actualBoardingTime: '--:--' }
          : s
      ));
      setBuses(prev => prev.map(b =>
        b.number === data.busNumber
          ? { ...b, occupied: data.occupied }
          : b
      ));
    });

    // Real-time SOS — immediately mark the affected bus as Emergency in state
    socket.on('emergency:sos', (data) => {
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      // Update bus status in state
      setBuses(prev => prev.map(b =>
        b.number === data.busNumber ? { ...b, status: 'Emergency', speed: 0 } : b
      ));
      // Add high-priority alert
      const sosAlert = {
        id:      data._id || Date.now(),
        message: `🚨 SOS: ${data.busNumber} — ${data.reason}`,
        type:    'danger',
        time,
      };
      setAlerts(prev => {
        if (prev.some(a => a.id === sosAlert.id)) return prev;
        return [sosAlert, ...prev.slice(0, 19)];
      });
      setToasts(prev => [...prev, { ...sosAlert }]);
      setTimeout(() => {
        setToasts(prev => prev.filter(t => t.id !== sosAlert.id));
      }, 8000); // SOS toasts stay longer
    });

    // ── Safety: overspeed alert (admin + institution room) ────────────────────
    socket.on('bus:overspeed', (data) => {
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const label   = data.isCritical ? '🔴 CRITICAL SPEED' : '⚠️ Overspeed';
      const message = `${label}: ${data.busNumber} (${data.driverName}) — ${data.speedKmh} km/h. Risk: ${data.riskScore}/100`;

      // Prepend to live risk feed (keep last 50)
      setRiskEvents(prev => [{ ...data, time }, ...prev].slice(0, 50));
      setUnackRiskCount(prev => prev + 1);

      // Also surface as an alert toast so admin sees it immediately
      const alert = { id: data.riskEventId || Date.now(), message, type: data.isCritical ? 'danger' : 'warning', time };
      setAlerts(prev => prev.some(a => a.id === alert.id) ? prev : [alert, ...prev.slice(0, 19)]);
      setToasts(prev => [...prev, { ...alert }]);
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== alert.id)), data.isCritical ? 10000 : 6000);

      // Update risk score on the bus in state
      setBuses(prev => prev.map(b =>
        b.number === data.busNumber
          ? { ...b, driverRiskScore: data.riskScore, driverSuspended: data.suspended }
          : b
      ));
    });

    // ── Safety: buzzer for driver (personal user room only) ───────────────────
    socket.on('bus:overspeed_buzzer', (data) => {
      setBuzzerActive(true);
      setBuzzerEvent(data);
      // Auto-dismiss buzzer after 15s if driver doesn't ack
      setTimeout(() => setBuzzerActive(false), 15000);
    });

    // ── Safety: driver auto-suspended ─────────────────────────────────────────
    socket.on('bus:driver_suspended', (data) => {
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const message = `🚫 AUTO-SUSPENDED: ${data.driverName} (${data.busNumber}) — risk score ${data.riskScore}/100`;
      const alert = { id: `susp-${data.busNumber}-${Date.now()}`, message, type: 'danger', time };
      setAlerts(prev => [alert, ...prev.slice(0, 19)]);
      setToasts(prev => [...prev, { ...alert }]);
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== alert.id)), 12000);

      setBuses(prev => prev.map(b =>
        b.number === data.busNumber
          ? { ...b, status: 'Standby', driverSuspended: true, driverRiskScore: data.riskScore }
          : b
      ));
    });

    // ── Safety: driver reinstated (admin action) ──────────────────────────────
    socket.on('bus:driver_reinstated', (data) => {
      const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      // For drivers: show a toast that they can proceed
      setBuzzerActive(false);
      setBuzzerEvent(null);
      const busPrefix = data.busNumber ? 'Bus ' + data.busNumber + ': ' : '';
      const message = '\u2705 ' + busPrefix + 'Your account has been reinstated. ' + (data.note || '');
      const alert = { id: `reinstate-${Date.now()}`, message, type: 'success', time };
      setToasts(prev => [...prev, { ...alert }]);
      setTimeout(() => setToasts(prev => prev.filter(t => t.id !== alert.id)), 8000);

      setBuses(prev => prev.map(b =>
        b.number === data.busNumber
          ? { ...b, driverSuspended: false, driverRiskScore: 0 }
          : b
      ));
    });

    socket.on('connect_error', () => {
      // Silent — fallback poll keeps data fresh if WebSocket fails
    });

    // Fallback: poll every 30s instead of 10s (WebSocket covers real-time)
    const fallbackId = setInterval(fetchBuses, 30000);

    return () => {
      socket.disconnect();
      clearInterval(fallbackId);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userToken, userInstitutionId, fetchBuses]); // socket useEffect — token + institution scope

  // ── Admin: fetch all drivers (for bus assignment panel) ─────────────────────
  const fetchAllDrivers = useCallback(async () => {
    if (!currentUser?.token) return [];
    try {
      const res = await fetch(`${API}/auth/drivers`, {
        headers: { Authorization: `Bearer ${currentUser.token}` }
      });
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  }, [userToken]);

  // ── Admin: fetch unassigned drivers ──────────────────────────────────────────
  const fetchUnassignedDrivers = useCallback(async () => {
    if (!currentUser?.token) return [];
    try {
      const res = await fetch(`${API}/buses/unassigned_drivers`, {
        headers: { Authorization: `Bearer ${currentUser.token}` }
      });
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  }, [userToken]);

  // ── Admin: assign driver to bus ───────────────────────────────────────────────
  const assignDriverToBus = useCallback(async (busNumber, driverId) => {
    if (!currentUser?.token) return { success: false };
    try {
      const res = await fetch(`${API}/buses/${busNumber}/assign`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body: JSON.stringify({ driverId })
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message };
      // Refresh buses list
      await fetchBuses();
      return { success: true, message: data.message };
    } catch { return { success: false, message: 'Server error.' }; }
  }, [userToken, fetchBuses]);

  // ── Admin: unassign driver from bus ──────────────────────────────────────
  const unassignDriverFromBus = useCallback(async (busNumber) => {
    if (!currentUser?.token) return { success: false };
    try {
      const res = await fetch(`${API}/buses/${busNumber}/unassign`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${currentUser.token}` }
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message };
      await fetchBuses();
      return { success: true };
    } catch { return { success: false }; }
  }, [userToken, fetchBuses]);

  // ── Admin: set bus starting point ────────────────────────────────────────
  const setBusStartingPoint = useCallback(async (busNumber, startingPoint) => {
    if (!currentUser?.token) return { success: false };
    try {
      const res = await fetch(`${API}/buses/${busNumber}/starting-point`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body: JSON.stringify({ startingPoint })
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message };
      await fetchBuses();
      return { success: true, message: data.message };
    } catch { return { success: false, message: 'Server error.' }; }
  }, [userToken, fetchBuses]);
  // Called by DriverDashboardView on a timer using browser Geolocation API
  const pushDriverGPS = useCallback(async ({ lat, lng, speed, fuel }) => {
    if (!currentUser?.token || currentUser.role !== 'driver') return null;
    try {
      const res  = await apiFetch('/buses/me/gps', {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ lat, lng, speed: speed || 0, fuel }),
        user: currentUser, setCurrentUser
      });
      if (!res.ok) return null;
      const data = await res.json();
      // Update the bus in local state immediately
      setBuses(prev => prev.map(b =>
        b.number === data.bus.busNumber ? normaliseBus(data.bus) : b
      ));
      // Auto-update weather from driver's real GPS location (no API key needed)
      fetchWeatherFromGPS(lat, lng);
      return data; // { bus, stopETAs }
    } catch { return null; }
  }, [userToken, userRole]);

  // ── Driver status / delay update ─────────────────────────────────────────────
  const updateBusStatus = useCallback(async ({ status, delayMins }) => {
    if (!currentUser?.token || currentUser.role !== 'driver') return;
    try {
      const res  = await fetch(`${API}/buses/me/status`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ status, delayMins })
      });
      if (!res.ok) return;
      const updated = await res.json();
      setBuses(prev => prev.map(b =>
        b.number === updated.busNumber ? normaliseBus(updated) : b
      ));
      if (delayMins) addAlert(`${updated.busNumber} reported a +${delayMins} min delay.`, 'warning');
    } catch { /* keep local */ }
  }, [userToken, userRole]);

  // ── Driver checklist toggle ──────────────────────────────────────────────────
  const toggleChecklistItem = useCallback(async (taskIndex, done) => {
    if (!currentUser?.token || currentUser.role !== 'driver') return;
    try {
      const res  = await fetch(`${API}/buses/me/checklist`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ taskIndex, done })
      });
      if (!res.ok) return;
      const updated = await res.json();
      setBuses(prev => prev.map(b =>
        b.number === updated.busNumber ? normaliseBus(updated) : b
      ));
    } catch {
      // Optimistic fallback — update local state anyway
      setBuses(prev => prev.map(b => {
        if (b.driverId?.toString() !== currentUser.id?.toString()) return b;
        const cl = [...b.driverChecklist];
        if (cl[taskIndex]) cl[taskIndex] = { ...cl[taskIndex], done };
        return { ...b, driverChecklist: cl };
      }));
    }
  }, [userToken, userRole, userId]);

  // ── Fetch available (unassigned) buses for driver signup ──────────────────
  const fetchAvailableBuses = async () => {
    try {
      const res  = await fetch(`${API}/buses/available`);
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  };

  // 2. Students state — starts empty, populated from DB on login
  // - Admin views fetch directly via GET /api/students (StudentManagementView)
  // - Student role gets their own profile merged in via fetchStudentProfile
  // - Driver views use attendance API, not this array
  const [students, setStudents] = useState([]);

  // 3. Boarding Point Management State — deduplicated real stops on routes to Vignan LARA
  const [boardingStops, setBoardingStops] = useState([
    { id: 'BST01', name: 'Guntur RTC Complex',           studentCount: 22, avgPickupTime: '06:45 AM', suggestMerge: false },
    { id: 'BST02', name: 'Lakshmipuram, Guntur',         studentCount: 10, avgPickupTime: '06:48 AM', suggestMerge: false },
    { id: 'BST03', name: 'Arundelpet Junction',          studentCount: 8,  avgPickupTime: '06:52 AM', suggestMerge: false },
    { id: 'BST04', name: 'Brodipet Stop',                studentCount: 14, avgPickupTime: '06:55 AM', suggestMerge: false },
    { id: 'BST05', name: 'Guntur Highway Gate',          studentCount: 18, avgPickupTime: '07:05 AM', suggestMerge: false },
    { id: 'BST06', name: 'Nallapadu Gate',               studentCount: 12, avgPickupTime: '07:18 AM', suggestMerge: false },
    { id: 'BST07', name: 'Ippatam Village',              studentCount: 6,  avgPickupTime: '07:28 AM', suggestMerge: false },
    { id: 'BST08', name: 'Vadlamudi Bus Stand',          studentCount: 20, avgPickupTime: '07:35 AM', suggestMerge: false },
    { id: 'BST09', name: 'Chebrolu Bus Stand',           studentCount: 24, avgPickupTime: '07:40 AM', suggestMerge: false },
    { id: 'BST10', name: 'Thullur Village',              studentCount: 4,  avgPickupTime: '07:32 AM', suggestMerge: false },
    { id: 'BST11', name: 'Tenali Bus Stand',             studentCount: 20, avgPickupTime: '07:10 AM', suggestMerge: false },
    { id: 'BST12', name: 'Tenali Railway Station Stop',  studentCount: 9,  avgPickupTime: '07:13 AM', suggestMerge: false },
    { id: 'BST13', name: 'Kolluru Village',              studentCount: 7,  avgPickupTime: '07:22 AM', suggestMerge: false },
    { id: 'BST14', name: 'Angalakuduru',                 studentCount: 11, avgPickupTime: '07:28 AM', suggestMerge: false },
    { id: 'BST15', name: 'Kollipara Village Stop',       studentCount: 16, avgPickupTime: '07:32 AM', suggestMerge: false },
    { id: 'BST16', name: 'Amaravati Capital Stop',       studentCount: 25, avgPickupTime: '06:30 AM', suggestMerge: false },
    { id: 'BST17', name: 'Undavalli Junction',           studentCount: 13, avgPickupTime: '06:45 AM', suggestMerge: false },
    { id: 'BST18', name: 'Tadepalli Gate',               studentCount: 11, avgPickupTime: '06:50 AM', suggestMerge: false },
    { id: 'BST19', name: 'Mangalagiri Bypass',           studentCount: 17, avgPickupTime: '07:00 AM', suggestMerge: false },
    { id: 'BST20', name: 'Narasaraopeta Bus Stand',      studentCount: 18, avgPickupTime: '06:00 AM', suggestMerge: false },
    { id: 'BST21', name: 'Sattenapalli Junction',        studentCount: 9,  avgPickupTime: '06:30 AM', suggestMerge: false },
    { id: 'BST22', name: 'Piduguralla Stop',             studentCount: 5,  avgPickupTime: '05:50 AM', suggestMerge: false },
    { id: 'BST23', name: 'Vinukonda Road Stop',          studentCount: 4,  avgPickupTime: '05:30 AM', suggestMerge: false },
    { id: 'BST24', name: 'Bapatla Bus Stand',            studentCount: 20, avgPickupTime: '06:15 AM', suggestMerge: false },
    { id: 'BST25', name: 'Bapatla Railway Station Stop', studentCount: 8,  avgPickupTime: '06:18 AM', suggestMerge: false },
    { id: 'BST26', name: 'Cherukupalli Junction',        studentCount: 6,  avgPickupTime: '06:40 AM', suggestMerge: false },
    { id: 'BST27', name: 'Repalle Bus Stand',            studentCount: 15, avgPickupTime: '06:00 AM', suggestMerge: false },
    { id: 'BST28', name: 'Karlapalem Stop',              studentCount: 7,  avgPickupTime: '06:25 AM', suggestMerge: false },
    { id: 'BST29', name: 'Nizampatnam Road Stop',        studentCount: 5,  avgPickupTime: '06:10 AM', suggestMerge: false },
    { id: 'BST30', name: 'Ponnuru Bus Stand',            studentCount: 19, avgPickupTime: '06:20 AM', suggestMerge: false },
    { id: 'BST31', name: 'Muppalla Village',             studentCount: 8,  avgPickupTime: '06:35 AM', suggestMerge: false },
    { id: 'BST32', name: 'Bhattiprolu Stop',             studentCount: 6,  avgPickupTime: '06:45 AM', suggestMerge: false },
    { id: 'BST33', name: 'Gollapudi Bus Stop',           studentCount: 12, avgPickupTime: '06:40 AM', suggestMerge: false },
    { id: 'BST34', name: 'Vijayawada Bypass',            studentCount: 8,  avgPickupTime: '06:50 AM', suggestMerge: false },
    { id: 'BST35', name: 'Kankipadu Road Stop',          studentCount: 6,  avgPickupTime: '07:00 AM', suggestMerge: false },
    { id: 'BST36', name: 'Hostel Block — VLITS',         studentCount: 5,  avgPickupTime: '07:55 AM', suggestMerge: false },
    { id: 'BST37', name: 'Vignan LARA — Main Campus',    studentCount: 0,  avgPickupTime: '08:00 AM', suggestMerge: false },
  ]);

  // 4. Alerts state — starts empty, populated by real events
  const [alerts, setAlerts] = useState([]);

  // Track which alert IDs have been read
  const [readAlertIds, setReadAlertIds] = useState(new Set());

  const markAllAlertsRead = () => {
    setReadAlertIds(prev => {
      const next = new Set(prev);
      alerts.forEach(a => next.add(a.id));
      return next;
    });
  };

  const clearAllAlerts = () => {
    setAlerts([]);
    setReadAlertIds(new Set());
  };

  const dismissAlert = (id) => {
    setAlerts(prev => prev.filter(a => a.id !== id));
    setReadAlertIds(prev => { const n = new Set(prev); n.delete(id); return n; });
  };

  // 5. Prediction History — aligned to VLITS boarding stops
  const [predictionHistory, setPredictionHistory] = useState([
    { id: 1, date: '2026-06-15', student: 'Rahul Kumar',   stop: 'Vadlamudi Bus Stand',    predicted: '07:32 AM', actual: '07:34 AM', err: '+2 mins' },
    { id: 2, date: '2026-06-15', student: 'Priya Patel',   stop: 'Tenali Bus Stand',       predicted: '07:40 AM', actual: '07:39 AM', err: '-1 min'  },
    { id: 3, date: '2026-06-15', student: 'Neha Das',      stop: 'Guntur Highway Gate',    predicted: '07:45 AM', actual: '07:48 AM', err: '+3 mins' },
    { id: 4, date: '2026-06-14', student: 'Rahul Kumar',   stop: 'Vadlamudi Bus Stand',    predicted: '07:35 AM', actual: '07:35 AM', err: '0 mins'  },
    { id: 5, date: '2026-06-14', student: 'Priya Patel',   stop: 'Tenali Bus Stand',       predicted: '07:42 AM', actual: '07:44 AM', err: '+2 mins' },
    { id: 6, date: '2026-06-13', student: 'Rahul Kumar',   stop: 'Vadlamudi Bus Stand',    predicted: '07:33 AM', actual: '07:31 AM', err: '-2 mins' },
    { id: 7, date: '2026-06-12', student: 'Rahul Kumar',   stop: 'Vadlamudi Bus Stand',    predicted: '07:34 AM', actual: '07:36 AM', err: '+2 mins' },
    { id: 8, date: '2026-06-11', student: 'Kiran Shah',    stop: 'Kollipara Village Stop', predicted: '07:48 AM', actual: '--:--',    err: 'Absent'  }
  ]);

  // 6. Feedbacks & Complaints State
  const [feedbacks, setFeedbacks] = useState([
    { id: 1, name: 'Amit Roy', category: 'Delay issues', message: 'Route B was delayed by 15 mins yesterday.', rating: 3, status: 'In Progress', date: '2026-06-15' },
    { id: 2, name: 'Ananya Sen', category: 'Bus condition', message: 'Air conditioner in BUS-309 is not cooling properly.', rating: 2, status: 'Open', date: '2026-06-16' },
    { id: 3, name: 'Sana Khan', category: 'Driver behavior', message: 'Driver Vikram Singh is extremely punctual and polite.', rating: 5, status: 'Resolved', date: '2026-06-14' }
  ]);

  // Active toast queue (separate from alert log, auto-dismissed)
  const [toasts, setToasts] = useState([]);

  // Toast notifier — adds to persistent alert log AND to auto-dismiss toast queue
  // Deduplicates identical messages within a 2-second window
  const recentToastRef = React.useRef({});
  const triggerToast = (message, type = 'info') => {
    const dedupeKey = `${type}::${message}`;
    const now = Date.now();
    if (recentToastRef.current[dedupeKey] && now - recentToastRef.current[dedupeKey] < 2000) {
      return; // suppress duplicate within 2s
    }
    recentToastRef.current[dedupeKey] = now;

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const id = now + Math.random();
    const newAlert = { id, message, type, time };

    // Persistent alert log (for Notifications view)
    setAlerts(prev => [newAlert, ...prev.slice(0, 19)]);

    // Auto-dismiss toast queue
    setToasts(prev => [...prev, { id, message, type, time }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  };

  const dismissToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Add Feedback helper — persists to API for students AND drivers via /api/feedbacks
  const addFeedback = async (feedback) => {
    const entry = {
      id: Date.now(),
      name: feedback.name || currentUser?.name || 'Anonymous',
      category: feedback.category,
      message: feedback.message,
      rating: feedback.rating,
      status: 'Open',
      date: new Date().toISOString().split('T')[0]
    };

    if (currentUser?.token) {
      try {
        const res = await fetch(`${API}/feedbacks`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${currentUser.token}`
          },
          body: JSON.stringify({
            name: currentUser.name,
            category: feedback.category,
            rating: feedback.rating,
            message: feedback.message
          })
        });
        const data = await res.json();
        if (res.ok) {
          // Also keep in student's own history for the student view
          if (currentUser.role === 'student') {
            setStudentFeedbacks(prev => [data.feedback, ...prev]);
          }
          triggerToast('Feedback submitted successfully. Thank you!', 'success');
          return;
        }
      } catch { /* fall through to local */ }
    }

    setFeedbacks(prev => [entry, ...prev]);
    triggerToast('Feedback submitted successfully. Thank you!', 'success');
  };

  // ── Admin: fetch all feedbacks from all users ─────────────────────────────
  const [allFeedbacks, setAllFeedbacks] = useState([]);
  const [feedbacksLoading, setFeedbacksLoading] = useState(false);

  const fetchAllFeedbacks = useCallback(async () => {
    const adminRoles = ['admin', 'institution_admin', 'super_admin'];
    if (!currentUser?.token || !adminRoles.includes(currentUser.role)) return;
    setFeedbacksLoading(true);
    try {
      const res = await fetch(`${API}/feedbacks`, {
        headers: { Authorization: `Bearer ${currentUser.token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      setAllFeedbacks(data);
    } catch { /* keep existing */ }
    finally { setFeedbacksLoading(false); }
  }, [userToken, userRole]);

  // Auto-fetch when admin logs in
  useEffect(() => {
    const adminRoles = ['admin', 'institution_admin', 'super_admin'];
    if (adminRoles.includes(currentUser?.role) && currentUser?.token) {
      fetchAllFeedbacks();
    } else {
      setAllFeedbacks([]);
    }
  }, [userRole, userToken, fetchAllFeedbacks]);

  // ── Admin: update feedback status / add note ──────────────────────────────
  const updateFeedbackStatus = useCallback(async (feedbackId, status, adminNote = '') => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/feedbacks/${feedbackId}/status`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${currentUser.token}`
        },
        body: JSON.stringify({ status, adminNote })
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return false; }
      setAllFeedbacks(prev =>
        prev.map(f => f._id === feedbackId ? data.feedback : f)
      );
      triggerToast(`Feedback marked as "${status}".`, 'success');
      return true;
    } catch { triggerToast('Cannot reach server.', 'danger'); return false; }
  }, [userToken]);

  // Resolve Alert helper
  const addAlert = (message, type) => {
    triggerToast(message, type);
  };

  // QR Code / RFID Student board scanner — calls real API, falls back to local state
  const boardStudent = async (studentId, stop = '', method = 'manual') => {
    // ── Try real API first ──────────────────────────────────────────────────
    if (currentUser?.token) {
      try {
        const res = await fetch(`${API}/attendance/board`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
          body:    JSON.stringify({ studentId, stop, method }),
        });
        const data = await res.json();

        if (res.status === 409) {
          triggerToast(`${data.message}`, 'warning');
          return false;
        }
        if (!res.ok) {
          triggerToast(data.message || 'Boarding failed.', 'danger');
          return false;
        }

        // Update local student state to reflect boarded status
        const timeString = data.attendance?.boardingTime ||
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        setStudents(prev => prev.map(s =>
          s.studentId === studentId || s.id === studentId
            ? { ...s, attendanceStatus: 'Boarded', actualBoardingTime: timeString }
            : s
        ));

        // Refresh buses so occupied count is in sync
        fetchBuses();

        triggerToast(data.message, 'success');
        return true;
      } catch {
        // Fall through to local fallback
      }
    }

    // ── Local-only fallback (no server / offline) ───────────────────────────
    setStudents(prev => prev.map(student => {
      if (student.id !== studentId && student.studentId !== studentId) return student;
      if (student.attendanceStatus === 'Boarded') {
        triggerToast(`${student.name} is already boarded!`, 'warning');
        return student;
      }
      const timeString = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      triggerToast(`${student.name} boarded ${student.assignedBus} at ${student.boardingStop || stop}!`, 'success');
      setBuses(prev => prev.map(bus =>
        bus.number === student.assignedBus
          ? { ...bus, occupied: Math.min(bus.capacity, bus.occupied + 1) }
          : bus
      ));
      return { ...student, attendanceStatus: 'Boarded', actualBoardingTime: timeString };
    }));
    return true;
  };

  // ── API: fetch attendance stats (dashboard cards) ─────────────────────────
  const fetchAttendanceStats = useCallback(async (date = '') => {
    if (!currentUser?.token) return null;
    try {
      const query = date ? `?date=${date}` : '';
      const res   = await fetch(`${API}/attendance/stats${query}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json(); // { date, totals, perBus }
    } catch { return null; }
  }, [userToken]);

  // ── API: fetch today's attendance for a specific bus (driver view) ─────────
  const fetchBusAttendance = useCallback(async (busNumber) => {
    if (!currentUser?.token) return [];
    try {
      const res = await fetch(`${API}/attendance/bus/${busNumber}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  }, [userToken]);

  // ── API: fetch a student's attendance history ──────────────────────────────
  const fetchStudentAttendance = useCallback(async (studentId) => {
    if (!currentUser?.token) return [];
    try {
      const res = await fetch(`${API}/attendance/student/${studentId}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return [];
      return await res.json();
    } catch { return []; }
  }, [userToken]);

  // ── API: mark a student absent ────────────────────────────────────────────
  const markStudentAbsent = useCallback(async (studentId) => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/attendance/${studentId}/absent`, {
        method:  'PUT',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return false; }

      setStudents(prev => prev.map(s =>
        s.studentId === studentId || s.id === studentId
          ? { ...s, attendanceStatus: 'Absent', actualBoardingTime: '--:--' }
          : s
      ));
      fetchBuses();
      triggerToast(data.message, 'info');
      return true;
    } catch { triggerToast('Cannot reach server.', 'danger'); return false; }
  }, [userToken, fetchBuses]);

  // Emergency SOS Activation trigger
  const triggerSOS = (busId, reason) => {
    const bus = buses.find(b => b.id === busId);
    if (!bus) return;
    
    setBuses(prev => prev.map(b => b.id === busId ? { ...b, status: 'Emergency', speed: 0 } : b));
    setSosActive(true);
    
    const timeString = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const emergencyMsg = {
      id: Date.now(),
      busNumber: bus.number,
      driver: bus.driver,
      reason,
      time: timeString,
      status: 'Active'
    };
    
    setSosMessages(prev => [emergencyMsg, ...prev]);
    triggerToast(`🚨 SOS: ${bus.number} reports ${reason}! Dispatching backup...`, 'danger');
  };

  // Emergency Resolution (allocating backup bus)
  const resolveSOS = (sosId, backupBusId) => {
    const sos = sosMessages.find(s => s.id === sosId);
    const backupBus = buses.find(b => b.id === backupBusId);
    if (!sos || !backupBus) return;

    // Allocate backup bus
    setBuses(prev => prev.map(b => {
      if (b.id === backupBusId) {
        return {
          ...b,
          status: 'On Route',
          route: `Backup - Rerouted to rescue ${sos.busNumber}`,
          occupied: 30 // Rescue passenger count
        };
      }
      if (b.number === sos.busNumber) {
        return { ...b, status: 'Towed' };
      }
      return b;
    }));

    setSosMessages(prev => prev.map(s => s.id === sosId ? { ...s, status: 'Resolved', resolvedWith: backupBus.number } : s));
    
    // Check if any active SOS messages left
    const activeLeft = sosMessages.some(s => s.id !== sosId && s.status === 'Active');
    if (!activeLeft) setSosActive(false);

    triggerToast(`Rescue bus ${backupBus.number} successfully allocated for ${sos.busNumber}.`, 'success');
  };

  // ── AI: predict boarding time ─────────────────────────────────────────────
  // GPS (bus_lat, bus_lng, speed_kmh) is auto-resolved server-side from the live Bus doc
  // Caller only needs to pass: model, stop, weather, academic_period, day_of_week
  const predictBoarding = useCallback(async ({
    model = 'XGBoost', stop, busNumber,
    weather: w, academic_period, day_of_week, occupancy,
    hour_of_day, traffic_level, historical_adj, speed_kmh, delay_min,
  }) => {
    if (!currentUser?.token) return null;
    try {
      const payload = {
        model,
        stop,
        busNumber,
        weather:         w || weather,
        academic_period: academic_period || academicPeriod,
        day_of_week:     day_of_week || new Date().toLocaleDateString('en-US', { weekday: 'long' }),
        occupancy,
      };
      if (hour_of_day    !== undefined) payload.hour_of_day    = hour_of_day;
      if (traffic_level  !== undefined) payload.traffic_level  = traffic_level;
      if (historical_adj !== undefined) payload.historical_adj = historical_adj;
      if (speed_kmh      !== undefined) payload.speed_kmh      = speed_kmh;
      if (delay_min      !== undefined) payload.delay_min      = delay_min;

      const res = await fetch(`${API}/ai/predict/boarding`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify(payload),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken, weather, academicPeriod]);

  // ── AI: predict expected student counts (demand) per stop ─────────────────
  const predictDemand = useCallback(async ({
    busNumber, weather: w, academic_period, day_of_week,
  } = {}) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/ai/predict/demand`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({
          busNumber,
          weather:         w || weather,
          academic_period: academic_period || academicPeriod,
          day_of_week:     day_of_week || new Date().toLocaleDateString('en-US', { weekday: 'long' }),
        }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken, weather, academicPeriod]);

  // ── AI: predict for ALL stops on a bus route (uses live GPS automatically) ──
  const predictAllStops = useCallback(async ({ model = 'XGBoost', busNumber }) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/ai/predict/all-stops`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({
          model,
          busNumber,
          weather:         weather,
          academic_period: academicPeriod,
        }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken, weather, academicPeriod]);

  // ── AI: optimize route (GPS auto-resolved from bus doc) ───────────────────
  const optimizeRoute = useCallback(async ({
    algorithm = 'NN2opt', stops, start, start_name, traffic_avoidance = false, busNumber,
    weights, bus_capacity, weather: w, save_to_fleet = false, route_name,
  }) => {
    if (!currentUser?.token) return null;
    try {
      const payload = {
        algorithm,
        stops,
        start,            // legacy string (still supported)
        start_name,       // new: name of starting stop
        busNumber,
        traffic_avoidance,
        weather: w || weather,
        save_to_fleet,
      };
      if (route_name) payload.route_name = route_name;
      if (weights) payload.weights = weights;
      if (bus_capacity) payload.bus_capacity = bus_capacity;

      const res = await fetch(`${API}/ai/optimize/route`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify(payload),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken, weather]);

  // ── AI: fetch model stats ─────────────────────────────────────────────────
  const fetchAIModelStats = useCallback(async () => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/ai/models/stats`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  // ── AI: trigger retraining (admin) ───────────────────────────────────────
  const retrainAIModels = useCallback(async () => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/ai/models/retrain`, {
        method:  'POST',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.error || 'Retrain failed.', 'danger'); return false; }
      triggerToast(data.message, 'success');
      return true;
    } catch { triggerToast('AI service unavailable.', 'danger'); return false; }
  }, [userToken]);

  // ── Allocation: preview (dry-run, legacy) ────────────────────────────────
  const previewAllocation = useCallback(async () => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/allocation/preview`, {
        method:  'POST',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json(); // { allocated, unallocated, perBus, summary, saved: false }
    } catch { return null; }
  }, [userToken]);

  // ── Allocation: run + save (legacy) ──────────────────────────────────────
  const runAllocation = useCallback(async () => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/allocation/run`, {
        method:  'POST',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Allocation failed.', 'danger'); return null; }
      triggerToast(`Allocated ${data.summary?.allocatedCount || 0} students to buses.`, 'success');
      const adminRoles = ['admin', 'institution_admin', 'super_admin'];
      if (adminRoles.includes(currentUser.role)) fetchBuses();
      if (currentUser.role === 'student') await fetchStudentProfile(currentUser);
      return data;
    } catch { triggerToast('Cannot reach server.', 'danger'); return null; }
  }, [userToken, userRole, fetchBuses, fetchStudentProfile]);

  // ── NEW: Cluster Allocation — fetch analysis (dry-run) ───────────────────
  /**
   * GET /api/allocation/clusters?k=N
   * Returns the weighted K-Means cluster plan without writing to DB.
   * @param {number} [k] — optional forced cluster count
   */
  const fetchAllocationClusters = useCallback(async (k) => {
    if (!currentUser?.token) return null;
    try {
      const params = k ? `?k=${k}` : '';
      const res = await fetch(`${API}/allocation/clusters${params}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Cluster analysis failed.', 'danger'); return null; }
      return data; // { k, iterations, silhouette, perCluster, perBus, allocated, unallocated, summary }
    } catch { triggerToast('Cannot reach server.', 'danger'); return null; }
  }, [userToken]);

  // ── NEW: Cluster Allocation — run + save ─────────────────────────────────
  /**
   * POST /api/allocation/clusters/run  { k?: number }
   * Runs weighted K-Means, saves student assignments AND updates
   * bus stop sequences from cluster route ordering.
   * @param {number} [k] — optional forced cluster count
   */
  const runClusterAllocation = useCallback(async (k) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/allocation/clusters/run`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify(k ? { k } : {}),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Cluster allocation failed.', 'danger'); return null; }
      triggerToast(
        `✅ Cluster allocation complete — ${data.summary?.allocatedCount || 0} students across ${data.summary?.clustersFormed || 0} clusters.`,
        'success'
      );
      // Refresh buses so stop sequences update immediately in Live Tracking / Bus Management
      const adminRoles = ['admin', 'institution_admin', 'super_admin'];
      if (adminRoles.includes(currentUser.role)) await fetchBuses();
      if (currentUser.role === 'student') await fetchStudentProfile(currentUser);
      return data;
    } catch { triggerToast('Cannot reach server.', 'danger'); return null; }
  }, [userToken, userRole, fetchBuses, fetchStudentProfile]);

  // ── Smart Boarding Pulse + Live Trip Companion ───────────────────────────

  /**
   * Student: fetch full live-trip payload — journey strip, seat ring,
   * urgency level, check-in state, bus position.
   * Auto-refreshes every 15 s when the view is mounted (caller's responsibility).
   */
  const fetchMyBoardingFeed = useCallback(async () => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/boarding-pulse/my-feed`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  /**
   * Student: tap "I'm at my stop" — notifies driver in real time.
   * @param {string} [stopName] — override (defaults to profile pickupPoint)
   */
  const confirmBoardingCheckin = useCallback(async (stopName) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/boarding-pulse/checkin`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify(stopName ? { stopName } : {}),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Check-in failed.', 'danger'); return null; }
      triggerToast(`✅ ${data.message}`, 'success');
      return data;
    } catch { triggerToast('Cannot reach server.', 'danger'); return null; }
  }, [userToken]);

  /**
   * Student: cancel check-in (e.g. they went back inside).
   */
  const cancelBoardingCheckin = useCallback(async (stopName) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/boarding-pulse/checkin`, {
        method:  'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify(stopName ? { stopName } : {}),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Cancel failed.', 'danger'); return null; }
      triggerToast('Check-in cancelled.', 'info');
      return data;
    } catch { triggerToast('Cannot reach server.', 'danger'); return null; }
  }, [userToken]);

  /**
   * Driver: get per-stop forecast (expected vs confirmed vs boarded vs absent)
   * + recommended dwell time for each upcoming stop.
   * @param {string} [busNumber] — admin override; driver uses their own bus
   */
  const fetchDriverForecast = useCallback(async (busNumber) => {
    if (!currentUser?.token) return null;
    try {
      const params = busNumber ? `?busNumber=${encodeURIComponent(busNumber)}` : '';
      const res = await fetch(`${API}/boarding-pulse/driver-forecast${params}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  /**
   * Admin: day-of-week × stop attendance heatmap + fleet rebalancing suggestions.
   * @param {number} [weeks=4] — look-back window in weeks
   */
  const fetchBoardingHeatmap = useCallback(async (weeks = 4) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/boarding-pulse/admin-heatmap?weeks=${weeks}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  /**
   * Student / Admin: punctuality score for last 30 trips.
   * @param {string} [studentId] — admin override; student uses own profile
   */
  const fetchMyPunctuality = useCallback(async (studentId) => {
    if (!currentUser?.token) return null;
    try {
      const params = studentId ? `?studentId=${encodeURIComponent(studentId)}` : '';
      const res = await fetch(`${API}/boarding-pulse/punctuality${params}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  // ── Prediction: historical adjustment for a stop ─────────────────────────
  const fetchPredictionAdjustment = useCallback(async (stop, { days = 14, weather: w = '' } = {}) => {
    if (!currentUser?.token || !stop) return { adjustmentMins: 0, sampleCount: 0 };
    try {
      const params = new URLSearchParams({ days });
      if (w) params.set('weather', w);
      const res = await fetch(
        `${API}/predictions/adjustment/${encodeURIComponent(stop)}?${params}`,
        { headers: { Authorization: `Bearer ${currentUser.token}` } }
      );
      if (!res.ok) return { adjustmentMins: 0, sampleCount: 0 };
      return await res.json(); // { stop, days, adjustmentMins, sampleCount, weather }
    } catch { return { adjustmentMins: 0, sampleCount: 0 }; }
  }, [userToken]);
  const [boardingStopsFromDB, setBoardingStopsFromDB] = useState([]);
  // Dynamic stop coords from DB — keyed by stop name, each { lat, lng }
  const [dbStopCoords, setDbStopCoords] = useState({});
  // Active institution's pinned campus coordinates — used to center ALL maps
  const [campusLocation, setCampusLocation] = useState({
    lat: 16.2328, lng: 80.5501, name: 'Vignan LARA — Main Campus',
  });

  const fetchBoardingStops = useCallback(async () => {
    try {
      const res = await fetch(`${API}/boarding_stops`);
      if (!res.ok) return;
      const data = await res.json();
      // Deduplicate stop names before storing (DB may have duplicates from old + new seeds)
      const uniqueNames = [...new Set(data.map(s => s.name))];
      setBoardingStopsFromDB(uniqueNames);
      const coords = {};
      data.forEach(s => {
        if (s.lat && s.lng) coords[s.name] = { lat: s.lat, lng: s.lng };
      });
      setDbStopCoords(coords);
    } catch { /* keep empty */ }
  }, []);

  // ── Fetch institution campus coords and inject into dbStopCoords ──────────
  // Called after login so the campus marker shows the admin-pinned location.
  const fetchInstitutionCampus = useCallback(async (user) => {
    if (!user?.institutionId || !user?.token) return;
    try {
      const res = await fetch(`${API}/institutions/${user.institutionId}`, {
        headers: { Authorization: `Bearer ${user.token}` }
      });
      if (!res.ok) return;
      const inst = await res.json();
      if (!inst.campusLat || !inst.campusLng) return;

      // Store active institution's real campus coordinates for all maps
      setCampusLocation({
        lat: inst.campusLat,
        lng: inst.campusLng,
        name: inst.campusName || inst.name || 'Main Campus',
      });

      // Inject admin-pinned campus coords into dbStopCoords
      // This overrides any hardcoded STOP_COORDS value for the campus
      setDbStopCoords(prev => ({
        ...prev,
        'Vignan LARA — Main Campus': { lat: inst.campusLat, lng: inst.campusLng },
        'Hostel Block — VLITS':      { lat: inst.campusLat - 0.0006, lng: inst.campusLng + 0.0009 },
        // Also store under campus name from institution record
        ...(inst.campusName ? { [inst.campusName]: { lat: inst.campusLat, lng: inst.campusLng } } : {}),
      }));
    } catch { /* fallback to STOP_COORDS */ }
  }, []);

  // Fetch stops when app loads (needed during signup — no token yet)
  useEffect(() => { fetchBoardingStops(); }, [fetchBoardingStops]);

  // ── API: suggest a new boarding stop (student typed one not in list) ──────
  const suggestBoardingStop = async (name) => {
    try {
      const res = await fetch(`${API}/boarding_stops/suggest`, {
        method:  'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser?.token ? { Authorization: `Bearer ${currentUser.token}` } : {}),
        },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) return { success: false, message: data.message };
      return { success: true, existing: data.existing, message: data.message };
    } catch { return { success: false, message: 'Cannot reach server.' }; }
  };
  const logPrediction = useCallback(async ({ studentId, predictedTime, actualTime, stop, busNumber, weather, academicPeriod }) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/predictions/log`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ studentId, predictedTime, actualTime, stop, busNumber, weather, academicPeriod }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.log;
    } catch { return null; }
  }, [userToken]);

  // ── API: fetch a student's prediction history from DB ─────────────────────
  const fetchPredictionHistory = useCallback(async (studentId) => {
    if (!currentUser?.token || !studentId) return [];
    try {
      const res = await fetch(`${API}/predictions/student/${studentId}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      return data.history || [];
    } catch { return []; }
  }, [userToken]);

  // ── API: fetch prediction accuracy stats ──────────────────────────────────
  const fetchPredictionAccuracy = useCallback(async (days = 30) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/predictions/accuracy?days=${days}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  // ── API: fetch admin prediction history (paginated) ───────────────────────
  const fetchAdminPredictionHistory = useCallback(async ({ date = '', busNumber = '', limit = 30, skip = 0 } = {}) => {
    if (!currentUser?.token) return { history: [], total: 0 };
    try {
      const params = new URLSearchParams({ limit, skip });
      if (date)      params.set('date', date);
      if (busNumber) params.set('busNumber', busNumber);
      const res = await fetch(`${API}/predictions/history?${params}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return { history: [], total: 0 };
      return await res.json();
    } catch { return { history: [], total: 0 }; }
  }, [userToken]);

  // ── API: fetch attendance summary report ──────────────────────────────────
  const fetchAttendanceSummary = useCallback(async (date = '') => {
    if (!currentUser?.token) return null;
    try {
      const query = date ? `?date=${date}` : '';
      const res = await fetch(`${API}/reports/attendance_summary${query}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  // ── API: fetch route performance report ───────────────────────────────────
  const fetchRoutePerformance = useCallback(async (days = 30) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/reports/route_performance?days=${days}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);

  // ── API: fetch occupancy trend data for dashboard chart ───────────────────
  const fetchOccupancyTrend = useCallback(async (date = '') => {
    if (!currentUser?.token) return null;
    try {
      const query = date ? `?date=${date}` : '';
      const res = await fetch(`${API}/reports/occupancy_trend${query}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json(); // { date, labels, actual, predicted }
    } catch { return null; }
  }, [userToken]);

  // ── API: fetch feedback summary report ────────────────────────────────────
  const fetchFeedbackSummary = useCallback(async () => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/reports/feedback_summary`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch { return null; }
  }, [userToken]);
  const fetchMyNotifications = useCallback(async ({ limit = 20, skip = 0, unread = false } = {}) => {
    if (!currentUser?.token) return { notifications: [], unreadCount: 0 };
    try {
      const params = new URLSearchParams({ limit, skip, ...(unread ? { unread: 'true' } : {}) });
      const res = await fetch(`${API}/notifications/me?${params}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return { notifications: [], unreadCount: 0 };
      return await res.json(); // { notifications, total, unreadCount }
    } catch { return { notifications: [], unreadCount: 0 }; }
  }, [userToken]);

  // ── API: mark a single notification as read ───────────────────────────────
  const markNotificationRead = useCallback(async (notifId) => {
    if (!currentUser?.token) return;
    try {
      await fetch(`${API}/notifications/${notifId}/read`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
    } catch { /* silent */ }
  }, [userToken]);

  // ── API: mark all notifications as read ───────────────────────────────────
  const markAllNotificationsRead = useCallback(async () => {
    if (!currentUser?.token) return;
    try {
      await fetch(`${API}/notifications/read_all`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
    } catch { /* silent */ }
  }, [userToken]);

  // ── API: admin broadcast notification ─────────────────────────────────────
  const broadcastNotification = useCallback(async ({ message, type = 'info', recipientRole = 'all', relatedBus = '' }) => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/notifications/broadcast`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ message, type, recipientRole, relatedBus }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return false; }
      triggerToast('Notification broadcast sent.', 'success');
      return true;
    } catch { triggerToast('Cannot reach server.', 'danger'); return false; }
  }, [userToken]);

  // ── API: trigger SOS (driver) ─────────────────────────────────────────────
  const triggerSOSApi = useCallback(async ({ reason, lat, lng }) => {
    if (!currentUser?.token) return null;
    try {
      const res = await fetch(`${API}/emergency/sos`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ reason, lat, lng }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return null; }
      return data.emergency;
    } catch { triggerToast('Cannot reach server.', 'danger'); return null; }
  }, [userToken]);

  // ── API: fetch active emergencies ─────────────────────────────────────────
  const fetchActiveEmergencies = useCallback(async () => {
    if (!currentUser?.token) return { count: 0, emergencies: [] };
    try {
      const res = await fetch(`${API}/emergency/active`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return { count: 0, emergencies: [] };
      return await res.json();
    } catch { return { count: 0, emergencies: [] }; }
  }, [userToken]);

  // ── API: resolve an emergency (admin) ────────────────────────────────────
  const resolveEmergency = useCallback(async (emergencyId, resolution = '') => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/emergency/${emergencyId}/resolve`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ resolution }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return false; }
      triggerToast('Emergency resolved.', 'success');
      await fetchBuses(); // refresh bus statuses
      return true;
    } catch { triggerToast('Cannot reach server.', 'danger'); return false; }
  }, [userToken, fetchBuses]);

  // ── API: fetch risk events (admin) ────────────────────────────────────────
  const fetchRiskEvents = useCallback(async ({
    busNumber = '', type = '', days = 7, limit = 50, skip = 0, unacknowledged = false,
  } = {}) => {
    if (!currentUser?.token) return { events: [], total: 0, unackCount: 0, suspendedBuses: [] };
    try {
      const params = new URLSearchParams({ days, limit, skip });
      if (busNumber)      params.set('busNumber', busNumber);
      if (type)           params.set('type', type);
      if (unacknowledged) params.set('unacknowledged', 'true');
      const res = await fetch(`${API}/buses/risk/events?${params}`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return { events: [], total: 0, unackCount: 0, suspendedBuses: [] };
      const data = await res.json();
      // Sync unack badge count with server reality
      setUnackRiskCount(data.unackCount || 0);
      return data;
    } catch { return { events: [], total: 0, unackCount: 0, suspendedBuses: [] }; }
  }, [userToken]);

  // ── API: fetch per-bus risk summary (admin fleet health) ─────────────────
  const fetchRiskSummary = useCallback(async () => {
    if (!currentUser?.token) return [];
    try {
      const res = await fetch(`${API}/buses/risk/summary`, {
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (!res.ok) return [];
      const data = await res.json();
      return data.summary || [];
    } catch { return []; }
  }, [userToken]);

  // ── API: acknowledge one risk event ──────────────────────────────────────
  const acknowledgeRiskEvent = useCallback(async (eventId) => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/buses/risk/events/${eventId}/acknowledge`, {
        method:  'PUT',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (res.ok) setUnackRiskCount(prev => Math.max(0, prev - 1));
      return res.ok;
    } catch { return false; }
  }, [userToken]);

  // ── API: acknowledge all risk events ─────────────────────────────────────
  const acknowledgeAllRiskEvents = useCallback(async () => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/buses/risk/events/acknowledge-all`, {
        method:  'PUT',
        headers: { Authorization: `Bearer ${currentUser.token}` },
      });
      if (res.ok) {
        setUnackRiskCount(0);
        setRiskEvents(prev => prev.map(e => ({ ...e, acknowledged: true })));
        triggerToast('All risk events acknowledged.', 'success');
      }
      return res.ok;
    } catch { return false; }
  }, [userToken]);

  // ── API: reinstate a suspended driver (admin) ─────────────────────────────
  const reinstateDriver = useCallback(async (busNumber, note = '') => {
    if (!currentUser?.token) return false;
    try {
      const res = await fetch(`${API}/buses/${encodeURIComponent(busNumber)}/reinstate`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentUser.token}` },
        body:    JSON.stringify({ note }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Reinstatement failed.', 'danger'); return false; }
      triggerToast(`${data.bus?.driverName || busNumber} reinstated successfully.`, 'success');
      await fetchBuses();
      return true;
    } catch { triggerToast('Cannot reach server.', 'danger'); return false; }
  }, [userToken, fetchBuses]);

  // ── Dismiss buzzer (driver acknowledges the alert) ────────────────────────
  const dismissBuzzer = useCallback(() => {
    setBuzzerActive(false);
    setBuzzerEvent(null);
  }, []);

  return (
    <AppContext.Provider value={{
      theme,
      setTheme,
      currentUser,
      setCurrentUser,
      loginUser,
      registerUser,
      fetchPublicInstitutions,
      requestOTP,
      verifyOTP,
      updateUserProfile,
      fetchStudentProfile,
      updateStudentProfile,
      fetchStudentFeedbacks,
      saveNotificationPrefs,
      studentFeedbacks,
      getStudentAlerts,
      weather,
      setWeather,
      weatherSource,
      weatherToday,
      weatherTomorrow,
      academicPeriod,
      setAcademicPeriod,
      academicPeriodUpdatedBy,
      updateAcademicPeriod,
      buses,
      setBuses,
      busesLoading,
      fetchBuses,
      pushDriverGPS,
      updateBusStatus,
      toggleChecklistItem,
      fetchAvailableBuses,
      fetchUnassignedDrivers,
      fetchAllDrivers,
      assignDriverToBus,
      unassignDriverFromBus,
      setBusStartingPoint,
      students,
      setStudents,
      boardingStops,
      setBoardingStops,
      alerts,
      setAlerts,
      readAlertIds,
      markAllAlertsRead,
      clearAllAlerts,
      dismissAlert,
      predictionHistory,
      setPredictionHistory,
      feedbacks,
      setFeedbacks,
      addFeedback,
      allFeedbacks,
      feedbacksLoading,
      fetchAllFeedbacks,
      updateFeedbackStatus,
      addAlert,
      boardStudent,
      fetchAttendanceStats,
      fetchBusAttendance,
      fetchStudentAttendance,
      markStudentAbsent,
      fetchMyNotifications,
      markNotificationRead,
      markAllNotificationsRead,
      broadcastNotification,
      triggerSOSApi,
      fetchActiveEmergencies,
      resolveEmergency,
      logPrediction,
      fetchPredictionHistory,
      fetchPredictionAccuracy,
      fetchAdminPredictionHistory,
      fetchAttendanceSummary,
      fetchRoutePerformance,
      fetchOccupancyTrend,
      fetchFeedbackSummary,
      boardingStopsFromDB,
      dbStopCoords,
      campusLocation,
      fetchBoardingStops,
      fetchInstitutionCampus,
      suggestBoardingStop,
      predictBoarding,
      predictDemand,
      predictAllStops,
      optimizeRoute,
      fetchAIModelStats,
      retrainAIModels,
      previewAllocation,
      runAllocation,
      fetchAllocationClusters,
      runClusterAllocation,
      fetchPredictionAdjustment,
      sosActive,
      sosMessages,
      triggerSOS,
      resolveSOS,
      triggerToast,
      toasts,
      dismissToast,
      socketConnected,
      // ── Safety risk ─────────────────────────────────────────────────────
      riskEvents,
      unackRiskCount,
      buzzerActive,
      buzzerEvent,
      dismissBuzzer,
      fetchRiskEvents,
      fetchRiskSummary,
      acknowledgeRiskEvent,
      acknowledgeAllRiskEvents,
      reinstateDriver,
      // ── Smart Boarding Pulse + Live Trip Companion ──────────────────────
      fetchMyBoardingFeed,
      confirmBoardingCheckin,
      cancelBoardingCheckin,
      fetchDriverForecast,
      fetchBoardingHeatmap,
      fetchMyPunctuality,
      apiFetch: contextApiFetch,
    }}>
      {children}
    </AppContext.Provider>
  );
};
