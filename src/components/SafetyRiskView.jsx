import React, { useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppContext } from '../context/AppContext';
import {
  ShieldAlert, AlertTriangle, AlertOctagon, CheckCircle,
  RefreshCw, Gauge, UserX, UserCheck, Clock, MapPin,
  TrendingUp, Activity, Eye, BellOff, Filter, ChevronDown, Sparkles
} from 'lucide-react';
import RiskExplanation from './RiskExplanation';

// ── Helpers ───────────────────────────────────────────────────────────────────
const riskColor = (score) =>
  score >= 75 ? 'var(--rose)'
  : score >= 50 ? 'var(--amber)'
  : score >= 25 ? '#f59e0b'
  : 'var(--emerald)';

const riskLabel = (score) =>
  score >= 75 ? 'Critical' : score >= 50 ? 'High' : score >= 25 ? 'Medium' : 'Low';

const riskBg = (score) =>
  score >= 75 ? 'rgba(239,68,68,0.12)'
  : score >= 50 ? 'rgba(245,158,11,0.12)'
  : score >= 25 ? 'rgba(251,191,36,0.08)'
  : 'rgba(16,185,129,0.08)';

const typeIcon = (type) => {
  switch (type) {
    case 'overspeed':       return '⚡';
    case 'prolonged_speed': return '🔴';
    case 'harsh_braking':   return '🛑';
    case 'suspension':      return '🚫';
    case 'reinstatement':   return '✅';
    default:                return '⚠️';
  }
};

const typeLabel = (type) => ({
  overspeed:       'Overspeed',
  prolonged_speed: 'Prolonged Speed',
  harsh_braking:   'Harsh Braking',
  suspension:      'Auto-Suspended',
  reinstatement:   'Reinstated',
}[type] || type);

const formatTime = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true,
  });
};

// ── Gauge bar component ───────────────────────────────────────────────────────
const RiskGauge = ({ score, size = 'md' }) => {
  const color  = riskColor(score);
  const height = size === 'sm' ? 5 : 8;
  return (
    <div style={{ width: '100%' }}>
      <div style={{
        height, borderRadius: 99,
        background: 'var(--bg-tertiary)',
        overflow: 'hidden',
      }}>
        <div style={{
          width: `${Math.min(100, score)}%`,
          height: '100%',
          background: `linear-gradient(90deg, ${color}aa, ${color})`,
          borderRadius: 99,
          transition: 'width 0.5s ease',
        }} />
      </div>
    </div>
  );
};

// ── Main component ────────────────────────────────────────────────────────────
const SafetyRiskView = () => {
  const {
    buses,
    riskEvents: liveRiskEvents,
    unackRiskCount,
    fetchRiskEvents,
    fetchRiskSummary,
    acknowledgeRiskEvent,
    acknowledgeAllRiskEvents,
    reinstateDriver,
    triggerToast,
    currentUser,
  } = useContext(AppContext);

  // ── State ─────────────────────────────────────────────────────────────────
  const [tab,          setTab]          = useState('overview');   // overview | events | suspended
  const [dbEvents,     setDbEvents]     = useState([]);
  const [riskSummary,  setRiskSummary]  = useState([]);
  const [total,        setTotal]        = useState(0);
  const [unackDb,      setUnackDb]      = useState(0);
  const [suspendedBuses, setSuspendedBuses] = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [reinstating,  setReinstating]  = useState(null);       // busNumber being reinstated

  // Filters
  const [filterDays,   setFilterDays]   = useState('7');
  const [filterType,   setFilterType]   = useState('');
  const [filterBus,    setFilterBus]    = useState('');
  const [filterUnack,  setFilterUnack]  = useState(false);
  const [skip,         setSkip]         = useState(0);
  const LIMIT = 40;

  // Note input for reinstatement
  const [reinstateNote, setReinstateNote] = useState('');
  const [reinstateTarget, setReinstateTarget] = useState(null);

  // ── Load data ─────────────────────────────────────────────────────────────
  const load = useCallback(async (resetSkip = false) => {
    setLoading(true);
    const newSkip = resetSkip ? 0 : skip;
    if (resetSkip) setSkip(0);

    const [evRes, sumRes] = await Promise.all([
      fetchRiskEvents({
        days:           parseInt(filterDays),
        type:           filterType,
        busNumber:      filterBus,
        unacknowledged: filterUnack,
        limit:          LIMIT,
        skip:           newSkip,
      }),
      fetchRiskSummary(),
    ]);

    setDbEvents(evRes.events      || []);
    setTotal(evRes.total          || 0);
    setUnackDb(evRes.unackCount   || 0);
    setSuspendedBuses(evRes.suspendedBuses || []);
    setRiskSummary(sumRes         || []);
    setLoading(false);
  }, [fetchRiskEvents, fetchRiskSummary, filterDays, filterType, filterBus, filterUnack, skip]);

  useEffect(() => { load(true); }, [filterDays, filterType, filterBus, filterUnack]);
  useEffect(() => { load(); },    [skip]);

  // Auto-refresh every 30s
  useEffect(() => {
    const id = setInterval(() => load(true), 30000);
    return () => clearInterval(id);
  }, [load]);

  // ── Actions ───────────────────────────────────────────────────────────────
  const handleAck = async (eventId) => {
    const ok = await acknowledgeRiskEvent(eventId);
    if (ok) {
      setDbEvents(prev => prev.map(e => e._id === eventId ? { ...e, acknowledged: true } : e));
      setUnackDb(prev => Math.max(0, prev - 1));
    }
  };

  const handleAckAll = async () => {
    await acknowledgeAllRiskEvents();
    setDbEvents(prev => prev.map(e => ({ ...e, acknowledged: true })));
    setUnackDb(0);
  };

  const handleReinstate = async () => {
    if (!reinstateTarget) return;
    setReinstating(reinstateTarget);
    const ok = await reinstateDriver(reinstateTarget, reinstateNote || 'Reinstated by admin.');
    setReinstating(null);
    setReinstateTarget(null);
    setReinstateNote('');
    if (ok) load(true);
  };

  // ── Summary metrics ────────────────────────────────────────────────────────
  const criticalBuses  = riskSummary.filter(b => b.riskScore >= 75).length;
  const highBuses      = riskSummary.filter(b => b.riskScore >= 50 && b.riskScore < 75).length;
  const suspCount      = suspendedBuses.length;
  const totalEvents    = total;

  // Live events merged on top of DB events (deduplicated by riskEventId)
  const dbEventIds = new Set(dbEvents.map(e => e._id));
  const mergedLive = liveRiskEvents.filter(e => e.riskEventId && !dbEventIds.has(e.riskEventId));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>

      {/* ── Page header ── */}
      <div className="page-hero" style={{
        background: 'linear-gradient(135deg, rgba(239,68,68,0.12) 0%, rgba(245,158,11,0.08) 100%)',
        borderBottom: '1px solid rgba(239,68,68,0.2)',
      }}>
        <div style={{ position: 'relative', zIndex: 1 }}>
          <div style={{ fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1.4px', color: 'var(--rose)', marginBottom: 6 }}>
            🛡 Student Safety System
          </div>
          <h2 style={{ margin: '0 0 6px', fontFamily: 'var(--font-heading)', fontSize: '1.6rem', fontWeight: 900 }}>
            Safety Risk Dashboard
          </h2>
          <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--text-secondary)' }}>
            Real-time overspeed monitoring, risk scoring, and driver suspension management
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexShrink: 0 }}>
          {unackDb > 0 && (
            <button className="btn btn-secondary" style={{ fontSize: '0.75rem', border: '1px solid var(--amber)', color: 'var(--amber)' }}
              onClick={handleAckAll}>
              <BellOff size={13} /> Acknowledge All ({unackDb})
            </button>
          )}
          <button className="btn btn-secondary" style={{ fontSize: '0.75rem' }}
            onClick={() => load(true)} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* ── Metric cards ── */}
      <div className="dashboard-grid">
        <div className="glass-card stats-card" style={{ borderTop: '3px solid var(--rose)' }}>
          <div className="stats-info">
            <h4>Critical Risk Buses</h4>
            <h2 style={{ color: 'var(--rose)' }}>{loading ? '…' : criticalBuses}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3 }}>Score ≥ 75/100</div>
          </div>
          <div className="stats-icon" style={{ background: 'rgba(239,68,68,0.12)', color: 'var(--rose)', width: 52, height: 52, borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <AlertOctagon size={22} />
          </div>
        </div>

        <div className="glass-card stats-card" style={{ borderTop: '3px solid var(--amber)' }}>
          <div className="stats-info">
            <h4>High Risk Buses</h4>
            <h2 style={{ color: 'var(--amber)' }}>{loading ? '…' : highBuses}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3 }}>Score 50–74</div>
          </div>
          <div className="stats-icon amber-light"><AlertTriangle size={22} /></div>
        </div>

        <div className="glass-card stats-card" style={{ borderTop: '3px solid var(--primary)' }}>
          <div className="stats-info">
            <h4>Suspended Drivers</h4>
            <h2 style={{ color: suspCount > 0 ? 'var(--rose)' : 'var(--emerald)' }}>{loading ? '…' : suspCount}</h2>
            <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 3 }}>Auto-suspended</div>
          </div>
          <div className="stats-icon primary-light"><UserX size={22} /></div>
        </div>

        <div className="glass-card stats-card" style={{ borderTop: '3px solid var(--cyan)' }}>
          <div className="stats-info">
            <h4>Risk Events ({filterDays}d)</h4>
            <h2 style={{ color: 'var(--cyan)' }}>{loading ? '…' : totalEvents}</h2>
            <div style={{ fontSize: '0.68rem', color: unackDb > 0 ? 'var(--amber)' : 'var(--text-muted)', marginTop: 3 }}>
              {unackDb > 0 ? `${unackDb} unacknowledged` : 'All reviewed'}
            </div>
          </div>
          <div className="stats-icon cyan-light"><Activity size={22} /></div>
        </div>
      </div>

      {/* ── Tabs ── */}
      <div style={{ display: 'flex', gap: 6, borderBottom: '1px solid var(--card-border)', paddingBottom: 0 }}>
        {[
          { id: 'overview',  label: 'Fleet Risk Overview' },
          { id: 'ai-risk',   label: '✨ AI Risk Explanation' },
          { id: 'events',    label: `Event Log ${unackDb > 0 ? `(${unackDb} new)` : ''}` },
          { id: 'suspended', label: `Suspensions${suspCount > 0 ? ` (${suspCount})` : ''}` },
        ].map(t => (
          <button key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              padding: '8px 18px', fontSize: '0.8rem', fontWeight: 700,
              border: 'none', borderRadius: '8px 8px 0 0',
              background: tab === t.id ? 'var(--glass-bg)' : 'transparent',
              color:      tab === t.id ? 'var(--primary)' : 'var(--text-muted)',
              borderBottom: tab === t.id ? '2px solid var(--primary)' : '2px solid transparent',
              cursor: 'pointer', transition: 'all 0.15s',
            }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          TAB: AI Risk Explanation
      ══════════════════════════════════════════════════════════════════════ */}
      {tab === 'ai-risk' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <RiskExplanation />
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          TAB: Fleet Risk Overview
      ══════════════════════════════════════════════════════════════════════ */}
      {tab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

          {/* Live feed strip — latest socket events */}
          {mergedLive.length > 0 && (
            <div className="glass-card" style={{ padding: '12px 16px', borderLeft: '3px solid var(--rose)' }}>
              <div style={{ fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--rose)', marginBottom: 8, letterSpacing: '0.8px' }}>
                🔴 Live Alerts (this session)
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {mergedLive.slice(0, 5).map((e, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: '0.78rem' }}>
                    <span style={{ fontSize: '1rem' }}>{e.isCritical ? '🔴' : '⚡'}</span>
                    <span style={{ fontWeight: 700 }}>{e.busNumber}</span>
                    <span style={{ color: 'var(--text-muted)' }}>{e.driverName}</span>
                    <span style={{ color: riskColor(e.riskScore), fontWeight: 700 }}>{e.speedKmh} km/h</span>
                    <span style={{ color: 'var(--text-muted)' }}>Risk: {e.riskScore}/100</span>
                    <span style={{ marginLeft: 'auto', color: 'var(--text-muted)', fontSize: '0.68rem' }}>{e.time}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Per-bus risk cards */}
          {loading ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
              <RefreshCw size={22} className="animate-spin" style={{ display: 'block', margin: '0 auto 10px', opacity: 0.4 }} />
              Loading fleet risk data…
            </div>
          ) : riskSummary.length === 0 ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: 48 }}>
              <ShieldAlert size={36} style={{ color: 'var(--emerald)', display: 'block', margin: '0 auto 12px' }} />
              <p style={{ color: 'var(--emerald)', fontWeight: 700 }}>All buses are operating safely.</p>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', marginTop: 6 }}>No speed violations recorded in the past {filterDays} days.</p>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 14 }}>
              {riskSummary
                .sort((a, b) => b.riskScore - a.riskScore)
                .map(bus => (
                  <div key={bus.busNumber} className="glass-card" style={{
                    borderTop: `3px solid ${riskColor(bus.riskScore)}`,
                    opacity: bus.suspended ? 0.9 : 1,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                      <div style={{
                        width: 40, height: 40, borderRadius: 12, flexShrink: 0,
                        background: riskBg(bus.riskScore),
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.2rem',
                      }}>
                        {bus.suspended ? '🚫' : bus.riskScore >= 75 ? '🔴' : bus.riskScore >= 50 ? '⚠️' : '✅'}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: '0.9rem' }}>{bus.busNumber}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {bus.driverName || 'Unassigned'}
                        </div>
                      </div>
                      {bus.suspended ? (
                        <span style={{ padding: '2px 10px', borderRadius: 99, background: 'rgba(239,68,68,0.15)', color: 'var(--rose)', fontSize: '0.65rem', fontWeight: 800 }}>
                          SUSPENDED
                        </span>
                      ) : (
                        <span style={{ padding: '2px 10px', borderRadius: 99, background: riskBg(bus.riskScore), color: riskColor(bus.riskScore), fontSize: '0.65rem', fontWeight: 800 }}>
                          {riskLabel(bus.riskScore)}
                        </span>
                      )}
                    </div>

                    {/* Risk gauge */}
                    <div style={{ marginBottom: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', marginBottom: 4 }}>
                        <span style={{ color: 'var(--text-muted)' }}>Risk Score</span>
                        <span style={{ fontWeight: 800, color: riskColor(bus.riskScore) }}>{bus.riskScore}/100</span>
                      </div>
                      <RiskGauge score={bus.riskScore} />
                    </div>

                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: 12 }}>
                      <span>Status: <strong style={{ color: 'var(--text-primary)' }}>{bus.status}</strong></span>
                      {bus.streak > 0 && (
                        <span style={{ color: 'var(--rose)' }}>⚡ {bus.streak} consecutive overspeeds</span>
                      )}
                    </div>

                    {bus.suspended && (
                      <button
                        className="btn btn-secondary"
                        style={{ width: '100%', fontSize: '0.74rem', border: '1px solid var(--emerald)', color: 'var(--emerald)' }}
                        onClick={() => setReinstateTarget(bus.busNumber)}
                        disabled={reinstating === bus.busNumber}
                      >
                        <UserCheck size={13} />
                        {reinstating === bus.busNumber ? 'Reinstating…' : 'Reinstate Driver'}
                      </button>
                    )}
                  </div>
                ))}
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          TAB: Event Log
      ══════════════════════════════════════════════════════════════════════ */}
      {tab === 'events' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

          {/* Filter bar */}
          <div className="glass-card" style={{ padding: '12px 16px' }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <Filter size={14} style={{ color: 'var(--text-muted)' }} />
              <select className="form-input" style={{ width: 120, padding: '5px 10px', fontSize: '0.75rem' }}
                value={filterDays} onChange={e => setFilterDays(e.target.value)}>
                <option value="1">Last 1 day</option>
                <option value="3">Last 3 days</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
              </select>
              <select className="form-input" style={{ width: 160, padding: '5px 10px', fontSize: '0.75rem' }}
                value={filterType} onChange={e => setFilterType(e.target.value)}>
                <option value="">All event types</option>
                <option value="overspeed">Overspeed</option>
                <option value="prolonged_speed">Prolonged Speed</option>
                <option value="harsh_braking">Harsh Braking</option>
                <option value="suspension">Auto-Suspension</option>
                <option value="reinstatement">Reinstatement</option>
              </select>
              <input className="form-input" style={{ width: 120, padding: '5px 10px', fontSize: '0.75rem' }}
                placeholder="Bus number…" value={filterBus}
                onChange={e => setFilterBus(e.target.value.toUpperCase())} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={filterUnack} onChange={e => setFilterUnack(e.target.checked)}
                  style={{ accentColor: 'var(--primary)' }} />
                Unreviewed only
              </label>
              {unackDb > 0 && (
                <button className="btn btn-secondary" style={{ marginLeft: 'auto', fontSize: '0.72rem', border: '1px solid var(--amber)', color: 'var(--amber)' }}
                  onClick={handleAckAll}>
                  <BellOff size={12} /> Ack All ({unackDb})
                </button>
              )}
            </div>
          </div>

          {/* Events table */}
          <div className="glass-card">
            <div className="table-container">
              {loading ? (
                <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
                  <RefreshCw size={20} className="animate-spin" style={{ display: 'block', margin: '0 auto 10px', opacity: 0.4 }} />
                  Loading events…
                </div>
              ) : dbEvents.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  No risk events found for the selected filters.
                </div>
              ) : (
                <table className="custom-table">
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Type</th>
                      <th>Bus / Driver</th>
                      <th>Speed</th>
                      <th>Risk Score</th>
                      <th>Location</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {dbEvents.map(ev => (
                      <tr key={ev._id} style={{ opacity: ev.acknowledged ? 0.6 : 1 }}>
                        <td style={{ fontSize: '0.72rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                          {formatTime(ev.createdAt)}
                        </td>
                        <td>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.78rem', fontWeight: 600 }}>
                            <span>{typeIcon(ev.type)}</span>
                            <span style={{ color: ev.type === 'suspension' ? 'var(--rose)' : ev.type === 'reinstatement' ? 'var(--emerald)' : 'var(--amber)' }}>
                              {typeLabel(ev.type)}
                            </span>
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 700, fontSize: '0.82rem' }}>{ev.busNumber}</div>
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>{ev.driverName}</div>
                        </td>
                        <td>
                          {ev.speedKmh != null ? (
                            <span style={{ color: riskColor(ev.cumulativeScore), fontWeight: 700 }}>
                              {ev.speedKmh} km/h
                              {ev.excessKmh > 0 && (
                                <span style={{ fontSize: '0.65rem', marginLeft: 4, color: 'var(--text-muted)' }}>
                                  (+{ev.excessKmh})
                                </span>
                              )}
                            </span>
                          ) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <RiskGauge score={ev.cumulativeScore} size="sm" />
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: riskColor(ev.cumulativeScore), flexShrink: 0 }}>
                              {ev.cumulativeScore}
                            </span>
                          </div>
                        </td>
                        <td>
                          {ev.lat && ev.lng ? (
                            <a
                              href={`https://maps.google.com/?q=${ev.lat},${ev.lng}`}
                              target="_blank" rel="noopener noreferrer"
                              style={{ fontSize: '0.7rem', color: 'var(--cyan)', display: 'flex', alignItems: 'center', gap: 4 }}>
                              <MapPin size={11} /> View
                            </a>
                          ) : <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>—</span>}
                        </td>
                        <td>
                          {ev.acknowledged ? (
                            <span style={{ fontSize: '0.68rem', color: 'var(--emerald)' }}>✓ Reviewed</span>
                          ) : (
                            <span style={{
                              padding: '2px 8px', borderRadius: 99, fontSize: '0.65rem', fontWeight: 700,
                              background: 'rgba(245,158,11,0.15)', color: 'var(--amber)',
                            }}>New</span>
                          )}
                        </td>
                        <td>
                          {!ev.acknowledged && (
                            <button
                              onClick={() => handleAck(ev._id)}
                              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 4 }}
                              title="Mark as reviewed">
                              <Eye size={14} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Pagination */}
            {total > LIMIT && (
              <div style={{ display: 'flex', justifyContent: 'center', gap: 10, padding: '12px 0', borderTop: '1px solid var(--card-border)' }}>
                <button className="btn btn-secondary" style={{ fontSize: '0.75rem' }}
                  disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - LIMIT))}>
                  ← Previous
                </button>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', alignSelf: 'center' }}>
                  {skip + 1}–{Math.min(skip + LIMIT, total)} of {total}
                </span>
                <button className="btn btn-secondary" style={{ fontSize: '0.75rem' }}
                  disabled={skip + LIMIT >= total} onClick={() => setSkip(skip + LIMIT)}>
                  Next →
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          TAB: Suspensions
      ══════════════════════════════════════════════════════════════════════ */}
      {tab === 'suspended' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: 48, color: 'var(--text-muted)' }}>
              <RefreshCw size={20} className="animate-spin" style={{ display: 'block', margin: '0 auto 10px', opacity: 0.4 }} />
            </div>
          ) : suspendedBuses.length === 0 ? (
            <div className="glass-card" style={{ textAlign: 'center', padding: 48 }}>
              <CheckCircle size={36} style={{ color: 'var(--emerald)', display: 'block', margin: '0 auto 12px' }} />
              <p style={{ color: 'var(--emerald)', fontWeight: 700 }}>No drivers are currently suspended.</p>
            </div>
          ) : (
            suspendedBuses.map(bus => (
              <div key={bus.busNumber} className="glass-card" style={{ borderLeft: '4px solid var(--rose)' }}>
                <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div style={{
                    width: 52, height: 52, borderRadius: 14, flexShrink: 0,
                    background: 'rgba(239,68,68,0.12)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem',
                  }}>🚫</div>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontWeight: 900, fontSize: '1rem' }}>{bus.busNumber}</span>
                      <span className="badge badge-danger" style={{ fontSize: '0.65rem' }}>AUTO-SUSPENDED</span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
                      {bus.driverName || 'Driver'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 6 }}>
                      {bus.driverSuspendedReason}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', display: 'flex', gap: 14 }}>
                      <span><Clock size={10} style={{ marginRight: 3 }} />{formatTime(bus.driverSuspendedAt)}</span>
                      <span style={{ color: riskColor(bus.driverRiskScore), fontWeight: 700 }}>
                        Risk score: {bus.driverRiskScore}/100
                      </span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 200, flexShrink: 0 }}>
                    <RiskGauge score={bus.driverRiskScore} />
                    <input
                      className="form-input"
                      style={{ fontSize: '0.75rem', padding: '6px 10px' }}
                      placeholder="Reinstatement note (optional)…"
                      value={reinstateTarget === bus.busNumber ? reinstateNote : ''}
                      onChange={e => { setReinstateTarget(bus.busNumber); setReinstateNote(e.target.value); }}
                    />
                    <button
                      className="btn btn-secondary"
                      style={{ fontSize: '0.75rem', border: '1px solid var(--emerald)', color: 'var(--emerald)' }}
                      onClick={() => { setReinstateTarget(bus.busNumber); handleReinstate(); }}
                      disabled={reinstating === bus.busNumber}
                    >
                      <UserCheck size={13} />
                      {reinstating === bus.busNumber ? 'Reinstating…' : 'Reinstate Driver'}
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ── Reinstate confirmation modal ── */}
      {reinstateTarget && tab !== 'suspended' && (
        <div style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', zIndex: 9999,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }} onClick={() => setReinstateTarget(null)}>
          <div className="glass-card" style={{ width: 400, maxWidth: '90vw', padding: 28 }}
            onClick={e => e.stopPropagation()}>
            <h3 style={{ marginBottom: 6, fontFamily: 'var(--font-heading)' }}>Reinstate Driver</h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: 16 }}>
              Reinstating <strong>{reinstateTarget}</strong> will clear their suspension and reset the risk score to 0.
              This action is logged.
            </p>
            <div className="form-group">
              <label className="form-label">Admin note</label>
              <input className="form-input" placeholder="Reason for reinstatement…"
                value={reinstateNote} onChange={e => setReinstateNote(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 18 }}>
              <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setReinstateTarget(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" style={{ flex: 1, background: 'var(--emerald)', border: 'none' }}
                onClick={handleReinstate} disabled={reinstating === reinstateTarget}>
                <UserCheck size={14} />
                {reinstating === reinstateTarget ? 'Reinstating…' : 'Confirm Reinstate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Speed limit info card ── */}
      <div className="glass-card" style={{ padding: '12px 18px', display: 'flex', gap: 24, flexWrap: 'wrap' }}>
        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.6px', alignSelf: 'center' }}>
          <Gauge size={13} style={{ marginRight: 5 }} />Speed Thresholds
        </div>
        {[
          { label: 'Warning limit',    value: '60 km/h',  color: 'var(--amber)',   pts: '+15 pts' },
          { label: 'Critical limit',   value: '80 km/h',  color: 'var(--rose)',    pts: '+30 pts' },
          { label: 'Auto-suspension',  value: '75 pts',   color: 'var(--rose)',    pts: 'threshold' },
          { label: 'Score decay',      value: '−0.5 pts', color: 'var(--emerald)', pts: 'per clean push' },
        ].map(item => (
          <div key={item.label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: item.color, flexShrink: 0 }} />
            <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{item.label}:</span>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: item.color }}>{item.value}</span>
            <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>({item.pts})</span>
          </div>
        ))}
      </div>

    </div>
  );
};

export default SafetyRiskView;
