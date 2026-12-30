import React, { useContext, useState, useEffect } from 'react';
import { AppContext } from '../context/AppContext';
import { 
  Bus, Users, AlertTriangle, Play, CheckCircle, Flame, ArrowRight
} from 'lucide-react';
import { 
  Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, BarElement, Title, Tooltip, Legend, Filler 
} from 'chart.js';
import { Line } from 'react-chartjs-2';
import { SkeletonDashboard } from './SkeletonLoader';

ChartJS.register(
  CategoryScale, LinearScale, PointElement, LineElement, BarElement, Title, Tooltip, Legend, Filler
);

const DashboardView = ({ setCurrentView }) => {
  const { buses, students, alerts, weather, academicPeriod, theme, fetchOccupancyTrend, fetchAttendanceStats, busesLoading } = useContext(AppContext);

  const [chartData,    setChartData]    = useState({ labels: ['07:00 AM','07:15 AM','07:30 AM','07:45 AM','08:00 AM','08:15 AM','08:30 AM'], actual: [0,0,0,0,0,0,0], predicted: [15,30,52,78,65,34,12] });
  const [liveStats,    setLiveStats]    = useState(null);

  useEffect(() => {
    const load = async () => {
      const [trend, stats] = await Promise.all([
        fetchOccupancyTrend(),
        fetchAttendanceStats(),
      ]);
      if (trend) setChartData({ labels: trend.labels, actual: trend.actual, predicted: trend.predicted });
      if (stats) setLiveStats(stats);
    };
    load();
  }, []);

  // Compute live stats from context buses
  const activeBuses  = buses.filter(b => b.status === 'On Route' || b.status === 'Delayed').length;
  const delayedBuses = buses.filter(b => b.status === 'Delayed').length;
  let totalCapacity = 0, totalOccupied = 0;
  buses.forEach(b => {
    if (b.status === 'On Route' || b.status === 'Delayed') {
      totalCapacity += b.capacity;
      totalOccupied += b.occupied;
    }
  });
  const occupancyPercent = totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 100) : 0;

  // Use live DB counts if available, else fallback to context state
  const boardedCount     = liveStats?.totals?.boarded    ?? students.filter(s => s.attendanceStatus === 'Boarded').length;
  const predictedBoarding = liveStats?.totals?.totalStudents ?? students.length;

  const hourlyData = {
    labels: chartData.labels,
    datasets: [
      {
        label: 'Predicted Boarding (AI Models)',
        data: chartData.predicted,
        fill: true,
        borderColor: '#b06b14',
        backgroundColor: 'rgba(176, 107, 20, 0.08)',
        tension: 0.4,
        borderWidth: 2,
      },
      {
        label: 'Actual Boarded (Scans)',
        data: chartData.actual,
        fill: true,
        borderColor: '#1a5c4b',
        backgroundColor: 'rgba(26, 92, 75, 0.10)',
        tension: 0.4,
        borderWidth: 2,
      }
    ]
  };

  const tickColor = theme === 'dark' ? '#c5c6bf' : '#434845';
  const gridColor = theme === 'dark' ? 'rgba(197,198,191,0.10)' : 'rgba(67,72,69,0.10)';

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: { color: tickColor, font: { family: 'Inter', size: 11 } }
      },
      tooltip: {
        mode: 'index',
        intersect: false
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        grid: { color: gridColor },
        ticks: { color: tickColor, font: { family: 'Inter', size: 10 } }
      },
      x: {
        grid: { color: gridColor },
        ticks: { color: tickColor, font: { family: 'Inter', size: 10 } }
      }
    }
  };

  // Show skeleton while buses are loading for the first time
  if (busesLoading && buses.length === 0) return <SkeletonDashboard />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* ── Page Overview Header ── */}
      <div className="page-hero">
        <div>
          <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            Operations Overview
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            Weather: <strong style={{ color: 'var(--text-primary)' }}>{weather}</strong> &nbsp;·&nbsp;
            Term: <strong style={{ color: 'var(--text-primary)' }}>{academicPeriod}</strong>
          </p>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => setCurrentView('predictive-boarding')}
        >
          <span>Prediction Settings</span>
          <ArrowRight size={14} />
        </button>
      </div>

      {/* Grid of four Stats Widgets */}
      <div className="dashboard-grid">

        <div className="stats-card">
          <div className="stats-info">
            <h4>Active Fleet</h4>
            <h2 className="telemetry-mono">
              {activeBuses} <span style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-muted)' }}>/ {buses.length}</span>
            </h2>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              Currently dispatched
            </div>
          </div>
          <div className="stats-icon primary-light">
            <Bus size={18} />
          </div>
        </div>

        <div className="stats-card">
          <div className="stats-info">
            <h4>Fleet Occupancy</h4>
            <h2 className="telemetry-mono">{occupancyPercent}%</h2>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              {totalOccupied} / {totalCapacity} seats filled
            </div>
            <div style={{ width: '100%', height: 5, background: 'var(--bg-tertiary)', borderRadius: 3, marginTop: 6, overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.min(occupancyPercent, 100)}%`,
                  height: '100%',
                  background: 'var(--primary)',
                  borderRadius: 3,
                }}
              />
            </div>
          </div>
          <div className="stats-icon cyan-light">
            <Users size={18} />
          </div>
        </div>

        <div className="stats-card">
          <div className="stats-info">
            <h4>Students Boarded</h4>
            <h2 className="telemetry-mono">
              {boardedCount} <span style={{ fontSize: '0.95rem', fontWeight: 500, color: 'var(--text-muted)' }}>/ {predictedBoarding}</span>
            </h2>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
              Verified attendance today
            </div>
          </div>
          <div className="stats-icon emerald-light">
            <CheckCircle size={18} />
          </div>
        </div>

        <div className="stats-card">
          <div className="stats-info">
            <h4>Delayed Buses</h4>
            <h2 className="telemetry-mono" style={{ color: delayedBuses > 0 ? 'var(--rose)' : 'var(--text-primary)' }}>
              {delayedBuses}
            </h2>
            <div style={{ fontSize: '0.74rem', color: delayedBuses > 0 ? 'var(--rose)' : 'var(--emerald)' }}>
              {delayedBuses === 0 ? 'All routes on schedule' : 'Needs attention'}
            </div>
          </div>
          <div className="stats-icon" style={{
            background: delayedBuses > 0 ? 'var(--rose-soft)' : 'var(--emerald-soft)',
            color: delayedBuses > 0 ? 'var(--rose)' : 'var(--emerald)',
          }}>
            <AlertTriangle size={18} />
          </div>
        </div>

      </div>

      {/* Two Column Grid */}
      <div className="two-col-grid">

        {/* Boarding Activity Chart */}
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="glass-card-header">
            <h3 className="glass-card-title">Daily Boarding Load</h3>
            <span className="badge badge-inactive">Today</span>
          </div>
          <div style={{ flex: 1, minHeight: '280px' }}>
            <Line data={hourlyData} options={chartOptions} />
          </div>
        </div>

        {/* Live System Alerts Feed */}
        <div className="glass-card" style={{ display: 'flex', flexDirection: 'column' }}>
          <div className="glass-card-header">
            <h3 className="glass-card-title">Recent Alerts</h3>
            <span className="badge badge-inactive">{alerts.length}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', overflowY: 'auto', maxHeight: '320px', paddingRight: '4px' }}>
            {alerts.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 0', fontSize: '0.85rem', color: 'var(--text-muted)' }}>No alerts logged today.</div>
            ) : (
              alerts.map(alert => {
                const colors = { danger: 'var(--rose)', warning: 'var(--amber)', success: 'var(--emerald)', info: 'var(--cyan)' };
                const softs  = { danger: 'var(--rose-soft)', warning: 'var(--amber-soft)', success: 'var(--emerald-soft)', info: 'var(--cyan-soft)' };
                const c = colors[alert.type] || colors.info;
                const s = softs[alert.type] || softs.info;
                return (
                  <div key={alert.id} style={{
                    padding: '12px 16px', borderRadius: '14px',
                    background: s, borderLeft: `4px solid ${c}`,
                    display: 'flex', flexDirection: 'column', gap: '4px',
                    transition: 'all 0.2s ease',
                    boxShadow: '0 2px 8px rgba(0,0,0,0.03)'
                  }}
                    onMouseEnter={e => {
                      e.currentTarget.style.transform = 'translateX(4px)';
                      e.currentTarget.style.boxShadow = '0 6px 16px rgba(0,0,0,0.08)';
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.transform = 'translateX(0)';
                      e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.03)';
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: 800, color: c, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                        {alert.type.toUpperCase()} ALERT
                      </span>
                      <span className="telemetry-mono" style={{ fontSize: '0.66rem', color: 'var(--text-muted)' }}>{alert.time}</span>
                    </div>
                    <p style={{ fontSize: '0.82rem', color: 'var(--text-primary)', margin: 0, lineHeight: 1.45 }}>{alert.message}</p>
                  </div>
                );
              })
            )}
          </div>
          <button 
            className="btn btn-secondary" 
            style={{ width: '100%', padding: '8px', fontSize: '0.78rem', marginTop: '16px' }}
            onClick={() => setCurrentView('notifications-alerts')}
          >
            <span>View All Notifications</span>
            <ArrowRight size={13} />
          </button>
        </div>

      </div>

      {/* Fleet Live Quick-status */}
      <div className="glass-card">
        <div className="glass-card-header">
          <h3 className="glass-card-title">Fleet Route Summary</h3>
          <button
            className="btn btn-secondary"
            style={{ padding: '6px 12px', fontSize: '0.78rem' }}
            onClick={() => setCurrentView('live-tracking')}
          >
            Open Live Map
          </button>
        </div>
        
        <div className="table-container">
          <table className="custom-table">
            <thead>
              <tr>
                <th>Bus No.</th>
                <th>Assigned Route</th>
                <th>Driver</th>
                <th>Occupancy</th>
                <th>Next Scheduled Stop</th>
                <th>Distance</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {buses.map(bus => {
                const occPct = bus.capacity > 0 ? Math.min(100, Math.round(((bus.occupied || 0) / bus.capacity) * 100)) : 0;
                return (
                <tr key={bus.id}>
                  <td style={{ fontWeight: 'bold', color: 'var(--cyan)' }}>{bus.number}</td>
                  <td>
                    <div>{bus.route}</div>
                    {bus.lastOptimizedAt && (
                      <div style={{ fontSize: '0.64rem', color: 'var(--emerald)', fontWeight: 600 }}>Optimized ✓</div>
                    )}
                  </td>
                  <td>{bus.driver}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{ width: '72px', height: '7px', background: 'var(--bg-tertiary)', borderRadius: '99px', overflow: 'hidden' }}>
                        <div style={{
                          width: `${occPct}%`,
                          height: '100%',
                          background: `linear-gradient(90deg, var(--primary), var(--cyan))`,
                          borderRadius: '99px',
                          transition: 'width 0.4s ease'
                        }}></div>
                      </div>
                      <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>{bus.occupied || 0}/{bus.capacity || 0}</span>
                    </div>
                  </td>
                  <td>{bus.nextStop} (ETA: {bus.eta}m)</td>
                  <td style={{ color: 'var(--cyan)', fontWeight: 600, fontSize: '0.8rem' }}>
                    {bus.totalRouteDistanceKm != null ? `${bus.totalRouteDistanceKm} km` : '—'}
                  </td>
                  <td>
                    <span className={`badge ${
                      bus.status === 'On Route' ? 'badge-active' :
                      bus.status === 'Delayed' ? 'badge-warning' :
                      bus.status === 'Emergency' ? 'badge-danger' : 'badge-info'
                    }`}>
                      {bus.status}
                    </span>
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

export default DashboardView;
