/**
 * routeContext.js — Builds structured route optimization context and prompts for AI Route Explanation.
 */

function buildRouteContext({
  busNumber,
  originalStops = [],
  optimizedStops = [],
  distanceKm = null,
  durationMinutes = null,
  algorithmUsed = '2-Opt / Nearest Neighbor',
  traffic = 'Moderate',
  fuelEstimatedLiters = null,
}) {
  return {
    busNumber: busNumber || 'FLEET-BUS',
    originalSequence: originalStops,
    optimizedSequence: optimizedStops,
    totalStops: optimizedStops.length || originalStops.length,
    distanceKm: distanceKm ? Math.round(distanceKm * 10) / 10 : null,
    durationMinutes: durationMinutes ? Math.round(durationMinutes) : null,
    algorithm: algorithmUsed,
    trafficConditions: traffic,
    estimatedFuelLiters: fuelEstimatedLiters,
  };
}

function buildRoutePrompt(context) {
  const systemPrompt = `You are the Campus Transit AI Route Optimization Narration Specialist.
Explain why a particular stop sequence was chosen by the optimization algorithm, highlighting time and fuel efficiency gains, traffic avoidance, and student pickup convenience.

You MUST reply ONLY with a valid JSON object without markdown formatting, using this exact schema:
{
  "summary": "<1-2 sentence high-level summary of the route optimization outcome>",
  "reason": "<Detailed yet clear rationale explaining why this stop sequence is superior to standard sequential ordering>",
  "efficiencyGain": "<Brief statement on distance/time/fuel saved, e.g., 'Saved approx 3.2 km and 12 minutes'>",
  "warnings": ["<optional warning or consideration, e.g. narrow lane at Stop 3 during peak hours>"]
}`;

  const userPrompt = `Optimization metrics and stop sequences:
${JSON.stringify(context, null, 2)}

Provide the structured route explanation in JSON format.`;

  return {
    systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  };
}

module.exports = {
  buildRouteContext,
  buildRoutePrompt,
};
