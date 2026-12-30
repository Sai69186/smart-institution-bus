/**
 * allocation.js — Demand-Aware Geo-Clustered Bus Allocation  (v2 — NOVEL FEATURE)
 *
 * ═══════════════════════════════════════════════════════════════════════════════
 * NOVELTY:  Most institution-bus systems assign students to pre-defined static
 * routes.  This module does the opposite:
 *
 *   1. DEMAND HEAT-MAP  — counts how many students board at every stop.
 *   2. WEIGHTED K-MEANS — clusters boarding stops in GPS space, where each stop
 *      is weighted by its student-demand so high-demand stops pull cluster
 *      centroids toward them (not just geographic centres).
 *   3. CLUSTER ISOLATION — each cluster is assigned exactly one bus (route
 *      isolation), so no two buses compete for the same geographic zone.
 *   4. CAPACITY-AWARE OVERFLOW  — if a cluster's demand exceeds one bus, the
 *      algorithm splits the cluster or redistributes to the nearest under-loaded
 *      bus in an adjacent cluster.
 *   5. OPTIMAL STOP ORDERING — once students are clustered, the stops in each
 *      cluster are TSP-ordered (nearest-neighbour + 2-opt) finishing at campus,
 *      and that sequence is written back to the bus document.
 *   6. SILHOUETTE SCORE  — returned in the API response so the admin can see
 *      how well-separated the clusters are (cluster quality metric).
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 * Endpoints
 * ─────────
 * POST /api/allocation/preview          — dry-run classic algorithm (legacy)
 * POST /api/allocation/run              — classic algorithm + save (legacy)
 * GET  /api/allocation/summary          — current allocation snapshot (legacy)
 *
 * GET  /api/allocation/clusters         — NEW: analyse & return cluster plan
 * POST /api/allocation/clusters/run     — NEW: cluster-allocate + save to DB
 * PUT  /api/buses/:busNumber/route      — NEW: assign cluster stop-sequence
 */

const express      = require('express');
const Student      = require('../models/Student');
const Bus          = require('../models/Bus');
const BoardingStop = require('../models/BoardingStop');
const { protect, adminOnly, tenantScope } = require('../middleware/auth');
const { STOP_COORDS, haversineKm } = require('../utils/geo');

const router = express.Router();

// ─────────────────────────────────────────────────────────────────────────────
// SECTION A — SHARED GEOSPATIAL UTILITIES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Weighted centroid of a set of stops.
 * weight = studentCount (demand). Each stop pulls centroid proportionally to
 * how many students board there. Stops with no coords are skipped.
 */
const weightedCentroid = (stops) => {
  let wLat = 0, wLng = 0, totalW = 0;
  for (const s of stops) {
    if (s.lat == null || s.lng == null) continue;
    const w = Math.max(1, s.studentCount || 1); // minimum weight 1 to avoid /0
    wLat   += s.lat * w;
    wLng   += s.lng * w;
    totalW += w;
  }
  if (totalW === 0) return null;
  return { lat: wLat / totalW, lng: wLng / totalW };
};

/**
 * Nearest-Neighbour + 2-opt route ordering.
 * Starts from the farthest stop from campus (the natural start of the route)
 * and visits all intermediate stops before arriving at campus.
 *
 * Returns ordered array of stop objects.
 */
const orderStopsNN2opt = (stops, campus) => {
  if (stops.length === 0) return [];
  if (stops.length === 1) return [stops[0]];

  // Exclude campus from the travelling list (it's always the endpoint)
  const midStops = stops.filter(s => s.name !== campus.name && s.lat != null);
  if (midStops.length === 0) return [campus];

  // Start from the stop farthest from campus (bus picks up there first)
  midStops.sort((a, b) =>
    haversineKm(b, campus) - haversineKm(a, campus)
  );

  // Demand-weighted NN construction (high-demand stops served earlier to reduce student wait)
  const ordered = [midStops[0]];
  const remaining = midStops.slice(1);

  while (remaining.length > 0) {
    const last  = ordered[ordered.length - 1];
    let bestIdx = 0;
    let bestScore = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKm(last, remaining[i]);
      const demand = Math.max(0, remaining[i].studentCount || 0);
      const score = d / (1 + Math.log1p(demand) * 0.25);
      if (score < bestScore) { bestScore = score; bestIdx = i; }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0]);
  }

  // 2-opt improvement — strictly keeps first stop (index 0) and campus (appended at end) fixed
  const full = [...ordered, campus];
  const calcObj = (seq) => {
    const totDem = seq.reduce((s, x) => s + (x.studentCount || 0), 0);
    let remDem = totDem;
    let obj = 0;
    for (let k = 0; k < seq.length - 1; k++) {
      const d = haversineKm(seq[k], seq[k + 1]) * 1.35;
      remDem = Math.max(0, remDem - (seq[k].studentCount || 0));
      const demFactor = totDem > 0 ? (remDem / totDem) : 0;
      obj += d * (0.65 + 0.35 * demFactor);
    }
    return obj;
  };
  let bestObj = calcObj(full);
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 1; i < full.length - 2; i++) {
      for (let j = i + 1; j < full.length - 1; j++) {
        const cand = [
          ...full.slice(0, i),
          ...full.slice(i, j + 1).reverse(),
          ...full.slice(j + 1),
        ];
        const candObj = calcObj(cand);
        if (candObj < bestObj - 0.001) {
          full.splice(0, full.length, ...cand);
          bestObj = candObj;
          improved = true;
        }
      }
    }
  }

  return full;
};

/**
 * Silhouette score for clustering quality.
 * Range [-1, +1]. Higher = better separated clusters.
 * Returns a score rounded to 2 decimals.
 */
const silhouetteScore = (stops, assignments, k) => {
  if (stops.length < 2 || k < 2) return null;

  let totalScore = 0;
  let counted    = 0;

  for (let i = 0; i < stops.length; i++) {
    const ci = assignments[i];
    if (stops[i].lat == null) continue;

    // a(i) = mean intra-cluster distance
    const sameCluster = stops.filter((_, j) => assignments[j] === ci && j !== i && stops[j].lat != null);
    if (sameCluster.length === 0) continue; // singleton cluster
    const a = sameCluster.reduce((sum, s) => sum + haversineKm(stops[i], s), 0) / sameCluster.length;

    // b(i) = minimum mean inter-cluster distance across other clusters
    let b = Infinity;
    for (let c = 0; c < k; c++) {
      if (c === ci) continue;
      const otherCluster = stops.filter((_, j) => assignments[j] === c && stops[j].lat != null);
      if (otherCluster.length === 0) continue;
      const d = otherCluster.reduce((sum, s) => sum + haversineKm(stops[i], s), 0) / otherCluster.length;
      if (d < b) b = d;
    }
    if (!isFinite(b)) continue;

    totalScore += (b - a) / Math.max(a, b);
    counted++;
  }
  return counted > 0 ? Math.round((totalScore / counted) * 100) / 100 : null;
};

// ─────────────────────────────────────────────────────────────────────────────
// SECTION B — WEIGHTED K-MEANS CLUSTERING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run weighted K-Means on an array of stops.
 *
 * Each stop:  { name, lat, lng, studentCount }
 * Weight   :  studentCount — higher-demand stops attract centroids more strongly.
 *
 * Returns:
 *   clusters  — Array[k] of { centroid:{lat,lng}, stops[], totalStudents, clusterIdx }
 *   assignments — Array[n] of cluster index for each stop
 *
 * Algorithm:
 *   1. K-Means++ seeding (demand-weighted first centroid selection)
 *   2. Up to maxIter assignment + weighted-centroid-update steps
 *   3. Stops with no GPS coordinates are put in the nearest cluster by name fallback
 */
const weightedKMeans = (stops, k, maxIter = 50) => {
  const validStops = stops.filter(s => s.lat != null && s.lng != null);
  if (validStops.length === 0 || k <= 0) return { clusters: [], assignments: new Array(stops.length).fill(0) };

  // Clamp k to number of valid stops
  k = Math.min(k, validStops.length);

  // Multi-restart (5 runs) — return the lowest demand-weighted WCSS solution for stability
  let bestResult = null;
  let bestWcss   = Infinity;
  const restarts = k <= 1 ? 1 : 5;

  for (let run = 0; run < restarts; run++) {
    // ── K-Means++ seeding ─────────────────────────────────────────────────────
    const centroids = [];
    const byDemand  = [...validStops].sort((a, b) => (b.studentCount || 0) - (a.studentCount || 0));
    centroids.push({ lat: byDemand[0].lat, lng: byDemand[0].lng });

    while (centroids.length < k) {
      const dists = validStops.map(s => {
        const minD = Math.min(...centroids.map(c => haversineKm(s, c)));
        return minD * minD * Math.max(1, s.studentCount || 1);
      });
      const total = dists.reduce((a, b) => a + b, 0);
      let r = Math.random() * total;
      let chosen = 0;
      for (let i = 0; i < dists.length; i++) {
        r -= dists[i];
        if (r <= 0) { chosen = i; break; }
      }
      centroids.push({ lat: validStops[chosen].lat, lng: validStops[chosen].lng });
    }

    // ── Iterative assignment + weighted centroid update ───────────────────────
    const assignments = new Array(stops.length).fill(0);
    let changed = true;
    let iter    = 0;

    while (changed && iter < maxIter) {
      changed = false;
      iter++;

      for (let i = 0; i < stops.length; i++) {
        const s = stops[i];
        if (s.lat == null) continue;
        let bestC = 0, bestD = Infinity;
        for (let c = 0; c < centroids.length; c++) {
          const d = haversineKm(s, centroids[c]);
          if (d < bestD) { bestD = d; bestC = c; }
        }
        if (assignments[i] !== bestC) { assignments[i] = bestC; changed = true; }
      }

      for (let c = 0; c < k; c++) {
        const clusterStops = stops.filter((_, i) => assignments[i] === c && stops[i].lat != null);
        const newCentroid  = weightedCentroid(clusterStops);
        if (newCentroid) centroids[c] = newCentroid;
      }
    }

    // Evaluate demand-weighted WCSS
    let wcss = 0;
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      if (s.lat == null) continue;
      const d = haversineKm(s, centroids[assignments[i]]);
      wcss += d * d * Math.max(1, s.studentCount || 1);
    }

    if (wcss < bestWcss) {
      bestWcss = wcss;
      bestResult = { assignments, centroids, iter };
    }
  }

  const { assignments, centroids, iter } = bestResult;

  // Assign GPS-less stops to nearest centroid (fallback — they still board)
  for (let i = 0; i < stops.length; i++) {
    if (stops[i].lat != null) continue;
    // If the stop name exists in STOP_COORDS, use that for assignment
    const coord = STOP_COORDS[stops[i].name];
    if (coord) {
      let bestC = 0, bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d = haversineKm(coord, centroids[c]);
        if (d < bestD) { bestD = d; bestC = c; }
      }
      assignments[i] = bestC;
    }
    // else: leave in cluster 0 (overflow)
  }

  // Build cluster objects
  const clusters = centroids.map((centroid, ci) => {
    const clusterStops = stops.filter((_, i) => assignments[i] === ci);
    return {
      clusterIdx:    ci,
      centroid,
      stops:         clusterStops,
      totalStudents: clusterStops.reduce((sum, s) => sum + (s.studentCount || 0), 0),
    };
  });

  return { clusters, assignments, centroids, iterations: iter };
};

// ─────────────────────────────────────────────────────────────────────────────
// SECTION C — OPTIMAL K AUTO-SELECTION
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find the best K (number of buses/clusters) using the Elbow method.
 * Computes WCSS (within-cluster sum of squares, demand-weighted) for
 * K = 1..maxK and returns the K at the "elbow" point — where marginal
 * improvement drops below a threshold.
 *
 * Falls back to ceil(totalStudents / avgBusCapacity) if elbow is unclear.
 */
const autoSelectK = (stops, buses) => {
  const validStops    = stops.filter(s => s.lat != null && s.lng != null && s.studentCount > 0);
  const totalStudents = stops.reduce((s, x) => s + (x.studentCount || 0), 0);
  const avgCap        = buses.length > 0
    ? buses.reduce((s, b) => s + (b.capacity || 40), 0) / buses.length
    : 40;

  const maxK = Math.min(buses.length, validStops.length, 10);
  if (maxK <= 1) return 1;

  // Demand-weighted WCSS for a clustering result
  const wcss = (clusters) =>
    clusters.reduce((total, cl) => {
      if (!cl.centroid) return total;
      return total + cl.stops.reduce((sum, s) => {
        if (s.lat == null) return sum;
        const d = haversineKm(s, cl.centroid);
        return sum + d * d * Math.max(1, s.studentCount || 1);
      }, 0);
    }, 0);

  const scores = [];
  for (let k = 1; k <= maxK; k++) {
    const { clusters } = weightedKMeans(validStops, k, 30);
    scores.push({ k, wcss: wcss(clusters) });
  }

  // Find elbow: largest second-derivative drop in WCSS
  if (scores.length >= 3) {
    let bestK = scores[0].k;
    let maxDrop = -Infinity;
    for (let i = 1; i < scores.length - 1; i++) {
      const drop = (scores[i - 1].wcss - scores[i].wcss) - (scores[i].wcss - scores[i + 1].wcss);
      if (drop > maxDrop) { maxDrop = drop; bestK = scores[i].k; }
    }
    return bestK;
  }

  // Fallback: capacity-based
  return Math.max(1, Math.min(maxK, Math.ceil(totalStudents / avgCap)));
};

// ─────────────────────────────────────────────────────────────────────────────
// SECTION D — DEMAND-AWARE CLUSTER ALLOCATION PLAN
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Full cluster allocation plan (no DB writes).
 *
 * Steps:
 *  1. Build demand map: stop → studentCount from DB students
 *  2. Merge with BoardingStop coordinates (DB-first, STOP_COORDS fallback)
 *  3. Auto-select K or use provided K
 *  4. Run weighted K-Means
 *  5. Sort stops within each cluster by haversine from campus (route order)
 *  6. Assign one bus per cluster (most-capacity-remaining bus chosen)
 *  7. Handle overflow: students whose cluster bus is full overflow to adjacent
 *  8. Compute silhouette score
 *  9. Return enriched plan with per-cluster route, metrics, bus assignments
 *
 * @param {Array} students       — Student documents
 * @param {Array} buses          — Bus documents
 * @param {Array} boardingStops  — BoardingStop documents (may be empty)
 * @param {Object} institution   — { campusLat, campusLng, campusName } (optional)
 * @param {number} [forcedK]     — override auto-K if provided
 * @returns {Object}             — full cluster plan
 */
const computeClusterPlan = (students, buses, boardingStops, institution, forcedK) => {
  // ── 1. Demand map: stop name → student count ─────────────────────────────
  const demandMap = {};
  for (const s of students) {
    if (!s.pickupPoint) continue;
    demandMap[s.pickupPoint] = (demandMap[s.pickupPoint] || 0) + 1;
  }

  // ── 2. Build enriched stop list ───────────────────────────────────────────
  // Union of: stops referenced by students + stops in bus sequences + BoardingStop docs
  const stopNames = new Set([
    ...Object.keys(demandMap),
    ...buses.flatMap(b => b.stopSequence || []),
    ...boardingStops.map(b => b.name),
  ]);

  // Resolve coordinates (DB > STOP_COORDS)
  const dbCoordMap = {};
  boardingStops.forEach(b => {
    if (b.lat && b.lng) dbCoordMap[b.name] = { lat: b.lat, lng: b.lng };
  });

  const campusName = institution?.campusName || 'Vignan LARA — Main Campus';
  const campusCoord = (institution?.campusLat && institution?.campusLng)
    ? { lat: institution.campusLat, lng: institution.campusLng }
    : (dbCoordMap[campusName] || STOP_COORDS[campusName] || { lat: 16.2356, lng: 80.5605 });
  const campusStop = { name: campusName, lat: campusCoord.lat, lng: campusCoord.lng, studentCount: 0 };

  const allStops = [...stopNames]
    .filter(name => name !== campusName)   // campus is the destination, not a pickup
    .map(name => {
      const coord = dbCoordMap[name] || STOP_COORDS[name];
      return {
        name,
        lat:          coord?.lat ?? null,
        lng:          coord?.lng ?? null,
        studentCount: demandMap[name] || 0,
      };
    })
    .filter(s => s.studentCount > 0 || s.lat != null); // keep GPS-known stops even if empty today

  // Stops that have demand but no GPS coords — we cannot cluster them reliably
  const noCoordStops = allStops.filter(s => s.lat == null);

  // ── 3. Auto-select K ──────────────────────────────────────────────────────
  const k = (forcedK && forcedK > 0 && forcedK <= buses.length)
    ? forcedK
    : autoSelectK(allStops, buses);

  // ── 4. Weighted K-Means ───────────────────────────────────────────────────
  const { clusters, assignments, iterations } = weightedKMeans(allStops, k, 60);

  // ── 5. Sort stops within each cluster (nearest-neighbour + 2-opt, road factor + ETA) ─
  const hour = new Date().getHours();
  const isPeak = (hour >= 7 && hour < 10) || (hour >= 16 && hour < 19);
  const trafficFactor = isPeak ? 1.2 : 1.05;
  const orderedClusters = clusters.map(cl => {
    const ordered = orderStopsNN2opt(cl.stops, campusStop);
    const rawKm = ordered.reduce((total, stop, i) => {
      if (i === 0) return total;
      const prev = ordered[i - 1];
      if (prev.lat == null || stop.lat == null) return total;
      return total + haversineKm(prev, stop);
    }, 0);
    const routeKm = rawKm * 1.35; // road distance factor
    const dwellMins = ordered.slice(0, -1).reduce((s, st) => s + Math.max(0.5, 0.5 + (st.studentCount || 0) * 0.2), 0);
    const estimatedEtaMins = Math.round(((routeKm * trafficFactor) / 30) * 60 + dwellMins);
    return {
      ...cl,
      orderedStops: ordered,
      routeKm: Math.round(routeKm * 100) / 100,
      trafficFactor,
      estimatedEtaMins,
    };
  });

  // ── 6. Assign one bus per cluster (most-capacity bus gets highest-demand cluster) ─
  // Sort clusters by totalStudents desc, buses by capacity desc
  const sortedClusters = [...orderedClusters].sort((a, b) => b.totalStudents - a.totalStudents);
  const sortedBuses    = [...buses].sort((a, b) => (b.capacity || 40) - (a.capacity || 40));

  const clusterBusMap = {}; // clusterIdx → bus
  const assignedBuses = new Set();

  for (let i = 0; i < sortedClusters.length; i++) {
    const cl      = sortedClusters[i];
    const bus     = sortedBuses.find(b => !assignedBuses.has(b.busNumber));
    if (!bus) break;
    clusterBusMap[cl.clusterIdx] = bus;
    assignedBuses.add(bus.busNumber);
  }

  // ── 7. Assign students to buses (with overflow) ───────────────────────────
  const seatUsed    = {};
  buses.forEach(b => { seatUsed[b.busNumber] = 0; }); // fresh seats (plan allocates from 0)

  const allocated       = [];
  const overflowStudents = [];

  for (const student of students) {
    const stop = student.pickupPoint;
    if (!stop) {
      overflowStudents.push({ studentId: student.studentId, name: student.name, reason: 'No pickup point' });
      continue;
    }

    // Find which cluster this stop belongs to
    const stopIdx = allStops.findIndex(s => s.name === stop);
    const ci      = stopIdx >= 0 ? assignments[stopIdx] : -1;
    const bus     = ci >= 0 ? clusterBusMap[ci] : null;

    if (bus && seatUsed[bus.busNumber] < (bus.capacity || 40)) {
      seatUsed[bus.busNumber]++;
      allocated.push({
        studentId:        student.studentId,
        name:             student.name,
        stop,
        busNumber:        bus.busNumber,
        route:            bus.route || `Cluster-${ci + 1} Route`,
        clusterIdx:       ci,
        allocationMethod: 'cluster-match',
      });
    } else {
      // Overflow: find nearest bus with space
      const stopCoord = dbCoordMap[stop] || STOP_COORDS[stop];
      const nearestBus = buses
        .filter(b => seatUsed[b.busNumber] < (b.capacity || 40))
        .map(b => {
          const bc = b.startingLat ? { lat: b.startingLat, lng: b.startingLng } : null;
          const d  = (stopCoord && bc) ? haversineKm(stopCoord, bc) : 999;
          return { bus: b, d };
        })
        .sort((a, b) => a.d - b.d)[0]?.bus;

      if (nearestBus) {
        seatUsed[nearestBus.busNumber]++;
        allocated.push({
          studentId:        student.studentId,
          name:             student.name,
          stop,
          busNumber:        nearestBus.busNumber,
          route:            nearestBus.route || `Overflow → ${nearestBus.busNumber}`,
          clusterIdx:       ci,
          allocationMethod: 'overflow-nearest',
        });
      } else {
        overflowStudents.push({
          studentId: student.studentId,
          name:      student.name,
          stop,
          reason:    'All buses full',
        });
      }
    }
  }

  // ── 8. Silhouette score ───────────────────────────────────────────────────
  const silhouette = silhouetteScore(allStops, assignments, k);

  // ── 9. Build per-cluster detail ───────────────────────────────────────────
  const perCluster = orderedClusters.map(cl => {
    const bus = clusterBusMap[cl.clusterIdx];
    const assignedStudents = allocated.filter(a => a.clusterIdx === cl.clusterIdx);
    return {
      clusterIdx:     cl.clusterIdx,
      centroid:       cl.centroid,
      stops:          cl.orderedStops.map(s => s.name),
      stopDetails:    cl.orderedStops.map(s => ({
        name:         s.name,
        lat:          s.lat,
        lng:          s.lng,
        studentCount: s.studentCount,
      })),
      totalStudents:    cl.totalStudents,
      routeKm:          cl.routeKm,
      trafficFactor:    cl.trafficFactor,
      estimatedEtaMins: cl.estimatedEtaMins,
      assignedBus:      bus ? { busNumber: bus.busNumber, route: bus.route, capacity: bus.capacity } : null,
      seatUsed:         bus ? seatUsed[bus.busNumber] : 0,
      overflowCount:    overflowStudents.filter(u =>
        cl.stops.some(s => s.name === u.stop)
      ).length,
      students:         assignedStudents,
    };
  });

  // Per-bus summary
  const perBus = buses.map(b => {
    const count = allocated.filter(a => a.busNumber === b.busNumber).length;
    const cl    = orderedClusters.find(c => clusterBusMap[c.clusterIdx]?.busNumber === b.busNumber);
    return {
      busNumber:    b.busNumber,
      route:        b.route,
      capacity:     b.capacity || 40,
      assigned:     count,
      loadPct:      b.capacity > 0 ? Math.round((count / b.capacity) * 100) : 0,
      clusterIdx:   cl ? cl.clusterIdx : null,
      stopSequence: cl ? cl.orderedStops.map(s => s.name) : [],
      students:     allocated.filter(a => a.busNumber === b.busNumber).map(a => ({
        studentId: a.studentId, name: a.name, stop: a.stop,
      })),
    };
  });

  return {
    k,
    iterations,
    silhouette,
    noCoordStops: noCoordStops.map(s => s.name),
    perCluster,
    perBus,
    allocated,
    unallocated: overflowStudents,
    summary: {
      totalStudents:    students.length,
      allocatedCount:   allocated.length,
      unallocatedCount: overflowStudents.length,
      busesUsed:        Object.keys(clusterBusMap).length,
      clustersFormed:   k,
      silhouetteScore:  silhouette,
    },
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// SECTION E — LEGACY ALGORITHM (kept for backward-compat)
// ─────────────────────────────────────────────────────────────────────────────

const computeAllocationPlan = (students, buses) => {
  const seatUsed = {};
  buses.forEach(b => { seatUsed[b.busNumber] = b.occupied || 0; });

  const perBus = {};
  buses.forEach(b => {
    perBus[b.busNumber] = { busNumber: b.busNumber, route: b.route, capacity: b.capacity, students: [] };
  });

  const allocated   = [];
  const unallocated = [];

  for (const student of students) {
    const stop = student.pickupPoint;
    if (!stop) { unallocated.push({ studentId: student.studentId, reason: 'No pickup point set' }); continue; }

    const coveringBuses = buses.filter(b =>
      Array.isArray(b.stopSequence) && b.stopSequence.includes(stop) &&
      seatUsed[b.busNumber] < b.capacity
    );

    let candidateBuses = coveringBuses;
    if (!candidateBuses.length) {
      const stopCoord = STOP_COORDS[stop];
      candidateBuses = buses
        .filter(b => seatUsed[b.busNumber] < b.capacity)
        .map(b => {
          let dist = Infinity;
          if (stopCoord && b.startingLat && b.startingLng) {
            dist = haversineKm(stopCoord, { lat: b.startingLat, lng: b.startingLng });
          } else if (stopCoord && b.stopSequence?.length) {
            const firstCoord = STOP_COORDS[b.stopSequence[0]];
            if (firstCoord) dist = haversineKm(stopCoord, firstCoord);
          }
          return { bus: b, dist };
        })
        .sort((a, z) => a.dist - z.dist)
        .slice(0, 3)
        .map(({ bus }) => bus);
    }

    if (!candidateBuses.length) {
      unallocated.push({ studentId: student.studentId, name: student.name, stop, reason: 'All buses full' });
      continue;
    }

    const chosen = candidateBuses.reduce((best, b) => {
      const remaining     = b.capacity - seatUsed[b.busNumber];
      const bestRemaining = best.capacity - seatUsed[best.busNumber];
      return remaining > bestRemaining ? b : best;
    }, candidateBuses[0]);

    seatUsed[chosen.busNumber]++;
    perBus[chosen.busNumber].students.push({
      studentId: student.studentId, name: student.name, stop,
      wasAlreadyOnRoute: chosen.stopSequence?.includes(stop) || false,
    });
    allocated.push({
      studentId:        student.studentId,
      name:             student.name,
      stop,
      busNumber:        chosen.busNumber,
      route:            chosen.route,
      allocationMethod: chosen.stopSequence?.includes(stop) ? 'route-match' : 'nearest-bus',
    });
  }

  return {
    allocated,
    unallocated,
    perBus: Object.values(perBus),
    summary: {
      totalStudents:    students.length,
      allocatedCount:   allocated.length,
      unallocatedCount: unallocated.length,
      busesUsed:        Object.values(perBus).filter(b => b.students.length > 0).length,
    },
  };
};

// ─────────────────────────────────────────────────────────────────────────────
// SECTION F — LEGACY ROUTES
// ─────────────────────────────────────────────────────────────────────────────

router.post('/preview', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const [students, buses] = await Promise.all([
      Student.find({ ...req.institutionFilter, pickupPoint: { $exists: true, $ne: '' } }),
      Bus.find(req.institutionFilter),
    ]);
    const plan = computeAllocationPlan(students, buses);
    res.json({ ...plan, saved: false });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.post('/run', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const [students, buses] = await Promise.all([
      Student.find({ ...req.institutionFilter, pickupPoint: { $exists: true, $ne: '' } }),
      Bus.find(req.institutionFilter),
    ]);
    const plan = computeAllocationPlan(students, buses);
    const now  = new Date();

    const bulkOps = plan.allocated.map(({ studentId, busNumber, route, allocationMethod }) => ({
      updateOne: {
        filter: { studentId, ...req.institutionFilter },
        update: { $set: { assignedBus: busNumber, assignedRoute: route || '', allocatedAt: now, allocationMethod } },
      },
    }));
    if (bulkOps.length) await Student.bulkWrite(bulkOps);

    if (plan.unallocated.length) {
      const ids = plan.unallocated.map(u => u.studentId);
      await Student.updateMany(
        { studentId: { $in: ids }, ...req.institutionFilter },
        { $set: { assignedBus: '', assignedRoute: '', allocationMethod: 'unallocated', allocatedAt: now } }
      );
    }
    res.json({ ...plan, saved: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/summary', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const buses = await Bus.find(req.institutionFilter);
    const perBusData = await Promise.all(
      buses.map(async (b) => {
        const count = await Student.countDocuments({ ...req.institutionFilter, assignedBus: b.busNumber });
        return {
          busNumber: b.busNumber,
          route:     b.route,
          capacity:  b.capacity,
          assigned:  count,
          loadPct:   b.capacity > 0 ? Math.round((count / b.capacity) * 100) : 0,
        };
      })
    );
    const totalAssigned   = await Student.countDocuments({ ...req.institutionFilter, assignedBus: { $ne: '' } });
    const totalUnassigned = await Student.countDocuments({ ...req.institutionFilter, assignedBus: '' });
    res.json({ perBus: perBusData, totalAssigned, totalUnassigned });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// SECTION G — NEW CLUSTER ROUTES
// ─────────────────────────────────────────────────────────────────────────────

/**
 * GET /api/allocation/clusters
 * Returns the cluster analysis plan (dry-run — no DB writes).
 * Query params:
 *   k  — optional forced cluster count (1–10)
 */
router.get('/clusters', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const forcedK = req.query.k ? parseInt(req.query.k, 10) : undefined;

    const [students, buses, boardingStops, institution] = await Promise.all([
      Student.find({ ...req.institutionFilter, pickupPoint: { $exists: true, $ne: '' } }),
      Bus.find(req.institutionFilter),
      BoardingStop.find({ ...req.institutionFilter, isActive: true }),
      req.user.institutionId
        ? require('../models/Institution').findById(req.user.institutionId).select('campusLat campusLng campusName')
        : Promise.resolve(null),
    ]);

    if (buses.length === 0) {
      return res.status(400).json({ message: 'No buses registered for this institution.' });
    }
    if (students.length === 0) {
      return res.status(400).json({ message: 'No students with pickup points found.' });
    }

    const plan = computeClusterPlan(students, buses, boardingStops, institution, forcedK);
    res.json({ ...plan, saved: false });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

/**
 * POST /api/allocation/clusters/run
 * Run cluster allocation AND save:
 *   - Updates Student.assignedBus / assignedRoute / allocationMethod
 *   - Updates Bus.stopSequence / route for each cluster bus
 * Body: { k?: number }  — optional forced cluster count
 */
router.post('/clusters/run', protect, adminOnly, tenantScope, async (req, res) => {
  try {
    const forcedK = req.body.k ? parseInt(req.body.k, 10) : undefined;

    const [students, buses, boardingStops, institution] = await Promise.all([
      Student.find({ ...req.institutionFilter, pickupPoint: { $exists: true, $ne: '' } }),
      Bus.find(req.institutionFilter),
      BoardingStop.find({ ...req.institutionFilter, isActive: true }),
      req.user.institutionId
        ? require('../models/Institution').findById(req.user.institutionId).select('campusLat campusLng campusName')
        : Promise.resolve(null),
    ]);

    if (buses.length === 0)    return res.status(400).json({ message: 'No buses registered.' });
    if (students.length === 0) return res.status(400).json({ message: 'No students with pickup points.' });

    const plan = computeClusterPlan(students, buses, boardingStops, institution, forcedK);
    const now  = new Date();

    // ── 1. Update student assignments ─────────────────────────────────────
    const studentBulk = plan.allocated.map(({ studentId, busNumber, route, allocationMethod }) => ({
      updateOne: {
        filter: { studentId, ...req.institutionFilter },
        update: { $set: { assignedBus: busNumber, assignedRoute: route || '', allocatedAt: now, allocationMethod } },
      },
    }));
    if (studentBulk.length) await Student.bulkWrite(studentBulk);

    if (plan.unallocated.length) {
      const ids = plan.unallocated.map(u => u.studentId);
      await Student.updateMany(
        { studentId: { $in: ids }, ...req.institutionFilter },
        { $set: { assignedBus: '', assignedRoute: '', allocationMethod: 'unallocated', allocatedAt: now } }
      );
    }

    // ── 2. Update bus stop sequences from cluster route ───────────────────
    const busBulk = plan.perBus
      .filter(b => b.clusterIdx !== null && b.stopSequence.length > 0)
      .map(b => {
        const routeLabel = `Cluster-${b.clusterIdx + 1} Route (Auto)`;
        // Regenerate checklist from new stop sequence
        const checklist = [
          { task: 'Pre-trip safety inspection', done: false },
          { task: 'Fuel level confirmed (>30%)', done: false },
          { task: 'GPS transmitter activated',   done: false },
          ...b.stopSequence.slice(0, -1).map((s, i) => ({ task: `Stop ${i + 1} — ${s}`, done: false })),
          { task: `Destination — ${b.stopSequence[b.stopSequence.length - 1]}`, done: false },
        ];
        return {
          updateOne: {
            filter: { busNumber: b.busNumber, ...req.institutionFilter },
            update: {
              $set: {
                stopSequence:         b.stopSequence,
                route:                routeLabel,
                startingPoint:        b.stopSequence[0] || '',
                lastOptimizedAt:      now,
                totalRouteDistanceKm: plan.perCluster.find(c => c.assignedBus?.busNumber === b.busNumber)?.routeKm || null,
                driverChecklist:      checklist,
              },
            },
          },
        };
      });
    if (busBulk.length) await Bus.bulkWrite(busBulk);

    // ── 3. Update boardingStop studentCounts ─────────────────────────────
    const stopCountMap = {};
    plan.allocated.forEach(a => {
      stopCountMap[a.stop] = (stopCountMap[a.stop] || 0) + 1;
    });
    const stopBulk = Object.entries(stopCountMap).map(([name, count]) => ({
      updateOne: {
        filter: { name, ...req.institutionFilter },
        update: { $set: { studentCount: count } },
      },
    }));
    if (stopBulk.length) {
      await BoardingStop.bulkWrite(stopBulk).catch(() => {}); // non-fatal
    }

    const io = req.app.get('io');
    if (io && req.user.institutionId) {
      io.to(`institution:${req.user.institutionId}`).emit('allocation:cluster_complete', {
        allocatedCount:  plan.summary.allocatedCount,
        clustersFormed:  plan.summary.clustersFormed,
        silhouetteScore: plan.summary.silhouetteScore,
        busesUsed:       plan.summary.busesUsed,
      });
    }

    res.json({ ...plan, saved: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
