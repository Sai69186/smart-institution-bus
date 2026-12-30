import React, { useState, useEffect, useContext, useRef, useCallback } from 'react';
import {
  Bus, Users, MapPin, Plus, Trash2, Edit3, RefreshCw,
  Upload, Download, CheckCircle, AlertTriangle, Settings,
  BarChart2, Route, UserPlus, Save, Navigation,
  Activity, TrendingUp, Sparkles, Radio, ShieldCheck,
  Calendar, Flame, ArrowRight, Clock, Wifi, WifiOff,
} from 'lucide-react';
import { io as socketIO } from 'socket.io-client';
import { AppContext } from '../context/AppContext';
import GeocodePicker from './GeocodePicker';
import L from 'leaflet';
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { API_URL as API, SOCKET_URL } from '../utils/config';

// Fix Leaflet default icons
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl:       'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl:     'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// ─── tab components ──────────────────────────────────────────────────────────

// ── 0. Dynamic Operations & KPI Overview Tab ──────────────────────────────────
const OverviewTab = ({
  token,
  institutionId,
  institution,
  stats,
  loadingStats,
  fetchStats,
  setCurrentView,
  triggerToast,
  updateAcademicPeriod,
}) => {
  const [updatingPeriod, setUpdatingPeriod] = useState(false);
  const [selectedPeriod, setSelectedPeriod] = useState(institution?.academicPeriod || 'Regular Semester');

  useEffect(() => {
    if (institution?.academicPeriod) {
      setSelectedPeriod(institution.academicPeriod);
    }
  }, [institution?.academicPeriod]);

  const handlePeriodChange = async (period) => {
    setSelectedPeriod(period);
    setUpdatingPeriod(true);
    try {
      const res = await fetch(`${API}/institutions/me/academic-period`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ academicPeriod: period }),
      });
      const data = await res.json();
      if (res.ok) {
        triggerToast(`Academic calendar updated to "${period}". AI models recalibrated.`, 'success');
        if (updateAcademicPeriod) updateAcademicPeriod(period);
        fetchStats();
      } else {
        triggerToast(data.message || 'Failed to update academic period.', 'danger');
      }
    } catch (err) {
      triggerToast(`Network error: ${err.message}`, 'danger');
    } finally {
      setUpdatingPeriod(false);
    }
  };

  const occupancyRate = stats?.occupancyRate ?? 0;
  const boardingRate = stats?.boardingAttendanceRate ?? 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* ── Top Dynamic KPI Grid ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
        
        {/* Total Fleet & Active Motion */}
        <div className="glass-card-holo stagger-1" style={{ padding: '18px 20px', borderTop: '3px solid var(--cyan)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="radar-beacon"><span className="radar-beacon-dot cyan" /></span>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Fleet Operations
                </span>
              </div>
              <div className="telemetry-mono" style={{ fontSize: '1.8rem', fontWeight: 900, color: 'var(--cyan)', marginTop: 4 }}>
                {stats?.busCount ?? 0} <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontWeight: 500 }}>buses</span>
              </div>
            </div>
            <div className="animate-float" style={{ padding: 10, borderRadius: 12, background: 'rgba(6, 182, 212, 0.12)', boxShadow: '0 4px 14px var(--cyan-glow)' }}>
              <Bus size={22} color="var(--cyan)" />
            </div>
          </div>
          <div style={{ marginTop: 12, display: 'flex', gap: 8, fontSize: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--emerald)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
              <span className="radar-beacon-dot" style={{ width: 6, height: 6 }} /> {stats?.activeBuses ?? 0} On Route
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              ● {stats?.standbyBuses ?? 0} Standby
            </span>
            {(stats?.delayedBuses ?? 0) > 0 && (
              <span style={{ color: 'var(--amber)', fontWeight: 700 }}>
                ● {stats.delayedBuses} Delayed
              </span>
            )}
          </div>
        </div>

        {/* Live Seat Capacity & Occupancy */}
        <div className="glass-card-holo stagger-2" style={{ padding: '18px 20px', borderTop: '3px solid var(--violet)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="radar-beacon"><span className="radar-beacon-dot" style={{ background: 'var(--violet)', boxShadow: '0 0 10px var(--violet)' }} /></span>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Seat Occupancy
                </span>
              </div>
              <div className="telemetry-mono" style={{ fontSize: '1.8rem', fontWeight: 900, color: 'var(--violet)', marginTop: 4 }}>
                {occupancyRate}%
              </div>
            </div>
            <div className="animate-float" style={{ animationDelay: '0.6s', padding: 10, borderRadius: 12, background: 'rgba(139, 92, 246, 0.12)', boxShadow: '0 4px 14px var(--violet-glow)' }}>
              <TrendingUp size={22} color="var(--violet)" />
            </div>
          </div>
          <div style={{ marginTop: 10 }}>
            <div style={{ height: 6, width: '100%', background: 'var(--bg-tertiary)', borderRadius: 99, overflow: 'hidden' }}>
              <div className="progress-bar-striped-flow" style={{ height: '100%', width: `${Math.min(100, occupancyRate)}%`, background: 'linear-gradient(90deg, var(--violet), var(--cyan))', borderRadius: 99 }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 5 }}>
              <span>{stats?.totalOccupied ?? 0} seats filled</span>
              <span>{stats?.totalCapacity ?? 0} total capacity</span>
            </div>
          </div>
        </div>

        {/* Student Enrollment & Boarding Rate */}
        <div className="glass-card-holo stagger-3" style={{ padding: '18px 20px', borderTop: '3px solid var(--emerald)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="radar-beacon"><span className="radar-beacon-dot" /></span>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Students & Attendance
                </span>
              </div>
              <div className="telemetry-mono" style={{ fontSize: '1.8rem', fontWeight: 900, color: 'var(--emerald)', marginTop: 4 }}>
                {stats?.studentCount ?? 0} <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontWeight: 500 }}>enrolled</span>
              </div>
            </div>
            <div className="animate-float" style={{ animationDelay: '1.2s', padding: 10, borderRadius: 12, background: 'rgba(16, 185, 129, 0.12)', boxShadow: '0 4px 14px var(--emerald-glow)' }}>
              <Users size={22} color="var(--emerald)" />
            </div>
          </div>
          <div style={{ marginTop: 12, display: 'flex', gap: 8, fontSize: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>
              ✓ {stats?.boardedToday ?? 0} Boarded Today
            </span>
            <span style={{ color: 'var(--text-muted)' }}>
              ({boardingRate}% turnout)
            </span>
          </div>
        </div>

        {/* Driver Coverage */}
        <div className="glass-card-holo stagger-4" style={{ padding: '18px 20px', borderTop: '3px solid var(--amber)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="radar-beacon"><span className="radar-beacon-dot" style={{ background: 'var(--amber)', boxShadow: '0 0 10px var(--amber)' }} /></span>
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Driver Allocation
                </span>
              </div>
              <div className="telemetry-mono" style={{ fontSize: '1.8rem', fontWeight: 900, color: 'var(--amber)', marginTop: 4 }}>
                {stats?.driverCount ?? 0} <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)', fontWeight: 500 }}>drivers</span>
              </div>
            </div>
            <div className="animate-float" style={{ animationDelay: '1.8s', padding: 10, borderRadius: 12, background: 'rgba(245, 158, 11, 0.12)', boxShadow: '0 4px 14px var(--amber-glow)' }}>
              <UserPlus size={22} color="var(--amber)" />
            </div>
          </div>
          <div style={{ marginTop: 12, display: 'flex', gap: 8, fontSize: '0.75rem', flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--emerald)', fontWeight: 700 }}>
              ● {stats?.assignedDrivers ?? 0} Assigned
            </span>
            {(stats?.unassignedDrivers ?? 0) > 0 && (
              <span style={{ color: 'var(--amber)' }}>
                ● {stats.unassignedDrivers} Unassigned
              </span>
            )}
          </div>
        </div>

      </div>

      {/* ── Middle Row: Academic Calendar Sync & Operational Quick Action Bar ── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 14 }}>
        
        {/* Academic Calendar Control Card */}
        <div className="glass-card-holo" style={{ padding: 22 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ background: 'var(--violet-soft)', padding: 6, borderRadius: 8 }}>
                <Calendar size={18} style={{ color: 'var(--violet)' }} />
              </div>
              <h4 style={{ margin: 0, fontWeight: 800, fontSize: '0.95rem' }}>
                Academic Calendar & AI Demand Sync
              </h4>
            </div>
            <span className="badge-live-cyber">
              AI Recalibration Ready
            </span>
          </div>

          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0 0 14px' }}>
            Select the active academic period. Boarding predictions and heuristic fleet allocations recalibrate automatically.
          </p>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['Regular Semester', 'Exam Week', 'Holidays'].map((period) => {
              const active = selectedPeriod === period;
              return (
                <button
                  key={period}
                  onClick={() => handlePeriodChange(period)}
                  disabled={updatingPeriod}
                  style={{
                    flex: 1,
                    minWidth: 100,
                    padding: '8px 12px',
                    borderRadius: 8,
                    border: active ? '1px solid var(--violet)' : '1px solid rgba(255,255,255,0.08)',
                    background: active ? 'rgba(139, 92, 246, 0.2)' : 'rgba(255,255,255,0.03)',
                    color: active ? '#fff' : 'var(--text-muted)',
                    fontWeight: active ? 800 : 500,
                    fontSize: '0.78rem',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {period === 'Regular Semester' && '📚 '}
                  {period === 'Exam Week' && '📝 '}
                  {period === 'Holidays' && '🏖️ '}
                  {period}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick Launchpad */}
        <div className="glass-card" style={{ padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Flame size={18} style={{ color: 'var(--cyan)' }} />
            <h4 style={{ margin: 0, fontWeight: 800, fontSize: '0.95rem' }}>
              Transit Management Launchpad
            </h4>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {[
              { label: 'AI Transit Assistant', view: 'ai-assistant', icon: <Sparkles size={14} color="var(--violet)" /> },
              { label: 'Live Fleet Tracking', view: 'live-tracking', icon: <Radio size={14} color="var(--cyan)" /> },
              { label: 'Route Optimization', view: 'route-optimization', icon: <Route size={14} color="var(--emerald)" /> },
              { label: 'Safety Risk Monitor', view: 'safety-risk', icon: <ShieldCheck size={14} color="var(--rose)" /> },
            ].map((btn) => (
              <button
                key={btn.view}
                className="btn btn-secondary"
                onClick={() => setCurrentView && setCurrentView(btn.view)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  gap: 8,
                  fontSize: '0.78rem',
                  padding: '9px 12px',
                }}
              >
                {btn.icon}
                <span>{btn.label}</span>
              </button>
            ))}
          </div>
        </div>

      </div>

      {/* ── Live Fleet Telemetry Table ── */}
      <div className="glass-card" style={{ padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={18} style={{ color: 'var(--emerald)' }} />
            <h4 style={{ margin: 0, fontWeight: 800, fontSize: '0.98rem' }}>
              Live Fleet Telemetry & Occupancy Status
            </h4>
          </div>
          <button
            className="btn btn-secondary"
            onClick={fetchStats}
            disabled={loadingStats}
            style={{ fontSize: '0.75rem', padding: '5px 10px' }}
          >
            <RefreshCw size={12} className={loadingStats ? 'animate-spin' : ''} style={{ marginRight: 5 }} />
            Live Sync
          </button>
        </div>

        {(!stats?.liveFleet || stats.liveFleet.length === 0) ? (
          <div style={{ textAlign: 'center', padding: 30, color: 'var(--text-muted)', fontSize: '0.85rem' }}>
            No buses registered in this institution yet. Use the <strong>Fleet / Buses</strong> tab to add buses or auto-provision starter routes.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border)' }}>
                  {['Bus #', 'Route', 'Driver', 'Status', 'Speed', 'Seat Occupancy', 'Next Stop / ETA'].map((h) => (
                    <th
                      key={h}
                      style={{
                        textAlign: 'left',
                        padding: '8px 10px',
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        fontSize: '0.72rem',
                        textTransform: 'uppercase',
                        letterSpacing: '0.4px',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {stats.liveFleet.map((b) => {
                  const cap = b.capacity || 50;
                  const occ = b.occupied || 0;
                  const pct = Math.round((occ / cap) * 100);
                  const statusColors = {
                    'On Route': 'var(--emerald)',
                    'Standby': 'var(--text-muted)',
                    'Delayed': 'var(--amber)',
                    'Emergency': 'var(--rose)',
                    'Towed': 'var(--rose)',
                  };
                  const color = statusColors[b.status] || 'var(--cyan)';

                  return (
                    <tr key={b._id || b.busNumber} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '10px 10px', fontWeight: 800, color: 'var(--cyan)' }}>
                        {b.busNumber}
                      </td>
                      <td style={{ padding: '10px 10px', color: 'var(--text-primary)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {b.route || '—'}
                      </td>
                      <td style={{ padding: '10px 10px', color: 'var(--text-muted)' }}>
                        {b.driverName || 'Unassigned'}
                      </td>
                      <td style={{ padding: '10px 10px' }}>
                        <span
                          style={{
                            background: `${color}1a`,
                            color,
                            padding: '2px 8px',
                            borderRadius: 99,
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <span style={{ width: 6, height: 6, borderRadius: '50%', background: color }} />
                          {b.status}
                        </span>
                      </td>
                      <td style={{ padding: '10px 10px', fontWeight: 600 }}>
                        {b.speed || 0} <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>km/h</span>
                      </td>
                      <td style={{ padding: '10px 10px', minWidth: 130 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: 3 }}>
                          <span>{occ}/{cap} seats</span>
                          <span>{pct}%</span>
                        </div>
                        <div style={{ height: 5, width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: 3, overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${Math.min(100, pct)}%`, background: pct > 85 ? 'var(--rose)' : 'var(--emerald)', borderRadius: 3 }} />
                        </div>
                      </td>
                      <td style={{ padding: '10px 10px' }}>
                        <div style={{ fontWeight: 600 }}>{b.nextStop || '—'}</div>
                        {b.etaToNextStop > 0 && (
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            ETA ~{b.etaToNextStop} mins
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

const BusTab = ({ token, institutionId, triggerToast, onCountChange, onRouteOptimized }) => {
  const [buses, setBuses]       = useState([]);
  const [loading, setLoading]   = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editBus, setEditBus]   = useState(null);
  const [form, setForm]         = useState({
    busNumber:'', route:'', capacity:40, stopSequence:'', startingPoint:'',
    startingLat: null, startingLng: null,
  });

  const hdr = { Authorization:`Bearer ${token}`, 'Content-Type':'application/json' };

  const fetchBuses = async () => {
    setLoading(true);
    try {
      const res  = await fetch(`${API}/buses`, { headers: hdr });
      const data = await res.json();
      if (res.ok) {
        setBuses(data);
        if (onCountChange) onCountChange(data.length);
      }
    } catch { /* keep */ }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchBuses(); }, []);

  const openCreate = () => {
    setEditBus(null);
    setForm({ busNumber:'', route:'', capacity:40, stopSequence:'', startingPoint:'',
               startingLat: null, startingLng: null });
    setShowForm(true);
  };

  const openEdit = (bus) => {
    setEditBus(bus);
    setForm({
      busNumber:     bus.busNumber,
      route:         bus.route || '',
      capacity:      bus.capacity || 40,
      stopSequence:  (bus.stopSequence || []).join(', '),
      startingPoint: bus.startingPoint || '',
    });
    setShowForm(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const stops = form.stopSequence
      ? form.stopSequence.split(',').map(s => s.trim()).filter(Boolean)
      : [];
    const body = {
      busNumber:     form.busNumber,
      route:         form.route,
      capacity:      Number(form.capacity),
      stopSequence:  stops,
      startingPoint: form.startingPoint || stops[0] || '',
      startingLat:   form.startingLat || null,
      startingLng:   form.startingLng || null,
    };

    try {
      const url    = editBus ? `${API}/buses/${editBus.busNumber}` : `${API}/buses`;
      const method = editBus ? 'PUT' : 'POST';
      const res    = await fetch(url, { method, headers: hdr, body: JSON.stringify(body) });
      const data   = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      triggerToast(editBus ? 'Bus updated.' : 'Bus created.', 'success');
      setShowForm(false);
      fetchBuses();
    } catch { triggerToast('Server error.', 'danger'); }
  };

  const deleteBus = async (busNumber) => {
    if (!window.confirm(`Delete bus ${busNumber}?`)) return;
    try {
      const res  = await fetch(`${API}/buses/${busNumber}`, { method:'DELETE', headers: hdr });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      triggerToast(data.message, 'success');
      fetchBuses();
    } catch { triggerToast('Server error.', 'danger'); }
  };

  const optimizeBus = async (busNumber) => {
    try {
      const res  = await fetch(`${API}/buses/${busNumber}/optimize`, { method:'POST', headers: hdr });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      triggerToast(`✅ Route optimized — ${busNumber} stops reordered for shortest distance.`, 'success');
      fetchBuses();
      // Notify parent so Overview KPIs + live fleet telemetry table refresh too
      if (onRouteOptimized) onRouteOptimized();
    } catch { triggerToast('Optimization failed.', 'danger'); }
  };

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16 }}>
        <div style={{ fontWeight:700, fontSize:'1rem' }}>
          Fleet — <span style={{ color:'var(--cyan)' }}>{buses.length} buses</span>
        </div>
        <div style={{ display:'flex', gap:8 }}>
          <button className="btn btn-secondary" onClick={fetchBuses} disabled={loading}>
            <RefreshCw size={14} style={{ marginRight:5 }} />Refresh
          </button>
          <button className="btn btn-primary" onClick={openCreate}>
            <Plus size={14} style={{ marginRight:5 }} />Add Bus
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ padding:30, textAlign:'center', color:'var(--text-muted)' }}>Loading…</div>
      ) : buses.length === 0 ? (
        <div style={{ padding:30, textAlign:'center', color:'var(--text-muted)' }}>
          No buses yet. Add your first bus to get started.
        </div>
      ) : (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(280px,1fr))', gap:12 }}>
          {buses.map(bus => (
            <div key={bus._id} className="glass-card" style={{ padding:16 }}>
              <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
                <div>
                  <div style={{ fontWeight:800, fontSize:'1rem', color:'var(--cyan)' }}>{bus.busNumber}</div>
                  <div style={{ fontSize:'0.78rem', color:'var(--text-muted)', marginTop:2 }}>
                    {bus.route || 'No route set'}
                  </div>
                </div>
                <span style={{
                  background: bus.status === 'On Route' ? 'var(--emerald-soft)' : 'var(--bg-tertiary)',
                  color: bus.status === 'On Route' ? 'var(--emerald)' : 'var(--text-muted)',
                  padding:'2px 8px', borderRadius:99, fontSize:'0.7rem', fontWeight:700,
                }}>
                  {bus.status}
                </span>
              </div>

              <div style={{ display:'flex', gap:16, margin:'10px 0', fontSize:'0.8rem', color:'var(--text-muted)' }}>
                <span><Bus size={12} style={{ marginRight:3 }} />{bus.occupied || 0}/{bus.capacity} seats</span>
                <span><MapPin size={12} style={{ marginRight:3 }} />{(bus.stopSequence || []).length} stops</span>
              </div>

              {(bus.stopSequence || []).length > 0 && (
                <div style={{ fontSize:'0.72rem', color:'var(--text-muted)', marginBottom:10,
                  background:'var(--bg-secondary)', padding:'4px 8px', borderRadius:6 }}>
                  {bus.stopSequence.slice(0, 3).join(' → ')}
                  {bus.stopSequence.length > 3 ? ` → +${bus.stopSequence.length - 3} more` : ''}
                </div>
              )}

              <div style={{ display:'flex', gap:6 }}>
                <button className="btn btn-secondary" style={{ flex:1, padding:'5px 8px', fontSize:'0.75rem' }}
                  onClick={() => openEdit(bus)}>
                  <Edit3 size={12} style={{ marginRight:4 }} />Edit
                </button>
                <button className="btn btn-secondary" style={{ flex:1, padding:'5px 8px', fontSize:'0.75rem' }}
                  onClick={() => optimizeBus(bus.busNumber)}
                  title="Run nearest-neighbor + 2-opt to optimize stop order">
                  <Route size={12} style={{ marginRight:4 }} />Optimize
                </button>
                <button onClick={() => deleteBus(bus.busNumber)}
                  style={{ background:'none', border:'none', cursor:'pointer', color:'var(--rose)', padding:'5px 8px' }}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add/Edit Bus Modal */}
      {showForm && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.55)',
          display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }}>
          <div className="glass-card" style={{ width:'100%', maxWidth:500 }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:18 }}>
              <h3 style={{ margin:0, fontWeight:800 }}>{editBus ? 'Edit Bus' : 'Add New Bus'}</h3>
              <button onClick={() => setShowForm(false)}
                style={{ background:'none', border:'none', cursor:'pointer', fontSize:22, color:'var(--text-muted)' }}>×</button>
            </div>
            <form onSubmit={handleSubmit}>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12, marginBottom:16 }}>
                <div>
                  <label className="form-label">Bus Number *</label>
                  <input className="form-input" required value={form.busNumber}
                    disabled={!!editBus}
                    onChange={e => setForm(f => ({ ...f, busNumber: e.target.value }))} />
                </div>
                <div>
                  <label className="form-label">Capacity</label>
                  <input className="form-input" type="number" min={1} max={100} value={form.capacity}
                    onChange={e => setForm(f => ({ ...f, capacity: e.target.value }))} />
                </div>
                <div style={{ gridColumn:'1/-1' }}>
                  <label className="form-label">Route Name</label>
                  <input className="form-input" value={form.route}
                    onChange={e => setForm(f => ({ ...f, route: e.target.value }))} />
                </div>
                <div style={{ gridColumn:'1/-1' }}>
                  <label className="form-label">
                    Stops (comma-separated, first = start, last = campus)
                  </label>
                  <textarea className="form-input" rows={3} value={form.stopSequence}
                    placeholder="Stop A, Stop B, Stop C, Campus"
                    onChange={e => setForm(f => ({ ...f, stopSequence: e.target.value }))} />
                  <div style={{ fontSize:'0.72rem', color:'var(--text-muted)', marginTop:3 }}>
                    The optimizer will reorder these for shortest distance when you click "Optimize".
                  </div>
                </div>
                {/* Geocode starting point */}
                <div style={{ gridColumn:'1/-1' }}>
                  <GeocodePicker
                    label="Geocode Starting Stop (optional — pins accurate location on map)"
                    placeholder={form.stopSequence
                      ? form.stopSequence.split(',')[0].trim() + ', Andhra Pradesh'
                      : 'First stop name, City, Andhra Pradesh'}
                    token={token}
                    initialLat={form.startingLat}
                    initialLng={form.startingLng}
                    onConfirm={({ lat, lng, displayName }) => {
                      const firstStop = form.stopSequence
                        ? form.stopSequence.split(',')[0].trim()
                        : displayName;
                      setForm(f => ({
                        ...f,
                        startingLat:   lat,
                        startingLng:   lng,
                        startingPoint: firstStop || f.startingPoint,
                      }));
                    }}
                  />
                  {form.startingLat && (
                    <div style={{ fontSize:'0.72rem', color:'var(--emerald)', marginTop:4 }}>
                      ✓ Starting point geocoded: {form.startingLat.toFixed(5)}°N, {form.startingLng.toFixed(5)}°E
                    </div>
                  )}
                </div>
              </div>
              <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">{editBus ? 'Save Changes' : 'Create Bus'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Students tab ─────────────────────────────────────────────────────────────
const StudentsTab = ({ token, institutionId, triggerToast, onCountChange }) => {
  const [students, setStudents]   = useState([]);
  const [loading, setLoading]     = useState(false);
  const [showForm, setShowForm]   = useState(false);
  const [genLogins, setGenLogins] = useState(false);
  const [form, setForm]           = useState({
    studentId:'', name:'', email:'', phone:'', department:'', year:'1st Year',
    pickupPoint:'', assignedBus:'', generateLogin: false,
  });
  const fileRef = useRef();

  const hdr = { Authorization:`Bearer ${token}`, 'Content-Type':'application/json' };

  const fetchStudents = async () => {
    setLoading(true);
    try {
      const res  = await fetch(`${API}/students`, { headers: { Authorization:`Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) {
        setStudents(data);
        if (onCountChange) onCountChange(data.length);
      }
    } catch { /* keep */ }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchStudents(); }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      const res  = await fetch(`${API}/students`, {
        method:'POST', headers: hdr,
        body: JSON.stringify({ ...form, generateLogin: form.generateLogin }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      if (data.userCreated) {
        triggerToast(`Student created! Login: ${data.userCreated.email} / ${data.userCreated.tempPassword}`, 'success');
      } else {
        triggerToast('Student created.', 'success');
      }
      setShowForm(false);
      fetchStudents();
    } catch { triggerToast('Server error.', 'danger'); }
  };

  const deleteStudent = async (studentId) => {
    if (!window.confirm(`Delete student ${studentId}?`)) return;
    try {
      const res  = await fetch(`${API}/students/${studentId}`, { method:'DELETE', headers: hdr });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      triggerToast(data.message, 'success');
      fetchStudents();
    } catch { triggerToast('Server error.', 'danger'); }
  };

  const handleCSV = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('generateLogins', genLogins ? 'true' : 'false');
    try {
      const res  = await fetch(`${API}/students/upload_csv`, {
        method:'POST', headers: { Authorization:`Bearer ${token}` }, body: fd,
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      triggerToast(
        `Imported ${data.imported}, skipped ${data.skipped}${data.loginsCreated ? `, ${data.loginsCreated} logins created` : ''}.`,
        'success'
      );
      fetchStudents();
    } catch { triggerToast('Upload failed.', 'danger'); }
    e.target.value = '';
  };

  const bulkGenLogins = async () => {
    try {
      const res  = await fetch(`${API}/students/bulk_generate_logins`, { method:'POST', headers: hdr });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message, 'danger'); return; }
      triggerToast(`${data.created} login accounts created, ${data.skipped} already existed.`, 'success');
    } catch { triggerToast('Server error.', 'danger'); }
  };

  return (
    <div>
      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:16, flexWrap:'wrap', gap:8 }}>
        <div style={{ fontWeight:700, fontSize:'1rem' }}>
          Students — <span style={{ color:'var(--violet)' }}>{students.length} enrolled</span>
        </div>
        <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
          <label className="btn btn-secondary" style={{ cursor:'pointer', marginBottom:0 }}>
            <Upload size={14} style={{ marginRight:5 }} />CSV Import
            <input type="file" accept=".csv" ref={fileRef} onChange={handleCSV} style={{ display:'none' }} />
          </label>
          <button className="btn btn-secondary" onClick={bulkGenLogins}>
            <UserPlus size={14} style={{ marginRight:5 }} />Generate All Logins
          </button>
          <button className="btn btn-primary" onClick={() => setShowForm(true)}>
            <Plus size={14} style={{ marginRight:5 }} />Add Student
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ padding:30, textAlign:'center', color:'var(--text-muted)' }}>Loading…</div>
      ) : (
        <div style={{ overflowX:'auto' }}>
          <table style={{ width:'100%', borderCollapse:'collapse', fontSize:'0.82rem' }}>
            <thead>
              <tr style={{ borderBottom:'2px solid var(--border)' }}>
                {['ID','Name','Department','Year','Pickup Stop','Assigned Bus','Action'].map(h => (
                  <th key={h} style={{ textAlign:'left', padding:'8px 10px', fontWeight:700,
                    color:'var(--text-muted)', fontSize:'0.73rem', textTransform:'uppercase' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {students.map(s => (
                <tr key={s._id} style={{ borderBottom:'1px solid var(--border)' }}>
                  <td style={{ padding:'8px 10px', fontWeight:700, color:'var(--cyan)' }}>{s.studentId}</td>
                  <td style={{ padding:'8px 10px' }}>{s.name}</td>
                  <td style={{ padding:'8px 10px', color:'var(--text-muted)' }}>{s.department}</td>
                  <td style={{ padding:'8px 10px', color:'var(--text-muted)' }}>{s.year}</td>
                  <td style={{ padding:'8px 10px', color:'var(--text-muted)' }}>{s.pickupPoint || '—'}</td>
                  <td style={{ padding:'8px 10px' }}>
                    <span style={{ color: s.assignedBus ? 'var(--emerald)' : 'var(--text-muted)', fontWeight: s.assignedBus ? 700 : 400 }}>
                      {s.assignedBus || 'Unassigned'}
                    </span>
                  </td>
                  <td style={{ padding:'8px 10px' }}>
                    <button onClick={() => deleteStudent(s.studentId)}
                      style={{ background:'none', border:'none', cursor:'pointer', color:'var(--rose)' }}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
              {students.length === 0 && (
                <tr><td colSpan={7} style={{ padding:30, textAlign:'center', color:'var(--text-muted)' }}>
                  No students yet.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Student Modal */}
      {showForm && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.55)',
          display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000 }}>
          <div className="glass-card" style={{ width:'100%', maxWidth:520, maxHeight:'90vh', overflowY:'auto' }}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:18 }}>
              <h3 style={{ margin:0, fontWeight:800 }}>Add Student</h3>
              <button onClick={() => setShowForm(false)}
                style={{ background:'none', border:'none', cursor:'pointer', fontSize:22, color:'var(--text-muted)' }}>×</button>
            </div>
            <form onSubmit={handleCreate}>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:12, marginBottom:16 }}>
                <div>
                  <label className="form-label">Student ID *</label>
                  <input className="form-input" required value={form.studentId}
                    onChange={e => setForm(f=>({...f, studentId:e.target.value}))} />
                </div>
                <div>
                  <label className="form-label">Full Name *</label>
                  <input className="form-input" required value={form.name}
                    onChange={e => setForm(f=>({...f, name:e.target.value}))} />
                </div>
                <div>
                  <label className="form-label">Email *</label>
                  <input className="form-input" type="email" required value={form.email}
                    onChange={e => setForm(f=>({...f, email:e.target.value}))} />
                </div>
                <div>
                  <label className="form-label">Phone</label>
                  <input className="form-input" value={form.phone}
                    onChange={e => setForm(f=>({...f, phone:e.target.value}))} />
                </div>
                <div>
                  <label className="form-label">Department *</label>
                  <input className="form-input" required value={form.department}
                    onChange={e => setForm(f=>({...f, department:e.target.value}))} />
                </div>
                <div>
                  <label className="form-label">Year *</label>
                  <select className="form-input" value={form.year}
                    onChange={e => setForm(f=>({...f, year:e.target.value}))}>
                    {['1st Year','2nd Year','3rd Year','4th Year'].map(y => (
                      <option key={y}>{y}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">Pickup Stop</label>
                  <input className="form-input" value={form.pickupPoint}
                    onChange={e => setForm(f=>({...f, pickupPoint:e.target.value}))} />
                </div>
                <div>
                  <label className="form-label">Assigned Bus</label>
                  <input className="form-input" value={form.assignedBus}
                    onChange={e => setForm(f=>({...f, assignedBus:e.target.value}))} />
                </div>
                <div style={{ gridColumn:'1/-1', display:'flex', alignItems:'center', gap:8 }}>
                  <input type="checkbox" id="genLogin" checked={form.generateLogin}
                    onChange={e => setForm(f=>({...f, generateLogin:e.target.checked}))} />
                  <label htmlFor="genLogin" style={{ cursor:'pointer', fontSize:'0.85rem' }}>
                    Auto-generate login account (temp password: studentId@transit)
                  </label>
                </div>
              </div>
              <div style={{ display:'flex', gap:10, justifyContent:'flex-end' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setShowForm(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary">Add Student</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

// ─── Location Tab — admin clicks map to set campus pin ───────────────────────
const LocationTab = ({ token, institutionId, institution, onSaved, triggerToast }) => {
  const [pin,     setPin]     = useState(
    institution?.campusLat && institution?.campusLng
      ? { lat: institution.campusLat, lng: institution.campusLng }
      : { lat: 16.2356, lng: 80.5605 }   // default: Vignan LARA
  );
  const [saving,  setSaving]  = useState(false);
  const [address, setAddress] = useState(institution?.campusName || '');

  // Update pin when institution data loads
  useEffect(() => {
    if (institution?.campusLat && institution?.campusLng) {
      setPin({ lat: institution.campusLat, lng: institution.campusLng });
      setAddress(institution.campusName || '');
    }
  }, [institution?.campusLat, institution?.campusLng]);

  // Inner component: listens for map clicks and updates the pin
  const PinPlacer = () => {
    useMapEvents({
      click(e) {
        setPin({ lat: e.latlng.lat, lng: e.latlng.lng });
      },
    });
    return null;
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(`${API}/institutions/${institutionId}`, {
        method:  'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body:    JSON.stringify({ campusLat: pin.lat, campusLng: pin.lng, campusName: address }),
      });
      const data = await res.json();
      if (!res.ok) { triggerToast(data.message || 'Save failed.', 'danger'); return; }
      triggerToast('Campus location saved! All maps updated.', 'success');
      if (onSaved) onSaved(data);
    } catch { triggerToast('Server error.', 'danger'); }
    finally { setSaving(false); }
  };

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <h3 style={{ margin: '0 0 6px', fontWeight: 700, fontSize: '1rem' }}>
          📍 Set Campus Location on Map
        </h3>
        <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
          Click anywhere on the map to pin your campus. The marker position is saved and used
          as the destination for all bus routes and ETA calculations.
        </p>
      </div>

      {/* Map */}
      <div style={{ height: 380, borderRadius: 12, overflow: 'hidden', border: '1px solid var(--card-border)', marginBottom: 16 }}>
        <MapContainer
          center={[pin.lat, pin.lng]}
          zoom={14}
          style={{ width: '100%', height: '100%' }}
          scrollWheelZoom
        >
          <TileLayer
            attribution='Tiles &copy; Esri &mdash; Esri, Garmin, USGS, NPS'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          />
          <PinPlacer />
          <Marker position={[pin.lat, pin.lng]} />
        </MapContainer>
      </div>

      {/* Coordinates display + label input */}
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 16 }}>
        <div style={{ flex: 1, minWidth: 180 }}>
          <label className="form-label">Campus Name / Label</label>
          <input
            className="form-input"
            value={address}
            onChange={e => setAddress(e.target.value)}
            placeholder="e.g. Vignan LARA Main Campus"
          />
        </div>
        <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', paddingBottom: 10 }}>
          📡 Lat: <strong>{pin.lat.toFixed(5)}</strong> &nbsp;
          Lng: <strong>{pin.lng.toFixed(5)}</strong>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn btn-secondary" onClick={() => {
          // Reset to Vignan LARA default
          setPin({ lat: 16.2356, lng: 80.5605 });
          setAddress('Vignan LARA Main Campus');
        }}>
          <Navigation size={14} style={{ marginRight: 5 }} />
          Reset to Vignan LARA
        </button>
        <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
          <Save size={14} style={{ marginRight: 5 }} />
          {saving ? 'Saving…' : 'Save Campus Location'}
        </button>
      </div>
    </div>
  );
};

// ─── Drivers tab ─────────────────────────────────────────────────────────────
const DriversTab = ({ token, institutionId, triggerToast, onCountChange }) => {
  const [drivers, setDrivers] = useState([]);
  const [buses,   setBuses]   = useState([]);
  const [loading, setLoading] = useState(false);

  const hdr = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const fetchDrivers = async () => {
    setLoading(true);
    try {
      const [drRes, buRes] = await Promise.all([
        fetch(`${API}/auth/drivers`,  { headers: hdr }),
        fetch(`${API}/buses`,         { headers: hdr }),
      ]);
      const drData = drRes.ok ? await drRes.json() : [];
      const buData = buRes.ok ? await buRes.json() : [];
      setDrivers(drData);
      setBuses(buData);
      if (onCountChange) onCountChange(drData.length);
    } catch { /* keep */ }
    finally { setLoading(false); }
  };

  useEffect(() => { fetchDrivers(); }, []);

  // Map driverId → bus so we can show which bus each driver is assigned to
  const driverBusMap = {};
  buses.forEach(b => { if (b.driverId) driverBusMap[b.driverId] = b.busNumber; });

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <h3 style={{ margin: 0, fontWeight: 700, fontSize: '1rem' }}>
          Drivers — {institutionId ? 'your institution only' : ''}
        </h3>
        <button className="btn btn-secondary" style={{ fontSize: '0.75rem' }}
          onClick={fetchDrivers} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {/* Isolation notice */}
      <div style={{
        padding: '8px 14px', borderRadius: 8, marginBottom: 14, fontSize: '0.75rem',
        background: 'rgba(6,182,212,0.07)', border: '1px solid rgba(6,182,212,0.2)',
        color: 'var(--text-secondary)',
      }}>
        🔒 Showing only drivers registered under <strong>your institution</strong>.
        Drivers from other institutions are not visible here.
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
          <RefreshCw size={20} className="animate-spin" style={{ display: 'block', margin: '0 auto 8px', opacity: 0.4 }} />
          Loading drivers…
        </div>
      ) : drivers.length === 0 ? (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)', fontSize: '0.85rem' }}>
          No drivers registered yet. Drivers self-register and select your institution during signup.
        </div>
      ) : (
        <div className="table-container">
          <table className="custom-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Assigned Bus</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {drivers.map(d => {
                const assignedBus = driverBusMap[d._id?.toString()] || driverBusMap[d.id?.toString()];
                return (
                  <tr key={d._id || d.id}>
                    <td style={{ fontWeight: 700 }}>{d.name}</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>{d.email}</td>
                    <td style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>{d.phone || '—'}</td>
                    <td>
                      {assignedBus ? (
                        <span style={{ fontWeight: 700, color: 'var(--cyan)' }}>{assignedBus}</span>
                      ) : (
                        <span style={{ color: 'var(--amber)', fontSize: '0.8rem' }}>⚠ Unassigned</span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${assignedBus ? 'badge-active' : 'badge-warning'}`}
                        style={{ fontSize: '0.65rem' }}>
                        {assignedBus ? 'Assigned' : 'Pending'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

// ─── Main component ────────────────────────────────────────────────────────────
const InstitutionAdminDashboard = ({ setCurrentView }) => {
  const { currentUser, triggerToast, fetchInstitutionCampus, buses, fetchBuses, updateAcademicPeriod } = useContext(AppContext);
  const token         = currentUser?.token;
  const institutionId = currentUser?.institutionId;

  const [tab, setTab]           = useState('overview');
  const [institution, setInst]  = useState(null);
  const [stats, setStats]       = useState(null);
  const [loadingStats, setLoadingStats] = useState(false);

  // Live fleet — maintained locally so Socket.io patches apply instantly
  // without waiting for the next fetchStats poll
  const [liveFleet, setLiveFleet] = useState([]);
  const [socketConnected, setSocketConnected] = useState(false);

  // Live counts — updated immediately from live stats
  const [liveCounts, setLiveCounts] = useState({ buses: null, students: null, drivers: null });

  const hdr = useCallback(() => ({
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  }), [token]);

  const loadInstitution = useCallback(() => {
    if (!institutionId) return;
    fetch(`${API}/institutions/${institutionId}`, { headers: hdr() })
      .then(r => r.json())
      .then(d => setInst(d))
      .catch(() => {});
  }, [institutionId, token]);

  const fetchStats = useCallback(async () => {
    if (!institutionId) return;
    setLoadingStats(true);
    try {
      const [statsRes, busRes] = await Promise.all([
        fetch(`${API}/institutions/${institutionId}/stats`, { headers: hdr() }),
        fetch(`${API}/buses`,                               { headers: hdr() }),
      ]);
      if (statsRes.ok) {
        const data = await statsRes.json();
        setStats(data);
        setLiveCounts({ buses: data.busCount, students: data.studentCount, drivers: data.driverCount });
      }
      if (busRes.ok) {
        const busData = await busRes.json();
        setLiveFleet(busData);
      }
    } catch { /* keep existing */ }
    finally { setLoadingStats(false); }
  }, [institutionId, token]);

  // ── Initial load ─────────────────────────────────────────────────────────
  useEffect(() => {
    loadInstitution();
    fetchStats();
  }, [institutionId]);

  // ── Auto-poll every 30 s ──────────────────────────────────────────────────
  useEffect(() => {
    if (!institutionId) return;
    const id = setInterval(fetchStats, 30_000);
    return () => clearInterval(id);
  }, [fetchStats]);

  // ── Sync liveFleet count to liveCounts.buses whenever fleet changes ───────
  useEffect(() => {
    if (liveFleet.length > 0) {
      setLiveCounts(prev => ({ ...prev, buses: liveFleet.length }));
    }
  }, [liveFleet.length]);

  // Also keep liveCounts.buses in sync with AppContext buses (for other views)
  useEffect(() => {
    if (buses?.length > 0) {
      setLiveCounts(prev => ({ ...prev, buses: buses.length }));
    }
  }, [buses?.length]);

  // ── Socket.io real-time subscription ─────────────────────────────────────
  // Subscribes to institution room for GPS updates, status changes, trip events,
  // attendance boardings, and cluster allocation completions.
  // Patches liveFleet and stats counters in-place so the UI updates instantly.
  useEffect(() => {
    if (!token || !institutionId) return;

    const socket = socketIO(SOCKET_URL, {
      transports: ['polling', 'websocket'],
      auth: { token },
      reconnectionDelay: 3000,
      reconnectionDelayMax: 10000,
      reconnectionAttempts: 10,
      timeout: 10000,
    });

    socket.on('connect', () => {
      setSocketConnected(true);
      socket.emit('join_institution', institutionId);
      socket.emit('join_role', { role: currentUser?.role, institutionId });
    });
    socket.on('disconnect',    () => setSocketConnected(false));
    socket.on('connect_error', () => setSocketConnected(false));

    // ── GPS update — patch speed, status, nextStop, ETA, occupancy in table ─
    socket.on('bus:gps_update', (update) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === update.busNumber
          ? {
              ...b,
              status:        update.status,
              speed:         update.speed,
              occupied:      update.occupied ?? b.occupied,
              nextStop:      update.nextStop,
              etaToNextStop: update.etaToNextStop,
              gpsLat:        update.gpsLat,
              gpsLng:        update.gpsLng,
              gpsUpdatedAt:  update.gpsUpdatedAt,
            }
          : b
      ));
    });

    // ── Status/delay update ───────────────────────────────────────────────
    socket.on('bus:status_update', (update) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === update.busNumber
          ? { ...b, status: update.status, etaToNextStop: update.etaToNextStop }
          : b
      ));
    });

    // ── Trip ended — reset speed, clear nextStop ──────────────────────────
    socket.on('bus:trip_ended', (update) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === update.busNumber
          ? { ...b, status: 'Standby', speed: 0, etaToNextStop: 0, nextStop: '' }
          : b
      ));
    });

    // ── GPS went stale ────────────────────────────────────────────────────
    socket.on('bus:gps_stale', (update) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === update.busNumber
          ? { ...b, status: 'Standby', speed: 0 }
          : b
      ));
    });

    // ── Stop arrived — update nextStop ────────────────────────────────────
    socket.on('bus:stop_arrived', (update) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === update.busNumber
          ? { ...b, nextStop: update.nextStop }
          : b
      ));
    });

    // ── Attendance boarded — patch occupancy count live ───────────────────
    socket.on('attendance:boarded', (data) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === data.busNumber
          ? { ...b, occupied: data.occupied }
          : b
      ));
      if (!data.wasAlreadyBoarded) {
        setStats(prev => prev ? {
          ...prev,
          boardedToday: (prev.boardedToday || 0) + 1,
          boardingAttendanceRate: prev.studentCount
            ? Math.round((((prev.boardedToday || 0) + 1) / prev.studentCount) * 100)
            : prev.boardingAttendanceRate,
        } : prev);
      }
    });

    // ── Attendance absent — decrement occupancy if previously boarded ─────
    socket.on('attendance:absent', (data) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === data.busNumber
          ? { ...b, occupied: data.occupied }
          : b
      ));
      if (data.wasBoarded) {
        setStats(prev => {
          if (!prev) return prev;
          const nextBoarded = Math.max(0, (prev.boardedToday || 0) - 1);
          return {
            ...prev,
            boardedToday: nextBoarded,
            boardingAttendanceRate: prev.studentCount
              ? Math.round((nextBoarded / prev.studentCount) * 100)
              : prev.boardingAttendanceRate,
          };
        });
      }
    });

    // ── Driver suspended — mark bus Standby in fleet table ───────────────
    socket.on('bus:driver_suspended', (data) => {
      setLiveFleet(prev => prev.map(b =>
        b.busNumber === data.busNumber
          ? { ...b, status: 'Standby', speed: 0 }
          : b
      ));
    });

    // ── Cluster allocation completed — full stats refresh ─────────────────
    socket.on('allocation:cluster_complete', () => {
      fetchStats();
      fetchBuses();
    });

    return () => { socket.disconnect(); };
  }, [token, institutionId]);

  // ── Derive live KPI metrics directly from liveFleet (no extra fetch needed)
  const derivedStats = useCallback(() => {
    if (!liveFleet.length) return stats;
    const activeBuses  = liveFleet.filter(b => b.status === 'On Route' || b.status === 'Delayed').length;
    const standbyBuses = liveFleet.filter(b => b.status === 'Standby').length;
    const delayedBuses = liveFleet.filter(b => b.status === 'Delayed').length;
    let totalCapacity = 0, totalOccupied = 0;
    liveFleet.forEach(b => { totalCapacity += b.capacity || 0; totalOccupied += b.occupied || 0; });
    const occupancyRate = totalCapacity > 0 ? Math.round((totalOccupied / totalCapacity) * 100) : 0;
    return {
      ...(stats || {}),
      busCount: liveFleet.length,
      activeBuses,
      standbyBuses,
      delayedBuses,
      totalCapacity,
      totalOccupied,
      occupancyRate,
      liveFleet,
    };
  }, [liveFleet, stats]);

  const mergedStats = derivedStats();

  const TABS = [
    { id: 'overview', label: 'Overview & KPIs', icon: <Activity size={15} /> },
    { id: 'buses',    label: 'Fleet / Buses',   icon: <Bus size={15} /> },
    { id: 'students', label: 'Students',         icon: <Users size={15} /> },
    { id: 'drivers',  label: 'Drivers',          icon: <UserPlus size={15} /> },
    { id: 'location', label: 'Campus Location',  icon: <MapPin size={15} /> },
  ];

  return (
    <div className="view-container">

      {/* ── Institution scope banner — makes isolation explicit ── */}
      {institution && (
        <div style={{
          marginBottom: 16,
          padding: '10px 16px',
          borderRadius: 10,
          background: 'rgba(99,102,241,0.08)',
          border: '1px solid rgba(99,102,241,0.25)',
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        }}>
          <span style={{ fontSize: '1rem' }}>🏛️</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <span style={{ fontWeight: 800, color: 'var(--violet)', fontSize: '0.88rem' }}>
              {institution.name}
            </span>
            {(institution.city || institution.state) && (
              <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginLeft: 8 }}>
                {[institution.city, institution.state].filter(Boolean).join(', ')}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 14, flexShrink: 0 }}>
            {[
              { label: 'Buses',    value: liveCounts.buses    ?? mergedStats?.busCount     ?? 0, color: 'var(--cyan)'    },
              { label: 'Students', value: liveCounts.students ?? mergedStats?.studentCount ?? 0, color: 'var(--emerald)' },
              { label: 'Drivers',  value: liveCounts.drivers  ?? mergedStats?.driverCount  ?? '—', color: 'var(--primary)' },
            ].map(c => (
              <div key={c.label} style={{ textAlign: 'center' }}>
                <div style={{ fontWeight: 800, color: c.color, fontSize: '0.9rem' }}>{c.value}</div>
                <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.4px' }}>{c.label}</div>
              </div>
            ))}
          </div>
          {/* Live socket indicator */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.68rem', color: socketConnected ? 'var(--emerald)' : 'var(--text-muted)' }}>
            {socketConnected
              ? <><Wifi size={12} style={{ color: 'var(--emerald)' }} /> Live</>
              : <><WifiOff size={12} /> Offline</>}
          </div>
          <span style={{
            padding: '2px 10px', borderRadius: 99, fontSize: '0.65rem', fontWeight: 700,
            background: institution.status === 'active' ? 'rgba(16,185,129,0.15)' : 'rgba(239,68,68,0.15)',
            color: institution.status === 'active' ? 'var(--emerald)' : 'var(--rose)',
            textTransform: 'uppercase',
          }}>
            {institution.status}
          </span>
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={22} style={{ color: 'var(--violet)' }} />
            {institution?.name || 'Institution Admin'} — Operations Hub
          </h2>
          <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: '0.82rem' }}>
            Live telemetric fleet & student dashboard scoped exclusively to your institution.
          </p>
        </div>
        <button
          className="btn btn-secondary"
          onClick={() => {
            loadInstitution();
            fetchStats();
            triggerToast('Dashboard metrics refreshed from live database.', 'info');
          }}
          disabled={loadingStats}
        >
          <RefreshCw size={14} className={loadingStats ? 'animate-spin' : ''} style={{ marginRight: 5 }} />
          Refresh Live Data
        </button>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 20, borderBottom: '2px solid var(--border)', paddingBottom: 0, overflowX: 'auto' }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              padding: '8px 18px', fontWeight: tab === t.id ? 800 : 500,
              color: tab === t.id ? 'var(--violet)' : 'var(--text-muted)',
              borderBottom: tab === t.id ? '2px solid var(--violet)' : '2px solid transparent',
              display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.88rem', marginBottom: '-2px',
              whiteSpace: 'nowrap',
            }}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'overview' && (
        <OverviewTab
          token={token}
          institutionId={institutionId}
          institution={institution}
          stats={stats}
          loadingStats={loadingStats}
          fetchStats={fetchStats}
          setCurrentView={setCurrentView}
          triggerToast={triggerToast}
          updateAcademicPeriod={updateAcademicPeriod}
        />
      )}
      {tab === 'buses' && (
        <BusTab token={token} institutionId={institutionId} triggerToast={triggerToast}
          onCountChange={n => {
            setLiveCounts(prev => ({ ...prev, buses: n }));
            fetchStats();
          }} />
      )}
      {tab === 'students' && (
        <StudentsTab token={token} institutionId={institutionId} triggerToast={triggerToast}
          onCountChange={n => {
            setLiveCounts(prev => ({ ...prev, students: n }));
            fetchStats();
          }} />
      )}
      {tab === 'drivers' && (
        <DriversTab token={token} institutionId={institutionId} triggerToast={triggerToast}
          onCountChange={n => {
            setLiveCounts(prev => ({ ...prev, drivers: n }));
            fetchStats();
          }} />
      )}
      {tab === 'location' && (
        <LocationTab
          token={token}
          institutionId={institutionId}
          institution={institution}
          triggerToast={triggerToast}
          onSaved={(updated) => {
            setInst(updated);
            fetchInstitutionCampus(currentUser);
            fetchStats();
          }}
        />
      )}
    </div>
  );
};

export default InstitutionAdminDashboard;

