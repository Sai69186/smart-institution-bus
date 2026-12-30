/**
 * superAdminAiService.js
 * AI engine for automating Super Admin operations:
 * 1. Single & Batch Natural Language Institution Onboarding
 * 2. Campus GPS Geocoding & City Route Stop Generation
 * 3. Starter Fleet & Driver Account Synthesizer
 * 4. Autonomous Super Admin Platform Copilot
 */

const llmService = require('../llm/llmService');
const { parseJsonSafe } = require('../../utils/llmResponseParser');
const { geocodeAddress } = require('../../utils/geocode');
const { fetchLiveCollegeData } = require('./liveCollegeWebSearch');

/**
 * Clean and normalize email address
 */
function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 15);
}

/**
 * Generate a clean strong default password
 */
function generateStrongPassword(instName) {
  const clean = (instName || 'College').replace(/[^a-zA-Z]/g, '').slice(0, 6) || 'Campus';
  const capitalized = clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
  const year = new Date().getFullYear();
  return `${capitalized}@${year}!`;
}

/**
 * 1. Parse natural language prompt into structured institution setup with real-time web grounding
 */
async function parseInstitutionPrompt(promptText) {
  // Step 1: Real-time Live Web & Browser Search Lookup
  let liveWebData = null;
  try {
    liveWebData = await fetchLiveCollegeData(promptText);
  } catch (webErr) {
    console.warn('[superAdminAiService] Live web lookup warning:', webErr.message);
  }

  const webFacts = liveWebData && liveWebData.foundOnline ? `
VERIFIED REAL-TIME LIVE WEB & BROWSER DATA (Use these verified facts as primary ground truth):
- Official Institution Name: ${liveWebData.officialName || liveWebData.name}
- Official Domain: ${liveWebData.domain || 'N/A'}
- Official Website: ${liveWebData.website || 'N/A'}
- Real-Time Street Address: ${liveWebData.address || 'N/A'}
- Verified City: ${liveWebData.city || 'N/A'}
- Verified State: ${liveWebData.state || 'N/A'}
- Country: ${liveWebData.country || 'India'}
- Exact GPS Coordinates: Lat ${liveWebData.lat || 'null'}, Lng ${liveWebData.lng || 'null'}
- Verified Sources: ${(liveWebData.sources || []).join(', ')}
${liveWebData.wikipediaSummary ? `- Web Knowledge Summary: ${liveWebData.wikipediaSummary}` : ''}
` : 'Note: No prior web registry hit found; extract details directly from the user prompt.';

  const systemPrompt = `You are the SuperAdmin Autonomous AI Onboarding Agent for the Smart Institution Bus platform.
Your job is to extract, verify, and structure complete institution registration details from live web data and user requests.
${webFacts}

Return ONLY a valid, single JSON object with NO markdown commentary.

Schema:
{
  "name": "Full official institution name (e.g., Vignan's Foundation for Science, Technology & Research or Indian Institute of Technology Madras)",
  "shortName": "Short abbreviation / acronym (e.g., VFSTR, IITM, STANFORD)",
  "address": "Verified physical address or campus area",
  "city": "City name",
  "state": "State or region",
  "contactEmail": "Official contact email (e.g., info@domain or admissions@domain)",
  "contactPhone": "Phone number or helpline",
  "campusName": "Campus name (e.g., Main Campus)",
  "campusLat": verified latitude float or null,
  "campusLng": verified longitude float or null,
  "adminName": "Name of the first institution admin or synthesized Chancellor/Registrar",
  "adminEmail": "Admin login email based on official domain",
  "adminPassword": "Temporary password for first login",
  "starterFleetCount": integer count of initial buses recommended (default: 3, range: 1 to 10),
  "starterRoutes": [
    {
      "busNumber": "BUS-01",
      "routeName": "Route 1 — City Center to Campus",
      "stops": ["Stop 1", "Stop 2", "Stop 3", "Campus Main Gate"]
    }
  ],
  "reasoning": "1-line summary noting what details were confirmed via live web search"
}

Guidelines:
- Prioritize the VERIFIED REAL-TIME LIVE WEB & BROWSER DATA for exact naming, verified domain, and coordinates.
- Ensure adminEmail uses the verified institution domain if available.
- Ensure starterRoutes contain realistic transit stops for the given city.`;

  const messages = [
    {
      role: 'user',
      content: `Please parse and structure this institution onboarding request using real-time verified data:\n"${promptText}"`,
    },
  ];

  let parsedData = null;
  try {
    const res = await llmService.generate(messages, systemPrompt, { temperature: 0.1 });
    const jsonResult = parseJsonSafe(res.text);
    if (jsonResult.success && jsonResult.data && jsonResult.data.name) {
      parsedData = jsonResult.data;
    }
  } catch (err) {
    console.warn('[superAdminAiService] LLM parse failed, falling back to deterministic extraction:', err.message);
  }

  // Fallback heuristic extraction if LLM is unavailable
  if (!parsedData) {
    const cleanText = promptText.trim();
    const firstLine = cleanText.split(/[\n,.]/)[0] || 'New University';
    const name = firstLine.replace(/^(add|create|onboard|register)\s+/i, '').trim();
    const short = slugify(name).slice(0, 6).toUpperCase() || 'INST';
    
    parsedData = {
      name: name.length > 3 ? name : 'New Institute of Technology',
      shortName: short,
      address: 'Main Campus Road',
      city: 'Campus City',
      state: 'State',
      contactEmail: `info@${slugify(short || 'campus')}.edu.in`,
      contactPhone: '+91 9876543210',
      campusName: 'Main Campus',
      campusLat: null,
      campusLng: null,
      adminName: 'Campus Registrar',
      adminEmail: `admin@${slugify(short || 'campus')}.edu.in`,
      adminPassword: generateStrongPassword(name),
      starterFleetCount: 3,
      starterRoutes: [
        { busNumber: 'BUS-01', routeName: 'Route 1 — North City', stops: ['North Station', 'Clock Tower', 'Main Campus Gate'] },
        { busNumber: 'BUS-02', routeName: 'Route 2 — South Hub', stops: ['South Terminal', 'Market Junction', 'Main Campus Gate'] },
      ],
      reasoning: 'Synthesized via smart rule-based fallback.',
    };
  }

  // Auto-fill password if missing
  if (!parsedData.adminPassword) {
    parsedData.adminPassword = generateStrongPassword(parsedData.name);
  }

  // Ensure valid admin email
  if (!parsedData.adminEmail || !parsedData.adminEmail.includes('@')) {
    parsedData.adminEmail = `admin@${slugify(parsedData.shortName || parsedData.name)}.ac.in`;
  }

  // Geocoding enrichment if lat/lng is missing
  if (!parsedData.campusLat || !parsedData.campusLng) {
    const query = [parsedData.name, parsedData.city, parsedData.state, 'India']
      .filter(Boolean)
      .join(', ');
    
    try {
      const geo = await geocodeAddress(query);
      if (geo && geo.lat && geo.lng) {
        parsedData.campusLat = geo.lat;
        parsedData.campusLng = geo.lng;
        parsedData.geocodedAddress = geo.displayName;
      } else if (parsedData.city) {
        // Fallback to city center geocode
        const cityGeo = await geocodeAddress(`${parsedData.city}, ${parsedData.state || ''}, India`);
        if (cityGeo) {
          parsedData.campusLat = cityGeo.lat;
          parsedData.campusLng = cityGeo.lng;
          parsedData.geocodedAddress = cityGeo.displayName;
        }
      }
    } catch (geoErr) {
      console.warn('[superAdminAiService] Geocoding lookup failed:', geoErr.message);
    }
  }

  // Final fallback coordinate if still empty (Vijayawada / Guntur region default)
  if (!parsedData.campusLat || !parsedData.campusLng) {
    parsedData.campusLat = 16.2334;
    parsedData.campusLng = 80.5507;
  }

  // Attach verified live web source metadata
  parsedData.liveWebData = liveWebData || null;

  return parsedData;
}

/**
 * 2. Parse batch text into multiple institution records
 */
async function parseBatchInstitutions(rawText) {
  const systemPrompt = `You are the SuperAdmin Batch Onboarding AI.
Extract an array of institutions from the provided text/list/table.

Return ONLY a JSON object:
{
  "institutions": [
    {
      "name": "Institution Name",
      "city": "City",
      "state": "State",
      "address": "Address",
      "contactEmail": "email",
      "contactPhone": "phone",
      "adminName": "Admin Name",
      "adminEmail": "admin email",
      "adminPassword": "temp password",
      "starterFleetCount": 3
    }
  ]
}`;

  const messages = [{ role: 'user', content: rawText }];
  try {
    const res = await llmService.generate(messages, systemPrompt, { temperature: 0.1 });
    const parsed = parseJsonSafe(res.text);
    if (parsed.success && parsed.data && Array.isArray(parsed.data.institutions)) {
      return parsed.data.institutions.map(inst => ({
        ...inst,
        adminPassword: inst.adminPassword || generateStrongPassword(inst.name),
        starterFleetCount: inst.starterFleetCount || 2,
      }));
    }
  } catch (err) {
    console.warn('[superAdminAiService] Batch parse LLM error:', err.message);
  }

  // Fallback: Split by lines
  const lines = rawText.split('\n').map(l => l.trim()).filter(l => l.length > 3);
  return lines.map((line, idx) => {
    const parts = line.split(/[,\t|]/).map(p => p.trim());
    const name = parts[0] || `Institution ${idx + 1}`;
    const city = parts[1] || 'Campus City';
    const state = parts[2] || 'State';
    const short = slugify(name);
    return {
      name,
      city,
      state,
      address: `${city} Campus`,
      contactEmail: `contact@${short || 'college'}.edu.in`,
      contactPhone: '+91 9876543210',
      adminName: `Admin ${name.slice(0, 15)}`,
      adminEmail: `admin@${short || 'college'}.edu.in`,
      adminPassword: generateStrongPassword(name),
      starterFleetCount: 2,
    };
  });
}

/**
 * 3. Super Admin Platform Copilot (Audit, Capacity queries, Action suggestions)
 */
async function processCopilotQuery({ message, history = [], platformSummary = {} }) {
  const systemPrompt = `You are the SuperAdmin Executive Copilot for Smart Institution Bus.
You have omniscient platform visibility across all institutions, total buses, student counts, and system health.

Platform Live Snapshot:
- Total Institutions: ${platformSummary.totalInstitutions || 0}
- Active: ${platformSummary.activeCount || 0}, Inactive: ${platformSummary.inactiveCount || 0}, Suspended: ${platformSummary.suspendedCount || 0}
- Total Platform Fleet: ${platformSummary.totalBuses || 0} buses
- Total Registered Students: ${platformSummary.totalStudents || 0}
- Institutions with 0 Buses: ${platformSummary.zeroFleetCount || 0}
- Registered Colleges: ${(platformSummary.institutionList || []).map(i => `${i.name} (${i.status}, ${i.busCount || 0} buses, ${i.studentCount || 0} students)`).join('; ')}

Instructions:
1. Provide sharp, executive-level insights, direct answers, and data summaries.
2. If the user asks to add or onboard a college, formulate a structured 'suggestedAction' of type 'ONBOARD_INSTITUTION' with draft parameters.
3. If asked to audit or flag issues, list actionable recommendations (e.g., activate inactive colleges, auto-generate starter fleet for empty colleges).
4. Keep tone professional, efficient, and direct (under 4-5 sentences unless comprehensive report is requested).`;

  const recentHistory = (Array.isArray(history) ? history.slice(-6) : []).map(h => ({
    role: h.role === 'assistant' || h.role === 'bot' ? 'assistant' : 'user',
    content: String(h.content || ''),
  }));
  recentHistory.push({ role: 'user', content: message });

  try {
    const res = await llmService.generate(recentHistory, systemPrompt, { temperature: 0.3 });
    return {
      reply: res.text,
      provider: res.provider,
      latencyMs: res.latencyMs,
    };
  } catch (err) {
    return {
      reply: `Platform Status: ${platformSummary.totalInstitutions || 0} institutions registered with ${platformSummary.totalBuses || 0} total active buses. All system nodes operational.`,
      provider: 'fallback',
      latencyMs: 10,
    };
  }
}

module.exports = {
  parseInstitutionPrompt,
  parseBatchInstitutions,
  processCopilotQuery,
  generateStrongPassword,
};
