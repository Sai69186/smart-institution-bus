/**
 * llmResponseParser.js — Parses and validates structured JSON responses from LLMs.
 */

/**
 * Clean raw LLM response text by removing markdown backticks or wrappers.
 */
function cleanJsonText(rawText) {
  if (!rawText) return '';
  let cleaned = rawText.trim();
  // Strip markdown ```json ... ``` anywhere in text
  const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (jsonMatch && jsonMatch[1]) {
    cleaned = jsonMatch[1].trim();
  } else {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '');
    cleaned = cleaned.replace(/\s*```$/i, '');
  }
  return cleaned.trim();
}

/**
 * Safely parse JSON from raw text.
 */
function parseJsonSafe(rawText) {
  if (!rawText) return { success: false, error: 'Empty text' };
  const cleaned = cleanJsonText(rawText);
  try {
    return { success: true, data: JSON.parse(cleaned) };
  } catch (err) {
    // Try regex match between outermost { and }
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return { success: true, data: JSON.parse(match[0]) };
      } catch (err2) {
        return { success: false, error: err2.message, raw: rawText };
      }
    }
    return { success: false, error: err.message, raw: rawText };
  }
}

/**
 * Validate Boarding Recommendation output
 * Expected:
 * {
 *   decision: "KEEP_ASSIGNED_STOP" | "USE_ALTERNATIVE_STOP" | "NO_ACTION_NEEDED",
 *   recommendedStop: string,
 *   reason: string,
 *   confidence: "HIGH" | "MEDIUM" | "LOW",
 *   riskLevel: "LOW" | "MEDIUM" | "HIGH",
 *   etaMinutes: number | null,
 *   warnings: string[]
 * }
 */
function validateBoardingRecommendation(data, validStops = []) {
  if (!data || typeof data !== 'object') {
    return { valid: false, error: 'Invalid response format (not an object).' };
  }

  const decision = data.decision || 'KEEP_ASSIGNED_STOP';
  const recommendedStop = String(data.recommendedStop || '').trim();
  const reason = String(data.reason || 'Decision computed based on real-time transit factors.');
  const confidence = ['HIGH', 'MEDIUM', 'LOW'].includes(data.confidence) ? data.confidence : 'MEDIUM';
  const riskLevel = ['HIGH', 'MEDIUM', 'LOW'].includes(data.riskLevel) ? data.riskLevel : 'LOW';
  const warnings = Array.isArray(data.warnings) ? data.warnings : [];

  // Cross check if recommended stop is recognized if a non-empty list of valid stops is given
  if (validStops.length > 0 && recommendedStop) {
    const stopExists = validStops.some(
      s => s.toLowerCase() === recommendedStop.toLowerCase()
    );
    if (!stopExists) {
      warnings.push(`Recommended stop "${recommendedStop}" not in recognized stops list.`);
    }
  }

  return {
    valid: true,
    data: {
      decision,
      recommendedStop,
      reason,
      confidence,
      riskLevel,
      etaMinutes: typeof data.etaMinutes === 'number' ? data.etaMinutes : null,
      warnings,
    },
  };
}

/**
 * Validate Risk Analysis output
 * Expected:
 * {
 *   riskLevel: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
 *   keyFactors: string[],
 *   explanation: string,
 *   recommendation: string,
 *   safetyScore: number
 * }
 */
function validateRiskAnalysis(data) {
  if (!data || typeof data !== 'object') {
    return { valid: false, error: 'Invalid risk analysis format.' };
  }

  const riskLevel = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(data.riskLevel)
    ? data.riskLevel
    : 'LOW';

  const keyFactors = Array.isArray(data.keyFactors || data.factors || data.主要Factors)
    ? (data.keyFactors || data.factors || data.主要Factors)
    : [];

  const explanation = String(data.explanation || data.summary || 'Conditions evaluated.');
  const recommendation = String(data.recommendation || 'Maintain normal transit vigilance.');
  const safetyScore = typeof data.safetyScore === 'number' ? data.safetyScore : (riskLevel === 'HIGH' ? 35 : riskLevel === 'MEDIUM' ? 70 : 95);

  return {
    valid: true,
    data: {
      riskLevel,
      keyFactors,
      explanation,
      recommendation,
      safetyScore,
    },
  };
}

/**
 * Validate Route Explanation output
 * Expected:
 * {
 *   summary: string,
 *   reason: string,
 *   efficiencyGain: string,
 *   warnings: string[]
 * }
 */
function validateRouteExplanation(data) {
  if (!data || typeof data !== 'object') {
    return { valid: false, error: 'Invalid route explanation format.' };
  }

  return {
    valid: true,
    data: {
      summary: String(data.summary || 'Route sequenced for optimal transit duration.'),
      reason: String(data.reason || 'Stops arranged based on proximity and real-time traffic conditions.'),
      efficiencyGain: String(data.efficiencyGain || 'Optimized sequence'),
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    },
  };
}

module.exports = {
  cleanJsonText,
  parseJsonSafe,
  validateBoardingRecommendation,
  validateRiskAnalysis,
  validateRouteExplanation,
};
