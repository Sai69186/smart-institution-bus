/**
 * riskContext.js — Builds structured safety risk context and prompts for AI Risk Explanation.
 */
const Bus = require('../../models/Bus');
const RiskEvent = require('../../models/RiskEvent');

async function buildRiskContext({ busNumber, institutionId, driverId, manualOverrides = {} }) {
  let bus = null;
  if (busNumber) {
    const filter = { busNumber: busNumber.toUpperCase() };
    if (institutionId) filter.institutionId = institutionId;
    bus = await Bus.findOne(filter);
  } else if (driverId) {
    bus = await Bus.findOne({ driverId });
  }

  const speedWarn = parseInt(process.env.SPEED_WARN_KMH || '60', 10);
  const speedCritical = parseInt(process.env.SPEED_CRITICAL_KMH || '80', 10);

  // Recent risk events for this bus / driver (last 24 hours)
  const events = bus?.busNumber ? await RiskEvent.find({
    busNumber: bus.busNumber,
    createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
  }).sort({ createdAt: -1 }).limit(5).lean() : [];

  const context = {
    busNumber: bus?.busNumber || busNumber || 'BUS-01',
    status: bus?.status || 'On Route',
    currentSpeedKmh: manualOverrides.speedKmh ?? (bus?.speed || 0),
    speedLimitWarnKmh: speedWarn,
    speedLimitCriticalKmh: speedCritical,
    driverRiskScore: bus?.driverRiskScore || 0,
    driverSuspended: bus?.driverSuspended || false,
    weather: manualOverrides.weather || 'Clear',
    visibility: manualOverrides.visibility || 'Good',
    roadCondition: manualOverrides.roadCondition || 'Dry / Normal',
    trafficLevel: manualOverrides.traffic || (bus?.speed && bus.speed < 15 ? 'High Congestion' : 'Moderate Flow'),
    recentEvents: events.map(e => ({
      type: e.type,
      description: e.description,
      excessKmh: e.excessKmh,
      riskScore: e.riskScore,
      timeAgo: Math.round((Date.now() - new Date(e.createdAt).getTime()) / 60000) + ' mins ago',
    })),
  };

  return context;
}

function buildRiskPrompt(context) {
  const systemPrompt = `You are the Campus Transit AI Safety & Risk Analysis Engine.
Analyze the transit telemetry, environmental factors (weather, visibility, road), speed metrics, and historical risk events to provide a comprehensive, human-understandable risk assessment and actionable safety recommendations for fleet operators and drivers.

You MUST reply ONLY with a valid JSON object without markdown formatting, using this exact schema:
{
  "riskLevel": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
  "keyFactors": [
    "<Primary risk factor 1>",
    "<Primary risk factor 2>"
  ],
  "explanation": "<Concise 2-3 sentence natural language explanation of why this risk level was assigned>",
  "recommendation": "<Direct, actionable safety advisory for the driver and operations team>",
  "safetyScore": <A calculated safety rating from 0 to 100, where 100 is completely safe>
}`;

  const userPrompt = `Telemetry & environmental parameters:
${JSON.stringify(context, null, 2)}

Provide the structured risk analysis in JSON format.`;

  return {
    systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  };
}

module.exports = {
  buildRiskContext,
  buildRiskPrompt,
};
