"""
route_optimizer.py  —  Multi-tenant, dynamic-stop route optimizer  (v2)

All algorithms accept stops as a list of dicts:
  { "name": str, "lat": float, "lng": float, "demand"?: int }

Key improvements over v1:
  • Dijkstra / A* are now TSP-style: they must visit ALL intermediate stops
    before reaching the destination (held-out node problem → bitmask DP).
  • ETA uses the actual bus_speed_kmh passed from app.py instead of hardcoded 30.
  • Genetic Algorithm: population and generations scale with route size;
    tournament selection replaces truncation; adaptive mutation rate.
  • RL Q-Learning: Q-table is pre-trained offline per route signature and
    cached in memory so repeated calls on the same set of stops converge better.
  • Demand-weighted scoring: stops with more boarding passengers are visited
    earlier (minimises total passenger-minutes of waiting) when demand data
    is present.
  • Dwell-time model: adds per-stop boarding time (0.25 min per passenger)
    to the ETA calculation.
"""

import heapq, random, math, time, hashlib, json
import numpy as np
from typing import Dict, List, Tuple, Optional

# ── In-memory Q-table cache (keyed by route fingerprint) ────────────────────
_ql_cache: Dict[str, np.ndarray] = {}


# ── Haversine distance ────────────────────────────────────────────────────────
def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    R = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = math.sin(dlat / 2) ** 2 + \
        math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * \
        math.sin(dlng / 2) ** 2
    return R * 2 * math.asin(math.sqrt(max(0.0, a)))


def stop_dist(a: dict, b: dict) -> float:
    return haversine_km(a['lat'], a['lng'], b['lat'], b['lng'])


def build_dist_matrix(stops: List[dict]) -> List[List[float]]:
    n = len(stops)
    d = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i != j:
                d[i][j] = stop_dist(stops[i], stops[j])
    return d


def route_cost(order: List[int], dist: List[List[float]],
               traffic_factor: float = 1.0) -> float:
    total = 0.0
    for k in range(len(order) - 1):
        total += dist[order[k]][order[k + 1]] * traffic_factor
    return total


def route_km(stop_order: List[dict], traffic_factor: float = 1.0) -> float:
    total = 0.0
    for k in range(len(stop_order) - 1):
        total += stop_dist(stop_order[k], stop_order[k + 1]) * traffic_factor
    return total


def eta_from_km(total_km: float, bus_speed_kmh: float = 30.0,
                stop_order: Optional[List[dict]] = None,
                traffic_factor: float = 1.0) -> float:
    """
    Travel ETA in minutes.
    Adds dwell time at intermediate stops: 0.25 min per passenger (demand),
    with a minimum 0.5 min boarding floor per stop.
    """
    if bus_speed_kmh <= 0:
        bus_speed_kmh = 30.0
    travel_mins = (total_km / bus_speed_kmh) * 60.0

    dwell_mins = 0.0
    if stop_order:
        # All stops except the last (destination) get dwell time
        for s in stop_order[:-1]:
            demand = s.get('demand', 0) or 0
            dwell_mins += max(0.5, demand * 0.25)

    return round(travel_mins + dwell_mins, 1)


def _route_fingerprint(stops: List[dict], start_idx: int, dest_idx: int) -> str:
    """Stable hash of stop coordinates for Q-table caching."""
    key = json.dumps(
        [(round(s['lat'], 4), round(s['lng'], 4)) for s in stops]
        + [start_idx, dest_idx],
        sort_keys=True
    )
    return hashlib.md5(key.encode()).hexdigest()


# ── 1. NEAREST-NEIGHBOR + 2-OPT (default, fastest) ──────────────────────────
def nearest_neighbor_2opt(stops: List[dict], start_idx: int, dest_idx: int,
                          traffic_factor: float = 1.0,
                          bus_speed_kmh: float = 30.0) -> dict:
    """
    Greedy nearest-neighbor tour through middle stops (demand-weighted nearest
    when demand data is present), then full 2-opt improvement pass.
    Start and destination are fixed.
    """
    n    = len(stops)
    dist = build_dist_matrix(stops)
    middle_idx = [i for i in range(n) if i != start_idx and i != dest_idx]

    # Nearest-neighbor with demand-weighted scoring:
    # Score = distance / (1 + ln(1 + demand))  — closer AND busier stops first
    ordered   = [start_idx]
    remaining = middle_idx[:]
    while remaining:
        last = ordered[-1]
        best_i, best_score = 0, float('inf')
        for idx, s_i in enumerate(remaining):
            d = dist[last][s_i]
            demand = stops[s_i].get('demand', 0) or 0
            score  = d / (1.0 + math.log1p(demand))
            if score < best_score:
                best_score = score
                best_i     = idx
        ordered.append(remaining.pop(best_i))
    ordered.append(dest_idx)

    # 2-opt on the middle segment (start and destination are fixed endpoints)
    improved = True
    while improved:
        improved = False
        for i in range(1, len(ordered) - 2):
            for j in range(i + 1, len(ordered) - 1):
                a, b, c, d_node = ordered[i-1], ordered[i], ordered[j], ordered[j+1]
                before = dist[a][b] + dist[c][d_node]
                after  = dist[a][c] + dist[b][d_node]
                if after < before - 1e-9:
                    ordered[i:j+1] = ordered[i:j+1][::-1]
                    improved = True

    total_km = route_cost(ordered, dist, traffic_factor)
    path     = [stops[i] for i in ordered]
    return {
        'algorithm':   'Nearest-Neighbor + 2-opt',
        'path':        [s['name'] for s in path],
        'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path],
        'total_km':    round(total_km, 2),
        'eta_mins':    eta_from_km(total_km, bus_speed_kmh, path, traffic_factor),
        'stops_count': len(path),
    }


# ── 2. DIJKSTRA — TSP via bitmask DP ─────────────────────────────────────────
def dijkstra(stops: List[dict], start_idx: int, dest_idx: int,
             traffic_factor: float = 1.0, bus_speed_kmh: float = 30.0) -> dict:
    """
    Finds the shortest route that visits ALL intermediate stops before
    arriving at the destination, using bitmask DP (Held-Karp style).

    Complexity: O(2^m · m²) where m = number of intermediate stops.
    Falls back to NN+2opt for m > 18 to keep response times reasonable.
    """
    n      = len(stops)
    dist_m = build_dist_matrix(stops)
    middle = [i for i in range(n) if i != start_idx and i != dest_idx]
    m      = len(middle)

    # Safety fallback for large routes
    if m > 18:
        result = nearest_neighbor_2opt(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh)
        result['algorithm'] = 'Dijkstra (NN+2opt fallback, >18 stops)'
        return result

    if m == 0:
        total_km = dist_m[start_idx][dest_idx] * traffic_factor
        path     = [stops[start_idx], stops[dest_idx]]
        return {
            'algorithm':   'Dijkstra',
            'path':        [s['name'] for s in path],
            'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path],
            'total_km':    round(total_km, 2),
            'eta_mins':    eta_from_km(total_km, bus_speed_kmh, path, traffic_factor),
            'stops_count': 2,
        }

    # dp[mask][i] = min cost to reach middle[i] having visited the set of
    # middle stops indicated by mask, starting from start_idx
    INF   = float('inf')
    dp    = [[INF] * m for _ in range(1 << m)]
    parent = [[-1] * m for _ in range(1 << m)]

    for i in range(m):
        dp[1 << i][i] = dist_m[start_idx][middle[i]] * traffic_factor

    for mask in range(1, 1 << m):
        for u in range(m):
            if not (mask >> u & 1):
                continue
            if dp[mask][u] == INF:
                continue
            for v in range(m):
                if mask >> v & 1:
                    continue
                new_mask = mask | (1 << v)
                new_cost = dp[mask][u] + dist_m[middle[u]][middle[v]] * traffic_factor
                if new_cost < dp[new_mask][v]:
                    dp[new_mask][v]    = new_cost
                    parent[new_mask][v] = u

    full_mask = (1 << m) - 1
    best_last, best_total = 0, INF
    for u in range(m):
        cost = dp[full_mask][u] + dist_m[middle[u]][dest_idx] * traffic_factor
        if cost < best_total:
            best_total = cost
            best_last  = u

    # Reconstruct path
    path_middle = []
    mask = full_mask
    node = best_last
    while node != -1:
        path_middle.append(middle[node])
        prev   = parent[mask][node]
        mask  ^= (1 << node)
        node   = prev
    path_middle.reverse()

    ordered  = [start_idx] + path_middle + [dest_idx]
    path     = [stops[i] for i in ordered]
    total_km = best_total
    return {
        'algorithm':   'Dijkstra (TSP-exact)',
        'path':        [s['name'] for s in path],
        'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path],
        'total_km':    round(total_km, 2),
        'eta_mins':    eta_from_km(total_km, bus_speed_kmh, path, traffic_factor),
        'stops_count': len(path),
    }


# ── 3. A* — TSP via bitmask DP with heuristic pruning ────────────────────────
def astar(stops: List[dict], start_idx: int, dest_idx: int,
          traffic_factor: float = 1.0, bus_speed_kmh: float = 30.0) -> dict:
    """
    A* on the same bitmask state space as Dijkstra, but prioritises states
    with the smallest g + h where h = haversine from last visited stop to
    destination (admissible lower bound).

    Falls back to NN+2opt for m > 18.
    """
    n      = len(stops)
    dist_m = build_dist_matrix(stops)
    middle = [i for i in range(n) if i != start_idx and i != dest_idx]
    m      = len(middle)

    if m > 18:
        result = nearest_neighbor_2opt(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh)
        result['algorithm'] = 'A* (NN+2opt fallback, >18 stops)'
        return result

    if m == 0:
        total_km = dist_m[start_idx][dest_idx] * traffic_factor
        path     = [stops[start_idx], stops[dest_idx]]
        return {
            'algorithm':   'A* Search',
            'path':        [s['name'] for s in path],
            'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path],
            'total_km':    round(total_km, 2),
            'eta_mins':    eta_from_km(total_km, bus_speed_kmh, path, traffic_factor),
            'stops_count': 2,
        }

    dest = stops[dest_idx]

    def h(last_stop_idx: int, mask: int) -> float:
        # Lower-bound: direct haversine from current stop to destination
        return haversine_km(
            stops[last_stop_idx]['lat'], stops[last_stop_idx]['lng'],
            dest['lat'], dest['lng']
        )

    INF   = float('inf')
    g     = {}
    prev  = {}
    full  = (1 << m) - 1

    # Priority queue: (f, g_cost, current_middle_idx_or_None, mask)
    # State: (mask of visited middles, last_physical_stop_idx)
    open_pq = []
    start_state = (0, -1)  # mask=0, last=-1 means we are at start_idx
    g[start_state] = 0.0
    heapq.heappush(open_pq, (0.0 + h(start_idx, 0), 0.0, start_state))
    prev[start_state] = None

    goal_state = None
    goal_cost  = INF

    while open_pq:
        f_est, g_cost, state = heapq.heappop(open_pq)
        mask, last_m = state

        if g_cost > g.get(state, INF) + 1e-9:
            continue

        # Derive physical index of last visited stop
        last_phys = middle[last_m] if last_m >= 0 else start_idx

        if mask == full:
            # All middles visited — go to destination
            cost_to_dest = g_cost + dist_m[last_phys][dest_idx] * traffic_factor
            if cost_to_dest < goal_cost:
                goal_cost  = cost_to_dest
                goal_state = state
            continue

        for v in range(m):
            if mask >> v & 1:
                continue
            new_mask  = mask | (1 << v)
            new_state = (new_mask, v)
            new_g     = g_cost + dist_m[last_phys][middle[v]] * traffic_factor
            if new_g < g.get(new_state, INF):
                g[new_state]    = new_g
                prev[new_state] = state
                new_f = new_g + h(middle[v], new_mask)
                heapq.heappush(open_pq, (new_f, new_g, new_state))

    if goal_state is None:
        result = nearest_neighbor_2opt(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh)
        result['algorithm'] = 'A* (fallback to NN+2opt)'
        return result

    # Reconstruct
    path_middle = []
    state = goal_state
    while state is not None:
        _, last_m = state
        if last_m >= 0:
            path_middle.append(middle[last_m])
        state = prev.get(state)
    path_middle.reverse()

    ordered  = [start_idx] + path_middle + [dest_idx]
    path     = [stops[i] for i in ordered]
    return {
        'algorithm':   'A* Search (TSP-exact)',
        'path':        [s['name'] for s in path],
        'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path],
        'total_km':    round(goal_cost, 2),
        'eta_mins':    eta_from_km(goal_cost, bus_speed_kmh, path, traffic_factor),
        'stops_count': len(path),
    }


# ── 4. GENETIC ALGORITHM — adaptive params, tournament selection ─────────────
def genetic_algorithm(stops: List[dict], start_idx: int, dest_idx: int,
                      traffic_factor: float = 1.0,
                      bus_speed_kmh: float = 30.0,
                      pop_size: int = 0, generations: int = 0) -> dict:
    """
    Population-based TSP solver.

    Adaptive parameters:
      - Population scales with route size: max(60, m * 8)
      - Generations scale with route size: max(150, m * 12)
      - Mutation rate starts at 15% and drops to 5% over the run (annealing)
      - Tournament selection (k=3) replaces naive top-50% truncation
    """
    n      = len(stops)
    dist_m = build_dist_matrix(stops)
    middle = [i for i in range(n) if i != start_idx and i != dest_idx]

    if not middle:
        return nearest_neighbor_2opt(stops, start_idx, dest_idx, traffic_factor, bus_speed_kmh)

    m = len(middle)

    # Adaptive parameters
    if pop_size  <= 0: pop_size  = max(60, m * 8)
    if generations <= 0: generations = max(150, m * 12)

    def make_ind():
        shuffled = middle[:]
        random.shuffle(shuffled)
        return [start_idx] + shuffled + [dest_idx]

    def cost(ind):
        return route_cost(ind, dist_m, traffic_factor)

    def tournament(pop, k=3):
        contestants = random.sample(pop, min(k, len(pop)))
        return min(contestants, key=cost)

    def crossover(p1, p2):
        # Order-crossover (OX): preserves relative order from both parents
        size = len(middle)
        a, b = sorted(random.sample(range(size), 2))
        segment = p1[1:1 + size][a:b + 1]
        taken   = set(segment)
        rest    = [g for g in p2[1:-1] if g not in taken]
        child   = [start_idx] + rest[:a] + segment + rest[a:] + [dest_idx]
        return child

    def mutate(ind, rate):
        ind = ind[:]
        for i in range(1, len(ind) - 1):
            if random.random() < rate:
                j = random.randint(1, len(ind) - 2)
                ind[i], ind[j] = ind[j], ind[i]
        return ind

    population = [make_ind() for _ in range(pop_size)]
    best       = min(population, key=cost)

    for gen in range(generations):
        # Adaptive mutation: anneal from 0.15 → 0.05
        rate = 0.15 - 0.10 * (gen / generations)

        children = []
        while len(children) < pop_size:
            p1 = tournament(population)
            p2 = tournament(population)
            child = mutate(crossover(p1, p2), rate)
            children.append(child)

        # Elitism: always keep the best individual
        population = children
        population[0] = best

        gen_best = min(population, key=cost)
        if cost(gen_best) < cost(best):
            best = gen_best

    total_km = cost(best)
    path     = [stops[i] for i in best]
    return {
        'algorithm':   'Genetic Algorithm',
        'path':        [s['name'] for s in path],
        'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path],
        'total_km':    round(total_km, 2),
        'eta_mins':    eta_from_km(total_km, bus_speed_kmh, path, traffic_factor),
        'stops_count': len(path),
        'generations': generations,
        'population':  pop_size,
    }


# ── 5. Q-LEARNING RL — cached Q-table, more episodes ────────────────────────
def rl_qlearning(stops: List[dict], start_idx: int, dest_idx: int,
                 traffic_factor: float = 1.0,
                 bus_speed_kmh: float = 30.0,
                 episodes: int = 0,
                 alpha: float = 0.3,
                 gamma: float = 0.9,
                 epsilon_start: float = 0.3) -> dict:
    """
    ε-greedy Q-Learning with:
      - In-memory Q-table cache keyed by route fingerprint so repeated calls
        continue training rather than starting from scratch.
      - Adaptive episode count: max(500, m * 80)
      - ε-decay: exponential from epsilon_start → 0.01
      - Demand-aware reward: visiting a high-demand stop early gets a bonus
        proportional to ln(1 + demand).
    """
    n      = len(stops)
    dist_m = build_dist_matrix(stops)

    m = n - 2  # intermediate stops count
    if episodes <= 0:
        episodes = max(500, m * 80)

    # Load or initialise Q-table from cache
    fp = _route_fingerprint(stops, start_idx, dest_idx)
    Q  = _ql_cache.get(fp, np.zeros((n, n)))

    best_path, best_cost = [], float('inf')
    epsilon = epsilon_start

    for ep in range(episodes):
        visited = {start_idx}
        state   = start_idx
        path    = [start_idx]
        total   = 0.0

        while True:
            unvisited = [i for i in range(n) if i not in visited]
            if not unvisited:
                break

            # Force destination only when all intermediates are done
            remaining_non_dest = [i for i in unvisited if i != dest_idx]
            if not remaining_non_dest:
                action = dest_idx
            elif random.random() < epsilon:
                action = random.choice(remaining_non_dest)
            else:
                q_vals = [(Q[state][i], i) for i in remaining_non_dest]
                action = max(q_vals, key=lambda x: x[0])[1]

            dist_cost = dist_m[state][action] * traffic_factor
            demand    = stops[action].get('demand', 0) or 0
            # Reward = -distance + demand bonus (serve busy stops early)
            reward   = -dist_cost + math.log1p(demand) * 0.5
            total   += dist_cost

            next_uv  = [i for i in range(n) if i not in visited and i != action]
            max_next = max((Q[action][i] for i in next_uv), default=0.0)
            Q[state][action] += alpha * (reward + gamma * max_next - Q[state][action])

            visited.add(action)
            path.append(action)
            state = action
            if action == dest_idx:
                break

        if dest_idx not in path:
            total += dist_m[state][dest_idx] * traffic_factor
            path.append(dest_idx)

        if total < best_cost:
            best_cost = total
            best_path = path[:]

        # Exponential ε-decay
        epsilon = max(0.01, epsilon_start * (0.9985 ** ep))

    # Persist updated Q-table
    _ql_cache[fp] = Q

    path_stops = [stops[i] for i in best_path]
    return {
        'algorithm':   'Reinforcement Learning (Q-Learning)',
        'path':        [s['name'] for s in path_stops],
        'path_coords': [{'name': s['name'], 'lat': s['lat'], 'lng': s['lng']} for s in path_stops],
        'total_km':    round(best_cost, 2),
        'eta_mins':    eta_from_km(best_cost, bus_speed_kmh, path_stops, traffic_factor),
        'stops_count': len(path_stops),
        'episodes':    episodes,
        'q_cached':    fp in _ql_cache,
    }


# ── AUDIT HELPER ─────────────────────────────────────────────────────────────
def audit_route(stops: List[dict], traffic_factor: float = 1.0,
                bus_speed_kmh: float = 30.0) -> dict:
    """
    Compare unoptimised (input order) vs NN+2opt total distance and ETA.
    """
    if len(stops) < 2:
        return {
            'before_km': 0, 'after_km': 0,
            'before_eta_mins': 0, 'after_eta_mins': 0,
            'improvement_km': 0, 'improvement_pct': 0,
            'time_saved_mins': 0,
        }

    before_km  = route_km(stops, traffic_factor)
    before_eta = eta_from_km(before_km, bus_speed_kmh, stops, traffic_factor)

    result     = nearest_neighbor_2opt(stops, 0, len(stops) - 1, traffic_factor, bus_speed_kmh)
    after_km   = result['total_km']
    after_eta  = result['eta_mins']

    improvement_km  = round(before_km - after_km, 3)
    improvement_pct = round((improvement_km / before_km) * 100, 1) if before_km > 0 else 0
    time_saved      = round(before_eta - after_eta, 1)

    return {
        'before_km':        round(before_km, 2),
        'after_km':         after_km,
        'before_eta_mins':  before_eta,
        'after_eta_mins':   after_eta,
        'before_order':     [s['name'] for s in stops],
        'after_order':      result['path'],
        'improvement_km':   improvement_km,
        'improvement_pct':  improvement_pct,
        'time_saved_mins':  time_saved,
    }
