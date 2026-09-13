/**
 * ai.js — Node.js proxy to the Python AI microservice (port 5001)
 * All requests are JWT-authenticated before forwarding to Python.
 * GPS data (lat/lng/speed) is auto-merged from the live Bus document.
 */
const express = require('express');
const Bus     = require('../models/Bus');
const { protect } = require('../middleware/auth');

const router = express.Router();
const PYTHON = process.env.PYTHON_SERVICE_URL || 'http://localhost:5001';

// Helper — forward to Python with JSON body
const callPython = async (path, body = null, method = 'POST') => {
  const { default: fetch } = await import('node-fetch');
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body && method !== 'GET') opts.body = JSON.stringify(body);
  const res  = await fetch(`${PYTHON}${path}`, opts);
  const data = await res.json();
  return { status: res.status, data };
};

// Helper — get live GPS from the requesting user's bus (driver)
// or from a specific bus number passed in the request body
const resolveGPS = async (req) => {
  try {
    let bus = null;

    if (req.user.role === 'driver') {
      bus = await Bus.findOne({ driverId: req.user._id }).select('gpsLat gpsLng speed occupied');
    } else if (req.body?.busNumber) {
      const filter = { busNumber: req.body.busNumber.toUpperCase() };
      if (req.user.institutionId) filter.institutionId = req.user.institutionId;
      bus = await Bus.findOne(filter).select('gpsLat gpsLng speed occupied');
    }

    if (bus?.gpsLat && bus?.gpsLng) {
      return { bus_lat: bus.gpsLat, bus_lng: bus.gpsLng, speed_kmh: bus.speed || 30, occupancy: bus.occupied || 0 };
    }
  } catch (_) {}
  return {};
};

// ── POST /api/ai/predict/boarding ─────────────────────────────────────────────
// Merges live bus GPS automatically before calling Python.
// Also injects server-side hour_of_day so the caller doesn't need to pass it.
router.post('/predict/boarding', protect, async (req, res) => {
  try {
    const liveGPS = await resolveGPS(req);
    const now = new Date();

    // Merge order: live GPS < server time < caller body (caller always wins)
    const body = {
      hour_of_day: now.getHours(),           // server-side hour; caller can override
      ...liveGPS,                            // bus_lat, bus_lng, speed_kmh, occupancy
      ...req.body,                           // caller overrides everything
    };

    const { status, data } = await callPython('/predict/boarding', body);
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── POST /api/ai/predict/all-stops ────────────────────────────────────────────
// Predict boarding time for ALL remaining stops on a bus's route in one call.
// Uses the Python /predict/batch endpoint so all stops are handled in a single
// HTTP round-trip instead of N sequential calls.
// Returns { busNumber, model, gps_used, predictions: [{ stop, predicted_mins,
//           eta_time, ci_low_mins, ci_high_mins, distance_km, gps_used }] }
router.post('/predict/all-stops', protect, async (req, res) => {
  try {
    const liveGPS = await resolveGPS(req);
    const {
      model = 'XGBoost',
      busNumber,
      weather = 'Sunny',
      academic_period = 'Regular Semester',
      historical_adjustments = {},   // { stopName: adjustmentMins }
    } = req.body;

    // Resolve the bus document (driver gets their own bus automatically)
    const busDoc = busNumber
      ? await Bus.findOne({ busNumber: busNumber.toUpperCase() })
      : req.user.role === 'driver'
        ? await Bus.findOne({ driverId: req.user._id })
        : null;

    if (!busDoc) return res.status(404).json({ error: 'Bus not found.' });

    const now     = new Date();
    const dayName = now.toLocaleDateString('en-US', { weekday: 'long' });
    const hourOfDay = now.getHours();

    // Build the batch request body — common fields shared across all stops
    const common = {
      ...liveGPS,                           // bus_lat, bus_lng, speed_kmh, occupancy
      weather,
      academic_period,
      day_of_week: dayName,
      hour_of_day: hourOfDay,
    };

    // Per-stop fields (stop name + its historical bias correction)
    const stopItems = busDoc.stopSequence.map(stop => ({
      stop,
      historical_adj: historical_adjustments[stop] || 0,
    }));

    // Single call to Python batch endpoint
    const { status, data } = await callPython('/predict/batch', {
      model,
      common,
      stops: stopItems,
    });

    if (status !== 200 || data.error) {
      // Graceful degradation: fall back to parallel individual calls
      const fallbackResults = await Promise.allSettled(
        busDoc.stopSequence.map(stop =>
          callPython('/predict/boarding', {
            ...common,
            stop,
            model,
            historical_adj: historical_adjustments[stop] || 0,
          })
        )
      );

      const predictions = busDoc.stopSequence.map((stop, i) => {
        const result = fallbackResults[i];
        if (result.status === 'fulfilled' && !result.value.data.error) {
          const d = result.value.data;
          return {
            stop,
            predicted_mins: d.predicted_mins,
            eta_time:       d.eta_time,
            ci_low_mins:    d.ci_low_mins,
            ci_high_mins:   d.ci_high_mins,
            distance_km:    d.distance_km,
            gps_used:       d.gps_used,
          };
        }
        return { stop, predicted_mins: null, eta_time: '--:--', error: true };
      });

      return res.json({
        busNumber: busDoc.busNumber, model,
        gps_used: !!liveGPS.bus_lat, predictions,
        source: 'fallback_parallel',
      });
    }

    res.json({
      busNumber:  busDoc.busNumber,
      model,
      gps_used:   !!liveGPS.bus_lat,
      predictions: data.predictions,
      source:      'batch',
    });
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── POST /api/ai/optimize/route ───────────────────────────────────────────────
// Merges live bus GPS to find nearest stop as actual start
router.post('/optimize/route', protect, async (req, res) => {
  try {
    const liveGPS = await resolveGPS(req);

    const body = {
      ...req.body,
      ...liveGPS,   // GPS overrides static start if available
    };

    const { status, data } = await callPython('/optimize/route', body);
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── GET /api/ai/models/stats ──────────────────────────────────────────────────
router.get('/models/stats', protect, async (req, res) => {
  try {
    const { status, data } = await callPython('/models/stats', null, 'GET');
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── POST /api/ai/models/retrain ───────────────────────────────────────────────
router.post('/models/retrain', protect, async (req, res) => {
  const allowed = ['admin', 'institution_admin', 'super_admin'];
  if (!allowed.includes(req.user.role))
    return res.status(403).json({ message: 'Admin access required.' });
  try {
    const { status, data } = await callPython('/models/retrain', {});
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── GET /api/ai/health ────────────────────────────────────────────────────────
router.get('/health', async (_req, res) => {
  try {
    const { status, data } = await callPython('/health', null, 'GET');
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

module.exports = router;
