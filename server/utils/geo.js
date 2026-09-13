/**
 * geo.js — Shared geospatial utilities for Vignan LARA campus transit.
 * Imported by: routes/buses.js, routes/allocation.js, routes/optimizer.js
 */

// ── Expanded bounding box — covers all routes to Vignan LARA ─────────────────
// NW: Narasaraopeta (16.22°N, 80.06°E) → SE: Bapatla/Repalle (15.89°N, 80.83°E)
const CANVAS_W = 800, CANVAS_H = 480;
const GEO = { topLat: 16.6000, botLat: 15.8000, leftLng: 79.6000, rightLng: 81.0000 };

/** Convert GPS lat/lng to canvas x/y */
const gpsToCanvas = (lat, lng) => ({
  x: Math.round(((lng - GEO.leftLng)  / (GEO.rightLng - GEO.leftLng)) * CANVAS_W),
  y: Math.round(((lat - GEO.topLat)   / (GEO.botLat   - GEO.topLat)) * CANVAS_H),
});

// ── Real GPS coordinates for stops on routes to Vignan LARA (Vadlamudi) ──────
// Sources: Wikipedia, OpenStreetMap, latlong.net
const STOP_COORDS = {
  'Vignan LARA — Main Campus':     { lat: 16.2356, lng: 80.5605 },
  'VLITS Main Gate':               { lat: 16.2360, lng: 80.5600 },
  'Hostel Block — VLITS':          { lat: 16.2350, lng: 80.5610 },
  'Vadlamudi Bus Stand':           { lat: 16.2370, lng: 80.5580 },
  'Vadlamudi Junction':            { lat: 16.2380, lng: 80.5560 },
  'Ippatam Village':               { lat: 16.2500, lng: 80.5500 },
  'Guntur RTC Complex':            { lat: 16.3070, lng: 80.4370 },
  'Brodipet Stop':                 { lat: 16.2890, lng: 80.4780 },
  'Arundelpet Junction':           { lat: 16.3040, lng: 80.4560 },
  'Guntur Highway Gate':           { lat: 16.2950, lng: 80.4700 },
  'Nallapadu Gate':                { lat: 16.2680, lng: 80.5050 },
  'Chebrolu Bus Stand':            { lat: 16.2100, lng: 80.5240 },
  'Chebrolu Cross Roads':          { lat: 16.2110, lng: 80.5250 },
  'Thullur Village':               { lat: 16.2200, lng: 80.5380 },
  'Tenali Bus Stand':              { lat: 16.2400, lng: 80.6440 },
  'Tenali Railway Station Stop':   { lat: 16.2440, lng: 80.6400 },
  'Tenali Road Stop':              { lat: 16.2390, lng: 80.6450 },
  'Pedaparupudi Junction':         { lat: 16.2420, lng: 80.6100 },
  'Kollipara Village Stop':        { lat: 16.2300, lng: 80.5900 },
  'Kolluru Village':               { lat: 16.2350, lng: 80.6300 },
  'Amaravati Capital Stop':        { lat: 16.5165, lng: 80.5159 },
  'Undavalli Junction':            { lat: 16.4890, lng: 80.5940 },
  'Tadepalli Gate':                { lat: 16.4820, lng: 80.6020 },
  'Mangalagiri Bypass':            { lat: 16.4300, lng: 80.5580 },
  'Narasaraopeta Bus Stand':       { lat: 16.2253, lng: 80.0655 },
  'Sattenapalli Junction':         { lat: 16.3916, lng: 80.1511 },
  'Piduguralla Stop':              { lat: 16.4730, lng: 79.8870 },
  'Vinukonda Road Stop':           { lat: 16.0539, lng: 79.7366 },
  'Bapatla Bus Stand':             { lat: 15.8966, lng: 80.4604 },
  'Bapatla Railway Station Stop':  { lat: 15.9010, lng: 80.4580 },
  'Cherukupalli Junction':         { lat: 16.0500, lng: 80.3900 },
  'Repalle Bus Stand':             { lat: 16.0170, lng: 80.8280 },
  'Karlapalem Stop':               { lat: 16.0700, lng: 80.6900 },
  'Nizampatnam Road Stop':         { lat: 15.9030, lng: 80.6770 },
  'Ponnuru Bus Stand':             { lat: 16.0655, lng: 80.5520 },
  'Muppalla Village':              { lat: 16.1500, lng: 80.5700 },
  'Bhattiprolu Stop':              { lat: 16.1050, lng: 80.5850 },
  'Gollapudi Bus Stop':            { lat: 16.5000, lng: 80.5720 },
  'Vijayawada Bypass':             { lat: 16.5150, lng: 80.6000 },
  'Kankipadu Road Stop':           { lat: 16.4300, lng: 80.6500 },
};

/**
 * Haversine great-circle distance in km between two {lat, lng} objects.
 * @param {{ lat: number, lng: number }} a
 * @param {{ lat: number, lng: number }} b
 * @returns {number} distance in km
 */
const haversineKm = (a, b) => {
  const R    = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const s    = Math.sin(dLat / 2) ** 2 +
               Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) *
               Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(s));
};

/**
 * Calculate ETAs (minutes) from the bus's current GPS position to each
 * remaining stop in the route sequence.
 *
 * Improvements over simple haversine:
 *  - Road factor (1.35x): real road distance is ~35% longer than crow-flies
 *  - Dwell time: 1.5 min per intermediate stop for boarding/alighting
 *  - Speed floor: if bus reports 0 or very low speed, use 25 km/h average
 *  - Peak hour penalty: 7–9 AM adds 15% travel time (school rush)
 *
 * @param {number}   busLat        — current bus latitude
 * @param {number}   busLng        — current bus longitude
 * @param {string[]} stopSequence  — ordered array of stop names
 * @param {number}   speedKmh      — current reported speed (km/h)
 * @param {Object}   extraCoords   — optional {stopName: {lat,lng}} from DB
 * @returns {Object} map of stopName → minutes
 */
const calcStopETAs = (busLat, busLng, stopSequence, speedKmh = 30, extraCoords = {}) => {
  if (!busLat || !busLng || !stopSequence?.length) return {};

  const ROAD_FACTOR   = 1.35;   // highway road distance ≈ 35% more than straight line
  const DWELL_MINS    = 1.5;    // minutes per intermediate stop
  const MIN_SPEED     = 25;     // floor speed when bus is slow/stopped (km/h)
  const PEAK_PENALTY  = 0.15;   // 15% extra time during 7–9 AM peak

  // Use effective speed: at least MIN_SPEED, at most 60 km/h on these roads
  const effectiveSpeed = Math.min(60, Math.max(MIN_SPEED, speedKmh || MIN_SPEED));

  // Peak hour check (7:00–9:00 AM local time)
  const hour = new Date().getHours();
  const peakMultiplier = (hour >= 7 && hour < 9) ? (1 + PEAK_PENALTY) : 1;

  const busPos = { lat: busLat, lng: busLng };
  const etas   = {};
  let travelMins = 0;
  let prev       = busPos;

  for (let i = 0; i < stopSequence.length; i++) {
    const stopName = stopSequence[i];
    const coord    = extraCoords[stopName] || STOP_COORDS[stopName];
    if (!coord) continue;

    // Road distance = straight-line × road factor
    const segKm      = haversineKm(prev, coord) * ROAD_FACTOR;
    const segMins    = (segKm / effectiveSpeed) * 60 * peakMultiplier;
    travelMins      += segMins;

    // Add dwell time at every stop except the last (campus)
    const isLast = i === stopSequence.length - 1;
    if (!isLast) travelMins += DWELL_MINS;

    etas[stopName] = Math.max(0, Math.round(travelMins));
    prev = coord;
  }
  return etas;
};

/**
 * Nearest-neighbor route ordering + one pass of 2-opt improvement.
 * Starts at `startStop`, visits all intermediate stops, ends at campus.
 *
 * Accepts stops in two forms:
 *   - Array of stop name strings (uses STOP_COORDS lookup — legacy)
 *   - Array of { name, lat, lng } objects (dynamic coords — multi-tenant)
 *
 * @param {string[]|{name,lat,lng}[]} stops
 * @param {string} startStop — name of the first stop
 * @param {string} destination — campus stop name
 * @returns {{ ordered: string[], totalKm: number }}
 */
const nearestNeighbor2opt = (stops, startStop, destination = 'Vignan LARA — Main Campus') => {
  // Normalise: convert string array to {name,lat,lng} using STOP_COORDS fallback
  const stopObjs = stops.map(s => {
    if (typeof s === 'object' && s.lat != null && s.lng != null) return s;
    const coord = STOP_COORDS[s];
    return coord ? { name: s, lat: coord.lat, lng: coord.lng } : { name: s, lat: null, lng: null };
  });

  // Build coord lookup by name
  const coordOf = {};
  stopObjs.forEach(s => { coordOf[s.name] = s; });

  const middle = stopObjs.filter(s => s.name !== startStop && s.name !== destination);

  // Nearest-neighbor greedy tour
  let ordered = [startStop];
  const remaining = [...middle];

  while (remaining.length) {
    const last      = ordered[ordered.length - 1];
    const lastCoord = coordOf[last];
    if (!lastCoord?.lat) { ordered.push(...remaining.splice(0).map(s => s.name)); break; }

    let bestIdx = 0, bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const s = remaining[i];
      if (!s.lat) continue;
      const d = haversineKm(lastCoord, s);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0].name);
  }
  ordered.push(destination);

  // 2-opt improvement on middle segment (keep start and destination fixed)
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < ordered.length - 2; i++) {
      for (let j = i + 1; j < ordered.length - 1; j++) {
        const a = coordOf[ordered[i - 1]];
        const b = coordOf[ordered[i]];
        const c = coordOf[ordered[j]];
        const d = coordOf[ordered[j + 1]];
        if (!a?.lat || !b?.lat || !c?.lat || !d?.lat) continue;
        const before = haversineKm(a, b) + haversineKm(c, d);
        const after  = haversineKm(a, c) + haversineKm(b, d);
        if (after < before - 0.001) {
          const seg = ordered.slice(i, j + 1).reverse();
          ordered   = [...ordered.slice(0, i), ...seg, ...ordered.slice(j + 1)];
          improved  = true;
        }
      }
    }
  }

  // Total route distance
  let totalKm = 0;
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = coordOf[ordered[i]];
    const b = coordOf[ordered[i + 1]];
    if (a?.lat && b?.lat) totalKm += haversineKm(a, b);
  }

  return { ordered, totalKm: Math.round(totalKm * 100) / 100 };
};

/**
 * Compute the total route distance (km) for an ordered list of stop names.
 */
const routeTotalKm = (stopSequence) => {
  let total = 0;
  for (let i = 0; i < stopSequence.length - 1; i++) {
    const a = STOP_COORDS[stopSequence[i]];
    const b = STOP_COORDS[stopSequence[i + 1]];
    if (a && b) total += haversineKm(a, b);
  }
  return Math.round(total * 100) / 100;
};

/**
 * Determine which stops in a sequence have already been passed by the bus.
 * A stop is considered "passed" if the bus has come within `radiusM` meters of it.
 *
 * Returns the remaining (not yet passed) stop names in order.
 *
 * @param {number}   busLat     — current bus latitude
 * @param {number}   busLng     — current bus longitude
 * @param {string[]} stops      — ordered stop names
 * @param {number}   radiusM    — geofence radius in meters (default 150)
 * @returns {string[]}          — stop names not yet passed
 */
/**
 * getRemainingStops — returns stops not yet reached by the bus.
 *
 * A stop is considered "passed" if:
 *   a) The bus is within `radiusM` metres of it (geofence), OR
 *   b) It is in the `confirmedArrivals` set (driver explicitly confirmed or
 *      stopArrivedAt timestamp was recorded). This prevents GPS jitter from
 *      re-adding a stop that has already been marked as reached.
 *
 * @param {number}   busLat           — current bus latitude
 * @param {number}   busLng           — current bus longitude
 * @param {string[]} stops            — ordered stop names
 * @param {number}   radiusM          — geofence radius in metres (default 150)
 * @param {Set}      confirmedArrivals — stop names already confirmed as reached
 * @returns {string[]}                — stop names not yet passed
 */
const getRemainingStops = (busLat, busLng, stops, radiusM = 150, confirmedArrivals = new Set()) => {
  if (!busLat || !busLng || !stops?.length) return stops || [];

  const busPos = { lat: busLat, lng: busLng };
  let lastPassedIdx = -1;

  for (let i = 0; i < stops.length - 1; i++) { // never mark the destination as "passed"
    // A confirmed arrival always counts as passed — even if GPS still shows us nearby
    if (confirmedArrivals.has(stops[i])) {
      lastPassedIdx = i;
      continue;
    }
    const coord = STOP_COORDS[stops[i]];
    if (!coord) continue;
    const distM = haversineKm(busPos, coord) * 1000;
    if (distM <= radiusM) {
      lastPassedIdx = i;
    }
  }

  // Return everything after the last passed stop (confirmed or geofenced)
  return stops.slice(lastPassedIdx + 1);
};

module.exports = {
  STOP_COORDS,
  gpsToCanvas,
  haversineKm,
  calcStopETAs,
  nearestNeighbor2opt,
  routeTotalKm,
  getRemainingStops,
  CANVAS_W,
  CANVAS_H,
  GEO,
};
