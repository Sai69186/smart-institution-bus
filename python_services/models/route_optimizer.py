"""
route_optimizer.py  —  Multi-objective, traffic- & demand-aware route optimizer (v3)

Core Idea:
  Optimize school/college bus routes jointly across THREE pillars:
    1. DISTANCE      — true road distance (haversine × road factor)
    2. TRAFFIC       — per-edge congestion multipliers (zone, weather, peak hour)
    3. STUDENT COUNT — demand-weighted minimum-latency boarding (high-demand stops
                       served earlier to minimize total student wait minutes)

All algorithms accept stops as a list of dicts:
  { "name": str, "lat": float, "lng": float, "demand"?: int, "traffic_factor"?: float }

Algorithms:
  • Nearest-Neighbor + 2-opt  (fast heuristic, multi-objective)
  • Dijkstra (Held-Karp DP)   (exact multi-objective optimum for m ≤ 14)
  • A* Search (TSP-exact)     (exact multi-objective optimum with admissible heuristic)
  • Genetic Algorithm         (adaptive population/generations, OX + tournament)
  • Q-Learning RL             (order-aware reward, signature-keyed Q-table cache)
"""

import heapq
import random
import math
import hashlib
import json
from typing import Dict, List, Tuple, Optional
import numpy as np

# Average ratio of actual road distance to straight-line haversine distance
ROAD_FACTOR = 1.35

# Default congestion zones around Guntur / Mangalagiri / Vadlamudi corridor
# (used only when traffic_avoidance=True and caller passes no custom traffic_zones)
DEFAULT_TRAFFIC_ZONES = [
    {"name": "Mangalagiri Bypass",    "lat": 16.4300, "lng": 80.5580, "radius_km": 3.5, "multiplier": 1.45},
    {"name": "Guntur Highway Gate",   "lat": 16.2950, "lng": 80.4700, "radius_km": 2.5, "multiplier": 1.30},
    {"name": "Guntur RTC Complex",    "lat": 16.2956, "lng": 80.4561, "radius_km": 2.0, "multiplier": 1.35},
    {"name": "Tenali Bus Stand",      "lat": 16.2378, "lng": 80.6464, "radius_km": 2.0, "multiplier": 1.22},
    {"name": "Vijayawada Bypass",     "lat": 16.5150, "lng": 80.6000, "radius_km": 3.0, "multiplier": 1.40},
]

# In-memory Q-table cache keyed by (route + traffic + demand) fingerprint
_ql_cache: Dict[str, np.ndarray] = {}


# ── Geometry helpers ──────────────────────────────────────────────────────────
def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    R = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlng / 2) ** 2
    )
    return R * 2 * math.asin(math.sqrt(min(1.0, max(0.0, a))))


def stop_dist(a: dict, b: dict) -> float:
    return haversine_km(a['lat'], a['lng'], b['lat'], b['lng'])


def build_dist_matrix(stops: List[dict]) -> List[List[float]]:
    """Straight-line haversine distance matrix (km)."""
    n = len(stops)
    d = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i != j:
                d[i][j] = stop_dist(stops[i], stops[j])
    return d


def build_road_matrix(raw_dist: List[List[float]], road_factor: float = ROAD_FACTOR) -> List[List[float]]:
    """Estimated road distance matrix (km)."""
    n = len(raw_dist)
    return [[raw_dist[i][j] * road_factor for j in range(n)] for i in range(n)]


def _point_to_segment_km(p_lat: float, p_lng: float,
                         a_lat: float, a_lng: float,
                         b_lat: float, b_lng: float) -> float:
    """Approximate shortest distance (km) from point P to segment AB."""
    mid_lat = math.radians((a_lat + b_lat) / 2.0)
    cos_lat = math.cos(mid_lat)
    ax, ay = a_lng * cos_lat, a_lat
    bx, by = b_lng * cos_lat, b_lat
    px, py = p_lng * cos_lat, p_lat
    dx, dy = bx - ax, by - ay
    seg_sq = dx * dx + dy * dy
    if seg_sq < 1e-12:
        return haversine_km(p_lat, p_lng, a_lat, a_lng)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg_sq))
    proj_lat = a_lat + t * (b_lat - a_lat)
    proj_lng = a_lng + t * (b_lng - a_lng)
    return haversine_km(p_lat, p_lng, proj_lat, proj_lng)


def build_traffic_matrix(
    stops: List[dict],
    base_traffic_factor: float = 1.0,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
) -> List[List[float]]:
    """
    Build per-edge traffic multiplier matrix (>= 1.0).
    Combines:
      - base_traffic_factor (weather + peak hour)
      - stop-level traffic_factor (if provided on stop dicts)
      - proximity of edge (i → j) to congestion zones (so rerouting ACTUALLY
        avoids congested corridors instead of scaling all edges uniformly!)
    """
    n = len(stops)
    zones = traffic_zones if traffic_zones is not None else (
        DEFAULT_TRAFFIC_ZONES if traffic_avoidance else []
    )
    base_tf = max(1.0, float(base_traffic_factor or 1.0))

    tf = [[1.0] * n for _ in range(n)]
    for i in range(n):
        ti = max(1.0, float(stops[i].get('traffic_factor') or 1.0))
        for j in range(n):
            if i == j:
                continue
            tj = max(1.0, float(stops[j].get('traffic_factor') or 1.0))
            edge_tf = base_tf * max(ti, tj)

            # Check congestion zones intersected by segment i → j
            if zones:
                zone_mult = 1.0
                for z in zones:
                    z_lat = z.get('lat')
                    z_lng = z.get('lng')
                    if z_lat is None or z_lng is None:
                        continue
                    r_km = float(z.get('radius_km', 2.0))
                    z_m = max(1.0, float(z.get('multiplier', 1.25)))
                    d_seg = _point_to_segment_km(
                        float(z_lat), float(z_lng),
                        stops[i]['lat'], stops[i]['lng'],
                        stops[j]['lat'], stops[j]['lng'],
                    )
                    if d_seg <= r_km:
                        # Smoothly decay congestion penalty away from zone center
                        influence = 1.0 - (d_seg / max(r_km, 0.1)) * 0.5
                        effective_m = 1.0 + (z_m - 1.0) * influence
                        zone_mult = max(zone_mult, effective_m)
                edge_tf *= zone_mult

            tf[i][j] = round(max(1.0, edge_tf), 3)
    return tf


def build_time_matrix(
    road_dist: List[List[float]],
    traffic_matrix: List[List[float]],
    bus_speed_kmh: float = 30.0,
) -> List[List[float]]:
    """Per-edge travel time in minutes (adjusted for per-edge traffic)."""
    speed = bus_speed_kmh if bus_speed_kmh and bus_speed_kmh > 0 else 30.0
    n = len(road_dist)
    t = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i != j:
                t[i][j] = (road_dist[i][j] * traffic_matrix[i][j] / speed) * 60.0
    return t


def normalize_weights(weights: Optional[dict] = None) -> Tuple[float, float, float]:
    """
    Normalize (distance_weight, traffic_weight, demand_weight) so they sum to 1.0.
    Defaults give balanced emphasis to all 3 pillars of the project idea.
    """
    if not weights:
        return (0.30, 0.35, 0.35)
    wd = max(0.0, float(weights.get('distance', 0.30)))
    wt = max(0.0, float(weights.get('traffic', 0.35)))
    ws = max(0.0, float(weights.get('demand', 0.35)))
    total = wd + wt + ws
    if total <= 1e-9:
        return (0.30, 0.35, 0.35)
    return (wd / total, wt / total, ws / total)


def _dwell_mins(demand: float) -> float:
    """Per-stop boarding dwell time in minutes: 0.5 min base + 0.2 min/student."""
    d = max(0.0, float(demand or 0.0))
    return max(0.5, 0.5 + d * 0.20) if d > 0 else 0.5


def _edge_objective(
    u: int,
    v: int,
    remaining_demand: float,
    total_demand: float,
    road_dist: List[List[float]],
    time_mat: List[List[float]],
    bus_speed_kmh: float,
    weights: Tuple[float, float, float],
) -> float:
    """
    Unified multi-objective step cost in minutes-equivalent:
      w_dist    * free-flow travel time (road_km / speed * 60)
    + w_traffic * traffic-adjusted travel time (mins)
    + w_demand  * (remaining_unboarded_demand / max(1, total_demand)) * travel_time (mins)

    Crucially, because remaining_unboarded_demand decreases as students board,
    visiting high-demand stops EARLIER strictly reduces the total cost!
    """
    wd, wt, ws = weights
    speed = bus_speed_kmh if bus_speed_kmh and bus_speed_kmh > 0 else 30.0
    free_flow_mins = (road_dist[u][v] / speed) * 60.0
    traffic_mins = time_mat[u][v]
    demand_ratio = (remaining_demand / total_demand) if total_demand > 0 else 0.0
    return wd * free_flow_mins + wt * traffic_mins + ws * demand_ratio * traffic_mins


def evaluate_order(
    order: List[int],
    stops: List[dict],
    raw_dist: List[List[float]],
    road_dist: List[List[float]],
    traffic_mat: List[List[float]],
    time_mat: List[List[float]],
    bus_speed_kmh: float = 30.0,
    weights: Tuple[float, float, float] = (0.30, 0.35, 0.35),
) -> dict:
    """Compute full exact metrics for a given stop order."""
    speed = bus_speed_kmh if bus_speed_kmh and bus_speed_kmh > 0 else 30.0
    demands = [max(0, int(round(float(s.get('demand', 0) or 0)))) for s in stops]
    total_demand = sum(demands[i] for i in order)

    raw_km = 0.0
    road_km = 0.0
    travel_mins = 0.0
    free_flow_mins = 0.0
    dwell_total = 0.0
    cum_eta = 0.0
    passenger_wait_mins = 0.0
    objective_score = 0.0
    edge_tfs = []
    stop_etas = {}

    remaining_demand = float(total_demand)
    if order:
        first_idx = order[0]
        stop_etas[stops[first_idx]['name']] = 0.0
        # First stop students board immediately (0 min wait)
        remaining_demand = max(0.0, remaining_demand - demands[first_idx])

    for k in range(len(order) - 1):
        u, v = order[k], order[k + 1]
        # Dwell at u before departing (if not destination)
        dwell_u = _dwell_mins(demands[u])
        dwell_total += dwell_u
        cum_eta += dwell_u

        seg_raw = raw_dist[u][v]
        seg_road = road_dist[u][v]
        seg_tf = traffic_mat[u][v]
        seg_ff = (seg_road / speed) * 60.0
        seg_t = time_mat[u][v]

        raw_km += seg_raw
        road_km += seg_road
        free_flow_mins += seg_ff
        travel_mins += seg_t
        edge_tfs.append(seg_tf)

        # Multi-objective step cost uses remaining unboarded demand waiting during this leg
        objective_score += _edge_objective(
            u, v, remaining_demand, float(total_demand),
            road_dist, time_mat, speed, weights,
        )

        cum_eta += seg_t
        stop_etas[stops[v]['name']] = round(cum_eta, 1)

        # Students waiting at v waited cum_eta minutes before bus arrived
        if demands[v] > 0:
            passenger_wait_mins += demands[v] * cum_eta
            remaining_demand = max(0.0, remaining_demand - demands[v])

    avg_wait = (passenger_wait_mins / total_demand) if total_demand > 0 else 0.0
    traffic_delay_mins = max(0.0, travel_mins - free_flow_mins)
    avg_tf = (sum(edge_tfs) / len(edge_tfs)) if edge_tfs else 1.0

    return {
        'raw_km': round(raw_km, 2),
        'total_km': round(road_km, 2),
        'eta_mins': round(cum_eta, 1),
        'free_flow_mins': round(free_flow_mins, 1),
        'travel_mins': round(travel_mins, 1),
        'dwell_mins': round(dwell_total, 1),
        'traffic_delay_mins': round(traffic_delay_mins, 1),
        'avg_traffic_factor': round(avg_tf, 3),
        'total_demand': total_demand,
        'passenger_wait_mins': round(passenger_wait_mins, 1),
        'avg_student_wait_mins': round(avg_wait, 1),
        'objective_score': round(objective_score, 2),
        'stop_etas': stop_etas,
    }


def route_km(stop_order: List[dict], traffic_factor: float = 1.0) -> float:
    """Backward-compatible helper returning road km (without corrupting by traffic)."""
    total = 0.0
    for k in range(len(stop_order) - 1):
        total += stop_dist(stop_order[k], stop_order[k + 1]) * ROAD_FACTOR
    return total


def eta_from_km(
    total_km: float,
    bus_speed_kmh: float = 30.0,
    stop_order: Optional[List[dict]] = None,
    traffic_factor: float = 1.0,
) -> float:
    """Backward-compatible ETA helper (minutes)."""
    speed = bus_speed_kmh if bus_speed_kmh and bus_speed_kmh > 0 else 30.0
    travel_mins = (total_km * max(1.0, traffic_factor) / speed) * 60.0
    dwell_mins = 0.0
    if stop_order:
        for s in stop_order[:-1]:
            dwell_mins += _dwell_mins(s.get('demand', 0) or 0)
    return round(travel_mins + dwell_mins, 1)


def _format_result(
    algo_name: str,
    ordered: List[int],
    stops: List[dict],
    raw_dist: List[List[float]],
    road_dist: List[List[float]],
    traffic_mat: List[List[float]],
    time_mat: List[List[float]],
    bus_speed_kmh: float,
    weights: Tuple[float, float, float],
    bus_capacity: Optional[int] = None,
    baseline_order: Optional[List[int]] = None,
    extra: Optional[dict] = None,
) -> dict:
    metrics = evaluate_order(
        ordered, stops, raw_dist, road_dist, traffic_mat, time_mat, bus_speed_kmh, weights
    )
    path_stops = [stops[i] for i in ordered]

    # Compare against input/baseline order to report real savings
    if baseline_order is None:
        baseline_order = ordered[:]
    base_metrics = evaluate_order(
        baseline_order, stops, raw_dist, road_dist, traffic_mat, time_mat, bus_speed_kmh, weights
    )

    saved_km = round(base_metrics['total_km'] - metrics['total_km'], 2)
    saved_mins = round(base_metrics['eta_mins'] - metrics['eta_mins'], 1)
    saved_wait_mins = round(base_metrics['avg_student_wait_mins'] - metrics['avg_student_wait_mins'], 1)

    cap = int(bus_capacity) if bus_capacity and int(bus_capacity) > 0 else None
    load_pct = round((metrics['total_demand'] / cap) * 100, 1) if cap else None
    overloaded = bool(cap and metrics['total_demand'] > cap)

    path_coords = []
    for pos, idx in enumerate(ordered):
        s = stops[idx]
        edge_tf = traffic_mat[ordered[pos - 1]][idx] if pos > 0 else 1.0
        path_coords.append({
            'name': s['name'],
            'lat': s['lat'],
            'lng': s['lng'],
            'demand': int(round(float(s.get('demand', 0) or 0))),
            'eta_mins': metrics['stop_etas'].get(s['name'], 0.0),
            'edge_traffic_factor': edge_tf,
        })

    out = {
        'algorithm': algo_name,
        'path': [s['name'] for s in path_stops],
        'path_coords': path_coords,
        'stops_count': len(path_stops),
        'total_km': metrics['total_km'],
        'raw_km': metrics['raw_km'],
        'eta_mins': metrics['eta_mins'],
        'free_flow_mins': metrics['free_flow_mins'],
        'traffic_delay_mins': metrics['traffic_delay_mins'],
        'dwell_mins': metrics['dwell_mins'],
        'traffic_factor': metrics['avg_traffic_factor'],
        'stop_etas': metrics['stop_etas'],
        'total_demand': metrics['total_demand'],
        'passenger_wait_mins': metrics['passenger_wait_mins'],
        'avg_student_wait_mins': metrics['avg_student_wait_mins'],
        'objective_score': metrics['objective_score'],
        'bus_capacity': cap,
        'load_pct': load_pct,
        'overloaded': overloaded,
        'before_km': base_metrics['total_km'],
        'before_eta_mins': base_metrics['eta_mins'],
        'before_avg_wait_mins': base_metrics['avg_student_wait_mins'],
        'saved_km': saved_km,
        'saved_mins': saved_mins,
        'saved_wait_mins': saved_wait_mins,
        'weights': {
            'distance': round(weights[0], 2),
            'traffic': round(weights[1], 2),
            'demand': round(weights[2], 2),
        },
    }
    if extra:
        out.update(extra)
    return out


def _prepare_context(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_factor: float,
    bus_speed_kmh: float,
    traffic_zones: Optional[List[dict]],
    traffic_avoidance: bool,
    weights: Optional[dict],
):
    speed = bus_speed_kmh if bus_speed_kmh and bus_speed_kmh > 0 else 30.0
    raw_dist = build_dist_matrix(stops)
    road_dist = build_road_matrix(raw_dist)
    traffic_mat = build_traffic_matrix(stops, traffic_factor, traffic_zones, traffic_avoidance)
    time_mat = build_time_matrix(road_dist, traffic_mat, speed)
    w = normalize_weights(weights)
    middle = [i for i in range(len(stops)) if i != start_idx and i != dest_idx]
    baseline = [start_idx] + middle + [dest_idx] if start_idx != dest_idx else [start_idx]
    demands = [max(0, int(round(float(s.get('demand', 0) or 0)))) for s in stops]
    total_demand = float(sum(demands[i] for i in baseline))
    return speed, raw_dist, road_dist, traffic_mat, time_mat, w, middle, baseline, demands, total_demand


def _route_fingerprint(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_mat: List[List[float]],
    weights: Tuple[float, float, float],
) -> str:
    """Stable hash of stop coords, demand, traffic matrix summary, and weights."""
    key = json.dumps({
        'stops': [
            (round(s['lat'], 4), round(s['lng'], 4), int(round(float(s.get('demand', 0) or 0))))
            for s in stops
        ],
        'start': start_idx,
        'dest': dest_idx,
        'tf': [round(sum(row) / max(1, len(row)), 2) for row in traffic_mat],
        'w': [round(x, 2) for x in weights],
    }, sort_keys=True)
    return hashlib.md5(key.encode()).hexdigest()


def _order_objective(
    order: List[int],
    demands: List[int],
    total_demand: float,
    road_dist: List[List[float]],
    time_mat: List[List[float]],
    speed: float,
    weights: Tuple[float, float, float],
) -> float:
    cost = 0.0
    rem = total_demand
    if order:
        rem = max(0.0, rem - demands[order[0]])
    for k in range(len(order) - 1):
        u, v = order[k], order[k + 1]
        cost += _edge_objective(u, v, rem, total_demand, road_dist, time_mat, speed, weights)
        rem = max(0.0, rem - demands[v])
    return cost


# ── 1. NEAREST-NEIGHBOR + 2-OPT (multi-objective, fastest) ───────────────────
def nearest_neighbor_2opt(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_factor: float = 1.0,
    bus_speed_kmh: float = 30.0,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
    weights: Optional[dict] = None,
    bus_capacity: Optional[int] = None,
) -> dict:
    """
    Multi-objective NN construction (minimizing step cost minus demand priority)
    followed by full 2-opt evaluated strictly on the TRUE multi-objective cost
    (distance + edge traffic + remaining-student waiting time).
    """
    speed, raw_dist, road_dist, traffic_mat, time_mat, w, middle, baseline, demands, total_demand = \
        _prepare_context(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh, traffic_zones, traffic_avoidance, weights)

    if not middle:
        return _format_result(
            'Nearest-Neighbor + 2-opt (Multi-Objective)',
            baseline, stops, raw_dist, road_dist, traffic_mat, time_mat,
            speed, w, bus_capacity, baseline,
        )

    ordered = [start_idx]
    remaining = middle[:]
    rem_demand = max(0.0, total_demand - demands[start_idx])

    while remaining:
        last = ordered[-1]
        best_i, best_score = 0, float('inf')
        for idx, s_i in enumerate(remaining):
            step = _edge_objective(
                last, s_i, rem_demand, total_demand, road_dist, time_mat, speed, w
            )
            # Mild tie-breaker/bonus for picking up larger stops earlier
            demand_bonus = 1.0 + w[2] * math.log1p(demands[s_i]) * 0.25
            score = step / demand_bonus
            if score < best_score:
                best_score = score
                best_i = idx
        chosen = remaining.pop(best_i)
        ordered.append(chosen)
        rem_demand = max(0.0, rem_demand - demands[chosen])
    ordered.append(dest_idx)

    # 2-opt pass evaluated on FULL multi-objective cost (never undoes demand/traffic gains!)
    best_obj = _order_objective(ordered, demands, total_demand, road_dist, time_mat, speed, w)
    improved = True
    while improved:
        improved = False
        for i in range(1, len(ordered) - 2):
            for j in range(i + 1, len(ordered) - 1):
                candidate = ordered[:i] + ordered[i:j + 1][::-1] + ordered[j + 1:]
                cand_obj = _order_objective(candidate, demands, total_demand, road_dist, time_mat, speed, w)
                if cand_obj < best_obj - 1e-9:
                    ordered = candidate
                    best_obj = cand_obj
                    improved = True

    return _format_result(
        'Nearest-Neighbor + 2-opt (Multi-Objective)',
        ordered, stops, raw_dist, road_dist, traffic_mat, time_mat,
        speed, w, bus_capacity, baseline,
    )


# ── 2. DIJKSTRA — Exact Multi-Objective TSP via Held-Karp Bitmask DP ─────────
def dijkstra(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_factor: float = 1.0,
    bus_speed_kmh: float = 30.0,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
    weights: Optional[dict] = None,
    bus_capacity: Optional[int] = None,
) -> dict:
    """
    Exact multi-objective TSP via bitmask DP (distance + per-edge traffic +
    remaining unboarded student-minutes).
    Falls back to NN+2opt for m > 15 to keep latency fast.
    """
    speed, raw_dist, road_dist, traffic_mat, time_mat, w, middle, baseline, demands, total_demand = \
        _prepare_context(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh, traffic_zones, traffic_avoidance, weights)

    m = len(middle)
    if m > 15:
        res = nearest_neighbor_2opt(
            stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh,
            traffic_zones, traffic_avoidance, weights, bus_capacity,
        )
        res['algorithm'] = 'Dijkstra (NN+2opt fallback, >15 stops)'
        return res

    if m == 0:
        return _format_result(
            'Dijkstra (Multi-Objective TSP-exact)',
            baseline, stops, raw_dist, road_dist, traffic_mat, time_mat,
            speed, w, bus_capacity, baseline,
        )

    # Precompute remaining unboarded demand for every visited-middle bitmask
    # (includes destination demand because destination is not in middle)
    full_mask = (1 << m) - 1
    rem_for_mask = [0.0] * (1 << m)
    base_rem = max(0.0, total_demand - demands[start_idx])
    rem_for_mask[0] = base_rem
    for mask in range(1, 1 << m):
        lsb = mask & -mask
        idx_b = lsb.bit_length() - 1
        rem_for_mask[mask] = max(0.0, rem_for_mask[mask ^ lsb] - demands[middle[idx_b]])

    INF = float('inf')
    dp = [[INF] * m for _ in range(1 << m)]
    parent = [[-1] * m for _ in range(1 << m)]

    for i in range(m):
        dp[1 << i][i] = _edge_objective(
            start_idx, middle[i], rem_for_mask[0], total_demand,
            road_dist, time_mat, speed, w,
        )

    for mask in range(1, 1 << m):
        rem = rem_for_mask[mask]
        for u in range(m):
            if not (mask >> u & 1) or dp[mask][u] == INF:
                continue
            u_phys = middle[u]
            cur_cost = dp[mask][u]
            for v in range(m):
                if mask >> v & 1:
                    continue
                new_mask = mask | (1 << v)
                step = _edge_objective(
                    u_phys, middle[v], rem, total_demand,
                    road_dist, time_mat, speed, w,
                )
                new_cost = cur_cost + step
                if new_cost < dp[new_mask][v]:
                    dp[new_mask][v] = new_cost
                    parent[new_mask][v] = u

    rem_full = rem_for_mask[full_mask]
    best_last, best_total = 0, INF
    for u in range(m):
        step = _edge_objective(
            middle[u], dest_idx, rem_full, total_demand,
            road_dist, time_mat, speed, w,
        )
        cost = dp[full_mask][u] + step
        if cost < best_total:
            best_total = cost
            best_last = u

    path_middle = []
    mask, node = full_mask, best_last
    while node != -1:
        path_middle.append(middle[node])
        prev = parent[mask][node]
        mask ^= (1 << node)
        node = prev
    path_middle.reverse()

    ordered = [start_idx] + path_middle + [dest_idx]
    return _format_result(
        'Dijkstra (Multi-Objective TSP-exact)',
        ordered, stops, raw_dist, road_dist, traffic_mat, time_mat,
        speed, w, bus_capacity, baseline,
    )


# ── 3. A* SEARCH — Exact Multi-Objective TSP with Admissible Heuristic ───────
def astar(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_factor: float = 1.0,
    bus_speed_kmh: float = 30.0,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
    weights: Optional[dict] = None,
    bus_capacity: Optional[int] = None,
) -> dict:
    """
    A* Search on (mask, last_middle_idx) optimizing the unified multi-objective
    cost with an admissible lower-bound heuristic (straight-line road distance
    to destination at minimum traffic factor 1.0).
    """
    speed, raw_dist, road_dist, traffic_mat, time_mat, w, middle, baseline, demands, total_demand = \
        _prepare_context(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh, traffic_zones, traffic_avoidance, weights)

    m = len(middle)
    if m > 15:
        res = nearest_neighbor_2opt(
            stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh,
            traffic_zones, traffic_avoidance, weights, bus_capacity,
        )
        res['algorithm'] = 'A* (NN+2opt fallback, >15 stops)'
        return res

    if m == 0:
        return _format_result(
            'A* Search (Multi-Objective TSP-exact)',
            baseline, stops, raw_dist, road_dist, traffic_mat, time_mat,
            speed, w, bus_capacity, baseline,
        )

    wd, wt, ws = w
    dest_ratio = (demands[dest_idx] / total_demand) if total_demand > 0 else 0.0
    full_mask = (1 << m) - 1

    rem_for_mask = [0.0] * (1 << m)
    rem_for_mask[0] = max(0.0, total_demand - demands[start_idx])
    for mask in range(1, 1 << m):
        lsb = mask & -mask
        idx_b = lsb.bit_length() - 1
        rem_for_mask[mask] = max(0.0, rem_for_mask[mask ^ lsb] - demands[middle[idx_b]])

    def h(last_phys: int) -> float:
        # Admissible lower bound: direct road distance to destination at min traffic (1.0)
        min_time = (road_dist[last_phys][dest_idx] / speed) * 60.0
        return (wd + wt + ws * dest_ratio) * min_time

    INF = float('inf')
    g_score = {}
    prev = {}
    start_state = (0, -1)
    g_score[start_state] = 0.0
    prev[start_state] = None

    open_pq = [(h(start_idx), 0.0, start_state)]
    goal_state, goal_cost = None, INF

    while open_pq:
        f_est, g_cost, state = heapq.heappop(open_pq)
        if f_est >= goal_cost - 1e-9:
            break
        if g_cost > g_score.get(state, INF) + 1e-9:
            continue

        mask, last_m = state
        last_phys = middle[last_m] if last_m >= 0 else start_idx
        rem = rem_for_mask[mask]

        if mask == full_mask:
            step = _edge_objective(
                last_phys, dest_idx, rem, total_demand,
                road_dist, time_mat, speed, w,
            )
            total = g_cost + step
            if total < goal_cost:
                goal_cost = total
                goal_state = state
            continue

        for v in range(m):
            if mask >> v & 1:
                continue
            new_mask = mask | (1 << v)
            new_state = (new_mask, v)
            step = _edge_objective(
                last_phys, middle[v], rem, total_demand,
                road_dist, time_mat, speed, w,
            )
            new_g = g_cost + step
            if new_g < g_score.get(new_state, INF):
                g_score[new_state] = new_g
                prev[new_state] = state
                heapq.heappush(open_pq, (new_g + h(middle[v]), new_g, new_state))

    if goal_state is None:
        return nearest_neighbor_2opt(
            stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh,
            traffic_zones, traffic_avoidance, weights, bus_capacity,
        )

    path_middle = []
    state = goal_state
    while state is not None:
        _, last_m = state
        if last_m >= 0:
            path_middle.append(middle[last_m])
        state = prev.get(state)
    path_middle.reverse()

    ordered = [start_idx] + path_middle + [dest_idx]
    return _format_result(
        'A* Search (Multi-Objective TSP-exact)',
        ordered, stops, raw_dist, road_dist, traffic_mat, time_mat,
        speed, w, bus_capacity, baseline,
    )


# ── 4. GENETIC ALGORITHM — Multi-Objective OX + Tournament ──────────────────
def genetic_algorithm(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_factor: float = 1.0,
    bus_speed_kmh: float = 30.0,
    pop_size: int = 0,
    generations: int = 0,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
    weights: Optional[dict] = None,
    bus_capacity: Optional[int] = None,
) -> dict:
    """
    Population-based multi-objective TSP solver minimizing distance + per-edge
    traffic travel time + remaining unboarded student-minutes.
    """
    speed, raw_dist, road_dist, traffic_mat, time_mat, w, middle, baseline, demands, total_demand = \
        _prepare_context(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh, traffic_zones, traffic_avoidance, weights)

    if len(middle) <= 1:
        return _format_result(
            'Genetic Algorithm (Multi-Objective)',
            baseline, stops, raw_dist, road_dist, traffic_mat, time_mat,
            speed, w, bus_capacity, baseline,
            extra={'generations': 0, 'population': 1},
        )

    m = len(middle)
    if pop_size <= 0:
        pop_size = max(60, m * 8)
    if generations <= 0:
        generations = max(120, m * 12)

    def make_ind():
        shuffled = middle[:]
        random.shuffle(shuffled)
        return [start_idx] + shuffled + [dest_idx]

    def cost(ind):
        return _order_objective(ind, demands, total_demand, road_dist, time_mat, speed, w)

    def tournament(pop, k=3):
        contestants = random.sample(pop, min(k, len(pop)))
        return min(contestants, key=cost)

    def crossover(p1, p2):
        size = len(middle)
        a, b = sorted(random.sample(range(size), 2))
        segment = p1[1:1 + size][a:b + 1]
        taken = set(segment)
        rest = [g for g in p2[1:-1] if g not in taken]
        return [start_idx] + rest[:a] + segment + rest[a:] + [dest_idx]

    def mutate(ind, rate):
        ind = ind[:]
        for i in range(1, len(ind) - 1):
            if random.random() < rate:
                j = random.randint(1, len(ind) - 2)
                ind[i], ind[j] = ind[j], ind[i]
        return ind

    # Seed population with 1 input baseline + random permutations
    population = [baseline[:]] + [make_ind() for _ in range(pop_size - 1)]
    best = min(population, key=cost)
    best_cost = cost(best)

    for gen in range(generations):
        rate = 0.15 - 0.10 * (gen / generations)
        children = [best[:]]
        while len(children) < pop_size:
            p1 = tournament(population)
            p2 = tournament(population)
            children.append(mutate(crossover(p1, p2), rate))
        population = children
        gen_best = min(population, key=cost)
        gb_cost = cost(gen_best)
        if gb_cost < best_cost:
            best = gen_best
            best_cost = gb_cost

    return _format_result(
        'Genetic Algorithm (Multi-Objective)',
        best, stops, raw_dist, road_dist, traffic_mat, time_mat,
        speed, w, bus_capacity, baseline,
        extra={'generations': generations, 'population': pop_size},
    )


# ── 5. Q-LEARNING RL — Multi-Objective, Order-Aware Reward & Valid Cache ─────
def rl_qlearning(
    stops: List[dict],
    start_idx: int,
    dest_idx: int,
    traffic_factor: float = 1.0,
    bus_speed_kmh: float = 30.0,
    episodes: int = 0,
    alpha: float = 0.3,
    gamma: float = 0.9,
    epsilon_start: float = 0.35,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
    weights: Optional[dict] = None,
    bus_capacity: Optional[int] = None,
) -> dict:
    """
    ε-greedy Q-Learning optimizing the exact multi-objective reward
    (-edge_objective). Because remaining unboarded demand decreases as stops
    are visited, the reward is genuinely ORDER-DEPENDENT.
    """
    speed, raw_dist, road_dist, traffic_mat, time_mat, w, middle, baseline, demands, total_demand = \
        _prepare_context(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh, traffic_zones, traffic_avoidance, weights)

    n = len(stops)
    m = len(middle)
    if m == 0:
        return _format_result(
            'Reinforcement Learning (Q-Learning)',
            baseline, stops, raw_dist, road_dist, traffic_mat, time_mat,
            speed, w, bus_capacity, baseline,
            extra={'episodes': 0, 'q_cached': False},
        )

    if episodes <= 0:
        episodes = max(500, m * 80)

    fp = _route_fingerprint(stops, start_idx, dest_idx, traffic_mat, w)
    was_cached = fp in _ql_cache
    Q = _ql_cache[fp] if was_cached else np.zeros((n, n), dtype=float)

    best_path, best_obj = baseline[:], _order_objective(
        baseline, demands, total_demand, road_dist, time_mat, speed, w
    )
    epsilon = epsilon_start

    for ep in range(episodes):
        visited = {start_idx}
        state = start_idx
        path = [start_idx]
        rem_demand = max(0.0, total_demand - demands[start_idx])
        ep_obj = 0.0

        while True:
            unvisited = [i for i in range(n) if i not in visited]
            if not unvisited:
                break

            remaining_non_dest = [i for i in unvisited if i != dest_idx]
            if not remaining_non_dest:
                action = dest_idx
            elif random.random() < epsilon:
                action = random.choice(remaining_non_dest)
            else:
                action = max(remaining_non_dest, key=lambda i: Q[state][i])

            step_obj = _edge_objective(
                state, action, rem_demand, total_demand,
                road_dist, time_mat, speed, w,
            )
            reward = -step_obj
            ep_obj += step_obj

            next_uv = [i for i in range(n) if i not in visited and i != action and i != dest_idx]
            max_next = max((Q[action][i] for i in next_uv), default=0.0)
            Q[state][action] += alpha * (reward + gamma * max_next - Q[state][action])

            visited.add(action)
            path.append(action)
            rem_demand = max(0.0, rem_demand - demands[action])
            state = action
            if action == dest_idx:
                break

        if dest_idx not in path:
            ep_obj += _edge_objective(
                state, dest_idx, rem_demand, total_demand,
                road_dist, time_mat, speed, w,
            )
            path.append(dest_idx)

        if ep_obj < best_obj:
            best_obj = ep_obj
            best_path = path[:]

        epsilon = max(0.01, epsilon_start * (0.9985 ** ep))

    _ql_cache[fp] = Q

    return _format_result(
        'Reinforcement Learning (Q-Learning)',
        best_path, stops, raw_dist, road_dist, traffic_mat, time_mat,
        speed, w, bus_capacity, baseline,
        extra={'episodes': episodes, 'q_cached': was_cached},
    )


# ── AUDIT HELPER ─────────────────────────────────────────────────────────────
def audit_route(
    stops: List[dict],
    traffic_factor: float = 1.0,
    bus_speed_kmh: float = 30.0,
    traffic_zones: Optional[List[dict]] = None,
    traffic_avoidance: bool = False,
    weights: Optional[dict] = None,
    bus_capacity: Optional[int] = None,
) -> dict:
    """Compare unoptimised (input order) vs multi-objective NN+2opt."""
    if len(stops) < 2:
        return {
            'before_km': 0, 'after_km': 0,
            'before_eta_mins': 0, 'after_eta_mins': 0,
            'improvement_km': 0, 'improvement_pct': 0,
            'time_saved_mins': 0, 'total_demand': 0,
        }

    result = nearest_neighbor_2opt(
        stops, 0, len(stops) - 1,
        traffic_factor, bus_speed_kmh, traffic_zones, traffic_avoidance, weights, bus_capacity,
    )
    before_km = result['before_km']
    after_km = result['total_km']
    improvement_km = round(before_km - after_km, 2)
    improvement_pct = round((improvement_km / before_km) * 100, 1) if before_km > 0 else 0.0

    return {
        'before_km': before_km,
        'after_km': after_km,
        'before_eta_mins': result['before_eta_mins'],
        'after_eta_mins': result['eta_mins'],
        'before_avg_wait_mins': result['before_avg_wait_mins'],
        'after_avg_wait_mins': result['avg_student_wait_mins'],
        'before_order': [s['name'] for s in stops],
        'after_order': result['path'],
        'improvement_km': improvement_km,
        'improvement_pct': improvement_pct,
        'time_saved_mins': result['saved_mins'],
        'wait_saved_mins': result['saved_wait_mins'],
        'total_demand': result['total_demand'],
        'traffic_delay_mins': result['traffic_delay_mins'],
        'overloaded': result['overloaded'],
    }
