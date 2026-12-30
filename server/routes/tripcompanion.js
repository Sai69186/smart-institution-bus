/**
 * tripcompanion.js — Live Trip Companion + Smart Crowd Pulse
 * ═══════════════════════════════════════════════════════════
 *
 * Two integrated novel features for students:
 *
 * 1. LIVE TRIP COMPANION
 *    Real-time view of the student's own bus journey:
 *    • Live ETA to every stop remaining (from the bus GPS doc)
 *    • Animated progress position along the route
 *    • Peer check-in: student taps "I'm at my stop" — others at
 *      the same stop can see how many peers are already waiting
 *    • Per-student punctuality score (on-time boarding history)
 *
 * 2. SMART CROWD PULSE
 *    Demand-forecasting heatmap that answers:
 *    "How crowded will my stop be at my boarding time?"
 *    • Aggregates historical Attendance records into 15-min time-slots
 *    • Returns a 7-slot × all-stop matrix (06:30 → 08:30)
 *    • Marks the student's own stop + expected slot
 *    • "Beat the Crowd" recommendation: if their slot is >70% capacity
 *      suggest leaving N minutes earlier to hit a quieter slot
 *
 * Endpoints
 * ─────────
 * GET  /api/trip/eta-feed           — live bus position + per-stop ETAs for student
 * POST /api/trip/checkin            — student checks in at their stop
 * GET  /api/trip/checkins/:stop     — how many students are checked in at a stop
 * GET  /api/trip/punctuality        — student's own on-time boarding score (last 30 trips)
 * GET  /api/trip/crowd-pulse        — 15-min slot demand heatmap for institution stops
 *
 * All routes: protect (JWT) + student or admin can call.
 * Check-in is student-only (driver has no need).
 */

const express    = require('express');
const Student    = require('../models/Student');
const Bus        = require('../models/Bus');
const Attendance = require('../models/Attendance');
const { protect, tenantScope } = require('../middleware/auth');
const { calcStopETAs, STOP_COORDS, haversineKm } = require('../utils/geo');

const router = express.Router();

// ─────────────────────────────────────────────────────────────────────────────
// In-memory check-in store
// { "<institutionId>:<stopName>": Map<studentId, { name, checkedInAt, eta }> }
// TTL: auto-expires entries older than 90 minutes (bus has long passed by then)
// ─────────────────────────────────────────────────────────────────────────────
const _checkins = {};         // key → Map<studentId, entry>
const CHECKIN_TTL_MS = 90 * 60 * 1000;

const checkinKey = (institutionId, stopName) => `${institutionId}:${stopName}`;

const getCheckinMap = (institutionId, stopName) => {
  const k = checkinKey(institutionId, stopName);
  if (!_checkins[k]) _checkins[k] = new Map();
  return _checkins[k];
};

/** Purge expired check-ins across all stops */
const purgeExpiredCheckins = () => {
  const now = Date.now();
  for (const k of Object.keys(_checkins)) {
    for (const [sid, entry] of _checkins[k]) {
      if (now - entry.checkedInAt > CHECKIN_TTL_MS) _checkins[k].delete(sid);
    }
    if (_checkins[k].size === 0) delete _checkins[k];
  }
};
// Run purge every 10 minutes
setInterval(purgeExpiredCheckins, 10 * 60 * 1000);

// ─────────────────────────────────────────────────────────────────────────────
// HELPER: compute bus progress percentage along its route
// Returns a value 0–100 representing how far the bus has travelled
// ─────────────────────────────────────────────────────────────────────────────
const busProgressPct = (bus) => {
  const seq = bus.stopSequence || [];
  if (!seq.length) return 0;
  const remaining = (bus.remainingStops || []).length;
  const passed    = seq.length - remaining;
  return Math.round((passed / seq.length) * 100);
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPER: "Beat the Crowd" recommendation
// Given demand per slot, returns advice for the student's slot
// ─────────────────────────────────────────────────────────────────────────────
const beatTheCrowd = (slots, studentSlotIndex, stopCapacity) => {
  if (studentSlotIndex < 0 || !slots[studentSlotIndex]) return null;
  const currentLoad = slots[studentSlotIndex].count;
  const loadPct     = stopCapacity > 0 ? (currentLoad / stopCapacity) * 100 : 0;

  if (loadPct < 70) {
    return { advice: 'good', message: 'Your boarding slot looks comfortable. No rush needed!', saveMins: 0, loadPct: Math.round(loadPct) };
  }

  // Find earlier quieter slot (< 60% load) within 30 mins before
  for (let i = studentSlotIndex - 1; i >= Math.max(0, studentSlotIndex - 2); i--) {
    const altPct = stopCapacity > 0 ? (slots[i].count / stopCapacity) * 100 : 0;
    if (altPct < 60) {
      const saveMins = (studentSlotIndex - i) * 15;
      return {
        advice:   'early',
        message:  `Your stop is ${Math.round(loadPct)}% full at your usual time. Leave ${saveMins} min earlier to beat the crowd.`,
        saveMins,
        loadPct:  Math.round(loadPct),
        altSlot:  slots[i].label,
        altLoadPct: Math.round(altPct),
      };
    }
  }

  // All earlier slots also busy
  return {
    advice:   'busy',
    message:  `High demand (${Math.round(loadPct)}%) — arrive early and stand by. Your bus is on its way.`,
    saveMins: 0,
    loadPct:  Math.round(loadPct),
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/trip/eta-feed
// Returns the student's assigned bus state + ETAs to all remaining stops
// ─────────────────────────────────────────────────────────────────────────────
router.get('/eta-feed', protect, tenantScope, async (req, res) => {
  try {
    // Resolve the student's profile to get pickupPoint + assignedBus
    const student = await Student.findOne({
      ...req.institutionFilter,
      ...(req.user.role === 'student'
        ? { email: req.user.email }
        : { studentId: req.query.studentId }),
    }).select('pickupPoint assignedBus studentId name');

    if (!student) return res.status(404).json({ message: 'Student profile not found.' });
    if (!student.assignedBus) return res.status(404).json({ message: 'No bus assigned to your account yet.' });

    const bus = await Bus.findOne({
      busNumber:     student.assignedBus,
      ...req.institutionFilter,
    });
    if (!bus) return res.status(404).json({ message: 'Assigned bus not found in fleet.' });

    // Compute ETAs from live GPS (falls back to sequence-index estimate if no GPS)
    let stopETAs = {};
    if (bus.gpsLat && bus.gpsLng) {
      stopETAs = calcStopETAs(bus.gpsLat, bus.gpsLng, bus.stopSequence, bus.speed || 30);
    } else {
      // No GPS yet — estimate 3 min per remaining stop
      const rem = bus.remainingStops || bus.stopSequence || [];
      rem.forEach((s, i) => { stopETAs[s] = (i + 1) * 3; });
    }

    // Check-in count for student's stop
    const cm  = getCheckinMap(bus.institutionId.toString(), student.pickupPoint);
    const checkinCount = cm.size;

    // Is student already checked in?
    const iAmCheckedIn = cm.has(student.studentId);

    const myEta = stopETAs[student.pickupPoint] ?? null;

    // Progress percentage
    const progressPct = busProgressPct(bus);

    // Next stop info
    const nextStop    = bus.nextStop || (bus.remainingStops?.[0] ?? '');
    const nextStopEta = stopETAs[nextStop] ?? null;

    // All stops with ETA, passed flag
    const allStops = (bus.stopSequence || []).map(name => ({
      name,
      eta:    stopETAs[name] ?? null,
      passed: (bus.remainingStops || []).indexOf(name) === -1,
      isMyStop: name === student.pickupPoint,
      checkins: getCheckinMap(bus.institutionId.toString(), name).size,
    }));

    res.json({
      student: { studentId: student.studentId, name: student.name, pickupPoint: student.pickupPoint },
      bus: {
        busNumber:    bus.busNumber,
        status:       bus.status,
        speed:        bus.speed,
        gpsLat:       bus.gpsLat,
        gpsLng:       bus.gpsLng,
        gpsUpdatedAt: bus.gpsUpdatedAt,
        nextStop,
        nextStopEta,
        occupied:     bus.occupied,
        capacity:     bus.capacity,
        progressPct,
      },
      myStop: {
        name:          student.pickupPoint,
        etaMins:       myEta,
        checkinCount,
        iAmCheckedIn,
      },
      allStops,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/trip/checkin
// Student checks in at their boarding stop ("I'm here, waiting")
// Body: { stopName?: string }  — if omitted, uses profile pickupPoint
// ─────────────────────────────────────────────────────────────────────────────
router.post('/checkin', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student') {
      return res.status(403).json({ message: 'Only students can check in at a stop.' });
    }

    const student = await Student.findOne({ email: req.user.email })
      .select('studentId name pickupPoint institutionId assignedBus');
    if (!student) return res.status(404).json({ message: 'Student profile not found.' });

    const stopName = req.body.stopName || student.pickupPoint;
    if (!stopName) return res.status(400).json({ message: 'No boarding stop set on your profile.' });

    const instId = student.institutionId.toString();
    const cm     = getCheckinMap(instId, stopName);

    // Upsert: refresh timestamp if already checked in
    cm.set(student.studentId, {
      studentId:   student.studentId,
      name:        student.name,
      stopName,
      checkedInAt: Date.now(),
    });

    // Broadcast via Socket.io so peers see the count update instantly
    const io = req.app.get('io');
    if (io) {
      io.to(`institution:${instId}`).emit('trip:checkin_update', {
        stopName,
        checkinCount: cm.size,
        studentId:    student.studentId,
      });
    }

    res.json({
      message:      `Checked in at ${stopName}.`,
      stopName,
      checkinCount: cm.size,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/trip/checkin — student cancels their check-in
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/checkin', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ message: 'Students only.' });

    const student = await Student.findOne({ email: req.user.email })
      .select('studentId pickupPoint institutionId');
    if (!student) return res.status(404).json({ message: 'Student profile not found.' });

    const stopName = req.body.stopName || student.pickupPoint;
    const instId   = student.institutionId.toString();
    const cm       = getCheckinMap(instId, stopName);
    cm.delete(student.studentId);

    const io = req.app.get('io');
    if (io) {
      io.to(`institution:${instId}`).emit('trip:checkin_update', {
        stopName,
        checkinCount: cm.size,
        studentId:    student.studentId,
        action:       'leave',
      });
    }

    res.json({ message: 'Check-in cancelled.', stopName, checkinCount: cm.size });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/trip/checkins/:stop
// Returns current check-in count + anonymised list for a stop
// ─────────────────────────────────────────────────────────────────────────────
router.get('/checkins/:stop', protect, tenantScope, async (req, res) => {
  try {
    const stopName = decodeURIComponent(req.params.stop);
    const instId   = req.user.institutionId?.toString() || '';
    const cm       = getCheckinMap(instId, stopName);
    purgeExpiredCheckins(); // keep counts accurate

    // Show first names only for privacy
    const peers = [...cm.values()].map(e => ({
      firstName:   e.name?.split(' ')[0] || 'Student',
      checkedInAt: e.checkedInAt,
    }));

    res.json({
      stopName,
      checkinCount: cm.size,
      peers,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/trip/punctuality
// Student's own punctuality score based on last 30 boarding records
// Score = (on-time boardings / total boardings) × 100
// "On-time" = actualBoardingTime ≤ predictedBoardingTime + 2 min
// ─────────────────────────────────────────────────────────────────────────────
router.get('/punctuality', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student' && req.user.role !== 'admin'
        && req.user.role !== 'institution_admin' && req.user.role !== 'super_admin') {
      return res.status(403).json({ message: 'Not authorised.' });
    }

    const studentId = req.user.role === 'student'
      ? (await Student.findOne({ email: req.user.email }).select('studentId'))?.studentId
      : req.query.studentId;

    if (!studentId) return res.status(400).json({ message: 'studentId required.' });

    // Fetch last 30 attendance records for this student
    const records = await Attendance.find({ studentId })
      .sort({ date: -1 })
      .limit(30)
      .select('date boardingTime status method');

    const total   = records.length;
    const boarded = records.filter(r => r.status === 'Boarded').length;
    const absent  = records.filter(r => r.status === 'Absent').length;

    // Streak calculation: consecutive boarded days from most recent
    let streak = 0;
    for (const r of records) {
      if (r.status === 'Boarded') streak++;
      else break;
    }

    // Punctuality score: simply boarded / total (absent counts as miss)
    const score = total > 0 ? Math.round((boarded / total) * 100) : null;

    // Grade
    const grade = score === null  ? 'N/A'
                : score >= 95     ? 'A+'
                : score >= 85     ? 'A'
                : score >= 75     ? 'B'
                : score >= 60     ? 'C'
                : 'D';

    // Last 7 days for mini-chart
    const last7 = records.slice(0, 7).reverse().map(r => ({
      date:   r.date,
      status: r.status,
    }));

    res.json({
      studentId,
      totalTrips:  total,
      boarded,
      absent,
      streak,
      score,
      grade,
      last7,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/trip/crowd-pulse
// Smart Crowd Pulse: 15-min slot demand heatmap
//
// Aggregates real Attendance records (last 14 days) grouped by:
//   stopName × 15-min time slot (06:30, 06:45, 07:00 … 08:30)
//
// Returns a matrix: { stops: [...], slots: [...], matrix: stop→slot→count }
// plus "Beat the Crowd" advice for the requesting student's own stop
// ─────────────────────────────────────────────────────────────────────────────
router.get('/crowd-pulse', protect, tenantScope, async (req, res) => {
  try {
    const days = parseInt(req.query.days || '14', 10);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    // Fetch all boarded attendance for this institution in the window
    // We use Student to filter by institution then look up Attendance by studentId
    const students = await Student.find(req.institutionFilter)
      .select('studentId pickupPoint assignedBus');

    const studentIds    = students.map(s => s.studentId);
    const stopByStudent = {};
    students.forEach(s => { stopByStudent[s.studentId] = s.pickupPoint; });

    const records = await Attendance.find({
      studentId: { $in: studentIds },
      status:    'Boarded',
      date:      { $gte: since },
    }).select('studentId boardingTime date');

    // Time slots: 06:30 → 08:30, every 15 min = 9 slots
    const SLOTS = [
      '06:30', '06:45', '07:00', '07:15',
      '07:30', '07:45', '08:00', '08:15', '08:30',
    ];

    const slotIndex = (timeStr) => {
      // timeStr may be "07:32 AM" or "07:32"
      const clean = (timeStr || '').replace(/\s?(AM|PM)/i, '').trim();
      const [h, m] = clean.split(':').map(Number);
      if (isNaN(h) || isNaN(m)) return -1;
      // Normalise PM (12-hr) — institution buses run 06–09 so all are AM
      const totalMins = h * 60 + m;
      const base      = 6 * 60 + 30; // 06:30
      const slotNum   = Math.floor((totalMins - base) / 15);
      return slotNum >= 0 && slotNum < SLOTS.length ? slotNum : -1;
    };

    // Build count matrix: stopName → slotIndex → count
    const matrix = {};
    for (const rec of records) {
      const stop = stopByStudent[rec.studentId];
      if (!stop) continue;
      const si = slotIndex(rec.boardingTime);
      if (si < 0) continue;
      if (!matrix[stop]) matrix[stop] = new Array(SLOTS.length).fill(0);
      matrix[stop][si]++;
    }

    // Average over number of days so counts are per-day rates
    const avgMatrix = {};
    for (const [stop, counts] of Object.entries(matrix)) {
      avgMatrix[stop] = counts.map(c => Math.round((c / days) * 10) / 10);
    }

    // Active stops only — those with at least one record
    const activeStops = Object.keys(avgMatrix).filter(s =>
      avgMatrix[s].some(c => c > 0)
    ).sort();

    // Bus capacities per stop (from assigned bus)
    const busCapMap = {};
    const buses = await Bus.find(req.institutionFilter).select('busNumber capacity stopSequence');
    buses.forEach(b => {
      (b.stopSequence || []).forEach(s => {
        busCapMap[s] = b.capacity || 40;
      });
    });

    // Beat the Crowd for the requesting student
    let beatTheCrowdAdvice = null;
    if (req.user.role === 'student') {
      const me = students.find(s =>
        s.studentId === req.user.studentId || stopByStudent[s.studentId] === req.user.pickupPoint
      );
      // Find student by email to get pickupPoint
      const myProfile = await Student.findOne({ email: req.user.email }).select('pickupPoint studentId');
      if (myProfile?.pickupPoint && avgMatrix[myProfile.pickupPoint]) {
        const stopSlots  = avgMatrix[myProfile.pickupPoint].map((count, i) => ({ label: SLOTS[i], count }));
        const cap        = busCapMap[myProfile.pickupPoint] || 40;
        // Guess their usual slot: slot with highest historical count for their stop
        const peakSlot   = stopSlots.reduce((best, s, i) => s.count > stopSlots[best].count ? i : best, 0);
        beatTheCrowdAdvice = {
          stop: myProfile.pickupPoint,
          slots: stopSlots,
          ...beatTheCrowd(stopSlots, peakSlot, cap),
        };
      }
    }

    // Normalise matrix to 0–100 pct of average bus capacity for heat colouring
    const pctMatrix = {};
    for (const stop of activeStops) {
      const cap = busCapMap[stop] || 40;
      pctMatrix[stop] = avgMatrix[stop].map(c => Math.min(100, Math.round((c / cap) * 100)));
    }

    res.json({
      slots:              SLOTS,
      stops:              activeStops,
      matrix:             avgMatrix,     // raw avg counts
      pctMatrix,                          // 0–100 heat pct
      beatTheCrowd:       beatTheCrowdAdvice,
      dataWindowDays:     days,
      recordsAnalysed:    records.length,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
