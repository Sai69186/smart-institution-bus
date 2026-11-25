import React, { useState, useContext, useEffect, useRef } from 'react';
import { AppContext, STOP_COORDS } from '../context/AppContext';
import { Compass, RefreshCw, Gauge, Map, Sparkles } from 'lucide-react';
import RouteExplanation from './RouteExplanation';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Tooltip, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

// Fix Leaflet icons
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

const stopDot = (color, size = 12) => L.divIcon({
  className: '',
  html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.3)"></div>`,
  iconSize: [size,size], iconAnchor: [size/2,size/2]
});

// Fetch real road geometry from OSRM public API
async function fetchRoadPath(waypoints) {
  if (!waypoints || waypoints.length < 2) return null;
  try {
    const coords = waypoints.map(([lat, lng]) => `${lng},${lat}`).join(';');
    const res = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data.code !== 'Ok' || !data.routes?.[0]) return null;
    return data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
  } catch { return null; }
}

// Auto-fit map to show all route stops
const FitBounds = ({ paths }) => {
  const map = useMap();
  useEffect(() => {
    const allPts = paths.flat();
    if (allPts.length > 0) {
      map.fitBounds(allPts, { padding: [30, 30] });
    }
  }, [paths.length]);
  return null;
};

// Real routes matching the new seed data
const ROUTES = [
  { id: 'A', name: 'Route A — Guntur → VLARA',       color: '#6366f1', stops: ['Guntur RTC Complex','Arundelpet Junction','Guntur Highway Gate','Nallapadu Gate','Ippatam Village','Vadlamudi Bus Stand','Vignan LARA — Main Campus'] },
  { id: 'B', name: 'Route B — Tenali → VLARA',        color: '#06b6d4', stops: ['Tenali Bus Stand','Tenali Railway Station Stop','Kolluru Village','Pedaparupudi Junction','Kollipara Village Stop','Vadlamudi Junction','Vignan LARA — Main Campus'] },
  { id: 'C', name: 'Route C — Amaravati → VLARA',     color: '#10b981', stops: ['Amaravati Capital Stop','Undavalli Junction','Tadepalli Gate','Mangalagiri Bypass','Guntur Highway Gate','Vadlamudi Bus Stand','Vignan LARA — Main Campus'] },
  { id: 'D', name: 'Route D — Chebrolu → VLARA',      color: '#f59e0b', stops: ['Chebrolu Bus Stand','Chebrolu Cross Roads','Thullur Village','Vadlamudi Bus Stand','Vignan LARA — Main Campus'] },
  { id: 'E', name: 'Route E — Narasaraopeta → VLARA', color: '#ec4899', stops: ['Narasaraopeta Bus Stand','Sattenapalli Junction','Guntur RTC Complex','Guntur Highway Gate','Vadlamudi Bus Stand','Vignan LARA — Main Campus'] },
  { id: 'F', name: 'Route F — Bapatla → VLARA',       color: '#f97316', stops: ['Bapatla Bus Stand','Cherukupalli Junction','Repalle Bus Stand','Ponnuru Bus Stand','Tenali Bus Stand','Vignan LARA — Main Campus'] },
  { id: 'G', name: 'Route G — Repalle → VLARA',       color: '#8b5cf6', stops: ['Repalle Bus Stand','Karlapalem Stop','Ponnuru Bus Stand','Kolluru Village','Tenali Bus Stand','Pedaparupudi Junction','Vignan LARA — Main Campus'] },
  { id: 'H', name: 'Route H — Gollapudi → VLARA',     color: '#14b8a6', stops: ['Gollapudi Bus Stop','Vijayawada Bypass','Kankipadu Road Stop','Tadepalli Gate','Mangalagiri Bypass','Guntur Highway Gate','Vadlamudi Bus Stand','Vignan LARA — Main Campus'] },
  { id: 'I', name: 'Route I — Ponnuru → VLARA',       color: '#84cc16', stops: ['Ponnuru Bus Stand','Muppalla Village','Bhattiprolu Stop','Tenali Bus Stand','Pedaparupudi Junction','Vignan LARA — Main Campus'] },
];

const ALGOS = {
  'Dijkstra Algorithm':       'Shortest path using static distance matrices.',
  'A* Search':                'Dijkstra + haversine heuristic for faster convergence.',
  'Genetic Algorithm':        'Evolves optimal stop sequences to minimise total travel time.',
  'Reinforcement Learning':   'Adapts routes using real-time GPS and congestion data.',
  'Nearest-Neighbor + 2-opt': 'Fast greedy tour with 2-opt improvement pass.',
};

const RouteOptimizationView = () => {
  const { buses, optimizeRoute, weather, triggerToast, dbStopCoords = {} } = useContext(AppContext);

  const resolveCoord = (name) => dbStopCoords[name] || STOP_COORDS[name] || null;
  const stopToObj = (name) => {
    const coord = resolveCoord(name);
    return coord ? { name, lat: coord.lat, lng: coord.lng } : { name, lat: 16.2356, lng: 80.5605 };
  };

  // Build unified route list — live DB buses take priority, fall back to static ROUTES
  // Deduplicate by route name so multiple buses on same route show as one line
  const COLORS = ['#6366f1','#06b6d4','#10b981','#f59e0b','#ec4899','#f97316','#8b5cf6','#14b8a6','#84cc16','#ef4444'];
  const displayRoutes = React.useMemo(() => {
    if (buses && buses.length > 0) {
      const seen = new Set();
      return buses
        .filter(b => b.stopSequence?.length > 1)
        .reduce((acc, b) => {
          const key = b.route || b.number;
          if (!seen.has(key)) {
            seen.add(key);
            acc.push({
              id:    b.number,           // use bus number as unique id
              name:  b.route || b.number,
              color: COLORS[acc.length % COLORS.length],
              stops: b.stopSequence,
            });
          }
          return acc;
        }, []);
    }
    return ROUTES;
  }, [buses]);

  const [selectedAlgo,  setSelectedAlgo]  = useState('Dijkstra Algorithm');
  const [avoidTraffic,  setAvoidTraffic]  = useState(true);
  const [isComputing,   setIsComputing]   = useState(false);
  const [optimized,     setOptimized]     = useState(false);
  // Start with ALL routes active so all stops are visible immediately
  const [activeRoutes,  setActiveRoutes]  = useState(() => displayRoutes.map(r => r.id));
  const [results,       setResults]       = useState({});
  const [roadPaths,     setRoadPaths]     = useState({});

  const ALGO_KEY_MAP = {
    'Dijkstra Algorithm':       'Dijkstra',
    'A* Search':                'AStar',
    'Genetic Algorithm':        'Genetic',
    'Reinforcement Learning':   'RL',
    'Nearest-Neighbor + 2-opt': 'NN2opt',
  };

  // Fetch OSRM road paths for all active routes — re-runs when displayRoutes or activeRoutes change
  useEffect(() => {
    const fetchPaths = async () => {
      const newPaths = {};
      for (const route of displayRoutes.filter(r => activeRoutes.includes(r.id))) {
        const waypoints = route.stops.map(s => resolveCoord(s)).filter(Boolean).map(c => [c.lat, c.lng]);
        if (waypoints.length >= 2) {
          const road = await fetchRoadPath(waypoints);
          newPaths[route.id] = { before: road || waypoints, after: null };
        }
      }
      setRoadPaths(prev => ({ ...prev, ...newPaths }));
    };
    fetchPaths();
  }, [activeRoutes.join(','), displayRoutes.map(r => r.id).join(',')]);

  const runOptimizer = async () => {
    setIsComputing(true);
    setOptimized(false);
    const algoKey = ALGO_KEY_MAP[selectedAlgo] || 'NN2opt';
    const newResults = {};
    const newPaths   = { ...roadPaths };

    const COLORS = ['#6366f1','#06b6d4','#10b981','#f59e0b','#ec4899','#f97316','#8b5cf6','#14b8a6','#84cc16','#ef4444'];

    // Build routes from live DB buses — each bus includes ALL its stops (villages included)
    // Fall back to static ROUTES only if no buses are in the DB yet
    const liveRoutes = buses && buses.length > 0
      ? buses
          .filter(b => b.stopSequence?.length > 1)
          .reduce((acc, b) => {
            if (!acc.find(r => r.name === b.route)) {
              acc.push({
                id:    b.number,
                name:  b.route || b.number,
                color: COLORS[acc.length % COLORS.length],
                stops: b.stopSequence,  // full stop list including all intermediate villages
              });
            }
            return acc;
          }, [])
      : ROUTES.filter(r => activeRoutes.includes(r.id));

    for (const route of liveRoutes) {
      try {
        const stopObjs = route.stops.map(stopToObj);
        const result   = await optimizeRoute({
          algorithm: algoKey, stops: stopObjs,
          start_name: route.stops[0], traffic_avoidance: avoidTraffic,
        });
        if (result) {
          newResults[route.id] = { ...result, routeName: route.name, routeColor: route.color };

          // Fetch OSRM road path for the OPTIMIZED stop order
          const optimizedWaypoints = (result.path_coords || []).map(s => [s.lat, s.lng]);
          if (optimizedWaypoints.length >= 2) {
            const roadPath = await fetchRoadPath(optimizedWaypoints);
            if (!newPaths[route.id]) newPaths[route.id] = {};
            newPaths[route.id].after = roadPath || optimizedWaypoints;
          }
        }
      } catch { /* AI service down */ }
    }

    setResults(newResults);
    setRoadPaths(newPaths);
    setIsComputing(false);
    setOptimized(true);

    const count = Object.keys(newResults).length;
    triggerToast(
      count > 0
        ? `${selectedAlgo} optimized ${count} route${count > 1 ? 's' : ''}. Road paths loaded.`
        : 'AI service unavailable. Showing planned routes.',
      count > 0 ? 'success' : 'warning'
    );
  };

  const toggleRoute = (id) =>
    setActiveRoutes(prev => prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]);

  // Collect all drawn paths for FitBounds
  const allPaths = Object.values(roadPaths).flatMap(p => [
    ...(p.before || []), ...(p.after || [])
  ]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

      {/* Controls */}
      <div className="grid-responsive">
        <div className="glass-card">
          <h3 className="glass-card-title"><Compass size={18} /> Pathfinder Algorithm</h3>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 14 }}>Select optimisation model</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {Object.entries(ALGOS).map(([algo, desc]) => (
              <label key={algo} style={{
                display: 'flex', alignItems: 'flex-start', gap: 10,
                padding: '10px 12px', borderRadius: 10, cursor: 'pointer',
                background: selectedAlgo === algo ? 'var(--primary-soft)' : 'var(--bg-tertiary)',
                border: `1px solid ${selectedAlgo === algo ? 'var(--primary)' : 'var(--card-border)'}`,
                fontSize: '0.8rem', transition: 'all 0.18s ease'
              }}>
                <input type="radio" name="algo" checked={selectedAlgo === algo}
                  onChange={() => { setSelectedAlgo(algo); setOptimized(false); }}
                  style={{ accentColor: 'var(--primary)', marginTop: 2 }} />
                <div>
                  <div style={{ fontWeight: 600 }}>{algo}</div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>{desc}</div>
                </div>
              </label>
            ))}
          </div>
        </div>

        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <h3 className="glass-card-title" style={{ marginBottom: 14 }}>Constraints & Routes</h3>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: '0.82rem', marginBottom: 16 }}>
              <input type="checkbox" checked={avoidTraffic}
                onChange={e => { setAvoidTraffic(e.target.checked); setOptimized(false); }}
                style={{ accentColor: 'var(--primary)' }} />
              <span>Real-Time Traffic Avoidance</span>
            </label>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.8px', marginBottom: 8 }}>
              Toggle Routes on Map
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
              {displayRoutes.map(r => (
                <button key={r.id} onClick={() => toggleRoute(r.id)} style={{
                  padding: '5px 10px', borderRadius: 99, border: `2px solid ${r.color}`,
                  background: activeRoutes.includes(r.id) ? r.color : 'transparent',
                  color: activeRoutes.includes(r.id) ? '#fff' : r.color,
                  fontWeight: 700, fontSize: '0.68rem', cursor: 'pointer', transition: 'all 0.18s ease',
                  maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  title: r.name,
                }}>
                  {r.id.replace('VL-', '')}
                </button>
              ))}
            </div>
          </div>
          <button className="btn btn-primary" style={{ width: '100%', marginTop: 20 }}
            onClick={runOptimizer} disabled={isComputing}>
            <RefreshCw size={14} className={isComputing ? 'animate-spin' : ''} />
            {isComputing ? 'Computing…' : 'Run Route Optimizer'}
          </button>
        </div>
      </div>

      {/* Map + Stats */}
      <div className="two-col-grid">
        <div className="glass-card" style={{ padding: 16 }}>
          <div className="glass-card-header">
            <h3 className="glass-card-title"><Map size={18} /> Route Network — Vignan LARA</h3>
            {optimized && <span className="badge badge-active">Optimized ✓</span>}
          </div>
          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', margin: '4px 0 10px' }}>
            {optimized
              ? '🟢 Showing optimized road paths (OSRM) — dashed = original planned route'
              : '🔵 Showing planned route lines. Run optimizer to see road-accurate optimized paths.'}
          </div>
          <div style={{ height: 420, borderRadius: 14, overflow: 'hidden', border: '1px solid var(--card-border)' }}>
            <MapContainer
              center={[16.2380, 80.5560]}
              zoom={9}
              style={{ width: '100%', height: '100%' }}
              scrollWheelZoom
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <FitBounds paths={[allPaths]} />

              {displayRoutes.filter(r => activeRoutes.includes(r.id)).map(route => {
                const rp = roadPaths[route.id];

                // Original planned path — dashed, shown always
                const beforePath = rp?.before;
                // Optimized road path — solid bold, shown after optimization
                const afterPath  = optimized && rp?.after ? rp.after : null;

                return (
                  <React.Fragment key={route.id}>
                    {/* Original planned route — dashed */}
                    {beforePath && beforePath.length > 1 && (
                      <Polyline positions={beforePath}
                        pathOptions={{ color: route.color, weight: 2, opacity: 0.4, dashArray: '8 5' }}>
                        <Tooltip sticky>{route.name} (planned)</Tooltip>
                      </Polyline>
                    )}

                    {/* Optimized road path — solid bold */}
                    {afterPath && afterPath.length > 1 && (
                      <Polyline positions={afterPath}
                        pathOptions={{ color: route.color, weight: 5, opacity: 0.9 }}>
                        <Tooltip sticky>{route.name} — Optimized ✓</Tooltip>
                      </Polyline>
                    )}

                    {/* Stop markers */}
                    {route.stops.map((stopName, i) => {
                      const coord = resolveCoord(stopName);
                      if (!coord) return null;
                      const isLast = i === route.stops.length - 1;
                      return (
                        <Marker key={`${route.id}-${i}`}
                          position={[coord.lat, coord.lng]}
                          icon={stopDot(isLast ? '#6366f1' : route.color, isLast ? 16 : 10)}>
                          <Popup>
                            <div style={{ fontFamily: 'Inter, sans-serif' }}>
                              <div style={{ fontWeight: 700 }}>{isLast ? '🏁' : '📍'} {stopName}</div>
                              <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{route.name}</div>
                            </div>
                          </Popup>
                        </Marker>
                      );
                    })}
                  </React.Fragment>
                );
              })}

              {/* Campus marker */}
              {(() => {
                const campus = resolveCoord('Vignan LARA — Main Campus');
                if (!campus) return null;
                return (
                  <Marker position={[campus.lat, campus.lng]}
                    icon={L.divIcon({ className:'', html:'<div style="font-size:26px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.4))">🏫</div>', iconSize:[30,30], iconAnchor:[15,15] })}>
                    <Popup><strong>🏁 Vignan LARA — Main Campus</strong><br/><small>Final destination for all routes</small></Popup>
                  </Marker>
                );
              })()}
            </MapContainer>
          </div>
        </div>

        {/* Stats */}
        <div className="glass-card">
          <h3 className="glass-card-title"><Gauge size={18} /> Optimization Results</h3>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: 16 }}>
            {optimized ? `Algorithm: ${selectedAlgo}` : 'Run optimizer to see results'}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {Object.entries(results).map(([routeId, res]) => {
              const route = ROUTES.find(r => r.id === routeId);
              return (
                <div key={routeId} style={{ padding: 14, borderRadius: 12, background: 'var(--bg-tertiary)', borderLeft: `4px solid ${route?.color || '#6366f1'}` }}>
                  <div style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.8px', marginBottom: 6 }}>
                    {res.routeName || routeId}
                  </div>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, color: route?.color || 'var(--primary)', marginBottom: 4 }}>
                    📍 {res.stops_count} stops · {res.total_km} km
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                    ETA: <strong style={{ color: 'var(--cyan)' }}>{res.eta_mins} mins</strong>
                    {res.gps_used && <span style={{ color: 'var(--emerald)', marginLeft: 8 }}>📡 Live GPS</span>}
                  </div>
                  <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                    {res.algorithm} · {res.compute_ms}ms · Traffic ×{res.traffic_factor}
                  </div>
                  {res.path && (
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.5 }}>
                      🛣 {res.path.join(' → ')}
                    </div>
                  )}
                </div>
              );
            })}

            {!optimized && [
              { label: 'Travel Time', value: '—', sub: 'Run optimizer to calculate' },
              { label: 'Fuel Savings', value: '—', sub: 'Based on shortest path' },
              { label: 'CO₂ Reduction', value: '—', sub: 'Monthly estimate' },
              { label: 'Stop Wait Time', value: '—', sub: 'Per stop average' },
            ].map(s => (
              <div key={s.label} style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--bg-tertiary)', border: '1px solid var(--card-border)' }}>
                <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', color: 'var(--text-muted)', letterSpacing: '0.8px' }}>{s.label}</div>
                <div style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-muted)' }}>{s.value}</div>
                <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: 2 }}>{s.sub}</div>
              </div>
            ))}
          </div>

          {/* AI Explanation Narration */}
          {optimized && (
            <div style={{ marginTop: 16 }}>
              {(() => {
                const firstResult = Object.values(results)[0];
                return (
                  <RouteExplanation
                    busNumber={firstResult?.routeName || 'Campus Route'}
                    optimizedStops={firstResult?.path || []}
                    distanceKm={firstResult?.total_km}
                    durationMinutes={firstResult?.eta_mins}
                    algorithmUsed={selectedAlgo}
                  />
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default RouteOptimizationView;

