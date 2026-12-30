/**
 * SmartBoardingPulseView.jsx
 * ══════════════════════════════════════════════════════════════════════════════
 * Live Trip Companion + Smart Boarding Pulse — unified three-role view
 *
 * STUDENT TAB
 *   • Animated SVG journey strip — every stop on the route, with pass/active/
 *     upcoming state, pulsing ring on the student's own stop
 *   • Seat availability ring — SVG donut showing filled/pending/free seats
 *   • Urgency banner — colour-coded "Bus arriving in N min" countdown
 *   • Tap-to-confirm check-in button ("I'm at my stop")
 *   • Live 15-s auto-refresh with Socket.io real-time patch
 *   • Punctuality score card — grade, streak, last-7-day mini bar chart
 *
 * DRIVER TAB
 *   • Per-stop forecast cards: expected / confirmed / boarded / absent
 *   • Confidence bar (confirmed ÷ expected)
 *   • Recommended dwell time
 *   • Seat capacity fill bar
 *
 * ADMIN TAB
 *   • Day-of-week × stop attendance heatmap grid
 *   • Fleet rebalancing suggestion cards (overload / underload)
 *   • Weeks selector (1–12 weeks)
 * ══════════════════════════════════════════════════════════════════════════════
 */

import React, {
  useState, useEffect, useContext, useCallback, useRef,
} from 'react';
import {
  Bus, Users, CheckCircle, AlertTriangle, Clock, MapPin,
  BarChart2, Award, RefreshCw, ChevronRight, Zap,
  UserCheck, TrendingUp, Shield, Activity, Info,
  Navigation, Radio,
} from 'lucide-react';
import { AppContext } from '../context/AppContext';

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTS
// ─────────────────────────────────────────────────────────────────────────────
const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const URGENCY_CONFIG = {
  arriving:   { bg: 'rgba(239,68,68,0.12)',   border: '#ef4444', text: '#ef4444',   label: 'BOARDING NOW',       pulse: true  },
  imminent:   { bg: 'rgba(245,158,11,0.12)',  border: '#f59e0b', text: '#f59e0b',   label: 'GO TO YOUR STOP',    pulse: true  },
  approaching:{ bg: 'rgba(234,179,8,0.10)',   border: '#eab308', text: '#ca8a04',   label: 'BE READY SOON',      pulse: false },
  onway:      { bg: 'rgba(99,102,241,0.08)',  border: '#6366f1', text: '#6366f1',   label: 'BUS ON THE WAY',     pulse: false },
  unknown:    { bg: 'rgba(100,116,139,0.08)', border: '#64748b', text: '#64748b',   label: 'WAITING FOR GPS…',   pulse: false },
};

const GRADE_COLOR = { 'A+': '#10b981', A: '#34d399', B: '#60a5fa', C: '#f59e0b', D: '#ef4444', 'N/A': '#64748b' };

const HEAT_COLOR = (pct) => {
  if (pct >= 90) return '#ef4444';
  if (pct >= 70) return '#f97316';
  if (pct >= 50) return '#f59e0b';
  if (pct >= 30) return '#84cc16';
  return '#22c55e';
};

const HEAT_OPACITY = (pct) => Math.max(0.12, pct / 100);

// ─────────────────────────────────────────────────────────────────────────────
// SUB-COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

/** SVG donut ring — seat availability */
const SeatRing = ({ ring, color }) => {
  if (!ring) return null;
  const { cap, onBoard, confirmedCount, available, fillPct } = ring;
  const R = 44, STROKE = 9;
  const circ = 2 * Math.PI * R;
  const filled = (fillPct / 100) * circ;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
      <svg width={110} height={110} viewBox="0 0 110 110">
        {/* Track */}
        <circle cx={55} cy={55} r={R} fill="none"
          stroke="var(--bg-tertiary)" strokeWidth={STROKE} />
        {/* Fill */}
        <circle cx={55} cy={55} r={R} fill="none"
          stroke={fillPct >= 90 ? '#ef4444' : fillPct >= 70 ? '#f59e0b' : color}
          strokeWidth={STROKE}
          strokeDasharray={`${filled} ${circ - filled}`}
          strokeLinecap="round"
          transform="rotate(-90 55 55)"
          style={{ transition: 'stroke-dasharray 0.6s ease' }}
        />
        {/* Centre text */}
        <text x={55} y={50} textAnchor="middle" fontSize={16} fontWeight={800}
          fill="var(--text-primary)">{fillPct}%</text>
        <text x={55} y={65} textAnchor="middle" fontSize={9}
          fill="var(--text-muted)">FILLED</text>
      </svg>
      <div style={{ display: 'flex', gap: 14, fontSize: '0.7rem' }}>
        {[
          { label: 'On Board',  value: onBoard,        color: color },
          { label: 'Waiting',   value: confirmedCount, color: '#f59e0b' },
          { label: 'Free',      value: available,      color: '#10b981' },
        ].map(s => (
          <div key={s.label} style={{ textAlign: 'center' }}>
            <div style={{ fontWeight: 800, fontSize: '0.95rem', color: s.color }}>{s.value}</div>
            <div style={{ color: 'var(--text-muted)' }}>{s.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

/** Animated SVG journey strip */
const JourneyStrip = ({ stops }) => {
  if (!stops?.length) return (
    <div style={{ textAlign: 'center', padding: 20, color: 'var(--text-muted)', fontSize: '0.78rem' }}>
      No route data yet — waiting for bus to start.
    </div>
  );

  return (
    <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', minWidth: stops.length * 72 }}>
        {stops.map((stop, idx) => {
          const isLast   = idx === stops.length - 1;
          const dotColor = stop.isPassed   ? '#10b981'
                         : stop.isNext     ? '#6366f1'
                         : stop.isMyStop   ? '#f59e0b'
                         : 'var(--bg-tertiary)';
          const dotBorder = stop.isMyStop && !stop.isPassed ? '#f59e0b' : dotColor;
          const textColor = stop.isPassed ? 'var(--text-muted)'
                          : stop.isMyStop ? '#f59e0b'
                          : stop.isNext   ? '#6366f1'
                          : 'var(--text-secondary)';

          return (
            <React.Fragment key={idx}>
              {/* Stop node */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 64 }}>
                {/* ETA chip above dot */}
                <div style={{
                  fontSize: '0.6rem', fontWeight: 700,
                  color: stop.isMyStop ? '#f59e0b' : 'var(--text-muted)',
                  height: 14,
                }}>
                  {stop.isPassed ? '✓' : stop.etaMins != null ? `${stop.etaMins}m` : '—'}
                </div>

                {/* Dot */}
                <div style={{
                  width: stop.isMyStop || stop.isNext ? 20 : 14,
                  height: stop.isMyStop || stop.isNext ? 20 : 14,
                  borderRadius: '50%',
                  background: dotColor,
                  border: `2.5px solid ${dotBorder}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  flexShrink: 0,
                  boxShadow: (stop.isMyStop || stop.isNext) && !stop.isPassed
                    ? `0 0 0 4px ${dotColor}22` : 'none',
                  animation: stop.isNext && !stop.isPassed ? 'pulse 1.4s infinite' : 'none',
                  transition: 'all 0.3s',
                }}>
                  {stop.isPassed && (
                    <svg width={8} height={8} viewBox="0 0 8 8">
                      <path d="M1.5 4L3.2 5.8L6.5 2.2" stroke="#fff" strokeWidth={1.4} fill="none" strokeLinecap="round"/>
                    </svg>
                  )}
                </div>

                {/* Check-in count badge */}
                {stop.confirmedWaiting > 0 && !stop.isPassed && (
                  <div style={{
                    fontSize: '0.58rem', fontWeight: 700, padding: '1px 5px',
                    borderRadius: 8, background: '#f59e0b22', color: '#f59e0b',
                  }}>
                    {stop.confirmedWaiting} ✋
                  </div>
                )}

                {/* Stop name */}
                <div style={{
                  fontSize: '0.6rem', textAlign: 'center',
                  color: textColor, fontWeight: stop.isMyStop ? 700 : 400,
                  maxWidth: 60, lineHeight: 1.2,
                  overflow: 'hidden', display: '-webkit-box',
                  WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                }}>
                  {stop.name.split(' — ')[0]}
                  {stop.isMyStop && <span> 📍</span>}
                </div>
              </div>

              {/* Connector line */}
              {!isLast && (
                <div style={{
                  flex: 1, height: 3, minWidth: 8,
                  background: stop.isPassed
                    ? 'linear-gradient(90deg,#10b981,#10b981)'
                    : 'var(--bg-tertiary)',
                  borderRadius: 2,
                  transition: 'background 0.4s',
                }} />
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

/** Punctuality mini bar chart — last 7 days */
const PunctualityBars = ({ last7 }) => {
  if (!last7?.length) return <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>No history yet.</div>;
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'flex-end', height: 32 }}>
      {last7.map((day, i) => {
        const color = day.status === 'Boarded' ? '#10b981'
                    : day.status === 'Absent'  ? '#ef4444'
                    : '#64748b';
        const h = day.status === 'Boarded' ? 32 : day.status === 'Absent' ? 16 : 8;
        return (
          <div key={i} title={`${day.date}: ${day.status}`} style={{
            width: 12, height: h, borderRadius: 3,
            background: color, flexShrink: 0,
            transition: 'height 0.3s',
          }} />
        );
      })}
    </div>
  );
};

/** Driver forecast card for one stop */
const ForecastCard = ({ stop, busSeatsLeft }) => {
  const { stopName, expected, confirmedNow, boardedToday, absentToday, stillWaiting, dwellSecs, etaMins, confidence } = stop;
  const confColor = confidence >= 80 ? '#10b981' : confidence >= 50 ? '#f59e0b' : '#64748b';

  return (
    <div style={{
      padding: '14px 16px', borderRadius: 12,
      background: 'var(--bg-tertiary)',
      border: '1.5px solid var(--card-border)',
    }}>
      {/* Stop header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <MapPin size={14} style={{ color: 'var(--primary)', flexShrink: 0 }} />
        <span style={{ fontSize: '0.83rem', fontWeight: 700, color: 'var(--text-primary)', flex: 1 }}>
          {stopName}
        </span>
        {etaMins != null && (
          <span style={{
            fontSize: '0.7rem', fontWeight: 700,
            padding: '3px 8px', borderRadius: 8,
            background: etaMins <= 3 ? 'rgba(239,68,68,0.12)' : 'rgba(99,102,241,0.12)',
            color: etaMins <= 3 ? '#ef4444' : '#6366f1',
          }}>
            {etaMins} min away
          </span>
        )}
      </div>

      {/* Count grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
        {[
          { label: 'Expected',  value: expected,      color: 'var(--text-primary)' },
          { label: 'Confirmed', value: confirmedNow,  color: '#6366f1' },
          { label: 'Boarded',   value: boardedToday,  color: '#10b981' },
          { label: 'Absent',    value: absentToday,   color: '#ef4444' },
        ].map(s => (
          <div key={s.label} style={{
            textAlign: 'center', padding: '8px 4px',
            background: 'var(--bg-secondary)', borderRadius: 8,
          }}>
            <div style={{ fontWeight: 800, fontSize: '1rem', color: s.color }}>{s.value}</div>
            <div style={{ fontSize: '0.62rem', color: 'var(--text-muted)', marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Confidence bar */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', marginBottom: 4 }}>
          <span style={{ color: 'var(--text-muted)' }}>Confirmation rate</span>
          <span style={{ fontWeight: 700, color: confColor }}>{confidence}%</span>
        </div>
        <div style={{ height: 5, background: 'var(--bg-secondary)', borderRadius: 99, overflow: 'hidden' }}>
          <div style={{
            width: `${confidence}%`, height: '100%', borderRadius: 99,
            background: confColor, transition: 'width 0.5s',
          }} />
        </div>
      </div>

      {/* Dwell + still waiting */}
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{
          flex: 1, padding: '7px 10px', borderRadius: 8,
          background: stillWaiting > 0 ? 'rgba(245,158,11,0.1)' : 'rgba(16,185,129,0.08)',
          border: `1px solid ${stillWaiting > 0 ? '#f59e0b33' : '#10b98133'}`,
          fontSize: '0.72rem', textAlign: 'center',
        }}>
          <div style={{ fontWeight: 800, fontSize: '0.9rem', color: stillWaiting > 0 ? '#f59e0b' : '#10b981' }}>
            {stillWaiting}
          </div>
          <div style={{ color: 'var(--text-muted)' }}>Still waiting</div>
        </div>
        <div style={{
          flex: 1, padding: '7px 10px', borderRadius: 8,
          background: 'rgba(99,102,241,0.08)',
          border: '1px solid #6366f133',
          fontSize: '0.72rem', textAlign: 'center',
        }}>
          <div style={{ fontWeight: 800, fontSize: '0.9rem', color: '#6366f1' }}>
            {dwellSecs}s
          </div>
          <div style={{ color: 'var(--text-muted)' }}>Suggested dwell</div>
        </div>
      </div>
    </div>
  );
};

/** Heatmap cell */
const HeatCell = ({ pct, label }) => (
  <div title={`${label}: ${pct}%`} style={{
    width: '100%', aspectRatio: '1/0.7',
    borderRadius: 5,
    background: pct > 0 ? `rgba(${
      pct >= 90 ? '239,68,68' :
      pct >= 70 ? '249,115,22' :
      pct >= 50 ? '245,158,11' :
      pct >= 30 ? '132,204,22' : '34,197,94'
    },${Math.max(0.15, pct / 100)})` : 'var(--bg-secondary)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '0.62rem', fontWeight: pct >= 50 ? 700 : 400,
    color: pct >= 50 ? '#fff' : 'var(--text-muted)',
    border: '1px solid var(--card-border)',
    minHeight: 28,
  }}>
    {pct > 0 ? `${pct}%` : '—'}
  </div>
);

/** Rebalancing suggestion card */
const SuggestionCard = ({ s }) => {
  const config = {
    critical: { bg: 'rgba(239,68,68,0.07)',  border: '#ef4444', icon: <AlertTriangle size={14} style={{ color: '#ef4444' }} /> },
    warning:  { bg: 'rgba(245,158,11,0.07)', border: '#f59e0b', icon: <AlertTriangle size={14} style={{ color: '#f59e0b' }} /> },
    info:     { bg: 'rgba(59,130,246,0.07)', border: '#3b82f6', icon: <Info size={14} style={{ color: '#3b82f6' }} /> },
  }[s.severity] || {};

  return (
    <div style={{
      padding: '12px 14px', borderRadius: 10,
      background: config.bg, borderLeft: `3.5px solid ${config.border}`,
    }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ flexShrink: 0, marginTop: 1 }}>{config.icon}</div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              {s.busNumber}
            </span>
            <span style={{
              fontSize: '0.65rem', fontWeight: 700, padding: '2px 6px', borderRadius: 6,
              background: s.type === 'overload' ? '#ef444422' : '#3b82f622',
              color:      s.type === 'overload' ? '#ef4444'  : '#3b82f6',
            }}>
              {s.type === 'overload' ? '↑ Overloaded' : '↓ Underloaded'} · {s.day}
            </span>
            <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginLeft: 'auto' }}>
              {s.avgBoarded}/{s.capacity} avg ({s.fillPct}%)
            </span>
          </div>
          <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
            {s.message}
          </p>
        </div>
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// MAIN VIEW
// ─────────────────────────────────────────────────────────────────────────────
const SmartBoardingPulseView = () => {
  const {
    currentUser,
    fetchMyBoardingFeed,
    confirmBoardingCheckin,
    cancelBoardingCheckin,
    fetchDriverForecast,
    fetchBoardingHeatmap,
    fetchMyPunctuality,
    triggerToast,
  } = useContext(AppContext);

  const role = currentUser?.role;

  // Active tab — auto-set by role
  const defaultTab = role === 'driver' ? 'driver'
                   : (role === 'admin' || role === 'institution_admin' || role === 'super_admin') ? 'admin'
                   : 'student';
  const [activeTab, setActiveTab] = useState(defaultTab);

  // ── Student state ─────────────────────────────────────────────────────────
  const [feed,         setFeed]         = useState(null);
  const [feedLoading,  setFeedLoading]  = useState(false);
  const [checkinBusy,  setCheckinBusy]  = useState(false);
  const [punctuality,  setPunctuality]  = useState(null);
  const [lastRefresh,  setLastRefresh]  = useState(null);
  const refreshRef = useRef(null);

  const loadFeed = useCallback(async () => {
    setFeedLoading(true);
    const data = await fetchMyBoardingFeed();
    setFeedLoading(false);
    if (data) { setFeed(data); setLastRefresh(new Date()); }
  }, [fetchMyBoardingFeed]);

  const loadPunctuality = useCallback(async () => {
    const data = await fetchMyPunctuality();
    if (data) setPunctuality(data);
  }, [fetchMyPunctuality]);

  // Auto-refresh every 15 s while student tab is active
  useEffect(() => {
    if (activeTab !== 'student') {
      clearInterval(refreshRef.current);
      return;
    }
    loadFeed();
    loadPunctuality();
    refreshRef.current = setInterval(loadFeed, 15000);
    return () => clearInterval(refreshRef.current);
  }, [activeTab, loadFeed, loadPunctuality]);

  const handleCheckin = async () => {
    if (!feed) return;
    setCheckinBusy(true);
    if (feed.myStop?.iAmCheckedIn) {
      await cancelBoardingCheckin();
    } else {
      await confirmBoardingCheckin();
    }
    await loadFeed();
    setCheckinBusy(false);
  };

  // ── Driver state ──────────────────────────────────────────────────────────
  const [forecast,     setForecast]     = useState(null);
  const [forecastLoad, setForecastLoad] = useState(false);

  const loadForecast = useCallback(async () => {
    setForecastLoad(true);
    const data = await fetchDriverForecast();
    setForecastLoad(false);
    if (data) setForecast(data);
  }, [fetchDriverForecast]);

  useEffect(() => {
    if (activeTab !== 'driver') return;
    loadForecast();
    const id = setInterval(loadForecast, 20000);
    return () => clearInterval(id);
  }, [activeTab, loadForecast]);

  // ── Admin state ───────────────────────────────────────────────────────────
  const [heatmap,    setHeatmap]    = useState(null);
  const [heatLoad,   setHeatLoad]   = useState(false);
  const [weeks,      setWeeks]      = useState(4);

  const loadHeatmap = useCallback(async (w) => {
    setHeatLoad(true);
    const data = await fetchBoardingHeatmap(w);
    setHeatLoad(false);
    if (data) setHeatmap(data);
  }, [fetchBoardingHeatmap]);

  useEffect(() => {
    if (activeTab !== 'admin') return;
    loadHeatmap(weeks);
  }, [activeTab, loadHeatmap, weeks]);

  // ── Available tabs by role ────────────────────────────────────────────────
  const tabs = [
    ...(role === 'student'                                              ? [{ id: 'student', label: 'My Trip',        icon: <Navigation size={13} /> }] : []),
    ...(role === 'driver'                                               ? [{ id: 'driver',  label: 'Boarding Forecast', icon: <Radio size={13} /> }] : []),
    ...(['admin','institution_admin','super_admin'].includes(role)      ? [{ id: 'admin',   label: 'Fleet Heatmap',  icon: <BarChart2 size={13} /> }] : []),
    // Admin can also see driver forecast
    ...(['admin','institution_admin','super_admin'].includes(role)      ? [{ id: 'driver',  label: 'Bus Forecast',   icon: <Radio size={13} /> }] : []),
  ];

  const urg = feed ? (URGENCY_CONFIG[feed.myStop?.urgency] || URGENCY_CONFIG.unknown) : null;

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* ── Header ── */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: '1.12rem', fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Activity size={18} style={{ color: 'var(--primary)' }} />
            Smart Boarding Pulse
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '0.73rem', color: 'var(--text-muted)' }}>
            Live Trip Companion · Real-time boarding forecast · Fleet intelligence
          </p>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 3, background: 'var(--bg-tertiary)', borderRadius: 10, padding: 3 }}>
          {tabs.map(t => (
            <button key={t.id + t.label}
              onClick={() => setActiveTab(t.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                padding: '7px 13px', borderRadius: 7, border: 'none', cursor: 'pointer',
                fontSize: '0.73rem', fontWeight: 600,
                background: activeTab === t.id ? 'var(--primary)' : 'transparent',
                color:      activeTab === t.id ? '#fff' : 'var(--text-muted)',
                transition: 'all 0.2s',
              }}
            >
              {t.icon}{t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ════════════════════════════════════════════════════
          STUDENT TAB — Live Trip Companion
          ════════════════════════════════════════════════════ */}
      {activeTab === 'student' && (
        <>
          {/* Refresh bar */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
            {lastRefresh && (
              <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                Updated {lastRefresh.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
            <button className="btn btn-secondary" style={{ padding: '5px 12px', fontSize: '0.72rem' }}
              onClick={loadFeed} disabled={feedLoading}>
              <RefreshCw size={12} className={feedLoading ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>

          {feedLoading && !feed && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)', fontSize: '0.8rem' }}>
              <div className="spinner" style={{ width: 28, height: 28, borderRadius: '50%', border: '3px solid var(--primary)', borderTopColor: 'transparent', animation: 'spin 0.7s linear infinite', margin: '0 auto 12px' }} />
              Loading your live trip data…
            </div>
          )}

          {feed && (
            <>
              {/* ── Urgency banner ── */}
              {feed.myStop && !feed.alreadyBoarded && urg && (
                <div style={{
                  padding: '14px 18px', borderRadius: 14,
                  background: urg.bg, border: `2px solid ${urg.border}`,
                  display: 'flex', alignItems: 'center', gap: 14,
                  animation: urg.pulse ? 'pulse-border 1.4s infinite' : 'none',
                }}>
                  <div style={{
                    width: 42, height: 42, borderRadius: '50%', flexShrink: 0,
                    background: urg.border + '22',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <Clock size={20} style={{ color: urg.border }} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '0.7rem', fontWeight: 800, color: urg.text, letterSpacing: '0.08em' }}>
                      {urg.label}
                    </div>
                    <div style={{ fontSize: '1.3rem', fontWeight: 900, color: urg.text, lineHeight: 1.1, marginTop: 2 }}>
                      {feed.myStop.etaMins != null
                        ? `Bus arrives in ${feed.myStop.etaMins} min`
                        : 'Waiting for live GPS…'}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 3 }}>
                      {feed.bus.busNumber} · {feed.bus.driverName || 'Driver'} · {feed.myStop.name}
                    </div>
                  </div>
                  {/* Check-in button */}
                  {!feed.alreadyBoarded && (
                    <button
                      onClick={handleCheckin}
                      disabled={checkinBusy}
                      style={{
                        padding: '10px 16px', borderRadius: 10, border: 'none', cursor: 'pointer',
                        background: feed.myStop.iAmCheckedIn ? '#10b981' : urg.border,
                        color: '#fff', fontWeight: 700, fontSize: '0.75rem',
                        flexShrink: 0, minWidth: 100, transition: 'all 0.2s',
                      }}
                    >
                      {checkinBusy ? '…'
                       : feed.myStop.iAmCheckedIn ? '✅ Confirmed' : '✋ I\'m Here'}
                    </button>
                  )}
                </div>
              )}

              {/* Already boarded banner */}
              {feed.alreadyBoarded && (
                <div style={{
                  padding: '14px 18px', borderRadius: 14,
                  background: 'rgba(16,185,129,0.08)', border: '2px solid #10b981',
                  display: 'flex', alignItems: 'center', gap: 12,
                }}>
                  <CheckCircle size={24} style={{ color: '#10b981', flexShrink: 0 }} />
                  <div>
                    <div style={{ fontWeight: 800, color: '#10b981', fontSize: '0.9rem' }}>You're on board!</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                      Boarded at {feed.boardingTime || '—'} · {feed.bus.busNumber}
                    </div>
                  </div>
                </div>
              )}

              {/* ── Top row: seat ring + bus info ── */}
              <div className="two-col-grid">
                {/* Seat ring */}
                <div className="glass-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                  <h3 className="glass-card-title" style={{ alignSelf: 'flex-start' }}>
                    <Bus size={15} /> Seat Availability
                  </h3>
                  <SeatRing ring={feed.myStop?.seatRing} color="var(--primary)" />
                  {feed.myStop?.confirmedCount > 0 && (
                    <div style={{
                      fontSize: '0.72rem', color: '#f59e0b', fontWeight: 600,
                      background: 'rgba(245,158,11,0.1)', padding: '5px 12px',
                      borderRadius: 20, border: '1px solid #f59e0b33',
                    }}>
                      {feed.myStop.confirmedCount} student{feed.myStop.confirmedCount !== 1 ? 's' : ''} confirmed at your stop
                    </div>
                  )}
                </div>

                {/* Bus status */}
                <div className="glass-card">
                  <h3 className="glass-card-title"><Navigation size={15} /> Your Bus</h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4 }}>
                    {[
                      { label: 'Bus Number',   value: feed.bus.busNumber,                 bold: true },
                      { label: 'Driver',        value: feed.bus.driverName || 'Assigned',  bold: false },
                      { label: 'Status',        value: feed.bus.status,                    badge: true },
                      { label: 'Speed',         value: feed.bus.speed ? `${feed.bus.speed} km/h` : 'Stopped', bold: false },
                      { label: 'Next Stop',     value: feed.bus.nextStop || '—',           bold: false },
                      { label: 'Your Stop ETA', value: feed.myStop?.etaMins != null ? `${feed.myStop.etaMins} min` : 'Calculating…', bold: true, color: 'var(--primary)' },
                    ].map(r => (
                      <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.76rem', borderBottom: '1px solid var(--card-border)', paddingBottom: 6 }}>
                        <span style={{ color: 'var(--text-muted)' }}>{r.label}</span>
                        {r.badge ? (
                          <span className={`badge badge-${feed.bus.status === 'On Route' ? 'active' : feed.bus.status === 'Delayed' ? 'warning' : 'inactive'}`}>
                            {feed.bus.status}
                          </span>
                        ) : (
                          <span style={{ fontWeight: r.bold ? 700 : 400, color: r.color || 'var(--text-primary)' }}>{r.value}</span>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Progress bar */}
                  <div style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                      <span>Route progress</span>
                      <span>{feed.bus.progressPct}%</span>
                    </div>
                    <div style={{ height: 6, background: 'var(--bg-tertiary)', borderRadius: 99, overflow: 'hidden' }}>
                      <div style={{
                        width: `${feed.bus.progressPct}%`, height: '100%', borderRadius: 99,
                        background: 'linear-gradient(90deg,var(--primary),var(--cyan))',
                        transition: 'width 0.6s',
                      }} />
                    </div>
                  </div>
                </div>
              </div>

              {/* ── Journey strip ── */}
              <div className="glass-card">
                <h3 className="glass-card-title" style={{ marginBottom: 14 }}>
                  <MapPin size={15} /> Live Journey Strip
                </h3>
                <JourneyStrip stops={feed.journeyStrip} />
                <div style={{ display: 'flex', gap: 14, marginTop: 12, fontSize: '0.67rem', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                  {[
                    { dot: '#10b981', label: 'Passed' },
                    { dot: '#6366f1', label: 'Next stop (bus here)' },
                    { dot: '#f59e0b', label: 'Your boarding stop' },
                    { dot: 'var(--bg-tertiary)', label: 'Upcoming' },
                  ].map(l => (
                    <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <div style={{ width: 8, height: 8, borderRadius: '50%', background: l.dot, border: '1.5px solid var(--card-border)' }} />
                      {l.label}
                    </div>
                  ))}
                  <span>✋ = students confirmed waiting</span>
                </div>
              </div>

              {/* ── Punctuality card ── */}
              {punctuality && (
                <div className="glass-card">
                  <div className="glass-card-header" style={{ marginBottom: 14 }}>
                    <h3 className="glass-card-title"><Award size={15} /> My Punctuality Score</h3>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Last {punctuality.total} trips</span>
                  </div>
                  <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
                    {/* Grade circle */}
                    <div style={{
                      width: 72, height: 72, borderRadius: '50%', flexShrink: 0,
                      background: `${GRADE_COLOR[punctuality.grade]}22`,
                      border: `3px solid ${GRADE_COLOR[punctuality.grade]}`,
                      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    }}>
                      <span style={{ fontSize: '1.4rem', fontWeight: 900, color: GRADE_COLOR[punctuality.grade] }}>
                        {punctuality.grade}
                      </span>
                    </div>

                    {/* Stats */}
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', gap: 16 }}>
                        {[
                          { label: 'Score',   value: punctuality.score != null ? `${punctuality.score}%` : '—', color: GRADE_COLOR[punctuality.grade] },
                          { label: 'Streak',  value: `${punctuality.streak} days`, color: '#6366f1' },
                          { label: 'Boarded', value: punctuality.boarded, color: '#10b981' },
                          { label: 'Absent',  value: punctuality.absent,  color: '#ef4444' },
                        ].map(s => (
                          <div key={s.label} style={{ textAlign: 'center' }}>
                            <div style={{ fontWeight: 800, fontSize: '1rem', color: s.color }}>{s.value}</div>
                            <div style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>{s.label}</div>
                          </div>
                        ))}
                      </div>

                      {/* Mini bar chart */}
                      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4 }}>
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginRight: 4 }}>Last 7 days:</span>
                        <PunctualityBars last7={punctuality.last7} />
                        <div style={{ display: 'flex', gap: 8, marginLeft: 8, fontSize: '0.63rem' }}>
                          <span style={{ color: '#10b981' }}>■ Boarded</span>
                          <span style={{ color: '#ef4444' }}>■ Absent</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {!feedLoading && !feed && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
              <Bus size={40} style={{ opacity: 0.25, marginBottom: 12 }} />
              <div style={{ fontSize: '0.82rem' }}>No trip data available. Make sure you have a bus assigned and the driver has started the route.</div>
            </div>
          )}
        </>
      )}

      {/* ════════════════════════════════════════════════════
          DRIVER TAB — Boarding Forecast
          ════════════════════════════════════════════════════ */}
      {activeTab === 'driver' && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Auto-refreshes every 20 s · ✋ = student confirmed at stop
            </div>
            <button className="btn btn-secondary" style={{ padding: '5px 12px', fontSize: '0.72rem' }}
              onClick={loadForecast} disabled={forecastLoad}>
              <RefreshCw size={12} className={forecastLoad ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>

          {forecastLoad && !forecast && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)', fontSize: '0.8rem' }}>
              <div style={{ width: 28, height: 28, borderRadius: '50%', border: '3px solid var(--primary)', borderTopColor: 'transparent', animation: 'spin 0.7s linear infinite', margin: '0 auto 12px' }} />
              Loading forecast…
            </div>
          )}

          {forecast && (
            <>
              {/* Summary strip */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10 }}>
                {[
                  { label: 'On Board',       value: forecast.currentOccupied,   color: 'var(--primary)' },
                  { label: 'Seats Left',      value: forecast.seatsLeft,         color: '#10b981' },
                  { label: 'Still Waiting',   value: forecast.totalStillWaiting, color: '#f59e0b' },
                  { label: 'Confirmed Now',   value: forecast.totalConfirmed,    color: '#6366f1' },
                ].map(s => (
                  <div key={s.label} style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg-tertiary)', textAlign: 'center' }}>
                    <div style={{ fontWeight: 900, fontSize: '1.4rem', color: s.color }}>{s.value}</div>
                    <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: 2 }}>{s.label}</div>
                  </div>
                ))}
              </div>

              {/* Per-stop forecast cards */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <h3 style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Radio size={15} style={{ color: 'var(--primary)' }} /> Upcoming Stop Forecast
                </h3>
                {forecast.stops?.length === 0 && (
                  <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                    All stops completed for this trip.
                  </div>
                )}
                {forecast.stops?.map((stop, i) => (
                  <ForecastCard key={i} stop={stop} busSeatsLeft={forecast.seatsLeft} />
                ))}
              </div>
            </>
          )}

          {!forecastLoad && !forecast && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
              <Radio size={36} style={{ opacity: 0.25, marginBottom: 12 }} />
              <div style={{ fontSize: '0.8rem' }}>No forecast available. Make sure a bus is assigned to your account.</div>
            </div>
          )}
        </>
      )}

      {/* ════════════════════════════════════════════════════
          ADMIN TAB — Fleet Heatmap + Rebalancing
          ════════════════════════════════════════════════════ */}
      {activeTab === 'admin' && (
        <>
          {/* Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)' }}>Look-back window:</span>
            {[1, 2, 4, 8, 12].map(w => (
              <button key={w}
                onClick={() => setWeeks(w)}
                style={{
                  padding: '5px 12px', borderRadius: 7, border: 'none', cursor: 'pointer',
                  fontSize: '0.72rem', fontWeight: 600,
                  background: weeks === w ? 'var(--primary)' : 'var(--bg-tertiary)',
                  color:      weeks === w ? '#fff' : 'var(--text-secondary)',
                  transition: 'all 0.2s',
                }}
              >
                {w}w
              </button>
            ))}
            <button className="btn btn-secondary" style={{ marginLeft: 'auto', padding: '5px 12px', fontSize: '0.72rem' }}
              onClick={() => loadHeatmap(weeks)} disabled={heatLoad}>
              <RefreshCw size={12} className={heatLoad ? 'animate-spin' : ''} />
              Refresh
            </button>
          </div>

          {heatLoad && !heatmap && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)', fontSize: '0.8rem' }}>
              <div style={{ width: 28, height: 28, borderRadius: '50%', border: '3px solid var(--primary)', borderTopColor: 'transparent', animation: 'spin 0.7s linear infinite', margin: '0 auto 12px' }} />
              Analysing {weeks} weeks of attendance data…
            </div>
          )}

          {heatmap && (
            <>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: -4 }}>
                <div style={{ padding: '8px 14px', borderRadius: 8, background: 'var(--bg-tertiary)', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  {heatmap.weeksAnalysed} weeks analysed · {heatmap.recordsAnalysed} boarding records
                </div>
                <div style={{ padding: '8px 14px', borderRadius: 8, background: 'var(--bg-tertiary)', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  {heatmap.suggestions?.length} rebalancing suggestion{heatmap.suggestions?.length !== 1 ? 's' : ''}
                </div>
              </div>

              {/* Stop heatmap grid */}
              <div className="glass-card">
                <h3 className="glass-card-title" style={{ marginBottom: 14 }}>
                  <BarChart2 size={15} /> Stop Attendance Heatmap — Day of Week
                </h3>

                {heatmap.stops?.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                    No attendance records found in the selected window.
                  </div>
                ) : (
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 3 }}>
                      <thead>
                        <tr>
                          <th style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textAlign: 'left', padding: '4px 8px', minWidth: 130, fontWeight: 600 }}>
                            Stop
                          </th>
                          {DOW_LABELS.map(d => (
                            <th key={d} style={{ fontSize: '0.68rem', color: 'var(--text-muted)', textAlign: 'center', padding: '4px 4px', minWidth: 46, fontWeight: 600 }}>
                              {d}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {heatmap.stops.slice(0, 20).map(stop => {
                          const row = heatmap.stopMatrix[stop] || [];
                          return (
                            <tr key={stop}>
                              <td style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', padding: '2px 8px', maxWidth: 130, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                                {stop}
                              </td>
                              {row.map((cell, ci) => (
                                <td key={ci} style={{ padding: '2px 2px', verticalAlign: 'middle' }}>
                                  <HeatCell pct={cell.pct} label={`${cell.label}: ${cell.avgBoarded} avg boardings`} />
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {/* Colour scale legend */}
                    <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', fontSize: '0.65rem', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                      <span>Attendance rate:</span>
                      {[
                        { label: '<30%',  color: '#22c55e' },
                        { label: '30–50%',color: '#84cc16' },
                        { label: '50–70%',color: '#f59e0b' },
                        { label: '70–90%',color: '#f97316' },
                        { label: '>90%',  color: '#ef4444' },
                      ].map(l => (
                        <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                          <div style={{ width: 10, height: 10, borderRadius: 2, background: l.color }} />
                          {l.label}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Fleet rebalancing suggestions */}
              {heatmap.suggestions?.length > 0 && (
                <div className="glass-card">
                  <h3 className="glass-card-title" style={{ marginBottom: 14 }}>
                    <Zap size={15} /> Fleet Rebalancing Suggestions
                  </h3>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {heatmap.suggestions.map((s, i) => (
                      <SuggestionCard key={i} s={s} />
                    ))}
                  </div>
                </div>
              )}

              {heatmap.suggestions?.length === 0 && (
                <div style={{
                  padding: '14px 18px', borderRadius: 12,
                  background: 'rgba(16,185,129,0.06)', border: '1.5px solid rgba(16,185,129,0.3)',
                  display: 'flex', gap: 10, alignItems: 'center',
                }}>
                  <CheckCircle size={16} style={{ color: '#10b981', flexShrink: 0 }} />
                  <span style={{ fontSize: '0.78rem', color: '#10b981', fontWeight: 600 }}>
                    Fleet looks balanced — no overload or underload patterns detected in the last {heatmap.weeksAnalysed} weeks.
                  </span>
                </div>
              )}
            </>
          )}

          {!heatLoad && !heatmap && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
              <BarChart2 size={36} style={{ opacity: 0.25, marginBottom: 12 }} />
              <div style={{ fontSize: '0.8rem' }}>Select a week window above to load the heatmap.</div>
            </div>
          )}
        </>
      )}

    </div>
  );
};

export default SmartBoardingPulseView;
