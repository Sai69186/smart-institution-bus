/**
 * ai.js — Hybrid AI Route Layer for Campus Transit:
 * 1. Traditional ML Proxies (Python Microservice on port 5001):
 *    - Boarding time predictions (XGBoost, GradientBoost, Random Forest, LSTM)
 *    - Graph & heuristic route optimization (2-opt, Dijkstra, Genetic, A*)
 *
 * 2. LLM Decision & Reasoning Services:
 *    - POST /api/ai/assistant            — Natural language transit Q&A
 *    - POST /api/ai/recommend-boarding   — Smart boarding decision with validation & fallback
 *    - POST /api/ai/analyze-risk         — Natural language risk explanation & scoring
 *    - POST /api/ai/explain-route        — Route sequence rationale & efficiency narration
 *    - GET  /api/ai/logs                 — Evaluation log audit metrics
 */

const express = require('express');
const Bus     = require('../models/Bus');
const Student = require('../models/Student');
const Attendance = require('../models/Attendance');
const LLMDecisionLog = require('../models/LLMDecisionLog');
const { protect, adminOnly } = require('../middleware/auth');
const llmService = require('../services/llm/llmService');
const {
  parseJsonSafe,
  validateBoardingRecommendation,
  validateRiskAnalysis,
  validateRouteExplanation,
} = require('../utils/llmResponseParser');
const { buildBoardingContext, buildBoardingPrompt } = require('../services/transit/boardingContext');
const { buildRiskContext, buildRiskPrompt }         = require('../services/transit/riskContext');
const { buildRouteContext, buildRoutePrompt }       = require('../services/transit/routeContext');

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

// Helper — enrich stops with real MongoDB student counts (demand), live bus capacity,
// and active congestion zones from slow-moving buses (<15 km/h).
const enrichOptimizationPayload = async (req, rawStops = []) => {
  const instFilter = req.user.institutionId ? { institutionId: req.user.institutionId } : {};
  const stopNames  = rawStops.map(s => s?.name).filter(Boolean);

  // 1. Count registered & active students at each stop (scoped to busNumber if provided)
  const studentMatch = { ...instFilter, pickupPoint: { $in: stopNames } };
  if (req.body?.busNumber) {
    studentMatch.assignedBus = req.body.busNumber.toUpperCase();
  }
  const [counts, busDoc, slowBuses] = await Promise.all([
    stopNames.length
      ? Student.aggregate([
          { $match: studentMatch },
          { $group: {
              _id: '$pickupPoint',
              total: { $sum: 1 },
              absent: { $sum: { $cond: [{ $eq: ['$attendanceStatus', 'Absent'] }, 1, 0] } },
          }},
        ]).catch(() => [])
      : Promise.resolve([]),
    req.body?.busNumber
      ? Bus.findOne({ busNumber: req.body.busNumber.toUpperCase(), ...instFilter })
          .select('capacity occupied speed gpsLat gpsLng')
          .catch(() => null)
      : Promise.resolve(null),
    Bus.find({
      ...instFilter,
      status: { $in: ['On Route', 'Delayed'] },
      gpsLat: { $ne: null },
      gpsLng: { $ne: null },
      speed:  { $gt: 0, $lt: 15 },
    }).select('busNumber gpsLat gpsLng speed nextStop').limit(15).catch(() => []),
  ]);

  const demandMap = {};
  for (const c of counts) {
    demandMap[c._id] = Math.max(0, (c.total || 0) - (c.absent || 0));
  }

  const enrichedStops = rawStops.map(s => {
    const provided = s.demand;
    const dbDemand = demandMap[s.name];
    return {
      ...s,
      demand: provided !== undefined && provided !== null
        ? Number(provided)
        : (dbDemand ?? 0),
    };
  });

  // Dynamic traffic zones from live slow-moving buses (merged with caller zones if any)
  let trafficZones = Array.isArray(req.body?.traffic_zones) ? [...req.body.traffic_zones] : null;
  if (slowBuses.length > 0) {
    const liveZones = slowBuses.map(b => ({
      name: `Live Slowdown (${b.busNumber}${b.nextStop ? ' near ' + b.nextStop : ''})`,
      lat: b.gpsLat,
      lng: b.gpsLng,
      radius_km: 2.0,
      multiplier: b.speed < 8 ? 1.50 : 1.30,
    }));
    trafficZones = trafficZones ? [...trafficZones, ...liveZones] : liveZones;
  }

  return {
    stops: enrichedStops,
    bus_capacity: req.body?.bus_capacity ?? busDoc?.capacity ?? undefined,
    traffic_zones: trafficZones,
  };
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
      const out = { bus_lat: bus.gpsLat, bus_lng: bus.gpsLng, occupancy: bus.occupied || 0 };
      if (bus.speed && bus.speed > 0) out.speed_kmh = bus.speed;
      return out;
    }
  } catch (_) {}
  return {};
};

// ==============================================================================
// ── 1. TRADITIONAL ML ENDPOINTS (Python Microservice) ─────────────────────────
// ==============================================================================

// ── POST /api/ai/predict/boarding ─────────────────────────────────────────────
router.post('/predict/boarding', protect, async (req, res) => {
  try {
    const liveGPS = await resolveGPS(req);
    const now = new Date();

    const body = {
      hour_of_day: now.getHours(),
      ...liveGPS,
      ...req.body,
    };

    const { status, data } = await callPython('/predict/boarding', body);
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── POST /api/ai/predict/all-stops ────────────────────────────────────────────
router.post('/predict/all-stops', protect, async (req, res) => {
  try {
    const liveGPS = await resolveGPS(req);
    const {
      model = 'XGBoost',
      busNumber,
      weather = 'Sunny',
      academic_period = 'Regular Semester',
      historical_adjustments = {},
    } = req.body;

    const busDoc = busNumber
      ? await Bus.findOne({ busNumber: busNumber.toUpperCase() })
      : req.user.role === 'driver'
        ? await Bus.findOne({ driverId: req.user._id })
        : null;

    if (!busDoc) return res.status(404).json({ error: 'Bus not found.' });

    const now       = new Date();
    const dayName   = now.toLocaleDateString('en-US', { weekday: 'long' });
    const hourOfDay = now.getHours();

    const common = {
      ...liveGPS,
      weather,
      academic_period,
      day_of_week: dayName,
      hour_of_day: hourOfDay,
    };

    const stopItems = (busDoc.stopSequence || []).map(stop => ({
      stop,
      historical_adj: historical_adjustments[stop] || 0,
    }));

    const { status, data } = await callPython('/predict/batch', {
      model,
      common,
      stops: stopItems,
    });

    if (status !== 200 || data.error) {
      const fallbackResults = await Promise.allSettled(
        (busDoc.stopSequence || []).map(stop =>
          callPython('/predict/boarding', {
            ...common,
            stop,
            model,
            historical_adj: historical_adjustments[stop] || 0,
          })
        )
      );

      const predictions = (busDoc.stopSequence || []).map((stop, i) => {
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
      busNumber:   busDoc.busNumber,
      model,
      gps_used:    !!liveGPS.bus_lat,
      predictions: data.predictions,
      source:      'batch',
    });
  } catch (err) {
    res.status(503).json({ error: 'AI service unavailable.', detail: err.message });
  }
});

// ── POST /api/ai/predict/demand ───────────────────────────────────────────────
// Predict expected student boarding counts per stop using real DB counts,
// historical weekday Attendance rates, weather, and academic period.
router.post('/predict/demand', protect, async (req, res) => {
  try {
    const instFilter = req.user.institutionId ? { institutionId: req.user.institutionId } : {};
    const {
      busNumber,
      weather = 'Sunny',
      academic_period = 'Regular Semester',
      day_of_week = new Date().toLocaleDateString('en-US', { weekday: 'long' }),
    } = req.body || {};

    const studentMatch = { ...instFilter, pickupPoint: { $exists: true, $ne: '' } };
    let busCapacity = null;
    if (busNumber) {
      studentMatch.assignedBus = busNumber.toUpperCase();
      const busDoc = await Bus.findOne({ busNumber: busNumber.toUpperCase(), ...instFilter }).select('capacity');
      busCapacity = busDoc?.capacity || null;
    }

    const students = await Student.find(studentMatch).select('studentId pickupPoint attendanceStatus');
    const stopCounts = {};
    const stopAbsent = {};
    const stopStudentIds = {};
    for (const s of students) {
      const st = s.pickupPoint;
      stopCounts[st] = (stopCounts[st] || 0) + 1;
      if (s.attendanceStatus === 'Absent') stopAbsent[st] = (stopAbsent[st] || 0) + 1;
      if (!stopStudentIds[st]) stopStudentIds[st] = [];
      stopStudentIds[st].push(s.studentId);
    }

    // Historical attendance rate over last 30 days (Attendance.date is "YYYY-MM-DD" string)
    const sinceDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const allIds = students.map(s => s.studentId);
    const attRecords = allIds.length
      ? await Attendance.find({ studentId: { $in: allIds }, date: { $gte: sinceDate } }).select('studentId status date')
      : [];

    const attByStudent = {};
    for (const r of attRecords) {
      if (!attByStudent[r.studentId]) attByStudent[r.studentId] = { boarded: 0, total: 0 };
      attByStudent[r.studentId].total++;
      if (r.status === 'Boarded') attByStudent[r.studentId].boarded++;
    }

    const stopsPayload = Object.entries(stopCounts).map(([stop, assigned]) => {
      let boarded = 0, total = 0;
      for (const sid of (stopStudentIds[stop] || [])) {
        if (attByStudent[sid]) {
          boarded += attByStudent[sid].boarded;
          total += attByStudent[sid].total;
        }
      }
      return {
        stop,
        assigned_count: assigned,
        absent_today: stopAbsent[stop] || 0,
        historical_rate: total >= 3 ? Math.round((boarded / total) * 1000) / 1000 : null,
      };
    });

    if (stopsPayload.length === 0) {
      return res.json({
        weather, academic_period, day_of_week,
        total_assigned: 0, total_predicted_demand: 0,
        bus_capacity: busCapacity, stops: [],
      });
    }

    const { status, data } = await callPython('/predict/demand', {
      weather,
      academic_period,
      day_of_week,
      bus_capacity: busCapacity,
      stops: stopsPayload,
    });
    res.status(status).json(data);
  } catch (err) {
    res.status(503).json({ error: 'Demand prediction service unavailable.', detail: err.message });
  }
});

// ── POST /api/ai/optimize/route ───────────────────────────────────────────────
router.post('/optimize/route', protect, async (req, res) => {
  try {
    const liveGPS = await resolveGPS(req);
    const enriched = await enrichOptimizationPayload(req, req.body?.stops || []);

    const body = {
      ...req.body,
      ...liveGPS,
      stops: enriched.stops,
      ...(enriched.bus_capacity ? { bus_capacity: enriched.bus_capacity } : {}),
      ...(enriched.traffic_zones ? { traffic_zones: enriched.traffic_zones } : {}),
    };
    if (req.body?.bus_speed_kmh && req.body.bus_speed_kmh > 0) {
      body.bus_speed_kmh = req.body.bus_speed_kmh;
    }

    const { status, data } = await callPython('/optimize/route', body);

    // ── Auto-sync optimized route back to the fleet (MongoDB + Socket.IO) ────
    const saveToFleet = req.body?.save_to_fleet === true;
    const isAdmin     = ['admin', 'institution_admin', 'super_admin'].includes(req.user.role);
    if (status === 200 && saveToFleet && isAdmin && Array.isArray(data?.path) && data.path.length >= 2) {
      const instFilter = req.user.institutionId ? { institutionId: req.user.institutionId } : {};
      const targetFilter = req.body?.route_name
        ? { ...instFilter, route: req.body.route_name }
        : req.body?.busNumber
          ? { ...instFilter, busNumber: req.body.busNumber.toUpperCase() }
          : null;

      if (targetFilter) {
        const now = new Date();
        const checklist = [
          { task: 'Pre-trip safety inspection completed', done: false },
          { task: 'Fuel level confirmed (>30%)', done: false },
          { task: 'GPS transmitter activated', done: false },
          ...data.path.slice(0, -1).map((s, i) => ({ task: `Stop ${i + 1} — ${s}`, done: false })),
          { task: `Destination — ${data.path[data.path.length - 1]}`, done: false },
        ];

        const matchingBuses = await Bus.find(targetFilter).select('_id busNumber status institutionId route');
        const updatedBusNumbers = [];
        for (const b of matchingBuses) {
          const updateFields = {
            stopSequence:         data.path,
            startingPoint:        data.path[0],
            totalRouteDistanceKm: data.total_km ?? null,
            lastOptimizedAt:      now,
            driverChecklist:      checklist,
          };
          // Reset remainingStops/nextStop only when bus isn't currently mid-trip
          if (b.status === 'Standby') {
            updateFields.remainingStops = data.path;
            updateFields.nextStop       = data.path[0];
          }
          await Bus.findByIdAndUpdate(b._id, { $set: updateFields });
          updatedBusNumbers.push(b.busNumber);
        }

        const io = req.app.get('io');
        const instId = req.user.institutionId || matchingBuses[0]?.institutionId;
        if (io && instId && updatedBusNumbers.length > 0) {
          io.to(`institution:${instId}`).emit('bus:route_optimized', {
            busNumbers:      updatedBusNumbers,
            route:           req.body?.route_name || matchingBuses[0]?.route || '',
            stopSequence:    data.path,
            startingPoint:   data.path[0],
            totalKm:         data.total_km ?? null,
            etaMins:         data.eta_mins ?? null,
            totalDemand:     data.total_demand ?? 0,
            savedKm:         data.saved_km ?? 0,
            savedMins:       data.saved_mins ?? 0,
            algorithm:       data.algorithm,
            lastOptimizedAt: now.toISOString(),
          });
        }

        data.fleet_updated = true;
        data.updated_buses = updatedBusNumbers;
        data.last_optimized_at = now.toISOString();
      }
    }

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

// ==============================================================================
// ── 2. LLM REASONING & DECISION SERVICES ──────────────────────────────────────
// ==============================================================================

// ── POST /api/ai/recommend-boarding ───────────────────────────────────────────
// Module 2: Smart Boarding Recommendation
router.post('/recommend-boarding', protect, async (req, res) => {
  const startTime = Date.now();
  let context = null;

  try {
    // 1. Build live database context
    context = await buildBoardingContext({
      userId: req.user._id,
      userInstitutionId: req.user.institutionId,
      studentId: req.body.studentId,
      manualOverrides: req.body,
    });

    const validStops = context.stops.map(s => s.name);
    const { systemPrompt, messages } = buildBoardingPrompt(context);

    // 2. Call unified LLM service
    let llmResult;
    try {
      llmResult = await llmService.generate(messages, systemPrompt, {
        temperature: 0.2,
      });
    } catch (llmErr) {
      console.warn('[LLM Boarding] Primary LLM failed, using fallback engine:', llmErr.message);

      // Fallback deterministic logic:
      const fallbackStop = context.student.pickupPoint || (validStops[0] || 'Main Gate');
      const fallbackData = {
        decision: context.bus.availableSeats <= 0 ? 'USE_ALTERNATIVE_STOP' : 'KEEP_ASSIGNED_STOP',
        recommendedStop: fallbackStop,
        reason: context.bus.availableSeats <= 0
          ? 'Assigned bus is currently full. Alternative stop recommended.'
          : 'Proceed to your scheduled boarding point. Bus is on route.',
        confidence: 'LOW',
        riskLevel: context.bus.speedKmh < 15 ? 'MEDIUM' : 'LOW',
        etaMinutes: context.bus.etaToNextStopMins || 10,
        warnings: ['AI inference fallback mode active.'],
        isFallback: true,
      };

      // Record fallback log
      await LLMDecisionLog.create({
        institutionId: req.user.institutionId || null,
        userId: req.user._id,
        userRole: req.user.role,
        requestType: 'boarding_recommendation',
        provider: 'fallback_engine',
        inputContext: context,
        decision: fallbackData.decision,
        parsedResponse: fallbackData,
        latencyMs: Date.now() - startTime,
        success: true,
        error: llmErr.message,
      });

      return res.json({
        success: true,
        data: fallbackData,
        source: 'fallback',
      });
    }

    // 3. Parse & Validate LLM output
    const parsed = parseJsonSafe(llmResult.text);
    let validatedData;

    if (parsed.success) {
      const validation = validateBoardingRecommendation(parsed.data, validStops);
      validatedData = validation.data;
    } else {
      // Fallback if LLM generated invalid JSON syntax
      validatedData = {
        decision: 'KEEP_ASSIGNED_STOP',
        recommendedStop: context.student.pickupPoint || 'Assigned Stop',
        reason: String(llmResult.text || '').replace(/```json|```/g, '').trim().slice(0, 200) || 'Follow standard route schedule.',
        confidence: 'LOW',
        riskLevel: 'LOW',
        etaMinutes: null,
        warnings: ['Structured validation repair applied.'],
      };
    }

    // 4. Log decision for academic audit & observability
    await LLMDecisionLog.create({
      institutionId: req.user.institutionId || null,
      userId: req.user._id,
      userRole: req.user.role,
      requestType: 'boarding_recommendation',
      provider: llmResult.provider,
      inputContext: context,
      rawResponse: llmResult.text,
      decision: validatedData.decision,
      parsedResponse: validatedData,
      latencyMs: llmResult.latencyMs,
      success: true,
    });

    return res.json({
      success: true,
      data: validatedData,
      context,
      meta: {
        provider: llmResult.provider,
        latencyMs: llmResult.latencyMs,
      },
    });
  } catch (err) {
    console.error('[recommend-boarding] Error:', err);
    res.status(500).json({
      success: false,
      error: 'Smart boarding recommendation failed.',
      detail: err.message,
    });
  }
});

// ── POST /api/ai/analyze-risk ─────────────────────────────────────────────────
// Module 3: AI Risk Explanation & Narration
router.post('/analyze-risk', protect, async (req, res) => {
  const startTime = Date.now();
  try {
    const context = await buildRiskContext({
      busNumber: req.body.busNumber,
      institutionId: req.user.institutionId,
      driverId: req.user.role === 'driver' ? req.user._id : req.body.driverId,
      manualOverrides: req.body,
    });

    const { systemPrompt, messages } = buildRiskPrompt(context);

    let llmResult;
    try {
      llmResult = await llmService.generate(messages, systemPrompt, {
        temperature: 0.2,
      });
    } catch (llmErr) {
      console.warn('[LLM Risk] Primary LLM failed, using fallback risk scoring:', llmErr.message);

      const isHighSpeed = context.currentSpeedKmh > context.speedLimitWarnKmh;
      const fallbackRisk = {
        riskLevel: isHighSpeed ? 'HIGH' : 'LOW',
        keyFactors: [
          isHighSpeed ? `Speed exceeding threshold (${context.currentSpeedKmh} km/h)` : 'Speed within limit',
          `Driver risk rating: ${context.driverRiskScore}/100`,
        ],
        explanation: isHighSpeed
          ? `Current speed of ${context.currentSpeedKmh} km/h exceeds the standard limit of ${context.speedLimitWarnKmh} km/h.`
          : 'Telemetry values are within nominal campus transit parameters.',
        recommendation: isHighSpeed
          ? 'Reduce vehicle speed to safe operational limits immediately.'
          : 'Continue safe driving according to route guidelines.',
        safetyScore: isHighSpeed ? 40 : 90,
        isFallback: true,
      };

      await LLMDecisionLog.create({
        institutionId: req.user.institutionId || null,
        userId: req.user._id,
        userRole: req.user.role,
        requestType: 'risk_analysis',
        provider: 'fallback_engine',
        inputContext: context,
        decision: fallbackRisk.riskLevel,
        parsedResponse: fallbackRisk,
        latencyMs: Date.now() - startTime,
        success: true,
      });

      return res.json({
        success: true,
        data: fallbackRisk,
        source: 'fallback',
      });
    }

    const parsed = parseJsonSafe(llmResult.text);
    const validation = validateRiskAnalysis(parsed.success ? parsed.data : {});
    const validatedData = validation.data;

    await LLMDecisionLog.create({
      institutionId: req.user.institutionId || null,
      userId: req.user._id,
      userRole: req.user.role,
      requestType: 'risk_analysis',
      provider: llmResult.provider,
      inputContext: context,
      rawResponse: llmResult.text,
      decision: validatedData.riskLevel,
      parsedResponse: validatedData,
      latencyMs: llmResult.latencyMs,
      success: true,
    });

    res.json({
      success: true,
      data: validatedData,
      context,
      meta: {
        provider: llmResult.provider,
        latencyMs: llmResult.latencyMs,
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Risk analysis failed.', detail: err.message });
  }
});

// ── POST /api/ai/explain-route ────────────────────────────────────────────────
// Module 4: AI Route Optimization Explanation
router.post('/explain-route', protect, async (req, res) => {
  const startTime = Date.now();
  try {
    const context = buildRouteContext(req.body);
    const { systemPrompt, messages } = buildRoutePrompt(context);

    let llmResult;
    try {
      llmResult = await llmService.generate(messages, systemPrompt, {
        temperature: 0.3,
      });
    } catch (llmErr) {
      const fallbackRoute = {
        summary: `Optimized ${context.totalStops} stops along the route using ${context.algorithm}.`,
        reason: 'Stop sequence reordered to reduce redundant backtracking and distance.',
        efficiencyGain: context.distanceKm ? `Total route length: ${context.distanceKm} km` : 'Optimized sequence',
        warnings: [],
        isFallback: true,
      };

      return res.json({
        success: true,
        data: fallbackRoute,
        source: 'fallback',
      });
    }

    const parsed = parseJsonSafe(llmResult.text);
    const validation = validateRouteExplanation(parsed.success ? parsed.data : {});
    const validatedData = validation.data;

    await LLMDecisionLog.create({
      institutionId: req.user.institutionId || null,
      userId: req.user._id,
      userRole: req.user.role,
      requestType: 'route_explanation',
      provider: llmResult.provider,
      inputContext: context,
      rawResponse: llmResult.text,
      decision: validatedData.summary,
      parsedResponse: validatedData,
      latencyMs: llmResult.latencyMs,
      success: true,
    });

    res.json({
      success: true,
      data: validatedData,
      meta: {
        provider: llmResult.provider,
        latencyMs: llmResult.latencyMs,
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Route explanation failed.', detail: err.message });
  }
});

// Helper — intelligent local live-DB responder used when external LLM API is unavailable/unconfigured
const buildLocalAssistantReply = async (message, user, instFilter) => {
  const q = String(message || '').toLowerCase();

  // Emergency guidance
  if (/(sos|emergency|accident|danger|panic|help now|breakdown)/.test(q)) {
    return 'If this is an active emergency, press the Emergency SOS button immediately in the app to alert your institution administrators and dispatch team with live GPS coordinates.';
  }

  // Gather live DB snapshot scoped to user role/institution
  const [buses, totalStudents] = await Promise.all([
    Bus.find(instFilter).select('busNumber route status speed occupied capacity fuel nextStop etaToNextStop stopSequence totalRouteDistanceKm lastOptimizedAt driverName').lean(),
    Student.countDocuments(instFilter),
  ]);

  // Check if user mentioned a specific bus number (e.g., VL-A01)
  const mentionedBus = buses.find(b => q.includes(b.busNumber.toLowerCase()));
  if (mentionedBus) {
    const seatsLeft = Math.max(0, (mentionedBus.capacity || 0) - (mentionedBus.occupied || 0));
    const optNote = mentionedBus.totalRouteDistanceKm
      ? ` Optimized distance: ${mentionedBus.totalRouteDistanceKm} km.`
      : '';
    return `Bus ${mentionedBus.busNumber} (${mentionedBus.route || 'No route'}) is currently ${mentionedBus.status}. Speed: ${mentionedBus.speed || 0} km/h, Seats: ${mentionedBus.occupied || 0}/${mentionedBus.capacity || 0} (${seatsLeft} available), Fuel: ${mentionedBus.fuel ?? 100}%, Next Stop: ${mentionedBus.nextStop || 'N/A'} (ETA: ${mentionedBus.etaToNextStop || 0} min), Driver: ${mentionedBus.driverName || 'Unassigned'}.${optNote}`;
  }

  // Student-specific query
  if (user.role === 'student') {
    const stu = await Student.findOne({ email: user.email }).select('name assignedBus pickupPoint attendanceStatus').lean();
    if (stu?.assignedBus) {
      const bus = buses.find(b => b.busNumber === stu.assignedBus.toUpperCase());
      if (bus) {
        const seatsLeft = Math.max(0, (bus.capacity || 0) - (bus.occupied || 0));
        return `Your assigned bus is ${bus.busNumber} (${bus.status}). Speed: ${bus.speed || 0} km/h, Next stop: ${bus.nextStop || 'N/A'} (ETA: ${bus.etaToNextStop || 0} min), Seats available: ${seatsLeft}/${bus.capacity || 0}. Your pickup point is ${stu.pickupPoint || 'not set'} and status today is ${stu.attendanceStatus || 'Waiting'}.`;
      }
    }
    return `I couldn't find an assigned bus on your student profile yet. Please check Student Profile or contact your institution transport admin.`;
  }

  // Driver-specific query
  if (user.role === 'driver') {
    const myBus = await Bus.findOne({ driverId: user._id }).select('busNumber route status speed occupied capacity fuel nextStop remainingStops stopSequence totalRouteDistanceKm').lean();
    if (myBus) {
      const rem = (myBus.remainingStops?.length ? myBus.remainingStops : myBus.stopSequence || []).slice(0, 5).join(' → ');
      return `Your bus ${myBus.busNumber} is ${myBus.status} (${myBus.occupied || 0}/${myBus.capacity || 0} onboard, fuel ${myBus.fuel ?? 100}%). Next stop: ${myBus.nextStop || 'N/A'}. Upcoming stops: ${rem || 'None'}.`;
    }
  }

  // Status breakdown queries
  const active    = buses.filter(b => b.status === 'On Route');
  const delayed   = buses.filter(b => b.status === 'Delayed');
  const standby   = buses.filter(b => b.status === 'Standby');
  const emergency = buses.filter(b => b.status === 'Emergency');
  const optimized = buses.filter(b => Boolean(b.lastOptimizedAt));
  const lowFuel   = buses.filter(b => (b.fuel ?? 100) < 30);

  if (/(delay|late|slow)/.test(q)) {
    if (!delayed.length) return `All ${buses.length} buses are currently on schedule with zero delayed buses reported.`;
    return `Currently delayed (${delayed.length}): ${delayed.map(b => `${b.busNumber} (${b.nextStop || 'en route'}, ${b.speed || 0} km/h)`).join(', ')}.`;
  }

  if (/(fuel|diesel|gas|refuel)/.test(q)) {
    if (!lowFuel.length) {
      const avgFuel = buses.length ? Math.round(buses.reduce((s, b) => s + (b.fuel ?? 100), 0) / buses.length) : 0;
      return `Fleet fuel looks healthy (average ${avgFuel}%). No buses are currently below 30% fuel.`;
    }
    return `Low fuel alert (${lowFuel.length} bus(es) below 30%): ${lowFuel.map(b => `${b.busNumber} (${b.fuel}%)`).join(', ')}.`;
  }

  if (/(crowd|full|seat|occup|load|capacity|overload)/.test(q)) {
    const sorted = [...buses]
      .filter(b => (b.capacity || 0) > 0)
      .sort((a, b) => ((b.occupied || 0) / b.capacity) - ((a.occupied || 0) / a.capacity));
    const top = sorted.slice(0, 3).map(b => `${b.busNumber} (${b.occupied || 0}/${b.capacity}, ${Math.round(((b.occupied || 0) / b.capacity) * 100)}%)`).join(', ');
    const totOcc = buses.reduce((s, b) => s + (b.occupied || 0), 0);
    const totCap = buses.reduce((s, b) => s + (b.capacity || 0), 0);
    return `Fleet occupancy is ${totOcc}/${totCap} seats (${totCap ? Math.round((totOcc / totCap) * 100) : 0}%). Highest load buses: ${top || 'No data'}.`;
  }

  if (/(optim|route|distance|km|best|shortest|traffic)/.test(q)) {
    const totalKm = optimized.reduce((s, b) => s + (Number(b.totalRouteDistanceKm) || 0), 0);
    if (!optimized.length) {
      return `You have ${buses.length} fleet buses across ${new Set(buses.map(b => b.route).filter(Boolean)).size} routes. Open Route Optimization to run multi-objective optimization (distance + traffic + student count) — results now sync automatically to the fleet.`;
    }
    const sample = optimized.slice(0, 4).map(b => `${b.busNumber}: ${b.totalRouteDistanceKm ?? '—'} km`).join(', ');
    return `${optimized.length}/${buses.length} buses have optimized routes (${totalKm.toFixed(1)} km total tracked). Recent: ${sample}. You can re-run Route Optimization anytime with custom Distance / Traffic / Student Count priorities.`;
  }

  if (/(student|count|demand|stop|pickup|board)/.test(q)) {
    const topStops = await Student.aggregate([
      { $match: { ...instFilter, pickupPoint: { $exists: true, $ne: '' } } },
      { $group: { _id: '$pickupPoint', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]).catch(() => []);
    const stopTxt = topStops.length ? ` Top stops: ${topStops.map(s => `${s._id} (${s.count})`).join(', ')}.` : '';
    return `Total registered students: ${totalStudents}.${stopTxt}`;
  }

  if (/(active|status|fleet|summary|overview|bus|hi|hello|hey|help)/.test(q) || true) {
    return `Live Fleet Summary: ${buses.length} buses (${active.length} on route, ${delayed.length} delayed, ${standby.length} standby${emergency.length ? `, ${emergency.length} emergency` : ''}), ${totalStudents} students, ${optimized.length} buses optimized. Ask me about a specific bus (e.g., "VL-A01 status"), delays, fuel levels, crowding, top stops, or route optimization. (Running in live data mode — set a valid GEMINI_API_KEY or GROQ_API_KEY in server/.env for full conversational LLM replies.)`;
  }
};

// ── POST /api/ai/assistant ────────────────────────────────────────────────────
// Module 1: AI Transit Assistant (Natural language Q&A with live grounding)
router.post('/assistant', protect, async (req, res) => {
  const startTime = Date.now();
  try {
    const { message, history = [], currentView = 'dashboard' } = req.body;
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'User message is required.' });
    }

    // Grounding: Fetch real-time status of user's bus or institution fleet
    let fleetSummary = [];
    const instFilter = req.user.institutionId ? { institutionId: req.user.institutionId } : {};

    if (req.user.role === 'student') {
      const student = await Student.findOne({ email: req.user.email });
      if (student?.assignedBus) {
        const bus = await Bus.findOne({ busNumber: student.assignedBus.toUpperCase(), ...instFilter });
        if (bus) {
          fleetSummary.push(`Assigned Bus ${bus.busNumber}: Status=${bus.status}, Speed=${bus.speed}km/h, NextStop=${bus.nextStop || 'N/A'}, ETA=${bus.etaToNextStop || 0}mins, Seats Available=${Math.max(0, bus.capacity - bus.occupied)}.`);
        }
      }
    } else if (req.user.role === 'driver') {
      const bus = await Bus.findOne({ driverId: req.user._id });
      if (bus) {
        fleetSummary.push(`Your Assigned Bus ${bus.busNumber}: Status=${bus.status}, Speed=${bus.speed}km/h, NextStop=${bus.nextStop || 'N/A'}, RemainingStops=${(bus.remainingStops || []).join(' -> ')}, RiskScore=${bus.driverRiskScore}/100.`);
      }
    } else {
      // Admin: summarize fleet
      const activeBuses = await Bus.find(instFilter).select('busNumber status speed occupied capacity nextStop').limit(10);
      fleetSummary = activeBuses.map(b => `${b.busNumber}: ${b.status} (${b.occupied}/${b.capacity} seats, speed ${b.speed}km/h)`);
    }

    const systemPrompt = `You are the Campus Transit AI Assistant for Smart Institution Bus.
User details: Role=${req.user.role}, Name=${req.user.name || 'User'}, View=${currentView}.
Real-time fleet telemetry:
${fleetSummary.length > 0 ? fleetSummary.join('\n') : 'No active bus updates at this exact second.'}

Instructions:
1. Answer directly, politely, and concisely (2-4 sentences max unless asked for detail).
2. Reference real-time bus locations, ETAs, delays, or safety guidelines when relevant.
3. If asked about emergencies or SOS, advise using the Emergency SOS button in the app immediately.`;

    // Limit conversation memory to last 6 turns to keep context fast and focused
    const recentHistory = (Array.isArray(history) ? history.slice(-6) : []).map(h => ({
      role: h.role === 'assistant' || h.role === 'bot' ? 'assistant' : 'user',
      content: String(h.content || ''),
    }));

    recentHistory.push({ role: 'user', content: message });

    let llmResult;
    try {
      llmResult = await llmService.generate(recentHistory, systemPrompt, {
        temperature: 0.5,
      });
    } catch (llmErr) {
      const localReply = await buildLocalAssistantReply(message, req.user, instFilter);
      await LLMDecisionLog.create({
        institutionId: req.user.institutionId || null,
        userId: req.user._id,
        userRole: req.user.role,
        requestType: 'assistant_chat',
        provider: 'live_db_fallback',
        inputContext: { message, currentView, fleetSummary },
        rawResponse: localReply,
        decision: 'local_data_reply',
        latencyMs: Date.now() - startTime,
        success: true,
        error: llmErr.message,
      }).catch(() => {});

      return res.json({
        success: true,
        reply: localReply,
        isFallback: true,
        meta: { provider: 'live_db_fallback', latencyMs: Date.now() - startTime },
      });
    }

    // Decision log for assistant
    await LLMDecisionLog.create({
      institutionId: req.user.institutionId || null,
      userId: req.user._id,
      userRole: req.user.role,
      requestType: 'assistant_chat',
      provider: llmResult.provider,
      inputContext: { message, currentView, fleetSummary },
      rawResponse: llmResult.text,
      decision: 'chat_reply',
      latencyMs: llmResult.latencyMs,
      success: true,
    });

    res.json({
      success: true,
      reply: llmResult.text,
      meta: {
        provider: llmResult.provider,
        latencyMs: llmResult.latencyMs,
      },
    });
  } catch (err) {
    res.status(500).json({ error: 'Assistant service failed.', detail: err.message });
  }
});

// ── GET /api/ai/logs ──────────────────────────────────────────────────────────
// Evaluation metrics & logs for Viva demonstration / Admin dashboard
router.get('/logs', protect, adminOnly, async (req, res) => {
  try {
    const instFilter = req.user.role === 'super_admin' ? {} : { institutionId: req.user.institutionId };
    const limit = Math.min(100, parseInt(req.query.limit || '50', 10));

    const [logs, stats] = await Promise.all([
      LLMDecisionLog.find(instFilter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('userId', 'name role email')
        .lean(),
      LLMDecisionLog.aggregate([
        { $match: instFilter },
        {
          $group: {
            _id: '$requestType',
            totalCalls: { $sum: 1 },
            avgLatencyMs: { $avg: '$latencyMs' },
            successCount: { $sum: { $cond: ['$success', 1, 0] } },
          },
        },
      ]),
    ]);

    res.json({
      logs,
      stats,
      totalCount: logs.length,
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to retrieve AI logs.', detail: err.message });
  }
});

module.exports = router;
