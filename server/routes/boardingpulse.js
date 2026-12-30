/**
 * boardingpulse.js  —  Smart Boarding Pulse + Live Trip Companion
 * ════════════════════════════════════════════════════════════════
 *
 * Two integrated novel features for all three institution roles:
 *
 * ── LIVE TRIP COMPANION (student) ──────────────────────────────────────────
 *   • Animated journey progress strip: shows every stop on the route,
 *     which are passed, which is next, and which is theirs
 *   • Live countdown to their stop with urgency levels
 *   • Punctuality score: last-30-trips on-time boarding rate with grade
 *
 * ── SMART BOARDING PULSE (student + driver + admin) ────────────────────────
 *   STUDENT: tap "I'm at my stop" → driver sees you on their dashboard
 *   DRIVER : pre-stop forecast — expected count vs confirmed count per
 *            upcoming stop → recommended dwell time
 *   ADMIN  : day-of-week × stop attendance heatmap from real DB history →
 *            automatic fleet rebalancing suggestions
 *            (which bus is chronically overloaded/underloaded on which days)
 *
 * Endpoints
 * ─────────
 * GET    /api/boarding-pulse/my-feed         — student live feed
 * POST   /api/boarding-pulse/checkin         — student confirms at stop
 * DELETE /api/boarding-pulse/checkin         — student cancels check-in
 * GET    /api/boarding-pulse/driver-forecast — driver next-stop forecast
 * GET    /api/boarding-pulse/admin-heatmap   — admin load heatmap + suggestions
 * GET    /api/boarding-pulse/punctuality     — student punctuality score
 */

const express    = require('express');
const Student    = require('../models/Student');
const Bus        = require('../models/Bus');
const Attendance = require('../models/Attendance');
const {
  protect, adminOnly, tenantScope,
} = require('../middleware/auth');
const { calcStopETAs } = require('../utils/geo');

const router = express.Router();

// ─────────────────────────────────────────────────────────────────────────────
// In-memory check-in store
// Key  : "<institutionId>:<stopName>"
// Value: Map<studentId, { studentId, name, confirmedAt }>
// TTL  : 2 hours (bus is long gone by then)
// ─────────────────────────────────────────────────────────────────────────────
const _checkins = {};
const TTL_MS    = 2 * 60 * 60 * 1000;

const ciKey  = (instId, stop) => `${instId}:${stop}`;
const getMap = (instId, stop) => {
  const k = ciKey(instId, stop);
  if (!_checkins[k]) _checkins[k] = new Map();
  return _checkins[k];
};
const purge = () => {
  const now = Date.now();
  for (const k of Object.keys(_checkins)) {
    for (const [sid, e] of _checkins[k])
      if (now - e.confirmedAt > TTL_MS) _checkins[k].delete(sid);
    if (_checkins[k].size === 0) delete _checkins[k];
  }
};
setInterval(purge, 15 * 60 * 1000);

// Day-of-week short labels  (getDay() → 0=Sun)
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ─────────────────────────────────────────────────────────────────────────────
// HELPER — urgency level for UI
// ─────────────────────────────────────────────────────────────────────────────
const urgencyLevel = (etaMins) =>
  etaMins === null   ? 'unknown'
  : etaMins <= 2     ? 'arriving'    // flash red — board NOW
  : etaMins <= 5     ? 'imminent'    // amber — go to stop
  : etaMins <= 10    ? 'approaching' // yellow — be ready
  : 'onway';                          // calm blue

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/boarding-pulse/my-feed
// Student: full Live Trip Companion payload
// ─────────────────────────────────────────────────────────────────────────────
router.get('/my-feed', protect, tenantScope, async (req, res) => {
  try {
    const student = await Student.findOne({
      email: req.user.email,
      ...req.institutionFilter,
    }).select('studentId name pickupPoint assignedBus institutionId');

    if (!student)             return res.status(404).json({ message: 'Student profile not found.' });
    if (!student.assignedBus) return res.status(404).json({ message: 'No bus assigned. Contact your admin.' });

    const bus = await Bus.findOne({
      busNumber:    student.assignedBus,
      ...req.institutionFilter,
    });
    if (!bus) return res.status(404).json({ message: 'Assigned bus not found.' });

    const instId = student.institutionId.toString();
    const myStop = student.pickupPoint;

    // ── ETAs ─────────────────────────────────────────────────────────────
    let stopETAs = {};
    if (bus.gpsLat && bus.gpsLng) {
      stopETAs = calcStopETAs(bus.gpsLat, bus.gpsLng, bus.stopSequence, bus.speed || 30);
    } else {
      // No GPS yet — rough 3-min per remaining stop estimate
      (bus.remainingStops || bus.stopSequence || []).forEach((s, i) => {
        stopETAs[s] = (i + 1) * 3;
      });
    }

    const myEtaMins = stopETAs[myStop] ?? null;

    // ── Already boarded today? ────────────────────────────────────────────
    const todayStr   = new Date().toISOString().split('T')[0];
    const todayRec   = await Attendance.findOne({
      studentId: student.studentId, date: todayStr, status: 'Boarded',
    }).select('boardingTime');

    // ── Check-in state ────────────────────────────────────────────────────
    const ciMap          = getMap(instId, myStop);
    const iAmCheckedIn   = ciMap.has(student.studentId);
    const confirmedCount = ciMap.size;

    // ── Seat ring ─────────────────────────────────────────────────────────
    const cap       = bus.capacity || 40;
    const onBoard   = bus.occupied  || 0;
    const fillPct   = Math.min(100, Math.round(((onBoard + confirmedCount) / cap) * 100));
    const available = Math.max(0, cap - onBoard - confirmedCount);

    // ── Journey strip — all stops with state ─────────────────────────────
    const remainingSet = new Set(bus.remainingStops || []);
    const journeyStrip = (bus.stopSequence || []).map((name, idx) => {
      const isPassed   = !remainingSet.has(name);
      const isNext     = name === bus.nextStop;
      const isMyStop   = name === myStop;
      const eta        = stopETAs[name] ?? null;
      return {
        name, idx,
        isPassed, isNext, isMyStop,
        etaMins:         eta,
        confirmedWaiting: getMap(instId, name).size,
      };
    });

    // Bus progress pct
    const passed     = (bus.stopSequence || []).length - (bus.remainingStops || []).length;
    const progressPct = bus.stopSequence?.length
      ? Math.round((passed / bus.stopSequence.length) * 100)
      : 0;

    res.json({
      student: { studentId: student.studentId, name: student.name, pickupPoint: myStop },
      bus: {
        busNumber:     bus.busNumber,
        driverName:    bus.driverName,
        status:        bus.status,
        speed:         bus.speed,
        gpsLat:        bus.gpsLat,
        gpsLng:        bus.gpsLng,
        gpsUpdatedAt:  bus.gpsUpdatedAt,
        nextStop:      bus.nextStop,
        occupied:      bus.occupied,
        capacity:      bus.capacity,
        progressPct,
      },
      myStop: {
        name:          myStop,
        etaMins:       myEtaMins,
        urgency:       urgencyLevel(myEtaMins),
        iAmCheckedIn,
        confirmedCount,
        seatRing:      { cap, onBoard, confirmedCount, available, fillPct },
      },
      alreadyBoarded: !!todayRec,
      boardingTime:   todayRec?.boardingTime || null,
      journeyStrip,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/boarding-pulse/checkin  — "I'm at my stop, ready to board"
// ─────────────────────────────────────────────────────────────────────────────
router.post('/checkin', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student')
      return res.status(403).json({ message: 'Only students can confirm boarding.' });

    const student = await Student.findOne({ email: req.user.email })
      .select('studentId name pickupPoint institutionId');
    if (!student) return res.status(404).json({ message: 'Student not found.' });

    const stopName = req.body.stopName || student.pickupPoint;
    if (!stopName)  return res.status(400).json({ message: 'No stop set on your profile.' });

    const instId = student.institutionId.toString();
    const m      = getMap(instId, stopName);
    m.set(student.studentId, {
      studentId:   student.studentId,
      name:        student.name,
      confirmedAt: Date.now(),
    });

    const io = req.app.get('io');
    if (io) {
      io.to(`institution:${instId}`).emit('boarding:checkin', {
        stopName, confirmedCount: m.size, studentId: student.studentId,
      });
    }

    res.json({ message: `Confirmed at ${stopName}. Driver has been notified.`, stopName, confirmedCount: m.size });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/boarding-pulse/checkin  — cancel confirmation
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/checkin', protect, async (req, res) => {
  try {
    if (req.user.role !== 'student')
      return res.status(403).json({ message: 'Students only.' });

    const student = await Student.findOne({ email: req.user.email })
      .select('studentId pickupPoint institutionId');
    if (!student) return res.status(404).json({ message: 'Student not found.' });

    const stopName = req.body.stopName || student.pickupPoint;
    const instId   = student.institutionId.toString();
    const m        = getMap(instId, stopName);
    m.delete(student.studentId);

    const io = req.app.get('io');
    if (io) {
      io.to(`institution:${instId}`).emit('boarding:checkin_cancel', {
        stopName, confirmedCount: m.size, studentId: student.studentId,
      });
    }
    res.json({ message: 'Check-in cancelled.', stopName, confirmedCount: m.size });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/boarding-pulse/driver-forecast
// Driver: per-stop forecast — expected count vs real-time confirmed count
// ─────────────────────────────────────────────────────────────────────────────
router.get('/driver-forecast', protect, async (req, res) => {
  try {
    const allowed = ['driver', 'admin', 'institution_admin', 'super_admin'];
    if (!allowed.includes(req.user.role))
      return res.status(403).json({ message: 'Driver or admin access required.' });

    // For driver: use their own assigned bus; for admin: require ?busNumber=
    let bus;
    if (req.user.role === 'driver') {
      bus = await Bus.findOne({ driverId: req.user._id });
    } else {
      const bn = req.query.busNumber;
      if (!bn) return res.status(400).json({ message: 'busNumber query param required for admin.' });
      bus = await Bus.findOne({ busNumber: bn.toUpperCase() });
    }
    if (!bus) return res.status(404).json({ message: 'No bus found.' });

    const instId       = bus.institutionId.toString();
    const todayStr     = new Date().toISOString().split('T')[0];
    const upcomingStops = bus.remainingStops?.length ? bus.remainingStops : bus.stopSequence || [];

    const stopForecasts = await Promise.all(
      upcomingStops.map(async (stopName) => {
        // Students assigned to this bus at this stop
        const assignedStudents = await Student.find({
          institutionId: bus.institutionId,
          assignedBus:   bus.busNumber,
          pickupPoint:   stopName,
        }).select('studentId');

        const assignedIds = assignedStudents.map(s => s.studentId);
        const expected    = assignedIds.length;

        // Already boarded today (from Attendance)
        const boardedToday = await Attendance.countDocuments({
          studentId: { $in: assignedIds },
          date:      todayStr,
          status:    'Boarded',
        });

        // Marked absent today
        const absentToday = await Student.countDocuments({
          studentId:        { $in: assignedIds },
          attendanceStatus: 'Absent',
        });

        // Real-time confirmed (in-memory check-in)
        const confirmedNow = getMap(instId, stopName).size;

        // Students still expected but not yet boarded or absent
        const stillWaiting = Math.max(0, expected - boardedToday - absentToday);

        // Recommended dwell: 30s base + 12s per student still waiting
        const dwellSecs = 30 + stillWaiting * 12;

        // ETA from bus GPS
        let etaMins = null;
        if (bus.gpsLat && bus.gpsLng) {
          const etas = calcStopETAs(bus.gpsLat, bus.gpsLng, [stopName], bus.speed || 30);
          etaMins = etas[stopName] ?? null;
        }

        return {
          stopName,
          expected,
          boardedToday,
          absentToday,
          confirmedNow,
          stillWaiting,
          dwellSecs,
          etaMins,
          confidence: expected > 0 ? Math.round((confirmedNow / expected) * 100) : 0,
        };
      })
    );

    const totalStillWaiting = stopForecasts.reduce((s, f) => s + f.stillWaiting, 0);
    const totalConfirmed    = stopForecasts.reduce((s, f) => s + f.confirmedNow, 0);

    res.json({
      busNumber:        bus.busNumber,
      driverName:       bus.driverName,
      currentOccupied:  bus.occupied,
      capacity:         bus.capacity,
      seatsLeft:        Math.max(0, bus.capacity - bus.occupied),
      totalStillWaiting,
      totalConfirmed,
      stops: stopForecasts,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/boarding-pulse/admin-heatmap
// Admin: day-of-week × stop load matrix + fleet rebalancing suggestions
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin-heatmap', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const weeks = Math.min(12, Math.max(1, parseInt(req.query.weeks || '4', 10)));
    // Attendance.date is stored as "YYYY-MM-DD" string — must compare against string, NOT Date!
    const sinceStr = new Date(Date.now() - weeks * 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    // Students + their stops + assigned buses
    const students = await Student.find(req.institutionFilter)
      .select('studentId pickupPoint assignedBus');
    const studentIds    = students.map(s => s.studentId);
    const stopByStudent = {};
    const busByStudent  = {};
    students.forEach(s => {
      stopByStudent[s.studentId] = s.pickupPoint;
      busByStudent[s.studentId]  = s.assignedBus;
    });

    // Attendance records in window
    const records = await Attendance.find({
      studentId: { $in: studentIds },
      date:      { $gte: sinceStr },
    }).select('studentId date status');

    // Buses with capacity
    const buses = await Bus.find(req.institutionFilter)
      .select('busNumber capacity stopSequence route');
    const busCapacity = {};
    buses.forEach(b => { busCapacity[b.busNumber] = b.capacity || 40; });

    // Aggregate: stopName → [7 days] → { boarded, total }
    const stopAgg  = {};
    const busAgg   = {}; // busNumber → [7 days] → { boarded }

    for (const rec of records) {
      const stop   = stopByStudent[rec.studentId];
      const busNum = busByStudent[rec.studentId];
      if (!stop) continue;

      const dow = new Date(rec.date).getDay(); // 0 = Sun

      if (!stopAgg[stop]) stopAgg[stop] = Array.from({ length: 7 }, () => ({ boarded: 0, total: 0 }));
      stopAgg[stop][dow].total++;
      if (rec.status === 'Boarded') stopAgg[stop][dow].boarded++;

      if (busNum) {
        if (!busAgg[busNum]) busAgg[busNum] = Array.from({ length: 7 }, () => ({ boarded: 0 }));
        if (rec.status === 'Boarded') busAgg[busNum][dow].boarded++;
      }
    }

    // Normalise per week → per-day averages
    const stopMatrix = {};
    for (const [stop, days] of Object.entries(stopAgg)) {
      const assignedCount = students.filter(s => s.pickupPoint === stop).length;
      stopMatrix[stop] = days.map((d, dow) => ({
        dow,
        label:      DOW[dow],
        avgBoarded: Math.round((d.boarded / weeks) * 10) / 10,
        pct:        assignedCount > 0
          ? Math.min(100, Math.round(((d.boarded / weeks) / assignedCount) * 100))
          : 0,
      }));
    }

    const busMatrix = {};
    for (const [busNum, days] of Object.entries(busAgg)) {
      const cap = busCapacity[busNum] || 40;
      busMatrix[busNum] = days.map((d, dow) => ({
        dow,
        label:      DOW[dow],
        avgBoarded: Math.round((d.boarded / weeks) * 10) / 10,
        fillPct:    Math.min(100, Math.round(((d.boarded / weeks) / cap) * 100)),
      }));
    }

    // ── Rebalancing suggestions ────────────────────────────────────────────
    const suggestions = [];
    for (const [busNum, days] of Object.entries(busMatrix)) {
      const cap  = busCapacity[busNum] || 40;
      const info = buses.find(b => b.busNumber === busNum);
      for (const day of days) {
        if (day.dow === 0 || day.dow === 6) continue; // skip weekends
        if (day.fillPct >= 90) {
          suggestions.push({
            type:      'overload',
            severity:  day.fillPct >= 100 ? 'critical' : 'warning',
            busNumber: busNum,
            route:     info?.route || '',
            day:       day.label,
            fillPct:   day.fillPct,
            avgBoarded: day.avgBoarded,
            capacity:  cap,
            message:   `${busNum} runs at ${day.fillPct}% on ${day.label}s (avg ${day.avgBoarded}/${cap} students). Deploy an extra bus or swap to higher-capacity vehicle.`,
          });
        } else if (day.fillPct <= 30 && day.avgBoarded > 0) {
          suggestions.push({
            type:      'underload',
            severity:  'info',
            busNumber: busNum,
            route:     info?.route || '',
            day:       day.label,
            fillPct:   day.fillPct,
            avgBoarded: day.avgBoarded,
            capacity:  cap,
            message:   `${busNum} runs at only ${day.fillPct}% on ${day.label}s. Consider merging with an adjacent route to save fuel.`,
          });
        }
      }
    }

    const sev = { critical: 0, warning: 1, info: 2 };
    suggestions.sort((a, b) => (sev[a.severity] ?? 9) - (sev[b.severity] ?? 9));

    const activeStops = Object.keys(stopMatrix)
      .filter(s => Object.values(stopAgg[s]).some(d => d.total > 0))
      .sort((a, b) => {
        const ta = Object.values(stopAgg[a]).reduce((x, d) => x + d.boarded, 0);
        const tb = Object.values(stopAgg[b]).reduce((x, d) => x + d.boarded, 0);
        return tb - ta;
      });

    res.json({
      weeksAnalysed:   weeks,
      recordsAnalysed: records.length,
      stops:           activeStops,
      stopMatrix,
      busMatrix,
      activeBuses:     Object.keys(busMatrix),
      suggestions,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/boarding-pulse/punctuality
// Student: last-30-trips on-time rate, grade, streak, last-7-day mini-chart
// ─────────────────────────────────────────────────────────────────────────────
router.get('/punctuality', protect, async (req, res) => {
  try {
    const allowed = ['student', 'admin', 'institution_admin', 'super_admin'];
    if (!allowed.includes(req.user.role))
      return res.status(403).json({ message: 'Not authorised.' });

    let studentId;
    if (req.user.role === 'student') {
      const s = await Student.findOne({ email: req.user.email }).select('studentId');
      studentId = s?.studentId;
    } else {
      studentId = req.query.studentId;
    }
    if (!studentId) return res.status(400).json({ message: 'studentId required.' });

    const records = await Attendance.find({ studentId })
      .sort({ date: -1 })
      .limit(30)
      .select('date status boardingTime');

    const total   = records.length;
    const boarded = records.filter(r => r.status === 'Boarded').length;
    const absent  = records.filter(r => r.status === 'Absent').length;

    // Consecutive boarded streak from most-recent
    let streak = 0;
    for (const r of records) {
      if (r.status === 'Boarded') streak++;
      else break;
    }

    const score = total > 0 ? Math.round((boarded / total) * 100) : null;
    const grade = score === null ? 'N/A'
                : score >= 95   ? 'A+'
                : score >= 85   ? 'A'
                : score >= 75   ? 'B'
                : score >= 60   ? 'C'
                : 'D';

    const last7 = records.slice(0, 7).reverse().map(r => ({
      date: r.date, status: r.status,
    }));

    res.json({ studentId, total, boarded, absent, streak, score, grade, last7 });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
