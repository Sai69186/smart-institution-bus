import React, { useContext, useEffect, useState } from 'react';
import { Bar } from 'react-chartjs-2';
import {
  Chart as ChartJS, CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, ArcElement,
} from 'chart.js';
import { BarChart3, TrendingUp, PieChart, RefreshCw, Route, CheckCircle2 } from 'lucide-react';
import { AppContext } from '../context/AppContext';

ChartJS.register(CategoryScale, LinearScale, BarElement, Title, Tooltip, Legend, ArcElement);

const RealTimeAnalyticsView = () => {
  const { buses, fetchAttendanceStats, fetchOccupancyTrend, theme } = useContext(AppContext);

  const [stats,   setStats]   = useState(null);
  const [trend,   setTrend]   = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const [s, t] = await Promise.all([fetchAttendanceStats(), fetchOccupancyTrend()]);
    setStats(s);
    setTrend(t);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  // Compute accurate live fleet metrics from buses in context
  const activeBuses    = buses.filter(b => b.status === 'On Route' || b.status === 'Delayed');
  const delayedBuses   = buses.filter(b => b.status === 'Delayed');
  const optimizedBuses = buses.filter(b => Boolean(b.lastOptimizedAt));
  const totalCap       = buses.reduce((a, b) => a + (b.capacity || 0), 0);
  const totalOcc       = buses.reduce((a, b) => a + (b.occupied || 0), 0);
  const activeCap      = activeBuses.reduce((a, b) => a + (b.capacity || 0), 0);
  const activeOcc      = activeBuses.reduce((a, b) => a + (b.occupied || 0), 0);
  const loadFactor     = activeCap > 0
    ? `${((activeOcc / activeCap) * 100).toFixed(1)}%`
    : (totalCap > 0 ? `${((totalOcc / totalCap) * 100).toFixed(1)}%` : '—');
  const activeRatio    = buses.length > 0 ? `${((activeBuses.length / buses.length) * 100).toFixed(1)}%` : '—';
  const totalRouteKm   = buses.reduce((s, b) => s + (Number(b.totalRouteDistanceKm) || 0), 0);

  // Boarding load chart — real DB data only (no fake hardcoded series)
  const boardingLabels = trend?.labels    || ['07:00 AM','07:15 AM','07:30 AM','07:45 AM','08:00 AM','08:15 AM','08:30 AM'];
  const boardingActual = trend?.actual    || boardingLabels.map(() => 0);
  const boardingPred   = trend?.predicted || boardingLabels.map(() => 0);

  const peakPeriodsData = {
    labels: boardingLabels,
    datasets: [
      {
        label: 'Actual Boarding',
        data: boardingActual,
        backgroundColor: 'rgba(26, 92, 75, 0.78)',
        borderColor: '#1a5c4b',
        borderWidth: 1,
        borderRadius: 4,
      },
      {
        label: 'AI Predicted',
        data: boardingPred,
        backgroundColor: 'rgba(176, 107, 20, 0.45)',
        borderColor: '#b06b14',
        borderWidth: 1,
        borderRadius: 4,
      },
    ],
  };

  // Route-level fleet analysis (occupancy, capacity, distance, optimization status)
  const routeMap = {};
  buses.forEach(b => {
    const key = b.route || b.number || 'Unassigned';
    if (!routeMap[key]) {
      routeMap[key] = {
        route: key,
        buses: 0,
        occ: 0,
        cap: 0,
        stops: b.stopSequence?.length || 0,
        distanceKm: b.totalRouteDistanceKm ?? null,
        lastOptimizedAt: b.lastOptimizedAt || null,
        fuelSum: 0,
        delayed: 0,
      };
    }
    routeMap[key].buses += 1;
    routeMap[key].occ += b.occupied || 0;
    routeMap[key].cap += b.capacity || 0;
    routeMap[key].fuelSum += b.fuel ?? 100;
    if (b.status === 'Delayed') routeMap[key].delayed += 1;
    if (b.lastOptimizedAt && (!routeMap[key].lastOptimizedAt || new Date(b.lastOptimizedAt) > new Date(routeMap[key].lastOptimizedAt))) {
      routeMap[key].lastOptimizedAt = b.lastOptimizedAt;
      if (b.totalRouteDistanceKm != null) routeMap[key].distanceKm = b.totalRouteDistanceKm;
      routeMap[key].stops = b.stopSequence?.length || routeMap[key].stops;
    }
  });
  const routeRows = Object.values(routeMap).sort((a, b) => a.route.localeCompare(b.route));
  const routeLabels = routeRows.map(r => r.route.split('—')[0].trim());
  const routeEfficiency = routeRows.map(r => (r.cap > 0 ? Math.round((r.occ / r.cap) * 100) : 0));

  const routeEfficiencyData = {
    labels: routeLabels,
    datasets: [{
      label: 'Load Factor (%)',
      data: routeEfficiency,
      backgroundColor: routeEfficiency.map(v =>
        v >= 90 ? 'rgba(180,35,24,0.78)' :
        v >= 65 ? 'rgba(176,107,20,0.78)' :
                  'rgba(26,92,75,0.78)'
      ),
      borderRadius: 5,
      borderWidth: 0,
    }],
  };

  // Theme-aware Canvas colors (Chart.js cannot resolve CSS variables!)
  const tickColor = theme === 'dark' ? '#c5c6bf' : '#434845';
  const gridColor = theme === 'dark' ? 'rgba(197,198,191,0.10)' : 'rgba(67,72,69,0.10)';

  const options = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: true, labels: { color: tickColor, font: { size: 11 } } } },
    scales: {
      y: { beginAtZero: true, grid: { color: gridColor }, ticks: { color: tickColor } },
      x: { grid: { color: gridColor }, ticks: { color: tickColor } },
    },
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Overview stats cards */}
      <div className="dashboard-grid">
        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Optimized Fleet</h4>
            <h2>{optimizedBuses.length} / {buses.length}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {totalRouteKm > 0 ? `${totalRouteKm.toFixed(1)} km tracked` : 'Run Route Optimizer'}
            </div>
          </div>
          <div className="stats-icon emerald-light"><CheckCircle2 size={20} /></div>
        </div>

        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Students Boarded</h4>
            <h2>{loading ? '—' : (stats?.totals?.boarded ?? totalOcc)}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
              Delayed buses: {delayedBuses.length}
            </div>
          </div>
          <div className="stats-icon primary-light"><BarChart3 size={20} /></div>
        </div>

        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Fleet Load Factor</h4>
            <h2>{loading ? '—' : loadFactor}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {activeCap > 0 ? `${activeOcc}/${activeCap} active seats` : `${totalOcc}/${totalCap} total seats`}
            </div>
          </div>
          <div className="stats-icon amber-light"><PieChart size={20} /></div>
        </div>

        <div className="glass-card stats-card">
          <div className="stats-info">
            <h4>Active Fleet Ratio</h4>
            <h2>{loading ? '—' : activeRatio}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>
              {activeBuses.length} on road / {buses.length} total
            </div>
          </div>
          <div className="stats-icon cyan-light"><TrendingUp size={20} /></div>
        </div>
      </div>

      {/* Charts */}
      <div className="two-col-grid">
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', minHeight: '340px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <h3 className="glass-card-title">Peak Hour Boarding Load</h3>
            <button className="btn btn-secondary" style={{ padding: '4px 10px', fontSize: '0.72rem' }}
              onClick={load} disabled={loading}>
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
            Actual vs AI predicted boarding — live from DB
          </p>
          <div style={{ flex: 1 }}>
            <Bar data={peakPeriodsData} options={options} />
          </div>
        </div>

        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', minHeight: '340px' }}>
          <h3 className="glass-card-title">Route Load Factor</h3>
          <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
            Live occupancy % per route across the fleet
          </p>
          <div style={{ flex: 1 }}>
            {routeRows.length === 0 ? (
              <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: '0.82rem' }}>
                No fleet routes found yet.
              </div>
            ) : (
              <Bar data={routeEfficiencyData} options={{ ...options, scales: { ...options.scales, y: { ...options.scales.y, max: 100 } } }} />
            )}
          </div>
        </div>
      </div>

      {/* Route-level Fleet Optimization & Utilization Analysis */}
      <div className="glass-card">
        <div className="glass-card-header">
          <h3 className="glass-card-title"><Route size={18} /> Route &amp; Optimization Analysis</h3>
          <span className="badge badge-info">{routeRows.length} Routes · Live Sync</span>
        </div>
        <div className="table-container">
          <table className="custom-table">
            <thead>
              <tr>
                <th>Route</th>
                <th>Buses</th>
                <th>Stops</th>
                <th>Occupancy</th>
                <th>Avg Fuel</th>
                <th>Optimized Distance</th>
                <th>Optimization Status</th>
              </tr>
            </thead>
            <tbody>
              {routeRows.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: 24 }}>
                    No routes available yet.
                  </td>
                </tr>
              ) : routeRows.map(r => {
                const pct = r.cap > 0 ? Math.round((r.occ / r.cap) * 100) : 0;
                const avgFuel = r.buses > 0 ? Math.round(r.fuelSum / r.buses) : 100;
                return (
                  <tr key={r.route}>
                    <td style={{ fontWeight: 700 }}>{r.route}</td>
                    <td>{r.buses}</td>
                    <td>{r.stops}</td>
                    <td>
                      <span style={{ fontWeight: 700, color: pct >= 90 ? 'var(--rose)' : pct >= 65 ? 'var(--amber)' : 'var(--emerald)' }}>
                        {r.occ}/{r.cap} ({pct}%)
                      </span>
                    </td>
                    <td style={{ color: avgFuel < 30 ? 'var(--rose)' : 'var(--text-primary)' }}>{avgFuel}%</td>
                    <td style={{ color: 'var(--cyan)', fontWeight: 600 }}>
                      {r.distanceKm != null ? `${r.distanceKm} km` : '—'}
                    </td>
                    <td>
                      {r.lastOptimizedAt ? (
                        <span className="badge badge-active" title={new Date(r.lastOptimizedAt).toLocaleString()}>
                          Optimized ✓
                        </span>
                      ) : (
                        <span className="badge badge-warning">Pending</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
};

export default RealTimeAnalyticsView;
