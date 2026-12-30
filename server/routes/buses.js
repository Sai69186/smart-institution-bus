const express  = require('express');
const Bus      = require('../models/Bus');
const User     = require('../models/User');
const Student  = require('../models/Student');
const { protect, adminOnly, driverOnly, adminOrDriver, tenantScope } = require('../middleware/auth');
const { createNotification } = require('./notifications');
const { gpsToCanvas, haversineKm, calcStopETAs, nearestNeighbor2opt, getRemainingStops, STOP_COORDS } = require('../utils/geo');
const { validateBody } = require('../utils/validate');

const router = express.Router();

// ── GET /api/buses/unassigned_drivers ────────────────────────────────────────
router.get('/unassigned_drivers', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const assignedIds = await Bus.distinct('driverId', {
      driverId: { $ne: null },
      ...req.institutionFilter,
    });
    const driverFilter = { role: 'driver', _id: { $nin: assignedIds } };
    if (req.user.institutionId) driverFilter.institutionId = req.user.institutionId;

    const drivers = await User.find(driverFilter).select('_id name email phone');
    res.json(drivers);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/buses/available ─────────────────────────────────────────────────
// Buses with no driver — for driver signup. Scoped to institution via query param.
router.get('/available', async (req, res) => {
  try {
    const filter = { driverId: null };
    if (req.query.institutionId) filter.institutionId = req.query.institutionId;
    const buses = await Bus.find(filter)
      .select('busNumber route capacity institutionId')
      .sort({ busNumber: 1 });
    res.json(buses);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/buses/me ─────────────────────────────────────────────────────────
router.get('/me', protect, driverOnly, async (req, res) => {
  try {
    const bus = await Bus.findOne({ driverId: req.user._id });
    if (!bus) return res.status(404).json({ message: 'No bus assigned to your account.' });
    res.json(bus);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/me/gps ─────────────────────────────────────────────────────
router.put('/me/gps', protect, driverOnly,
  (req, res, next) => {
    // Per-IP GPS rate limit (60 pushes/min max) — fetched from app settings
    const gpsLimiter = req.app.get('gpsLimiter');
    if (gpsLimiter) return gpsLimiter(req, res, next);
    next();
  },
  validateBody(({ lat, lng, speed, fuel }) => [
    { field: 'lat',   value: lat,   required: true, isNumber: true, min: -90,  max: 90  },
    { field: 'lng',   value: lng,   required: true, isNumber: true, min: -180, max: 180 },
    { field: 'speed', value: speed, isNumber: true, min: 0, max: 200                    },
    { field: 'fuel',  value: fuel,  isNumber: true, min: 0, max: 100                    },
  ]),
  async (req, res) => {
  try {
    const bus = await Bus.findOne({ driverId: req.user._id });
    if (!bus) return res.status(404).json({ message: 'No bus assigned.' });

    const { lat, lng, speed, fuel } = req.body;
    if (!lat || !lng) return res.status(400).json({ message: 'lat and lng are required.' });

    // ── Coordinate plausibility guard ─────────────────────────────────────────
    // Reject obviously wrong coordinates (null island, out-of-country).
    // Bounding box covers Andhra Pradesh + Telangana + reasonable buffer.
    const LAT_MIN = 12.0, LAT_MAX = 20.0;
    const LNG_MIN = 76.0, LNG_MAX = 85.5;
    if (lat < LAT_MIN || lat > LAT_MAX || lng < LNG_MIN || lng > LNG_MAX) {
      return res.status(400).json({
        message: `GPS coordinates (${lat}, ${lng}) are outside the expected service area.`
      });
    }

    const canvas   = gpsToCanvas(lat, lng);

    // ── Algorithm-based ETA via Python service ────────────────────────────
    // Build stop list with real GPS coords for the Python optimizer
    const PYTHON = process.env.PYTHON_SERVICE_URL || 'http://localhost:5001';
    const stopCoordsMap = {};
    try {
      const BoardingStop = require('../models/BoardingStop');
      const dbStops = await BoardingStop.find({ institutionId: bus.institutionId, isActive: true });
      dbStops.forEach(s => { stopCoordsMap[s.name] = { lat: s.lat, lng: s.lng }; });
    } catch { /* fallback to built-in coords */ }

    // Determine weather for traffic factor (default Sunny)
    const hour = new Date().getHours();
    const isRush = hour >= 7 && hour < 9;

    // Build stop objects with real GPS coords AND real student counts (demand)
    const { STOP_COORDS: SERVER_STOPS } = require('../utils/geo');
    const demandCounts = await Student.aggregate([
      {
        $match: {
          institutionId: bus.institutionId,
          assignedBus: bus.busNumber,
          pickupPoint: { $in: bus.stopSequence },
          attendanceStatus: { $ne: 'Absent' },
        },
      },
      { $group: { _id: '$pickupPoint', count: { $sum: 1 } } },
    ]).catch(() => []);
    const demandMap = {};
    for (const d of demandCounts) demandMap[d._id] = d.count;

    const stopObjects = bus.stopSequence
      .map(name => {
        const coord = stopCoordsMap[name] || SERVER_STOPS[name];
        if (!coord) return null;
        return { name, lat: coord.lat, lng: coord.lng, demand: demandMap[name] || 0 };
      })
      .filter(Boolean);

    // Call Python multi-objective NN+2opt optimizer for exact per-stop ETAs
    let stopETAs = {};
    let algoEtaMins = null;
    if (stopObjects.length >= 2) {
      try {
        const { default: fetch } = await import('node-fetch');
        const optRes = await fetch(`${PYTHON}/optimize/route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            algorithm: 'NN2opt',
            stops: stopObjects,
            bus_lat: lat,
            bus_lng: lng,
            bus_speed_kmh: speed || bus.speed || 30,
            bus_capacity: bus.capacity || 50,
            traffic_avoidance: isRush,
            weather: 'Sunny',
          }),
          signal: AbortSignal.timeout(3000), // 3s timeout, fallback if Python is down
        });
        if (optRes.ok) {
          const optData = await optRes.json();
          algoEtaMins = optData.eta_mins;
          // Use Python's exact per-stop ETAs (computed with road factor, edge traffic & dwell)
          if (optData.stop_etas && Object.keys(optData.stop_etas).length > 0) {
            for (const [sName, mins] of Object.entries(optData.stop_etas)) {
              stopETAs[sName] = Math.max(0, Math.round(mins));
            }
          }
        }
      } catch { /* Python service down — fall through to built-in */ }
    }

    // Fallback to improved haversine ETAs if Python is unavailable
    if (Object.keys(stopETAs).length === 0) {
      stopETAs = calcStopETAs(lat, lng, bus.stopSequence, speed || bus.speed || 30);
    }

    // Build confirmed arrivals set from DB stopArrivedAt map — MUST be before
    // getRemainingStops and nextStop so confirmed stops stay permanently passed.
    const confirmedArrivals = new Set(
      bus.stopArrivedAt ? [...bus.stopArrivedAt.keys()] : []
    );

    // Confirmed-arrived stops always have ETA = 0 regardless of what Python/haversine says
    for (const stop of confirmedArrivals) {
      stopETAs[stop] = 0;
    }

    // Compute remaining stops — confirmed arrivals are never re-added by GPS jitter
    const remainingStops = getRemainingStops(lat, lng, bus.stopSequence, 150, confirmedArrivals);

    // nextStop = first stop in remaining that hasn't been confirmed yet
    // Fall back to last stop in sequence if all have been confirmed
    const nextStop  = remainingStops[0] || bus.stopSequence[bus.stopSequence.length - 1] || '';
    const etaToNext = stopETAs[nextStop] || 0;

    const updates = {
      gpsLat:         lat,
      gpsLng:         lng,
      gpsUpdatedAt:   new Date(),
      canvasX:        canvas.x,
      canvasY:        canvas.y,
      speed:          speed ?? bus.speed,
      nextStop,
      etaToNextStop:  etaToNext,
      remainingStops,
      status:         bus.status === 'Standby' ? 'On Route' : bus.status,
    };
    if (fuel !== undefined) updates.fuel = fuel;

    // ── Trip lifecycle: record tripStartedAt on first push ────────────────────
    if (!bus.tripStartedAt && bus.status === 'Standby') {
      updates.tripStartedAt = new Date();
      updates.tripEndedAt   = null;
    }

    // ── Per-stop arrival timestamps (geofence 150m) ───────────────────────────
    // Only record geofence-based arrivals for stops NOT already in confirmedArrivals
    // (driver-confirmed stops take priority and must never be overwritten)
    const arrivedNow = bus.stopSequence.filter(
      s => stopETAs[s] === 0 && !confirmedArrivals.has(s)
    );
    const stopArrivedAtUpdates = {};
    for (const stop of arrivedNow) {
      stopArrivedAtUpdates[`stopArrivedAt.${stop}`] = new Date().toISOString();
    }
    if (Object.keys(stopArrivedAtUpdates).length) {
      Object.assign(updates, stopArrivedAtUpdates);
    }

    const updated = await Bus.findByIdAndUpdate(
      bus._id, { $set: updates }, { returnDocument: 'after' }
    );

    // Capture io before entering setImmediate (req not available inside)
    const io = req.app.get('io');

    setImmediate(async () => {
      try {
        const { default: fetch } = await import('node-fetch');
        const PYTHON  = process.env.PYTHON_SERVICE_URL || 'http://localhost:5001';
        const dayName = new Date().toLocaleDateString('en-US', { weekday: 'long' });
        const remainingStops = bus.stopSequence.filter(s => (stopETAs[s] || 0) > 0);

        for (const stop of remainingStops.slice(0, 5)) {
          fetch(`${PYTHON}/predict/boarding`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: 'XGBoost', stop, bus_lat: lat, bus_lng: lng,
              speed_kmh: speed || bus.speed || 30, occupancy: bus.occupied || 0,
              weather: 'Sunny', academic_period: 'Regular Semester', day_of_week: dayName,
            }),
          }).catch(() => {});
        }

        const arrivedStops = bus.stopSequence.filter(s => stopETAs[s] === 0);
        for (const stop of arrivedStops) {
          const waitingStudents = await Student.find({
            institutionId:    bus.institutionId,
            assignedBus:      bus.busNumber,
            pickupPoint:      stop,
            attendanceStatus: 'Waiting',
          });
          if (!waitingStudents.length) continue;
          const userDocs = await User.find({ email: { $in: waitingStudents.map(s => s.email) } }).select('_id email');
          const emailToUserId = {};
          userDocs.forEach(u => { emailToUserId[u.email] = u._id; });
          for (const student of waitingStudents) {
            if (student.notifPrefs?.busArrival === false) continue;
            const userId = emailToUserId[student.email];
            if (!userId) continue;
            createNotification({
              institutionId: bus.institutionId,
              recipientId: userId,
              message: `🚌 ${bus.busNumber} has arrived at ${stop}. Please board now!`,
              type: 'success', relatedBus: bus.busNumber, relatedStudent: student.studentId,
              io,
            }).catch(() => {});
          }
        }

        const approachingStops = bus.stopSequence.filter(s => stopETAs[s] === 3);
        for (const stop of approachingStops) {
          const waitingStudents = await Student.find({
            institutionId: bus.institutionId, assignedBus: bus.busNumber,
            pickupPoint: stop, attendanceStatus: 'Waiting',
          });
          if (!waitingStudents.length) continue;
          const userDocs = await User.find({ email: { $in: waitingStudents.map(s => s.email) } }).select('_id email');
          const emailToUserId = {};
          userDocs.forEach(u => { emailToUserId[u.email] = u._id; });
          for (const student of waitingStudents) {
            if (student.notifPrefs?.busArrival === false) continue;
            const userId = emailToUserId[student.email];
            if (!userId) continue;
            createNotification({
              institutionId: bus.institutionId, recipientId: userId,
              message: `⏰ ${bus.busNumber} is 3 minutes away from ${stop}. Be ready!`,
              type: 'warning', relatedBus: bus.busNumber, relatedStudent: student.studentId,
              io,
            }).catch(() => {});
          }
        }
      } catch (_) {}
    });

    // ── Safety Risk Engine ────────────────────────────────────────────────────
    // Runs synchronously before the socket broadcast so the overspeed event
    // is emitted in the same response cycle as the GPS update.
    // Speed limits (km/h): configurable via env, sane defaults for institution buses.
    const SPEED_WARN_KMH      = parseInt(process.env.SPEED_WARN_KMH      || '60');  // yellow alert
    const SPEED_CRITICAL_KMH  = parseInt(process.env.SPEED_CRITICAL_KMH  || '80');  // red alert
    const RISK_SUSPENSION_THR = parseInt(process.env.RISK_SUSPENSION_THR  || '75'); // auto-suspend threshold (0-100)
    const RISK_OVERSPEED_PTS  = 15;   // risk points per overspeed event
    const RISK_CRITICAL_PTS   = 30;   // risk points for critical overspeed
    const RISK_DECAY_PER_PUSH = 0.5;  // gentle decay each clean GPS push

    let riskPayload   = null; // populated when an event fires, sent in socket
    let suspPayload   = null; // populated on suspension

    if (speed != null && speed > SPEED_WARN_KMH && !updated.driverSuspended) {
      const RiskEvent = require('../models/RiskEvent');
      const isCritical   = speed > SPEED_CRITICAL_KMH;
      const eventPts     = isCritical ? RISK_CRITICAL_PTS : RISK_OVERSPEED_PTS;
      const newStreak    = (updated.overspeedStreak || 0) + 1;
      // Prolonged speed: same driver already overspeeding last push (streak ≥ 2)
      const isProlonged  = newStreak >= 2;
      const riskType     = isProlonged ? 'prolonged_speed' : 'overspeed';

      // Accumulate risk score — clamp 0-100
      const rawScore = Math.min(100, (updated.driverRiskScore || 0) + eventPts);
      const newScore = Math.round(rawScore * 10) / 10;

      const riskEvent = await RiskEvent.create({
        institutionId:   bus.institutionId,
        busId:           bus._id,
        busNumber:       bus.busNumber,
        driverId:        bus.driverId,
        driverName:      bus.driverName,
        type:            riskType,
        description:     `${isCritical ? '🔴 CRITICAL' : '🟡 WARNING'}: ${bus.busNumber} (${bus.driverName}) at ${speed} km/h — limit ${SPEED_WARN_KMH} km/h${isProlonged ? ' (prolonged)' : ''}`,
        speedKmh:        speed,
        limitKmh:        SPEED_WARN_KMH,
        excessKmh:       Math.round((speed - SPEED_WARN_KMH) * 10) / 10,
        lat,
        lng,
        riskScore:       eventPts,
        cumulativeScore: newScore,
      });

      // Persist updated risk score + streak on the bus doc
      const riskUpdates = {
        driverRiskScore: newScore,
        overspeedStreak: newStreak,
        lastOverspeedAt: new Date(),
      };

      // ── Auto-suspension ────────────────────────────────────────────────────
      let suspended = false;
      if (newScore >= RISK_SUSPENSION_THR) {
        riskUpdates.driverSuspended       = true;
        riskUpdates.driverSuspendedAt     = new Date();
        riskUpdates.driverSuspendedReason = `Auto-suspended: risk score ${newScore}/100 exceeded threshold ${RISK_SUSPENSION_THR}`;
        riskUpdates.status                = 'Standby'; // pull bus off route
        suspended = true;

        await RiskEvent.create({
          institutionId:   bus.institutionId,
          busId:           bus._id,
          busNumber:       bus.busNumber,
          driverId:        bus.driverId,
          driverName:      bus.driverName,
          type:            'suspension',
          description:     `🚫 Auto-suspended: ${bus.driverName} (${bus.busNumber}) — cumulative risk ${newScore}/100`,
          riskScore:       0,
          cumulativeScore: newScore,
        });

        // Notify admin
        await createNotification({
          institutionId: bus.institutionId,
          recipientRole: 'admin_roles',
          message:       `🚫 Driver ${bus.driverName} on bus ${bus.busNumber} has been AUTO-SUSPENDED (risk score ${newScore}/100). Bus pulled off route.`,
          type:          'danger',
          relatedBus:    bus.busNumber,
          io,
        });

        suspPayload = {
          busNumber:   bus.busNumber,
          driverName:  bus.driverName,
          riskScore:   newScore,
          threshold:   RISK_SUSPENSION_THR,
          suspendedAt: riskUpdates.driverSuspendedAt.toISOString(),
        };
      } else {
        // Just an overspeed warning — notify admin without suspending
        await createNotification({
          institutionId: bus.institutionId,
          recipientRole: 'admin_roles',
          message:       `${isCritical ? '🔴 CRITICAL SPEED' : '⚠️ Overspeed'}: ${bus.busNumber} (${bus.driverName}) reported ${speed} km/h. Risk score: ${newScore}/100.`,
          type:          isCritical ? 'danger' : 'warning',
          relatedBus:    bus.busNumber,
          io,
        });
      }

      await Bus.findByIdAndUpdate(bus._id, { $set: riskUpdates });

      riskPayload = {
        busNumber:       bus.busNumber,
        driverName:      bus.driverName,
        speedKmh:        speed,
        limitKmh:        SPEED_WARN_KMH,
        isCritical,
        isProlonged,
        riskScore:       newScore,
        riskEventId:     riskEvent._id,
        lat,
        lng,
        suspended,
        timestamp:       new Date().toISOString(),
      };
    } else if (speed != null && speed <= SPEED_WARN_KMH && updated.overspeedStreak > 0) {
      // Speed back in range — decay risk score and reset streak
      const decayed = Math.max(0, (updated.driverRiskScore || 0) - RISK_DECAY_PER_PUSH);
      await Bus.findByIdAndUpdate(bus._id, {
        $set: { overspeedStreak: 0, driverRiskScore: Math.round(decayed * 10) / 10 },
      });
    } else if (speed != null && speed <= SPEED_WARN_KMH) {
      // Normal push — gentle decay
      const decayed = Math.max(0, (updated.driverRiskScore || 0) - RISK_DECAY_PER_PUSH);
      if (decayed !== updated.driverRiskScore) {
        await Bus.findByIdAndUpdate(bus._id, {
          $set: { driverRiskScore: Math.round(decayed * 10) / 10 },
        });
      }
    }

    // ── Real-time broadcast via Socket.io ────────────────────────────────────
    // Push bus update to all connected clients in this institution room
    // so they don't need to poll — they receive the update instantly
    if (io && updated.institutionId) {
      io.to(`institution:${updated.institutionId}`).emit('bus:gps_update', {
        busNumber:        updated.busNumber,
        gpsLat:           updated.gpsLat,
        gpsLng:           updated.gpsLng,
        speed:            updated.speed,
        fuel:             updated.fuel,
        status:           updated.status,
        nextStop:         updated.nextStop,
        etaToNextStop:    updated.etaToNextStop,
        remainingStops:   updated.remainingStops,
        stopETAs,
        gpsUpdatedAt:     updated.gpsUpdatedAt,
        driverRiskScore:  updated.driverRiskScore,
        driverSuspended:  updated.driverSuspended,
      });

      // Emit buzzer event to driver's personal room + institution room
      if (riskPayload) {
        io.to(`user:${bus.driverId}`).emit('bus:overspeed_buzzer', riskPayload);
        io.to(`institution:${updated.institutionId}`).emit('bus:overspeed', riskPayload);
      }

      // Broadcast suspension event
      if (suspPayload) {
        io.to(`institution:${updated.institutionId}`).emit('bus:driver_suspended', suspPayload);
      }
    }

    res.json({
      bus:             updated,
      stopETAs,
      riskEvent:       riskPayload,
      suspended:       !!suspPayload,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/me/status ──────────────────────────────────────────────────
router.put('/me/status', protect, driverOnly, async (req, res) => {
  try {
    const bus = await Bus.findOne({ driverId: req.user._id });
    if (!bus) return res.status(404).json({ message: 'No bus assigned.' });

    const { status, delayMins } = req.body;
    const updates = {};
    if (status)    updates.status        = status;
    if (delayMins) updates.etaToNextStop = bus.etaToNextStop + delayMins;

    const updated = await Bus.findByIdAndUpdate(
      bus._id, { $set: updates }, { returnDocument: 'after' }
    );

    const io = req.app.get('io');

    if (delayMins) {
      const message = `⚠ ${bus.busNumber} is running +${delayMins} min late. New ETA adjusted.`;
      await createNotification({
        institutionId: bus.institutionId, recipientRole: 'admin_roles',
        message, type: 'warning', relatedBus: bus.busNumber, createdBy: req.user._id,
        io,
      });
      const assignedStudents = await Student.find({
        institutionId: bus.institutionId, assignedBus: bus.busNumber,
      });
      const userDocs = await User.find({ email: { $in: assignedStudents.map(s => s.email) } }).select('_id email');
      const emailToUserId = {};
      userDocs.forEach(u => { emailToUserId[u.email] = u._id; });
      await Promise.all(assignedStudents.map(student => {
        if (student.notifPrefs?.delays === false) return Promise.resolve();
        const userId = emailToUserId[student.email];
        if (!userId) return Promise.resolve();
        return createNotification({
          institutionId: bus.institutionId, recipientId: userId,
          message, type: 'warning', relatedBus: bus.busNumber,
          relatedStudent: student.studentId, createdBy: req.user._id,
          io,
        });
      }));
    }

    // ── Real-time broadcast: status/delay change ──────────────────────────
    if (io && updated.institutionId) {
      io.to(`institution:${updated.institutionId}`).emit('bus:status_update', {
        busNumber:     updated.busNumber,
        status:        updated.status,
        etaToNextStop: updated.etaToNextStop,
      });
    }

    res.json(updated);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/me/arrive ──────────────────────────────────────────────────
// Driver explicitly marks a stop as reached.
// Body: { stopName: string }
router.put('/me/arrive', protect, driverOnly, async (req, res) => {
  try {
    const bus = await Bus.findOne({ driverId: req.user._id });
    if (!bus) return res.status(404).json({ message: 'No bus assigned.' });

    const { stopName } = req.body;
    if (!stopName) return res.status(400).json({ message: 'stopName is required.' });
    if (!bus.stopSequence.includes(stopName))
      return res.status(400).json({ message: `Stop "${stopName}" is not on this bus's route.` });

    const now = new Date().toISOString();
    const updated = await Bus.findByIdAndUpdate(
      bus._id,
      {
        $set: {
          nextStop: bus.stopSequence[bus.stopSequence.indexOf(stopName) + 1] || '',
          [`stopArrivedAt.${stopName}`]: now,
        },
      },
      { returnDocument: 'after' }
    );

    const io = req.app.get('io');

    // Notify waiting students at this stop
    const waitingStudents = await Student.find({
      institutionId:    bus.institutionId,
      assignedBus:      bus.busNumber,
      pickupPoint:      stopName,
      attendanceStatus: 'Waiting',
    });

    const userDocs = await User.find({
      email: { $in: waitingStudents.map(s => s.email) },
    }).select('_id email');
    const emailToUserId = {};
    userDocs.forEach(u => { emailToUserId[u.email] = u._id; });

    await Promise.all(waitingStudents.map(student => {
      if (student.notifPrefs?.busArrival === false) return Promise.resolve();
      const userId = emailToUserId[student.email];
      if (!userId) return Promise.resolve();
      return createNotification({
        institutionId:  bus.institutionId,
        recipientId:    userId,
        message:        `🚌 ${bus.busNumber} has arrived at ${stopName}. Please board now!`,
        type:           'success',
        relatedBus:     bus.busNumber,
        relatedStudent: student.studentId,
        io,
      });
    }));

    if (io && bus.institutionId) {
      io.to(`institution:${bus.institutionId}`).emit('bus:stop_arrived', {
        busNumber: bus.busNumber,
        stopName,
        arrivedAt: now,
        nextStop:  updated.nextStop,
      });
    }

    res.json({ message: `Arrived at ${stopName} recorded.`, bus: updated });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/me/trip/end ────────────────────────────────────────────────
// Driver marks the trip complete (bus reached campus).
router.put('/me/trip/end', protect, driverOnly, async (req, res) => {
  try {
    const bus = await Bus.findOne({ driverId: req.user._id });
    if (!bus) return res.status(404).json({ message: 'No bus assigned.' });

    const now = new Date();
    const updated = await Bus.findByIdAndUpdate(
      bus._id,
      {
        $set: {
          status:         'Standby',
          speed:          0,
          tripEndedAt:    now,
          nextStop:       '',
          etaToNextStop:  0,
          remainingStops: [],
          stopArrivedAt:  {},   // clear per-stop arrivals so next trip starts fresh
        },
      },
      { returnDocument: 'after' }
    );

    const io = req.app.get('io');
    if (io && bus.institutionId) {
      io.to(`institution:${bus.institutionId}`).emit('bus:trip_ended', {
        busNumber:   bus.busNumber,
        tripEndedAt: now.toISOString(),
      });
    }

    res.json({ message: 'Trip ended. Bus set to Standby.', bus: updated });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/me/checklist ───────────────────────────────────────────────
router.put('/me/checklist', protect, driverOnly, async (req, res) => {
  try {
    const bus = await Bus.findOne({ driverId: req.user._id });
    if (!bus) return res.status(404).json({ message: 'No bus assigned.' });
    const { taskIndex, done } = req.body;
    if (taskIndex === undefined) return res.status(400).json({ message: 'taskIndex required.' });
    const checklist = [...bus.driverChecklist];
    if (!checklist[taskIndex]) return res.status(400).json({ message: 'Invalid task index.' });
    checklist[taskIndex] = { ...checklist[taskIndex].toObject(), done: !!done };
    const updated = await Bus.findByIdAndUpdate(
      bus._id, { $set: { driverChecklist: checklist } }, { returnDocument: 'after' }
    );
    res.json(updated);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/buses — list buses scoped to institution ────────────────────────
// Drivers only see their own bus; all other roles see institution buses
router.get('/', protect, tenantScope, async (req, res) => {
  try {
    let filter = req.institutionFilter;
    // Driver: only return their own bus
    if (req.user.role === 'driver') {
      filter = { ...filter, driverId: req.user._id };
    }
    const buses = await Bus.find(filter).sort({ busNumber: 1 });
    res.json(buses);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/buses/:busNumber/etas ────────────────────────────────────────────
router.get('/:busNumber/etas', protect, tenantScope, async (req, res) => {
  try {
    const bus = await Bus.findOne({
      busNumber: req.params.busNumber.toUpperCase(),
      ...req.institutionFilter,
    });
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    const stopETAs = calcStopETAs(bus.gpsLat, bus.gpsLng, bus.stopSequence, bus.speed || 30);
    res.json({ busNumber: bus.busNumber, stopETAs, gpsUpdatedAt: bus.gpsUpdatedAt });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/:busNumber/assign ─────────────────────────────────────────
router.put('/:busNumber/assign', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const { driverId } = req.body;
    if (!driverId) return res.status(400).json({ message: 'driverId is required.' });

    const bus = await Bus.findOne({ busNumber: req.params.busNumber.toUpperCase(), ...req.institutionFilter });
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    if (bus.driverId && bus.driverId.toString() !== driverId)
      return res.status(409).json({ message: 'Bus already has a driver. Unassign first.' });

    const driver = await User.findById(driverId);
    if (!driver || driver.role !== 'driver')
      return res.status(404).json({ message: 'Driver not found.' });

    await Bus.updateMany({ driverId, institutionId: bus.institutionId }, { $set: { driverId: null, driverName: '' } });
    const updated = await Bus.findByIdAndUpdate(
      bus._id,
      { $set: { driverId: driver._id, driverName: driver.name, status: 'Standby' } },
      { returnDocument: 'after' }
    );
    driver.busId         = bus._id;
    driver.institutionId = bus.institutionId;
    await driver.save();

    res.json({ message: `${driver.name} assigned to ${bus.busNumber}.`, bus: updated });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/:busNumber/unassign ───────────────────────────────────────
router.put('/:busNumber/unassign', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const bus = await Bus.findOne({ busNumber: req.params.busNumber.toUpperCase(), ...req.institutionFilter });
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    if (bus.driverId) {
      await User.findByIdAndUpdate(bus.driverId, { $set: { busId: null } });
    }
    const updated = await Bus.findByIdAndUpdate(
      bus._id,
      { $set: { driverId: null, driverName: '', status: 'Standby', gpsLat: null, gpsLng: null, speed: 0 } },
      { returnDocument: 'after' }
    );
    res.json({ message: `Driver removed from ${bus.busNumber}.`, bus: updated });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/:busNumber/starting-point ─────────────────────────────────
router.put('/:busNumber/starting-point', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const { startingPoint, lat, lng } = req.body;
    if (!startingPoint) return res.status(400).json({ message: 'startingPoint is required.' });

    // Use provided lat/lng, or fall back to known STOP_COORDS
    const coord   = (lat && lng) ? { lat, lng } : STOP_COORDS[startingPoint];
    const updates = { startingPoint };
    if (coord) { updates.startingLat = coord.lat; updates.startingLng = coord.lng; }

    const bus = await Bus.findOneAndUpdate(
      { busNumber: req.params.busNumber.toUpperCase(), ...req.institutionFilter },
      { $set: updates },
      { returnDocument: 'after' }
    );
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    res.json({ message: `Starting point set to "${startingPoint}".`, bus });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/buses — admin creates a bus ────────────────────────────────────
router.post('/', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const { busNumber, route, capacity, stopSequence, startingPoint } = req.body;
    if (!busNumber) return res.status(400).json({ message: 'busNumber is required.' });

    // institutionId comes from token via tenantScope (never from body)
    const institutionId = req.user.institutionId;
    if (!institutionId && req.user.role !== 'super_admin') {
      return res.status(400).json({ message: 'institutionId required — pass it in the request body for super_admin.' });
    }
    const instId = institutionId || req.body.institutionId;

    const exists = await Bus.findOne({ busNumber: busNumber.toUpperCase(), institutionId: instId });
    if (exists) return res.status(409).json({ message: 'Bus number already exists for this institution.' });

    const firstStop  = startingPoint || stopSequence?.[0] || '';
    const startCoord = (req.body.startingLat && req.body.startingLng)
      ? { lat: req.body.startingLat, lng: req.body.startingLng }
      : STOP_COORDS[firstStop];

    const checklist = [
      { task: 'Pre-trip safety inspection', done: false },
      { task: 'Fuel level confirmed (>30%)', done: false },
      { task: 'GPS transmitter activated',   done: false },
      ...(stopSequence || []).map((s, i) => ({ task: `Stop ${i + 1} — ${s}`, done: false })),
      { task: 'Destination — Main Campus',   done: false },
    ];

    const bus = await Bus.create({
      institutionId:   instId,
      busNumber:       busNumber.toUpperCase(),
      route:           route        || '',
      capacity:        capacity     || 40,
      stopSequence:    stopSequence || [],
      startingPoint:   firstStop,
      startingLat:     startCoord?.lat || null,
      startingLng:     startCoord?.lng || null,
      driverChecklist: checklist,
    });
    res.status(201).json(bus);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/:busNumber — admin updates a bus ──────────────────────────
router.put('/:busNumber', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const allowed = ['route', 'capacity', 'status', 'stopSequence', 'startingPoint',
                     'startingLat', 'startingLng', 'fuel', 'driverChecklist'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    const bus = await Bus.findOneAndUpdate(
      { busNumber: req.params.busNumber.toUpperCase(), ...req.institutionFilter },
      { $set: updates },
      { returnDocument: 'after' }
    );
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    res.json(bus);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── DELETE /api/buses/:busNumber ─────────────────────────────────────────────
router.delete('/:busNumber', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const bus = await Bus.findOneAndDelete({
      busNumber: req.params.busNumber.toUpperCase(),
      ...req.institutionFilter,
    });
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    res.json({ message: `Bus ${req.params.busNumber} removed.` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/buses/:busNumber/optimize ──────────────────────────────────────
// Optimizes this bus's stop sequence using student count (demand), traffic,
// and road distance via the Python multi-objective optimizer (with JS fallback).
router.post('/:busNumber/optimize', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const bus = await Bus.findOne({
      busNumber: req.params.busNumber.toUpperCase(),
      ...req.institutionFilter,
    });
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    if (!bus.stopSequence?.length) return res.status(400).json({ message: 'Bus has no stops to optimize.' });

    const { algorithm = 'NN2opt', traffic_avoidance = true, weather = 'Sunny', weights } = req.body || {};

    // Load DB stop coords + active student counts (demand) for this bus
    const BoardingStop = require('../models/BoardingStop');
    const [dbStops, demandCounts] = await Promise.all([
      BoardingStop.find({ institutionId: bus.institutionId, isActive: true }).lean().catch(() => []),
      Student.aggregate([
        {
          $match: {
            institutionId: bus.institutionId,
            assignedBus: bus.busNumber,
            pickupPoint: { $in: bus.stopSequence },
            attendanceStatus: { $ne: 'Absent' },
          },
        },
        { $group: { _id: '$pickupPoint', count: { $sum: 1 } } },
      ]).catch(() => []),
    ]);

    const coordMap = {};
    dbStops.forEach(s => { if (s.lat != null && s.lng != null) coordMap[s.name] = { lat: s.lat, lng: s.lng }; });
    const demandMap = {};
    demandCounts.forEach(d => { demandMap[d._id] = d.count; });

    const stopObjects = bus.stopSequence
      .map(name => {
        const coord = coordMap[name] || STOP_COORDS[name];
        if (!coord) return null;
        return { name, lat: coord.lat, lng: coord.lng, demand: demandMap[name] || 0 };
      })
      .filter(Boolean);

    let ordered, totalKm, extra = {};
    const PYTHON = process.env.PYTHON_SERVICE_URL || 'http://localhost:5001';

    if (stopObjects.length >= 2) {
      try {
        const { default: fetch } = await import('node-fetch');
        const pyRes = await fetch(`${PYTHON}/optimize/route`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            algorithm,
            stops: stopObjects,
            start_name: bus.startingPoint || bus.stopSequence[0],
            bus_speed_kmh: bus.speed > 0 ? bus.speed : 30,
            bus_capacity: bus.capacity || 50,
            traffic_avoidance,
            weather,
            ...(weights ? { weights } : {}),
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (pyRes.ok) {
          const opt = await pyRes.json();
          ordered = opt.path;
          totalKm = opt.total_km;
          extra = {
            algorithm: opt.algorithm,
            etaMins: opt.eta_mins,
            totalDemand: opt.total_demand,
            avgStudentWaitMins: opt.avg_student_wait_mins,
            savedKm: opt.saved_km,
            savedMins: opt.saved_mins,
            trafficDelayMins: opt.traffic_delay_mins,
            overloaded: opt.overloaded,
            source: 'python-multi-objective',
          };
        }
      } catch { /* fallback to JS NN+2opt */ }
    }

    if (!ordered) {
      const fb = nearestNeighbor2opt(
        bus.stopSequence,
        bus.startingPoint || bus.stopSequence[0],
      );
      ordered = fb.ordered;
      totalKm = fb.totalKm;
      extra = { source: 'js-fallback' };
    }

    const beforeSeq = [...bus.stopSequence];
    const now = new Date();
    const checklist = [
      { task: 'Pre-trip safety inspection completed', done: false },
      { task: 'Fuel level confirmed (>30%)', done: false },
      { task: 'GPS transmitter activated', done: false },
      ...ordered.slice(0, -1).map((s, i) => ({ task: `Stop ${i + 1} — ${s}`, done: false })),
      { task: `Destination — ${ordered[ordered.length - 1]}`, done: false },
    ];
    const setFields = {
      stopSequence:         ordered,
      startingPoint:        ordered[0] || bus.startingPoint,
      totalRouteDistanceKm: totalKm,
      lastOptimizedAt:      now,
      driverChecklist:      checklist,
    };
    if (bus.status === 'Standby') {
      setFields.remainingStops = ordered;
      setFields.nextStop       = ordered[0] || bus.nextStop;
    }
    await Bus.findByIdAndUpdate(bus._id, { $set: setFields });

    const io = req.app.get('io');
    if (io && bus.institutionId) {
      io.to(`institution:${bus.institutionId}`).emit('bus:route_optimized', {
        busNumbers:      [bus.busNumber],
        route:           bus.route || '',
        stopSequence:    ordered,
        startingPoint:   ordered[0] || '',
        totalKm,
        etaMins:         extra.etaMins ?? null,
        totalDemand:     extra.totalDemand ?? 0,
        savedKm:         extra.savedKm ?? 0,
        savedMins:       extra.savedMins ?? 0,
        algorithm:       extra.algorithm || 'NN+2opt',
        lastOptimizedAt: now.toISOString(),
      });
    }

    res.json({
      busNumber:   bus.busNumber,
      before:      beforeSeq,
      after:       ordered,
      totalKm,
      fleetUpdated: true,
      ...extra,
      savedAt:     now,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/:busNumber/reinstate ──────────────────────────────────────
// Admin reinstates a suspended driver — clears suspension flag and resets risk score.
// Body: { note?: string }
router.put('/:busNumber/reinstate', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const bus = await Bus.findOne({
      busNumber: req.params.busNumber.toUpperCase(),
      ...req.institutionFilter,
    });
    if (!bus) return res.status(404).json({ message: 'Bus not found.' });
    if (!bus.driverSuspended)
      return res.status(400).json({ message: 'Driver is not currently suspended.' });

    const note = req.body.note || 'Reinstated by admin.';

    const updated = await Bus.findByIdAndUpdate(
      bus._id,
      {
        $set: {
          driverSuspended:        false,
          driverSuspendedAt:      null,
          driverSuspendedReason:  '',
          driverRiskScore:        0,     // full reset on manual reinstatement
          overspeedStreak:        0,
          lastOverspeedAt:        null,
          status:                 'Standby',
        },
      },
      { returnDocument: 'after' }
    );

    const RiskEvent = require('../models/RiskEvent');
    await RiskEvent.create({
      institutionId:  bus.institutionId,
      busId:          bus._id,
      busNumber:      bus.busNumber,
      driverId:       bus.driverId,
      driverName:     bus.driverName,
      type:           'reinstatement',
      description:    `✅ ${bus.driverName} reinstated on bus ${bus.busNumber} by admin. Score reset to 0.`,
      riskScore:      0,
      cumulativeScore: 0,
      actionBy:       req.user._id,
      actionNote:     note,
    });

    const io = req.app.get('io');
    if (io && bus.institutionId) {
      io.to(`institution:${bus.institutionId}`).emit('bus:driver_reinstated', {
        busNumber:  bus.busNumber,
        driverName: bus.driverName,
        reinstatedBy: req.user.name,
        note,
      });
      // Tell the driver their account is active again
      if (bus.driverId) {
        io.to(`user:${bus.driverId}`).emit('bus:driver_reinstated', {
          busNumber: bus.busNumber,
          note,
        });
      }
    }

    const { createNotification } = require('./notifications');
    await createNotification({
      institutionId: bus.institutionId,
      recipientRole: 'admin_roles',
      message:       `✅ Driver ${bus.driverName} (${bus.busNumber}) has been reinstated. Risk score reset to 0.`,
      type:          'success',
      relatedBus:    bus.busNumber,
      io,
    });

    res.json({ message: `${bus.driverName} reinstated. Risk score reset.`, bus: updated });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/buses/risk/events ────────────────────────────────────────────────
// Admin: paginated risk event log for all buses in the institution.
// Query: ?busNumber=&type=overspeed&days=7&limit=50&skip=0&unacknowledged=true
router.get('/risk/events', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const RiskEvent = require('../models/RiskEvent');
    const {
      busNumber,
      type,
      days    = 7,
      limit:  lim  = 50,
      skip:   sk   = 0,
      unacknowledged,
    } = req.query;

    const since = new Date(Date.now() - parseInt(days) * 24 * 60 * 60 * 1000);
    const filter = {
      institutionId: req.user.institutionId,
      createdAt: { $gte: since },
    };
    if (busNumber) filter.busNumber    = busNumber.toUpperCase();
    if (type)      filter.type         = type;
    if (unacknowledged === 'true') filter.acknowledged = false;

    const limit = Math.min(parseInt(lim) || 50, 200);
    const skip  = parseInt(sk) || 0;

    const [events, total, unackCount] = await Promise.all([
      RiskEvent.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      RiskEvent.countDocuments(filter),
      RiskEvent.countDocuments({ ...filter, acknowledged: false }),
    ]);

    // Per-driver risk summary (current scores from Bus collection)
    const suspendedBuses = await Bus.find({
      institutionId:   req.user.institutionId,
      driverSuspended: true,
    }).select('busNumber driverName driverRiskScore driverSuspendedAt driverSuspendedReason');

    res.json({ events, total, unackCount, skip, limit, suspendedBuses });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/buses/risk/summary ───────────────────────────────────────────────
// Admin: per-bus risk score summary — used by the dashboard fleet health widget.
router.get('/risk/summary', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const buses = await Bus.find({ institutionId: req.user.institutionId })
      .select('busNumber driverName driverRiskScore driverSuspended overspeedStreak status');

    const summary = buses.map(b => ({
      busNumber:      b.busNumber,
      driverName:     b.driverName || 'Unassigned',
      riskScore:      b.driverRiskScore || 0,
      suspended:      b.driverSuspended || false,
      streak:         b.overspeedStreak || 0,
      status:         b.status,
      riskLevel:      b.driverRiskScore >= 75 ? 'critical'
                    : b.driverRiskScore >= 50 ? 'high'
                    : b.driverRiskScore >= 25 ? 'medium'
                    : 'low',
    }));

    res.json({ summary });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/risk/events/:id/acknowledge ────────────────────────────────
// Admin marks a risk event as reviewed so it leaves the "unread" queue.
router.put('/risk/events/:id/acknowledge', protect, adminOnly, async (req, res) => {
  try {
    const RiskEvent = require('../models/RiskEvent');
    const event = await RiskEvent.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          acknowledged:   true,
          acknowledgedAt: new Date(),
          acknowledgedBy: req.user._id,
        },
      },
      { returnDocument: 'after' }
    );
    if (!event) return res.status(404).json({ message: 'Risk event not found.' });
    res.json({ event });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ── PUT /api/buses/risk/events/acknowledge-all ────────────────────────────────
// Bulk-acknowledge all unread risk events for the institution.
router.put('/risk/events/acknowledge-all', protect, adminOnly, async (req, res) => {
  try {
    const RiskEvent = require('../models/RiskEvent');
    const result = await RiskEvent.updateMany(
      { institutionId: req.user.institutionId, acknowledged: false },
      {
        $set: {
          acknowledged:   true,
          acknowledgedAt: new Date(),
          acknowledgedBy: req.user._id,
        },
      }
    );
    res.json({ message: `${result.modifiedCount} events acknowledged.` });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = { router };
