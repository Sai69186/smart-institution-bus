/**
 * boardingContext.js — Builds structured transit context and prompts for Smart Boarding Recommendation.
 */
const Bus = require('../../models/Bus');
const Student = require('../../models/Student');
const BoardingStop = require('../../models/BoardingStop');
const RiskEvent = require('../../models/RiskEvent');

// Haversine formula for distance in km
function haversineKm(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return null;
  const R = 6371; // km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round((R * c) * 100) / 100;
}

/**
 * Gather live database context for a student boarding inquiry
 */
async function buildBoardingContext({ studentId, userId, userInstitutionId, manualOverrides = {} }) {
  let student = null;

  if (studentId) {
    student = await Student.findOne({ studentId, institutionId: userInstitutionId });
  } else if (userId) {
    student = await Student.findOne({ _id: userId });
  }

  // Fallback / mock context if student record is minimal
  const studentData = student ? {
    id: student.studentId,
    name: student.name,
    pickupPoint: student.pickupPoint,
    pickupLat: student.pickupLat,
    pickupLon: student.pickupLon,
    assignedBus: student.assignedBus,
    attendanceStatus: student.attendanceStatus,
  } : {
    id: 'STUDENT-CURR',
    name: 'Student',
    pickupPoint: manualOverrides.pickupPoint || 'Main Gate Stop',
    pickupLat: manualOverrides.studentLat || null,
    pickupLon: manualOverrides.studentLng || null,
    assignedBus: manualOverrides.busNumber || 'BUS-01',
    attendanceStatus: 'Waiting',
  };

  const instId = student?.institutionId || userInstitutionId;

  // 1. Fetch Bus
  let bus = null;
  if (studentData.assignedBus) {
    bus = await Bus.findOne({
      busNumber: studentData.assignedBus.toUpperCase(),
      ...(instId ? { institutionId: instId } : {}),
    });
  }

  const busCapacity = bus?.capacity || 50;
  const busOccupied = bus?.occupied || 0;
  const availableSeats = Math.max(0, busCapacity - busOccupied);

  const busData = {
    busNumber: bus?.busNumber || studentData.assignedBus || 'BUS-01',
    status: bus?.status || 'On Route',
    speedKmh: bus?.speed || 30,
    occupied: busOccupied,
    capacity: busCapacity,
    availableSeats,
    gpsLat: bus?.gpsLat || null,
    gpsLng: bus?.gpsLng || null,
    nextStop: bus?.nextStop || '',
    etaToNextStopMins: bus?.etaToNextStop || 0,
    remainingStops: bus?.remainingStops || bus?.stopSequence || [],
    driverRiskScore: bus?.driverRiskScore || 0,
  };

  // 2. Fetch Boarding Stops for Institution
  const stopsQuery = instId ? { institutionId: instId, isActive: true } : { isActive: true };
  const allStops = await BoardingStop.find(stopsQuery).lean();

  const stopsData = allStops.map(s => {
    const distFromStudent = (studentData.pickupLat && studentData.pickupLon && s.lat && s.lng)
      ? haversineKm(studentData.pickupLat, studentData.pickupLon, s.lat, s.lng)
      : null;
    const distFromBus = (busData.gpsLat && busData.gpsLng && s.lat && s.lng)
      ? haversineKm(busData.gpsLat, busData.gpsLng, s.lat, s.lng)
      : null;

    return {
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      distFromStudentKm: distFromStudent,
      distFromBusKm: distFromBus,
      isAssigned: s.name.toLowerCase() === (studentData.pickupPoint || '').toLowerCase(),
    };
  });

  // 3. Fetch Recent Safety / Risk alerts for this bus
  const recentRisk = await RiskEvent.findOne({
    busNumber: busData.busNumber,
    createdAt: { $gte: new Date(Date.now() - 2 * 60 * 60 * 1000) }, // past 2 hours
  }).sort({ createdAt: -1 });

  const riskData = {
    driverScore: busData.driverRiskScore,
    recentEvent: recentRisk ? {
      type: recentRisk.type,
      description: recentRisk.description,
      speedKmh: recentRisk.speedKmh,
    } : null,
    trafficLevel: manualOverrides.traffic || (busData.speedKmh < 15 ? 'Heavy Traffic' : 'Normal Traffic'),
    weather: manualOverrides.weather || 'Clear',
  };

  return {
    student: studentData,
    bus: busData,
    stops: stopsData,
    risk: riskData,
    time: {
      hour: new Date().getHours(),
      timestamp: new Date().toISOString(),
    },
  };
}

/**
 * Format LLM system prompt & user prompt for Smart Boarding
 */
function buildBoardingPrompt(context) {
  const systemPrompt = `You are the Campus Transit AI Smart Boarding Decision Engine.
Your job is to analyze real-time student location, assigned bus GPS, remaining stops, seat capacity, safety risk, and traffic conditions to advise the student whether to stay at their assigned boarding stop or use an alternative stop.

You MUST reply ONLY with a valid JSON object without markdown formatting, using this exact schema:
{
  "decision": "KEEP_ASSIGNED_STOP" | "USE_ALTERNATIVE_STOP" | "NO_ACTION_NEEDED",
  "recommendedStop": "<Stop Name>",
  "reason": "<Clear, concise 1-2 sentence explanation of why>",
  "confidence": "HIGH" | "MEDIUM" | "LOW",
  "riskLevel": "LOW" | "MEDIUM" | "HIGH",
  "etaMinutes": <estimated minutes or null>,
  "warnings": ["<optional warning 1>", "<optional warning 2>"]
}

Decision Rules:
1. If availableSeats <= 0 on the assigned bus, look for alternative stops or warn student.
2. If the bus has already passed the student's stop, recommend the next upcoming stop that is reachable.
3. If delay/traffic is severe (>20m) and an alternative closer stop has the bus arriving sooner with seats, recommend it.
4. Otherwise, KEEP_ASSIGNED_STOP.
5. Never invent non-existent stop names; pick only from the provided list.`;

  const userPrompt = `Here is the real-time transit context:
${JSON.stringify(context, null, 2)}

Provide your smart boarding recommendation in the specified JSON format.`;

  return {
    systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  };
}

module.exports = {
  buildBoardingContext,
  buildBoardingPrompt,
};
